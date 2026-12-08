import postgres from 'postgres'
import type { Category, ImportReport, LedgerEntry, MemberRow, MerchantRule, PaymentSource, Settlement, Store, Transaction } from '../../core/src/types'
import { DEFAULT_SOURCES } from '../../core/src/institutions'
import { DEFAULT_MEMBERS } from '../../core/src/family'
import { DEFAULT_CATEGORIES, defaultRules } from '../../core/src/categorize'
import type { AttemptKind, Commit, DateRange, ImportCommit, ImportContext, Repo, TxFilter } from './repo'

type Sql = ReturnType<typeof postgres>

/** DB 지연·잠금 대기·연결 시간 초과 오류인지 (사용자에게 '잠시 후 다시' 안내용) */
export function isDbTimeout(e: unknown): boolean {
  const code = (e as { code?: string })?.code ?? ''
  if (code === 'XX000') return isPoolFull(e)
  return [
    '57014', '55P03', '25P03', '53300', 'CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE',
    // 끊긴 연결을 쓰려 한 경우 (함수가 잠들었다 깨어난 뒤 등)
    'CONNECTION_CLOSED', 'CONNECTION_DESTROYED', 'CONNECTION_ENDED',
  ].includes(code)
}

/** Supavisor 는 '연결 한도 초과'와 '계정 없음'을 같은 XX000 으로 돌려줘서 문구로 구분 */
function isPoolFull(e: unknown): boolean {
  return /max ?client|connections|pool|timeout|checkout/i.test(String((e as { message?: string })?.message ?? ''))
}

/** 접속 정보 오류·인증 실패 등 DB 연결 자체가 안 되는 경우 */
export function isDbUnreachable(e: unknown): boolean {
  const code = (e as { code?: string })?.code ?? ''
  if (code === 'XX000') return !isPoolFull(e)
  return ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', '28P01', '28000', '3D000'].includes(code)
}

/** 이 시간보다 오래 쉰 연결은 끊겼을 수 있어 새로 엶 (Netlify 함수는 쉬는 동안 멈춰 있어 연결 상태를 알 수 없음) */
export const IDLE_RESET_MS = 10_000

const TX_SELECT = `
  id, tx_key, card_last4, member_type, approved_at, approved_date::text as approved_date, approved_time,
  merchant_raw, merchant_norm, amount, installment_type, installment_months, approval_no, status, cancel_raw,
  points_used, settle_date::text as settle_date, category_id, category_source, memo, tags, region, source_import_id,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
  to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at, member_id,
  source_id, method, origin, ledger_entry_id`

const TX_RECORD = `
  id text, tx_key text, card_last4 text, member_type text, approved_at text, approved_date date, approved_time text,
  merchant_raw text, merchant_norm text, amount integer, installment_type text, installment_months integer,
  approval_no text, status text, cancel_raw text, points_used integer, settle_date date, category_id text,
  category_source text, memo text, tags jsonb, region text, source_import_id text, created_at timestamptz, updated_at timestamptz, member_id text,
  source_id text, method text, origin text, ledger_entry_id text`

const TX_COLS =
  'id, tx_key, card_last4, member_type, approved_at, approved_date, approved_time, merchant_raw, merchant_norm, amount, installment_type, installment_months, approval_no, status, cancel_raw, points_used, settle_date, category_id, category_source, memo, tags, region, source_import_id, created_at, updated_at, member_id, source_id, method, origin, ledger_entry_id'

const TX_UPDATE = TX_COLS.split(', ')
  .filter((c) => c !== 'id' && c !== 'tx_key' && c !== 'created_at')
  .map((c) => `${c} = excluded.${c}`)
  .join(', ')

const CAT_RECORD = 'id text, name text, color text, icon text, budget integer, sort integer'
const RULE_RECORD = 'id text, pattern text, match text, category_id text, priority integer, source text'
const IMPORT_RECORD =
  'id text, file_name text, file_hash text, imported_at timestamptz, duplicate_file boolean, period_from date, period_to date, rows_read integer, added integer, updated integer, unchanged integer, invalid integer'
