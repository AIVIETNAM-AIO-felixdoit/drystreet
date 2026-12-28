import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { browserIo } from './data/browser-io'
import { type City, loadCity, toLonLat } from './data/city'
import { PLACES } from './places'
import { decode, encode } from './share'
import { SimClient } from './sim/client'
import { cost, totalCost } from './sim/defences'
import { findPlan } from './sim/planner'
import { doorsteps, FLOODED, floodedCount, FRAME_SECONDS, RAIN_SECONDS } from './sim/solver'
import type { Defence, RunResult, Storm } from './sim/types'
import { CityView } from './view/CityView'

type Tool = Defence['kind'] | null
const RAIN_FRAMES = RAIN_SECONDS / FRAME_SECONDS
const LABEL = { wall: 'Flood wall', pond: 'Holding pond', garden: 'Rain garden' }
const HINT = { wall: 'Click two points on the map. 1.5 m high.', pond: 'Click open land. 40 m wide, 2.5 m deep.', garden: 'Click open land. 48 m wide, soaks up 200 mm an hour.' }
const money = (v: number) => (v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v / 1e3)}k`)
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Flooded buildings in every frame, for the timeline. */
function curve(city: City, frames: Uint16Array[]) {
  const { start, cells } = doorsteps(city), mm = FLOODED * 1000
  return frames.map((f) => {
    let k = 0
    for (let b = 0; b < city.buildingCount; b++) for (let q = start[b]; q < start[b + 1]; q++) if (f[cells[q]] >= mm) { k++; break }
    return k
  })
}

export function App() {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<CityView | null>(null)
  const sim = useRef<SimClient | null>(null)
  const [city, setCity] = useState<City | null>(null)
  const [storm, setStorm] = useState<Storm>(PLACES[0].storm)
  const [defences, setDefences] = useState<Defence[]>([])
  const [base, setBase] = useState<RunResult | null>(null)
  const [plan, setPlan] = useState<RunResult | null>(null)
  const [tool, setTool] = useState<Tool>(null)
  const [first, setFirst] = useState<[number, number] | null>(null)
  const [budget, setBudget] = useState(3)
  const [busy, setBusy] = useState('Loading Hội An')
  const [error, setError] = useState('')
  const [search, setSearch] = useState<{ tried: number } | null>(null)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [split, setSplit] = useState(0.5)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<{ name: string; where: string; lat: number; lon: number }[]>([])
  const [toast, setToast] = useState('')
  const [tour, setTour] = useState('')
  const [webgl, setWebgl] = useState(true)
  const job = useRef(0)
  const touring = useRef(false)
  const timeRef = useRef(0)
  const live = useRef({ city, storm, defences, base, budget })
  live.current = { city, storm, defences, base, budget }

  const seek = useCallback((t: number) => { timeRef.current = t; setTime(t) }, [])

  const runBase = useCallback(async (c: City, s: Storm, ds: Defence[]) => {
    const id = ++job.current
    setBusy('Running the storm')
    const b = await sim.current!.run(s, [], { frames: true })
    const p = ds.length ? await sim.current!.run(s, ds, { frames: true }) : null
    if (id !== job.current) return null
    setBase(b); setPlan(p)
    view.current?.setRuns(b.frames, p?.frames ?? null)
    view.current?.setDefences(ds)
    setBusy('')
    return b
  }, [])

  const open = useCallback(async (p: { lat: number; lon: number; name: string; storm: Storm; defences?: Defence[] }) => {
    const id = ++job.current
    setError(''); setHits([]); setTool(null); setFirst(null); setPlaying(false); setSearch(null)
    setBusy(`Loading ${p.name}`)
    try {
      const c = await loadCity(browserIo, p.lat, p.lon, p.name)
      if (id !== job.current) return null
      const ds = p.defences ?? []
      setCity(c); setBase(null); setPlan(null); setDefences(ds); setStorm(p.storm); setQuery('')
      view.current?.setCity(c)
      sim.current!.setTerrain(c)
      seek(0)
      const b = await runBase(c, p.storm, ds)
      if (b) setPlaying(true)
      return b && c
    } catch (e) {
      if (id === job.current) { setBusy(''); setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Map data did not load. Check your connection and try again.') }
      return null
    }
  }, [runBase, seek])

  useEffect(() => {
    try { view.current = new CityView(host.current!) } catch { setWebgl(false); setBusy(''); return }
    sim.current = new SimClient()
    if (import.meta.env.DEV) Object.assign(window, { view: view.current })
    const shared = decode(location.hash)
    open(shared ?? PLACES[0])
    return () => view.current?.dispose()
  }, [open])

  // Playback: the 75 minute event plays in about 15 seconds.
  useEffect(() => {
    if (!playing || !base) return
    let raf = 0, last = performance.now()
    const end = base.frames.length - 1
    const tick = (now: number) => {
      const t = Math.min(end, timeRef.current + (Math.max(0, now - last) / 1000) * 5) // the first frame can predate the effect
      last = now
      seek(t)
      if (t >= end) setPlaying(false)
      else raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, base, seek])
  useEffect(() => { view.current?.setTime(time, playing && time < RAIN_FRAMES && storm.rain > 0) }, [time, playing, base, plan, storm.rain])
  useEffect(() => {
    const f = () => view.current?.setSplit(plan ? split : 0)
    f()
    addEventListener('resize', f)
    return () => removeEventListener('resize', f)
  }, [split, plan])

  useEffect(() => { if (view.current) view.current.saveGpu = !!busy && !!base }, [busy, base])

  const applyDefences = useCallback(async (ds: Defence[]) => {
    const { city: c, storm: s, base: b } = live.current
    if (!c || !b) return
    const id = ++job.current
    setDefences(ds)
    view.current?.setDefences(ds)
    if (!ds.length) { setPlan(null); view.current?.setRuns(b.frames, null); setBusy(''); return }
    setBusy('Running the storm again')
    const p = await sim.current!.run(s, ds, { frames: true })
    if (id !== job.current) return
    setPlan(p)
    view.current?.setRuns(b.frames, p.frames)
    if (timeRef.current < 5) seek(RAIN_FRAMES)
    setBusy('')
  }, [seek])

  // Storm sliders re-run after a short pause.
  const stormTimer = useRef(0)
  const changeStorm = (s: Storm) => {
    setStorm(s)
    clearTimeout(stormTimer.current)
    stormTimer.current = window.setTimeout(() => { const c = live.current.city; if (c) runBase(c, s, live.current.defences) }, 350)
  }

  const findBest = useCallback(async () => {
    const { city: c, storm: s, base: b, budget: m } = live.current
    if (!c || !b) return
    const id = ++job.current
    setTool(null); setPlaying(false); setBusy('Searching for the best plan')
    seek(RAIN_FRAMES)
    let tried = 0
    setSearch({ tried: 0 })
    const found = await findPlan(c, s, b, m * 1e6, async (st, plans, coarse) => {
      if (id !== job.current) throw new Error('stale')
      view.current?.setGhosts([...new Set(plans.flat())])
      setSearch({ tried: (tried += plans.length) })
      const r = await sim.current!.runMany(st, plans, coarse)
      return r
    }).catch(() => null)
    view.current?.setGhosts([])
    if (id !== job.current || !found) return
    if (!found.length) { setBusy(''); setToast('Nothing within this budget helped. Try a bigger budget or a different storm.'); return }
    await applyDefences(found)
    view.current?.flyToPlan(found)
  }, [applyDefences, seek])

  // Map clicks
  useEffect(() => {
    const v = view.current
    if (!v) return
    v.hoverOn = !!tool
    const make = (x: number, y: number): Defence | null => (tool === 'wall' ? (first ? { kind: 'wall', ax: first[0], ay: first[1], bx: x, by: y } : { kind: 'wall', ax: x, ay: y, bx: x, by: y }) : tool ? { kind: tool, x, y } : null)
    v.onHover = (x, y) => { const d = make(x, y); v.setGhosts(d ? [d] : []) }
    v.onPick = (x, y) => {
      if (!tool) return
      if (tool === 'wall' && !first) { setFirst([x, y]); return }
      const d = make(x, y)
      v.setGhosts([]); setFirst(null)
      if (d) applyDefences([...live.current.defences, d])
    }
    if (!tool) v.setGhosts([])
  }, [tool, first, applyDefences])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { setTool(null); setFirst(null); setHits([]) } }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])
  useEffect(() => { if (toast) { const t = setTimeout(() => setToast(''), 5000); return () => clearTimeout(t) } }, [toast])

  const find = async (e: React.FormEvent) => {
    e.preventDefault()
    if (query.trim().length < 2) return
    setError('')
    try {
      const r = await fetch(`https://photon.komoot.io/api/?limit=5&q=${encodeURIComponent(query.trim())}`)
      const j = await r.json()
      const list = j.features.map((f: any) => ({ name: f.properties.name ?? query, where: [f.properties.city, f.properties.state, f.properties.country].filter(Boolean).join(', '), lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))
      setHits(list)
      if (!list.length) setError(`No place called "${query}". Try a town or street name.`)
    } catch { setError('Place search is not responding. Pick a place from the list below, or try again.') }
  }

  const share = async () => {
    if (!city) return
    const url = `${location.origin}${location.pathname}#${encode({ ...city, storm, defences })}`
    history.replaceState(null, '', url)
    try { await navigator.clipboard.writeText(url); setToast('Link copied. It opens this place, storm and plan.') } catch { setToast('The link is in your address bar.') }
  }
  const exportGeo = () => {
    if (!city) return
    const features = defences.map((d) => ({
      type: 'Feature', properties: { type: LABEL[d.kind], estimated_cost_usd: Math.round(cost(d, city.dx)) },
      geometry: d.kind === 'wall' ? { type: 'LineString', coordinates: [toLonLat(city, d.ax, d.ay), toLonLat(city, d.bx, d.by)] } : { type: 'Point', coordinates: toLonLat(city, d.x, d.y) },
    }))
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ type: 'FeatureCollection', features }, null, 2)], { type: 'application/geo+json' }))
    a.download = 'drystreet-plan.geojson'
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  const demo = async () => {
    if (touring.current) { touring.current = false; setTour(''); return }
    touring.current = true
    const on = () => touring.current
    const say = (s: string) => on() && setTour(s)
    say('This is Hội An, a riverside old town in central Vietnam.')
    const c = await open(PLACES[0])
    if (!c || !on()) { touring.current = false; return setTour('') }
    say('80 mm of rain an hour, and the river climbs one metre. Buildings turn red when water at the wall passes 30 cm.')
    await wait(10000); if (!on()) return
    say('Now it searches: every orange shape is tested in its own storm, all at once on your graphics card.')
    await findBest(); if (!on()) return
    say('Left of the line: no defences. Right: the plan it found. Green buildings are the ones it keeps dry.')
    for (let k = 0; k <= 120 && on(); k++) { setSplit(0.5 + 0.35 * Math.sin((k / 120) * Math.PI * 2)); await wait(50) }
    if (!on()) return
    say('Your turn. Search for your own town, or add a wall by hand.')
    await wait(6000)
    touring.current = false
    setTour('')
  }

  const curves = useMemo(() => city && base && { base: curve(city, base.frames), plan: plan && curve(city, plan.frames) }, [city, base, plan])
  const before = base ? floodedCount(base.buildingPeak) : 0
  const after = plan ? floodedCount(plan.buildingPeak) : before
  const worse = useMemo(() => (base && plan ? plan.buildingPeak.reduce((s, d, b) => s + (d >= FLOODED && base.buildingPeak[b] < FLOODED ? 1 : 0), 0) : 0), [base, plan])
  const spent = city ? totalCost(defences, city.dx) : 0
  const idle = !!base && !busy

  if (!webgl) return <main className="nogl"><h1>DryStreet needs WebGL 2</h1><p>Turn on hardware acceleration in your browser settings, or open this page in a current version of Chrome, Edge, Firefox or Safari.</p></main>

  return (
    <div className="app">
      <aside>
        <header>
          <h1>DryStreet</h1>
          <p>Test flood defences on real streets before anyone pours concrete.</p>
          <button className="demo" onClick={demo}>{tour ? 'Stop the demo' : 'Watch the demo'}</button>
        </header>

        <section aria-labelledby="s1">
          <h2 id="s1">Place</h2>
          <form onSubmit={find} role="search">
            <input aria-label="Search for a town or street" placeholder="Any town or street" value={query} onChange={(e) => setQuery(e.target.value)} />
            <button>Search</button>
          </form>
          {hits.length > 0 && <ul className="hits">{hits.map((h, i) => <li key={i}><button onClick={() => open({ ...h, storm })}><b>{h.name}</b><span>{h.where}</span></button></li>)}</ul>}
          {error && <p className="error" role="alert">{error}</p>}
          <ul className="places">{PLACES.map((p) => (
            <li key={p.name}><button aria-current={city?.name === p.name} onClick={() => open(p)}><b>{p.name}</b><span>{p.note}</span></button></li>
          ))}</ul>
        </section>

        <section aria-labelledby="s2">
          <h2 id="s2">Storm</h2>
          <label>Rain<output>{storm.rain} mm/h</output>
            <input type="range" min={0} max={200} step={10} value={storm.rain} disabled={!city} onChange={(e) => changeStorm({ ...storm, rain: +e.target.value })} /></label>
          <label>River or sea rises by<output>{storm.river.toFixed(1)} m</output>
            <input type="range" min={0} max={4} step={0.5} value={storm.river} disabled={!city} onChange={(e) => changeStorm({ ...storm, river: +e.target.value })} /></label>
        </section>

        <section aria-labelledby="s3">
          <h2 id="s3">Defences</h2>
          <label>Budget<output>${budget}M</output>
            <input type="range" min={1} max={10} step={1} value={budget} onChange={(e) => setBudget(+e.target.value)} /></label>
          <button className="primary" disabled={!idle || !before} onClick={findBest}>Find the best plan</button>
          <p className="or">or place them yourself</p>
          <div className="tools">{(['wall', 'pond', 'garden'] as const).map((k) => (
            <button key={k} aria-pressed={tool === k} disabled={!base} onClick={() => { setTool(tool === k ? null : k); setFirst(null) }}>{LABEL[k]}</button>
          ))}</div>
          {tool && <p className="hint">{tool === 'wall' && first ? 'Now click where the wall ends.' : HINT[tool]}</p>}
          {defences.length > 0 && city && <>
            <ul className="plan">{defences.map((d, i) => (
              <li key={i}>
                <button className="go" onClick={() => view.current?.flyToCell(d.kind === 'wall' ? (d.ax + d.bx) / 2 : d.x, d.kind === 'wall' ? (d.ay + d.by) / 2 : d.y, 380)}>{LABEL[d.kind]}<span>{money(cost(d, city.dx))}</span></button>
                <button aria-label={`Remove ${LABEL[d.kind]} ${i + 1}`} onClick={() => applyDefences(defences.filter((_, k) => k !== i))}>×</button>
              </li>))}</ul>
            <div className="row"><button onClick={share}>Copy link</button><button onClick={exportGeo}>Export GeoJSON</button><button onClick={() => applyDefences([])}>Clear</button></div>
          </>}
        </section>

        <footer>
          {city && <p>Elevation: {city.source}. {city.buildingCount.toLocaleString('en')} building outlines from OpenStreetMap.{city.buildingCount < 60 && ' Few buildings are mapped here, so counts will be low.'}</p>}
          <p>Compares options. It is not a flood forecast: it knows nothing about sewers, and elevation is coarse in many countries.</p>
          <p>© OpenStreetMap contributors, OpenMapTiles, OpenFreeMap, Mapzen terrain tiles, Photon.</p>
        </footer>
      </aside>

      <main>
        <div className="stage" ref={host} role="img" aria-label={city ? `3D model of ${city.name}. ${after} buildings flooded.` : '3D city model'} data-tool={tool ?? undefined} />

        {base && city && <div className="score" aria-live="polite">
          {plan ? <>
            <div><strong className="was">{before.toLocaleString('en')}</strong><span>flooded with no defences</span></div>
            <div><strong>{after.toLocaleString('en')}</strong><span>with this plan</span></div>
            <p>{after < before ? <><b>{(before - after).toLocaleString('en')} fewer</b> for {money(spent)}</> : after > before ? <b>This plan makes it worse</b> : <>No change for {money(spent)}</>}{worse > 0 && `, though ${worse} newly flood`}{after < before && <em>Green on the map: kept dry</em>}</p>
          </> : <div><strong>{before.toLocaleString('en')}</strong><span>buildings flood in this storm</span></div>}
        </div>}

        {plan && <div className="split" style={{ left: `${split * 100}%` }}>
          <span className="l">No defences</span><span className="r">With plan</span>
          <input type="range" aria-label="Compare without and with the plan" min={0} max={1} step={0.01} value={split} onChange={(e) => setSplit(+e.target.value)} />
          <i onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
          }} onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            const r = host.current!.getBoundingClientRect()
            setSplit(Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width)))
          }} />
        </div>}

        {(busy || tour) && <div className="status" role="status">
          {tour && <p>{tour}</p>}
          {busy && <p className="busy">{busy}{search && busy.startsWith('Search') ? `: storm ${search.tried}` : ''}</p>}
        </div>}
        {toast && <div className="toast" role="status">{toast}</div>}

        {curves && base && <Timeline curves={curves} time={time} playing={playing} onSeek={(t) => { setPlaying(false); seek(t) }}
          onPlay={() => { if (!playing && time >= base.frames.length - 1.01) seek(0); setPlaying(!playing) }}
          engine={sim.current ? `${base.steps.toLocaleString('en')} steps, ${(sim.current.ms / 1000).toFixed(1)} s on ${sim.current.engine}` : ''} />}
      </main>
    </div>
  )
}

