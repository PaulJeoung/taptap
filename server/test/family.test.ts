import { afterAll, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHandler } from '../src/handler'
import { FileRepo } from '../src/repo'
import type { Transaction } from '../../core/src/types'
import { tx } from '../../core/test/helpers'
import { writeFileSync } from 'node:fs'

const ENTRA = '1016'
const MANAGE = 'manage-1234'
const SECRET = 'q'.repeat(40)
const BASE = 'https://money.example.test'
const NOW = new Date('2026-12-07T03:00:00Z')
const dirs: string[] = []
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

function setup(seedTx: Transaction[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'money-'))
  dirs.push(dir)
  if (seedTx.length) writeFileSync(path.join(dir, 'transactions.json'), JSON.stringify(seedTx))
  const handle = createHandler({ repo: new FileRepo(dir), entraPass: ENTRA, managePass: MANAGE, sessionSecret: SECRET, verifyTurnstile: async () => true, now: () => NOW })
  let jar: Record<string, string> = {}
  let ip = '1.1.1.1'
  const call = async (method: string, p: string, body?: unknown, extraCookie?: Record<string, string>) => {
    const headers = new Headers({ 'x-nf-client-connection-ip': ip })
    const c = { ...jar, ...(extraCookie ?? {}) }
    const cookie = Object.entries(c).map(([k, v]) => `${k}=${v}`).join('; ')
    if (cookie) headers.set('cookie', cookie)
    if (body !== undefined) headers.set('content-type', 'application/json')
    const res = await handle(new Request(BASE + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }))
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(';')
      const i = kv.indexOf('=')
      const k = kv.slice(0, i)
      if (/Max-Age=0/.test(sc)) delete jar[k]
      else jar[k] = kv.slice(i + 1)
    }
    return { status: res.status, data: await res.json().catch(() => null) as any }
  }
  return {
    dir,
    call,
    jar: () => jar,
    setJar: (j: Record<string, string>) => (jar = j),
    setIp: (v: string) => (ip = v),
    login: () => call('POST', '/api/auth/login', { pass: ENTRA, turnstileToken: 't' }),
    admin: () => call('POST', '/api/auth/admin', { pass: MANAGE }),
    logoutAdmin: () => call('POST', '/api/auth/logout', { scope: 'admin' }),
  }
}

const entry = { date: '2026-12-05', amount: 12_000, category_id: 'food', memo: '점심' }

describe('구성원', () => {
  it('[FM-01] 기본 구성원 4명(폴턍·찡코·럭키·빠월), 번호 해시는 응답에 없음', async () => {
    const t = setup()
    await t.login()
    const r = await t.call('GET', '/api/members')
    expect(r.data.map((m: any) => [m.name, m.role])).toEqual([['폴턍', '아빠'], ['찡코', '엄마'], ['럭키', '딸'], ['빠월', '아들']])
    expect(r.data[0]).toMatchObject({ has_pin: false, must_change: false, unlocked: false, active: true })
    expect(JSON.stringify(r.data)).not.toMatch(/pin_hash|scrypt/)
  })

  it('[FM-02] 구성원 수정은 관리번호 필요, 이름 변경·추가·사용 안 함, 번호는 이 API로 못 바꿈', async () => {
    const t = setup()
    await t.login()
    const list = (await t.call('GET', '/api/members')).data
    expect((await t.call('PUT', '/api/members', list)).status).toBe(403)
    await t.admin()
    const next = [...list.map((m: any) => (m.id === 'm4' ? { ...m, active: false } : m.id === 'm3' ? { ...m, name: '수아' } : m)), { name: '할머니', role: '가족', color: '#123456', pin_hash: 'hack' }]
    const r = await t.call('PUT', '/api/members', next)
    expect(r.status).toBe(200)
    expect(r.data.map((m: any) => [m.name, m.active, m.has_pin])).toEqual([['폴턍', true, false], ['찡코', true, false], ['수아', true, false], ['빠월', false, false], ['할머니', true, false]])
    expect((await t.call('PUT', '/api/members', list.map((m: any) => ({ ...m, active: false })))).status).toBe(400)
    expect((await t.call('PUT', '/api/members', [{ name: '같음' }, { name: '같음' }])).status).toBe(400)
  })
})

