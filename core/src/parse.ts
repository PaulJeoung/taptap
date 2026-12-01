import type { ParsedTx } from './types'
import type { TxSheet } from './sheetDetect'
import { normalizeMerchant } from './categorize'

const pad = (n: number, w = 2) => String(n).padStart(w, '0')
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v)).trim()

/** Excel 날짜 일련번호(1900 체계) → YYYY-MM-DD */
function excelSerialToYmd(serial: number): string {
  const ms = Math.round((serial - 25569) * 86400000)
  const d = new Date(ms)
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

export function parseDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}`
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) return excelSerialToYmd(Math.floor(v))
  const s = str(v)
  let m = s.match(/^(\d{4})[.\-/년\s]+(\d{1,2})[.\-/월\s]+(\d{1,2})/)
  if (!m) m = s.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  return `${y}-${pad(mo)}-${pad(d)}`
}

export function parseTime(v: unknown): string {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${pad(v.getHours())}:${pad(v.getMinutes())}:${pad(v.getSeconds())}`
  }
  if (typeof v === 'number' && v >= 0 && v < 1) {
    const total = Math.round(v * 86400)
    return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
  }
  const m = str(v).match(/^(\d{1,2}):?(\d{2}):?(\d{2})?$/)
  if (!m) return '00:00:00'
  return `${pad(Number(m[1]))}:${m[2]}:${m[3] ?? '00'}`
}

export function parseAmount(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null
  const s = str(v).replace(/[,원\s]/g, '')
  if (s === '' || s === '-') return null
  const n = Number(s)
  return Number.isFinite(n) ? Math.round(n) : null
}

export function parseSettleDate(v: unknown): string | null {
  const s = str(v)
  if (!s) return null
  return parseDate(s)
}

export function isCancelled(v: unknown): boolean {
  const s = str(v)
  if (s === '' || s === '-' || s === 'N' || s === '정상') return false
  return /취소|^Y$/i.test(s)
}

export function cardLast4(v: unknown): string {
  const digits = str(v).replace(/\D/g, '')
  return digits.slice(-4)
}

/** 승인번호: 문자열 그대로 유지(앞자리 0 보존). 숫자로 읽힌 경우 8자리로 패딩 */
export function parseApprovalNo(v: unknown): string {
  if (typeof v === 'number') return String(Math.round(v)).padStart(8, '0')
  return str(v)
}

export interface ParseResult {
  rows: Omit<ParsedTx, 'tx_key'>[]
  errors: string[]
  read: number
}

export function parseTxSheet(tx: TxSheet): ParseResult {
  const { sheet, headerRow, columns: c, region } = tx
  const out: ParseResult = { rows: [], errors: [], read: 0 }
  const get = (row: unknown[], i: number | undefined) => (i === undefined ? undefined : row[i])

  for (let r = headerRow + 1; r < sheet.rows.length; r++) {
    const row = sheet.rows[r] ?? []
    const merchantRaw = str(get(row, c.merchant))
    const dateRaw = get(row, c.date)
    // 빈 행, 또는 '합계/소계/총계' 행은 거래가 아님
    if (!str(dateRaw) && !merchantRaw) continue
    if (row.some((v) => /^(합계|소계|총계)/.test(str(v)))) continue
    out.read++

    const date = parseDate(dateRaw)
    const amount = parseAmount(get(row, c.amount))
    const line = `${sheet.name} ${r + 1}행`
    if (!date) {
      out.errors.push(`${line}: 승인일자 형식 오류 (${str(dateRaw)})`)
      continue
    }
    if (amount === null) {
      out.errors.push(`${line}: 승인금액 형식 오류`)
      continue
    }
    if (!merchantRaw) {
      out.errors.push(`${line}: 가맹점명 없음`)
      continue
    }
    const time = parseTime(get(row, c.time))
    const cancelRaw = str(get(row, c.cancel))
    const months = parseAmount(get(row, c.installment_months)) ?? 0
    out.rows.push({
      card_last4: cardLast4(get(row, c.card_no)),
      member_type: str(get(row, c.member_type)),
      approved_date: date,
      approved_time: time,
      approved_at: `${date}T${time}+09:00`,
      merchant_raw: merchantRaw,
      merchant_norm: normalizeMerchant(merchantRaw),
      amount,
      installment_type: str(get(row, c.installment_type)) || (months > 1 ? '할부' : '일시불'),
      installment_months: months,
      approval_no: parseApprovalNo(get(row, c.approval_no)),
      status: isCancelled(cancelRaw) ? 'cancelled' : 'approved',
      cancel_raw: cancelRaw,
      points_used: parseAmount(get(row, c.points)) ?? 0,
      settle_date: parseSettleDate(get(row, c.settle_date)),
      region,
    })
  }
  return out
}
