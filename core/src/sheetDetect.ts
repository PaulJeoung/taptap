import type { Sheet, SummaryInfo } from './types'

export type Field =
  | 'card_no'
  | 'member_type'
  | 'date'
  | 'time'
  | 'merchant'
  | 'amount'
  | 'installment_type'
  | 'installment_months'
  | 'approval_no'
  | 'cancel'
  | 'points'
  | 'settle_date'
  // 양식 CSV 등 행마다 값을 지정하는 칸
  | 'category'
  | 'method'
  | 'member'
  | 'memo'

export type Aliases = Partial<Record<Field, string[]>>

export type ColumnMap = Partial<Record<Field, number>>

export interface TxSheet {
  sheet: Sheet
  headerRow: number
  columns: ColumnMap
  region: string
}

/** 헤더 비교용 정규화: 공백·괄호 단위 제거 */
export const normHeader = (v: unknown) =>
  String(v ?? '')
    .replace(/\s+/g, '')
    .replace(/\((원|건)\)$/, '')
    .trim()

/** 카드 이용내역 공통 별칭 (삼성카드 기준 + 흔한 표현) */
export const DEFAULT_ALIASES: Aliases = {
  card_no: ['카드번호'],
  member_type: ['본인가족구분', '본인/가족', '이용자구분'],
  date: ['승인일자', '이용일자', '이용일', '거래일자'],
  time: ['승인시각', '승인시간', '이용시각', '이용시간'],
  merchant: ['가맹점명', '이용가맹점', '이용하신곳', '가맹점'],
  amount: ['원화환산금액', '원화승인금액', '승인금액', '이용금액'],
  installment_type: ['일시불할부구분', '이용구분', '할부구분'],
  installment_months: ['할부개월', '할부기간'],
  approval_no: ['승인번호'],
  cancel: ['취소여부', '취소구분', '승인취소'],
  points: ['사용포인트', '포인트사용'],
  settle_date: ['결제일', '결제예정일'],
}

export const REQUIRED: Field[] = ['date', 'merchant', 'amount']

/**
 * 머리줄 → 칸 번호. exact=true 면 칸 이름이 정확히 같아야 함 (사용자 프로필)
 */
export function mapColumns(header: unknown[], aliases: Aliases = DEFAULT_ALIASES, exact = false): ColumnMap {
  const cells = header.map(normHeader)
  const map: ColumnMap = {}
  for (const field of Object.keys(aliases) as Field[]) {
    // 별칭 순서대로 우선 (예: 해외 시트에서 원화환산금액이 승인금액보다 우선)
    for (const alias of aliases[field] ?? []) {
      const a = normHeader(alias)
      const idx = cells.findIndex((c) => c === a || (!exact && c.startsWith(a)))
      if (idx >= 0) {
        map[field] = idx
        break
      }
    }
  }
  return map
}

export const HEADER_SCAN_ROWS = 15

export interface FindOptions {
  aliases?: Aliases
  exact?: boolean
  sheetName?: string // 이 이름의 시트만
  headerRow?: number // 머리줄 위치 고정
}

/** 헤더 행에 날짜·가맹점(내용)·금액 칸이 있는 시트를 모두 거래 시트로 판단 */
export function findTransactionSheets(sheets: Sheet[], opts: FindOptions = {}): TxSheet[] {
  const found: TxSheet[] = []
  for (const sheet of sheets) {
    if (opts.sheetName && sheet.name !== opts.sheetName) continue
    const limit = Math.min(sheet.rows.length, HEADER_SCAN_ROWS)
    for (let r = opts.headerRow ?? 0; r < (opts.headerRow !== undefined ? Math.min(opts.headerRow + 1, sheet.rows.length) : limit); r++) {
      const columns = mapColumns(sheet.rows[r] ?? [], opts.aliases ?? DEFAULT_ALIASES, opts.exact)
      if (REQUIRED.every((f) => columns[f] !== undefined)) {
        found.push({ sheet, headerRow: r, columns, region: /해외/.test(sheet.name) ? '해외' : '국내' })
        break
      }
    }
  }
  return found
}

/** '■ 카드이용내역' 같은 요약 시트에서 조회기간·합계·건수 추출 (검증용) */
export function findSummary(sheets: Sheet[]): SummaryInfo | null {
  for (const sheet of sheets) {
    const limit = Math.min(sheet.rows.length - 1, HEADER_SCAN_ROWS)
    for (let r = 0; r < limit; r++) {
      const header = (sheet.rows[r] ?? []).map(normHeader)
      const iTotal = header.findIndex((h) => h.startsWith('금액합계'))
      const iCount = header.findIndex((h) => h.startsWith('건수합계'))
      if (iTotal < 0 && iCount < 0) continue
      const values = sheet.rows[r + 1] ?? []
      const iPeriod = header.findIndex((h) => h.startsWith('조회기간'))
      let from: string | null = null
      let to: string | null = null
      if (iPeriod >= 0) {
        const m = String(values[iPeriod] ?? '').match(/(\d{4})[.\-/](\d{2})[.\-/](\d{2})\s*~\s*(\d{4})[.\-/](\d{2})[.\-/](\d{2})/)
        if (m) {
          from = `${m[1]}-${m[2]}-${m[3]}`
          to = `${m[4]}-${m[5]}-${m[6]}`
        }
      }
      const num = (i: number) => {
        if (i < 0) return null
        const n = Number(String(values[i] ?? '').replace(/,/g, ''))
        return Number.isFinite(n) ? Math.round(n) : null
      }
      return { period_from: from, period_to: to, total_amount: num(iTotal), total_count: num(iCount) }
    }
  }
  return null
}
