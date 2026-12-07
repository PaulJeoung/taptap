import { createHash, randomUUID } from 'node:crypto'
import type { Category, MerchantRule, Store, Transaction } from '../../core/src/types'
import { readWorkbook } from '../../core/src/xlsx'
import { applyImport, NoTransactionSheetError, prepareImport, reapplyRules, type PreparedImport } from '../../core/src/importer'
import { isDbTimeout, isDbUnreachable } from './pgRepo'
import { categorize, matchKey, normalizeMerchant, sortRules, UNCATEGORIZED } from '../../core/src/categorize'
import { transactionsToCsv } from '../../core/src/csv'
import { COOKIE, cookieHeader, LOCK, parseCookies, safeEqual, signToken, TTL_SEC, verifyToken, type Role, type TurnstileVerifier } from './auth'
import type { AttemptKind, Repo } from './repo'
import { SCHEMA_SQL } from './schemaSql'
import { download, HttpError, isStr, isYmd, json, readBody } from './http'
import { familyRoutes } from './familyRoutes'
import { publicMember } from '../../core/src/family'
import { addDays } from '../../core/src/dateUtil'

export interface Deps {
  repo: Repo
  entraPass: string
  managePass: string
  sessionSecret: string
  verifyTurnstile: TurnstileVerifier
  now?: () => Date
}

const MAX_UPLOAD = 6 * 1024 * 1024 // Netlify 함수 요청 한도

/** Netlify 함수 제한(10초)보다 먼저 끊어서 502/504 대신 안내 메시지를 돌려주기 위한 시간 */
export const DB_DEADLINE_MS = 8000

