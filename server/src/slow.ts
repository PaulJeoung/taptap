import { isDbTimeout } from './pgRepo'

/** Netlify 함수 제한(10초)보다 먼저 끊어서 502/504 대신 안내 메시지를 돌려주기 위한 시간 */
export const DB_DEADLINE_MS = 8000

export class DeadlineError extends Error {
  constructor() {
    super('deadline')
  }
}

export function withDeadline<T>(p: Promise<T>, ms = DB_DEADLINE_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([
    p,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new DeadlineError()), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** DB 지연(마감 초과·statement_timeout·잠금 대기) 여부 */
export const isSlow = (e: unknown) => e instanceof DeadlineError || isDbTimeout(e)
