/**
 * 가져오기 프로필: 카드사·은행·양식별 "파일을 어떻게 읽을지" 규칙 (코드가 아니라 데이터)
 *  - 기본 제공: 삼성카드, 일반 카드 이용내역, 현금·계좌 양식
 *  - 사용자 프로필: 칸 짝짓기 화면에서 만든 것 (머리줄 구성이 같으면 자동 인식)
 */
import type { Category, Member, ParsedTx, PayMethod, Sheet, SourceKind, Transaction } from './types'
import { DEFAULT_ALIASES, HEADER_SCAN_ROWS, findSummary, findTransactionSheets, normHeader, type Aliases, type Field } from './sheetDetect'
import { parseTxSheet, type DateOrder, type ParseOptions } from './parse'
import { assignKeys } from './dedupe'
import { cardSourceId } from './institutions'
import { NoTransactionSheetError, type PreparedImport } from './importer'

export interface ImportProfile {
  id: string
  name: string
  institution: string
  kind: SourceKind
  /** approval: 승인(이용)내역, statement: 청구서(명세서), manual: 직접 작성 양식 */
  docType: 'approval' | 'statement' | 'manual'
  builtin: boolean
  detect: {
    headerAll: string[] // 머리줄에 모두 있어야 하는 칸 이름
    sheetName?: string // 시트 이름 정규식
    titleAny?: string[] // 첫 몇 줄에 있으면 가산점
    signature?: string // 사용자 프로필: 머리줄 전체 서명
  }
  aliases: Aliases
  exact?: boolean
  sheetName?: string
  headerRow?: number
  parse: ParseOptions
  /** legacy: 기존 삼성카드 키 그대로 / source: 결제수단 id 를 키 앞에 붙임 */
  keyMode: 'legacy' | 'source'
  defaultMethod: PayMethod
}

export const SAMSUNG_PROFILE: ImportProfile = {
  id: 'samsung_card',
  name: '삼성카드 이용내역',
  institution: 'samsung_card',
  kind: 'card',
  docType: 'approval',
  builtin: true,
  detect: { headerAll: ['본인가족구분', '승인일자', '승인시각', '가맹점명', '승인금액', '일시불할부구분'], sheetName: '이용내역' },
  aliases: DEFAULT_ALIASES,
  parse: { cancel: 'column' },
  keyMode: 'legacy',
  defaultMethod: 'card',
}

export const GENERIC_CARD_PROFILE: ImportProfile = {
  id: 'generic_card',
  name: '카드 이용내역 (일반)',
  institution: 'other',
  kind: 'card',
  docType: 'approval',
  builtin: true,
  detect: { headerAll: [] }, // 날짜·가맹점·금액 칸만 찾으면 후보 (낮은 점수)
  aliases: DEFAULT_ALIASES,
  parse: { cancel: 'column' },
  keyMode: 'source',
  defaultMethod: 'card',
}

/** 현금·계좌이체 등 직접 작성하는 양식 */
export const TEMPLATE_HEADERS = ['날짜', '금액', '내용', '분류', '결제수단', '사용한 사람', '메모']

export const TEMPLATE_PROFILE: ImportProfile = {
  id: 'manual_template',
  name: '현금·계좌 양식 (CSV)',
  institution: 'cash',
  kind: 'cash',
  docType: 'manual',
  builtin: true,
  detect: { headerAll: ['날짜', '금액', '내용'] },
  aliases: { date: ['날짜'], amount: ['금액'], merchant: ['내용'], category: ['분류'], method: ['결제수단'], member: ['사용한 사람', '사용자'], memo: ['메모'] },
  exact: true,
  parse: { cancel: 'none' },
  keyMode: 'source',
  defaultMethod: 'cash',
}

export const BUILTIN_PROFILES: ImportProfile[] = [SAMSUNG_PROFILE, TEMPLATE_PROFILE, GENERIC_CARD_PROFILE]

export const templateCsv = () => '﻿' + TEMPLATE_HEADERS.join(',') + '\r\n' + '2026-12-01,12000,시장 반찬,마트·장보기,현금,,\r\n'

/** 시트들의 머리줄 후보 (사용자 프로필 서명·칸 짝짓기용) */
export function headerSignature(cells: unknown[]): string {
  return cells.map(normHeader).filter(Boolean).join('|')
}

export interface Candidate {
  profile: ImportProfile
  score: number
}

/** 파일에 맞는 프로필 후보 (점수 높은 순). 40점 미만은 제외 */
export function detectProfiles(sheets: Sheet[], profiles: ImportProfile[]): Candidate[] {
  const headerRows: string[][] = []
  const texts: string[] = []
  for (const s of sheets)
    s.rows.slice(0, HEADER_SCAN_ROWS).forEach((row, i) => {
      headerRows.push(row.map(normHeader))
      if (i < 5) texts.push(row.map((c) => String(c ?? '')).join(' '))
    })
  const out: Candidate[] = []
  for (const p of profiles) {
    let score = 0
    if (p.detect.signature && headerRows.some((h) => h.filter(Boolean).join('|') === p.detect.signature)) score += 100
    const need = p.detect.headerAll.map(normHeader)
    if (need.length && headerRows.some((h) => need.every((n) => h.includes(n)))) score += 60
    if (p.detect.sheetName && sheets.some((s) => new RegExp(p.detect.sheetName!).test(s.name))) score += 10
    if (p.detect.titleAny?.some((t) => texts.some((x) => x.includes(t)))) score += 20
    // 실제로 거래 시트를 읽을 수 있어야 후보
    const readable = findTransactionSheets(sheets, { aliases: p.aliases, exact: p.exact, sheetName: p.sheetName, headerRow: p.headerRow }).length > 0
    if (!readable) continue
    if (!need.length && !p.detect.signature) score += 40 // 일반 프로필: 기본 점수만
    if (score >= 40) out.push({ profile: p, score })
  }
  return out.sort((a, b) => b.score - a.score)
}

