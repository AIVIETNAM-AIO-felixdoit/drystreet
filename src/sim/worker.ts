import { coarsen, shrink } from './defences'
import { GpuSolver } from './gpu'
import { RAIN_SECONDS, simulate } from './solver'
import type { Defence, Terrain } from './types'

let gpu: GpuSolver | null | undefined
let fine: Terrain, coarse: Terrain
self.onmessage = (e: MessageEvent) => {
  const m = e.data
  if (m.terrain) { fine = m.terrain; coarse = coarsen(fine); return }
  if (gpu === undefined) gpu = m.cpu ? null : GpuSolver.create()
  const t0 = performance.now()
  const terrain = m.coarse ? coarse : fine
  const plans: Defence[][] = m.coarse ? m.plans.map((p: Defence[]) => p.map(shrink)) : m.plans
  // Screening stops five minutes after the rain, by which time nearly every peak has passed.
  const opt = m.coarse ? { ...m.opt, seconds: RAIN_SECONDS + 300 } : m.opt
  const engine = m.cpu || !gpu ? 'CPU' : 'GPU'
  const results = engine === 'GPU' ? gpu!.simulate(terrain, m.storm, plans, opt) : plans.map((p) => simulate(terrain, m.storm, p, opt))
  self.postMessage({ id: m.id, results, engine, ms: performance.now() - t0 }, { transfer: results.flatMap((r) => r.frames.map((f) => f.buffer)) })
}
