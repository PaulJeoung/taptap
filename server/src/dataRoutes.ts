/**
 * 가져오기(여러 카드사·은행·양식) · 결제수단 · 직접 추가 거래 API
 *  - 업로드: 한 번에 최대 5개, 합계 5MB (화면에서 파일마다 따로 보내 대기·부하 없음)
 *  - 미리보기(저장 안 함) → 저장 2단계
 */
import { createHash, randomUUID } from 'node:crypto'
import type { ImportReport, PaymentSource, PayMethod, SourceKind, Transaction } from '../../core/src/types'
import { readAnyFile, MAX_FILES, MAX_TOTAL_BYTES } from '../../core/src/fileReader'
import {
  BUILTIN_PROFILES, detectProfiles, makeDecorator, prepareWithProfile, profileFromMapping, templateCsv, type ImportProfile, type MappingInput,
} from '../../core/src/profiles'
import { applyImport, NoTransactionSheetError } from '../../core/src/importer'
import { institutionName, isValidInstitutionCode } from '../../core/src/institutions'
import { REQUIRED, type Field } from '../../core/src/sheetDetect'
import { HttpError, isStr, isYmd, json, readBody } from './http'
import type { Repo } from './repo'
import { isSlow } from './slow'

export interface DataCtx {
  repo: Repo
  req: Request
  path: string
  method: string
  session: { viewer: boolean; admin: boolean }
  now: () => Date
}

const PROFILES_KEY = 'import_profiles'
const KINDS: SourceKind[] = ['card', 'bank', 'cash', 'other']
const METHODS: PayMethod[] = ['card', 'cash', 'transfer']

function needViewer(c: DataCtx) {
  if (!c.session.viewer) throw new HttpError(401, '입장 번호를 입력해 주세요.')
}
function needAdmin(c: DataCtx) {
  needViewer(c)
  if (!c.session.admin) throw new HttpError(403, '관리 번호가 필요합니다.')
}

async function allProfiles(repo: Repo): Promise<ImportProfile[]> {
  return [...((await repo.getSetting<ImportProfile[]>(PROFILES_KEY)) ?? []), ...BUILTIN_PROFILES]
}

/** 업로드 파일 꺼내기 + 개수·용량 한도 검사 */
async function readFiles(req: Request): Promise<{ files: File[]; form: FormData }> {
  const len = Number(req.headers.get('content-length') ?? 0)
  if (len > MAX_TOTAL_BYTES + 64 * 1024) throw new HttpError(413, '파일 합계가 5MB를 넘습니다.')
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    throw new HttpError(400, '업로드 형식이 올바르지 않습니다.')
  }
  const files = form.getAll('files').filter((f): f is File => typeof f !== 'string')
  if (files.length === 0) throw new HttpError(400, '업로드된 파일이 없습니다.')
  if (files.length > MAX_FILES) throw new HttpError(400, `한 번에 ${MAX_FILES}개까지 올릴 수 있습니다.`)
  const total = files.reduce((s, f) => s + f.size, 0)
  if (total > MAX_TOTAL_BYTES) throw new HttpError(413, '파일 합계가 5MB를 넘습니다.')
  return { files, form }
}

const OK_EXT = /\.(xlsx|xls|csv|txt|tsv|htm|html)$/i

type FileResult = ImportReport | { file_name: string; error: string; unknown?: boolean; needSource?: boolean }

