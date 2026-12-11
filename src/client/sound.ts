// 音はすべて Web Audio で合成する(音声ファイルなし)
const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12)

type ToneOpt = { type?: OscillatorType; gain?: number; slide?: number; attack?: number; dest?: AudioNode }

class Sound {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private se!: GainNode
  private bgm!: GainNode
  private bgmFilter!: BiquadFilterNode
  private noise!: AudioBuffer
  private seOn = true
  private bgmOn = true
  private bgmTimer: number | undefined
  private step = 0
  private nextTime = 0
  /** 0〜1: 回転中の盛り上がり度合い。BGMのテンポ・音数・明るさが上がる */
  private heat = 0
  private building = false

  ensure() {
    if (!this.ctx) {
      const C = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!C) return null
      const ctx = new C()
      this.ctx = ctx
      this.master = ctx.createGain()
      this.master.gain.value = 0.75
      const comp = ctx.createDynamicsCompressor()
      this.master.connect(comp).connect(ctx.destination)
      this.se = ctx.createGain()
      this.se.gain.value = this.seOn ? 1 : 0
      this.se.connect(this.master)
      this.bgmFilter = ctx.createBiquadFilter()
      this.bgmFilter.type = 'lowpass'
      this.bgmFilter.frequency.value = 2600
      this.bgm = ctx.createGain()
      this.bgm.gain.value = 0.3
      this.bgm.connect(this.bgmFilter).connect(this.master)
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
      const d = this.noise.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    return this.ctx
  }

  setSe(on: boolean) {
    this.seOn = on
    if (this.ctx) this.se.gain.value = on ? 1 : 0
    if (!on) this.stopSpeech()
  }
  setBgm(on: boolean) {
    this.bgmOn = on
    if (on) this.startBgm()
    else this.stopBgm()
  }

  private get now() {
    return this.ctx!.currentTime
  }

  private tone(f: number, t: number, d: number, o: ToneOpt = {}) {
    const ctx = this.ctx
    if (!ctx) return
    const osc = ctx.createOscillator()
    const g = ctx.createGain()
    osc.type = o.type ?? 'square'
    osc.frequency.setValueAtTime(f, t)
    if (o.slide) osc.frequency.exponentialRampToValueAtTime(o.slide, t + d)
    const peak = o.gain ?? 0.2
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(peak, t + (o.attack ?? 0.004))
    g.gain.exponentialRampToValueAtTime(0.0001, t + d)
    osc.connect(g).connect(o.dest ?? this.se)
    osc.start(t)
    osc.stop(t + d + 0.03)
  }