describe('개인 번호', () => {
  it('[PN-01] 번호 없으면 가계부 409(설정 필요) → 본인이 정하면 바로 열림', async () => {
    const t = setup()
    await t.login()
    const r = await t.call('GET', '/api/ledger/m1')
    expect(r.status).toBe(409)
    expect(r.data.needSetup).toBe(true)
    expect((await t.call('POST', '/api/members/m1/pin', { next: '4821' })).status).toBe(200)
    expect(t.jar().tt_m_m1).toBeTruthy()
    expect((await t.call('GET', '/api/ledger/m1')).status).toBe(200)
    expect((await t.call('GET', '/api/members')).data[0]).toMatchObject({ has_pin: true, unlocked: true })
  })

  it('[PN-02] 번호 규칙: 숫자 4~12자리, 입장번호와 같으면 거부', async () => {
    const t = setup()
    await t.login()
    expect((await t.call('POST', '/api/members/m1/pin', { next: '12' })).status).toBe(400)
    expect((await t.call('POST', '/api/members/m1/pin', { next: 'abcd' })).status).toBe(400)
    const same = await t.call('POST', '/api/members/m1/pin', { next: ENTRA })
    expect(same.status).toBe(400)
    expect(same.data.error).toMatch(/입장번호와 다른/)
  })

  it('[PN-03] 입장 전에는 번호 설정·가계부 모두 401', async () => {
    const t = setup()
    expect((await t.call('POST', '/api/members/m1/pin', { next: '4821' })).status).toBe(401)
    expect((await t.call('GET', '/api/ledger/m1')).status).toBe(401)
  })

  it('[PN-04] 잠금 후 번호로 다시 열기, 틀리면 401, 같은 IP 5번 실패하면 잠금', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    await t.call('POST', '/api/members/m1/lock', {})
    expect((await t.call('GET', '/api/ledger/m1')).data.locked).toBe(true)
    expect((await t.call('POST', '/api/members/m1/unlock', { pin: '0000' })).status).toBe(401)
    expect((await t.call('POST', '/api/members/m1/unlock', { pin: '4821' })).status).toBe(200)
    expect((await t.call('GET', '/api/ledger/m1')).status).toBe(200)
    for (let i = 0; i < 4; i++) await t.call('POST', '/api/members/m1/unlock', { pin: '1111' })
    expect((await t.call('POST', '/api/members/m1/unlock', { pin: '4821' })).status).toBe(429)
  })

  it('[PN-05] 다른 사람 가계부는 내 번호 쿠키로 못 엶 (쿠키 바꿔치기 포함)', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    const mine = t.jar().tt_m_m1
    await t.call('POST', '/api/members/m2/pin', { next: '7777' })
    await t.call('POST', '/api/members/m2/lock', {})
    expect((await t.call('GET', '/api/ledger/m2')).status).toBe(401)
    expect((await t.call('GET', '/api/ledger/m2', undefined, { tt_m_m2: mine })).status).toBe(401)
  })

  it('[PN-06] 번호 변경은 현재 번호 필요, 바꾸면 예전 쿠키는 무효', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    const old = t.jar().tt_m_m1
    expect((await t.call('POST', '/api/members/m1/pin', { next: '5555' })).status).toBe(409) // 현재 번호 없이 → 이미 있음 안내
    expect((await t.call('POST', '/api/members/m1/pin', { next: '5555', current: '0000' })).status).toBe(401) // 현재 번호 틀림
    expect((await t.call('POST', '/api/members/m1/pin', { next: '5555', current: '4821' })).status).toBe(200)
    expect((await t.call('GET', '/api/ledger/m1', undefined, { tt_m_m1: old })).status).toBe(401)
    expect((await t.call('GET', '/api/ledger/m1')).status).toBe(200)
  })

  it('[PN-07] 관리 모드 초기화 → 번호가 입장번호로, 입장번호로 열면 새 번호 설정 요구, 기존 기록 유지', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    await t.call('POST', '/api/ledger/m1', entry)
    const oldCookie = t.jar().tt_m_m1
    expect((await t.call('POST', '/api/members/m1/reset-pin', {})).status).toBe(403) // 입장만으로는 불가
    await t.admin()
    expect((await t.call('POST', '/api/members/m1/reset-pin', {})).status).toBe(200)
    await t.logoutAdmin()
    expect((await t.call('GET', '/api/members')).data[0]).toMatchObject({ has_pin: true, must_change: true, unlocked: false })
    expect((await t.call('GET', '/api/ledger/m1', undefined, { tt_m_m1: oldCookie })).data.mustChange).toBe(true)
    expect((await t.call('POST', '/api/members/m1/unlock', { pin: '4821' })).status).toBe(401) // 예전 번호는 더 이상 안 됨
    const u = await t.call('POST', '/api/members/m1/unlock', { pin: ENTRA })
    expect(u.data).toEqual({ ok: true, mustChange: true })
    expect((await t.call('POST', '/api/members/m1/pin', { next: ENTRA, current: ENTRA })).status).toBe(400)
    expect((await t.call('POST', '/api/members/m1/pin', { next: '9090', current: ENTRA })).status).toBe(200)
    const l = await t.call('GET', '/api/ledger/m1')
    expect(l.data.entries).toHaveLength(1)
  })

  it('[PN-09] 다른 기기에서 이미 번호를 정했는데 "처음 정하기"로 요청 → 409(이미 있음), 실패로 세지 않음', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    for (let i = 0; i < 6; i++) {
      const r = await t.call('POST', '/api/members/m1/pin', { next: '9999' })
      expect(r.status).toBe(409)
      expect(r.data.alreadySet).toBe(true)
    }
    expect((await t.call('POST', '/api/members/m1/unlock', { pin: '4821' })).status).toBe(200) // 잠기지 않음
  })

  it('[PN-08] 번호는 해시로만 저장 (파일에 평문 없음)', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '48213579' })
    const raw = readFileSync(path.join(t.dir, 'members.json'), 'utf8')
    expect(raw).not.toContain('48213579')
    expect(raw).toMatch(/scrypt\$/)
  })
})