/**
 * 프로필로 파일 해석 → 저장 전 준비 결과
 *  - 카드 프로필 + 카드번호 칸이 있으면 카드 끝4자리별 결제수단 자동 지정
 *  - 그 외는 fixedSourceId (사용자가 고른 결제수단) 필요
 */
export interface ProfilePrepared extends PreparedImport {
  profile: ImportProfile
  sourceIds: string[] // 이 파일이 쓰는 결제수단 id
  newCardSources: { id: string; last4: string }[] // 자동으로 만들 카드 결제수단
  needSource: boolean // 결제수단을 골라야 함
  resolveSource: (r: Omit<ParsedTx, 'tx_key'>) => string | null
}

export function prepareWithProfile(sheets: Sheet[], profile: ImportProfile, fixedSourceId?: string | null): ProfilePrepared {
  const txSheets = findTransactionSheets(sheets, { aliases: profile.aliases, exact: profile.exact, sheetName: profile.sheetName, headerRow: profile.headerRow })
  if (txSheets.length === 0) throw new NoTransactionSheetError(sheets.map((s) => s.name))
  const rows: Omit<ParsedTx, 'tx_key'>[] = []
  const errors: string[] = []
  let read = 0
  for (const ts of txSheets) {
    const r = parseTxSheet(ts, profile.parse)
    rows.push(...r.rows)
    errors.push(...r.errors)
    read += r.read
  }
  const hasCardNo = txSheets.some((t) => t.columns.card_no !== undefined)
  const resolveSource = (r: Omit<ParsedTx, 'tx_key'>): string | null => {
    if (profile.kind === 'card' && hasCardNo && /^\d{4}$/.test(r.card_last4) && profile.institution !== 'other') return cardSourceId(profile.institution, r.card_last4)
    return fixedSourceId ?? null
  }
  const needSource = rows.some((r) => !resolveSource(r))
  const newCards = new Map<string, string>()
  for (const r of rows) {
    const id = resolveSource(r)
    if (id && id !== fixedSourceId && profile.kind === 'card') newCards.set(id, r.card_last4)
  }
  const parsed = assignKeys(rows, profile.keyMode === 'legacy' ? undefined : (r) => resolveSource(r) ?? 'unassigned')
  return {
    parsed,
    errors,
    read,
    sheetNames: txSheets.map((t) => t.sheet.name),
    summary: findSummary(sheets),
    profile,
    sourceIds: [...new Set(rows.map(resolveSource).filter((x): x is string => !!x))],
    newCardSources: [...newCards.entries()].map(([id, last4]) => ({ id, last4 })),
    needSource,
    resolveSource,
  }
}

const METHOD_WORDS: [RegExp, PayMethod][] = [
  [/현금/, 'cash'],
  [/이체|계좌|송금/, 'transfer'],
  [/카드/, 'card'],
]

/** 새 거래에 결제수단·결제방식·출처·(양식의) 분류·사용자·메모를 붙이는 함수 */
export function makeDecorator(prep: ProfilePrepared, ctx: { categories: Category[]; members: Pick<Member, 'id' | 'name'>[] }) {
  const origin: Transaction['origin'] = prep.profile.docType === 'manual' ? 'csv' : 'import'
  return (inc: ParsedTx): Partial<Transaction> => {
    const x = inc.extra ?? {}
    const out: Partial<Transaction> = { source_id: prep.resolveSource(inc), origin, method: prep.profile.defaultMethod }
    if (x.method) out.method = METHOD_WORDS.find(([re]) => re.test(x.method!))?.[1] ?? prep.profile.defaultMethod
    if (x.category) {
      const c = ctx.categories.find((c) => c.name === x.category || c.id === x.category)
      if (c) {
        out.category_id = c.id
        out.category_source = 'manual'
      }
    }
    if (x.member) out.member_id = ctx.members.find((m) => m.name === x.member)?.id ?? null
    if (x.memo) out.memo = x.memo.slice(0, 500)
    return out
  }
}

/** 칸 짝짓기 결과 → 사용자 프로필 */
export interface MappingInput {
  name: string
  institution: string
  kind: SourceKind
  sheetName: string
  headerRow: number
  header: unknown[] // 그 머리줄의 칸들
  columns: Partial<Record<Field, number>> // 필드 → 칸 번호
  cancel: 'column' | 'negative' | 'none'
  dateOrder: DateOrder
}

export function profileFromMapping(m: MappingInput, id: string): ImportProfile {
  const aliases: Aliases = {}
  for (const [f, idx] of Object.entries(m.columns)) if (idx !== undefined && idx !== null && m.header[idx] !== undefined) aliases[f as Field] = [String(m.header[idx])]
  return {
    id,
    name: m.name,
    institution: m.institution,
    kind: m.kind,
    docType: m.kind === 'cash' ? 'manual' : 'approval',
    builtin: false,
    detect: { headerAll: [], signature: headerSignature(m.header) },
    aliases,
    exact: true,
    sheetName: m.sheetName,
    headerRow: m.headerRow,
    parse: { cancel: m.cancel, dateOrder: m.dateOrder },
    keyMode: 'source',
    defaultMethod: m.kind === 'card' ? 'card' : m.kind === 'bank' ? 'transfer' : 'cash',
  }
}