class DeadlineError extends Error {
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

const isSlow = (e: unknown) => e instanceof DeadlineError || isDbTimeout(e)

/** 요청 1건의 DB 호출 전체가 마감 시간 안에 끝나도록 감싼 저장소 */
function deadlineRepo(repo: Repo, budgetMs = DB_DEADLINE_MS): Repo {
  const end = Date.now() + budgetMs
  return new Proxy(repo, {
    get(target, key) {
      const v = (target as unknown as Record<PropertyKey, unknown>)[key]
      if (typeof v !== 'function') return v
      return (...args: unknown[]) => withDeadline((v as (...a: unknown[]) => Promise<unknown>).apply(target, args), Math.max(1, end - Date.now()))
    },
  })
}

export function clientIp(req: Request): string {
  return (
    req.headers.get('x-nf-client-connection-ip') ??
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    'local'
  )
}

function validateCategories(body: unknown): Category[] {
  if (!Array.isArray(body) || body.length === 0 || body.length > 100) throw new HttpError(400, '업종 목록 형식이 올바르지 않습니다.')
  const ids = new Set<string>()
  return body.map((c) => {
    if (!c || !isStr(c.id, 40) || !/^[a-z0-9_]+$/.test(c.id) || !isStr(c.name, 40) || !c.name.trim())
      throw new HttpError(400, '업종 id/이름이 올바르지 않습니다.')
    if (ids.has(c.id)) throw new HttpError(400, `업종 id 중복: ${c.id}`)
    ids.add(c.id)
    const budget = Number(c.budget ?? 0)
    if (!Number.isFinite(budget) || budget < 0) throw new HttpError(400, '예산은 0 이상의 숫자여야 합니다.')
    return {
      id: c.id,
      name: c.name.trim(),
      color: isStr(c.color, 20) && /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : '#a8a59a',
      icon: isStr(c.icon, 60) ? c.icon : 'pi pi-tag',
      budget: Math.round(budget),
      sort: Number.isFinite(Number(c.sort)) ? Number(c.sort) : 50,
    }
  })
}

function validateRules(body: unknown, categoryIds: Set<string>): MerchantRule[] {
  if (!Array.isArray(body) || body.length > 5000) throw new HttpError(400, '규칙 목록 형식이 올바르지 않습니다.')
  const ids = new Set<string>()
  return body.map((r) => {
    if (!r || !isStr(r.pattern, 100) || !r.pattern.trim()) throw new HttpError(400, '규칙 키워드가 비어 있습니다.')
    if (r.match !== 'contains' && r.match !== 'exact') throw new HttpError(400, '규칙 매칭 방식이 올바르지 않습니다.')
    if (!categoryIds.has(r.category_id)) throw new HttpError(400, `없는 업종: ${r.category_id}`)
    let id = isStr(r.id, 80) && r.id ? r.id : `u_${randomUUID()}`
    if (ids.has(id)) id = `u_${randomUUID()}`
    ids.add(id)
    return {
      id,
      pattern: r.pattern.trim(),
      match: r.match,
      category_id: r.category_id,
      priority: Number.isFinite(Number(r.priority)) ? Number(r.priority) : 0,
      source: r.source === 'default' ? 'default' : 'user',
    }
  })
}

/** 이번 요청에서 바뀐 거래만 골라냄 (변경 시 updated_at 을 now 로 찍음) */
const changedSince = (s: Store, now: string) => s.transactions.filter((t) => t.updated_at === now)

export function createHandler(deps: Deps) {
  const nowDate = () => deps.now?.() ?? new Date()
  const nowSec = () => Math.floor(nowDate().getTime() / 1000)

  function session(req: Request) {
    const c = parseCookies(req.headers.get('cookie'))
    const viewer = verifyToken(c[COOKIE.viewer], 'viewer', deps.sessionSecret, nowSec())
    const admin = viewer ? verifyToken(c[COOKIE.admin], 'admin', deps.sessionSecret, nowSec()) : null
    return { viewer: !!viewer, admin: !!admin, adminExp: admin?.exp ?? null }
  }

  function require(req: Request, role: Role) {
    const s = session(req)
    if (!s.viewer) throw new HttpError(401, '입장 번호를 입력해 주세요.')
    if (role === 'admin' && !s.admin) throw new HttpError(403, '관리 번호가 필요합니다.')
    return s
  }

  /** 다른 사이트에서 보낸 쓰기 요청 차단 (SameSite 쿠키와 이중 방어) */
  function checkOrigin(req: Request) {
    if (req.method === 'GET' || req.method === 'HEAD') return
    const origin = req.headers.get('origin')
    if (!origin) return
    const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? new URL(req.url).host
    if (new URL(origin).host !== host) throw new HttpError(403, '허용되지 않은 요청입니다.')
  }

  async function checkPass(repo: Repo, kind: AttemptKind, ip: string, given: unknown, expected: string) {
    await attempt(repo, kind, ip, () => isStr(given, 64) && expected.length > 0 && safeEqual(given, expected))
  }

  const secure = (req: Request) =>
    new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'

  const body = readBody

  /** 번호 입력 잠금 확인 → 확인 → 기록 (입장·관리·구성원 번호 공통) */
  async function attempt(repo: Repo, kind: AttemptKind, ip: string, ok: () => boolean) {
    const since = new Date(nowDate().getTime() - LOCK.windowMin * 60_000).toISOString()
    const f = await repo.failures(kind, ip, since)
    if (f.ip >= LOCK.perIp || f.total >= LOCK.global)
      throw new HttpError(429, `입력 실패가 많아 ${LOCK.windowMin}분간 잠겼습니다. 잠시 후 다시 시도하세요.`)
    const good = ok()
    await repo.recordAttempt(kind, ip, good)
    if (!good) throw new HttpError(401, '번호가 올바르지 않습니다.')
  }

  /** 화면 기본 조회 기간: 최근 1년 */
  const defaultFrom = () => addDays(nowDate().toISOString().slice(0, 10), -365)

  async function route(req: Request, repo: Repo): Promise<Response> {
    const url = new URL(req.url)
    const p = url.pathname.replace(/^\/\.netlify\/functions\/api/, '/api').replace(/\/+$/, '')
    const m = req.method
    checkOrigin(req)

    // ── 인증 ──
    if (m === 'GET' && p === '/api/session') return json(session(req))

    if (m === 'POST' && p === '/api/auth/login') {
      const b = await body(req)
      const ip = clientIp(req)
      if (!(await deps.verifyTurnstile(String(b.turnstileToken ?? ''), ip)))
        throw new HttpError(400, '봇 확인에 실패했습니다. 새로고침 후 다시 시도하세요.')
      await checkPass(repo, 'entry', ip, b.pass, deps.entraPass)
      return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(COOKIE.viewer, signToken('viewer', deps.sessionSecret, nowSec()), TTL_SEC.viewer, secure(req)) })
    }

