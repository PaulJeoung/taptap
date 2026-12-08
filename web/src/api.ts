import type { Category, ImportReport, LedgerEntry, Member, MerchantRule, PaymentSource, Settlement, SettlementItem, Store, Transaction } from '@core/types'
import type { ImportProfile } from '@core/profiles'
import type { ParsedSettlement } from '@core/family'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body: Record<string, unknown> = {},
  ) {
    super(message)
  }
}

/** 401/403 이 오면 세션 상태를 다시 확인하도록 알림 */
let onAuthError: ((status: number) => void) | null = null
export const setAuthErrorHandler = (fn: (status: number) => void) => (onAuthError = fn)

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...init })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const b = body as Record<string, unknown>
    // 개인 가계부 번호 관련(401 locked)은 사이트 로그인 문제와 구분
    if ((res.status === 401 || res.status === 403) && !url.startsWith('/api/auth/') && !b.locked && !url.includes('/unlock') && !url.includes('/pin'))
      onAuthError?.(res.status)
    throw new ApiError(res.status, (b.error as string) ?? `요청 실패 (${res.status})`, b)
  }
  return body as T
}

const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})

export type ImportResult = (ImportReport & { profile_name?: string; format?: string }) | { file_name: string; error: string; unknown?: boolean; needSource?: boolean }

/** 미리보기 결과 (저장 안 함) */
export interface ImportPreview {
  file_name: string
  format?: string
  candidates?: { id: string; name: string; score: number }[]
  profile_id?: string | null
  profile_name?: string
  doc_type?: string
  unknown?: boolean
  error?: string
  sheets?: { name: string; rows: string[][] }[]
  need_source?: boolean
  new_sources?: string[]
  source_ids?: string[]
  count?: number
  total?: number
  period?: { from: string; to: string } | null
  sample?: { date: string; time: string; merchant: string; amount: number; status: string }[]
  errors?: string[]
  error_count?: number
  validation?: ImportReport['validation']
  would?: { added: number; updated: number; unchanged: number }
  duplicate_file?: boolean
}

export interface ManualTx {
  date: string
  amount: number
  merchant: string
  category_id: string
  source_id: string
  method?: string
  member_id?: string | null
  memo?: string
}

const fileForm = (file: File, profileId?: string | null, sourceId?: string | null) => {
  const fd = new FormData()
  fd.append('files', file, file.name)
  if (profileId) fd.append('profileId', profileId)
  if (sourceId) fd.append('sourceId', sourceId)
  return fd
}

export interface TxPatch {
  category_id?: string
  memo?: string
  tags?: string[]
  apply_to_merchant?: boolean
  member_id?: string | null
  date?: string
  amount?: number
  merchant?: string
  source_id?: string
  method?: string
}

export type PublicMember = Member & { unlocked: boolean }

export interface LedgerData {
  member: Member
  entries: LedgerEntry[]
  cards: Transaction[]
}

export interface SettlementSuggest {
  common: { name: string; amount: number }[]
  members: { member_id: string; name: string; ledger: number; card: number; amount: number }[]
}

export interface Session {
  viewer: boolean
  admin: boolean
  adminExp: number | null
}

