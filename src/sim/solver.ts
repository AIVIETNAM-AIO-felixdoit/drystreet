import { footprint, GARDEN_RADIUS, GARDEN_SOAK, POND_DEPTH, POND_RADIUS, WALL_HEIGHT, wallCells } from './defences'
import type { Defence, RunResult, Storm, Terrain } from './types'

export const G = 9.81
export const RAIN_SECONDS = 45 * 60
export const TOTAL_SECONDS = 75 * 60
export const FRAME_SECONDS = 60
/** Water this deep against a wall is above a normal doorstep. */
export const FLOODED = 0.3
export const ROOF = 4 // buildings block flow
export const FILM = 0.002 // films thinner than 2 mm stay put
export const MANNING = 0.04
export const MMH = 1 / 3.6e6

// hf^(7/3) lookup with 1 mm spacing. Calling Math.pow here would dominate the run time.
const LUT = new Float64Array(20002)
for (let i = 0; i < LUT.length; i++) LUT[i] = Math.pow(i / 1000, 7 / 3)
function pow73(h: number) {
  const s = h * 1000
  const i = s | 0
  return i > 20000 ? Math.pow(h, 7 / 3) : LUT[i] + (LUT[i + 1] - LUT[i]) * (s - i)
}

/** For each building, the open cells that touch it (CSR layout). */
export function doorsteps(t: Terrain) {
  const { n, building } = t
  const lists: number[][] = Array.from({ length: t.buildingCount }, () => [])
  for (let j = 1; j < n - 1; j++)
    for (let i = 1; i < n - 1; i++) {
      const c = j * n + i
      if (building[c]) continue
      const w = building[c - 1], e = building[c + 1], u = building[c - n], d = building[c + n]
      if (w) lists[w - 1].push(c)
      if (e && e !== w) lists[e - 1].push(c)
      if (u && u !== w && u !== e) lists[u - 1].push(c)
      if (d && d !== w && d !== e && d !== u) lists[d - 1].push(c)
    }
  const start = new Int32Array(t.buildingCount + 1)
  lists.forEach((l, i) => (start[i + 1] = start[i] + l.length))
  return { start, cells: Int32Array.from(lists.flat()) }
}

/** Ground with buildings and defences built in, and how fast each cell soaks up water (m/s). */
export function prepare(t: Terrain, defences: Defence[], soakOverride?: number) {
  const N = t.n * t.n
  const z = new Float64Array(N)
  const soak = new Float64Array(N)
  for (let c = 0; c < N; c++) {
    z[c] = t.ground[c] + (t.building[c] ? ROOF : 0)
    // Open ground soaks water up, streets have storm drains, roofs shed everything.
    soak[c] = (soakOverride ?? (t.building[c] ? 0 : t.green[c] ? 25 : 12)) * MMH
  }
  for (const d of defences) {
    if (d.kind === 'pond') for (const c of footprint(t, d.x, d.y, POND_RADIUS)) z[c] -= POND_DEPTH
    if (d.kind === 'garden') for (const c of footprint(t, d.x, d.y, GARDEN_RADIUS)) soak[c] = GARDEN_SOAK * MMH
  }
  for (const d of defences) if (d.kind === 'wall') for (const c of wallCells(t, d)) z[c] = Math.max(z[c], t.ground[c] + WALL_HEIGHT)
  return { z, soak }
}

/** Deepest water touching each building. */
export function peakAtDoors(t: Terrain, peak: Float32Array) {
  const { start, cells } = doorsteps(t)
  const out = new Float32Array(t.buildingCount)
  for (let b = 0; b < t.buildingCount; b++)
    for (let k = start[b]; k < start[b + 1]; k++) out[b] = Math.max(out[b], peak[cells[k]])
  return out
}

export interface Options { frames?: boolean; seconds?: number; rainSeconds?: number; manning?: number; soak?: number; closed?: boolean; initial?: Float32Array }

/**
 * 2D shallow water flow with the local inertial scheme of Bates, Horritt and Fewtrell (2010),
 * the formulation used by LISFLOOD-FP. Fluxes live on cell faces, depths in cell centres.
 */