    if (m === 'POST' && p === '/api/auth/admin') {
      require(req, 'viewer')
      const b = await body(req)
      await checkPass(repo, 'manage', clientIp(req), b.pass, deps.managePass)
      return json({ ok: true }, 200, { 'Set-Cookie': cookieHeader(COOKIE.admin, signToken('admin', deps.sessionSecret, nowSec()), TTL_SEC.admin, secure(req)) })
    }

    if (m === 'POST' && p === '/api/auth/logout') {
      const h = new Headers({ 'Content-Type': 'application/json' })
      const b = await body(req).catch(() => ({}) as Record<string, unknown>)
      h.append('Set-Cookie', cookieHeader(COOKIE.admin, '', 0, secure(req)))
      if (b.scope !== 'admin') h.append('Set-Cookie', cookieHeader(COOKIE.viewer, '', 0, secure(req)))
      return new Response(JSON.stringify({ ok: true }), { headers: h })
    }

    // ── 보기 (입장 번호) ──
    if (m === 'GET' && p === '/api/state') {
      require(req, 'viewer')
      // 기본은 최근 1년치만 (DB→서버 전송량 절약). 더 이전은 /api/transactions 로 기간 지정 조회
      const from = url.searchParams.get('from') ?? defaultFrom()
      if (!isYmd(from)) throw new HttpError(400, '기간 형식이 올바르지 않습니다.')
      return json({ ...(await repo.load({ from })), from })
    }

    if (m === 'GET' && p === '/api/transactions') {
      require(req, 'viewer')
      const from = url.searchParams.get('from')
      const to = url.searchParams.get('to')
      if (!isYmd(from) || (to !== null && !isYmd(to))) throw new HttpError(400, '조회 시작일(from)을 지정해 주세요.')
      return json(await repo.loadTransactions({ from, to: to ?? undefined }))
    }