describe('개인 가계부', () => {
  async function opened() {
    const t = setup([tx({ id: 'card1', approved_date: '2026-12-03', amount: 8_000, category_id: 'food', merchant_raw: '김밥' })])
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    return t
  }

  it('[LD-01] 기록 추가·조회·수정·삭제', async () => {
    const t = await opened()
    const a = await t.call('POST', '/api/ledger/m1', entry)
    expect(a.status).toBe(201)
    expect((await t.call('PATCH', `/api/ledger/m1/${a.data.id}`, { amount: 15_000 })).data).toMatchObject({ amount: 15_000, memo: '점심' })
    expect((await t.call('GET', '/api/ledger/m1')).data.entries.map((e: any) => e.amount)).toEqual([15_000])
    expect((await t.call('DELETE', `/api/ledger/m1/${a.data.id}`)).status).toBe(200)
    expect((await t.call('GET', '/api/ledger/m1')).data.entries).toEqual([])
  })

  it('[LD-02] 잘못된 입력 400 (금액·날짜·분류·메모 길이)', async () => {
    const t = await opened()
    expect((await t.call('POST', '/api/ledger/m1', { ...entry, amount: 0 })).status).toBe(400)
    expect((await t.call('POST', '/api/ledger/m1', { ...entry, amount: 1.5 })).status).toBe(400)
    expect((await t.call('POST', '/api/ledger/m1', { ...entry, date: '2026-13-01' })).status).toBe(400)
    expect((await t.call('POST', '/api/ledger/m1', { ...entry, category_id: 'nope' })).status).toBe(400)
    expect((await t.call('POST', '/api/ledger/m1', { ...entry, memo: 'x'.repeat(201) })).status).toBe(400)
  })

  it('[LD-03] 다른 사람 기록 id 로 수정·삭제 시도 → 404', async () => {
    const t = await opened()
    await t.call('POST', '/api/members/m2/pin', { next: '7777' })
    const b = await t.call('POST', '/api/ledger/m2', entry)
    expect((await t.call('PATCH', `/api/ledger/m1/${b.data.id}`, { amount: 1 })).status).toBe(404)
    expect((await t.call('DELETE', `/api/ledger/m1/${b.data.id}`)).status).toBe(404)
    expect((await t.call('GET', '/api/ledger/m2')).data.entries[0].amount).toBe(12_000)
  })

  it('[LD-04] 카드 거래를 구성원으로 지정하면 그 사람 가계부에 카드로 표시, 해제 가능', async () => {
    const t = await opened()
    expect((await t.call('PATCH', '/api/transactions/card1', { member_id: 'nobody' })).status).toBe(400)
    expect((await t.call('PATCH', '/api/transactions/card1', { member_id: 'm1' })).data.member_id).toBe('m1')
    expect((await t.call('GET', '/api/ledger/m1')).data.cards.map((c: any) => c.id)).toEqual(['card1'])
    await t.call('PATCH', '/api/transactions/card1', { member_id: null })
    expect((await t.call('GET', '/api/ledger/m1')).data.cards).toEqual([])
  })
})

