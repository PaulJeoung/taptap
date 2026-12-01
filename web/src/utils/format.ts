import { DOW_KO, dowMon } from '@core/dateUtil'

const nf = new Intl.NumberFormat('ko-KR')

export const won = (n: number) => `${nf.format(Math.round(n))}원`
export const num = (n: number) => nf.format(Math.round(n))

/** 12,345 → 1.2만, 1,234,567 → 123만 */
export function manwon(n: number): string {
  const v = n / 10000
  if (Math.abs(v) >= 100) return `${nf.format(Math.round(v))}만`
  if (Math.abs(v) >= 1) return `${Math.round(v * 10) / 10}만`
  return nf.format(Math.round(n))
}

export const pct = (r: number | null, digits = 0) => (r === null ? '-' : `${(r * 100).toFixed(digits)}%`)

export function signedPct(r: number | null): string {
  if (r === null) return '비교 데이터 없음'
  const p = Math.round(r * 100)
  return `${p > 0 ? '+' : ''}${p}%`
}

/** 2026-11-30 → 11월 30일 (일) */
export function dayLabel(ymd: string): string {
  const [, m, d] = ymd.split('-').map(Number)
  return `${m}월 ${d}일 (${DOW_KO[dowMon(ymd)]})`
}

export const shortDate = (ymd: string) => ymd.slice(5).replace('-', '.')
