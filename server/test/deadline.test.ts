import { describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { createHandler, withDeadline } from '../src/handler'
import { signToken } from '../src/auth'
import { FileRepo, type Repo } from '../src/repo'
import { isDbTimeout, isDbUnreachable, IDLE_RESET_MS, PgRepo } from '../src/pgRepo'
import { HEADER, row } from '../../core/test/helpers'

const SECRET = 'y'.repeat(40)
const cookie = () => `tt_session=${signToken('viewer', SECRET, Math.floor(Date.now() / 1000))}; tt_admin=${signToken('admin', SECRET, Math.floor(Date.now() / 1000))}`

function xlsxFile(rows: unknown[][], name: string) {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([HEADER, ...rows]), '■ 국내이용내역')
  return new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], name)
}

/** 호출 기록·지연을 넣을 수 있는 저장소 */
function spyRepo(dir: string, delay: Partial<Record<keyof Repo, number>> = {}) {
  const real = new FileRepo(dir)
  const calls: string[] = []
  const repo = new Proxy(real, {
    get(t, k: string) {
      const v = (t as unknown as Record<string, unknown>)[k]
      if (typeof v !== 'function') return v
      return async (...a: unknown[]) => {
        calls.push(k)
        if (delay[k as keyof Repo]) await new Promise((r) => setTimeout(r, delay[k as keyof Repo]))
        return (v as (...x: unknown[]) => Promise<unknown>).apply(t, a)
      }
    },
  }) as Repo
  return { repo, calls }
}

function handler(repo: Repo) {
  return createHandler({ repo, entraPass: '1', managePass: '2', sessionSecret: SECRET, verifyTurnstile: async () => true })
}

function importReq(files: File[]) {
  const fd = new FormData()
  files.forEach((f) => fd.append('files', f))
  return new Request('https://t.test/api/import', { method: 'POST', body: fd, headers: { cookie: cookie() } })
}

describe('시간 제한·DB 왕복 최소화', () => {
  it('[DL-01] withDeadline: 제한 안이면 결과, 넘으면 거부', async () => {
    await expect(withDeadline(Promise.resolve(1), 50)).resolves.toBe(1)
    await expect(withDeadline(new Promise((r) => setTimeout(r, 200)), 30)).rejects.toThrow()
  })

  it('[DL-02] 가져오기는 전체 조회 없이 필요한 것만 조회, 저장 1번 (DB 호출 5회 이하)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tt-'))
    const { repo, calls } = spyRepo(dir)
    const res = await handler(repo)(importReq([xlsxFile([row('2026.11.01', '10:00:00', 'A', 1000, '1')], 'a.xlsx')]))
    expect(res.status).toBe(200)
    expect((await res.json())[0]).toMatchObject({ added: 1 })
    // 전체 거래 조회(load) 없이: 프로필·결제수단·기존 거래·구성원 조회 → 저장 1번
    expect(calls).not.toContain('load')
    expect(calls.filter((x) => x === 'commitImport')).toHaveLength(1)
    expect(calls.length).toBeLessThanOrEqual(5)
    rmSync(dir, { recursive: true, force: true })
  })

  it('[DL-03] 기존 거래와 겹치는 파일도 정확히 병합 (부분 조회로도 중복 없음)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tt-'))
    const h = handler(new FileRepo(dir))
    await h(importReq([xlsxFile([row('2026.11.01', '10:00:00', 'A', 1000, '1', ' '), row('2026.11.02', '10:00:00', 'B', 2000, '2')], 'a.xlsx')]))
    const res = await h(importReq([xlsxFile([row('2026.11.01', '10:00:00', 'A', 1000, '1', '20261213'), row('2026.11.03', '10:00:00', 'C', 3000, '3')], 'b.xlsx')]))
    expect((await res.json())[0]).toMatchObject({ added: 1, updated: 1, unchanged: 0, duplicate_file: false })
    const s = await new FileRepo(dir).load()
    expect(s.transactions.map((t) => t.merchant_raw)).toEqual(['C', 'B', 'A'])
    expect(s.transactions.find((t) => t.merchant_raw === 'A')!.settle_date).toBe('2026-12-13')
    rmSync(dir, { recursive: true, force: true })
  })

  it('[DL-04] DB가 마감 시간을 넘기면 함수가 죽지 않고 파일별 안내 메시지 (200)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tt-'))
    const { repo } = spyRepo(dir, { commitImport: 9000 })
    const res = await handler(repo)(importReq([xlsxFile([row('2026.11.01', '10:00:00', 'A', 1, '1')], 'slow.xlsx')]))
    expect(res.status).toBe(200)
    expect((await res.json())[0]).toEqual({ file_name: 'slow.xlsx', error: expect.stringMatching(/DB 응답이 늦어/) })
    rmSync(dir, { recursive: true, force: true })
  }, 15000)

  it('[DL-05] 조회 API 가 마감 시간을 넘기면 503 + 안내 메시지 (502/504 대신)', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tt-'))
    const { repo } = spyRepo(dir, { load: 9000 })
    const res = await handler(repo)(new Request('https://t.test/api/state', { headers: { cookie: cookie() } }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toMatch(/DB 응답이 늦습니다/)
    rmSync(dir, { recursive: true, force: true })
  }, 15000)

  it('[DL-06] Postgres 시간 초과·잠금 대기 오류 코드 판별', () => {
    expect(isDbTimeout({ code: '57014' })).toBe(true) // statement_timeout
    expect(isDbTimeout({ code: '55P03' })).toBe(true) // lock_timeout
    expect(isDbTimeout({ code: 'CONNECT_TIMEOUT' })).toBe(true)
    expect(isDbTimeout({ code: '23505' })).toBe(false) // unique 위반은 다른 오류
    expect(isDbTimeout(new Error('x'))).toBe(false)
  })
})

