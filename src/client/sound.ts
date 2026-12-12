// 音はすべて Web Audio で合成する(音声ファイルなし)
const mtof = (m: number) => 440 * 2 ** ((m - 69) / 12)

/** 音声ファイルの場所。拡張子がなければ mp3 */
const voiceUrl = (name: string) => `/voice/${name.includes('.') ? name : `${name}.mp3`}`

/** 回っている間の掛け声。tools/voice/generate.py の CHANT_BPM / CHANT_PRE とそろえること */
export const CHANT_CLIP = 'chant.wav'
/** デコード済みの音声を何本まで残しておくか */
const CLIP_CACHE = 40
/** キャッシュから消さない音声(何度も使う掛け声と司会の声) */
const KEEP = new Set([CHANT_CLIP, 'bingo'])
const CHANT_BPM = 150
/** 掛け声1回ぶんの小節数 */
const CHANT_BARS = 2
const CHANT_PRE = 0.08

type ToneOpt = { type?: OscillatorType; gain?: number; slide?: number; attack?: number; dest?: AudioNode; detune?: number }

class Sound {
  private ctx: AudioContext | null = null
  private master!: GainNode
  private se!: GainNode
  private bgm!: GainNode
  private bgmFilter!: BiquadFilterNode
  /** キックのたびに音量が沈んで戻る(うねり)。コードやアルペジオをここに通す */
  private pump!: GainNode
  /** やまびこ。メロディーとアルペジオに奥行きを足す */
  private echo!: DelayNode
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
      // iPhone: 「メディアの再生」として扱わせ、消音スイッチや他の音で止められにくくする(Safari 17 以降)
      const nav = navigator as Navigator & { audioSession?: { type: string } }
      if (nav.audioSession) nav.audioSession.type = 'playback'
      const ctx = new C()
      this.ctx = ctx
      // 画面ロックや着信で止まったら、画面が戻ったときに再開する
      ctx.onstatechange = () => {
        if (ctx.state !== 'running' && document.visibilityState === 'visible') this.wake()
      }
      this.master = ctx.createGain()
      this.master.gain.value = 0.75
      const comp = ctx.createDynamicsCompressor()
      this.master.connect(comp).connect(ctx.destination)
      this.se = ctx.createGain()
      this.se.gain.value = this.seOn ? 1 : 0
      this.se.connect(this.master)
      this.bgmFilter = ctx.createBiquadFilter()
      this.bgmFilter.type = 'lowpass'
      this.bgmFilter.frequency.value = 5200
      this.bgm = ctx.createGain()
      this.bgm.gain.value = 0.3
      this.bgm.connect(this.bgmFilter).connect(this.master)
      this.pump = ctx.createGain()
      this.pump.connect(this.bgm)
      this.echo = ctx.createDelay(1)
      this.echo.delayTime.value = (60 / 132 / 4) * 3 // 付点8分
      const fb = ctx.createGain()
      fb.gain.value = 0.32
      const dark = ctx.createBiquadFilter()
      dark.type = 'lowpass'
      dark.frequency.value = 3200
      this.echo.connect(dark).connect(fb).connect(this.echo)
      dark.connect(this.pump)
      this.noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
      const d = this.noise.getChannelData(0)
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
    }
    this.wake()
    return this.ctx
  }

  /**
   * 止まった音を再開する。iPhone では画面ロックなどで 'interrupted' になり、
   * 'suspended' だけを見ていると二度と鳴らなくなるので、running 以外ならすべて再開を試みる。
   * 再開はタップなどの操作の中でないと許されないことがあるので、操作のたびに呼ぶ。
   */
  wake() {
    const ctx = this.ctx
    if (ctx && ctx.state !== 'running' && ctx.state !== 'closed') void ctx.resume().catch(() => {})
  }

  setSe(on: boolean) {
    this.seOn = on
    if (this.ctx) this.se.gain.value = on ? 1 : 0
    if (!on) {
      this.stopVoice()
      this.chanting = false
    }
  }
  setBgm(on: boolean) {
    this.bgmOn = on
    if (on) this.startBgm()
    else if (!this.spinMusic) this.stopBgm() // 回っている間は止めない(決まったら止まる)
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
    if (o.detune) osc.detune.setValueAtTime(o.detune, t)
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
    if (dest === this.bgm && this.pump) {
      // キックに合わせてコード類を一瞬沈め、うねりを作る
      const g = this.pump.gain
      g.cancelScheduledValues(t)
      g.setValueAtTime(0.25, t)
      g.linearRampToValueAtTime(1, t + 0.2)
    }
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
    if (this.ctx) this.bgmFilter.frequency.setTargetAtTime(5200 + h * 8000, this.now, 0.1)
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

  // ---- 声(VOICEVOX:ずんだもん で作った音声ファイルを再生) ----
  private voiceGain!: GainNode
  private clips = new Map<string, Promise<AudioBuffer | null>>()
  private playing: AudioBufferSourceNode[] = []
  private voiceDone: (() => void) | null = null
  private voiceToken = 0

  /** 声が埋もれないよう、話している間だけ効果音とBGMを下げる */
  private duck(on: boolean) {
    if (!this.ctx) return
    const t = this.now
    this.se.gain.setTargetAtTime(this.seOn ? (on ? 0.2 : 1) : 0, t, 0.08)
    this.bgm.gain.setTargetAtTime(on ? 0.08 : 0.3, t, 0.08)
  }

  /** 音声ファイルを読み込んでおく(public/voice/<name>.mp3) */
  preload(names: string[]) {
    for (const n of names) {
      // 音の準備(AudioContext)ができる前は、ファイルの取得だけ先に済ませてブラウザのキャッシュに載せる
      if (this.ctx) void this.clip(n)
      else void fetch(voiceUrl(n)).catch(() => {})
    }
  }

  /**
   * 音声を取得してデコードする。デコード後の音声は 1 本 200〜700KB になるので、
   * 最近使った CLIP_CACHE 本だけを残す(全部残すと1回のゲームで数十MBになり、iPhone で落ちることがある)。
   * 掛け声と司会の声は何度も使うので消さない。
   */
  private clip(name: string) {
    let p = this.clips.get(name)
    if (p) {
      // 使ったものを一番新しい位置へ(Map は入れた順を覚えている)
      this.clips.delete(name)
      this.clips.set(name, p)
    } else {
      p = fetch(voiceUrl(name))
        .then((r) => {
          if (!r.ok) throw new Error(String(r.status))
          return r.arrayBuffer()
        })
        .then((b) => (this.ensure() ? this.ctx!.decodeAudioData(b) : null))
        .catch(() => {
          this.clips.delete(name) // 失敗したら次回また取りに行く
          return null
        })
      this.clips.set(name, p)
      for (const k of this.clips.keys()) {
        if (this.clips.size <= CLIP_CACHE) break
        if (!KEEP.has(k) && !k.startsWith('win-')) this.clips.delete(k)
      }
    }
    return p
  }

  /** 音声ファイルを順につなげて再生する。新しい再生は前の再生を止める */
  private cueTimers: number[] = []

  /**
   * 声を順につなげて再生する。onEach は、それぞれの音声が鳴り始めたときに何番目かを知らせる。
   * gaps[i] は i 番目の音声のあとに空ける時間(秒)
   */
  async voice(names: string[], onDone?: () => void, onEach?: (i: number) => void, gaps?: number[]) {
    this.stopVoice()
    const ctx = this.ensure()
    if (!ctx || !this.seOn || !names.length) {
      onDone?.()
      return
    }
    const token = ++this.voiceToken
    this.voiceDone = onDone ?? null
    const bufs = await Promise.all(names.map((n) => this.clip(n)))
    if (token !== this.voiceToken) return // 待っている間に止められた
    const list = bufs.filter((b): b is AudioBuffer => !!b)
    if (!list.length) {
      this.finishVoice()
      return
    }
    if (!this.voiceGain) {
      this.voiceGain = ctx.createGain()
      this.voiceGain.gain.value = 1.4
      this.voiceGain.connect(this.master)
    }
    this.duck(true)
    let at = ctx.currentTime + 0.02
    // 読み込めなかった音声は飛ばすので、元の何番目かを覚えておく
    const index = bufs.flatMap((b, i) => (b ? [i] : []))
    this.playing = list.map((buf, i) => {
      const src = ctx.createBufferSource()
      src.buffer = buf
      src.connect(this.voiceGain)
      src.start(at)
      if (onEach) this.cueTimers.push(window.setTimeout(() => onEach(index[i]), Math.max(0, (at - ctx.currentTime) * 1000)))
      at += buf.duration + (gaps?.[index[i]] ?? 0)
      if (i === list.length - 1) {
        src.onended = () => {
          if (token === this.voiceToken) this.finishVoice()
        }
      }
      return src
    })
  }

  private finishVoice() {
    for (const t of this.cueTimers) clearTimeout(t)
    this.cueTimers = []
    this.playing = []
    this.duck(false)
    const cb = this.voiceDone
    this.voiceDone = null
    cb?.()
  }

  // ---- 回っている間の音楽と掛け声 ----
  /** 回転中の音楽を鳴らしているか(BGM がオフでも回っている間は鳴らす) */
  private spinMusic = false
  /** 毎小節の頭で掛け声を鳴らすか */
  private chanting = false
  private chantBuf: AudioBuffer | null = null

  /**
   * START: ビートを頭から始め、毎小節の頭で「ビンゴ、ビンゴー」を鳴らす。
   * 掛け声は CHANT_BPM の1小節ちょうどの長さで作ってある(tools/voice/generate.py)。
   */
  async startSpinMusic() {
    const ctx = this.ensure()
    if (!ctx) return
    this.spinMusic = true
    this.chanting = true
    this.chantBuf = await this.clip(CHANT_CLIP)
    if (!this.chanting) return // 読み込み中に STOP された
    // 拍の頭をそろえ直して、押した瞬間からビートが始まるようにする
    this.step = 0
    this.nextTime = ctx.currentTime + 0.12
    this.bgm.gain.setTargetAtTime(0.22, ctx.currentTime, 0.05) // 掛け声が聞こえるよう少し下げる
    this.runScheduler()
  }

  /** STOP: 掛け声をやめる(音楽は決まるまで続く) */
  stopChant() {
    this.chanting = false
    if (this.ctx) this.bgm.gain.setTargetAtTime(0.3, this.ctx.currentTime, 0.1)
  }

  /** 数字が決まった: BGM がオフならここで音楽を止める */
  endSpinMusic() {
    this.chanting = false
    this.spinMusic = false
    if (!this.bgmOn) this.stopBgm()
  }

  private playChant(t: number) {
    const ctx = this.ctx
    if (!ctx || !this.chantBuf || !this.seOn) return
    const src = ctx.createBufferSource()
    src.buffer = this.chantBuf
    const g = ctx.createGain()
    g.gain.value = 1.5
    src.connect(g).connect(this.master)
    // 音の頭の前に置いた無音のぶんだけ早く鳴らして、最初の「ビ」を拍の頭に合わせる
    src.start(Math.max(ctx.currentTime, t - CHANT_PRE))
  }

  /** 再生中の声を止める */
  stopVoice() {
    this.voiceToken++
    const had = this.playing.length > 0 || this.voiceDone !== null
    for (const s of this.playing) {
      s.onended = null
      try {
        s.stop()
      } catch {
        /* 開始前 */
      }
    }
    if (had) this.finishVoice()
  }

  // ---- BGM: 16分刻みのステップシーケンサー ----
  startBgm() {
    if (!this.bgmOn) return
    this.runScheduler()
  }

  private runScheduler() {
    if (!this.ensure() || this.bgmTimer) return
    if (this.nextTime < this.now) this.nextTime = this.now + 0.05
    this.bgmTimer = window.setInterval(() => {
      while (this.nextTime < this.now + 0.12) {
        this.playStep(this.step, this.nextTime)
        // 掛け声の間はテンポを固定。STOP 後は盛り上がりに合わせてテンポが上がる
        const bpm = this.chanting ? CHANT_BPM : 132 + this.heat * 30
        this.nextTime += 60 / bpm / 4
        this.step++
      }
    }, 25)
  }
  stopBgm() {
    clearInterval(this.bgmTimer)
    this.bgmTimer = undefined
  }

  /** 大勢の手拍子。何人ぶんかの短いノイズを少しずつずらして重ね、最後に部屋の響きを足す */
  private clap(t: number, amount: number) {
    const b = this.bgm
    for (let i = 0; i < 6; i++) {
      const dt = Math.random() * 0.018
      this.hiss(t + dt, 0.05 + Math.random() * 0.03, (0.22 + Math.random() * 0.1) * amount, 900 + Math.random() * 1400, 'bandpass', b)
    }
    this.hiss(t + 0.01, 0.18, 0.09 * amount, 1600, 'bandpass', b)
  }

  /** 掛け声の間のノリノリなビート(4つ打ち・手拍子・裏のハット・跳ねるベース・コードの刻み) */
  private playHype(step: number, t: number) {
    const s = step % 16
    const bar = Math.floor(step / 16) % 4
    const root = [45, 41, 48, 43][bar] // Am F C G
    const chord = bar === 0 ? [0, 3, 7] : [0, 4, 7]
    const b = this.bgm
    if (s % 4 === 0) this.kick(t)
    if (s % 4 === 0) this.clap(t, s === 4 || s === 12 ? 1 : 0.8) // みんなの手拍子(1拍ずつ)
    if (s % 4 === 2) this.hiss(t, 0.12, 0.22, 7000, 'highpass', b) // 裏のオープンハット
    else this.hiss(t, 0.025, 0.07, 11000, 'highpass', b) // 16分のハット
    // 2小節目の最後の拍はスネアの連打で次の掛け声へつなぐ
    if (bar % 2 === 1 && s >= 12) this.hiss(t, 0.06, 0.2 + (s - 12) * 0.06, 2200, 'bandpass', b)
    // ベース: 8分でオクターブを行き来する
    if (s % 2 === 0) this.tone(mtof(root - 12 + (s % 4 === 2 ? 12 : 0)), t, 0.13, { type: 'sawtooth', gain: 0.2, dest: b })
    // コード: 裏拍で短く刻む
    if (s % 4 === 2) for (const n of chord) this.tone(mtof(root + 24 + n), t, 0.09, { type: 'square', gain: 0.04, dest: b })
    // 高いアルペジオ: 16分で上がっていく
    this.tone(mtof(root + 36 + chord[s % 3] + (s >= 8 ? 12 : 0)), t, 0.07, { type: 'square', gain: 0.03, dest: b })
  }

  private playStep(step: number, t: number) {
    const s = step % 16
    const bar = Math.floor(step / 16) % 4
    const root = [45, 41, 48, 43][bar] // Am F C G
    const b = this.bgm
    const h = this.heat
    if (this.chanting) {
      if (step % (16 * CHANT_BARS) === 0) this.playChant(t)
      this.playHype(step, t)
      return
    }
    if (this.building && h > 0.85) {
      // 決まる直前は音楽を引いて、静けさでじらす
      if (s % 8 === 0) this.tone(mtof(root - 12), t, 0.6, { type: 'sawtooth', gain: 0.05, dest: b })
      return
    }
    this.playGroove(step, t)
  }

  /**
   * 待っている間の BGM。8小節で1周する(Am F C G / Am F G E)。
   * 4つ打ち・手拍子・3種のハット・転がるベース・厚いコードの刻み・メロディー・アルペジオを重ね、
   * キックでうねらせ、8小節目はスネアの連打とせり上がるノイズで頭に戻る。
   */
  private playGroove(step: number, t: number) {
    const s = step % 16
    const bar = Math.floor(step / 16) % 8
    const root = [45, 41, 48, 43, 45, 41, 43, 40][bar]
    const minor = root === 45
    const chord = minor ? [0, 3, 7] : [0, 4, 7]
    const b = this.bgm
    const p = this.pump
    const h = this.heat
    const last = bar === 7

    // ---- リズム ----
    if (s % 4 === 0 && !(last && s === 12)) this.kick(t)
    if (last && (s === 14 || s === 15)) this.kick(t, 0.7)
    if (s === 4 || s === 12) {
      this.clap(t, 0.85)
      this.tone(200, t, 0.09, { type: 'triangle', gain: 0.18, slide: 120, dest: b }) // スネアの胴鳴り
    }
    if (bar === 0 && s === 0) this.hiss(t, 1.4, 0.16, 5000, 'highpass', b) // 頭のシンバル
    if (s % 4 === 2) this.hiss(t, 0.14, 0.2, 7000, 'highpass', b) // 裏のオープンハット
    this.hiss(t, 0.02, [0.07, 0.035, 0.055, 0.035][s % 4] + h * 0.03, 11000, 'highpass', b) // 16分のハット(強弱つき)
    if (s % 2 === 1) this.hiss(t, 0.04, 0.04, 6000, 'bandpass', b) // シェイカー
    if (bar >= 4 && s % 2 === 0) this.hiss(t, 0.25, 0.035, 9000, 'highpass', b) // 後半はライドで厚く
    if (last && s >= 8) this.hiss(t, 0.06, 0.1 + (s - 8) * 0.03, 2000, 'bandpass', b) // 頭に戻る前のスネア連打
    if (last && s === 0) this.hiss(t, (60 / 132) * 4, 0.12, 600, 'bandpass', b, 9000) // せり上がるノイズ

    // ---- ベース: キックを避けて裏で転がる(サブベースで底を支える) ----
    if (s % 4 !== 0) {
      const up = s % 4 === 2 ? 12 : 0
      this.tone(mtof(root - 12 + up), t, 0.09, { type: 'sawtooth', gain: 0.13, dest: b })
      if (s % 4 === 2) this.tone(mtof(root - 12), t, 0.12, { type: 'sine', gain: 0.22, dest: b })
    }

    // ---- コード: 少しずらした2本のノコギリ波を重ねた厚い刻み(シンコペーション) ----
    if ([2, 6, 7, 10, 14].includes(s)) {
      for (const n of chord) for (const dt of [-14, 14]) {
        this.tone(mtof(root + 24 + n), t, s === 7 ? 0.07 : 0.14, { type: 'sawtooth', gain: 0.022, detune: dt, dest: p })
      }
    }

    // ---- アルペジオ: 16分で上下する(やまびこ付き) ----
    const arp = [0, 1, 2, 1, 2, 0, 1, 2]
    const an = root + 36 + chord[arp[s % 8]] + (s >= 8 ? 12 : 0)
    this.tone(mtof(an), t, 0.06, { type: 'triangle', gain: 0.035, dest: p })
    if (s % 4 === 0) this.tone(mtof(an), t, 0.06, { type: 'triangle', gain: 0.02, dest: this.echo })

    // ---- メロディー: 2小節で問いと答え。後半は1オクターブ上がる ----
    const hook: Record<number, number>[] = [
      { 0: 12, 3: 10, 6: 7, 8: 12, 10: 15, 14: 12 },
      { 0: 10, 2: 7, 4: 5, 6: 7, 8: 3, 11: 5, 14: 7 },
    ]
    const tail: Record<number, number> = { 0: 7, 3: 11, 6: 14, 8: 11, 10: 14, 12: 19, 14: 17 } // E の小節は G# を使う
    const line = last ? tail : hook[bar % 2]
    const m = line[s]
    if (m !== undefined) {
      const f = mtof(69 + m + (bar >= 4 || h > 0.5 ? 12 : 0))
      this.tone(f, t, 0.16, { type: 'square', gain: 0.04, dest: p })
      this.tone(f, t, 0.16, { type: 'sawtooth', gain: 0.02, detune: 8, dest: p })
      this.tone(f, t, 0.12, { type: 'square', gain: 0.03, dest: this.echo })
    }
  }
}

export const sound = new Sound()
