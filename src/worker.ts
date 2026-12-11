// Cloudflare Workers のエントリー。静的ファイル(dist)は Workers Assets が配信し、
// /api/* だけがこの Hono アプリに届く(wrangler.jsonc の run_worker_first)。
import app from './server/app'

export default app
