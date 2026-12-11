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
