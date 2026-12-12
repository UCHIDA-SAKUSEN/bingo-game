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
/** 出た数字のまとめ読みの声。tools/voice/generate.py の READOUT_VOICES とそろえること(ずんだもんは接頭辞なし) */
export const READOUT_VOICES = ['', 'metan/', 'kurono/', 'kenzaki/']

/** 読み上げ中に画面に出すもの */
export type ReadItem =
  | { kind: 'total'; count: number }
  | { kind: 'col'; letter: string }
  | { kind: 'num'; n: number }
  | { kind: 'end' }

/**
 * 出た数字のまとめ読み。「全部で12個です」「ビー」「3」「12」…「以上です」の順に、
 * 再生する音声(voice: 声の接頭辞)と、そのとき画面に出すものを返す
 */
/** まとめ読みで、数字を読んだあとに空ける時間(秒)。数字の区切りを聞き取りやすくする */
export const READOUT_NUM_GAP = 0.3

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