describe('월 정산', () => {
  const items = [
    { section: 'income', section_label: '수입', name: '월급', amount: 3_000_000 },
    { section: 'common', section_label: '공동', name: '장보기', amount: 300_000, source: 'card' },
    { section: 'loan', section_label: '대출', name: '아파트', amount: 1_000_000, balance: 90_000_000 },
    { section: 'member', section_label: '폴턍', member_id: 'm1', name: '합계', amount: 200_000 },
  ]

  it('[SE-01] 보기는 입장번호, 저장·삭제·붙여넣기 해석은 관리번호', async () => {
    const t = setup()
    await t.login()
    expect((await t.call('GET', '/api/settlements')).status).toBe(200)
    expect((await t.call('PUT', '/api/settlements/2026-11', { items })).status).toBe(403)
    expect((await t.call('POST', '/api/settlements/parse', { text: '*수입 1\n월급 1' })).status).toBe(403)
    expect((await t.call('DELETE', '/api/settlements/2026-11')).status).toBe(403)
  })

  it('[SE-02] 저장·조회·덮어쓰기·삭제', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    const s = await t.call('PUT', '/api/settlements/2026-11', { memo: '보너스 달', items })
    expect(s.status).toBe(200)
    expect(s.data.items).toHaveLength(4)
    expect((await t.call('GET', '/api/settlements/2026-11')).data).toMatchObject({ month: '2026-11', memo: '보너스 달' })
    await t.call('PUT', '/api/settlements/2026-11', { memo: '', items: items.slice(0, 1) })
    expect((await t.call('GET', '/api/settlements/2026-11')).data.items).toHaveLength(1)
    expect((await t.call('GET', '/api/settlements')).data.map((x: any) => x.month)).toEqual(['2026-11'])
    await t.call('DELETE', '/api/settlements/2026-11')
    expect((await t.call('GET', '/api/settlements/2026-11')).status).toBe(404)
  })

  it('[SE-03] 항목 검증: 빈 이름·잘못된 구분·없는 구성원·잘못된 월 400', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    expect((await t.call('PUT', '/api/settlements/2026-11', { items: [{ ...items[0], name: '' }] })).status).toBe(400)
    expect((await t.call('PUT', '/api/settlements/2026-11', { items: [{ ...items[0], section: 'x' }] })).status).toBe(400)
    expect((await t.call('PUT', '/api/settlements/2026-11', { items: [{ ...items[3], member_id: 'zz' }] })).status).toBe(400)
    expect((await t.call('PUT', '/api/settlements/2026-13', { items })).status).toBe(400)
  })

  it('[SE-04] 붙여넣기 해석: 섹션·합계 대조·저장용 항목', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    const r = await t.call('POST', '/api/settlements/parse', { text: '<11월 정산>\n*수입 3,000,000\n폴턍 300\n\n*폴턍 100,000\n' })
    expect(r.data.month).toBe('2026-11')
    expect(r.data.checks.map((c: any) => c.ok)).toEqual([true, true])
    expect(r.data.items.map((i: any) => [i.section, i.member_id, i.name, i.amount])).toEqual([
      ['income', null, '폴턍', 3_000_000],
      ['member', 'm1', '합계', 100_000],
    ])
  })

  it('[SE-05] 반자동 제안: 공동=지정 안 된 카드(업종 연결), 구성원=가계부 합계+본인 지정 카드', async () => {
    const t = setup([
      tx({ id: 'a', approved_date: '2026-11-02', amount: 50_000, category_id: 'mart' }),
      tx({ id: 'b', approved_date: '2026-11-03', amount: 20_000, category_id: 'delivery' }),
      tx({ id: 'c', approved_date: '2026-11-04', amount: 9_000, category_id: 'food', member_id: 'm1' }),
      tx({ id: 'd', approved_date: '2026-10-30', amount: 99_999, category_id: 'mart' }),
    ])
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    await t.call('POST', '/api/ledger/m1', { ...entry, date: '2026-11-10', amount: 11_000 })
    await t.admin()
    const s = (await t.call('GET', '/api/settlements/2026-11/suggest')).data
    expect(s.common).toEqual([{ name: '장보기', amount: 50_000 }, { name: '외식', amount: 20_000 }])
    expect(s.members.find((x: any) => x.member_id === 'm1')).toMatchObject({ ledger: 11_000, card: 9_000, amount: 20_000 })
  })

  it('[SE-06] 업종 연결 설정: 보기는 입장, 변경은 관리', async () => {
    const t = setup()
    await t.login()
    expect((await t.call('GET', '/api/settings/common-mapping')).data.mart).toBe('장보기')
    expect((await t.call('PUT', '/api/settings/common-mapping', { mart: '마트' })).status).toBe(403)
    await t.admin()
    await t.call('PUT', '/api/settings/common-mapping', { mart: '마트' })
    expect((await t.call('GET', '/api/settings/common-mapping')).data).toMatchObject({ mart: '마트', online: '장보기' })
    expect((await t.call('PUT', '/api/settings/common-mapping', { 'Bad Key': 'x' })).status).toBe(400)
  })
})