function Timeline({ curves, time, playing, onSeek, onPlay, engine }: { curves: { base: number[]; plan: number[] | null }; time: number; playing: boolean; onSeek: (t: number) => void; onPlay: () => void; engine: string }) {
  const n = curves.base.length - 1, top = Math.max(1, ...curves.base, ...(curves.plan ?? []))
  const line = (v: number[]) => v.map((y, i) => `${(i / n) * 1000},${58 - (y / top) * 52}`).join(' ')
  const now = Math.round(time)
  return (
    <div className="timeline">
      <button onClick={onPlay} aria-label={playing ? 'Pause' : 'Play the storm'}>{playing ? <svg viewBox="0 0 20 20"><path d="M5 3h4v14H5zM11 3h4v14h-4z" /></svg> : <svg viewBox="0 0 20 20"><path d="M5 2.5 17 10 5 17.5z" /></svg>}</button>
      <div className="track">
        <svg viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true">
          <rect x="0" y="0" width={(RAIN_FRAMES / n) * 1000} height="60" className="wet" />
          <polygon points={`0,60 ${line(curves.base)} 1000,60`} className="b" />
          {curves.plan && <polygon points={`0,60 ${line(curves.plan)} 1000,60`} className="p" />}
          <line x1={(time / n) * 1000} x2={(time / n) * 1000} y1="0" y2="60" />
        </svg>
        <input type="range" aria-label="Minutes since the storm began" min={0} max={n} step={0.1} value={time} onChange={(e) => onSeek(+e.target.value)} />
        <span className="raintag">Rain</span>
      </div>
      <p><b>{now} min</b>{(curves.plan ?? curves.base)[Math.min(n, now)].toLocaleString('en')} flooded now<small>{engine}</small></p>
    </div>
  )
}