export function simulate(t: Terrain, storm: Storm, defences: Defence[] = [], opt: Options = {}): RunResult {
  const { n, dx } = t
  const N = n * n
  const total = opt.seconds ?? TOTAL_SECONDS
  const rainFor = opt.rainSeconds ?? RAIN_SECONDS
  const n2 = (opt.manning ?? MANNING) ** 2

  const { z, soak } = prepare(t, defences, opt.soak)

  const h = new Float64Array(N)
  if (opt.initial) h.set(opt.initial)
  const qx = new Float64Array(N) // face between c and c + 1
  const qy = new Float64Array(N) // face between c and c + n
  const peak = new Float32Array(N), flux = new Float32Array(N), fluxX = new Float32Array(N), fluxY = new Float32Array(N)
  const frames: Uint16Array[] = []
  // Plain locals: updating object fields in the inner loop boxes every number.
  let rained = 0, fromRiver = 0, soaked = 0, left = 0, stored = 0
  const area = dx * dx

  let time = 0, steps = 0, hmax = 0.1, nextFrame = 0
  for (let c = 0; c < N; c++) if (h[c] > hmax) hmax = h[c]

  const face = (q: number, a: number, b: number, dt: number) => {
    const ea = z[a] + h[a], eb = z[b] + h[b]
    const hf = (ea > eb ? ea : eb) - (z[a] > z[b] ? z[a] : z[b])
    if (hf <= FILM) return 0
    let v = (q - G * hf * dt * (eb - ea) / dx) / (1 + G * dt * n2 * Math.abs(q) / pow73(hf))
    // Keep flow at or below critical, and never take more than a quarter of the donor cell per face.
    const cap = Math.min(hf * Math.sqrt(G * hf), (v > 0 ? h[a] : h[b]) * dx / (4 * dt))
    if (v > cap) v = cap; else if (v < -cap) v = -cap
    return v
  }

  while (time < total - 1e-6) {
    if (opt.frames && time >= nextFrame - 1e-6) { frames.push(snapshot(h)); nextFrame += FRAME_SECONDS }
    let dt = Math.min(4, 0.6 * dx / Math.sqrt(G * hmax), total - time)
    if (opt.frames && nextFrame > time) dt = Math.min(dt, nextFrame - time)
    const rain = time < rainFor ? storm.rain * MMH * dt : 0
    // The river climbs during the rain, then holds.
    const stage = storm.river * Math.min(1, time / rainFor)

    for (let j = 0; j < n; j++)
      for (let i = 0, c = j * n; i < n; i++, c++) {
        if (i < n - 1) qx[c] = face(qx[c], c, c + 1, dt)
        if (j < n - 1) qy[c] = face(qy[c], c, c + n, dt)
      }

    hmax = 0.05
    const k = dt / dx
    for (let j = 0; j < n; j++)
      for (let i = 0, c = j * n; i < n; i++, c++) {
        const w = i ? qx[c - 1] : 0, u = j ? qy[c - n] : 0
        let d = h[c] + k * (w - qx[c] + u - qy[c])
        if (d < 0) d = 0
        if (t.water[c]) {
          fromRiver += stage - d
          d = stage
        } else {
          d += rain
          rained += rain
          const s = Math.min(d, soak[c] * dt)
          d -= s
          soaked += s
          if (!opt.closed && (i === 0 || j === 0 || i === n - 1 || j === n - 1)) {
            const out = d * Math.min(1, k * Math.sqrt(G * d))
            d -= out
            left += out
          }
        }
        h[c] = d
        if (d > hmax) hmax = d
        if (d > peak[c]) peak[c] = d
        const fx = (w + qx[c]) / 2, fy = (u + qy[c]) / 2, f = fx * fx + fy * fy
        if (f > flux[c]) { flux[c] = f; fluxX[c] = fx; fluxY[c] = fy }
      }
    time += dt
    steps++
  }
  if (opt.frames) frames.push(snapshot(h))
  for (let c = 0; c < N; c++) { flux[c] = Math.sqrt(flux[c]); stored += h[c] }
  const balance = { rain: rained * area, river: fromRiver * area, soaked: soaked * area, left: left * area, stored: stored * area }

  const buildingPeak = peakAtDoors(t, peak)
  return { frames, peak, flux, fluxX, fluxY, buildingPeak, steps, balance }
}

function snapshot(h: Float64Array) {
  const f = new Uint16Array(h.length)
  for (let c = 0; c < h.length; c++) f[c] = Math.min(65535, h[c] * 1000)
  return f
}

export const floodedCount = (p: Float32Array) => p.reduce((s, d) => s + (d >= FLOODED ? 1 : 0), 0)
