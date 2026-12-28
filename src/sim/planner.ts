import { cost, footprint, GARDEN_RADIUS, POND_RADIUS } from './defences'
import { FLOODED } from './solver'
import type { Defence, RunResult, Storm, Terrain } from './types'

export type Runner = (storm: Storm, plans: Defence[][], coarse: boolean) => Promise<RunResult[]>

/** Flooded buildings, plus half weight for how deep they are, so partial relief still counts. */
export function harm(p: Float32Array) {
  let s = 0
  for (const d of p) s += (d >= FLOODED ? 1 : 0) + 0.5 * Math.min(1, Math.max(0, (d - 0.1) / 0.9))
  return s
}

/** Sum of a map inside a square window, via an integral image. */
function windowSum(src: Float32Array, n: number, r: number) {
  const I = new Float64Array((n + 1) * (n + 1))
  for (let j = 0; j < n; j++) for (let i = 0, row = 0; i < n; i++) {
    row += src[j * n + i]
    I[(j + 1) * (n + 1) + i + 1] = I[j * (n + 1) + i + 1] + row
  }
  const out = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x0 = Math.max(0, i - r), x1 = Math.min(n, i + r + 1), y0 = Math.max(0, j - r), y1 = Math.min(n, j + r + 1)
    out[j * n + i] = I[y1 * (n + 1) + x1] - I[y0 * (n + 1) + x1] - I[y1 * (n + 1) + x0] + I[y0 * (n + 1) + x0]
  }
  return out
}

function pickSpread(score: Float32Array, n: number, count: number, gap: number, ok: (c: number) => boolean) {
  const order = Array.from(score.keys()).filter((c) => score[c] > 0).sort((a, b) => score[b] - score[a])
  const out: number[] = []
  for (const c of order) {
    if (out.length >= count) break
    const x = c % n, y = (c / n) | 0
    if (x < 6 || y < 6 || x > n - 7 || y > n - 7) continue
    if (out.some((o) => Math.hypot((o % n) - x, ((o / n) | 0) - y) < gap)) continue
    if (ok(c)) out.push(c)
  }
  return out
}

/** Places worth simulating: open land near flooded homes, fast streams of water, and river banks. */
export function candidates(t: Terrain, base: RunResult, per = 7): Defence[] {
  const { n } = t
  const wet = new Float32Array(n * n) // flooded homes
  const seen = new Set<number>()
  for (let c = 0; c < n * n; c++) {
    const b = t.building[c]
    if (b && !seen.has(b) && base.buildingPeak[b - 1] >= FLOODED) { seen.add(b); wet[c] = 1 }
  }
  const r = Math.round(120 / t.dx)
  const homes = windowSum(wet, n, r)
  const depth = windowSum(base.peak.map((d, c) => (t.building[c] || t.water[c] ? 0 : Math.min(d, 2))), n, 4)
  const openEnough = (radius: number) => (c: number) =>
    footprint(t, c % n, (c / n) | 0, radius).length * t.dx * t.dx > 0.6 * Math.PI * radius * radius
  const at = (c: number) => ({ x: c % n, y: (c / n) | 0 })
  const land = homes.map((v, c) => (t.building[c] || t.water[c] || t.road[c] ? 0 : v * (0.05 + depth[c] / 81)))
  const out: Defence[] = [
    ...pickSpread(land, n, per, 12, openEnough(POND_RADIUS)).map((c) => ({ kind: 'pond' as const, ...at(c) })),
    ...pickSpread(land, n, Math.ceil(per / 2), 12, openEnough(GARDEN_RADIUS)).map((c) => ({ kind: 'garden' as const, ...at(c) })),
  ]
  const stream = homes.map((v, c) => (t.building[c] || t.water[c] ? 0 : v * base.flux[c]))
  const half = 60 / t.dx
  for (const c of pickSpread(stream, n, per * 2, 10, () => true)) {
    const { x, y } = at(c)
    const f = Math.hypot(base.fluxX[c], base.fluxY[c]) || 1
    // A wall goes square across the flow.
    const ux = -base.fluxY[c] / f, uy = base.fluxX[c] / f
    const clamp = (v: number) => Math.max(1, Math.min(n - 2, v))
    out.push({ kind: 'wall', ax: clamp(x - ux * half), ay: clamp(y - uy * half), bx: clamp(x + ux * half), by: clamp(y + uy * half) })
  }
  return out
}

/**
 * Greedy search with the simulation in the loop, at two speeds. Every candidate is tried on a
 * 12 m copy of the city. The best two of each round must then prove themselves on the full 6 m grid,
 * on top of everything already chosen, before one joins the plan.
 */
export async function findPlan(
  t: Terrain, storm: Storm, base: RunResult, budget: number, run: Runner,
  keep = 6,
): Promise<Defence[]> {
  let pool = candidates(t, base).map((d) => ({ d, gain: 0 }))
  const plan: Defence[] = []
  let spent = 0, current = harm(base.buildingPeak)
  const value = (p: { d: Defence; gain: number }) => p.gain / cost(p.d, t.dx)
  for (let round = 0; round < 12; round++) {
    const tries = pool.filter((p) => spent + cost(p.d, t.dx) <= budget).slice(0, round ? keep : undefined)
    if (!tries.length) break
    const [now, ...rough] = await run(storm, [plan, ...tries.map((p) => [...plan, p.d])], true)
    tries.forEach((p, k) => (p.gain = harm(now.buildingPeak) - harm(rough[k].buildingPeak)))
    const finalists = tries.filter((p) => p.gain > 0).sort((a, b) => value(b) - value(a)).slice(0, 2)
    if (!finalists.length) break
    const exact = await run(storm, finalists.map((p) => [...plan, p.d]), false)
    const checked = finalists.map((p, k) => ({ p, d: p.d, gain: current - harm(exact[k].buildingPeak) })).sort((a, b) => value(b) - value(a))
    // Anything that fails on the full grid is dropped for good.
    pool = pool.filter((q) => q.gain > 0 && !checked.some((x) => x.p === q && x.gain <= 0.5))
    const best = checked[0]
    if (best.gain <= 0.5) continue
    plan.push(best.d)
    spent += cost(best.d, t.dx)
    current -= best.gain
    pool = pool.filter((q) => q !== best.p).sort((a, b) => value(b) - value(a))
  }
  return plan
}