describe('설정·연결 오류 안내', () => {
  it('[CF-01] DATABASE_URL 형식이 틀려도 함수가 죽지 않고 원인 안내 (값은 노출 안 함)', async () => {
    const { handlerFromEnv } = await import('../src/config')
    const keep = { ...process.env }
    Object.assign(process.env, { ENTRA_PASS: '1', MANAGE_PASS: '2', SESSION_SECRET: 'z'.repeat(40), TURNSTILE_SECRET_KEY: 't', DATABASE_URL: 'postgresql://u:secret-pw@@host:6543 /postgres' })
    try {
      const res = await handlerFromEnv({ requireDb: true })(new Request('https://t.test/api/session'))
      const body = await res.text()
      expect(res.status).toBe(500)
      expect(body).toMatch(/DATABASE_URL 형식/)
      expect(body).not.toMatch(/secret-pw/)
    } finally {
      process.env = keep
    }
  })

  it('[CF-02] 필수 환경변수 누락 시 이름만 안내', async () => {
    const { handlerFromEnv } = await import('../src/config')
    const keep = { ...process.env }
    for (const k of ['ENTRA_PASS', 'MANAGE_PASS', 'SESSION_SECRET', 'TURNSTILE_SECRET_KEY', 'DATABASE_URL']) delete process.env[k]
    try {
      const res = await handlerFromEnv({ requireDb: true })(new Request('https://t.test/api/session'))
      expect(res.status).toBe(500)
      expect((await res.json()).error).toMatch(/ENTRA_PASS, MANAGE_PASS, SESSION_SECRET, TURNSTILE_SECRET_KEY, DATABASE_URL/)
    } finally {
      process.env = keep
    }
  })

  it('[CF-03] DB 연결 거부·인증 실패 코드 판별', async () => {
    const { isDbUnreachable } = await import('../src/pgRepo')
    expect(isDbUnreachable({ code: 'ECONNREFUSED' })).toBe(true)
    expect(isDbUnreachable({ code: '28P01' })).toBe(true) // 비밀번호 불일치
    expect(isDbUnreachable({ code: '57014' })).toBe(false)
  })
})

describe('끊긴 연결 복구', () => {
  /** 첫 호출만 응답 없이 멈추는 저장소 (잠들었다 깬 함수의 끊긴 연결 흉내) */
  function staleOnce(dir: string, method: keyof Repo) {
    const real = new FileRepo(dir)
    const calls: string[] = []
    let resets = 0
    let stuck = true
    const repo = new Proxy(real, {
      get(t, k: string) {
        if (k === 'reset') return () => { resets++; stuck = false }
        const v = (t as unknown as Record<string, unknown>)[k]
        if (typeof v !== 'function') return v
        return (...a: unknown[]) => {
          calls.push(k)
          if (k === method && stuck) return new Promise(() => {})
          return (v as (...x: unknown[]) => Promise<unknown>).apply(t, a)
        }
      },
    }) as Repo
    return { repo, calls, resets: () => resets }
  }

  it('[RC-01] 조회가 응답 없이 멈추면 연결을 새로 열어 한 번 더 시도 → 정상 응답', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tt-'))
    const { repo, calls, resets } = staleOnce(dir, 'load')
    const res = await handler(repo)(new Request('https://t.test/api/state', { headers: { cookie: cookie() } }))
    expect(res.status).toBe(200)
    expect(calls.filter((x) => x === 'load')).toHaveLength(2)
    expect(resets()).toBe(1)
    rmSync(dir, { recursive: true, force: true })
  }, 15000)

  it('[RC-02] 저장은 재시도하지 않음(이중 저장 방지), 연결은 닫고 503 안내', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tt-'))
    const { repo, calls, resets } = staleOnce(dir, 'commitImport')
    const res = await handler(repo)(importReq([xlsxFile([row('2026.11.01', '10:00:00', 'A', 1, '1')], 'a.xlsx')]))
    expect((await res.json())[0].error).toMatch(/DB 응답이 늦어/)
    expect(calls.filter((x) => x === 'commitImport')).toHaveLength(1)
    expect(resets()).toBe(1)
    rmSync(dir, { recursive: true, force: true })
  }, 15000)

  it('[RC-03] 오래 쉰 연결은 쓰기 전에 새로 엶, 바로 이어진 호출은 같은 연결', () => {
    vi.useFakeTimers()
    try {
      const pg = new PgRepo('postgres://u:p@127.0.0.1:1/db') // 쿼리 전에는 접속하지 않음
      const db = () => (pg as unknown as { db: unknown }).db
      const first = db()
      vi.advanceTimersByTime(1000)
      expect(db()).toBe(first)
      vi.advanceTimersByTime(IDLE_RESET_MS + 1)
      const second = db()
      expect(second).not.toBe(first)
      pg.reset()
      expect(db()).not.toBe(second)
    } finally {
      vi.useRealTimers()
    }
  })

  it('[RC-04] 오류 판별: 끊긴 연결·풀러 한도 초과는 "늦음", 계정 없음은 "연결 불가"', () => {
    expect(isDbTimeout({ code: 'CONNECTION_CLOSED' })).toBe(true)
    expect(isDbTimeout({ code: 'XX000', message: 'Max client connections reached' })).toBe(true)
    expect(isDbUnreachable({ code: 'XX000', message: 'Max client connections reached' })).toBe(false)
    expect(isDbUnreachable({ code: 'XX000', message: 'Tenant or user not found' })).toBe(true)
    expect(isDbTimeout({ code: 'XX000', message: 'Tenant or user not found' })).toBe(false)
  })
})
