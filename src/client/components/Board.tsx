import { COLS } from '../game'

export default function Board({ drawn }: { drawn: number[] }) {
  const seen = new Set(drawn)
  const last = drawn[drawn.length - 1]
  return (
    <div className="board">
      {COLS.map((L, c) => (
        <div className="brow" key={L}>
          <div className={`bh L-${L}`}>{L}</div>
          {[...Array(15)].map((_, i) => {
            const n = c * 15 + i + 1
            return (
              <div key={n} className={`bc${seen.has(n) ? ` on L-${L}` : ''}${n === last ? ' last' : ''}`}>{n}</div>
            )
          })}
        </div>
      ))}
    </div>
  )
}
