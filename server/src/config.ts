import path from 'node:path'
import { turnstileVerifier } from './auth'
import { createHandler } from './handler'
import { FileRepo } from './repo'
import { PgRepo } from './pgRepo'

/**
 * 환경변수로 API 핸들러 생성.
 * requireDb=true(Netlify) 이면 DATABASE_URL 필수, 로컬은 없으면 data/ 폴더 사용.
 */
export function handlerFromEnv(opts: { requireDb: boolean }) {
  const env = process.env
  const missing = ['ENTRA_PASS', 'MANAGE_PASS', 'SESSION_SECRET', 'TURNSTILE_SECRET_KEY'].filter((k) => !env[k])
  if (opts.requireDb && !env.DATABASE_URL) missing.push('DATABASE_URL')
  if (missing.length) {
    const msg = `서버 환경변수가 설정되지 않았습니다: ${missing.join(', ')}`
    console.error(msg)
    return async () => new Response(JSON.stringify({ error: msg }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }
  if (env.SESSION_SECRET!.length < 32) console.warn('SESSION_SECRET 은 32자 이상 무작위 문자열을 권장합니다.')
  let repo
  try {
    repo = env.DATABASE_URL ? new PgRepo(env.DATABASE_URL) : new FileRepo(path.resolve(env.DATA_DIR ?? 'data'))
  } catch {
    // 접속 주소 형식 오류 시 함수가 죽지 않도록 (값은 로그에 남기지 않음)
    const msg = 'DATABASE_URL 형식이 올바르지 않습니다. (@ 개수, 따옴표·공백, 자리표시자 확인)'
    console.error(msg)
    return async () => new Response(JSON.stringify({ error: msg }), { status: 500, headers: { 'Content-Type': 'application/json' } })
  }
  return createHandler({
    repo,
    entraPass: env.ENTRA_PASS!,
    managePass: env.MANAGE_PASS!,
    sessionSecret: env.SESSION_SECRET!,
    verifyTurnstile: turnstileVerifier(env.TURNSTILE_SECRET_KEY!),
  })
}
