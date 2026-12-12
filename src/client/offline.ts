// オフラインで使うための仕組み: Service Worker の登録、音声のダウンロード、アプリのインストール
import { useCallback, useEffect, useRef, useState } from 'react'

type Info = { voiceCache: string; groups: Record<string, { files: string[]; bytes: number }> }

/** 本番だけ Service Worker を登録する(開発中はファイルが毎回変わるので使わない) */
export function registerSW() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

/** ずんだもん+共通の音声は必ず。声をランダムにしているときは他の3人ぶんも */
const groupsFor = (info: Info, randomVoice: boolean) => Object.keys(info.groups).filter((k) => k === '' || randomVoice)

export const formatMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)}MB`

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
let deferred: BIP | null = null
const listeners = new Set<() => void>()
if (typeof window !== 'undefined') {
  // Chrome が「インストールできます」と知らせてきたら、ボタンから出せるように取っておく
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as BIP
    listeners.forEach((f) => f())
  })
  addEventListener('appinstalled', () => {
    deferred = null
    listeners.forEach((f) => f())
  })
}

export type OfflineState =
  | { kind: 'unsupported' }
  | { kind: 'checking' }
  | { kind: 'ready'; saved: number; total: number; bytes: number }
  | { kind: 'downloading'; done: number; total: number; bytes: number }
  | { kind: 'error'; saved: number; total: number; bytes: number }

export function useOffline(randomVoice: boolean) {
  const [state, setState] = useState<OfflineState>({ kind: 'checking' })
  const [installable, setInstallable] = useState(!!deferred)
  const standalone = typeof matchMedia !== 'undefined' && matchMedia('(display-mode: standalone)').matches
  const info = useRef<Info | null>(null)
  const busy = useRef(false)

  useEffect(() => {
    const f = () => setInstallable(!!deferred)
    listeners.add(f)
    return () => void listeners.delete(f)
  }, [])

  const files = useCallback(() => {
    const i = info.current!
    const keys = groupsFor(i, randomVoice)
    return { list: keys.flatMap((k) => i.groups[k].files), bytes: keys.reduce((a, k) => a + i.groups[k].bytes, 0) }
  }, [randomVoice])

  /** いくつ保存済みかを数える */
  const check = useCallback(async () => {
    if (!('caches' in window)) return setState({ kind: 'unsupported' })
    try {
      if (!info.current) {
        const r = await fetch('/offline.json', { cache: 'no-store' })
        if (!r.ok) return setState({ kind: 'unsupported' }) // 開発中など
        info.current = (await r.json()) as Info
      }
      if (busy.current) return
      const { list, bytes } = files()
      const cache = await caches.open(info.current.voiceCache)
      const keys = new Set((await cache.keys()).map((q) => new URL(q.url).pathname))
      setState({ kind: 'ready', saved: list.filter((f) => keys.has(f)).length, total: list.length, bytes })
    } catch {
      // オフラインで offline.json が取れないときなど: 状態はわからないが、使える範囲で動く
      setState({ kind: 'unsupported' })
    }
  }, [files])

  useEffect(() => {
    void check()
  }, [check])

  /** まだ保存していない音声をダウンロードして保存する */
  const download = useCallback(async () => {
    if (!info.current || busy.current) return
    busy.current = true
    const { list, bytes } = files()
    const cache = await caches.open(info.current.voiceCache)
    // 端末の容量が少ないときに、ブラウザが勝手に消さないよう頼んでおく
    void navigator.storage?.persist?.().catch(() => false)
    const have = new Set((await cache.keys()).map((q) => new URL(q.url).pathname))
    const todo = list.filter((f) => !have.has(f))
    let done = list.length - todo.length
    let failed = 0
    setState({ kind: 'downloading', done, total: list.length, bytes })
    const worker = async () => {
      for (let f = todo.shift(); f; f = todo.shift()) {
        try {
          const res = await fetch(f)
          if (!res.ok) throw new Error(String(res.status))
          await cache.put(f, res)
        } catch {
          failed++
        }
        done++
        setState({ kind: 'downloading', done, total: list.length, bytes })
      }
    }
    await Promise.all([...Array(6)].map(worker)) // 6本ずつ並べて取る
    busy.current = false
    const saved = list.length - failed
    setState(failed ? { kind: 'error', saved, total: list.length, bytes } : { kind: 'ready', saved, total: list.length, bytes })
  }, [files])

  const install = useCallback(async () => {
    if (!deferred) return
    await deferred.prompt()
    await deferred.userChoice.catch(() => null)
    deferred = null
    setInstallable(false)
  }, [])

  return { state, download, installable, install, standalone }
}
