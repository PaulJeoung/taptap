/**
 * 가족 기능 API: 구성원 · 개인 가계부(개인 번호) · 온가족 월 정산
 *  - 구성원 목록/정산 보기: 입장번호
 *  - 개인 가계부: 입장번호 + 본인 번호 (처음엔 본인이 정함, 잊으면 관리 모드에서 입장번호로 초기화)
 *  - 정산 입력·수정, 구성원 관리, 번호 초기화: 관리번호
 */
import { randomUUID } from 'node:crypto'
import type { LedgerEntry, MemberRow, Settlement, SettlementItem, SettlementSection, SettlementSource } from '../../core/src/types'
import {
  DEFAULT_COMMON_MAPPING, isValidLayout, isValidPin, monthRange, parseSettlementText, publicMember, sectionsToItems, SECTION_ORDER, suggestCommon,
} from '../../core/src/family'
import { cookieHeader, hashPin, memberCookie, MEMBER_TTL_SEC, parseCookies, safeEqual, signMemberToken, verifyMemberToken, verifyPin } from './auth'
import { HttpError, isMonth, isStr, isYmd, json, readBody } from './http'
import { ledgerToTransaction, ledgerTxId } from '../../core/src/ledgerLink'
import { CASH_SOURCE_ID } from '../../core/src/institutions'
import type { Repo } from './repo'

export interface FamilyCtx {
  repo: Repo
  req: Request
  path: string
  method: string
  entraPass: string
  sessionSecret: string
  now: () => Date
  nowSec: () => number
  secure: boolean
  ip: string
  session: { viewer: boolean; admin: boolean }
  /** 실패 횟수 잠금 확인 + 기록 */
  attempt: (kind: 'member', ok: () => boolean) => Promise<void>
}

const COMMON_MAPPING_KEY = 'common_mapping'
const LAYOUT_KEY = 'settlement_layout'
const SOURCES: SettlementSource[] = ['manual', 'text', 'card', 'ledger']

function needViewer(c: FamilyCtx) {
  if (!c.session.viewer) throw new HttpError(401, '입장 번호를 입력해 주세요.')
}
function needAdmin(c: FamilyCtx) {
  needViewer(c)
  if (!c.session.admin) throw new HttpError(403, '관리 번호가 필요합니다.')
}

async function getMember(c: FamilyCtx, id: string): Promise<MemberRow> {
  const m = (await c.repo.loadMembers()).find((x) => x.id === id)
  if (!m) throw new HttpError(404, '구성원을 찾을 수 없습니다.')
  return m
}

/**
 * 번호 버전: 해시의 salt (번호를 정할 때마다 새로 생성되는 무작위 값).
 * 번호를 바꾸거나 초기화하면 달라지므로 예전 쿠키는 자동으로 무효가 됨.
 */
const pinVersion = (m: MemberRow) => m.pin_hash?.split('$')[1] ?? null

/** 이 구성원 가계부가 열려 있는지 (번호 확인 쿠키) */
function isUnlocked(c: FamilyCtx, m: MemberRow): boolean {
  if (!m.pin_hash || m.must_change) return false
  const token = parseCookies(c.req.headers.get('cookie'))[memberCookie(m.id)]
  return verifyMemberToken(token, m.id, pinVersion(m), c.sessionSecret, c.nowSec())
}

async function needMember(c: FamilyCtx, id: string): Promise<MemberRow> {
  needViewer(c)
  const m = await getMember(c, id)
  if (!m.pin_hash) throw new HttpError(409, '먼저 개인 번호를 정해 주세요.', { needSetup: true })
  if (m.must_change) throw new HttpError(409, '번호가 초기화되었습니다. 새 번호를 정해 주세요.', { mustChange: true })
  if (!isUnlocked(c, m)) throw new HttpError(401, '개인 번호를 입력해 주세요.', { locked: true })
  return m
}

function memberCookieHeader(c: FamilyCtx, m: MemberRow): string {
  return cookieHeader(memberCookie(m.id), signMemberToken(m.id, pinVersion(m)!, c.sessionSecret, c.nowSec()), MEMBER_TTL_SEC, c.secure)
}