/** 파일 1개 처리. dryRun 이면 저장하지 않고 미리보기 정보 반환 */
async function processFile(c: DataCtx, f: File, profileId: string | null, sourceId: string | null, dryRun: boolean) {
  const { repo } = c
  if (!OK_EXT.test(f.name)) return { file_name: f.name, error: '엑셀(xlsx·xls)이나 CSV 파일만 가져올 수 있습니다.' }
  const buf = new Uint8Array(await f.arrayBuffer())
  const hash = createHash('sha256').update(buf).digest('hex')
  let read
  try {
    read = readAnyFile(buf, f.name)
  } catch (e) {
    console.error(e)
    return { file_name: f.name, error: '파일을 읽지 못했습니다. 카드사·은행에서 받은 원본 파일인지 확인해 주세요.' }
  }
  const { sheets, format } = read
  const profiles = await allProfiles(repo)
  const candidates = detectProfiles(sheets, profiles)
  const profile = profileId ? profiles.find((p) => p.id === profileId) : candidates[0]?.profile
  const sheetsPreview = () =>
    sheets.slice(0, 3).map((s) => ({ name: s.name, rows: s.rows.slice(0, 20).map((r) => r.slice(0, 30).map((v) => (v === null || v === undefined ? '' : String(v).slice(0, 40)))) }))
  const base = {
    file_name: f.name,
    format,
    candidates: candidates.map((x) => ({ id: x.profile.id, name: x.profile.name, score: x.score })),
    profile_id: profile?.id ?? null,
  }
  if (!profile) {
    if (dryRun) return { ...base, unknown: true, sheets: sheetsPreview() }
    return { file_name: f.name, error: '형식을 알 수 없는 파일입니다. 가져오기 화면에서 칸 짝짓기로 등록해 주세요.', unknown: true }
  }
  const sources = await repo.loadSources()
  if (sourceId && !sources.some((s) => s.id === sourceId)) throw new HttpError(400, '없는 결제수단입니다.')
  let prep
  try {
    prep = prepareWithProfile(sheets, profile, sourceId)
  } catch (e) {
    if (e instanceof NoTransactionSheetError) return dryRun ? { ...base, unknown: true, sheets: sheetsPreview(), error: e.message } : { file_name: f.name, error: e.message }
    throw e
  }
  if (prep.needSource && !dryRun) return { file_name: f.name, error: '이 파일의 결제수단을 골라 주세요.', needSource: true }

  const known = new Set(sources.map((s) => s.id))
  const newSources: PaymentSource[] = prep.newCardSources
    .filter((x) => !known.has(x.id))
    .map((x) => ({ id: x.id, kind: 'card', institution: profile.institution, name: `${institutionName(profile.institution)} ${x.last4}`, last4: x.last4, member_id: null, active: true, sort: 20 }))

  const now = c.now().toISOString()
  const [ctx, members] = await Promise.all([repo.loadForImport(prep.parsed.map((t) => t.tx_key), hash), repo.loadMembers()])
  const r = applyImport(prep, ctx.store, {
    importId: `imp_${randomUUID()}`,
    fileName: f.name,
    fileHash: hash,
    now,
    newId: () => `tx_${randomUUID()}`,
    duplicateFile: ctx.duplicateFile,
    decorate: makeDecorator(prep, { categories: ctx.store.categories, members }),
  })
  const report: ImportReport & { profile_id: string; profile_name: string; format: string; source_ids: string[] } = {
    ...r.report,
    profile_id: profile.id,
    profile_name: profile.name,
    format,
    source_ids: prep.sourceIds,
  }
  if (dryRun) {
    const approved = prep.parsed.filter((t) => t.status === 'approved')
    const dates = prep.parsed.map((t) => t.approved_date).sort()
    return {
      ...base,
      profile_name: profile.name,
      doc_type: profile.docType,
      need_source: prep.needSource,
      new_sources: newSources.map((x) => x.name),
      source_ids: prep.sourceIds,
      count: prep.parsed.length,
      total: approved.reduce((s, t) => s + t.amount, 0),
      period: dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null,
      sample: prep.parsed.slice(0, 8).map((t) => ({ date: t.approved_date, time: t.approved_time, merchant: t.merchant_raw, amount: t.amount, status: t.status })),
      errors: prep.errors.slice(0, 10),
      error_count: prep.errors.length,
      validation: r.report.validation,
      would: { added: r.report.added, updated: r.report.updated, unchanged: r.report.unchanged },
      duplicate_file: ctx.duplicateFile,
    }
  }
  await repo.commitImport({
    report,
    sources: newSources,
    upserts: r.store.transactions.filter((t) => t.updated_at === now),
    raw: r.report.duplicate_file ? undefined : { hash, fileName: f.name, content: buf },
  })
  return report
}

function validateSources(raw: unknown, memberIds: Set<string>): PaymentSource[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) throw new HttpError(400, '결제수단 목록 형식이 올바르지 않습니다.')
  const ids = new Set<string>()
  return raw.map((x: Record<string, unknown>, i) => {
    if (!isStr(x.name, 40) || !x.name.trim()) throw new HttpError(400, '결제수단 이름을 입력해 주세요.')
    if (!KINDS.includes(x.kind as SourceKind)) throw new HttpError(400, '결제수단 종류가 올바르지 않습니다.')
    if (!isValidInstitutionCode(x.institution)) throw new HttpError(400, '기관 코드가 올바르지 않습니다.')
    const last4 = x.last4 === undefined || x.last4 === null || x.last4 === '' ? null : String(x.last4)
    if (last4 !== null && !/^\d{4}$/.test(last4)) throw new HttpError(400, '끝 4자리는 숫자 4개로 입력해 주세요.')
    const member = x.member_id ? String(x.member_id) : null
    if (member && !memberIds.has(member)) throw new HttpError(400, '없는 구성원입니다.')
    let id = isStr(x.id, 60) && /^[a-z0-9_]+$/.test(x.id) ? x.id : `src_${randomUUID().slice(0, 8)}`
    if (ids.has(id)) id = `src_${randomUUID().slice(0, 8)}`
    ids.add(id)
    return { id, kind: x.kind as SourceKind, institution: x.institution, name: x.name.trim(), last4, member_id: member, active: x.active !== false, sort: i + 1 }
  })
}

