// オフラインで使うための Service Worker。
// ビルド時に vite.config.ts の offline プラグインが __...__ を埋めて dist/sw.js に書き出す。
// デプロイのたびに VERSION が変わるので、ブラウザは新しい sw.js に入れ替える。
/* eslint-disable */
const VERSION = '__VERSION__'
/** 画面を動かすのに必要なファイル(HTML・JS・CSS・フォント・アイコン)。インストール時に保存する */
const SHELL = __SHELL__
const SHELL_CACHE = `shell-${VERSION}`
/** 音声。設定の「オフライン用にダウンロード」か、一度再生したときに保存する。音声が変わったときだけ作り直す */
const VOICE_CACHE = '__VOICE_CACHE__'

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== VOICE_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('fetch', (e) => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return

  // ページ: ネットにつながればいつも最新を出し、つながらなければ保存しておいたものを出す
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(SHELL_CACHE).then((c) => c.put('/', copy))
          }
          return res
        })
        .catch(() => caches.match('/', { cacheName: SHELL_CACHE }).then((r) => r || Response.error())),
    )
    return
  }

  // 保存する音声の一覧: 最新を取り、オフラインなら前に取ったものを使う(設定画面で「保存済み」を出すため)
  if (url.pathname === '/offline.json') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone()
            caches.open(SHELL_CACHE).then((c) => c.put('/offline.json', copy))
          }
          return res
        })
        .catch(() => caches.match('/offline.json', { cacheName: SHELL_CACHE }).then((r) => r || Response.error())),
    )
    return
  }

  // 音声: 保存してあればそれを使い、なければ取りに行って保存する
  if (url.pathname.startsWith('/voice/')) {
    e.respondWith(cacheFirst(req, VOICE_CACHE))
    return
  }

  // そのほか(ファイル名に内容のハッシュが入っているので、保存したものをそのまま使ってよい)
  e.respondWith(cacheFirst(req, SHELL_CACHE))
})

async function cacheFirst(req, name) {
  const hit = await caches.match(req, { ignoreSearch: true })
  if (hit) return hit
  const res = await fetch(req)
  if (res.ok && res.type === 'basic') {
    const copy = res.clone()
    caches.open(name).then((c) => c.put(req, copy))
  }
  return res
}
