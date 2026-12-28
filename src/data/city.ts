import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import type { Terrain } from '../sim/types'

export const N = 256
export const DX = 6
const DEM_Z = 15
const OSM_Z = 14
const EARTH = 40075016.686
const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
const TILEJSON = 'https://tiles.openfreemap.org/planet'

export type Ring = [number, number][] // cell coordinates
export interface City extends Terrain {
  lat: number; lon: number; name: string
  buildings: { ring: Ring; height: number }[]
  roads: { line: Ring; width: number }[]
  waterRings: Ring[][]; greenRings: Ring[][]
  source: string
}
export interface Io {
  json(url: string): Promise<any>
  bytes(url: string): Promise<{ data: ArrayBuffer; headers: Headers } | null>
  png(data: ArrayBuffer): Promise<{ width: number; data: Uint8ClampedArray | Uint8Array }>
}

const tileX = (lon: number, z: number) => ((lon + 180) / 360) * 2 ** z
const tileY = (lat: number, z: number) => {
  const s = Math.sin((lat * Math.PI) / 180)
  return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * 2 ** z
}

/** Even-odd scanline fill on cell centres. */
export function fill(rings: Ring[], n: number, paint: (c: number) => void) {
  let lo = Infinity, hi = -Infinity
  for (const r of rings) for (const p of r) { lo = Math.min(lo, p[1]); hi = Math.max(hi, p[1]) }
  for (let j = Math.max(0, Math.ceil(lo)); j <= Math.min(n - 1, Math.floor(hi)); j++) {
    const xs: number[] = []
    for (const r of rings)
      for (let k = 0, m = r.length - 1; k < r.length; m = k++) {
        const a = r[k], b = r[m]
        if (a[1] > j !== b[1] > j) xs.push(a[0] + ((j - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
      }
    xs.sort((a, b) => a - b)
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let i = Math.max(0, Math.ceil(xs[k])); i <= Math.min(n - 1, Math.floor(xs[k + 1])); i++) paint(j * n + i)
  }
}

function blur(src: Float32Array, n: number, radius: number) {
  let a = src
  for (let pass = 0; pass < 2; pass++)
    for (const [sx, sy] of [[1, 0], [0, 1]]) {
      const b = new Float32Array(n * n)
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        let s = 0
        for (let k = -radius; k <= radius; k++)
          s += a[Math.min(n - 1, Math.max(0, j + k * sy)) * n + Math.min(n - 1, Math.max(0, i + k * sx))]
        b[j * n + i] = s / (2 * radius + 1)
      }
      a = b
    }
  return a
}

const ROAD: Record<string, number> = { motorway: 16, trunk: 14, primary: 12, secondary: 10, tertiary: 8, minor: 6, service: 4, busway: 8 }

export async function loadCity(io: Io, lat: number, lon: number, name: string): Promise<City> {
  const cos = Math.cos((lat * Math.PI) / 180)
  const per = (z: number) => (DX * 2 ** z) / (EARTH * cos) // tiles per cell
  const span = (z: number) => {
    const cx = tileX(lon, z), cy = tileY(lat, z), k = per(z), half = N / 2
    const list: [number, number][] = []
    for (let y = Math.floor(cy - half * k); y <= Math.floor(cy + half * k); y++)
      for (let x = Math.floor(cx - half * k); x <= Math.floor(cx + half * k); x++) list.push([x, y])
    return { cx, cy, k, list }
  }

  const loadDem = async () => {
    const { cx, cy, k, list } = span(DEM_Z)
    const tiles = new Map<string, Uint8ClampedArray | Uint8Array>()
    const sources = new Set<string>()
    await Promise.all(list.map(async ([x, y]) => {
      const res = await io.bytes(`${DEM}/${DEM_Z}/${x}/${y}.png`)
      if (!res) return
      for (const s of (res.headers.get('x-amz-meta-x-imagery-sources') ?? '').split(',')) if (s) sources.add(s.trim().split('/')[0])
      tiles.set(`${x}/${y}`, (await io.png(res.data)).data)
    }))
    if (!tiles.size) throw new Error('No elevation data for this place.')
    const px = (gx: number, gy: number) => {
      const t = tiles.get(`${Math.floor(gx / 256)}/${Math.floor(gy / 256)}`)
      if (!t) return 0
      const o = ((gy & 255) * 256 + (gx & 255)) * 4
      return t[o] * 256 + t[o + 1] + t[o + 2] / 256 - 32768
    }
    const g = new Float32Array(N * N)
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const fx = (cx + (i + 0.5 - N / 2) * k) * 256 - 0.5, fy = (cy + (j + 0.5 - N / 2) * k) * 256 - 0.5
      const x = Math.floor(fx), y = Math.floor(fy), u = fx - x, v = fy - y
      g[j * N + i] = (px(x, y) * (1 - u) + px(x + 1, y) * u) * (1 - v) + (px(x, y + 1) * (1 - u) + px(x + 1, y + 1) * u) * v
    }
    return { ground: blur(g, N, 3), source: [...sources].join(', ') || 'unknown' }
  }

  const loadOsm = async () => {
    const url: string = (await io.json(TILEJSON)).tiles[0]
    const { cx, cy, k, list } = span(OSM_Z)
    const buildings: City['buildings'] = [], roads: City['roads'] = [], waterRings: Ring[][] = [], greenRings: Ring[][] = []
    const inside = (r: Ring) => r.some((p) => p[0] > 0 && p[1] > 0 && p[0] < N - 1 && p[1] < N - 1)
    // Read tiles in a fixed order, or overlapping outlines would get different ids on each visit.
    const files = await Promise.all(list.map(([x, y]) => io.bytes(url.replace('{z}', `${OSM_Z}`).replace('{x}', `${x}`).replace('{y}', `${y}`))))
    list.forEach(([x, y], order) => {
      const res = files[order]
      if (!res || !res.data.byteLength) return
      const vt = new VectorTile(new PbfReader(new Uint8Array(res.data)))
      const each = (layer: string, fn: (p: any, g: Ring[]) => void) => {
        const l = vt.layers[layer]
        for (let f = 0; f < (l?.length ?? 0); f++) {
          const feat = l.feature(f)
          fn(feat.properties, feat.loadGeometry().map((r) => r.map((p) => [(x + p.x / l.extent - cx) / k + N / 2 - 0.5, (y + p.y / l.extent - cy) / k + N / 2 - 0.5] as [number, number])))
        }
      }
      each('building', (p, g) => { for (const r of g) if (inside(r) && area(r) > 0.3) buildings.push({ ring: r, height: Math.min(200, +(p.render_height ?? 6) || 6) }) })
      each('transportation', (p, g) => { if (ROAD[p.class] && p.brunnel !== 'tunnel') for (const r of g) if (inside(r)) roads.push({ line: r, width: ROAD[p.class] }) })
      each('water', (p, g) => { if (p.brunnel !== 'tunnel' && p.class !== 'swimming_pool') waterRings.push(g) })
      each('landcover', (p, g) => { if (['grass', 'wood', 'wetland', 'farmland'].includes(p.class)) greenRings.push(g) })
      each('park', (_p, g) => greenRings.push(g))
    })
    return { buildings, roads, waterRings, greenRings }
  }

  const [dem, osm] = await Promise.all([loadDem(), loadOsm()])
  const water = new Uint8Array(N * N), road = new Uint8Array(N * N), green = new Uint8Array(N * N), building = new Int32Array(N * N)
  for (const g of osm.waterRings) fill(g, N, (c) => (water[c] = 1))
  for (const g of osm.greenRings) fill(g, N, (c) => (green[c] = 1))
  osm.buildings.forEach((b, id) => {
    let hit = false
    fill([b.ring], N, (c) => { if (!water[c]) { building[c] = id + 1; hit = true } })
    if (!hit) {
      const x = Math.round(b.ring.reduce((s, p) => s + p[0], 0) / b.ring.length), y = Math.round(b.ring.reduce((s, p) => s + p[1], 0) / b.ring.length)
      if (x >= 0 && y >= 0 && x < N && y < N && !water[y * N + x] && !building[y * N + x]) building[y * N + x] = id + 1
    }
  })
  // Streets always stay open, even when they are narrower than one cell.
  for (const r of osm.roads)
    for (let k = 1; k < r.line.length; k++) {
      const [ax, ay] = r.line[k - 1], [bx, by] = r.line[k]
      const m = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1
      for (let s = 0; s <= m; s++) {
        const x = Math.round(ax + ((bx - ax) * s) / m), y = Math.round(ay + ((by - ay) * s) / m)
        if (x >= 0 && y >= 0 && x < N && y < N) { road[y * N + x] = 1; building[y * N + x] = 0 }
      }
    }
  return { n: N, dx: DX, lat, lon, name, ...dem, ...osm, water, road, green, building, buildingCount: osm.buildings.length }
}

function area(r: Ring) {
  let s = 0
  for (let k = 0, m = r.length - 1; k < r.length; m = k++) s += r[m][0] * r[k][1] - r[k][0] * r[m][1]
  return Math.abs(s / 2)
}

/** Cell coordinates to longitude and latitude, for exports. */
export function toLonLat(city: { lat: number; lon: number }, x: number, y: number): [number, number] {
  const cos = Math.cos((city.lat * Math.PI) / 180)
  return [
    city.lon + ((x + 0.5 - N / 2) * DX * 360) / (EARTH * cos),
    city.lat - ((y + 0.5 - N / 2) * DX * 360) / EARTH,
  ]
}
