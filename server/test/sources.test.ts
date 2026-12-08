import { afterAll, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { createHandler } from '../src/handler'
import { FileRepo } from '../src/repo'
import { HEADER, row } from '../../core/test/helpers'

const SECRET = 'w'.repeat(40)
const NOW = new Date('2026-12-08T03:00:00Z')
const dirs: string[] = []
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'src-'))
  dirs.push(dir)
  const handle = createHandler({ repo: new FileRepo(dir), entraPass: '1016', managePass: 'mm-1', sessionSecret: SECRET, verifyTurnstile: async () => true, now: () => NOW })
  const jar: Record<string, string> = {}
  const call = async (method: string, p: string, body?: unknown) => {
    const headers = new Headers({ 'x-nf-client-connection-ip': '1.1.1.1' })
    const c = Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ')
    if (c) headers.set('cookie', c)
    let payload: BodyInit | undefined
    if (body instanceof FormData) payload = body
    else if (body !== undefined) {
      headers.set('content-type', 'application/json')
      payload = JSON.stringify(body)
    }
    const res = await handle(new Request('https://t' + p, { method, headers, body: payload }))
    for (const sc of res.headers.getSetCookie()) {
      const [kv] = sc.split(';')
      const i = kv.indexOf('=')
      jar[kv.slice(0, i)] = kv.slice(i + 1)
    }
    const text = await res.text()
    let data: any = text
    try {
      data = JSON.parse(text)
    } catch {
      /* 파일 */
    }
    return { status: res.status, data }
  }
  return { dir, call, login: () => call('POST', '/api/auth/login', { pass: '1016', turnstileToken: 't' }), admin: () => call('POST', '/api/auth/admin', { pass: 'mm-1' }) }
}

const xlsxFile = (rows: unknown[][], name: string, header = HEADER, sheet = '■ 국내이용내역') => {
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([header, ...rows]), sheet)
  return new File([XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer], name)
}
const form = (files: File[], extra: Record<string, string> = {}) => {
  const fd = new FormData()
  files.forEach((f) => fd.append('files', f))
  for (const [k, v] of Object.entries(extra)) fd.append(k, v)
  return fd
}
const OTHER_HEADER = ['이용일시', '이용하신곳', '이용금액', '승인번호']

describe('업로드 한도 (최대 5개 · 합계 5MB)', () => {
  it('[UP-01] 6개면 400, 합계 5MB 초과면 413, 입장만으로는 403', async () => {
    const t = setup()
    await t.login()
    const small = xlsxFile([row('2026.11.01', '10:00:00', 'A', 1, '1')], 'a.xlsx')
    expect((await t.call('POST', '/api/import', form([small]))).status).toBe(403)
    await t.admin()
    expect((await t.call('POST', '/api/import', form(Array(6).fill(small)))).status).toBe(400)
    const big = new File([new Uint8Array(3 * 1024 * 1024)], 'big.csv')
    expect((await t.call('POST', '/api/import/preview', form([big, big]))).status).toBe(413)
    const huge = new File([new Uint8Array(5 * 1024 * 1024 + 10)], 'huge.csv')
    expect((await t.call('POST', '/api/import/preview', form([huge]))).status).toBe(413)
  })
})

