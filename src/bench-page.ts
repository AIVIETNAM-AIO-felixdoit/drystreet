import { browserIo } from './data/browser-io'
import { type City, loadCity } from './data/city'
import { PLACES } from './places'
import { SimClient } from './sim/client'
import { cost } from './sim/defences'
import { candidates, findPlan } from './sim/planner'
import { floodedCount } from './sim/solver'
import type { Defence, RunResult } from './sim/types'

/** Runs in a real browser so it measures the same GPU solver the app uses. Driven by scripts/bench.ts. */
const BUDGET = 3e6
const load = (i: number) => loadCity(browserIo, PLACES[i].lat, PLACES[i].lon, PLACES[i].name)

function rng(seed: number) { return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32) }

function fillBudget(list: Defence[], dx: number) {
  const plan: Defence[] = []
  let spent = 0
  for (const d of list) if (spent + cost(d, dx) <= BUDGET) { plan.push(d); spent += cost(d, dx) }
  return plan
}

/** What people tend to do first: dig ponds at the deepest open spots. */
function deepest(city: City, base: RunResult) {
  const { n } = city
  const order = Array.from(base.peak.keys()).filter((c) => !city.building[c] && !city.water[c] && !city.road[c]).sort((a, b) => base.peak[b] - base.peak[a])
  const out: Defence[] = []
  for (const c of order) {
    const x = c % n, y = (c / n) | 0
    if (x < 6 || y < 6 || x > n - 7 || y > n - 7 || out.some((d) => d.kind === 'pond' && Math.hypot(d.x - x, d.y - y) < 10)) continue
    out.push({ kind: 'pond', x, y })
    if (out.length > 9) break
  }
  return fillBudget(out, city.dx)
}

const api = {
  async compare(i: number) {
    const city = await load(i), gpu = new SimClient(), storm = PLACES[i].storm
    gpu.setTerrain(city)
    const base = await gpu.run(storm, [])
    const firstMs = gpu.ms
    const score = async (d: Defence[]) => floodedCount((await gpu.run(storm, d)).buildingPeak)
    const before = floodedCount(base.buildingPeak)
    const pool = candidates(city, base), rand = rng(7), random: number[] = []
    for (let k = 0; k < 5; k++) random.push(await score(fillBudget(pool.map((d) => ({ d, r: rand() })).sort((a, b) => a.r - b.r).map((p) => p.d), city.dx)))
    const deep = await score(deepest(city, base))
    const t0 = performance.now(), r0 = gpu.runs
    const plan = await findPlan(city, storm, base, BUDGET, (s, d, c) => gpu.runMany(s, d, c))
    return { city: city.name, buildings: city.buildingCount, before, random, deepest: deep, search: await score(plan), plan: plan.map((d) => d.kind).join(' '), searchSeconds: (performance.now() - t0) / 1000, searchRuns: gpu.runs - r0, engine: gpu.engine, msPerStorm: firstMs, steps: base.steps }
  },
  async agree(i: number) {
    const city = await load(i), storm = PLACES[i].storm, gpu = new SimClient(), cpu = new SimClient(true)
    gpu.setTerrain(city); cpu.setTerrain(city)
    const [a, b] = await Promise.all([gpu.run(storm, [], { seconds: 1200 }), cpu.run(storm, [], { seconds: 1200 })])
    let sum = 0, wet = 0, worst = 0
    for (let c = 0; c < a.peak.length; c++) if (b.peak[c] > 0.05 && !city.water[c]) { const e = Math.abs(a.peak[c] - b.peak[c]); sum += e * e; wet++; worst = Math.max(worst, e) }
    return { city: city.name, engine: gpu.engine, rmseMetres: Math.sqrt(sum / wet), worst, wetCells: wet, floodedGpu: floodedCount(a.buildingPeak), floodedCpu: floodedCount(b.buildingPeak), gpuMs: gpu.ms, cpuMs: cpu.ms }
  },
}
Object.assign(window, { bench: api })
