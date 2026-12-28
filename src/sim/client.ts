import type { Options } from './solver'
import type { Defence, RunResult, Storm, Terrain } from './types'

type Reply = { results: RunResult[]; engine: 'GPU' | 'CPU'; ms: number }

export class SimClient {
  private worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  private waiting = new Map<number, { ok: (r: Reply) => void; fail: (e: Error) => void }>()
  private id = 0
  engine: 'GPU' | 'CPU' | '' = ''
  ms = 0
  spent = 0
  runs = 0
  constructor(private cpu = false) {
    this.worker.onmessage = (e) => {
      this.waiting.get(e.data.id)?.ok(e.data)
      this.waiting.delete(e.data.id)
    }
    this.worker.onerror = (e) => {
      for (const w of this.waiting.values()) w.fail(new Error(e.message))
      this.waiting.clear()
    }
  }
  setTerrain(t: Terrain) {
    const { n, dx, ground, building, buildingCount, water, road, green } = t
    this.worker.postMessage({ terrain: { n, dx, ground, building, buildingCount, water, road, green } })
  }
  async runMany(storm: Storm, plans: Defence[][], coarse = false, opt: Options = {}): Promise<RunResult[]> {
    const id = ++this.id
    const r = await new Promise<Reply>((ok, fail) => {
      this.waiting.set(id, { ok, fail })
      this.worker.postMessage({ id, storm, plans, opt, coarse, cpu: this.cpu })
    })
    this.engine = r.engine
    this.runs += plans.length
    this.spent += r.ms
    if (plans.length === 1) this.ms = r.ms
    return r.results
  }
  async run(storm: Storm, defences: Defence[], opt: Options = {}): Promise<RunResult> {
    return (await this.runMany(storm, [defences], false, opt))[0]
  }
}
