import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { createHandler } from '../src/handler'
import { FileRepo } from '../src/repo'
import { HEADER, row } from '../../core/test/helpers'
import { BOM, parseCsv } from '../../core/src/csv'

const ENTRA = '1016'
const MANAGE = 'test-manage-9999'
const SECRET = 'x'.repeat(40)
const BASE = 'https://taptap.example.test'
const dirs: string[] = []

function setup(turnstileOk = true) {
  const dir = mkdtempSync(path.join(tmpdir(), 'taptap-'))
  dirs.push(dir)
  const handle = createHandler({
    repo: new FileRepo(dir),
    entraPass: ENTRA,
    managePass: MANAGE,
    sessionSecret: SECRET,
    verifyTurnstile: async (t) => turnstileOk && t === 'ok-token',
  })
  let cookies: Record<string, string> = {}
  const call = async (method: string, p: string, body?: unknown, extra: HeadersInit = {}) => {
    const headers = new Headers(extra)
    const jar = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ')
    if (jar) headers.set('cookie', jar)
    let payload: BodyInit | undefined
    if (body instanceof FormData) payload = body
    else if (body !== undefined) {
      headers.set('content-type', 'application/json')
      payload = JSON.stringify(body)
    }
    if (!headers.has('x-nf-client-connection-ip')) headers.set('x-nf-client-connection-ip', '1.1.1.1')
    const res = await handle(new Request(`${BASE}${p}`, { method, headers, body: payload }))
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';')
      const [k, v] = kv.split('=')
      if (/Max-Age=0/.test(c)) delete cookies[k]
      else cookies[k] = v
    }
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer()) // BOM 확인용
    let data: any = text
    try {
      data = JSON.parse(text)
    } catch {
      /* 파일 다운로드 */
    }
    return { status: res.status, data, headers: res.headers, raw: res }
  }
  const login = () => call('POST', '/api/auth/login', { pass: ENTRA, turnstileToken: 'ok-token' })
  const admin = () => call('POST', '/api/auth/admin', { pass: MANAGE })
  return { dir, call, login, admin, cookies: () => cookies, clear: () => (cookies = {}) }
}

function xlsx(rows: unknown[][], name = '카드내역.xlsx') {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([HEADER, ...rows]), '■ 국내이용내역')
  const fd = new FormData()
  fd.append('files', new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], name))
  return fd
}

afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