const IMPORT_COLS = 'id, file_name, file_hash, imported_at, duplicate_file, period_from, period_to, rows_read, added, updated, unchanged, invalid'

/** 업종이 하나도 없을 때(최초 사용)만 기본 업종·규칙을 넣는 CTE 조각 */
const SEED_CTES = (catParam: string, ruleParam: string) => `
  seed_c as (
    insert into taptap.categories (id, name, color, icon, budget, sort)
    select * from jsonb_to_recordset(${catParam}::jsonb) as x(${CAT_RECORD})
    where not exists (select 1 from taptap.categories)
    returning 1),
  seed_r as (
    insert into taptap.merchant_rules (id, pattern, match, category_id, priority, source)
    select * from jsonb_to_recordset(${ruleParam}::jsonb) as x(${RULE_RECORD})
    where not exists (select 1 from taptap.categories)
    on conflict (id) do nothing
    returning 1)`

const SOURCE_COLS = 'id, kind, institution, name, last4, member_id, active, sort'
const SOURCE_RECORD = 'id text, kind text, institution text, name text, last4 text, member_id text, active boolean, sort integer'
const withDefaultSources = (rows: PaymentSource[]) => [...DEFAULT_SOURCES.filter((d) => !rows.some((r) => r.id === d.id)), ...rows]

/** JSON 으로 만든 저장소 → 기본값 보정 */
function toStore(s: { transactions: Transaction[]; categories: Category[]; rules: MerchantRule[]; imports?: ImportReport[] }): Store {
  const empty = s.categories.length === 0
  return {
    transactions: s.transactions,
    categories: empty ? DEFAULT_CATEGORIES : s.categories,
    rules: empty ? defaultRules() : s.rules,
    imports: s.imports ?? [],
  }
}

/**
 * Supabase Postgres 저장소.
 * - taptap 스키마 전용 계정(taptap_app)으로 Supavisor 트랜잭션 풀러(6543)에 접속
 * - Netlify(미국)↔Supabase(싱가포르) 왕복 지연이 크므로, 조회·가져오기는 쿼리 1번으로 처리
 * - 대량 쓰기는 JSON 한 덩어리를 jsonb_to_recordset 으로 풀어 처리
 */
export class PgRepo implements Repo {
  private sql: Sql
  private lastUsed = 0

  constructor(private readonly url: string) {
    this.sql = this.connect()
  }

  private connect(): Sql {
    return postgres(this.url, {
      prepare: false, // 트랜잭션 풀러는 prepared statement 미지원
      max: 1, // 함수 인스턴스당 연결 1개 (풀러 연결 고갈 방지)
      idle_timeout: 10,
      max_lifetime: 300,
      connect_timeout: 5,
      ssl: 'require',
      connection: { search_path: 'taptap' },
    })
  }

  /** 오래 쉰 연결은 버리고 새로 열어서 사용 */
  private get db(): Sql {
    const now = Date.now()
    if (this.lastUsed && now - this.lastUsed > IDLE_RESET_MS) this.reset()
    this.lastUsed = now
    return this.sql
  }

  /**
   * 지금 연결을 즉시 닫고 새 연결로 교체.
   * 시간 초과로 응답을 포기한 연결을 그대로 두면 풀러·DB 쪽 작업이 몇 분씩 자리를 붙잡을 수 있음
   */
  reset(): void {
    const old = this.sql
    this.sql = this.connect()
    this.lastUsed = 0
    old.end({ timeout: 0 }).catch(() => {})
  }

  /**
   * jsonb 파라미터는 반드시 sql.json 으로 전달.
   * 문자열(JSON.stringify)로 넘기면 postgres.js 가 jsonb 타입에 맞춰 한 번 더 JSON 으로 감싸
   * 배열이 문자열 하나로 바뀜 → "cannot call jsonb_to_recordset on a non-array"
   */
  private json(v: unknown) {
    return this.db.json(v as postgres.JSONValue)
  }

