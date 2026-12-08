import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Category, ImportReport, LedgerEntry, MemberRow, MerchantRule, PaymentSource, Settlement, Store, Transaction } from '../../core/src/types'
import { cardSourceId, DEFAULT_SOURCES } from '../../core/src/institutions'
import { DEFAULT_MEMBERS } from '../../core/src/family'
import { DEFAULT_CATEGORIES, defaultRules } from '../../core/src/categorize'
import { transactionsToCsv } from '../../core/src/csv'

/** 한 요청에서 바뀐 것만 저장 */
export interface Commit {
  upsertTransactions?: Transaction[]
  categories?: Category[] // 전체 교체
  rules?: MerchantRule[] // 전체 교체
  importReport?: ImportReport
}

export type AttemptKind = 'entry' | 'manage' | 'member'

export interface DateRange {
  from?: string
  to?: string
}

export interface TxFilter extends DateRange {
  ids?: string[]
  merchantNorm?: string
  memberId?: string
}

/** 가져오기 1건에 필요한 최소 데이터 */
export interface ImportContext {
  store: Store // transactions 는 이번 파일의 tx_key 에 해당하는 기존 거래만
  duplicateFile: boolean
}

export interface ImportCommit {
  report: ImportReport
  upserts: Transaction[]
  /** 새로 만들 결제수단 (카드 끝4자리별 자동 생성) */
  sources?: PaymentSource[]
  raw?: { hash: string; fileName: string; content: Uint8Array }
}

export interface Repo {
  /** range 를 주면 그 기간 거래만 (화면 기본은 최근 1년) */
  load(range?: DateRange): Promise<Store>
  loadTransactions(f: TxFilter): Promise<Transaction[]>
  loadCategories(): Promise<Category[]>
  loadRules(): Promise<MerchantRule[]>
  usedCategoryIds(): Promise<string[]>
  commit(c: Commit): Promise<void>
  /** 가져오기용 조회 (DB 왕복 1회) */
  loadForImport(txKeys: string[], fileHash: string): Promise<ImportContext>
  /** 가져오기 저장: 이력·거래·원본을 한 번에 (DB 왕복 1회, 원자적) */
  commitImport(c: ImportCommit): Promise<void>
  failures(kind: AttemptKind, ip: string, sinceIso: string): Promise<{ ip: number; total: number }>
  recordAttempt(kind: AttemptKind, ip: string, ok: boolean): Promise<void>

  // 구성원 (처음 조회 시 기본 구성원 생성)
  loadMembers(): Promise<MemberRow[]>
  saveMembers(rows: MemberRow[]): Promise<void>
  // 개인 가계부
  listLedger(memberId: string, range: DateRange): Promise<LedgerEntry[]>
  saveLedger(e: LedgerEntry): Promise<void>
  deleteLedger(memberId: string, id: string): Promise<boolean>
  /** 기간 내 구성원별 직접 입력 합계 */
  ledgerTotals(range: DateRange): Promise<Record<string, number>>
  // 월 정산
  listSettlements(limit: number): Promise<Settlement[]>
  getSettlement(month: string): Promise<Settlement | null>
  saveSettlement(s: Settlement): Promise<void>
  deleteSettlement(month: string): Promise<void>
  // 설정
  getSetting<T>(key: string): Promise<T | null>
  setSetting(key: string, value: unknown): Promise<void>
  // 결제수단
  loadSources(): Promise<PaymentSource[]>
  saveSources(rows: PaymentSource[]): Promise<void>
  /** 직접 추가·개인 가계부 연동 거래 삭제 */
  deleteTransactions(ids: string[]): Promise<void>
  /** (DB 저장소만) 지금 연결을 닫고 새로 엶. 시간 초과·끊긴 연결 뒤에 호출 */
  reset?(): void
}

/** 예전 데이터 보정: 결제수단·결제방식·출처 기본값 (파일 저장소용, Postgres 는 SQL 로 이전) */
export function withTxDefaults(t: Transaction): Transaction {
  return {
    ...t,
    member_id: t.member_id ?? null,
    source_id: t.source_id ?? (/^\d{4}$/.test(t.card_last4 ?? '') ? cardSourceId('samsung_card', t.card_last4) : null),
    method: t.method ?? 'card',
    origin: t.origin ?? 'import',
    ledger_entry_id: t.ledger_entry_id ?? null,
  }
}