  private hiss(t: number, d: number, gain: number, freq: number, type: BiquadFilterType, dest: AudioNode, sweepTo?: number) {
    const ctx = this.ctx
    if (!ctx) return
    const src = ctx.createBufferSource()
    src.buffer = this.noise
    const f = ctx.createBiquadFilter()
    f.type = type
    f.frequency.setValueAtTime(freq, t)
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + d)
    const g = ctx.createGain()
    if (sweepTo) {
      g.gain.setValueAtTime(0.0001, t)
      g.gain.exponentialRampToValueAtTime(gain, t + d * 0.95)
      g.gain.exponentialRampToValueAtTime(0.0001, t + d)
    } else {
      g.gain.setValueAtTime(gain, t)
      g.gain.exponentialRampToValueAtTime(0.0001, t + d)
    }
    src.connect(f).connect(g).connect(dest)
    src.start(t, Math.random() * 0.5)
    src.stop(t + d + 0.02)
  }

  private kick(t: number, gain = 0.9, dest: AudioNode = this.bgm) {
    this.tone(150, t, 0.18, { type: 'sine', gain, slide: 42, dest })
  }

  // ---- 抽選の盛り上げ ----

  /** 回転開始: 上昇するライザーと、だんだん速くなるスネアロール */
  buildUp(ms: number) {
    if (!this.ensure()) return
    const t = this.now
    const d = ms / 1000
    this.building = true
    // ホワイトノイズのライザー(フィルターが開いていく)
    this.hiss(t, d, 0.22, 400, 'bandpass', this.se, 9000)
    // 1オクターブ半せり上がるうなり
    this.tone(mtof(45), t, d, { type: 'sawtooth', gain: 0.05, slide: mtof(64), attack: d * 0.8 })
    // スネアロール: 4分 → 8分 → 16分 → 32分と詰まっていく
    let at = 0
    while (at < d - 0.05) {
      const p = at / d
      const gap = p < 0.4 ? 0.5 : p < 0.65 ? 0.25 : p < 0.85 ? 0.125 : 0.0625
      this.hiss(t + at, 0.09, 0.12 + p * 0.35, 1900, 'bandpass', this.se)
      at += gap
    }
    // 最後の1秒は鼓動
    for (let i = 0; i < 2; i++) {
      this.kick(t + d - 1 + i * 0.45, 0.9, this.se)
      this.kick(t + d - 0.85 + i * 0.45, 0.6, this.se)
    }
  }

  /** 回転中の盛り上がり度合い(0〜1)。BGMとカチカチ音に反映 */
  setHeat(h: number) {
    this.heat = h
    if (this.ctx) this.bgmFilter.frequency.setTargetAtTime(2600 + h * 9000, this.now, 0.1)
  }

  /** 数字が切り替わるカチッ。盛り上がるほど高く */
  tick() {
    if (!this.ensure()) return
    this.tone(900 + this.heat * 900 + Math.random() * 80, this.now, 0.025, { gain: 0.05 })
  }

  /** 決定の瞬間: 重い一撃 + シンバル + 歓声っぽいノイズ */
  impact() {
    if (!this.ensure()) return
    this.building = false
    const t = this.now
    this.tone(90, t, 0.9, { type: 'sine', gain: 1, slide: 30 })
    this.tone(180, t, 0.25, { type: 'square', gain: 0.3, slide: 60 })
    this.hiss(t, 1.6, 0.5, 5000, 'highpass', this.se)
    this.hiss(t + 0.05, 1.4, 0.25, 1200, 'bandpass', this.se)
    // 明るいジャン!
    ;[60, 64, 67, 72, 76].forEach((m) => this.tone(mtof(m), t + 0.02, 1.1, { type: 'sawtooth', gain: 0.06, attack: 0.01 }))
  }

  /** 司会ボタン: リーチ! のサイレン */
  reach() {
    if (!this.ensure()) return
    const t = this.now
    for (let i = 0; i < 4; i++) this.tone(620, t + i * 0.32, 0.3, { type: 'sawtooth', gain: 0.16, slide: 1300 })
    for (let i = 0; i < 4; i++) this.kick(t + 1.3 + i * 0.22, 0.8, this.se)
  }

  /** 司会ボタン: ビンゴ! のファンファーレ */
  fanfare() {
    if (!this.ensure()) return
    const t = this.now
    for (let i = 0; i < 14; i++) this.hiss(t + i * 0.045, 0.05, 0.2 + i * 0.02, 1800, 'bandpass', this.se)
    const s = t + 0.65
    const mel: [number, number, number][] = [
      [72, 0, 0.14], [72, 0.15, 0.14], [72, 0.3, 0.14], [72, 0.45, 0.4],
      [68, 0.9, 0.4], [70, 1.35, 0.4], [72, 1.8, 0.25], [70, 2.1, 0.12], [72, 2.25, 1.2],
    ]
    for (const [m, at, d] of mel) {
      this.tone(mtof(m), s + at, d, { type: 'square', gain: 0.16 })
      this.tone(mtof(m + 12), s + at, d, { type: 'sawtooth', gain: 0.06 })
      this.tone(mtof(m - 12), s + at, d, { type: 'triangle', gain: 0.2 })
    }
    ;[60, 64, 67, 72].forEach((m) => this.tone(mtof(m), s + 2.25, 1.4, { type: 'sawtooth', gain: 0.07, attack: 0.05 }))
    this.kick(s, 1, this.se)
    this.kick(s + 2.25, 1, this.se)
    this.hiss(s + 2.25, 1.8, 0.4, 5000, 'highpass', this.se)
  }

  // ---- 読み上げ ----
  /** 再生中の発話。参照を持っておかないと Chrome で途中で消えることがある */
  private queue: SpeechSynthesisUtterance[] = []
  private sayTimer: number | undefined
  private duckTimer: number | undefined
  private onDone: (() => void) | null = null

  /** 日本語の声を選ぶ(端末に入っているもの優先)。見つからなければ lang 任せ */
  private jaVoice() {
    const vs = speechSynthesis.getVoices().filter((v) => v.lang.replace('_', '-').startsWith('ja'))
    return vs.find((v) => v.localService && /Kyoko|O-ren|Otoya|Haruka|Ayumi|Nanami/.test(v.name))
      ?? vs.find((v) => v.localService) ?? vs[0] ?? null
  }

  /** 声が埋もれないよう、話している間だけ効果音とBGMを下げる */
  private duck(on: boolean) {
    clearTimeout(this.duckTimer)
    if (!this.ctx) return
    const t = this.now
    this.se.gain.setTargetAtTime(this.seOn ? (on ? 0.3 : 1) : 0, t, 0.08)
    this.bgm.gain.setTargetAtTime(on ? 0.08 : 0.3, t, 0.08)
    // end イベントが来ない環境のための保険
    if (on) this.duckTimer = window.setTimeout(() => this.duck(false), 15000)
  }

  /** 読み上げが終わった(または止めた)ときの後片付け */
  private finish() {
    this.queue = []
    this.duck(false)
    const cb = this.onDone
    this.onDone = null
    cb?.()
  }

  /**
   * 複数の文を順に読み上げる。新しい読み上げは前の読み上げを止める。
   * pitch は 0〜2(2 が最も高い)。rate は 1 が標準の速さ。
   */
  sayAll(parts: string[], { pitch = 1.2, rate = 1.05 }: { pitch?: number; rate?: number } = {}, onDone?: () => void) {
    if (!this.seOn || !('speechSynthesis' in window) || !parts.length) {
      onDone?.()
      return
    }
    try {
      clearTimeout(this.sayTimer)
      // Chrome は cancel() の直後に speak() すると発話が捨てられることがあるので少し待つ
      const busy = speechSynthesis.speaking || speechSynthesis.pending
      this.stopSpeech()
      this.onDone = onDone ?? null
      this.sayTimer = window.setTimeout(() => {
        const v = this.jaVoice()
        this.queue = parts.map((text, i) => {
          const u = new SpeechSynthesisUtterance(text)
          u.lang = 'ja-JP'
          if (v) u.voice = v
          u.rate = rate
          u.pitch = pitch
          u.volume = 1
          u.onstart = () => this.duck(true)
          const isLast = i === parts.length - 1
          u.onend = () => {
            if (isLast && this.queue.includes(u)) this.finish()
          }
          u.onerror = () => {
            if (this.queue.includes(u)) this.finish()
          }
          return u
        })
        speechSynthesis.resume() // 一時停止のまま固まっている状態を解除
        for (const u of this.queue) speechSynthesis.speak(u)
      }, busy ? 120 : 0)
    } catch {
      onDone?.()
    }
  }

  say(text: string, opt?: { pitch?: number; rate?: number }) {
    this.sayAll([text], opt)
  }

  /** 読み上げを止める */
  stopSpeech() {
    clearTimeout(this.sayTimer)
    if (!('speechSynthesis' in window)) return
    const had = this.queue.length > 0 || this.onDone !== null
    this.queue = []
    if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel()
    if (had) this.finish()
  }

  // ---- BGM: 16分刻みのステップシーケンサー ----
  startBgm() {
    if (!this.bgmOn || !this.ensure() || this.bgmTimer) return
    this.nextTime = this.now + 0.05
    this.bgmTimer = window.setInterval(() => {
      while (this.nextTime < this.now + 0.12) {
        this.playStep(this.step, this.nextTime)
        // 回転中はテンポが上がる
        const bpm = 124 + this.heat * 36
        this.nextTime += 60 / bpm / 4
        this.step++
      }
    }, 25)
  }
  stopBgm() {
    clearInterval(this.bgmTimer)
    this.bgmTimer = undefined
  }

  private playStep(step: number, t: number) {
    const s = step % 16
    const bar = Math.floor(step / 16) % 4
    const root = [45, 41, 48, 43][bar] // Am F C G
    const chord = bar === 0 ? [0, 3, 7, 12] : [0, 4, 7, 12]
    const b = this.bgm
    const h = this.heat
    if (this.building && h > 0.85) {
      // 決まる直前は音楽を引いて、静けさでじらす
      if (s % 8 === 0) this.tone(mtof(root - 12), t, 0.6, { type: 'sawtooth', gain: 0.05, dest: b })
      return
    }
    if (s % 4 === 0) this.kick(t)
    if (s === 4 || s === 12) this.hiss(t, 0.15, 0.35, 1600, 'bandpass', b)
    if (s % 4 === 2) this.hiss(t, 0.08, 0.15, 8000, 'highpass', b)
    else if (h > 0.2) this.hiss(t, 0.03, 0.05 + h * 0.05, 10000, 'highpass', b)
    if ([0, 3, 6, 8, 10, 11, 14].includes(s)) {
      this.tone(mtof(root + (s % 2 ? 12 : 0)), t, 0.14, { type: 'sawtooth', gain: 0.18, dest: b })
    }
    // 回転中はアルペジオが16分に細かくなり、音域も上がる
    const fine = h > 0.2
    if (fine || s % 2 === 0) {
      const n = chord[(step >> (fine ? 0 : 1)) % chord.length]
      this.tone(mtof(root + 36 + n + (h > 0.5 ? 12 : 0)), t, 0.1, { type: 'square', gain: 0.045 + h * 0.03, dest: b })
    }
  }
}

export const sound = new Sound()

// 声の一覧は非同期に読み込まれるので、最初の読み上げに間に合うよう先に読んでおく
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  speechSynthesis.getVoices()
  speechSynthesis.addEventListener?.('voiceschanged', () => speechSynthesis.getVoices())
}
