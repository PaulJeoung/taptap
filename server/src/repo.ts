import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { Category, ImportReport, MerchantRule, Store, Transaction } from '../../core/src/types'
import { DEFAULT_CATEGORIES, defaultRules } from '../../core/src/categorize'
import { transactionsToCsv } from '../../core/src/csv'

/** 한 요청에서 바뀐 것만 저장 */
export interface Commit {
  upsertTransactions?: Transaction[]
  categories?: Category[] // 전체 교체
  rules?: MerchantRule[] // 전체 교체
  importReport?: ImportReport
}

export type AttemptKind = 'entry' | 'manage'

/** 가져오기 1건에 필요한 최소 데이터 */
export interface ImportContext {
  store: Store // transactions 는 이번 파일의 tx_key 에 해당하는 기존 거래만
  duplicateFile: boolean
}

export interface ImportCommit {
  report: ImportReport
  upserts: Transaction[]
  raw?: { hash: string; fileName: string; content: Uint8Array }
}

export interface Repo {
  load(): Promise<Store>
  commit(c: Commit): Promise<void>
  /** 가져오기용 조회 (DB 왕복 1회) */
  loadForImport(txKeys: string[], fileHash: string): Promise<ImportContext>
  /** 가져오기 저장: 이력·거래·원본을 한 번에 (DB 왕복 1회, 원자적) */
  commitImport(c: ImportCommit): Promise<void>
  failures(kind: AttemptKind, ip: string, sinceIso: string): Promise<{ ip: number; total: number }>
  recordAttempt(kind: AttemptKind, ip: string, ok: boolean): Promise<void>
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

  async load(): Promise<Store> {
    const [transactions, categories, rules, imports] = await Promise.all([
      readJson<Transaction[]>(this.p(FILES.transactions), []),
      readJson<Category[]>(this.p(FILES.categories), DEFAULT_CATEGORIES),
      readJson<MerchantRule[]>(this.p(FILES.rules), defaultRules()),
      readJson<ImportReport[]>(this.p(FILES.imports), []),
    ])
    return { transactions, categories, rules, imports }
  }

  commit(c: Commit): Promise<void> {
    const run = this.queue.then(async () => {
      const s = applyCommit(await this.load(), c)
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
