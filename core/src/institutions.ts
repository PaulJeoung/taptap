import type { PaymentSource, SourceKind } from './types'

/** 기관(카드사·은행) 기본 목록. 목록에 없는 기관은 결제수단에서 직접 입력 가능 */
export interface Institution {
  code: string
  name: string
  kind: SourceKind
}

export const INSTITUTIONS: Institution[] = [
  { code: 'samsung_card', name: '삼성카드', kind: 'card' },
  { code: 'shinhan_card', name: '신한카드', kind: 'card' },
  { code: 'kb_card', name: 'KB국민카드', kind: 'card' },
  { code: 'hyundai_card', name: '현대카드', kind: 'card' },
  { code: 'lotte_card', name: '롯데카드', kind: 'card' },
  { code: 'hana_card', name: '하나카드', kind: 'card' },
  { code: 'woori_card', name: '우리카드', kind: 'card' },
  { code: 'bc_card', name: 'BC카드', kind: 'card' },
  { code: 'nh_card', name: 'NH농협카드', kind: 'card' },
  { code: 'ibk_card', name: 'IBK기업카드', kind: 'card' },
  { code: 'kb_bank', name: 'KB국민은행', kind: 'bank' },
  { code: 'shinhan_bank', name: '신한은행', kind: 'bank' },
  { code: 'woori_bank', name: '우리은행', kind: 'bank' },
  { code: 'hana_bank', name: '하나은행', kind: 'bank' },
  { code: 'nh_bank', name: 'NH농협은행', kind: 'bank' },
  { code: 'ibk_bank', name: 'IBK기업은행', kind: 'bank' },
  { code: 'kakao_bank', name: '카카오뱅크', kind: 'bank' },
  { code: 'toss_bank', name: '토스뱅크', kind: 'bank' },
  { code: 'k_bank', name: '케이뱅크', kind: 'bank' },
  { code: 'post_bank', name: '우체국', kind: 'bank' },
  { code: 'cash', name: '현금', kind: 'cash' },
  { code: 'other', name: '기타', kind: 'other' },
]

export const CASH_SOURCE_ID = 'src_cash'

export const DEFAULT_SOURCES: PaymentSource[] = [
  { id: CASH_SOURCE_ID, kind: 'cash', institution: 'cash', name: '현금', last4: null, member_id: null, active: true, sort: 90 },
]

export function institutionName(code: string): string {
  return INSTITUTIONS.find((i) => i.code === code)?.name ?? code
}

/** 카드사 + 카드 끝4자리 → 결제수단 id (기존 삼성카드 데이터 이전과 같은 규칙) */
export const cardSourceId = (institution: string, last4: string) => `src_${institution}_${last4}`.replace(/[^a-z0-9_]/g, '_')

export const isValidInstitutionCode = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9_]{2,40}$/.test(v)

/** 공통 필터: 기관(카드사·은행)·결제수단. 둘 다 비어 있으면 전체 */
export function applySourceFilter<T extends { source_id: string | null }>(
  txs: T[],
  sources: Pick<PaymentSource, 'id' | 'institution'>[],
  f: { institutions: string[]; sources: string[] },
): T[] {
  if (!f.institutions.length && !f.sources.length) return txs
  const inst = new Map(sources.map((s) => [s.id, s.institution]))
  return txs.filter((t) => {
    if (f.sources.length && !(t.source_id && f.sources.includes(t.source_id))) return false
    if (f.institutions.length && !(t.source_id && f.institutions.includes(inst.get(t.source_id) ?? ''))) return false
    return true
  })
}
