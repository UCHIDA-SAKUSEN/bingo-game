import { useCallback, useEffect, useRef, useState } from 'react'
import { SPIN_MS, letterOf, readoutParts, tickInterval } from './game'
import { sound } from './sound'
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
  const [alarm, setAlarm] = useState(0)
  const [confirmReset, setConfirmReset] = useState(false)
  const [reading, setReading] = useState(false)

  useEffect(() => { sound.setSe(g.se) }, [g.se])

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
    sound.stopSpeech()

    const n = rest[(Math.random() * rest.length) | 0]
    const t0 = performance.now()
    setPhase('spin')
    sound.buildUp(SPIN_MS)

    // 数字をシャッフル表示しながら、7秒かけて減速していく
    let tense = false
    for (;;) {
      const el = performance.now() - t0
      if (el >= SPIN_MS - 60) break
      const h = Math.min(1, el / SPIN_MS)
      setHeat(h)
      sound.setHeat(h)
      if (!tense && el > SPIN_MS - 1000) {
        tense = true
        setPhase('tense')
      }
      let pickN = rest[(Math.random() * rest.length) | 0]
      if (rest.length > 1 && pickN === n && el > SPIN_MS - 1500) pickN = rest.find((x) => x !== n)!
      setShown(pickN)
      sound.tick()
      await sleep(Math.min(tickInterval(el), SPIN_MS - el))
    }
    await sleep(Math.max(0, t0 + SPIN_MS - performance.now()))

    // 決定!
    setShown(n)
    setPhase('reveal')
    setRevealId((r) => r + 1)
    setHeat(0)
    sound.setHeat(0)
    sound.impact()
    burst('confetti', 70)
    setG((p) => ({ ...p, drawn: [...p.drawn, n] }))
    setTimeout(() => sound.say(`${letterOf(n)}の${n}`), 450)
    await sleep(900)
    setPhase('idle')
    busy.current = false
  }, [celebrate, setG])

  const callReach = () => {
    sound.reach()
    sound.say('リーチーーーー！', { pitch: 2, rate: 0.9 })
    setAlarm((a) => a + 1)
  }
  const callBingo = () => {
    const k = gr.current.winners + 1
    setG((p) => ({ ...p, winners: k }))
    setCelebrate(k)
    sound.fanfare()
    sound.say(`ビンゴーーーー！ ${k}人目ーー！`, { pitch: 2, rate: 0.9 })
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
      sound.stopSpeech()
      return
    }
    sound.ensure()
    setReading(true)
    sound.sayAll(readoutParts(gr.current.drawn), { rate: 1 }, () => setReading(false))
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
      void spin()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [spin])

  const spinning = phase === 'spin' || phase === 'tense'
  const done = g.drawn.length >= 75
  const L = shown ? letterOf(shown) : null
  const recent = g.drawn.slice(-8).reverse()

  return (
    <div className={`app ph-${phase}`} style={{ '--heat': heat } as React.CSSProperties}>
      <header className="top">
        <h1 className="logo">BINGO</h1>
        <div className="stats">
          <div className="stat"><span className="k">出た数</span><b>{g.drawn.length}<small> / 75</small></b></div>
          <div className="stat"><span className="k">ビンゴ</span><b>{g.winners}<small> 人</small></b></div>
        </div>
      </header>

      <main className="layout">
        <section className={`machine${alarm ? ' alarm' : ''}`} key={`m${alarm}`} aria-label="抽選機">
          <div className="bulbs" aria-hidden>{[...Array(18)].map((_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>
          <div className="window">
            <div className={`ball${L ? ` L-${L}` : ''}${phase === 'reveal' ? ' hit' : ''}`} key={phase === 'reveal' ? `r${revealId}` : 'b'} aria-live="polite" aria-label={!spinning && shown ? `${L}の${shown}` : undefined}>
              {shown ? (
                <>
                  <span className="bl">{L}</span>
                  <span className="bn">{shown}</span>
                </>
              ) : (
                <span className="bn q">?</span>
              )}
            </div>
            {phase === 'reveal' && <div className="ring" key={`ring${revealId}`} aria-hidden />}
            <div className="flash" key={`f${revealId}`} aria-hidden />
          </div>
          <div className="meter" aria-hidden><i style={{ width: `${heat * 100}%` }} /></div>
          <button className="start" onClick={() => void spin()} disabled={spinning || done}>
            {done ? '全部出ました' : spinning ? 'まわってる…' : 'START'}
          </button>
          <div className="ctrl">
            <button className="call reach" onClick={callReach}>リーチ!</button>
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

      {celebrate !== null && (
        <div className="overlay" role="dialog" aria-modal="true" onClick={() => setCelebrate(null)}>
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
