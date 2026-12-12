import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_WINNER_CLIP, STOP_MS, letterOf, readoutClips, tickInterval } from './game'
import { CHANT_CLIP, sound } from './sound'
import { burst } from './fx'
import Board from './components/Board'

type Saved = { drawn: number[]; winners: number; se: boolean; bgm: boolean }
type Phase = 'idle' | 'spin' | 'tense' | 'reveal'

const KEY = 'bingo-caller-v1'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function load(): Saved {
  const base: Saved = { drawn: [], winners: 0, se: true, bgm: true }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '')
    if (s && Array.isArray(s.drawn)) return { ...base, ...s }
  } catch { /* 初回 */ }
  return base
}

export default function App() {
  const [g, setGs] = useState<Saved>(load)
  const gr = useRef(g)
  const setG = useCallback((up: (s: Saved) => Saved) => {
    const n = up(gr.current)
    gr.current = n
    setGs(n)
    try { localStorage.setItem(KEY, JSON.stringify(n)) } catch { /* 保存不可 */ }
  }, [])

  const last = g.drawn[g.drawn.length - 1]
  const [shown, setShown] = useState<number | undefined>(last)
  const [phase, setPhase] = useState<Phase>('idle')
  const [heat, setHeat] = useState(0)
  const [revealId, setRevealId] = useState(0)
  const busy = useRef(false)
  const [celebrate, setCelebrate] = useState<number | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)
  const [reading, setReading] = useState(false)

  useEffect(() => { sound.setSe(g.se) }, [g.se])
  // 掛け声と司会ボタンの声はすぐ鳴らせるよう先に取得しておく
  useEffect(() => { sound.preload([CHANT_CLIP, 'bingo', 'win-1', 'win-2', 'win-3']) }, [])

  /** STOP が押されたか / いま止められる(回り続けている)か */
  const stopReq = useRef(false)
  const freeSpin = useRef(false)
  const [stopping, setStopping] = useState(false)

  const spin = useCallback(async () => {
    if (busy.current || celebrate !== null) return
    const s = gr.current
    const seen = new Set(s.drawn)
    const rest: number[] = []
    for (let n = 1; n <= 75; n++) if (!seen.has(n)) rest.push(n)
    if (!rest.length) return
    busy.current = true
    sound.ensure()
    if (s.bgm) sound.startBgm()
    sound.stopVoice()

    const n = rest[(Math.random() * rest.length) | 0]
    const pick = (avoid: boolean) => {
      const x = rest[(Math.random() * rest.length) | 0]
      return avoid && rest.length > 1 && x === n ? rest.find((y) => y !== n)! : x
    }
    sound.preload([`num-${n}`]) // 回っているあいだに声を読み込んでおく

    // STOP が押されるまで回り続ける。そのあいだは音楽に合わせて「ビンゴ、ビンゴー」の掛け声
    stopReq.current = false
    freeSpin.current = true
    setStopping(false)
    setPhase('spin')
    void sound.startSpinMusic()
    const t0 = performance.now()
    while (!stopReq.current) {
      const h = Math.min(0.6, ((performance.now() - t0) / 3000) * 0.6)
      setHeat(h)
      sound.setHeat(h)
      setShown(pick(false))
      sound.tick()
      await sleep(55)
    }
    freeSpin.current = false

    // STOP: 掛け声をやめ、ドラムロールで盛り上げながら3秒かけて減速
    sound.stopChant()
    sound.buildUp(STOP_MS)
    const ts = performance.now()
    let tense = false
    for (;;) {
      const el = performance.now() - ts
      if (el >= STOP_MS - 60) break
      const h = 0.6 + 0.4 * (el / STOP_MS)
      setHeat(h)
      sound.setHeat(h)
      if (!tense && el > STOP_MS - 1000) {
        tense = true
        setPhase('tense')
      }
      setShown(pick(el > STOP_MS - 1500))
      sound.tick()
      await sleep(Math.min(tickInterval(el), STOP_MS - el))
    }
    await sleep(Math.max(0, ts + STOP_MS - performance.now()))

    // 決定!
    setShown(n)
    setPhase('reveal')
    setStopping(false)
    setRevealId((r) => r + 1)
    setHeat(0)
    sound.setHeat(0)
    sound.impact()
    sound.endSpinMusic()
    burst('confetti', 70)
    setG((p) => ({ ...p, drawn: [...p.drawn, n] }))
    setTimeout(() => void sound.voice([`num-${n}`]), 450)
    await sleep(900)
    setPhase('idle')
    busy.current = false
  }, [celebrate, setG])

  const stop = useCallback(() => {
    if (!freeSpin.current || stopReq.current) return
    stopReq.current = true
    setStopping(true)
  }, [])

  const callBingo = () => {
    const k = gr.current.winners + 1
    setG((p) => ({ ...p, winners: k }))
    setCelebrate(k)
    sound.fanfare()
    void sound.voice(k <= MAX_WINNER_CLIP ? ['bingo', `win-${k}`] : ['bingo'])
    burst('confetti')
    setTimeout(() => burst('confetti'), 900)
  }
  const undo = () => {
    setG((p) => ({ ...p, drawn: p.drawn.slice(0, -1) }))
    setShown(gr.current.drawn[gr.current.drawn.length - 1])
  }
  /** 出た数字をまとめて読み上げる。読み上げ中に押すと止める */
  const readAll = () => {
    if (reading) {
      sound.stopVoice()
      return
    }
    sound.ensure()
    setReading(true)
    void sound.voice(readoutClips(gr.current.drawn), () => setReading(false))
  }
  const reset = () => {
    setG((p) => ({ ...p, drawn: [], winners: 0 }))
    setShown(undefined)
    setConfirmReset(false)
  }

  // スペースキーでスタート、Escでお祝いを閉じる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCelebrate(null)
      if (e.code !== 'Space') return
      if ((e.target as HTMLElement).closest('button,input,select,textarea')) return
      e.preventDefault()
      if (freeSpin.current) stop()
      else void spin()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [spin, stop])

  const spinning = phase === 'spin' || phase === 'tense'
  const done = g.drawn.length >= 75
  const L = shown ? letterOf(shown) : null
  const recent = g.drawn.slice(-8).reverse()

  return (
    <div className={`app ph-${phase}${stopping ? ' stopping' : ''}`} style={{ '--heat': heat } as React.CSSProperties}>
      {/* 回っている間、会場を照らすステージライトと、決まる直前に周りを暗くする影 */}
      <div className="stage" aria-hidden><i /><i /></div>
      <div className="vignette" aria-hidden />
      <header className="top">
        <h1 className="logo">BINGO</h1>
        <div className="stats">
          <div className="stat"><span className="k">出た数</span><b>{g.drawn.length}<small> / 75</small></b></div>
          <div className="stat"><span className="k">ビンゴ</span><b>{g.winners}<small> 人</small></b></div>
        </div>
      </header>

      <main className="layout">
        <section className="machine" aria-label="抽選機">
          <div className="bulbs" aria-hidden>{[...Array(18)].map((_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>
          <div className="window" style={{ '--c': L ? `var(--${L})` : 'var(--gold)' } as React.CSSProperties}>
            <div className="rays" key={phase === 'reveal' ? `rays${revealId}` : 'rays'} aria-hidden />
            <div className={`ball${L ? ` L-${L}` : ''}${phase === 'reveal' ? ' hit' : ''}`} key={phase === 'reveal' ? `r${revealId}` : 'b'} aria-live="polite" aria-label={!spinning && shown ? `${L}の${shown}` : undefined}>
              {shown ? (
                <>
                  <span className="bl">{L}</span>
                  {/* 回っている間は数字が切り替わるたびに上から流れてくる(スロットのリール) */}
                  <span className="bn" key={spinning ? shown : 'n'}>{shown}</span>
                </>
              ) : (
                <span className="bn q">?</span>
              )}
            </div>
            {phase === 'reveal' && <div className="ring" key={`ring${revealId}`} aria-hidden />}
            <div className="flash" key={`f${revealId}`} aria-hidden />
          </div>
          <div className="meter" aria-hidden><i style={{ width: `${heat * 100}%` }} /></div>
          <button
            className={`start${spinning ? ' stop' : ''}`}
            onClick={() => (spinning ? stop() : void spin())}
            disabled={stopping || phase === 'reveal' || (done && !spinning)}
          >
            {done && !spinning ? '全部出ました' : stopping ? 'とまるよ…' : spinning ? 'STOP' : 'START'}
          </button>
          <div className="ctrl">
            <button className="call bingo" onClick={callBingo}>ビンゴ!</button>
          </div>
          <div className="ctrl small">
            <button onClick={undo} disabled={spinning || !g.drawn.length}>1つ戻す</button>
            <button className={g.se ? 'on' : ''} aria-pressed={g.se} onClick={() => setG((p) => ({ ...p, se: !p.se }))}>効果音</button>
            <button className={g.bgm ? 'on' : ''} aria-pressed={g.bgm} onClick={() => { const on = !g.bgm; setG((p) => ({ ...p, bgm: on })); sound.setBgm(on) }}>BGM</button>
            {confirmReset
              ? <button className="danger" onClick={reset}>本当にリセット</button>
              : <button onClick={() => (g.drawn.length ? setConfirmReset(true) : reset())} disabled={spinning}>最初から</button>}
          </div>
        </section>

        <section className="side">
          <h2>最近の数字</h2>
          <div className="recent">
            {recent.length
              ? recent.map((n, i) => <span key={n} className={`chip L-${letterOf(n)}${i === 0 ? ' latest' : ''}`}>{letterOf(n)}<b>{n}</b></span>)
              : <span className="muted">STARTを押すと、ここに出た数字が並びます</span>}
          </div>
          <div className="board-head">
            <h2>出た数字</h2>
            <button className={reading ? 'on' : ''} aria-pressed={reading} onClick={readAll} disabled={!g.drawn.length || !g.se}>
              {reading ? '読み上げを止める' : '出た数字を読み上げ'}
            </button>
          </div>
          <Board drawn={g.drawn} />
        </section>
      </main>

      <footer className="credit">音声: VOICEVOX:ずんだもん、VOICEVOX:四国めたん、VOICEVOX:玄野武宏、VOICEVOX:剣崎雌雄</footer>

      {celebrate !== null && (
        <div className="overlay" role="dialog" aria-modal="true" onClick={() => setCelebrate(null)}>
          <div className="ov-rays" aria-hidden />
          <div className="ov-stars" aria-hidden>{[...Array(10)].map((_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties}>✦</i>)}</div>
          <div className="ov-box" onClick={(e) => e.stopPropagation()}>
            <div className="ov-title">BINGO!!</div>
            <p className="ov-sub">{celebrate}人目のビンゴ！</p>
            <p>{g.drawn.length}個目の数字で達成</p>
            <button className="start small" autoFocus onClick={() => setCelebrate(null)}>続ける</button>
          </div>
        </div>
      )}
    </div>
  )
}