describe('미리보기 → 저장', () => {
  it('[IP-01] 미리보기는 저장하지 않고 형식·건수·합계·예상 결과, 저장하면 카드 결제수단 자동 등록', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    const f = xlsxFile([row('2026.11.01', '10:00:00', '쿠팡', 1000, '1'), row('2026.11.02', '11:00:00', '이마트', 2000, '2', '20261213', '취소')], 's.xlsx')
    const pv = (await t.call('POST', '/api/import/preview', form([f]))).data[0]
    expect(pv).toMatchObject({ profile_id: 'samsung_card', count: 2, total: 1000, need_source: false, new_sources: ['삼성카드 3109'], would: { added: 2, updated: 0, unchanged: 0 } })
    expect((await t.call('GET', '/api/state')).data.transactions).toHaveLength(0)
    const r = (await t.call('POST', '/api/import', form([f]))).data[0]
    expect(r).toMatchObject({ added: 2, profile_id: 'samsung_card', profile_name: '삼성카드 이용내역' })
    const st = (await t.call('GET', '/api/state')).data
    expect(st.transactions.every((x: any) => x.source_id === 'src_samsung_card_3109' && x.method === 'card' && x.origin === 'import')).toBe(true)
    expect(st.sources.map((s: any) => s.id)).toEqual(expect.arrayContaining(['src_cash', 'src_samsung_card_3109']))
  })

  it('[IP-02] 카드번호 없는 다른 형식: 결제수단을 고르지 않으면 저장 거부, 고르면 저장', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    await t.call('PUT', '/api/sources', [
      { id: 'src_cash', kind: 'cash', institution: 'cash', name: '현금' },
      { kind: 'card', institution: 'shinhan_card', name: '신한카드 1234', last4: '1234' },
    ])
    const sid = (await t.call('GET', '/api/sources')).data.find((s: any) => s.institution === 'shinhan_card').id
    const f = xlsxFile([['2026-11-05 09:10', '김밥', '4,000', 'A1']], 'shinhan.xlsx', OTHER_HEADER, '이용내역')
    const pv = (await t.call('POST', '/api/import/preview', form([f]))).data[0]
    expect(pv).toMatchObject({ profile_id: 'generic_card', need_source: true })
    expect((await t.call('POST', '/api/import', form([f]))).data[0]).toMatchObject({ needSource: true })
    const r = (await t.call('POST', '/api/import', form([f], { sourceId: sid }))).data[0]
    expect(r.added).toBe(1)
    const tx = (await t.call('GET', '/api/state')).data.transactions[0]
    expect(tx).toMatchObject({ source_id: sid, approved_time: '09:10:00', amount: 4000 })
  })

  it('[IP-03] 처음 보는 형식 → 미리보기에서 시트 내용 제공, 칸 짝짓기 등록 후 같은 형식은 자동 인식', async () => {
    const t = setup()
    await t.login()
    await t.admin()
    const header = ['Posted', 'Description', 'Debit']
    const f1 = xlsxFile([['2026-11-07', 'GROCERY', '15000']], 'bank1.xlsx', header, 'Sheet1')
    const pv = (await t.call('POST', '/api/import/preview', form([f1]))).data[0]
    expect(pv.unknown).toBe(true)
    expect(pv.sheets[0].rows[0]).toEqual(header)
    expect((await t.call('POST', '/api/import', form([f1]))).data[0].unknown).toBe(true)
    // 필수 칸 빠지면 400
    expect((await t.call('POST', '/api/import/profiles', { name: 'X', institution: 'kb_bank', kind: 'bank', sheetName: 'Sheet1', headerRow: 0, header, columns: { date: 0 } })).status).toBe(400)
    const prof = await t.call('POST', '/api/import/profiles', { name: '국민은행', institution: 'kb_bank', kind: 'bank', sheetName: 'Sheet1', headerRow: 0, header, columns: { date: 0, merchant: 1, amount: 2 }, cancel: 'none', dateOrder: 'ymd' })
    expect(prof.status).toBe(201)
    const f2 = xlsxFile([['2026-11-08', 'PHARMACY', '8000']], 'bank2.xlsx', header, 'Sheet1')
    const pv2 = (await t.call('POST', '/api/import/preview', form([f2]))).data[0]
    expect(pv2).toMatchObject({ profile_id: prof.data.id, need_source: true })
    expect((await t.call('POST', '/api/import', form([f2], { sourceId: 'src_cash' }))).data[0].added).toBe(1)
    expect((await t.call('DELETE', `/api/import/profiles/${prof.data.id}`)).status).toBe(200)
  })

  it('[IP-04] 양식 CSV 다운로드(입장번호) · 업로드', async () => {
    const t = setup()
    await t.login()
    const tpl = await t.call('GET', '/api/import/template.csv')
    expect(tpl.status).toBe(200)
    expect(String(tpl.data)).toContain('날짜,금액,내용,분류,결제수단,사용한 사람,메모')
    await t.admin()
    const csv = new File(['﻿날짜,금액,내용,분류,결제수단,사용한 사람,메모\r\n2026-12-01,12000,시장,마트·장보기,현금,폴턍,\r\n'], 'cash.csv')
    const r = (await t.call('POST', '/api/import', form([csv], { sourceId: 'src_cash' }))).data[0]
    expect(r).toMatchObject({ added: 1, profile_id: 'manual_template' })
    expect((await t.call('GET', '/api/state')).data.transactions[0]).toMatchObject({ origin: 'csv', method: 'cash', member_id: 'm1', category_id: 'mart' })
  })
})

