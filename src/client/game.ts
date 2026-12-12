export const COLS = ['B', 'I', 'N', 'G', 'O'] as const
export type Letter = (typeof COLS)[number]

export const letterOf = (n: number): Letter => COLS[Math.floor((n - 1) / 15)]

/** ビンゴの数字の数(1〜75) */
export const TOTAL = 75

/** まだ出ていない数字を小さい順に返す */
export function remaining(drawn: readonly number[]): number[] {
  const seen = new Set(drawn)
  const rest: number[] = []
  for (let n = 1; n <= TOTAL; n++) if (!seen.has(n)) rest.push(n)
  return rest
}

/**
 * 次に出す数字を、まだ出ていない数字から等しい確率で選ぶ。全部出ていれば undefined。
 * rand は 0 以上 1 未満を返す関数(テストで差し替えられるように引数にしている)
 */
export function drawNext(drawn: readonly number[], rand: () => number = Math.random): number | undefined {
  const rest = remaining(drawn)
  if (!rest.length) return undefined
  return rest[Math.min(rest.length - 1, Math.floor(rand() * rest.length))]
}

/**
 * 回っている間に見せる「ハズレ」の数字。avoid のときは本命 n を避ける
 * (止まる直前に本命が映ってしまうと、結果が先にわかってしまうため)
 */
export function decoy(rest: readonly number[], n: number, avoid: boolean, rand: () => number = Math.random): number {
  const x = rest[Math.min(rest.length - 1, Math.floor(rand() * rest.length))]
  if (!avoid || rest.length < 2 || x !== n) return x
  return rest.find((y) => y !== n)!
}

/**
 * 保存されていた「出た数字」を検証する。1〜75 の整数だけを、最初に出た順で重複なく残す。
 * 保存データが壊れていても、同じ数字が2回出たことにならないようにする
 */
export function sanitizeDrawn(x: unknown): number[] {
  if (!Array.isArray(x)) return []
  const seen = new Set<number>()
  const out: number[] = []
  for (const v of x) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > TOTAL || seen.has(v)) continue
    seen.add(v)
    out.push(v)
  }
  return out
}

/** STOP を押してから数字が決まるまで */
export const STOP_MS = 3000

/**
 * STOP を押したあと、数字が切り替わる間隔。3秒かけて
 * 速い → ゆっくり → じらすようにさらにゆっくり、と減速する。
 */
export function tickInterval(sinceStop: number) {
  if (sinceStop < 1000) return 55 + (sinceStop / 1000) * 65
  if (sinceStop < 2000) return 120 + ((sinceStop - 1000) / 1000) * 160
  return 280 + ((sinceStop - 2000) / 1000) * 320
}

/** 「ビンゴ!」のあとに続く「○人目」の音声があるのは何人目まで */
export const MAX_WINNER_CLIP = 30

/** 出た数字のまとめ読みの声。tools/voice/generate.py の READOUT_VOICES とそろえること(ずんだもんは接頭辞なし) */
export const READOUT_VOICES = ['', 'metan/', 'kurono/', 'kenzaki/']

/** 読み上げ中に画面に出すもの */
export type ReadItem =
  | { kind: 'total'; count: number }
  | { kind: 'col'; letter: string }
  | { kind: 'num'; n: number }
  | { kind: 'end' }

/** まとめ読みで、数字を読んだあとに空ける時間(秒)。数字の区切りを聞き取りやすくする */
export const READOUT_NUM_GAP = 0.3

/**
 * 出た数字のまとめ読み。「全部で12個です」「ビーの列」「3」「12」…「以上です」の順に、
 * 再生する音声(voice: 声の接頭辞)と、そのとき画面に出すものを返す。列ごとに小さい順
 */
export function readoutClips(drawn: number[], voice = ''): { clip: string; item: ReadItem; gap?: number }[] {
  if (!drawn.length) return []
  const sorted = [...drawn].sort((a, b) => a - b)
  const out: { clip: string; item: ReadItem; gap?: number }[] = [{ clip: `${voice}total-${drawn.length}`, item: { kind: 'total', count: drawn.length } }]
  for (const L of COLS) {
    const nums = sorted.filter((n) => letterOf(n) === L)
    if (!nums.length) continue
    out.push({ clip: `${voice}col-${L}`, item: { kind: 'col', letter: L } })
    for (const n of nums) out.push({ clip: `${voice}n-${n}`, item: { kind: 'num', n }, gap: READOUT_NUM_GAP })
  }
  out.push({ clip: `${voice}end`, item: { kind: 'end' } })
  return out
}
