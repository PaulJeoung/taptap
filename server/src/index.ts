/**
 * 로컬 개발 서버: Node http 요청 → Web Request 로 바꿔 Netlify 함수와 같은 핸들러 실행.
 * .env 를 읽고, DATABASE_URL 이 있으면 Supabase, 없으면 data/ 폴더에 저장.
 */
import { createServer } from 'node:http'
import { existsSync } from 'node:fs'
import { Readable } from 'node:stream'

if (existsSync('.env')) process.loadEnvFile('.env')

const { handlerFromEnv } = await import('./config')
const handle = handlerFromEnv({ requireDb: false })
const port = Number(process.env.API_PORT ?? 5174)

createServer(async (req, res) => {
  try {
    const url = `http://${req.headers.host ?? `127.0.0.1:${port}`}${req.url}`
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const request = new Request(url, {
      method: req.method,
      headers,
      body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
      // @ts-expect-error Node 전용 옵션 (스트림 본문)
      duplex: 'half',
    })
    const response = await handle(request)
    res.statusCode = response.status
    response.headers.forEach((v, k) => {
      if (k !== 'set-cookie') res.setHeader(k, v)
    })
    const cookies = response.headers.getSetCookie()
    if (cookies.length) res.setHeader('set-cookie', cookies)
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (e) {
    console.error(e)
    res.statusCode = 500
    res.end('{"error":"서버 오류"}')
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`[api] http://127.0.0.1:${port}  (${process.env.DATABASE_URL ? 'Supabase' : 'data/ 폴더'} 저장)`)
})
