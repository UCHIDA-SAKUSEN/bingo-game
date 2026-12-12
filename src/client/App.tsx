import { useCallback, useEffect, useRef, useState } from 'react'
import { COLS, MAX_WINNER_CLIP, READOUT_VOICES, STOP_MS, TOTAL, decoy, drawNext, letterOf, readoutClips, remaining, sanitizeDrawn, tickInterval, type ReadItem } from './game'
import { CHANT_CLIP, sound } from './sound'
import { burst } from './fx'
import Board from './components/Board'
import Offline from './components/Offline'

type Saved = { drawn: number[]; winners: number; se: boolean; bgm: boolean; randomVoice: boolean }
type Phase = 'idle' | 'spin' | 'tense' | 'reveal'

const KEY = 'bingo-caller-v1'
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function load(): Saved {
  const base: Saved = { drawn: [], winners: 0, se: true, bgm: true, randomVoice: false }
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '')
    if (s && Array.isArray(s.drawn)) {
      return {
        drawn: sanitizeDrawn(s.drawn),
        winners: Number.isInteger(s.winners) && s.winners >= 0 ? s.winners : 0,
        se: typeof s.se === 'boolean' ? s.se : base.se,
        bgm: typeof s.bgm === 'boolean' ? s.bgm : base.bgm,
        randomVoice: typeof s.randomVoice === 'boolean' ? s.randomVoice : base.randomVoice,
      }
    }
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
  const [now, setNow] = useState<ReadItem | null>(null)
  const [settings, setSettings] = useState(false)
  const [boardOpen, setBoardOpen] = useState(false)

  useEffect(() => { sound.setSe(g.se) }, [g.se])

  // iPhone などで、しばらくすると音が鳴らなくなるのを防ぐ
  // - 操作のたび・画面に戻ったときに、止まった音を再開する
  // - 開いている間は画面が自動でロックされないようにする(ロックされると音が止まる)
  useEffect(() => {
    type Lock = { release: () => Promise<void>; released: boolean }
    let lock: Lock | null = null
    const nav = navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }
    const keepAwake = () => {
      if (!nav.wakeLock || document.visibilityState !== 'visible' || (lock && !lock.released)) return
      nav.wakeLock.request('screen').then((l) => { lock = l }, () => {})
    }
    const onAct = () => {
      sound.wake()
      keepAwake()
    }
    const onVis = () => {
      if (document.visibilityState === 'visible') onAct()
    }
    const opts = { capture: true, passive: true }
    for (const t of ['pointerdown', 'touchend', 'keydown'] as const) addEventListener(t, onAct, opts)
    document.addEventListener('visibilitychange', onVis)
    keepAwake()
    return () => {
      for (const t of ['pointerdown', 'touchend', 'keydown'] as const) removeEventListener(t, onAct, opts)
      document.removeEventListener('visibilitychange', onVis)
      void lock?.release()
    }
  }, [])
  // 掛け声と司会ボタンの声はすぐ鳴らせるよう先に取得しておく
  useEffect(() => { sound.preload([CHANT_CLIP, 'bingo', 'win-1', 'win-2', 'win-3']) }, [])

  /** STOP が押されたか / いま止められる(回り続けている)か */
  const stopReq = useRef(false)
  const freeSpin = useRef(false)
  const [stopping, setStopping] = useState(false)

  const spin = useCallback(async () => {
    if (busy.current || celebrate !== null) return
    const s = gr.current
    const n = drawNext(s.drawn)
    if (n === undefined) return
    const rest = remaining(s.drawn)
    busy.current = true
    try {
    setBoardOpen(false)
    sound.ensure()
    if (s.bgm) sound.startBgm()
    sound.stopVoice()

    const pick = (avoid: boolean) => decoy(rest, n, avoid)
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
    // 回っている間に「1つ戻す」などで状態が変わっていても、同じ数字は2回入れない
    setG((p) => (p.drawn.includes(n) ? p : { ...p, drawn: [...p.drawn, n] }))
    setTimeout(() => void sound.voice([`num-${n}`]), 450)
    await sleep(900)
    setPhase('idle')
    } finally {
      // 途中で失敗しても、二度と回せなくなることがないようにする
      freeSpin.current = false
      busy.current = false
    }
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
    // ふだんはずんだもん。設定でランダムにすると、読み上げるたびに声を選ぶ
    const voice = gr.current.randomVoice ? READOUT_VOICES[(Math.random() * READOUT_VOICES.length) | 0] : READOUT_VOICES[0]
    const list = readoutClips(gr.current.drawn, voice)
    setNow(null)
    void sound.voice(
      list.map((x) => x.clip),
      () => {
        setReading(false)
        setNow(null)
      },
      (i) => setNow(list[i].item),
      list.map((x) => x.gap ?? 0),
    )
  }
  const reset = () => {
    setG((p) => ({ ...p, drawn: [], winners: 0 }))
    setShown(undefined)
    setConfirmReset(false)
  }

  // スペースキーでスタート、Escでお祝いを閉じる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setCelebrate(null)
        setSettings(false)
        setBoardOpen(false)
      }
      if (e.code !== 'Space' || document.querySelector('[aria-modal="true"]')) return
      if ((e.target as HTMLElement).closest?.('button,input,select,textarea')) return
      e.preventDefault()
      if (freeSpin.current) stop()
      else void spin()
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [spin, stop])

  const spinning = phase === 'spin' || phase === 'tense'
  const done = g.drawn.length >= TOTAL
  const L = shown ? letterOf(shown) : null
  const recent = g.drawn.slice(-8).reverse()
  const css = (v: Record<string, string | number>) => v as React.CSSProperties

  return (
    <div className={`app ph-${phase}${stopping ? ' stopping' : ''}`} style={css({ '--heat': heat, '--c': L ? `var(--${L})` : 'var(--bulb)' })}>
      <header className="marquee">
        <h1 className="sign" aria-label="BINGO">
          {COLS.map((c, i) => <span key={c} className={`L-${c}`} style={css({ '--i': i })} aria-hidden>{c}</span>)}
        </h1>
        <div className="marquee-right">
          <dl className="score">
            <div><dt>出た数字</dt><dd>{g.drawn.length}<small>/75</small></dd></div>
            <div><dt>ビンゴ</dt><dd key={g.winners} className="bump">{g.winners}<small>人</small></dd></div>
          </dl>
          <button className="gear" aria-label="設定" aria-haspopup="dialog" onClick={() => setSettings(true)}>
            <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden><path fill="currentColor" d="M19.4 13a7.5 7.5 0 0 0 0-2l2.1-1.6a.5.5 0 0 0 .1-.6l-2-3.5a.5.5 0 0 0-.6-.2l-2.5 1a7.3 7.3 0 0 0-1.7-1l-.4-2.6a.5.5 0 0 0-.5-.5h-4a.5.5 0 0 0-.5.4l-.4 2.7a7.3 7.3 0 0 0-1.7 1l-2.5-1a.5.5 0 0 0-.6.2l-2 3.5a.5.5 0 0 0 .1.6L4.6 11a7.5 7.5 0 0 0 0 2l-2.1 1.6a.5.5 0 0 0-.1.6l2 3.5a.5.5 0 0 0 .6.2l2.5-1a7.3 7.3 0 0 0 1.7 1l.4 2.6a.5.5 0 0 0 .5.5h4a.5.5 0 0 0 .5-.4l.4-2.7a7.3 7.3 0 0 0 1.7-1l2.5 1a.5.5 0 0 0 .6-.2l2-3.5a.5.5 0 0 0-.1-.6ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z"/></svg>
          </button>
        </div>
      </header>

      <main>
        {/* ステージ: 主役のボール。回っている間はスポットライトが走り、決まるとステージ全体が列の色で弾ける */}
        <div className="frame">
        <section className="stage" aria-label="抽選">
          <div className="rays" key={phase === 'reveal' ? `rays${revealId}` : 'rays'} aria-hidden />
          <div className="spots" aria-hidden><i /><i /><i /></div>
          <div className="floor" aria-hidden>{[...Array(24)].map((_, i) => <i key={i} style={css({ '--i': i })} />)}</div>
          <div className={`ball${L ? ` L-${L}` : ''}${phase === 'reveal' ? ' hit' : ''}`} key={phase === 'reveal' ? `r${revealId}` : 'b'}
            aria-live="polite" aria-label={!spinning && shown ? `${L}の${shown}` : undefined}>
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
          {phase === 'reveal' && <div className="shock" key={`s${revealId}`} aria-hidden />}
          <div className="flash" key={`f${revealId}`} aria-hidden />
          {/* 最近の数字: 決まったボールがレールに転がってくる */}
          <ol className="rail" aria-label="最近の数字" onClick={() => g.drawn.length && setBoardOpen(true)}>
            {recent.length
              ? recent.map((n) => <li key={n} className={`mini L-${letterOf(n)}`} aria-label={`${letterOf(n)}の${n}`}><b>{letterOf(n)}</b>{n}</li>)
              : <li className="hint">START を押して、最初の数字を出しましょう</li>}
          </ol>
        </section>
          {/* 枠のまわりの電球。ふだんはゆっくり流れ、回ると速く、決まると列の色で一斉に点滅する */}
          <div className="bulbs" aria-hidden key={phase === 'reveal' ? `bulbs${revealId}` : 'bulbs'}>
            {(['t', 'r', 'b', 'l'] as const).map((side) => (
              <div className={`side ${side}`} key={side}>
                {[...Array(side === 't' || side === 'b' ? 26 : 10)].map((_, i) => <i key={i} />)}
              </div>
            ))}
          </div>
        </div>

        <div className="console">
          <button
            className={`big${spinning ? ' is-stop' : ''}`}
            style={css({ '--p': spinning ? heat : 0 })}
            onClick={() => (spinning ? stop() : void spin())}
            disabled={stopping || phase === 'reveal' || (done && !spinning)}
          >
            <span>{done && !spinning ? '全部出ました' : stopping ? 'とまるよ' : spinning ? 'STOP' : 'START'}</span>
          </button>
          <button className="bingo-btn" onClick={callBingo}>ビンゴ!</button>
          <div className="tools">
            <button className="show-board" aria-haspopup="dialog" onClick={() => setBoardOpen(true)} disabled={spinning}>出た数字を見る</button>
            <button onClick={undo} disabled={spinning || !g.drawn.length}>1つ戻す</button>
            {confirmReset
              ? <button className="danger" onClick={reset}>本当にリセット</button>
              : <button onClick={() => (g.drawn.length ? setConfirmReset(true) : reset())} disabled={spinning}>最初から</button>}
          </div>
        </div>

      </main>

      <footer className="credit">音声: VOICEVOX:ずんだもん、VOICEVOX:四国めたん、VOICEVOX:玄野武宏、VOICEVOX:剣崎雌雄</footer>

      {/* 決まる直前に周りを暗くする影 */}
      <div className="vignette" aria-hidden />

      {/* 出た数字の掲示板: 下から浮き上がる */}
      {boardOpen && (
        <div className="float-back" onClick={() => setBoardOpen(false)}>
          <section className="float" role="dialog" aria-modal="true" aria-labelledby="board-title" onClick={(e) => e.stopPropagation()}>
            <div className="float-head">
              <h2 id="board-title">出た数字<small>{g.drawn.length}個</small></h2>
              <div className="float-actions">
                <button className={reading ? 'on' : ''} aria-pressed={reading} onClick={readAll} disabled={!g.drawn.length || !g.se}>
                  {reading ? '読み上げを止める' : '出た数字を読み上げ'}
                </button>
                <button className="close" aria-label="出た数字を閉じる" autoFocus onClick={() => setBoardOpen(false)}>✕</button>
              </div>
            </div>
            {/* 読み上げ中は、いま読んでいるものを大きく出す */}
            {reading && (
              <div className="now" aria-live="polite">
                {now?.kind === 'num' ? (
                  <span key={now.n} className={`now-ball L-${letterOf(now.n)}`}><b>{letterOf(now.n)}</b>{now.n}</span>
                ) : now?.kind === 'col' ? (
                  <span key={now.letter} className={`now-col L-${now.letter}`}>{now.letter}<small>の列</small></span>
                ) : now?.kind === 'total' ? (
                  <span key="total" className="now-text">全部で <b>{now.count}</b> 個</span>
                ) : now?.kind === 'end' ? (
                  <span key="end" className="now-text">以上です</span>
                ) : (
                  <span className="now-text muted">読み上げの準備中…</span>
                )}
              </div>
            )}
            <Board drawn={g.drawn} reading={now?.kind === 'num' ? now.n : now?.kind === 'col' ? now.letter : undefined} />
          </section>
        </div>
      )}

      {settings && (
        <div className="sheet-back" onClick={() => setSettings(false)}>
          <section className="sheet" role="dialog" aria-modal="true" aria-labelledby="settings-title" onClick={(e) => e.stopPropagation()}>
            <div className="sheet-head">
              <h2 id="settings-title">設定</h2>
              <button className="close" aria-label="設定を閉じる" autoFocus onClick={() => setSettings(false)}>✕</button>
            </div>
            <ul className="opts">
              <li>
                <div><b>効果音</b><span>抽選や決定の音、数字の読み上げ、掛け声</span></div>
                <button className="switch" role="switch" aria-checked={g.se} aria-label="効果音"
                  onClick={() => setG((p) => ({ ...p, se: !p.se }))}><i /></button>
              </li>
              <li>
                <div><b>BGM</b><span>待っている間に流れる音楽。回っている間の音楽はオフでも流れます</span></div>
                <button className="switch" role="switch" aria-checked={g.bgm} aria-label="BGM"
                  onClick={() => { const on = !g.bgm; setG((p) => ({ ...p, bgm: on })); sound.setBgm(on) }}><i /></button>
              </li>
              <li>
                <div><b>読み上げの声をランダムにする</b><span>オフのときはずんだもん。オンにすると、出た数字を読み上げるたびに4人の中から声が変わります</span></div>
                <button className="switch" role="switch" aria-checked={g.randomVoice} aria-label="読み上げの声をランダムにする"
                  onClick={() => setG((p) => ({ ...p, randomVoice: !p.randomVoice }))}><i /></button>
              </li>
            </ul>
            <Offline randomVoice={g.randomVoice} />
          </section>
        </div>
      )}

      {celebrate !== null && (
        <div className="jackpot" role="dialog" aria-modal="true" aria-label={`${celebrate}人目のビンゴ`} onClick={() => setCelebrate(null)}>
          <div className="jp-rays" aria-hidden />
          <div className="jp-body" onClick={(e) => e.stopPropagation()}>
            <p className="jp-title" aria-hidden>{'BINGO!!'.split('').map((ch, i) => <span key={i} style={css({ '--i': i })}>{ch}</span>)}</p>
            <p className="jp-who"><b>{celebrate}</b>人目のビンゴ！</p>
            <p className="jp-when">{g.drawn.length}個目の数字で達成</p>
            <button className="jp-ok" autoFocus onClick={() => setCelebrate(null)}>続ける</button>
          </div>
        </div>
      )}
    </div>
  )
}
