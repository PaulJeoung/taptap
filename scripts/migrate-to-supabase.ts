/**
 * 로컬 data/ 폴더의 기존 데이터를 Supabase(taptap 스키마)로 1회 이전.
 *   npm run migrate:supabase
 * .env 의 DATABASE_URL 사용. 여러 번 실행해도 tx_key 기준으로 덮어쓰기만 하므로 중복되지 않음.
 */
import { existsSync } from 'node:fs'
import path from 'node:path'
import { FileRepo } from '../server/src/repo'
import { PgRepo } from '../server/src/pgRepo'

if (existsSync('.env')) process.loadEnvFile('.env')
const url = process.env.DATABASE_URL
if (!url) {
  console.error('.env 에 DATABASE_URL 이 없습니다.')
  process.exit(1)
}

const src = await new FileRepo(path.resolve(process.env.DATA_DIR ?? 'data')).load()
console.log(`로컬 데이터: 거래 ${src.transactions.length}건, 업종 ${src.categories.length}개, 규칙 ${src.rules.length}개, 가져오기 이력 ${src.imports.length}건`)

const pg = new PgRepo(url)
const before = await pg.load()
const existingImports = new Set(before.imports.map((i) => i.id))

// 업종·규칙 → 거래 순서로 한 트랜잭션씩
await pg.commit({ categories: src.categories, rules: src.rules })
for (const r of src.imports.filter((i) => !existingImports.has(i.id)).reverse()) await pg.commit({ importReport: r })
await pg.commit({ upsertTransactions: src.transactions })

const after = await pg.load()
console.log(`Supabase: 거래 ${before.transactions.length} → ${after.transactions.length}건, 가져오기 이력 ${after.imports.length}건`)
const sum = (xs: { amount: number; status: string }[]) => xs.filter((t) => t.status === 'approved').reduce((s, t) => s + t.amount, 0)
console.log(`합계 확인: 로컬 ${sum(src.transactions).toLocaleString()}원 / Supabase ${sum(after.transactions).toLocaleString()}원`)
process.exit(0)
