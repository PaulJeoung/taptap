import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { applyCommit } from '../src/repo'
import { SCHEMA_SQL } from '../src/schemaSql'
import { emptyStore, tx } from '../../core/test/helpers'

// vitest 는 프로젝트 루트에서 실행됨
const sql = readFileSync('db/supabase.sql', 'utf8')
const TABLES = ['categories', 'merchant_rules', 'imports', 'transactions', 'raw_files', 'login_attempts']

describe('Supabase 스키마 (기존 프로젝트와 분리)', () => {
  it('[DB-01] 모든 테이블이 taptap 스키마에만 생성 (public 등 다른 스키마 객체 없음)', () => {
    const creates = [...sql.matchAll(/create (?:table|index)[^;]*?(?:on )?(\w+)\.(\w+)/gi)].map((m) => m[1])
    expect(creates.length).toBeGreaterThan(6)
    expect(new Set(creates)).toEqual(new Set(['taptap']))
    expect(sql).not.toMatch(/\bpublic\.\w+/i)
    expect(sql).not.toMatch(/drop (table|schema)/i)
  })

  it('[DB-02] 모든 테이블 RLS 활성화 + taptap_app 전용 정책', () => {
    for (const t of TABLES) expect(sql).toContain(`'${t}'`)
    expect(sql).toMatch(/enable row level security/)
    expect(sql).toMatch(/to taptap_app using \(true\)/)
  })

  it('[DB-03] anon·authenticated(Supabase API 키) 권한 회수', () => {
    expect(sql).toMatch(/revoke all on schema taptap from public, anon, authenticated/)
    expect(sql).toMatch(/revoke all on all tables in schema taptap from public, anon, authenticated/)
    expect(sql).not.toMatch(/grant [^;]* to (anon|authenticated)/i)
  })

  it('[DB-04] 서버에 포함된 스키마(schemaSql.ts)가 db/supabase.sql 과 동일 (npm run gen:schema)', () => {
    expect(SCHEMA_SQL).toBe(sql)
  })

  it('[DB-05] 역할 SQL 파일에 실제 비밀번호가 들어 있지 않음', () => {
    expect(readFileSync('db/supabase_role.sql', 'utf8')).toMatch(/password 'CHANGE_ME'/)
  })
})

describe('저장소 커밋 반영', () => {
  it('[RP-01] 거래 upsert(id 기준), 업종·규칙 교체, 가져오기 이력 앞에 추가', () => {
    const a = tx({ id: 'a', approved_date: '2026-11-01', amount: 1 })
    const b = tx({ id: 'b', approved_date: '2026-11-03', amount: 2 })
    const base = { ...emptyStore(), transactions: [a] }
    const next = applyCommit(base, {
      upsertTransactions: [{ ...a, memo: '수정' }, b],
      categories: base.categories.slice(0, 3),
      importReport: { id: 'imp' } as never,
    })
    expect(next.transactions.map((t) => [t.id, t.memo])).toEqual([['b', ''], ['a', '수정']]) // 최신순
    expect(next.categories).toHaveLength(3)
    expect(next.rules).toBe(base.rules)
    expect(next.imports.map((i) => i.id)).toEqual(['imp'])
  })
})

describe('Postgres 파라미터 전달', () => {
  it('[DB-06] jsonb 파라미터를 문자열(JSON.stringify)로 넘기지 않음 — 이중 JSON 으로 "non-array" 오류가 났던 회귀 방지', () => {
    const src = readFileSync('server/src/pgRepo.ts', 'utf8')
    expect(src).not.toMatch(/JSON\.stringify\(/)
    expect(src).toMatch(/this\.sql\.json\(/)
  })
})