describe('입장 (봇 확인 + 입장 번호)', () => {
  it('[AU-01] 로그인 전에는 데이터 API 가 모두 401', async () => {
    const t = setup()
    expect((await t.call('GET', '/api/state')).status).toBe(401)
    expect((await t.call('PATCH', '/api/transactions/x', { memo: 'a' })).status).toBe(401)
    expect((await t.call('POST', '/api/import', xlsx([]))).status).toBe(401)
    expect((await t.call('GET', '/api/export/transactions.csv')).status).toBe(401)
    expect((await t.call('GET', '/api/session')).data).toEqual({ viewer: false, admin: false, adminExp: null })
  })

  it('[AU-02] 봇 확인 실패 시 번호가 맞아도 거부', async () => {
    const t = setup(false)
    const r = await t.login()
    expect(r.status).toBe(400)
    expect(r.data.error).toMatch(/봇 확인/)
    expect(t.cookies()).toEqual({})
  })

  it('[AU-03] 번호가 틀리면 401, 맞으면 HttpOnly·Secure·SameSite=Strict 쿠키 발급', async () => {
    const t = setup()
    expect((await t.call('POST', '/api/auth/login', { pass: '0000', turnstileToken: 'ok-token' })).status).toBe(401)
    const ok = await t.login()
    expect(ok.status).toBe(200)
    const c = ok.raw.headers.getSetCookie()[0]
    expect(c).toMatch(/^tt_session=/)
    expect(c).toMatch(/HttpOnly/)
    expect(c).toMatch(/Secure/)
    expect(c).toMatch(/SameSite=Strict/)
    expect((await t.call('GET', '/api/session')).data).toMatchObject({ viewer: true, admin: false })
    expect((await t.call('GET', '/api/state')).status).toBe(200)
  })

  it('[AU-04] 위조·변조된 쿠키는 무시', async () => {
    const t = setup()
    await t.login()
    // 서명 중간 글자를 바꿈 (마지막 글자는 base64 패딩 비트라 바꿔도 같은 값일 수 있음)
    const tok = t.cookies().tt_session
    const i = tok.indexOf('.') + 5
    const forged = tok.slice(0, i) + (tok[i] === 'A' ? 'B' : 'A') + tok.slice(i + 1)
    t.clear()
    expect((await t.call('GET', '/api/state', undefined, { cookie: `tt_session=${forged}` })).status).toBe(401)
    expect((await t.call('GET', '/api/state', undefined, { cookie: 'tt_session=eyJyIjoidmlld2VyIiwiZXhwIjo5OTk5OTk5OTk5fQ.abc' })).status).toBe(401)
  })

  it('[AU-05] 같은 IP 5번 실패하면 15분 잠금 (맞는 번호도 거부)', async () => {
    const t = setup()
    for (let i = 0; i < 5; i++) expect((await t.call('POST', '/api/auth/login', { pass: String(i), turnstileToken: 'ok-token' })).status).toBe(401)
    const locked = await t.login()
    expect(locked.status).toBe(429)
    expect(locked.data.error).toMatch(/잠겼습니다/)
    // 다른 IP 는 영향 없음
    expect((await t.call('POST', '/api/auth/login', { pass: ENTRA, turnstileToken: 'ok-token' }, { 'x-nf-client-connection-ip': '2.2.2.2' })).status).toBe(200)
  })

  it('[AU-06] IP를 바꿔가며 시도해도 전체 30번 실패면 잠금', async () => {
    const t = setup()
    for (let i = 0; i < 30; i++)
      await t.call('POST', '/api/auth/login', { pass: 'bad', turnstileToken: 'ok-token' }, { 'x-nf-client-connection-ip': `9.9.9.${i}` })
    expect((await t.call('POST', '/api/auth/login', { pass: ENTRA, turnstileToken: 'ok-token' }, { 'x-nf-client-connection-ip': '3.3.3.3' })).status).toBe(429)
  })

  it('[AU-07] 다른 사이트(Origin)에서 보낸 쓰기 요청 차단', async () => {
    const t = setup()
    const r = await t.call('POST', '/api/auth/login', { pass: ENTRA, turnstileToken: 'ok-token' }, { origin: 'https://evil.example', host: 'taptap.example.test' })
    expect(r.status).toBe(403)
    const same = await t.call('POST', '/api/auth/login', { pass: ENTRA, turnstileToken: 'ok-token' }, { origin: BASE, host: 'taptap.example.test' })
    expect(same.status).toBe(200)
  })

  it('[AU-08] 로그아웃하면 입장·관리 쿠키 모두 삭제', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    await t.call('POST', '/api/auth/logout', { scope: 'all' })
    expect(t.cookies()).toEqual({})
    expect((await t.call('GET', '/api/state')).status).toBe(401)
  })
})

