import postgres from 'postgres'
import type { Category, ImportReport, MerchantRule, Store, Transaction } from '../../core/src/types'
import { DEFAULT_CATEGORIES, defaultRules } from '../../core/src/categorize'
import type { AttemptKind, Commit, Repo } from './repo'

type Sql = ReturnType<typeof postgres>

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

/**
 * Supabase Postgres 저장소.
 * taptap 스키마 전용 계정(taptap_app)으로 Supavisor 트랜잭션 풀러(6543)에 접속.
 * 대량 쓰기는 JSON 한 덩어리를 jsonb_to_recordset 으로 풀어 한 번에 처리 (왕복 1회).
 */
export class PgRepo implements Repo {
  private sql: Sql

  constructor(url: string) {
    this.sql = postgres(url, {
      prepare: false, // 트랜잭션 풀러는 prepared statement 미지원
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      ssl: 'require',
      connection: { search_path: 'taptap' },
    })
  }

  async load(): Promise<Store> {
    const sql = this.sql
    const [transactions, categories, rules, imports] = await Promise.all([
      sql.unsafe(`select ${TX_SELECT} from taptap.transactions order by approved_at desc`),
      sql`select id, name, color, icon, budget, sort from taptap.categories order by sort`,
      sql`select id, pattern, match, category_id, priority, source from taptap.merchant_rules`,
      sql`select report from taptap.imports order by imported_at desc limit 200`,
    ])
    return {
      transactions: transactions as unknown as Transaction[],
      categories: categories.length ? (categories as unknown as Category[]) : DEFAULT_CATEGORIES,
      rules: rules.length || categories.length ? (rules as unknown as MerchantRule[]) : defaultRules(),
      imports: imports.map((r) => r.report as ImportReport),
    }
  }

  async commit(c: Commit): Promise<void> {
    await this.sql.begin(async (tx) => {
      // 업종 → 규칙 → 거래 순서 (외래키)
      if (c.categories) {
        const json = JSON.stringify(c.categories)
        await tx.unsafe(
          `insert into taptap.categories (id, name, color, icon, budget, sort)
           select * from jsonb_to_recordset($1::jsonb) as x(id text, name text, color text, icon text, budget integer, sort integer)
           on conflict (id) do update set name = excluded.name, color = excluded.color, icon = excluded.icon, budget = excluded.budget, sort = excluded.sort`,
          [json],
        )
        await tx.unsafe(`delete from taptap.categories where id not in (select x.id from jsonb_to_recordset($1::jsonb) as x(id text))`, [json])
      } else {
        await this.ensureSeed(tx)
      }
      if (c.rules) {
        await tx`delete from taptap.merchant_rules`
        if (c.rules.length)
          await tx.unsafe(
            `insert into taptap.merchant_rules (id, pattern, match, category_id, priority, source)
             select * from jsonb_to_recordset($1::jsonb) as x(id text, pattern text, match text, category_id text, priority integer, source text)`,
            [JSON.stringify(c.rules)],
          )
      }
      if (c.importReport) {
        const r = c.importReport
        await tx`
          insert into taptap.imports (id, file_name, file_hash, imported_at, duplicate_file, period_from, period_to, rows_read, added, updated, unchanged, invalid, report)
          values (${r.id}, ${r.file_name}, ${r.file_hash}, ${r.imported_at}, ${r.duplicate_file}, ${r.period_from}, ${r.period_to},
                  ${r.rows_read}, ${r.added}, ${r.updated}, ${r.unchanged}, ${r.invalid}, ${JSON.stringify(r)}::jsonb)`
      }
      if (c.upsertTransactions?.length) {
        await tx.unsafe(
          `insert into taptap.transactions (${TX_COLS})
           select ${TX_COLS} from jsonb_to_recordset($1::jsonb) as x(${TX_RECORD})
           on conflict (tx_key) do update set ${TX_UPDATE}`,
          [JSON.stringify(c.upsertTransactions)],
        )
      }
    })
  }

  /** 처음 쓰기 전에 기본 업종·규칙을 DB에 넣어 둠 (거래의 외래키 대상) */
  private async ensureSeed(tx: postgres.TransactionSql) {
    const [{ n }] = await tx`select count(*)::int as n from taptap.categories`
    if (n > 0) return
    await tx.unsafe(
      `insert into taptap.categories (id, name, color, icon, budget, sort)
       select * from jsonb_to_recordset($1::jsonb) as x(id text, name text, color text, icon text, budget integer, sort integer)`,
      [JSON.stringify(DEFAULT_CATEGORIES)],
    )
    await tx.unsafe(
      `insert into taptap.merchant_rules (id, pattern, match, category_id, priority, source)
       select * from jsonb_to_recordset($1::jsonb) as x(id text, pattern text, match text, category_id text, priority integer, source text)
       on conflict (id) do nothing`,
      [JSON.stringify(defaultRules())],
    )
  }

  async saveRawFile(hash: string, fileName: string, content: Uint8Array): Promise<void> {
    await this.sql`insert into taptap.raw_files (file_hash, file_name, content) values (${hash}, ${fileName}, ${Buffer.from(content)}) on conflict (file_hash) do nothing`
  }

  async failures(kind: AttemptKind, ip: string, sinceIso: string) {
    const [r] = await this.sql`
      select count(*) filter (where ip = ${ip})::int as ip, count(*)::int as total
      from taptap.login_attempts where kind = ${kind} and not ok and at >= ${sinceIso}`
    return { ip: r.ip as number, total: r.total as number }
  }

  async recordAttempt(kind: AttemptKind, ip: string, ok: boolean) {
    await this.sql`insert into taptap.login_attempts (ip, kind, ok) values (${ip}, ${kind}, ${ok})`
    await this.sql`delete from taptap.login_attempts where at < now() - interval '2 days'`
  }
}
