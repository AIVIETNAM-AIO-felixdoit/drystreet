import { describe, expect, it } from 'vitest'
import { decode, encode } from '../src/share'
import { coarsen, footprint, POND_RADIUS, shrink, totalCost, wallCells } from '../src/sim/defences'
import { candidates, findPlan } from '../src/sim/planner'
import { floodedCount, simulate } from '../src/sim/solver'
import type { Defence, Terrain } from '../src/sim/types'

function land(n: number, dx: number, z: (x: number, y: number) => number): Terrain {
  const ground = new Float32Array(n * n)
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) ground[j * n + i] = z(i, j)
  return { n, dx, ground, building: new Int32Array(n * n), buildingCount: 0, water: new Uint8Array(n * n), road: new Uint8Array(n * n), green: new Uint8Array(n * n) }
}
const house = (t: Terrain, x: number, y: number) => { t.building[y * t.n + x] = ++t.buildingCount }

describe('solver', () => {
  it('keeps a lake flat over a bumpy bed', () => {
    const t = land(24, 6, (x, y) => Math.sin(x) + Math.cos(y * 1.3))
    const initial = t.ground.map((z) => 4 - z)
    const r = simulate(t, { rain: 0, river: 0 }, [], { initial, closed: true, soak: 0, seconds: 600, frames: true })
    const end = r.frames.at(-1)!
    for (let c = 0; c < end.length; c++) expect(Math.abs(end[c] / 1000 + t.ground[c] - 4)).toBeLessThan(0.002)
  })
  it('accounts for every drop', () => {
    const t = land(40, 6, (x, y) => 0.1 * x + Math.sin(y / 3))
    house(t, 20, 20); t.water[5] = 1
    const { balance: b } = simulate(t, { rain: 100, river: 0.5 }, [{ kind: 'pond', x: 12, y: 12 }], { seconds: 3600 })
    expect(Math.abs(b.rain + b.river - b.soaked - b.left - b.stored) / b.rain).toBeLessThan(1e-9)
  })
  it('matches the textbook depth for steady rain on a slope', () => {
    // Manning: q = h^(5/3) sqrt(S) / n, and at steady state q = rain * distance.
    const S = 0.01, dx = 6, t = land(60, dx, (x) => 60 - x * dx * S)
    const r = simulate(t, { rain: 150, river: 0 }, [], { seconds: 7200, rainSeconds: 7200, soak: 0 })
    const x = 40, q = (150 / 3.6e6) * (x + 0.5) * dx, expected = Math.pow((q * 0.04) / Math.sqrt(S), 0.6)
    expect(r.peak[30 * 60 + x] / expected).toBeGreaterThan(0.95)
    expect(r.peak[30 * 60 + x] / expected).toBeLessThan(1.05)
  })
})

describe('defences', () => {
  it('a wall holds back a rising river', () => {
    const t = land(40, 6, (x) => (x < 10 ? 0 : 0.6))
    for (let j = 0; j < 40; j++) for (let i = 0; i < 5; i++) t.water[j * 40 + i] = 1
    house(t, 25, 20)
    const storm = { rain: 0, river: 1.5 }
    const wall: Defence = { kind: 'wall', ax: 15, ay: 0, bx: 15, by: 39 }
    expect(floodedCount(simulate(t, storm).buildingPeak)).toBe(1)
    expect(floodedCount(simulate(t, storm, [wall]).buildingPeak)).toBe(0)
  })
  it('diagonal walls have no gaps', () => {
    const t = land(40, 6, () => 0)
    const cells = wallCells(t, { kind: 'wall', ax: 3, ay: 4, bx: 30, by: 21 })
    for (let k = 1; k < cells.length; k++) {
      const d = Math.abs((cells[k] % 40) - (cells[k - 1] % 40)) + Math.abs(((cells[k] / 40) | 0) - ((cells[k - 1] / 40) | 0))
      expect(d).toBe(1)
    }
  })
  it('ponds never dig under buildings, roads or rivers', () => {
    const t = land(40, 6, () => 0)
    house(t, 20, 20); t.road[20 * 40 + 21] = 1; t.water[21 * 40 + 20] = 1
    const f = footprint(t, 20, 20, POND_RADIUS)
    for (const c of [20 * 40 + 20, 20 * 40 + 21, 21 * 40 + 20]) expect(f).not.toContain(c)
  })
})

describe('planner', () => {
  it('stays in budget and never returns a plan that floods more', async () => {
    const t = land(48, 6, (x, y) => 0.03 * Math.hypot(x - 24, y - 34))
    for (let y = 26; y < 44; y += 4) { house(t, 21, y); house(t, 27, y) }
    const storm = { rain: 150, river: 0 }, base = simulate(t, storm)
    expect(floodedCount(base.buildingPeak)).toBeGreaterThan(0)
    expect(candidates(t, base).length).toBeGreaterThan(0)
    const plan = await findPlan(t, storm, base, 1e6, async (s, plans, c) => plans.map((d) => (c ? simulate(coarsen(t), s, d.map(shrink)) : simulate(t, s, d))))
    expect(totalCost(plan, t.dx)).toBeLessThanOrEqual(1e6)
    expect(floodedCount(simulate(t, storm, plan).buildingPeak)).toBeLessThanOrEqual(floodedCount(base.buildingPeak))
  }, 60000)
})

describe('share links', () => {
  it('round trip', () => {
    const s = { lat: 15.879, lon: 108.328, name: 'Hội An', storm: { rain: 80, river: 1 }, defences: [{ kind: 'wall', ax: 1, ay: 2, bx: 30, by: 40 }, { kind: 'pond', x: 9, y: 8 }] as Defence[] }
    expect(decode('#' + encode(s))).toEqual(s)
  })
  it('rejects junk', () => {
    expect(decode('#at=999,abc')).toBeNull()
    expect(decode('#at=1,1&plan=w1.2_p-4.9_g999.1')!.defences).toEqual([])
  })
})