describe('관리 (관리 번호)', () => {
  it('[AD-01] 입장만 한 상태에서 관리 기능은 403 (가져오기·내보내기·예산·규칙·가맹점 전체 적용)', async () => {
    const t = setup()
    await t.login()
    expect((await t.call('POST', '/api/import', xlsx([]))).status).toBe(403)
    expect((await t.call('GET', '/api/export/transactions.csv')).status).toBe(403)
    expect((await t.call('GET', '/api/export/schema.sql')).status).toBe(403)
    expect((await t.call('PUT', '/api/categories', [])).status).toBe(403)
    expect((await t.call('PUT', '/api/rules', [])).status).toBe(403)
    expect((await t.call('POST', '/api/rules/reapply')).status).toBe(403)
  })

  it('[AD-02] 입장 없이 관리 번호만 넣으면 401', async () => {
    const t = setup()
    expect((await t.admin()).status).toBe(401)
  })

  it('[AD-03] 관리 번호 틀리면 401, 맞으면 관리 쿠키(30분)', async () => {
    const t = setup()
    await t.login()
    expect((await t.call('POST', '/api/auth/admin', { pass: '3109' })).status).toBe(401)
    const ok = await t.admin()
    expect(ok.status).toBe(200)
    expect(ok.raw.headers.getSetCookie()[0]).toMatch(/^tt_admin=.*Max-Age=1800/)
    expect((await t.call('GET', '/api/session')).data).toMatchObject({ viewer: true, admin: true })
  })

  it('[AD-04] 관리 모드만 종료하면 입장은 유지', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    await t.call('POST', '/api/auth/logout', { scope: 'admin' })
    expect((await t.call('GET', '/api/session')).data).toMatchObject({ viewer: true, admin: false })
  })

  it('[AD-05] 관리 토큰을 입장 쿠키 자리에 넣어도 역할이 달라 거부', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    const adminTok = t.cookies().tt_admin
    t.clear()
    expect((await t.call('GET', '/api/state', undefined, { cookie: `tt_admin=${adminTok}` })).status).toBe(401)
  })
})

