/** 'YYYY-MM-DD' 문자열 기반 날짜 계산 (UTC로만 계산해 시간대 영향 없음) */

const pad = (n: number, w = 2) => String(n).padStart(w, '0')

export function toDate(ymd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

export function fmt(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
}

export function addDays(ymd: string, n: number): string {
  const d = toDate(ymd)
  d.setUTCDate(d.getUTCDate() + n)
  return fmt(d)
}

export function addMonths(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const target = new Date(Date.UTC(y, m - 1 + n, 1))
  const dim = daysInMonth(fmt(target))
  target.setUTCDate(Math.min(d, dim))
  return fmt(target)
}

export function daysInMonth(ymd: string): number {
  const [y, m] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** 월요일=0 … 일요일=6 */
export function dowMon(ymd: string): number {
  return (toDate(ymd).getUTCDay() + 6) % 7
}

export function diffDays(a: string, b: string): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / 86400000)
}

export function monthKey(ymd: string): string {
  return ymd.slice(0, 7)
}

export function todayLocal(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export const DOW_KO = ['월', '화', '수', '목', '금', '토', '일']