/** 거래 필터 (파일 저장소·테스트용) */
export function filterTx(txs: Transaction[], f: TxFilter): Transaction[] {
  const ids = f.ids ? new Set(f.ids) : null
  return txs.filter(
    (t) =>
      (!f.from || t.approved_date >= f.from) &&
      (!f.to || t.approved_date <= f.to) &&
      (!ids || ids.has(t.id)) &&
      (!f.merchantNorm || t.merchant_norm === f.merchantNorm) &&
      (!f.memberId || t.member_id === f.memberId),
  )
}

/** 커밋 내용을 저장소 객체에 반영 (파일 저장소용, 테스트 대상) */
export function applyCommit(s: Store, c: Commit): Store {
  let transactions = s.transactions
  if (c.upsertTransactions?.length) {
    const byId = new Map(transactions.map((t, i) => [t.id, i]))
    transactions = transactions.slice()
    for (const t of c.upsertTransactions) {
      const i = byId.get(t.id)
      if (i === undefined) transactions.push(t)
      else transactions[i] = t
    }
    transactions.sort((a, b) => (a.approved_at < b.approved_at ? 1 : a.approved_at > b.approved_at ? -1 : 0))
  }
  return {
    transactions,
    categories: c.categories ?? s.categories,
    rules: c.rules ?? s.rules,
    imports: c.importReport ? [c.importReport, ...s.imports] : s.imports,
  }
}

const FILES = {
  transactions: 'transactions.json',
  transactionsCsv: 'transactions.csv',
  categories: 'categories.json',
  rules: 'merchant_rules.json',
  imports: 'imports.json',
  members: 'members.json',
  ledger: 'ledger_entries.json',
  settlements: 'settlements.json',
  settings: 'settings.json',
  sources: 'payment_sources.json',
} as const

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as T
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw e
  }
}

/** 임시 파일에 쓴 뒤 rename → 쓰는 도중 중단돼도 기존 파일이 깨지지 않음 */
export async function writeAtomic(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, content, 'utf8')
  await fs.rename(tmp, file)
}

/** 로컬 개발용: data/ 폴더 JSON·CSV 저장 (DATABASE_URL 이 없을 때) */
export class FileRepo implements Repo {
  private queue: Promise<unknown> = Promise.resolve()
  private attempts: { kind: AttemptKind; ip: string; ok: boolean; at: string }[] = []

  constructor(readonly dir: string) {}

  private p(name: string) {
    return path.join(this.dir, name)
  }

  async load(range: DateRange = {}): Promise<Store> {
    const [all, categories, rules, imports] = await Promise.all([
      readJson<Transaction[]>(this.p(FILES.transactions), []),
      readJson<Category[]>(this.p(FILES.categories), DEFAULT_CATEGORIES),
      readJson<MerchantRule[]>(this.p(FILES.rules), defaultRules()),
      readJson<ImportReport[]>(this.p(FILES.imports), []),
    ])
    // 예전 파일에는 member_id 가 없을 수 있음
    const transactions = filterTx(all, range).map(withTxDefaults)
    return { transactions, categories, rules, imports, sources: await this.loadSources() }
  }

  async loadTransactions(f: TxFilter): Promise<Transaction[]> {
    return (await this.load()).transactions.filter((t) => filterTx([t], f).length > 0)
  }

  async loadCategories(): Promise<Category[]> {
    return readJson<Category[]>(this.p(FILES.categories), DEFAULT_CATEGORIES)
  }

  async loadRules(): Promise<MerchantRule[]> {
    return readJson<MerchantRule[]>(this.p(FILES.rules), defaultRules())
  }

  async usedCategoryIds(): Promise<string[]> {
    const s = await this.load()
    const ledger = await readJson<LedgerEntry[]>(this.p(FILES.ledger), [])
    return [...new Set([...s.transactions.map((t) => t.category_id), ...s.rules.map((r) => r.category_id), ...ledger.map((e) => e.category_id)])]
  }

