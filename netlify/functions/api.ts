// Netlify Function: /api/* 요청을 처리 (비밀번호 확인·엑셀 적재·Supabase 읽기/쓰기는 모두 여기서만)
import { handlerFromEnv } from '../../server/src/config'

const handle = handlerFromEnv({ requireDb: true })

export default (req: Request) => handle(req)

export const config = { path: '/api/*' }
