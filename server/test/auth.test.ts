import { describe, expect, it } from 'vitest'
import { cookieHeader, parseCookies, safeEqual, signToken, turnstileVerifier, verifyToken } from '../src/auth'

const S = 's'.repeat(40)

describe('세션 토큰·번호 비교', () => {
  it('[TK-01] 서명한 토큰은 같은 역할·같은 비밀키로만 검증', () => {
    const tok = signToken('viewer', S, 1000)
    expect(verifyToken(tok, 'viewer', S, 1001)).toEqual({ exp: 1000 + 7 * 24 * 3600 })
    expect(verifyToken(tok, 'admin', S, 1001)).toBeNull()
    expect(verifyToken(tok, 'viewer', 'other'.repeat(10), 1001)).toBeNull()
  })

  it('[TK-02] 만료되면 거부 (관리 30분)', () => {
    const tok = signToken('admin', S, 1000)
    expect(verifyToken(tok, 'admin', S, 1000 + 1799)).not.toBeNull()
    expect(verifyToken(tok, 'admin', S, 1000 + 1800)).toBeNull()
  })

  it('[TK-03] 본문을 바꾸면(만료 연장 시도) 서명 불일치로 거부', () => {
    const [, sig] = signToken('viewer', S, 1000).split('.')
    const forged = Buffer.from(JSON.stringify({ r: 'viewer', exp: 9_999_999_999 })).toString('base64url')
    expect(verifyToken(`${forged}.${sig}`, 'viewer', S, 1001)).toBeNull()
    expect(verifyToken('garbage', 'viewer', S, 1001)).toBeNull()
    expect(verifyToken(undefined, 'viewer', S, 1001)).toBeNull()
  })

  it('[TK-04] 번호 비교: 앞자리 0 포함 문자열 그대로 비교', () => {
    expect(safeEqual('01012345678', '01012345678')).toBe(true)
    expect(safeEqual('1012345678', '01012345678')).toBe(false)
    expect(safeEqual('', '1016')).toBe(false)
  })

  it('[TK-05] 쿠키 파싱·생성', () => {
    expect(parseCookies('a=1; tt_session=x.y; b=%ED%95%9C')).toEqual({ a: '1', tt_session: 'x.y', b: '한' })
    expect(cookieHeader('tt_admin', 'v', 1800, false)).toBe('tt_admin=v; Path=/; HttpOnly; SameSite=Strict; Max-Age=1800')
  })
})

describe('Turnstile 검증', () => {
  const fake = (success: boolean, capture?: (b: URLSearchParams) => void) =>
    (async (_url: string, init: RequestInit) => {
      capture?.(init.body as URLSearchParams)
      return new Response(JSON.stringify({ success }))
    }) as unknown as typeof fetch

  it('[TS-01] 성공 응답이면 통과, 비밀키·토큰·IP 전달', async () => {
    let sent: URLSearchParams | undefined
    const ok = await turnstileVerifier('secret', fake(true, (b) => (sent = b)))('tok', '1.2.3.4')
    expect(ok).toBe(true)
    expect(Object.fromEntries(sent!)).toEqual({ secret: 'secret', response: 'tok', remoteip: '1.2.3.4' })
  })

  it('[TS-02] 실패 응답·빈 토큰·네트워크 오류는 거부', async () => {
    expect(await turnstileVerifier('s', fake(false))('tok', '')).toBe(false)
    expect(await turnstileVerifier('s', fake(true))('', '')).toBe(false)
    const broken = (async () => {
      throw new Error('down')
    }) as unknown as typeof fetch
    expect(await turnstileVerifier('s', broken)('tok', '')).toBe(false)
  })
})
