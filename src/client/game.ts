export const COLS = ['B', 'I', 'N', 'G', 'O'] as const
export type Letter = (typeof COLS)[number]

export const letterOf = (n: number): Letter => COLS[Math.floor((n - 1) / 15)]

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

/**
 * 出た数字のまとめ読みに使う音声ファイル名の並び。列ごとに小さい順。
 * 「出た数字は、全部で12個です」「ビー」「3」「12」…「以上です」
 */
export function readoutClips(drawn: number[]) {
  if (!drawn.length) return []
  const sorted = [...drawn].sort((a, b) => a - b)
  const clips = [`total-${drawn.length}`]
  for (const L of COLS) {
    const nums = sorted.filter((n) => letterOf(n) === L)
    if (nums.length) clips.push(`col-${L}`, ...nums.map((n) => `n-${n}`))
  }
  clips.push('end')
  return clips
}
