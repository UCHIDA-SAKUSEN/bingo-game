// ビンゴの抽選と読み上げの仕様。`npm test` で実行する(Node の標準テストランナー + tsx)
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  COLS,
  READOUT_NUM_GAP,
  STOP_MS,
  TOTAL,
  decoy,
  drawNext,
  letterOf,
  readoutClips,
  remaining,
  sanitizeDrawn,
  tickInterval,
} from './game'

/** 再現できる疑似乱数(テストの結果が毎回同じになるように) */
function seeded(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/** 全部出るまで抽選を続け、出た順を返す */
function playAll(rand: () => number) {
  const drawn: number[] = []
  for (;;) {
    const n = drawNext(drawn, rand)
    if (n === undefined) return drawn
    drawn.push(n)
  }
}

describe('抽選: 一度出た数字は二度と出ない', () => {
  it('1回のゲームで 1〜75 がちょうど1回ずつ出て、75回で終わる', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const drawn = playAll(seeded(seed))
      assert.equal(drawn.length, TOTAL)
      assert.equal(new Set(drawn).size, TOTAL, `seed ${seed} で重複`)
      assert.deepEqual([...drawn].sort((a, b) => a - b), remaining([]))
    }
  })

  it('乱数が端の値(0 や 1 に限りなく近い値)を返しても、範囲外や重複にならない', () => {
    for (const r of [0, 0.999999999, 1 - Number.EPSILON]) {
      const drawn = playAll(() => r)
      assert.equal(new Set(drawn).size, TOTAL)
      assert.ok(drawn.every((n) => n >= 1 && n <= TOTAL))
    }
  })

  it('全部出たあとは undefined を返す(76個目は出ない)', () => {
    assert.equal(drawNext(remaining([])), undefined)
  })

  it('出ていない数字が1つだけなら、必ずそれが出る', () => {
    const drawn = remaining([]).filter((n) => n !== 42)
    for (let i = 0; i < 20; i++) assert.equal(drawNext(drawn, seeded(i)), 42)
  })

  it('まだ出ていない数字の中から、ほぼ等しい確率で選ぶ', () => {
    const drawn = [1, 2, 3, 4, 5]
    const count = new Map<number, number>()
    const rand = seeded(7)
    const trials = 70_000
    for (let i = 0; i < trials; i++) {
      const n = drawNext(drawn, rand)!
      count.set(n, (count.get(n) ?? 0) + 1)
    }
    assert.equal(count.size, TOTAL - drawn.length)
    for (const d of drawn) assert.equal(count.has(d), false, `出た数字 ${d} がまた出た`)
    const expected = trials / count.size // 1000
    for (const [n, c] of count) assert.ok(Math.abs(c - expected) < expected * 0.2, `${n} が ${c} 回(偏りすぎ)`)
  })

  it('「1つ戻す」で取り消した数字は、また出る可能性がある', () => {
    const drawn = remaining([]).filter((n) => n !== 10 && n !== 20)
    const got = new Set<number>()
    const rand = seeded(3)
    for (let i = 0; i < 50; i++) got.add(drawNext(drawn, rand)!)
    assert.deepEqual([...got].sort((a, b) => a - b), [10, 20])
  })
})

describe('回っている間に見せる数字', () => {
  it('止まる直前(avoid)は、本命の数字を映さない', () => {
    const rest = [3, 7, 9]
    for (let i = 0; i < 100; i++) assert.notEqual(decoy(rest, 7, true, seeded(i)), 7)
  })

  it('残りが本命1つだけなら、本命を映すしかない', () => {
    assert.equal(decoy([7], 7, true), 7)
  })

  it('映すのはまだ出ていない数字だけ', () => {
    const rest = [11, 22, 33]
    for (let i = 0; i < 100; i++) assert.ok(rest.includes(decoy(rest, 22, false, seeded(i))))
  })
})

describe('保存データの読み込み', () => {
  it('重複・範囲外・整数でない値を取り除き、出た順は保つ', () => {
    assert.deepEqual(sanitizeDrawn([5, 3, 5, 0, 76, 2.5, '4', null, 75, 1, 3]), [5, 3, 75, 1])
  })

  it('配列でなければ空にする', () => {
    assert.deepEqual(sanitizeDrawn(undefined), [])
    assert.deepEqual(sanitizeDrawn({ 0: 1 }), [])
  })

  it('壊れたデータから続けても、重複せずに最後まで出せる', () => {
    const drawn = sanitizeDrawn([1, 1, 2, 2, 99, -1])
    const rand = seeded(11)
    for (;;) {
      const n = drawNext(drawn, rand)
      if (n === undefined) break
      drawn.push(n)
    }
    assert.equal(new Set(drawn).size, TOTAL)
  })
})

describe('列の文字', () => {
  it('B:1-15 I:16-30 N:31-45 G:46-60 O:61-75', () => {
    const edges: [number, string][] = [[1, 'B'], [15, 'B'], [16, 'I'], [30, 'I'], [31, 'N'], [45, 'N'], [46, 'G'], [60, 'G'], [61, 'O'], [75, 'O']]
    for (const [n, L] of edges) assert.equal(letterOf(n), L)
  })
})

describe('STOP 後の減速', () => {
  it('間隔はだんだん長くなり、3秒の間に収まる', () => {
    let prev = 0
    for (let t = 0; t < STOP_MS; t += 50) {
      const d = tickInterval(t)
      assert.ok(d >= prev, `${t}ms で速くなった`)
      prev = d
    }
    assert.ok(tickInterval(0) >= 50 && tickInterval(STOP_MS - 1) <= 600)
  })
})

describe('出た数字のまとめ読み', () => {
  it('何も出ていなければ読まない', () => {
    assert.deepEqual(readoutClips([]), [])
  })

  it('個数 → 列ごとに小さい順 → 以上です、の順。出ていない列は飛ばす', () => {
    const list = readoutClips([62, 3, 47, 15, 61])
    assert.deepEqual(
      list.map((x) => x.clip),
      ['total-5', 'col-B', 'n-3', 'n-15', 'col-G', 'n-47', 'col-O', 'n-61', 'n-62', 'end'],
    )
  })

  it('数字のあとにだけ間を空ける', () => {
    for (const x of readoutClips([1, 20])) assert.equal(x.gap, x.item.kind === 'num' ? READOUT_NUM_GAP : undefined)
  })

  it('声を選ぶと、すべての音声がその声になる', () => {
    assert.ok(readoutClips([5, 70], 'metan/').every((x) => x.clip.startsWith('metan/')))
  })

  it('75個すべて出ていても、それぞれ1回ずつ読む', () => {
    const nums = readoutClips(remaining([])).filter((x) => x.item.kind === 'num')
    assert.equal(nums.length, TOTAL)
    assert.equal(readoutClips(remaining([])).filter((x) => x.item.kind === 'col').length, COLS.length)
  })
})