export const api = {
  session: () => req<Session>('/api/session'),
  login: (pass: string, turnstileToken: string) => req<{ ok: true }>('/api/auth/login', json('POST', { pass, turnstileToken })),
  adminLogin: (pass: string) => req<{ ok: true }>('/api/auth/admin', json('POST', { pass })),
  logout: (scope: 'all' | 'admin') => req<{ ok: true }>('/api/auth/logout', json('POST', { scope })),
  state: (from?: string) => req<Store & { from: string }>(`/api/state${from ? `?from=${from}` : ''}`),
  transactions: (from: string, to?: string) => req<Transaction[]>(`/api/transactions?from=${from}${to ? `&to=${to}` : ''}`),
  members: () => req<PublicMember[]>('/api/members'),
  saveMembers: (m: Partial<Member>[]) => req<Member[]>('/api/members', json('PUT', m)),
  memberUnlock: (id: string, pin: string) => req<{ ok: true; mustChange?: boolean }>(`/api/members/${id}/unlock`, json('POST', { pin })),
  memberSetPin: (id: string, next: string, current?: string) => req<{ ok: true }>(`/api/members/${id}/pin`, json('POST', { next, current })),
  memberLock: (id: string) => req<{ ok: true }>(`/api/members/${id}/lock`, json('POST', {})),
  memberResetPin: (id: string) => req<{ ok: true }>(`/api/members/${id}/reset-pin`, json('POST', {})),
  ledger: (id: string, from?: string) => req<LedgerData>(`/api/ledger/${id}${from ? `?from=${from}` : ''}`),
  addLedger: (id: string, e: Pick<LedgerEntry, 'date' | 'amount' | 'category_id' | 'memo'> & Partial<Pick<LedgerEntry, 'share_to_family' | 'source_id'>>) => req<LedgerEntry>(`/api/ledger/${id}`, json('POST', e)),
  editLedger: (id: string, entryId: string, e: Partial<LedgerEntry>) => req<LedgerEntry>(`/api/ledger/${id}/${encodeURIComponent(entryId)}`, json('PATCH', e)),
  deleteLedger: (id: string, entryId: string) => req<{ ok: true }>(`/api/ledger/${id}/${encodeURIComponent(entryId)}`, { method: 'DELETE' }),
  settlements: () => req<Settlement[]>('/api/settlements'),
  saveSettlement: (month: string, memo: string, items: Partial<SettlementItem>[]) => req<Settlement>(`/api/settlements/${month}`, json('PUT', { memo, items })),
  deleteSettlement: (month: string) => req<{ ok: true }>(`/api/settlements/${month}`, { method: 'DELETE' }),
  parseSettlement: (text: string) => req<ParsedSettlement & { items: SettlementItem[] }>('/api/settlements/parse', json('POST', { text })),
  suggestSettlement: (month: string) => req<SettlementSuggest>(`/api/settlements/${month}/suggest`),
  settlementLayout: () => req<{ columns: string[][] | null }>('/api/settings/settlement-layout'),
  saveSettlementLayout: (columns: string[][] | null) => req<{ columns: string[][] | null }>('/api/settings/settlement-layout', json('PUT', { columns })),
  commonMapping: () => req<Record<string, string>>('/api/settings/common-mapping'),
  saveCommonMapping: (m: Record<string, string>) => req<Record<string, string>>('/api/settings/common-mapping', json('PUT', m)),
  previewImport: (file: File, profileId?: string | null, sourceId?: string | null) =>
    req<ImportPreview[]>('/api/import/preview', { method: 'POST', body: fileForm(file, profileId, sourceId) }).then((r) => r[0]),
  importFile: (file: File, profileId?: string | null, sourceId?: string | null) =>
    req<ImportResult[]>('/api/import', { method: 'POST', body: fileForm(file, profileId, sourceId) }).then((r) => r[0]),
  importProfiles: () => req<ImportProfile[]>('/api/import/profiles'),
  saveImportProfile: (m: Record<string, unknown>) => req<ImportProfile>('/api/import/profiles', json('POST', m)),
  deleteImportProfile: (id: string) => req<{ ok: true }>(`/api/import/profiles/${id}`, { method: 'DELETE' }),
  sources: () => req<PaymentSource[]>('/api/sources'),
  saveSources: (s: Partial<PaymentSource>[]) => req<PaymentSource[]>('/api/sources', json('PUT', s)),
  addTransaction: (t: ManualTx) => req<Transaction>('/api/transactions', json('POST', t)),
  deleteTransaction: (id: string) => req<{ ok: true }>(`/api/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  importFiles: (files: File[]) => {
    const fd = new FormData()
    files.forEach((f) => fd.append('files', f, f.name))
    return req<ImportResult[]>('/api/import', { method: 'POST', body: fd })
  },
  patchTx: (id: string, patch: TxPatch) => req<Transaction>(`/api/transactions/${encodeURIComponent(id)}`, json('PATCH', patch)),
  saveCategories: (c: Category[]) => req<Category[]>('/api/categories', json('PUT', c)),
  saveRules: (r: MerchantRule[]) => req<{ rules: MerchantRule[]; recategorized: number }>('/api/rules', json('PUT', r)),
  reapply: () => req<{ recategorized: number }>('/api/rules/reapply', { method: 'POST' }),
}