    const txMatch = p.match(/^\/api\/transactions\/([^/]+)$/)
    if (m === 'PATCH' && txMatch) {
      const s = require(req, 'viewer')
      const id = decodeURIComponent(txMatch[1])
      const { category_id, memo, tags, apply_to_merchant, member_id } = await body(req)
      if (apply_to_merchant && !s.admin) throw new HttpError(403, '가맹점 전체 적용(분류 규칙 변경)은 관리 번호가 필요합니다.')
      // 필요한 데이터만 조회 (전체 거래를 읽지 않음)
      const [cur] = await repo.loadTransactions({ ids: [id] })
      if (!cur) throw new HttpError(404, '거래를 찾을 수 없습니다.')
      const store = category_id !== undefined ? { categories: await repo.loadCategories(), rules: apply_to_merchant ? await repo.loadRules() : [] } : null
      const now = nowDate().toISOString()
      let tx: Transaction = { ...cur, updated_at: now }
      if (memo !== undefined) {
        if (!isStr(memo, 500)) throw new HttpError(400, '메모는 500자 이하 문자열이어야 합니다.')
        tx.memo = memo
      }
      if (tags !== undefined) {
        if (!Array.isArray(tags) || tags.length > 20 || !tags.every((x) => isStr(x, 30))) throw new HttpError(400, '태그 형식이 올바르지 않습니다.')
        tx.tags = [...new Set((tags as string[]).map((x) => x.trim()).filter(Boolean))]
      }
      if (member_id !== undefined) {
        if (member_id === null || member_id === '') tx.member_id = null
        else {
          const members = await repo.loadMembers()
          if (!members.some((x) => x.id === member_id)) throw new HttpError(400, '없는 구성원입니다.')
          tx.member_id = String(member_id)
        }
      }
      const upserts: Transaction[] = []
      let rules: MerchantRule[] | undefined
      if (category_id !== undefined && store) {
        if (!store.categories.some((c) => c.id === category_id)) throw new HttpError(400, '없는 업종입니다.')
        tx = { ...tx, category_id: category_id as string, category_source: 'manual' }
        if (apply_to_merchant) {
          const pattern = normalizeMerchant(tx.merchant_raw)
          rules = [
            ...store.rules.filter((r) => !(r.source === 'user' && r.match === 'exact' && matchKey(r.pattern) === matchKey(pattern))),
            { id: `u_${randomUUID()}`, pattern, match: 'exact', category_id: category_id as string, priority: 0, source: 'user' },
          ]
          const sorted = sortRules(rules)
          for (const t of await repo.loadTransactions({ merchantNorm: tx.merchant_norm })) {
            if (t.id !== id && t.category_source === 'rule' && t.merchant_norm === tx.merchant_norm)
              upserts.push({ ...t, category_id: categorize(t.merchant_raw, sorted), updated_at: now })
          }
          tx = { ...tx, category_source: 'rule' }
        }
      }
      upserts.push(tx)
      await repo.commit({ upsertTransactions: upserts, rules })
      return json(tx)
    }

    // ── 관리 (관리 번호) ──
    if (m === 'PUT' && p === '/api/categories') {
      require(req, 'admin')
      const categories = validateCategories(await req.json().catch(() => null))
      const ids = new Set(categories.map((c) => c.id))
      if (!ids.has(UNCATEGORIZED)) throw new HttpError(400, '미분류(uncategorized) 업종은 삭제할 수 없습니다.')
      const used = (await repo.usedCategoryIds()).find((id) => !ids.has(id))
      if (used) throw new HttpError(400, `거래·규칙·가계부에 사용 중인 업종은 삭제할 수 없습니다: ${used}`)
      await repo.commit({ categories })
      return json(categories)
    }

    if (m === 'PUT' && p === '/api/rules') {
      require(req, 'admin')
      const payload = await req.json().catch(() => null)
      const store = await repo.load()
      const rules = validateRules(payload, new Set(store.categories.map((c) => c.id)))
      const now = nowDate().toISOString()
      const r = reapplyRules({ ...store, rules }, now)
      await repo.commit({ rules, upsertTransactions: changedSince(r.store, now) })
      return json({ rules, recategorized: r.changed })
    }

    if (m === 'POST' && p === '/api/rules/reapply') {
      require(req, 'admin')
      const now = nowDate().toISOString()
      const r = reapplyRules(await repo.load(), now)
      await repo.commit({ upsertTransactions: changedSince(r.store, now) })
      return json({ recategorized: r.changed })
    }