describe('결제수단 · 직접 추가', () => {
  it('[SR-01] 결제수단 보기=입장, 변경=관리, 현금 삭제 불가, 형식 검증', async () => {
    const t = setup()
    await t.login()
    expect((await t.call('GET', '/api/sources')).data.map((s: any) => s.id)).toEqual(['src_cash'])
    expect((await t.call('PUT', '/api/sources', [])).status).toBe(403)
    await t.admin()
    expect((await t.call('PUT', '/api/sources', [{ kind: 'card', institution: 'kb_card', name: 'KB' }])).status).toBe(400) // 현금 빠짐
    expect((await t.call('PUT', '/api/sources', [{ id: 'src_cash', kind: 'cash', institution: 'cash', name: '현금' }, { kind: 'card', institution: 'kb_card', name: 'KB', last4: '12' }])).status).toBe(400)
    expect((await t.call('PUT', '/api/sources', [{ id: 'src_cash', kind: 'cash', institution: 'cash', name: '현금' }, { kind: 'x', institution: 'kb_card', name: 'KB' }])).status).toBe(400)
    const ok = await t.call('PUT', '/api/sources', [{ id: 'src_cash', kind: 'cash', institution: 'cash', name: '현금' }, { kind: 'bank', institution: 'kb_bank', name: '국민은행 월급통장', member_id: 'm1' }])
    expect(ok.data.map((s: any) => s.name)).toEqual(expect.arrayContaining(['현금', '국민은행 월급통장']))
  })

  it('[MT-01] 현금 직접 추가(입장번호) · 수정 · 삭제, 파일 거래는 삭제 불가', async () => {
    const t = setup()
    await t.login()
    const a = await t.call('POST', '/api/transactions', { date: '2026-12-03', amount: 7000, merchant: '붕어빵', category_id: 'food', source_id: 'src_cash' })
    expect(a.status).toBe(201)
    expect(a.data).toMatchObject({ origin: 'manual', method: 'cash', source_id: 'src_cash' })
    expect((await t.call('POST', '/api/transactions', { date: '2026-12-03', amount: 0, merchant: 'x', category_id: 'food', source_id: 'src_cash' })).status).toBe(400)
    expect((await t.call('POST', '/api/transactions', { date: '2026-12-03', amount: 1, merchant: 'x', category_id: 'food', source_id: 'nope' })).status).toBe(400)
    expect((await t.call('PATCH', `/api/transactions/${a.data.id}`, { amount: 8000, merchant: '호떡' })).data).toMatchObject({ amount: 8000, merchant_raw: '호떡' })
    expect((await t.call('DELETE', `/api/transactions/${a.data.id}`)).status).toBe(200)
    await t.admin()
    await t.call('POST', '/api/import', form([xlsxFile([row('2026.11.01', '10:00:00', 'A', 1, '1')], 'a.xlsx')]))
    const card = (await t.call('GET', '/api/state')).data.transactions[0]
    expect((await t.call('DELETE', `/api/transactions/${card.id}`)).status).toBe(409)
  })
})