  async load(range: DateRange = {}): Promise<Store> {
    const [{ s }] = await this.db.unsafe(`
      select json_build_object(
        'transactions', coalesce((select json_agg(t order by t.approved_at desc) from (select ${TX_SELECT} from taptap.transactions
                          where ($1::date is null or approved_date >= $1::date) and ($2::date is null or approved_date <= $2::date)) t), '[]'::json),
        'categories',   coalesce((select json_agg(c order by c.sort) from (select id, name, color, icon, budget, sort from taptap.categories) c), '[]'::json),
        'rules',        coalesce((select json_agg(r) from (select id, pattern, match, category_id, priority, source from taptap.merchant_rules) r), '[]'::json),
        'imports',      coalesce((select json_agg(i.report order by i.imported_at desc) from (select report, imported_at from taptap.imports order by imported_at desc limit 200) i), '[]'::json),
        'sources',      coalesce((select json_agg(x order by x.sort, x.name) from (select ${SOURCE_COLS} from taptap.payment_sources) x), '[]'::json)
      ) as s`,
      [range.from ?? null, range.to ?? null],
    )
    return { ...toStore(s), sources: withDefaultSources(s.sources) }
  }

  async loadTransactions(f: TxFilter): Promise<Transaction[]> {
    const [{ s }] = await this.db.unsafe(
      `select coalesce(json_agg(t order by t.approved_at desc), '[]'::json) as s from (
         select ${TX_SELECT} from taptap.transactions
         where ($1::date is null or approved_date >= $1::date) and ($2::date is null or approved_date <= $2::date)
           and ($3::jsonb is null or id in (select jsonb_array_elements_text($3::jsonb)))
           and ($4::text is null or merchant_norm = $4::text)
           and ($5::text is null or member_id = $5::text)) t`,
      [f.from ?? null, f.to ?? null, f.ids ? this.json(f.ids) : null, f.merchantNorm ?? null, f.memberId ?? null],
    )
    return s as Transaction[]
  }

  async loadCategories(): Promise<Category[]> {
    const [{ s }] = await this.db.unsafe(
      `select coalesce(json_agg(c order by c.sort), '[]'::json) as s from (select id, name, color, icon, budget, sort from taptap.categories) c`,
    )
    return (s as Category[]).length ? (s as Category[]) : DEFAULT_CATEGORIES
  }

  async loadRules(): Promise<MerchantRule[]> {
    const [{ s, n }] = await this.db.unsafe(
      `select coalesce((select json_agg(r) from (select id, pattern, match, category_id, priority, source from taptap.merchant_rules) r), '[]'::json) as s,
              (select count(*)::int from taptap.categories) as n`,
    )
    return n === 0 ? defaultRules() : (s as MerchantRule[])
  }

  async usedCategoryIds(): Promise<string[]> {
    const rows = await this.db`
      select category_id from taptap.transactions union select category_id from taptap.merchant_rules
      union select category_id from taptap.ledger_entries`
    return rows.map((r) => r.category_id as string)
  }

  // ── 구성원 ──
  async loadMembers(): Promise<MemberRow[]> {
    const [{ s }] = await this.db.unsafe(
      `with seed as (
         insert into taptap.members (id, name, role, color, sort, active, must_change)
         select id, name, role, color, sort, active, must_change
         from jsonb_to_recordset($1::jsonb) as x(id text, name text, role text, color text, sort integer, active boolean, must_change boolean)
         where not exists (select 1 from taptap.members)
         returning id, name, role, color, sort, active, pin_hash, pin_set_at, must_change)
       select coalesce(json_agg(m order by m.sort), '[]'::json) as s from (
         select id, name, role, color, sort, active, pin_hash, to_char(pin_set_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as pin_set_at, must_change from taptap.members
         union all
         select id, name, role, color, sort, active, pin_hash, null, must_change from seed) m`,
      [this.json(DEFAULT_MEMBERS)],
    )
    return s as MemberRow[]
  }