function validateEntry(b: Record<string, unknown>, categoryIds: Set<string>, sourceIds: Set<string>) {
  if (!isYmd(b.date)) throw new HttpError(400, '날짜가 올바르지 않습니다.')
  const amount = Number(b.amount)
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000) throw new HttpError(400, '금액은 1원 이상 정수로 입력해 주세요.')
  if (!isStr(b.category_id, 40) || !categoryIds.has(b.category_id)) throw new HttpError(400, '분류를 선택해 주세요.')
  const memo = b.memo ?? ''
  if (!isStr(memo, 200)) throw new HttpError(400, '메모는 200자 이하로 입력해 주세요.')
  const share = b.share_to_family === undefined ? true : b.share_to_family === true
  const source = b.source_id === undefined || b.source_id === null || b.source_id === '' ? CASH_SOURCE_ID : String(b.source_id)
  if (!sourceIds.has(source)) throw new HttpError(400, '없는 결제수단입니다.')
  return { date: b.date, amount, category_id: b.category_id, memo: memo.trim(), share_to_family: share, source_id: source }
}

function validateItems(raw: unknown, memberIds: Set<string>): SettlementItem[] {
  if (!Array.isArray(raw) || raw.length > 500) throw new HttpError(400, '정산 항목 형식이 올바르지 않습니다.')
  return raw.map((it, i) => {
    if (!it || typeof it !== 'object') throw new HttpError(400, '정산 항목 형식이 올바르지 않습니다.')
    const x = it as Record<string, unknown>
    if (!SECTION_ORDER.includes(x.section as SettlementSection)) throw new HttpError(400, `${i + 1}번째 항목의 구분이 올바르지 않습니다.`)
    if (!isStr(x.section_label, 30) || !x.section_label.trim()) throw new HttpError(400, `${i + 1}번째 항목의 섹션 이름이 비어 있습니다.`)
    if (!isStr(x.name, 60) || !x.name.trim()) throw new HttpError(400, `${i + 1}번째 항목 이름이 비어 있습니다.`)
    const amount = Number(x.amount)
    if (!Number.isFinite(amount) || Math.abs(amount) > 1e13) throw new HttpError(400, `'${x.name}' 금액이 올바르지 않습니다.`)
    const balance = x.balance === null || x.balance === undefined || x.balance === '' ? null : Number(x.balance)
    if (balance !== null && !Number.isFinite(balance)) throw new HttpError(400, `'${x.name}' 잔액이 올바르지 않습니다.`)
    const memberId = x.member_id ? String(x.member_id) : null
    if (memberId && !memberIds.has(memberId)) throw new HttpError(400, `없는 구성원입니다: ${memberId}`)
    const note = x.note ?? ''
    if (!isStr(note, 100)) throw new HttpError(400, `'${x.name}' 메모가 너무 깁니다.`)
    return {
      id: `si_${randomUUID()}`, // 저장할 때마다 새로 발급 (교체 저장 시 충돌 방지)
      section: x.section as SettlementSection,
      section_label: x.section_label.trim(),
      member_id: x.section === 'member' ? memberId : null,
      name: x.name.trim(),
      amount: Math.round(amount),
      balance: balance === null ? null : Math.round(balance),
      note: note.trim(),
      sort: i,
      source: SOURCES.includes(x.source as SettlementSource) ? (x.source as SettlementSource) : 'manual',
    }
  })
}

