import type { Category, ImportReport, MerchantRule, Store, Transaction } from '@core/types'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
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
    if ((res.status === 401 || res.status === 403) && !url.startsWith('/api/auth/')) onAuthError?.(res.status)
    throw new ApiError(res.status, (body as { error?: string }).error ?? `요청 실패 (${res.status})`)
  }
  return body as T
}

const json = (method: string, data: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(data),
})

export type ImportResult = ImportReport | { file_name: string; error: string }

export interface TxPatch {
  category_id?: string
  memo?: string
  tags?: string[]
  apply_to_merchant?: boolean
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
  state: () => req<Store>('/api/state'),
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