  async saveMembers(rows: MemberRow[]): Promise<void> {
    await this.db.unsafe(
      `insert into taptap.members (id, name, role, color, sort, active, pin_hash, pin_set_at, must_change)
       select * from jsonb_to_recordset($1::jsonb) as x(id text, name text, role text, color text, sort integer, active boolean, pin_hash text, pin_set_at timestamptz, must_change boolean)
       on conflict (id) do update set name = excluded.name, role = excluded.role, color = excluded.color, sort = excluded.sort,
         active = excluded.active, pin_hash = excluded.pin_hash, pin_set_at = excluded.pin_set_at, must_change = excluded.must_change`,
      [this.json(rows)],
    )
  }

  // ── 개인 가계부 ──
  async listLedger(memberId: string, range: DateRange): Promise<LedgerEntry[]> {
    const [{ s }] = await this.db.unsafe(
      `select coalesce(json_agg(e order by e.date desc, e.created_at desc), '[]'::json) as s from (
         select id, member_id, date::text as date, amount, category_id, memo, share_to_family, coalesce(source_id, 'src_cash') as source_id,
           to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
           to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at
         from taptap.ledger_entries
         where member_id = $1::text and ($2::date is null or date >= $2::date) and ($3::date is null or date <= $3::date)) e`,
      [memberId, range.from ?? null, range.to ?? null],
    )
    return s as LedgerEntry[]
  }

  async saveLedger(e: LedgerEntry): Promise<void> {
    await this.db.unsafe(
      `insert into taptap.ledger_entries (id, member_id, date, amount, category_id, memo, created_at, updated_at, share_to_family, source_id)
       select * from jsonb_to_record($1::jsonb) as x(id text, member_id text, date date, amount integer, category_id text, memo text, created_at timestamptz, updated_at timestamptz, share_to_family boolean, source_id text)
       on conflict (id) do update set date = excluded.date, amount = excluded.amount, category_id = excluded.category_id,
         memo = excluded.memo, updated_at = excluded.updated_at, share_to_family = excluded.share_to_family, source_id = excluded.source_id
       where taptap.ledger_entries.member_id = excluded.member_id`,
      [this.json(e)],
    )
  }

  async deleteLedger(memberId: string, id: string): Promise<boolean> {
    const rows = await this.db`delete from taptap.ledger_entries where id = ${id} and member_id = ${memberId} returning id`
    return rows.length > 0
  }

  async ledgerTotals(range: DateRange): Promise<Record<string, number>> {
    const [{ s }] = await this.db.unsafe(
      `select coalesce(json_object_agg(member_id, total), '{}'::json) as s from (
         select member_id, sum(amount) as total from taptap.ledger_entries
         where ($1::date is null or date >= $1::date) and ($2::date is null or date <= $2::date) group by member_id) t`,
      [range.from ?? null, range.to ?? null],
    )
    return s as Record<string, number>
  }

  // ── 월 정산 ──
  private settlementQuery(where: string) {
    return `select coalesce(json_agg(x order by x.month desc), '[]'::json) as s from (
      select st.month, st.memo, to_char(st.updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at,
        coalesce((select json_agg(i order by i.sort) from (
          select id, section, section_label, member_id, name, amount, balance, note, sort, source
          from taptap.settlement_items where month = st.month) i), '[]'::json) as items
      from taptap.settlements st ${where}) x`
  }

  async listSettlements(limit: number): Promise<Settlement[]> {
    const [{ s }] = await this.db.unsafe(
      this.settlementQuery('where st.month in (select month from taptap.settlements order by month desc limit $1::int)'),
      [limit],
    )
    return s as Settlement[]
  }