    if (m === 'POST' && p === '/api/import') {
      require(req, 'admin')
      const len = Number(req.headers.get('content-length') ?? 0)
      if (len > MAX_UPLOAD) throw new HttpError(413, '파일이 너무 큽니다 (최대 6MB).')
      let form: FormData
      try {
        form = await req.formData()
      } catch {
        throw new HttpError(400, '업로드 형식이 올바르지 않습니다.')
      }
      const files = form.getAll('files').filter((f): f is File => typeof f !== 'string')
      if (files.length === 0) throw new HttpError(400, '업로드된 파일이 없습니다.')
      if (files.length > 20) throw new HttpError(400, '한 번에 20개까지 올릴 수 있습니다.')
      const results = []
      for (const f of files) {
        if (!/\.xlsx?$/i.test(f.name)) {
          results.push({ file_name: f.name, error: '엑셀(.xlsx, .xls) 파일만 가져올 수 있습니다.' })
          continue
        }
        const buf = new Uint8Array(await f.arrayBuffer())
        const hash = createHash('sha256').update(buf).digest('hex')
        // 1) 엑셀 해석 (DB 사용 안 함)
        let prep: PreparedImport
        try {
          prep = prepareImport(readWorkbook(buf))
        } catch (e) {
          const msg = e instanceof NoTransactionSheetError ? e.message : '엑셀을 읽지 못했습니다. 삼성카드에서 받은 원본 파일인지 확인해 주세요.'
          if (!(e instanceof NoTransactionSheetError)) console.error(e)
          results.push({ file_name: f.name, error: msg })
          continue
        }
        // 2) 필요한 데이터만 조회(왕복 1회) → 병합 → 저장(왕복 1회)
        try {
          const now = nowDate().toISOString()
          const ctx = await repo.loadForImport(prep.parsed.map((t) => t.tx_key), hash)
          const r = applyImport(prep, ctx.store, {
            importId: `imp_${randomUUID()}`,
            fileName: f.name,
            fileHash: hash,
            now,
            newId: () => `tx_${randomUUID()}`,
            duplicateFile: ctx.duplicateFile,
          })
          await repo.commitImport({
            report: r.report,
            upserts: changedSince(r.store, now),
            raw: r.report.duplicate_file ? undefined : { hash, fileName: f.name, content: buf },
          })
          results.push(r.report)
        } catch (e) {
          console.error(e)
          results.push({
            file_name: f.name,
            error: isSlow(e) ? 'DB 응답이 늦어 저장하지 못했습니다. 잠시 후 이 파일만 다시 올려 주세요.' : '저장 중 오류가 발생했습니다.',
          })
        }
      }
      return json(results)
    }

    const exp = p.match(/^\/api\/export\/([^/]+)$/)
    if (m === 'GET' && exp) {
      require(req, 'admin')
      const name = decodeURIComponent(exp[1])
      if (name === 'schema.sql') return download(SCHEMA_SQL, name, 'text/plain; charset=utf-8')
      const [s, members, settlements] = await Promise.all([repo.load(), repo.loadMembers(), repo.listSettlements(1000)])
      const files: Record<string, () => string> = {
        'transactions.csv': () => transactionsToCsv(s.transactions),
        'transactions.json': () => JSON.stringify(s.transactions, null, 2),
        'categories.json': () => JSON.stringify(s.categories, null, 2),
        'merchant_rules.json': () => JSON.stringify(s.rules, null, 2),
        'imports.json': () => JSON.stringify(s.imports, null, 2),
        'members.json': () => JSON.stringify(members.map(publicMember), null, 2),
        'settlements.json': () => JSON.stringify(settlements, null, 2),
      }
      const make = files[name]
      if (!make) throw new HttpError(404, '알 수 없는 내보내기 파일입니다.')
      return download(make(), name, name.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8')
    }

    const fam = await familyRoutes({
      repo,
      req,
      path: p,
      method: m,
      entraPass: deps.entraPass,
      sessionSecret: deps.sessionSecret,
      now: nowDate,
      nowSec,
      secure: secure(req),
      ip: clientIp(req),
      session: session(req),
      attempt: (kind, ok) => attempt(repo, kind, clientIp(req), ok),
    })
    if (fam) return fam

    throw new HttpError(404, '없는 주소입니다.')
  }

  return async function handle(req: Request): Promise<Response> {
    try {
      return await route(req, deadlineRepo(deps.repo))
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message, ...(e.extra ?? {}) }, e.status)
      console.error(e)
      if (isSlow(e)) return json({ error: 'DB 응답이 늦습니다. 잠시 후 다시 시도해 주세요.' }, 503)
      if (isDbUnreachable(e)) return json({ error: 'DB에 연결하지 못했습니다. 서버 설정(DATABASE_URL)을 확인해 주세요.' }, 503)
      return json({ error: '서버 오류가 발생했습니다.' }, 500)
    }
  }
}