function validateMapping(b: Record<string, unknown>): MappingInput {
  if (!isStr(b.name, 40) || !b.name.trim()) throw new HttpError(400, '형식 이름을 입력해 주세요.')
  if (!isValidInstitutionCode(b.institution)) throw new HttpError(400, '기관을 골라 주세요.')
  if (!KINDS.includes(b.kind as SourceKind)) throw new HttpError(400, '종류가 올바르지 않습니다.')
  if (!isStr(b.sheetName, 100)) throw new HttpError(400, '시트를 골라 주세요.')
  const headerRow = Number(b.headerRow)
  if (!Number.isInteger(headerRow) || headerRow < 0 || headerRow > 50) throw new HttpError(400, '머리줄 위치가 올바르지 않습니다.')
  if (!Array.isArray(b.header) || b.header.length === 0 || b.header.length > 60) throw new HttpError(400, '머리줄을 골라 주세요.')
  const cols = (b.columns ?? {}) as Record<string, unknown>
  const columns: Partial<Record<Field, number>> = {}
  for (const [k, v] of Object.entries(cols)) {
    if (v === null || v === undefined || v === '') continue
    const n = Number(v)
    if (!Number.isInteger(n) || n < 0 || n >= (b.header as unknown[]).length) throw new HttpError(400, `'${k}' 칸이 올바르지 않습니다.`)
    columns[k as Field] = n
  }
  for (const f of REQUIRED) if (columns[f] === undefined) throw new HttpError(400, '날짜·내용(가맹점)·금액 칸은 꼭 골라 주세요.')
  const cancel = b.cancel === 'negative' || b.cancel === 'none' ? b.cancel : 'column'
  const dateOrder = b.dateOrder === 'mdy' || b.dateOrder === 'dmy' ? b.dateOrder : 'ymd'
  return { name: b.name.trim(), institution: b.institution, kind: b.kind as SourceKind, sheetName: b.sheetName, headerRow, header: b.header as unknown[], columns, cancel, dateOrder }
}