  async getSettlement(month: string): Promise<Settlement | null> {
    const [{ s }] = await this.db.unsafe(this.settlementQuery('where st.month = $1::text'), [month])
    return (s as Settlement[])[0] ?? null
  }

  async saveSettlement(st: Settlement): Promise<void> {
    // 한 문장으로 원자적 교체: 정산 행 upsert → 기존 항목 삭제 → 새 항목 삽입
    await this.db.unsafe(
      `with up as (
         insert into taptap.settlements (month, memo, updated_at) values ($1::text, $2::text, $3::timestamptz)
         on conflict (month) do update set memo = excluded.memo, updated_at = excluded.updated_at
         returning month),
       del as (delete from taptap.settlement_items where month = $1::text returning 1)
       insert into taptap.settlement_items (id, month, section, section_label, member_id, name, amount, balance, note, sort, source)
       select x.id, (select month from up), x.section, x.section_label, x.member_id, x.name, x.amount, x.balance, x.note, x.sort, x.source
       from jsonb_to_recordset($4::jsonb) as x(id text, section text, section_label text, member_id text, name text, amount bigint, balance bigint, note text, sort integer, source text)`,
      [st.month, st.memo, st.updated_at, this.json(st.items)],
    )
  }

  async deleteSettlement(month: string): Promise<void> {
    await this.db`delete from taptap.settlements where month = ${month}`
  }

