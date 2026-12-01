import { describe, expect, it } from 'vitest'
import { BOM, csvCell, parseCsv, transactionsToCsv, TX_COLUMNS } from '../src/csv'
import { tx } from './helpers'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

describe('CSV 내보내기', () => {
  it('[CS-01] UTF-8 BOM + 헤더 + CRLF', () => {
    const out = transactionsToCsv([])
    expect(out.startsWith(BOM)).toBe(true)
    expect(out).toBe(`${BOM}${TX_COLUMNS.join(',')}\r\n`)
  })

  it('[CS-02] 쉼표·따옴표·줄바꿈 이스케이프, null 은 빈칸, 배열은 | 로 연결', () => {
    expect(csvCell('롯데쇼핑, 딘타이펑')).toBe('"롯데쇼핑, 딘타이펑"')
    expect(csvCell('5"인치')).toBe('"5""인치"')
    expect(csvCell('a\nb')).toBe('"a\nb"')
    expect(csvCell(null)).toBe('')
    expect(csvCell(['여행', '가족'])).toBe('여행|가족')
  })

  it('[CS-03] 내보낸 CSV를 다시 읽으면 값이 그대로 (승인번호 앞자리 0 포함)', () => {
    const t = tx({ approved_date: '2026-11-22', amount: 1680, merchant_raw: '상품권, "NICEP"', approval_no: '00908234', memo: '줄\n바꿈', tags: ['a', 'b'] })
    const rows = parseCsv(transactionsToCsv([t]))
    expect(rows[0]).toEqual(TX_COLUMNS)
    const rec = Object.fromEntries(TX_COLUMNS.map((c, i) => [c, rows[1][i]]))
    expect(rec).toMatchObject({ merchant_raw: '상품권, "NICEP"', approval_no: '00908234', amount: '1680', memo: '줄\n바꿈', tags: 'a|b', settle_date: '' })
  })

  it('[CS-04] CSV 컬럼이 db/supabase.sql transactions 테이블 컬럼과 일치', () => {
    const sql = readFileSync(fileURLToPath(new URL('../../db/supabase.sql', import.meta.url)), 'utf8')
    const body = sql.split('create table if not exists taptap.transactions (')[1].split(');')[0]
    const cols = body
      .split('\n')
      .map((l) => l.trim().split(/\s+/)[0])
      .filter((w) => /^[a-z_0-9]+$/.test(w))
    expect(cols).toEqual(TX_COLUMNS)
  })
})