describe('정산 카드 배치 저장', () => {
  it('[LY-08] 입장번호로 저장·조회·기본으로 되돌리기, 잘못된 형식 400, 입장 전 401', async () => {
    const t = setup()
    expect((await t.call('GET', '/api/settings/settlement-layout')).status).toBe(401)
    await t.login()
    expect((await t.call('GET', '/api/settings/settlement-layout')).data).toEqual({ columns: null })
    const cols = [['common:공동'], ['income:수입', 'loan:대출'], ['member:m1'], ['balance:잔액']]
    expect((await t.call('PUT', '/api/settings/settlement-layout', { columns: cols })).status).toBe(200)
    expect((await t.call('GET', '/api/settings/settlement-layout')).data.columns).toEqual(cols)
    expect((await t.call('PUT', '/api/settings/settlement-layout', { columns: [['a'], ['a']] })).status).toBe(400)
    expect((await t.call('PUT', '/api/settings/settlement-layout', { columns: null })).data).toEqual({ columns: null })
    expect((await t.call('GET', '/api/settings/settlement-layout')).data.columns).toBeNull()
  })
})

describe('조회 기간 (최근 1년 기본)', () => {
  it('[RG-01] 기본은 최근 1년만, 기간 지정 시 이전 거래 조회', async () => {
    const t = setup([
      tx({ id: 'new', approved_date: '2026-11-01', amount: 1 }),
      tx({ id: 'old', approved_date: '2025-06-01', amount: 2 }),
    ])
    await t.login()
    const s = await t.call('GET', '/api/state')
    expect(s.data.from).toBe('2025-12-07')
    expect(s.data.transactions.map((x: any) => x.id)).toEqual(['new'])
    const older = await t.call('GET', '/api/transactions?from=2025-01-01&to=2025-12-06')
    expect(older.data.map((x: any) => x.id)).toEqual(['old'])
    expect((await t.call('GET', '/api/transactions')).status).toBe(400)
    expect((await t.call('GET', '/api/state?from=bad')).status).toBe(400)
  })
})
