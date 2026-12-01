import * as XLSX from 'xlsx'
import type { Sheet } from './types'

/** .xlsx/.xls 버퍼 → Sheet[] (서버·테스트 전용, 웹 번들에는 포함하지 않음) */
export function readWorkbook(buf: Uint8Array): Sheet[] {
  const wb = XLSX.read(buf, { type: 'array', cellDates: true, raw: false })
  return wb.SheetNames.map((name) => ({
    name,
    rows: XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[name], { header: 1, raw: true, defval: null, blankrows: false }),
  }))
}
