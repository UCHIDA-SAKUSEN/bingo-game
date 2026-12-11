export const COLS = ['B', 'I', 'N', 'G', 'O'] as const
export type Letter = (typeof COLS)[number]

export const letterOf = (n: number): Letter => COLS[Math.floor((n - 1) / 15)]

/** ボタンを押してから数字が決まるまで */
export const SPIN_MS = 7000

/**
 * 回転中に数字が切り替わる間隔。最初は高速、4秒目から減速し、
 * 最後の1秒はじらすようにゆっくりになる。
 */
export function tickInterval(elapsed: number) {
  if (elapsed < 4000) return 55
  if (elapsed < 6000) return 55 + ((elapsed - 4000) / 2000) * 200
  return 255 + ((elapsed - 6000) / 1000) * 350
}

/**
 * 出た数字の読み上げ文。列ごとに小さい順で1文ずつ。
 * 長い1文は環境によって途中で切れるので分けておく。
 */
export function readoutParts(drawn: number[]) {
  if (!drawn.length) return []
  const sorted = [...drawn].sort((a, b) => a - b)
  const parts = [`出た数字は、全部で${drawn.length}個です。`]
  for (const L of COLS) {
    const nums = sorted.filter((n) => letterOf(n) === L)
    if (nums.length) parts.push(`${L}、${nums.join('、')}。`)
  }
  parts.push('以上です。')
  return parts
}
