// db/supabase.sql → server/src/schemaSql.ts (서버 함수 번들에 SQL 포함용). SQL 수정 후 `npm run gen:schema`
import { readFileSync, writeFileSync } from 'node:fs'
const sql = readFileSync('db/supabase.sql', 'utf8')
writeFileSync('server/src/schemaSql.ts', `// 자동 생성 파일 — 직접 수정하지 말고 db/supabase.sql 수정 후 npm run gen:schema\nexport const SCHEMA_SQL = ${JSON.stringify(sql)}\n`)
