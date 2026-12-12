import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import devServer from '@hono/vite-dev-server'

/** dist の中のファイルを、配信される URL(/assets/... など)で列挙する */
function walk(dir: string, root = dir): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return walk(p, root)
    if (name.startsWith('.')) return []
    return ['/' + relative(root, p).split(sep).join('/')]
  })
}

/**
 * オフラインで使うための準備(本番ビルドのときだけ):
 * - dist/sw.js: Service Worker。画面のファイル一覧と、内容から作ったバージョンを埋め込む
 * - dist/offline.json: 「オフライン用にダウンロード」で保存する音声の一覧(声ごと)とサイズ
 */
function offline(): Plugin {
  let outDir = 'dist'
  return {
    name: 'bingo-offline',
    apply: 'build',
    configResolved(c) {
      outDir = c.build.outDir
    },
    closeBundle() {
      const files = walk(outDir).filter((f) => f !== '/sw.js' && f !== '/offline.json')
      const hash = (list: string[], extra = '') => {
        const h = createHash('sha256').update(extra)
        for (const f of [...list].sort()) h.update(f).update(readFileSync(join(outDir, f)))
        return h.digest('hex').slice(0, 12)
      }
      const voice = files.filter((f) => f.startsWith('/voice/'))
      // index.html は「/」として保存する(/index.html は / へ転送されるため)
      const shell = ['/', ...files.filter((f) => !f.startsWith('/voice/') && f !== '/index.html')]
      const template = readFileSync('src/sw/sw.template.js', 'utf8')
      const voiceCache = `voice-${hash(voice)}`
      const sw = template
        .replace('__VERSION__', hash(shell.filter((f) => f !== '/').concat('/index.html'), template))
        .replace('__SHELL__', JSON.stringify(shell))
        .replace('__VOICE_CACHE__', voiceCache)
      writeFileSync(join(outDir, 'sw.js'), sw)

      // 声ごとの音声。'' は共通の音声(掛け声・ビンゴ・決まったときの数字)とずんだもんのまとめ読み
      const groups: Record<string, { files: string[]; bytes: number }> = {}
      for (const f of voice) {
        const m = f.match(/^\/voice\/([^/]+)\//)
        const key = m ? m[1] : ''
        groups[key] ??= { files: [], bytes: 0 }
        groups[key].files.push(f)
        groups[key].bytes += statSync(join(outDir, f)).size
      }
      writeFileSync(join(outDir, 'offline.json'), JSON.stringify({ voiceCache, groups }))
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    // 開発中は /api/* だけを Hono が処理し、それ以外は Vite (React) に渡す
    devServer({
      entry: 'src/server/app.ts',
      exclude: [/^(?!\/api(\/|$)).*/],
      injectClientScript: false,
    }),
    offline(),
  ],
  build: { outDir: 'dist' },
})
