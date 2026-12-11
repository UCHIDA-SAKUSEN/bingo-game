// 紙吹雪とメダルのシャワー(全画面キャンバス)
type P = { x: number; y: number; vx: number; vy: number; r: number; vr: number; s: number; c: string; coin: boolean }

let canvas: HTMLCanvasElement | null = null
let parts: P[] = []
let running = false

const reduce = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function burst(kind: 'confetti' | 'coins', amount = kind === 'coins' ? 70 : 160) {
  if (reduce()) return
  if (!canvas) {
    canvas = document.createElement('canvas')
    canvas.className = 'fx'
    document.body.appendChild(canvas)
  }
  const W = (canvas.width = innerWidth)
  const H = (canvas.height = innerHeight)
  const cols = ['#ff2d55', '#ffd60a', '#30d158', '#0a84ff', '#bf5af2', '#ffffff']
  for (let i = 0; i < amount; i++) {
    const coin = kind === 'coins'
    parts.push({
      x: coin ? Math.random() * W : W / 2 + (Math.random() - 0.5) * W * 0.4,
      y: coin ? -20 - Math.random() * H * 0.6 : H * 0.5,
      vx: coin ? (Math.random() - 0.5) * 3 : (Math.random() - 0.5) * 16,
      vy: coin ? Math.random() * 3 : -Math.random() * 18 - 5,
      r: Math.random() * 6.28,
      vr: (Math.random() - 0.5) * 0.35,
      s: coin ? 14 + Math.random() * 8 : 7 + Math.random() * 7,
      c: cols[(Math.random() * cols.length) | 0],
      coin,
    })
  }
  if (!running) {
    running = true
    requestAnimationFrame(loop)
  }
}

function loop() {
  const cv = canvas!
  const x = cv.getContext('2d')!
  x.clearRect(0, 0, cv.width, cv.height)
  parts = parts.filter((p) => p.y < cv.height + 40)
  for (const p of parts) {
    p.vy += p.coin ? 0.25 : 0.45
    p.vx *= 0.99
    p.x += p.vx
    p.y += p.vy
    p.r += p.vr
    x.save()
    x.translate(p.x, p.y)
    if (p.coin) {
      // くるくる回るメダル
      x.scale(Math.cos(p.r * 2), 1)
      x.fillStyle = '#ffcc00'
      x.beginPath()
      x.arc(0, 0, p.s / 2, 0, 6.29)
      x.fill()
      x.strokeStyle = '#b8860b'
      x.lineWidth = 2
      x.stroke()
      x.fillStyle = '#fff6b0'
      x.beginPath()
      x.arc(-p.s * 0.12, -p.s * 0.12, p.s * 0.18, 0, 6.29)
      x.fill()
    } else {
      x.rotate(p.r)
      x.fillStyle = p.c
      x.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2)
    }
    x.restore()
  }
  if (parts.length) requestAnimationFrame(loop)
  else {
    running = false
    x.clearRect(0, 0, cv.width, cv.height)
  }
}
