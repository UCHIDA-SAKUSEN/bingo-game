import { COLS } from '../game'

/** 出た数字の電光掲示板。出た数字のランプが列の色で点き、いちばん新しいランプは脈打つ */
/** reading: 読み上げ中の数字(その数字のランプ)か列の文字(その列)を目立たせる */
export default function Board({ drawn, reading }: { drawn: number[]; reading?: number | string }) {
  // 出た順番。パネルを開いたとき、この順にランプが灯る
  const order = new Map(drawn.map((n, i) => [n, i]))
  const last = drawn[drawn.length - 1]
  return (
    <div className="board" role="table" aria-label="出た数字の一覧">
      {COLS.map((L, c) => (
        <div className={`brow L-${L}${reading === L ? ' reading' : ''}`} role="row" key={L}>
          <div className="bh" role="rowheader">{L}</div>
          {[...Array(15)].map((_, i) => {
            const n = c * 15 + i + 1
            const on = order.has(n)
            return (
              <div key={n} role="cell" aria-label={on ? `${n} 出た` : `${n}`}
                style={on ? ({ '--k': order.get(n) } as React.CSSProperties) : undefined}
                className={`lamp${on ? ' on' : ''}${n === last ? ' last' : ''}${n === reading ? ' reading' : ''}`}>{n}</div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
