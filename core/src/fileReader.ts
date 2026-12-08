/**
 * 업로드 파일 → 시트 (서버 전용)
 *  - .xlsx / 옛 .xls / 확장자만 .xls 인 HTML 표: 엑셀 라이브러리가 내용으로 판별
 *  - .csv / .txt: UTF-8 이 아니면 EUC-KR(CP949) 로 해석
 */
import type { Sheet } from './types'
import { readWorkbook } from './xlsx'
import { parseCsv } from './csv'

export const MAX_FILES = 5
export const MAX_TOTAL_BYTES = 5 * 1024 * 1024

export function decodeText(buf: Uint8Array): { text: string; encoding: 'utf-8' | 'euc-kr' } {
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf).replace(/^﻿/, ''), encoding: 'utf-8' }
  } catch {
    return { text: new TextDecoder('euc-kr').decode(buf), encoding: 'euc-kr' }
  }
}

const isZip = (b: Uint8Array) => b[0] === 0x50 && b[1] === 0x4b // xlsx
const isOle = (b: Uint8Array) => b[0] === 0xd0 && b[1] === 0xcf // 옛 xls

export function readAnyFile(buf: Uint8Array, fileName: string): { sheets: Sheet[]; format: string } {
  const isText = /\.(csv|txt|tsv)$/i.test(fileName) && !isZip(buf) && !isOle(buf)
  if (isText) {
    const { text, encoding } = decodeText(buf)
    const delimiterTab = /\.tsv$/i.test(fileName) || (!text.includes(',') && text.includes('\t'))
    const rows = delimiterTab ? text.split(/\r?\n/).filter(Boolean).map((l) => l.split('\t')) : parseCsv(text)
    return { sheets: [{ name: 'CSV', rows: rows.filter((r) => r.some((c) => String(c).trim() !== '')) }], format: `csv(${encoding})` }
  }
  const head = new TextDecoder('latin1').decode(buf.slice(0, 512)).toLowerCase()
  const format = isZip(buf) ? 'xlsx' : isOle(buf) ? 'xls' : /<html|<table|<!doctype/.test(head) ? 'html-xls' : 'unknown'
  if (format === 'html-xls') {
    // HTML 표 엑셀: 문자셋이 EUC-KR 인 경우가 많아 직접 디코딩해서 넘김
    // 카드사 명세서 중 '</td   >' 처럼 닫는 태그 안에 공백이 있는 파일이 있어, 그대로 두면 칸이 합쳐짐
    const text = decodeText(buf).text.replace(/<\/([a-z][a-z0-9]*)\s+>/gi, '</$1>')
    return { sheets: readWorkbook(new TextEncoder().encode(text)), format }
  }
  return { sheets: readWorkbook(buf), format }
}