  /** 파일 쓰기를 한 줄로 세워 동시 요청에도 내용이 섞이지 않게 함 */
  private write(fn: () => Promise<void>): Promise<void> {
    const run = this.queue.then(fn)
    this.queue = run.catch(() => undefined)
    return run
  }

  private async putJson(name: string, data: unknown) {
    await fs.mkdir(this.dir, { recursive: true })
    await writeAtomic(this.p(name), JSON.stringify(data, null, 2))
  }

  async loadMembers(): Promise<MemberRow[]> {
    const rows = await readJson<MemberRow[] | null>(this.p(FILES.members), null)
    if (rows) return rows.sort((a, b) => a.sort - b.sort)
    await this.write(() => this.putJson(FILES.members, DEFAULT_MEMBERS))
    return DEFAULT_MEMBERS.map((m) => ({ ...m }))
  }

  saveMembers(rows: MemberRow[]): Promise<void> {
    return this.write(async () => {
      const cur = await readJson<MemberRow[]>(this.p(FILES.members), DEFAULT_MEMBERS)
      const byId = new Map(cur.map((m) => [m.id, m]))
      for (const r of rows) byId.set(r.id, r)
      await this.putJson(FILES.members, [...byId.values()])
    })
  }

  async listLedger(memberId: string, range: DateRange): Promise<LedgerEntry[]> {
    const all = (await readJson<LedgerEntry[]>(this.p(FILES.ledger), [])).map((e) => ({ ...e, share_to_family: e.share_to_family ?? true, source_id: e.source_id ?? 'src_cash' }))
    return all
      .filter((e) => e.member_id === memberId && (!range.from || e.date >= range.from) && (!range.to || e.date <= range.to))
      .sort((a, b) => (a.date === b.date ? b.created_at.localeCompare(a.created_at) : b.date.localeCompare(a.date)))
  }

  saveLedger(e: LedgerEntry): Promise<void> {
    return this.write(async () => {
      const all = await readJson<LedgerEntry[]>(this.p(FILES.ledger), [])
      const i = all.findIndex((x) => x.id === e.id)
      if (i >= 0) all[i] = e
      else all.push(e)
      await this.putJson(FILES.ledger, all)
    })
  }

  async deleteLedger(memberId: string, id: string): Promise<boolean> {
    let found = false
    await this.write(async () => {
      const all = await readJson<LedgerEntry[]>(this.p(FILES.ledger), [])
      const next = all.filter((x) => !(x.id === id && x.member_id === memberId))
      found = next.length !== all.length
      await this.putJson(FILES.ledger, next)
    })
    return found
  }

  async ledgerTotals(range: DateRange): Promise<Record<string, number>> {
    const all = await readJson<LedgerEntry[]>(this.p(FILES.ledger), [])
    const out: Record<string, number> = {}
    for (const e of all) if ((!range.from || e.date >= range.from) && (!range.to || e.date <= range.to)) out[e.member_id] = (out[e.member_id] ?? 0) + e.amount
    return out
  }

  async listSettlements(limit: number): Promise<Settlement[]> {
    const all = await readJson<Settlement[]>(this.p(FILES.settlements), [])
    return all.sort((a, b) => b.month.localeCompare(a.month)).slice(0, limit)
  }

  async getSettlement(month: string): Promise<Settlement | null> {
    return (await readJson<Settlement[]>(this.p(FILES.settlements), [])).find((s) => s.month === month) ?? null
  }

  saveSettlement(st: Settlement): Promise<void> {
    return this.write(async () => {
      const all = (await readJson<Settlement[]>(this.p(FILES.settlements), [])).filter((s) => s.month !== st.month)
      await this.putJson(FILES.settlements, [...all, st])
    })
  }

  deleteSettlement(month: string): Promise<void> {
    return this.write(async () => {
      const all = await readJson<Settlement[]>(this.p(FILES.settlements), [])
      await this.putJson(FILES.settlements, all.filter((s) => s.month !== month))
    })
  }