/** 처리한 경우 Response, 아니면 null */
export async function dataRoutes(c: DataCtx): Promise<Response | null> {
  const { path: p, method: m, repo } = c

  // ── 가져오기 ──
  if (m === 'GET' && p === '/api/import/template.csv') {
    needViewer(c)
    return new Response(templateCsv(), { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="cash_template.csv"' } })
  }

  if (m === 'POST' && (p === '/api/import/preview' || p === '/api/import')) {
    needAdmin(c)
    const dryRun = p === '/api/import/preview'
    const { files, form } = await readFiles(c.req)
    const profileId = (form.get('profileId') as string | null) || null
    const sourceId = (form.get('sourceId') as string | null) || null
    const results: FileResult[] | unknown[] = []
    for (const f of files) {
      try {
        ;(results as unknown[]).push(await processFile(c, f, profileId, sourceId, dryRun))
      } catch (e) {
        if (e instanceof HttpError) throw e
        console.error(e)
        ;(results as unknown[]).push({ file_name: f.name, error: isSlow(e) ? 'DB 응답이 늦어 저장하지 못했습니다. 잠시 후 이 파일만 다시 올려 주세요.' : '저장 중 오류가 발생했습니다.' })
      }
    }
    return json(results)
  }

  if (p === '/api/import/profiles') {
    needAdmin(c)
    if (m === 'GET') return json(await allProfiles(repo))
    if (m === 'POST') {
      const input = validateMapping(await readBody(c.req))
      const saved = (await repo.getSetting<ImportProfile[]>(PROFILES_KEY)) ?? []
      if (saved.length >= 50) throw new HttpError(400, '등록한 형식이 너무 많습니다 (최대 50개).')
      const profile = profileFromMapping(input, `user_${randomUUID().slice(0, 8)}`)
      await repo.setSetting(PROFILES_KEY, [profile, ...saved.filter((x) => x.detect.signature !== profile.detect.signature)])
      return json(profile, 201)
    }
  }
  const pm = p.match(/^\/api\/import\/profiles\/([a-z0-9_]+)$/)
  if (pm && m === 'DELETE') {
    needAdmin(c)
    const saved = (await repo.getSetting<ImportProfile[]>(PROFILES_KEY)) ?? []
    await repo.setSetting(PROFILES_KEY, saved.filter((x) => x.id !== pm[1]))
    return json({ ok: true })
  }

  // ── 결제수단 ──
  if (p === '/api/sources') {
    if (m === 'GET') {
      needViewer(c)
      return json(await repo.loadSources())
    }
    if (m === 'PUT') {
      needAdmin(c)
      const rows = validateSources(await c.req.json().catch(() => null), new Set((await repo.loadMembers()).map((x) => x.id)))
      if (!rows.some((r) => r.id === 'src_cash')) throw new HttpError(400, '기본 "현금" 결제수단은 지울 수 없습니다.')
      await repo.saveSources(rows)
      return json(await repo.loadSources())
    }
  }

  // ── 직접 추가 거래 (현금·계좌이체 등) ──
  if (m === 'POST' && p === '/api/transactions') {
    needViewer(c)
    const b = await readBody(c.req)
    const [categories, sources, members] = await Promise.all([repo.loadCategories(), repo.loadSources(), repo.loadMembers()])
    const v = validateManual(b, categories.map((x) => x.id), sources, members.map((x) => x.id))
    const now = c.now().toISOString()
    const id = `tx_m_${randomUUID()}`
    const tx: Transaction = {
      id,
      tx_key: `manual|${id}`,
      card_last4: sources.find((s) => s.id === v.source_id)?.last4 ?? '',
      member_type: '',
      approved_date: v.date,
      approved_time: '00:00:00',
      approved_at: `${v.date}T00:00:00+09:00`,
      merchant_raw: v.merchant,
      merchant_norm: v.merchant,
      amount: v.amount,
      installment_type: v.method === 'cash' ? '현금' : v.method === 'transfer' ? '계좌이체' : '일시불',
      installment_months: 0,
      approval_no: '',
      status: 'approved',
      cancel_raw: '',
      points_used: 0,
      settle_date: null,
      region: '국내',
      category_id: v.category_id,
      category_source: 'manual',
      memo: v.memo,
      tags: [],
      source_import_id: '',
      created_at: now,
      updated_at: now,
      member_id: v.member_id,
      source_id: v.source_id,
      method: v.method,
      origin: 'manual',
      ledger_entry_id: null,
    }
    await repo.commit({ upsertTransactions: [tx] })
    return json(tx, 201)
  }

  const dm = p.match(/^\/api\/transactions\/([^/]+)$/)
  if (dm && m === 'DELETE') {
    needViewer(c)
    const [cur] = await repo.loadTransactions({ ids: [decodeURIComponent(dm[1])] })
    if (!cur) throw new HttpError(404, '거래를 찾을 수 없습니다.')
    if (cur.origin === 'ledger') throw new HttpError(409, '개인 가계부에서 올라온 거래예요. 개인 가계부에서 지우거나 "가족 거래내역에 포함"을 꺼 주세요.')
    if (cur.origin === 'import') throw new HttpError(409, '카드사·은행 파일에서 가져온 거래는 지울 수 없어요.')
    await repo.deleteTransactions([cur.id])
    return json({ ok: true })
  }

  return null
}

export function validateManual(b: Record<string, unknown>, categoryIds: string[], sources: PaymentSource[], memberIds: string[]) {
  if (!isYmd(b.date)) throw new HttpError(400, '날짜가 올바르지 않습니다.')
  const amount = Number(b.amount)
  if (!Number.isInteger(amount) || amount <= 0 || amount > 1_000_000_000) throw new HttpError(400, '금액은 1원 이상 정수로 입력해 주세요.')
  if (!isStr(b.merchant, 100) || !b.merchant.trim()) throw new HttpError(400, '내용을 입력해 주세요.')
  if (!isStr(b.category_id, 40) || !categoryIds.includes(b.category_id)) throw new HttpError(400, '분류를 선택해 주세요.')
  const src = sources.find((s) => s.id === b.source_id)
  if (!src) throw new HttpError(400, '결제수단을 선택해 주세요.')
  const method: PayMethod = METHODS.includes(b.method as PayMethod)
    ? (b.method as PayMethod)
    : src.kind === 'cash' ? 'cash' : src.kind === 'bank' ? 'transfer' : 'card'
  const member = b.member_id ? String(b.member_id) : null
  if (member && !memberIds.includes(member)) throw new HttpError(400, '없는 구성원입니다.')
  const memo = b.memo ?? ''
  if (!isStr(memo, 500)) throw new HttpError(400, '메모가 너무 깁니다.')
  return { date: b.date, amount, merchant: b.merchant.trim(), category_id: b.category_id, source_id: src.id, method, member_id: member, memo: memo.trim() }
}
