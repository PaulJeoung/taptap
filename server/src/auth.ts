import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

export type Role = 'viewer' | 'admin'

export const COOKIE = { viewer: 'tt_session', admin: 'tt_admin' } as const
export const TTL_SEC = { viewer: 7 * 24 * 3600, admin: 30 * 60 } as const

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url')

/** 서명된 토큰: base64url(payload).hmac — 서버의 SESSION_SECRET 없이는 위조 불가 */
export function signToken(role: Role, secret: string, nowSec: number): string {
  const payload = b64url(JSON.stringify({ r: role, exp: nowSec + TTL_SEC[role] }))
  const sig = createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

export function verifyToken(token: string | undefined, role: Role, secret: string, nowSec: number): { exp: number } | null {
  if (!token) return null
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return null
  const expected = createHmac('sha256', secret).update(payload).digest()
  const given = Buffer.from(sig, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { r: Role; exp: number }
    if (p.r !== role || typeof p.exp !== 'number' || p.exp <= nowSec) return null
    return { exp: p.exp }
  } catch {
    return null
  }
}

/** 길이와 상관없이 일정 시간 비교 (해시 후 비교) */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest()
  const hb = createHash('sha256').update(b).digest()
  return timingSafeEqual(ha, hb)
}

export function parseCookies(header: string | null): Record<string, string> {
  const out: Record<string, string> = {}
  if (!header) return out
  for (const part of header.split(';')) {
    const i = part.indexOf('=')
    if (i < 0) continue
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim())
  }
  return out
}

export function cookieHeader(name: string, value: string, maxAge: number, secure: boolean): string {
  return [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAge}`, secure ? 'Secure' : '']
    .filter(Boolean)
    .join('; ')
}

export type TurnstileVerifier = (token: string, ip: string) => Promise<boolean>

/** Cloudflare Turnstile 서버 검증 */
export function turnstileVerifier(secret: string, fetchImpl: typeof fetch = fetch): TurnstileVerifier {
  return async (token, ip) => {
    if (!token) return false
    const body = new URLSearchParams({ secret, response: token })
    if (ip) body.set('remoteip', ip)
    try {
      const res = await fetchImpl('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body })
      const json = (await res.json()) as { success?: boolean }
      return json.success === true
    } catch {
      return false
    }
  }
}

/** 무차별 대입 방지 기준 */
export const LOCK = {
  windowMin: 15,
  perIp: 5, // IP 하나당 15분에 5번 실패하면 잠금
  global: 30, // IP를 바꿔가며 시도해도 전체 15분 30번 실패면 잠금
}

// ── 구성원(개인 가계부) 번호 ──────────────────────────────────────────────

/** 개인 번호 해시: scrypt$salt$hash (평문은 어디에도 저장하지 않음) */
export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('base64url')
  const hash = scryptSync(pin, salt, 32).toString('base64url')
  return `scrypt$${salt}$${hash}`
}

export function verifyPin(pin: string, stored: string | null): boolean {
  if (!stored) return false
  const [alg, salt, hash] = stored.split('$')
  if (alg !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64url')
  const given = scryptSync(pin, salt, expected.length)
  return timingSafeEqual(given, expected)
}

export const MEMBER_TTL_SEC = 7 * 24 * 3600
export const memberCookie = (id: string) => `tt_m_${id}`

/**
 * 구성원 토큰: 구성원 id + 번호 버전(v, 해시 salt)을 담아 서명.
 * 번호를 바꾸거나 초기화하면 v 가 달라져 기존 토큰은 자동으로 무효.
 */
export function signMemberToken(memberId: string, pinVersion: string, secret: string, nowSec: number): string {
  const payload = b64url(JSON.stringify({ r: 'member', m: memberId, v: pinVersion, exp: nowSec + MEMBER_TTL_SEC }))
  const sig = createHmac('sha256', secret).update(payload).digest('base64url')
  return `${payload}.${sig}`
}

export function verifyMemberToken(token: string | undefined, memberId: string, pinVersion: string | null, secret: string, nowSec: number): boolean {
  if (!token || !pinVersion) return false
  const [payload, sig] = token.split('.')
  if (!payload || !sig) return false
  const expected = createHmac('sha256', secret).update(payload).digest()
  const given = Buffer.from(sig, 'base64url')
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false
  try {
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
    return p.r === 'member' && p.m === memberId && p.v === pinVersion && typeof p.exp === 'number' && p.exp > nowSec
  } catch {
    return false
  }
}
