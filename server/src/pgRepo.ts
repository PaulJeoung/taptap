import postgres from 'postgres'
import type { Category, ImportReport, MerchantRule, Store, Transaction } from '../../core/src/types'
import { DEFAULT_CATEGORIES, defaultRules } from '../../core/src/categorize'
import type { AttemptKind, Commit, ImportCommit, ImportContext, Repo } from './repo'

type Sql = ReturnType<typeof postgres>

/** DB 지연·잠금 대기·연결 시간 초과 오류인지 (사용자에게 '잠시 후 다시' 안내용) */
export function isDbTimeout(e: unknown): boolean {
  const code = (e as { code?: string })?.code
  return ['57014', '55P03', '25P03', '53300', 'CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET'].includes(code ?? '')
}

/** 접속 정보 오류·인증 실패 등 DB 연결 자체가 안 되는 경우 */
export function isDbUnreachable(e: unknown): boolean {
  const code = (e as { code?: string })?.code ?? ''
  return ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', '28P01', '28000', '3D000', 'XX000'].includes(code)
}

const TX_SELECT = `
  id, tx_key, card_last4, member_type, approved_at, approved_date::text as approved_date, approved_time,
  merchant_raw, merchant_norm, amount, installment_type, installment_months, approval_no, status, cancel_raw,
  points_used, settle_date::text as settle_date, category_id, category_source, memo, tags, region, source_import_id,
  to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at,
  to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as updated_at`

const TX_RECORD = `
  id text, tx_key text, card_last4 text, member_type text, approved_at text, approved_date date, approved_time text,
  merchant_raw text, merchant_norm text, amount integer, installment_type text, installment_months integer,
  approval_no text, status text, cancel_raw text, points_used integer, settle_date date, category_id text,
  category_source text, memo text, tags jsonb, region text, source_import_id text, created_at timestamptz, updated_at timestamptz`

const TX_COLS =
  'id, tx_key, card_last4, member_type, approved_at, approved_date, approved_time, merchant_raw, merchant_norm, amount, installment_type, installment_months, approval_no, status, cancel_raw, points_used, settle_date, category_id, category_source, memo, tags, region, source_import_id, created_at, updated_at'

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

  constructor(url: string) {
    this.sql = postgres(url, {
      prepare: false, // 트랜잭션 풀러는 prepared statement 미지원
      max: 1, // 함수 인스턴스당 연결 1개 (풀러 연결 고갈 방지)
      idle_timeout: 10,
      max_lifetime: 300,
      connect_timeout: 5,
      ssl: 'require',
      connection: { search_path: 'taptap' },
    })
  }

  /**
   * jsonb 파라미터는 반드시 sql.json 으로 전달.
   * 문자열(JSON.stringify)로 넘기면 postgres.js 가 jsonb 타입에 맞춰 한 번 더 JSON 으로 감싸
   * 배열이 문자열 하나로 바뀜 → "cannot call jsonb_to_recordset on a non-array"
   */
  private json(v: unknown) {
    return this.sql.json(v as postgres.JSONValue)
  }

  async load(): Promise<Store> {
    const [{ s }] = await this.sql.unsafe(`
      select json_build_object(
        'transactions', coalesce((select json_agg(t order by t.approved_at desc) from (select ${TX_SELECT} from taptap.transactions) t), '[]'::json),
        'categories',   coalesce((select json_agg(c order by c.sort) from (select id, name, color, icon, budget, sort from taptap.categories) c), '[]'::json),
        'rules',        coalesce((select json_agg(r) from (select id, pattern, match, category_id, priority, source from taptap.merchant_rules) r), '[]'::json),
        'imports',      coalesce((select json_agg(i.report order by i.imported_at desc) from (select report, imported_at from taptap.imports order by imported_at desc limit 200) i), '[]'::json)
      ) as s`)
    return toStore(s)
  }

  async loadForImport(txKeys: string[], fileHash: string): Promise<ImportContext> {
    const [{ s }] = await this.sql.unsafe(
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
    await this.sql.unsafe(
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
      ],
    )
  }

  async commit(c: Commit): Promise<void> {
    await this.sql.begin(async (tx) => {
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

  async failures(kind: AttemptKind, ip: string, sinceIso: string) {
    const [r] = await this.sql`
      select count(*) filter (where ip = ${ip})::int as ip, count(*)::int as total
      from taptap.login_attempts where kind = ${kind} and not ok and at >= ${sinceIso}`
    return { ip: r.ip as number, total: r.total as number }
  }

  async recordAttempt(kind: AttemptKind, ip: string, ok: boolean) {
    await this.sql`
      with ins as (insert into taptap.login_attempts (ip, kind, ok) values (${ip}, ${kind}, ${ok}) returning 1)
      delete from taptap.login_attempts where at < now() - interval '2 days'`
  }
}