/** 처리한 경우 Response, 이 모듈 경로가 아니면 null */
export async function familyRoutes(c: FamilyCtx): Promise<Response | null> {
  const { path: p, method: m, repo } = c

  // ── 구성원 ─────────────────────────────────────────────
  if (m === 'GET' && p === '/api/members') {
    needViewer(c)
    const rows = await repo.loadMembers()
    return json(rows.map((r) => ({ ...publicMember(r), unlocked: isUnlocked(c, r) })))
  }

  if (m === 'PUT' && p === '/api/members') {
    needAdmin(c)
    const b = await c.req.json().catch(() => null)
    if (!Array.isArray(b) || b.length === 0 || b.length > 20) throw new HttpError(400, '구성원 목록 형식이 올바르지 않습니다.')
    const cur = new Map((await repo.loadMembers()).map((x) => [x.id, x]))
    const names = new Set<string>()
    const rows: MemberRow[] = b.map((x: Record<string, unknown>, i: number) => {
      if (!isStr(x.name, 20) || !x.name.trim()) throw new HttpError(400, '구성원 이름을 입력해 주세요.')
      const name = x.name.trim()
      if (names.has(name)) throw new HttpError(400, `같은 이름이 있습니다: ${name}`)
      names.add(name)
      const id = isStr(x.id, 40) && cur.has(x.id) ? x.id : `m_${randomUUID().slice(0, 8).replace(/-/g, '')}`
      const prev = cur.get(id)
      return {
        id,
        name,
        role: isStr(x.role, 20) ? x.role.trim() : '',
        color: isStr(x.color, 20) && /^#[0-9a-fA-F]{6}$/.test(x.color) ? x.color : '#7a6fd0',
        sort: i + 1,
        active: x.active !== false,
        // 번호 관련 값은 이 API 로 바꿀 수 없음
        pin_hash: prev?.pin_hash ?? null,
        pin_set_at: prev?.pin_set_at ?? null,
        must_change: prev?.must_change ?? false,
      }
    })
    if (!rows.some((r) => r.active)) throw new HttpError(400, '사용 중인 구성원이 최소 1명은 있어야 합니다.')
    await repo.saveMembers(rows)
    return json((await repo.loadMembers()).map(publicMember))
  }

  const mm = p.match(/^\/api\/members\/([a-z0-9_]+)\/(unlock|pin|lock|reset-pin)$/)
  if (m === 'POST' && mm) {
    const [, id, action] = mm
    if (action === 'reset-pin') {
      // 관리 모드: 번호를 입장번호(ENTRA_PASS)로 되돌리고, 다음에 열 때 새 번호를 정하게 함
      needAdmin(c)
      const mem = await getMember(c, id)
      await repo.saveMembers([{ ...mem, pin_hash: hashPin(c.entraPass), pin_set_at: c.now().toISOString(), must_change: true }])
      return json({ ok: true })
    }
    needViewer(c)
    const mem = await getMember(c, id)
    if (action === 'lock') return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(memberCookie(id), '', 0, c.secure) })

    const b = await readBody(c.req)
    if (action === 'unlock') {
      if (!mem.pin_hash) throw new HttpError(409, '먼저 개인 번호를 정해 주세요.', { needSetup: true })
      const pin = String(b.pin ?? '')
      await c.attempt('member', () => verifyPin(pin, mem.pin_hash))
      if (mem.must_change) return json({ ok: true, mustChange: true })
      return json({ ok: true }, 200, { 'Set-Cookie': memberCookieHeader(c, mem) })
    }

    // action === 'pin': 처음 정하기 / 초기화 후 새로 정하기 / 변경
    const next = b.next
    if (!isValidPin(next)) throw new HttpError(400, '번호는 숫자 4~12자리로 정해 주세요.')
    if (safeEqual(next, c.entraPass)) throw new HttpError(400, '입장번호와 다른 번호로 정해 주세요.')
    if (mem.pin_hash) {
      // 다른 기기에서 이미 번호를 정했는데 화면이 오래된 경우 → 실패로 세지 않고 안내
      if (b.current === undefined || b.current === null || b.current === '')
        throw new HttpError(409, '이미 번호가 정해져 있어요. 번호를 입력해 주세요.', { alreadySet: true })
      const current = String(b.current)
      await c.attempt('member', () => verifyPin(current, mem.pin_hash))
    }
    const updated: MemberRow = { ...mem, pin_hash: hashPin(next), pin_set_at: c.now().toISOString(), must_change: false }
    await repo.saveMembers([updated])
    return json({ ok: true }, 200, { 'Set-Cookie': memberCookieHeader(c, updated) })
  }

  // ── 개인 가계부 ─────────────────────────────────────────
  const lm = p.match(/^\/api\/ledger\/([a-z0-9_]+)(?:\/([^/]+))?$/)
  if (lm) {
    const [, memberId, entryId] = lm
    const mem = await needMember(c, memberId)
    const url = new URL(c.req.url)

    if (m === 'GET' && !entryId) {
      const from = url.searchParams.get('from') ?? undefined
      const to = url.searchParams.get('to') ?? undefined
      if ((from && !isYmd(from)) || (to && !isYmd(to))) throw new HttpError(400, '기간 형식이 올바르지 않습니다.')
      const [entries, cards] = await Promise.all([repo.listLedger(mem.id, { from, to }), repo.loadTransactions({ memberId: mem.id, from, to })])
      // 개인 가계부에서 올라간 거래는 기록과 같은 것이라 "카드" 목록에서 제외 (중복 표시 방지)
      return json({ member: publicMember(mem), entries, cards: cards.filter((t) => t.status === 'approved' && t.origin !== 'ledger') })
    }

    const [categories, sources] = await Promise.all([repo.loadCategories(), repo.loadSources()])
    const categoryIds = new Set(categories.map((x) => x.id))
    const sourceIds = new Set(sources.map((x) => x.id))
    const catName = (id: string) => categories.find((x) => x.id === id)?.name ?? id
    const nowIso = c.now().toISOString()

    /** 기록 ↔ 가족 거래내역 동기화: 포함이면 거래 저장, 아니면 연결 거래 삭제 */
    const syncFamily = async (e: LedgerEntry) => {
      if (e.share_to_family) await repo.commit({ upsertTransactions: [ledgerToTransaction(e, catName(e.category_id))] })
      else await repo.deleteTransactions([ledgerTxId(e.id)])
    }

    if (m === 'POST' && !entryId) {
      const v = validateEntry(await readBody(c.req), categoryIds, sourceIds)
      const e: LedgerEntry = { id: `le_${randomUUID()}`, member_id: mem.id, ...v, created_at: nowIso, updated_at: nowIso }
      await repo.saveLedger(e)
      await syncFamily(e)
      return json(e, 201)
    }

    if (entryId && (m === 'PATCH' || m === 'DELETE')) {
      const id = decodeURIComponent(entryId)
      if (m === 'DELETE') {
        if (!(await repo.deleteLedger(mem.id, id))) throw new HttpError(404, '내역을 찾을 수 없습니다.')
        await repo.deleteTransactions([ledgerTxId(id)])
        return json({ ok: true })
      }
      const existing = (await repo.listLedger(mem.id, {})).find((x) => x.id === id)
      if (!existing) throw new HttpError(404, '내역을 찾을 수 없습니다.')
      const v = validateEntry({ ...existing, ...(await readBody(c.req)) }, categoryIds, sourceIds)
      const e: LedgerEntry = { ...existing, ...v, updated_at: nowIso }
      await repo.saveLedger(e)
      await syncFamily(e)
      return json(e)
    }
  }

  // ── 온가족 월 정산 ──────────────────────────────────────
  if (m === 'GET' && p === '/api/settlements') {
    needViewer(c)
    return json(await repo.listSettlements(36))
  }

  if (m === 'POST' && p === '/api/settlements/parse') {
    needAdmin(c)
    const b = await readBody(c.req)
    if (!isStr(b.text, 20_000) || !b.text.trim()) throw new HttpError(400, '정산 내용을 붙여 넣어 주세요.')
    const members = await repo.loadMembers()
    const today = c.now().toISOString().slice(0, 10)
    const parsed = parseSettlementText(b.text, members, today)
    let i = 0
    return json({ ...parsed, items: sectionsToItems(parsed.sections, () => `tmp_${i++}`) })
  }

  if (p === '/api/settings/common-mapping') {
    if (m === 'GET') {
      needViewer(c)
      return json({ ...DEFAULT_COMMON_MAPPING, ...((await repo.getSetting<Record<string, string>>(COMMON_MAPPING_KEY)) ?? {}) })
    }
    if (m === 'PUT') {
      needAdmin(c)
      const b = await readBody(c.req)
      const out: Record<string, string> = {}
      for (const [k, v] of Object.entries(b)) {
        if (!/^[a-z0-9_]{1,40}$/.test(k) || !isStr(v, 30) || !v.trim()) throw new HttpError(400, '연결 설정 형식이 올바르지 않습니다.')
        out[k] = v.trim()
      }
      await repo.setSetting(COMMON_MAPPING_KEY, out)
      return json(out)
    }
  }

  // 정산 카드 배치 (가족 공용, 화면 배치만이라 입장번호로 변경 가능)
  if (p === '/api/settings/settlement-layout') {
    needViewer(c)
    if (m === 'GET') {
      const v = await repo.getSetting<string[][]>(LAYOUT_KEY)
      return json({ columns: v?.length ? v : null }) // 빈 배열 = 기본 배치
    }
    if (m === 'PUT') {
      const b = await readBody(c.req)
      if (b.columns === null) {
        // DB 의 value 칸은 NULL 불가 → 빈 배열로 저장해 '기본 배치'를 표시
        await repo.setSetting(LAYOUT_KEY, [])
        return json({ columns: null })
      }
      if (!isValidLayout(b.columns)) throw new HttpError(400, '배치 형식이 올바르지 않습니다.')
      await repo.setSetting(LAYOUT_KEY, b.columns)
      return json({ columns: b.columns })
    }
  }

  const sm = p.match(/^\/api\/settlements\/([0-9]{4}-[0-9]{2})(\/suggest)?$/)
  if (sm) {
    const [, month, suggest] = sm
    if (!isMonth(month)) throw new HttpError(400, '월 형식이 올바르지 않습니다.')

    if (m === 'GET' && suggest) {
      // 반자동 채우기 제안: 카드(공동) → 공동 항목, 개인 가계부 + 본인 지정 카드 → 구성원 합계
      needAdmin(c)
      const r = monthRange(month)
      const [txs, ledger, members, saved] = await Promise.all([
        repo.loadTransactions(r),
        repo.ledgerTotals(r),
        repo.loadMembers(),
        repo.getSetting<Record<string, string>>(COMMON_MAPPING_KEY),
      ])
      const mapping = { ...DEFAULT_COMMON_MAPPING, ...(saved ?? {}) }
      const cardByMember: Record<string, number> = {}
      // 개인 가계부에서 올라간 거래는 가계부 합계에 이미 포함 → 여기서 또 더하지 않음 (이중 집계 방지)
      for (const t of txs) if (t.status === 'approved' && t.member_id && t.origin !== 'ledger') cardByMember[t.member_id] = (cardByMember[t.member_id] ?? 0) + t.amount
      return json({
        common: suggestCommon(txs, month, mapping),
        members: members
          .filter((x) => x.active)
          .map((x) => ({ member_id: x.id, name: x.name, ledger: ledger[x.id] ?? 0, card: cardByMember[x.id] ?? 0, amount: (ledger[x.id] ?? 0) + (cardByMember[x.id] ?? 0) })),
      })
    }

    if (m === 'GET') {
      needViewer(c)
      const s = await repo.getSettlement(month)
      if (!s) throw new HttpError(404, '이 달의 정산이 없습니다.')
      return json(s)
    }

    if (m === 'PUT') {
      needAdmin(c)
      const b = await readBody(c.req)
      const memo = b.memo ?? ''
      if (!isStr(memo, 500)) throw new HttpError(400, '메모가 너무 깁니다.')
      const members = await repo.loadMembers()
      const st: Settlement = { month, memo: memo.trim(), items: validateItems(b.items, new Set(members.map((x) => x.id))), updated_at: c.now().toISOString() }
      await repo.saveSettlement(st)
      return json(st)
    }

    if (m === 'DELETE') {
      needAdmin(c)
      await repo.deleteSettlement(month)
      return json({ ok: true })
    }
  }

  return null
}