  // ── 설정 ──
  async getSetting<T>(key: string): Promise<T | null> {
    const rows = await this.db`select value from taptap.settings where key = ${key}`
    return (rows[0]?.value as T) ?? null
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await this.db.unsafe(
      `insert into taptap.settings (key, value, updated_at) values ($1::text, $2::jsonb, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [key, this.json(value)],
    )
  }

  async loadForImport(txKeys: string[], fileHash: string): Promise<ImportContext> {
    const [{ s }] = await this.db.unsafe(
      `select json_build_object(
        'transactions', coalesce((select json_agg(t) from (select ${TX_SELECT} from taptap.transactions
                          where tx_key in (select jsonb_array_elements_text($1::jsonb))) t), '[]'::json),
        'categories',   coalesce((select json_agg(c) from (select id, name, color, icon, budget, sort from taptap.categories) c), '[]'::json),
        'rules',        coalesce((select json_agg(r) from (select id, pattern, match, category_id, priority, source from taptap.merchant_rules) r), '[]'::json),
        'dup',          exists (select 1 from taptap.imports where file_hash = $2::text)
      ) as s`,
      [this.json(txKeys), fileHash],
    )
    return { store: toStore(s), duplicateFile: s.dup === true }
  }

  async commitImport(c: ImportCommit): Promise<void> {
    // 단일 SQL 문 = 자동으로 원자적 처리 (중간 실패 시 전부 취소)
    await this.db.unsafe(
      `with ${SEED_CTES('$1', '$2')},
        imp as (
          insert into taptap.imports (${IMPORT_COLS}, report)
          select x.*, $3::jsonb from jsonb_to_record($3::jsonb) as x(${IMPORT_RECORD})
          returning 1),
        tx as (
          insert into taptap.transactions (${TX_COLS})
          select ${TX_COLS} from jsonb_to_recordset($4::jsonb) as x(${TX_RECORD})
          on conflict (tx_key) do update set ${TX_UPDATE}
          returning 1),
        src as (
          insert into taptap.payment_sources (${SOURCE_COLS})
          select * from jsonb_to_recordset($8::jsonb) as x(${SOURCE_RECORD})
          on conflict (id) do nothing
          returning 1),
        raw as (
          insert into taptap.raw_files (file_hash, file_name, content)
          select $5::text, $6::text, $7::bytea where $5::text is not null
          on conflict (file_hash) do nothing
          returning 1)
      select (select count(*) from tx)::int as n`,
      [
        this.json(DEFAULT_CATEGORIES),
        this.json(defaultRules()),
        this.json(c.report),
        this.json(c.upserts),
        c.raw?.hash ?? null,
        c.raw?.fileName ?? null,
        c.raw ? Buffer.from(c.raw.content) : null,
        this.json(c.sources ?? []),
      ],
    )
  }

  async commit(c: Commit): Promise<void> {
    await this.db.begin(async (tx) => {
      // 업종 → 규칙 → 거래 순서 (외래키)
      if (c.categories) {
        const json = this.json(c.categories)
        await tx.unsafe(
          `insert into taptap.categories (id, name, color, icon, budget, sort)
           select * from jsonb_to_recordset($1::jsonb) as x(${CAT_RECORD})
           on conflict (id) do update set name = excluded.name, color = excluded.color, icon = excluded.icon, budget = excluded.budget, sort = excluded.sort`,
          [json],
        )
        await tx.unsafe(`delete from taptap.categories where id not in (select x.id from jsonb_to_recordset($1::jsonb) as x(id text))`, [json])
      } else {
        await tx.unsafe(`with ${SEED_CTES('$1', '$2')} select 1`, [this.json(DEFAULT_CATEGORIES), this.json(defaultRules())])
      }
      if (c.rules) {
        await tx`delete from taptap.merchant_rules`
        if (c.rules.length)
          await tx.unsafe(
            `insert into taptap.merchant_rules (id, pattern, match, category_id, priority, source)
             select * from jsonb_to_recordset($1::jsonb) as x(${RULE_RECORD})`,
            [this.json(c.rules)],
          )
      }
      if (c.importReport) {
        await tx.unsafe(
          `insert into taptap.imports (${IMPORT_COLS}, report)
           select x.*, $1::jsonb from jsonb_to_record($1::jsonb) as x(${IMPORT_RECORD})
           on conflict (id) do nothing`,
          [this.json(c.importReport)],
        )
      }
      if (c.upsertTransactions?.length) {
        await tx.unsafe(
          `insert into taptap.transactions (${TX_COLS})
           select ${TX_COLS} from jsonb_to_recordset($1::jsonb) as x(${TX_RECORD})
           on conflict (tx_key) do update set ${TX_UPDATE}`,
          [this.json(c.upsertTransactions)],
        )
      }
    })
  }

  // ── 결제수단 ──
  async loadSources(): Promise<PaymentSource[]> {
    const [{ s }] = await this.db.unsafe(`select coalesce(json_agg(x order by x.sort, x.name), '[]'::json) as s from (select ${SOURCE_COLS} from taptap.payment_sources) x`)
    return withDefaultSources(s as PaymentSource[])
  }

  async saveSources(rows: PaymentSource[]): Promise<void> {
    await this.db.unsafe(
      `insert into taptap.payment_sources (${SOURCE_COLS})
       select * from jsonb_to_recordset($1::jsonb) as x(${SOURCE_RECORD})
       on conflict (id) do update set kind = excluded.kind, institution = excluded.institution, name = excluded.name,
         last4 = excluded.last4, member_id = excluded.member_id, active = excluded.active, sort = excluded.sort`,
      [this.json(rows)],
    )
  }

  async deleteTransactions(ids: string[]): Promise<void> {
    if (!ids.length) return
    await this.db.unsafe(`delete from taptap.transactions where id in (select jsonb_array_elements_text($1::jsonb))`, [this.json(ids)])
  }

  async failures(kind: AttemptKind, ip: string, sinceIso: string) {
    const [r] = await this.db`
      select count(*) filter (where ip = ${ip})::int as ip, count(*)::int as total
      from taptap.login_attempts where kind = ${kind} and not ok and at >= ${sinceIso}`
    return { ip: r.ip as number, total: r.total as number }
  }

  async recordAttempt(kind: AttemptKind, ip: string, ok: boolean) {
    await this.db`
      with ins as (insert into taptap.login_attempts (ip, kind, ok) values (${ip}, ${kind}, ${ok}) returning 1)
      delete from taptap.login_attempts where at < now() - interval '2 days'`
  }
}