  async getSetting<T>(key: string): Promise<T | null> {
    const all = await readJson<Record<string, unknown>>(this.p(FILES.settings), {})
    return (all[key] as T) ?? null
  }

  setSetting(key: string, value: unknown): Promise<void> {
    return this.write(async () => {
      const all = await readJson<Record<string, unknown>>(this.p(FILES.settings), {})
      all[key] = value
      await this.putJson(FILES.settings, all)
    })
  }

  async loadSources(): Promise<PaymentSource[]> {
    const saved = await readJson<PaymentSource[]>(this.p(FILES.sources), [])
    const byId = new Map([...DEFAULT_SOURCES, ...saved].map((x) => [x.id, x]))
    // 예전 삼성카드 거래의 카드 끝4자리별 결제수단 자동 생성
    const txs = await readJson<Transaction[]>(this.p(FILES.transactions), [])
    for (const t of txs) {
      if (t.source_id || !/^\d{4}$/.test(t.card_last4 ?? '')) continue
      const id = cardSourceId('samsung_card', t.card_last4)
      if (!byId.has(id)) byId.set(id, { id, kind: 'card', institution: 'samsung_card', name: `삼성카드 ${t.card_last4}`, last4: t.card_last4, member_id: null, active: true, sort: 10 })
    }
    return [...byId.values()].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
  }

  saveSources(rows: PaymentSource[]): Promise<void> {
    return this.write(async () => {
      const cur = await readJson<PaymentSource[]>(this.p(FILES.sources), [])
      const byId = new Map(cur.map((x) => [x.id, x]))
      for (const r of rows) byId.set(r.id, r)
      await this.putJson(FILES.sources, [...byId.values()])
    })
  }

  deleteTransactions(ids: string[]): Promise<void> {
    const drop = new Set(ids)
    return this.write(async () => {
      const all = await readJson<Transaction[]>(this.p(FILES.transactions), [])
      const next = all.filter((t) => !drop.has(t.id))
      await this.putJson(FILES.transactions, next)
      await writeAtomic(this.p(FILES.transactionsCsv), transactionsToCsv(next.map(withTxDefaults)))
    })
  }

  commit(c: Commit): Promise<void> {
    const run = this.queue.then(async () => {
      const s = applyCommit(await this.load({}), c)
      await fs.mkdir(this.dir, { recursive: true })
      await writeAtomic(this.p(FILES.transactions), JSON.stringify(s.transactions, null, 2))
      await writeAtomic(this.p(FILES.transactionsCsv), transactionsToCsv(s.transactions))
      await writeAtomic(this.p(FILES.categories), JSON.stringify(s.categories, null, 2))
      await writeAtomic(this.p(FILES.rules), JSON.stringify(s.rules, null, 2))
      await writeAtomic(this.p(FILES.imports), JSON.stringify(s.imports, null, 2))
    })
    this.queue = run.catch(() => undefined)
    return run
  }

  async loadForImport(txKeys: string[], fileHash: string): Promise<ImportContext> {
    const s = await this.load()
    const keys = new Set(txKeys)
    return {
      store: { ...s, transactions: s.transactions.filter((t) => keys.has(t.tx_key)), imports: [] },
      duplicateFile: s.imports.some((i) => i.file_hash === fileHash),
    }
  }

  async commitImport(c: ImportCommit): Promise<void> {
    if (c.sources?.length) await this.saveSources(c.sources)
    await this.commit({ upsertTransactions: c.upserts, importReport: c.report })
    if (c.raw) {
      const dir = this.p('raw')
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(path.join(dir, `${c.raw.hash}.xlsx`), c.raw.content)
    }
  }

  async failures(kind: AttemptKind, ip: string, sinceIso: string) {
    const recent = this.attempts.filter((a) => a.kind === kind && !a.ok && a.at >= sinceIso)
    return { ip: recent.filter((a) => a.ip === ip).length, total: recent.length }
  }

  async recordAttempt(kind: AttemptKind, ip: string, ok: boolean) {
    this.attempts.push({ kind, ip, ok, at: new Date().toISOString() })
    if (this.attempts.length > 5000) this.attempts.splice(0, 1000)
  }
}