describe('개인 가계부 → 가족 거래내역 (기본 포함, 끄면 제외)', () => {
  it('[LS-01] 기록하면 가족 거래에도 올라가고, 수정·끄기·삭제가 그대로 반영', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    const e = (await t.call('POST', '/api/ledger/m1', { date: '2026-12-05', amount: 12000, category_id: 'food', memo: '점심' })).data
    expect(e.share_to_family).toBe(true)
    let fam = (await t.call('GET', '/api/state')).data.transactions
    expect(fam).toHaveLength(1)
    expect(fam[0]).toMatchObject({ origin: 'ledger', member_id: 'm1', merchant_raw: '점심', amount: 12000, ledger_entry_id: e.id })
    // 가족 거래내역 쪽에서는 수정 불가
    expect((await t.call('PATCH', `/api/transactions/${fam[0].id}`, { memo: 'x' })).status).toBe(409)
    expect((await t.call('DELETE', `/api/transactions/${fam[0].id}`)).status).toBe(409)
    // 개인 가계부 화면의 "카드" 목록에는 중복으로 안 나옴
    expect((await t.call('GET', '/api/ledger/m1')).data.cards).toEqual([])
    // 수정 → 반영
    await t.call('PATCH', `/api/ledger/m1/${e.id}`, { amount: 15000 })
    expect((await t.call('GET', '/api/state')).data.transactions[0].amount).toBe(15000)
    // 끄면 빠짐, 다시 켜면 들어옴
    await t.call('PATCH', `/api/ledger/m1/${e.id}`, { share_to_family: false })
    expect((await t.call('GET', '/api/state')).data.transactions).toHaveLength(0)
    await t.call('PATCH', `/api/ledger/m1/${e.id}`, { share_to_family: true })
    expect((await t.call('GET', '/api/state')).data.transactions).toHaveLength(1)
    // 기록 삭제 → 같이 삭제
    await t.call('DELETE', `/api/ledger/m1/${e.id}`)
    fam = (await t.call('GET', '/api/state')).data.transactions
    expect(fam).toHaveLength(0)
  })

  it('[LS-02] 처음부터 끄고 기록하면 개인 가계부에만', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    await t.call('POST', '/api/ledger/m1', { date: '2026-12-05', amount: 9000, category_id: 'food', share_to_family: false })
    expect((await t.call('GET', '/api/state')).data.transactions).toHaveLength(0)
    expect((await t.call('GET', '/api/ledger/m1')).data.entries).toHaveLength(1)
  })

  it('[LS-03] 정산 반자동 채우기: 공유된 개인 기록을 두 번 세지 않음', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    await t.call('POST', '/api/ledger/m1', { date: '2026-11-10', amount: 11000, category_id: 'food' })
    await t.call('POST', '/api/transactions', { date: '2026-11-11', amount: 5000, merchant: '시장', category_id: 'mart', source_id: 'src_cash' })
    await t.admin()
    const s = (await t.call('GET', '/api/settlements/2026-11/suggest')).data
    expect(s.members.find((x: any) => x.member_id === 'm1')).toMatchObject({ ledger: 11000, card: 0, amount: 11000 })
    expect(s.common).toEqual([{ name: '장보기', amount: 5000 }]) // 공동 현금은 공동에, 개인 기록은 빠짐
  })

  it('[LS-04] 파일 저장소에 번호·결제수단이 평문으로 섞이지 않음 (기본 결제수단 파일)', async () => {
    const t = setup()
    await t.login()
    await t.call('POST', '/api/members/m1/pin', { next: '4821' })
    await t.call('POST', '/api/ledger/m1', { date: '2026-12-05', amount: 1000, category_id: 'food' })
    const raw = readFileSync(path.join(t.dir, 'transactions.json'), 'utf8')
    expect(raw).toContain('"origin": "ledger"')
    expect(raw).not.toContain('4821')
  })
})