describe('데이터 기능 (권한 통과 후)', () => {
  let t: ReturnType<typeof setup>
  beforeEach(async () => {
    t = setup()
    await t.login()
    await t.admin()
  })

  it('[SV-01] 처음에는 기본 업종·규칙으로 시작', async () => {
    const s = (await t.call('GET', '/api/state')).data
    expect(s.transactions).toEqual([])
    expect(s.categories.length).toBeGreaterThan(10)
    expect(s.rules.length).toBeGreaterThan(100)
  })

  it('[SV-02] 엑셀 업로드 → 저장, 같은 파일 재업로드 시 중복 없음, 한글 파일명 유지', async () => {
    const rows = [row('2026.11.30', '17:18:46', '쿠팡', 16630, '56120387'), row('2026.11.28', '17:52:27', '쿠팡이츠', 52000, '36502007')]
    const a = await t.call('POST', '/api/import', xlsx(rows))
    expect(a.data[0]).toMatchObject({ file_name: '카드내역.xlsx', added: 2, duplicate_file: false })
    const b = await t.call('POST', '/api/import', xlsx(rows))
    expect(b.data[0]).toMatchObject({ added: 0, unchanged: 2, duplicate_file: true })
    expect(JSON.parse(readFileSync(path.join(t.dir, 'transactions.json'), 'utf8'))).toHaveLength(2)
    expect(readdirSync(path.join(t.dir, 'raw'))).toHaveLength(1)
    expect(readdirSync(t.dir).some((f) => f.endsWith('.tmp'))).toBe(false)
  })

  it('[SV-03] 엑셀 아님·거래 시트 없음은 파일별 오류', async () => {
    const fd = new FormData()
    fd.append('files', new File(['hello'], 'memo.txt'))
    expect((await t.call('POST', '/api/import', fd)).data[0].error).toMatch(/형식을 알 수 없는/) // .txt 는 이제 CSV 로 읽음 → 형식 미인식
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['그냥', '표']]), 'Sheet1')
    const fd2 = new FormData()
    fd2.append('files', new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], 'empty.xlsx'))
    expect((await t.call('POST', '/api/import', fd2)).data[0].error).toMatch(/형식을 알 수 없는/)
  })

  it('[SV-04] 업종 변경: 입장만 하면 1건만, 관리 모드는 가맹점 전체 + 규칙 생성', async () => {
    await t.call('POST', '/api/import', xlsx([row('2026.11.19', '13:15:26', '주식회사 슬로우제이', 17900, '08557957'), row('2026.11.19', '10:44:03', '주식회사 슬로우제이', 25600, '81488903')]))
    const s = (await t.call('GET', '/api/state')).data
    const [a, b] = s.transactions
    // 관리 모드 종료 → 입장 권한만
    await t.call('POST', '/api/auth/logout', { scope: 'admin' })
    expect((await t.call('PATCH', `/api/transactions/${a.id}`, { category_id: 'food', apply_to_merchant: true })).status).toBe(403)
    const one = await t.call('PATCH', `/api/transactions/${a.id}`, { category_id: 'food', memo: '점심' })
    expect(one.status).toBe(200)
    let after = (await t.call('GET', '/api/state')).data
    expect(after.transactions.map((x: any) => x.category_id).sort()).toEqual(['food', 'uncategorized'])
    // 관리 모드에서 가맹점 전체 적용
    await t.admin()
    await t.call('PATCH', `/api/transactions/${b.id}`, { category_id: 'living', apply_to_merchant: true })
    after = (await t.call('GET', '/api/state')).data
    const byId = Object.fromEntries(after.transactions.map((x: any) => [x.id, x]))
    expect(byId[b.id].category_id).toBe('living')
    expect(byId[a.id]).toMatchObject({ category_id: 'food', category_source: 'manual', memo: '점심' }) // 수동 지정은 유지
    expect(after.rules.some((r: any) => r.source === 'user' && r.pattern === '슬로우제이')).toBe(true)
  })

  it('[SV-05] 잘못된 입력은 400/404', async () => {
    await t.call('POST', '/api/import', xlsx([row('2026.11.19', '13:15:26', 'A', 1, '1')]))
    const id = (await t.call('GET', '/api/state')).data.transactions[0].id
    expect((await t.call('PATCH', '/api/transactions/nope', { memo: 'x' })).status).toBe(404)
    expect((await t.call('PATCH', `/api/transactions/${id}`, { category_id: 'no_such' })).status).toBe(400)
    expect((await t.call('PATCH', `/api/transactions/${id}`, { memo: 'x'.repeat(501) })).status).toBe(400)
    expect((await t.call('PUT', '/api/categories', [{ id: 'mart', name: '마트' }])).status).toBe(400)
    expect((await t.call('GET', '/api/nothing')).status).toBe(404)
  })

  it('[SV-06] 예산 저장·규칙 저장 시 재분류', async () => {
    await t.call('POST', '/api/import', xlsx([row('2026.11.19', '13:15:26', '주식회사 에이치지컴퍼니', 22270, '1')]))
    const s = (await t.call('GET', '/api/state')).data
    const cats = s.categories.map((c: any) => (c.id === 'mart' ? { ...c, budget: 300000 } : c))
    expect((await t.call('PUT', '/api/categories', cats)).status).toBe(200)
    const rules = [...s.rules, { pattern: '에이치지컴퍼니', match: 'contains', category_id: 'living' }]
    const r = await t.call('PUT', '/api/rules', rules)
    expect(r.data.recategorized).toBe(1)
    const after = (await t.call('GET', '/api/state')).data
    expect(after.categories.find((c: any) => c.id === 'mart').budget).toBe(300000)
    expect(after.transactions[0].category_id).toBe('living')
  })

  it('[SV-07] 내보내기: CSV(BOM)·JSON·스키마, 허용 목록 외 404', async () => {
    await t.call('POST', '/api/import', xlsx([row('2026.11.19', '13:15:26', 'A', 1, '1')]))
    const csv = await t.call('GET', '/api/export/transactions.csv')
    expect(csv.status).toBe(200)
    expect(csv.headers.get('content-disposition')).toMatch(/transactions\.csv/)
    expect((csv.data as string).startsWith(BOM)).toBe(true)
    expect(parseCsv(csv.data)).toHaveLength(2)
    expect((await t.call('GET', '/api/export/schema.sql')).data).toMatch(/create schema if not exists taptap/)
    expect((await t.call('GET', '/api/export/..%2F.env')).status).toBe(404)
  })

  it('[SV-08] Netlify 함수 경로(/.netlify/functions/api/...)로 와도 같은 처리', async () => {
    expect((await t.call('GET', '/.netlify/functions/api/session')).data).toMatchObject({ viewer: true })
  })
})
