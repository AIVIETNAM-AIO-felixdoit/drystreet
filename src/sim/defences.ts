import type { Defence, Terrain } from './types'

export const WALL_HEIGHT = 1.5
export const POND_DEPTH = 2.5
export const POND_RADIUS = 20
export const GARDEN_RADIUS = 24
export const GARDEN_SOAK = 200 // mm/h

// Round planning figures so options can be compared. Not quotes.
const WALL_PER_M = 4000
const POND_PER_M3 = 120
const GARDEN_PER_M2 = 150

export function cost(d: Defence, dx: number): number {
  if (d.kind === 'wall') return Math.hypot(d.ax - d.bx, d.ay - d.by) * dx * WALL_PER_M
  if (d.kind === 'pond') return Math.PI * POND_RADIUS ** 2 * POND_DEPTH * POND_PER_M3
  return Math.PI * GARDEN_RADIUS ** 2 * GARDEN_PER_M2
}

export const totalCost = (ds: Defence[], dx: number) => ds.reduce((s, d) => s + cost(d, dx), 0)

/** Cells covered by a pond or garden: only open land, never buildings, roads or rivers. */
export function footprint(t: Terrain, x: number, y: number, radius: number): number[] {
  const r = radius / t.dx
  const out: number[] = []
  for (let j = Math.max(1, Math.floor(y - r)); j <= Math.min(t.n - 2, Math.ceil(y + r)); j++)
    for (let i = Math.max(1, Math.floor(x - r)); i <= Math.min(t.n - 2, Math.ceil(x + r)); i++) {
      const c = j * t.n + i
      if (Math.hypot(i - x, j - y) <= r && !t.building[c] && !t.water[c] && !t.road[c]) out.push(c)
    }
  return out
}

/** Cells under a wall, stepped so that no diagonal gap lets water through. */
export function wallCells(t: Terrain, d: Extract<Defence, { kind: 'wall' }>): number[] {
  let x = Math.round(d.ax), y = Math.round(d.ay)
  const x1 = Math.round(d.bx), y1 = Math.round(d.by)
  const nx = Math.abs(x1 - x), ny = Math.abs(y1 - y)
  const sx = Math.sign(x1 - x), sy = Math.sign(y1 - y)
  const out: number[] = []
  const add = () => { if (x >= 0 && y >= 0 && x < t.n && y < t.n && !t.water[y * t.n + x]) out.push(y * t.n + x) }
  add()
  for (let ix = 0, iy = 0; ix < nx || iy < ny;) {
    if ((0.5 + ix) * ny < (0.5 + iy) * nx) { x += sx; ix++ } else { y += sy; iy++ }
    add()
  }
  return out
}

/** Half-resolution copy of the city for fast screening. Building ids stay the same. */
export function coarsen(t: Terrain): Terrain {
  const n = t.n >> 1, N = n * n
  const out: Terrain = { n, dx: t.dx * 2, ground: new Float32Array(N), building: new Int32Array(N), buildingCount: t.buildingCount, water: new Uint8Array(N), road: new Uint8Array(N), green: new Uint8Array(N) }
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const c = j * n + i, q = [0, 1, t.n, t.n + 1].map((o) => 2 * j * t.n + 2 * i + o)
    const count = (a: ArrayLike<number>) => q.reduce((s, k) => s + (a[k] ? 1 : 0), 0)
    out.ground[c] = q.reduce((s, k) => s + t.ground[k], 0) / 4
    out.water[c] = count(t.water) >= 2 ? 1 : 0
    out.road[c] = count(t.road) >= 1 ? 1 : 0
    out.green[c] = count(t.green) >= 2 ? 1 : 0
    if (!out.water[c] && !out.road[c] && count(t.building) >= 2) out.building[c] = t.building[q.find((k) => t.building[k])!]
  }
  return out
}
export const shrink = (d: Defence): Defence =>
  d.kind === 'wall' ? { ...d, ax: d.ax / 2 - 0.25, ay: d.ay / 2 - 0.25, bx: d.bx / 2 - 0.25, by: d.by / 2 - 0.25 } : { ...d, x: d.x / 2 - 0.25, y: d.y / 2 - 0.25 }
