import type { Defence, Storm } from './sim/types'
export interface Shared { lat: number; lon: number; name: string; storm: Storm; defences: Defence[] }

/** A whole plan fits in the link, so nothing has to be stored on a server. */
export function encode(s: Shared) {
  const r = (v: number) => Math.round(v)
  const d = s.defences.map((x) => (x.kind === 'wall' ? `w${r(x.ax)}.${r(x.ay)}.${r(x.bx)}.${r(x.by)}` : `${x.kind[0]}${r(x.x)}.${r(x.y)}`)).join('_')
  return new URLSearchParams({ at: `${s.lat.toFixed(5)},${s.lon.toFixed(5)}`, name: s.name, rain: `${s.storm.rain}`, river: `${s.storm.river}`, plan: d }).toString()
}
export function decode(hash: string): Shared | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''))
  const [lat, lon] = (q.get('at') ?? '').split(',').map(Number)
  if (!q.get('at') || !Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 80 || Math.abs(lon) > 180) return null
  const num = (k: string, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(q.get(k)) || 0))
  const cell = (v: number) => Number.isFinite(v) && v >= 0 && v < 256
  const defences: Defence[] = []
  for (const part of (q.get('plan') ?? '').split('_').slice(0, 40)) {
    const v = part.slice(1).split('.').map(Number)
    if (!v.every(cell)) continue
    if (part[0] === 'w' && v.length === 4) defences.push({ kind: 'wall', ax: v[0], ay: v[1], bx: v[2], by: v[3] })
    if (part[0] === 'p' && v.length === 2) defences.push({ kind: 'pond', x: v[0], y: v[1] })
    if (part[0] === 'g' && v.length === 2) defences.push({ kind: 'garden', x: v[0], y: v[1] })
  }
  return { lat, lon, name: (q.get('name') || 'Shared place').slice(0, 80), storm: { rain: num('rain', 0, 200), river: num('river', 0, 4) }, defences }
}
