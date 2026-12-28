import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { City, Ring } from '../data/city'
import { footprint, GARDEN_RADIUS, POND_DEPTH, POND_RADIUS, WALL_HEIGHT, wallCells } from '../sim/defences'
import { doorsteps, FLOODED } from '../sim/solver'
import type { Defence } from '../sim/types'

const LIFT = 1.6 // vertical exaggeration, so gentle slopes can be read
const HALF = new Uint16Array(65536).map((_, mm) => THREE.DataUtils.toHalfFloat(mm / 1000))
const C = { paper: '#eef0ea', land: '#e6e9e0', green: '#c5d6b4', road: '#fbfbf8', river: '#8fb9d6', orange: '#ff5a1f' }

/** Draws the city, both flood runs and the defences. Left of the split shows the run without defences. */
export class CityView {
  private renderer: THREE.WebGLRenderer
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(38, 1, 5, 9000)
  private controls: OrbitControls
  private sun = new THREE.DirectionalLight('#fff4e0', 2.6)
  private cityGroup = new THREE.Group()
  private defenceGroup = new THREE.Group()
  private ghostGroup = new THREE.Group()
  private rain: THREE.LineSegments
  private terrain?: THREE.Mesh
  private city?: City
  private low = 0
  private doors?: ReturnType<typeof doorsteps>
  private tex: THREE.DataTexture[] = []
  private texFrame = [-1, -1, -1, -1]
  private bTex?: THREE.DataTexture
  private runs: (Uint16Array[] | null)[] = [null, null]
  private u = { split: { value: 0 }, mixT: { value: 0 }, clock: { value: 0 }, bt: { value: null as THREE.Texture | null } }
  private fly: { from: THREE.Vector3; to: THREE.Vector3; tf: THREE.Vector3; tt: THREE.Vector3; t: number; d: number } | null = null
  private raf = 0
  private last = performance.now()
  private raining = 0
  orbit = false
  saveGpu = false
  onPick: (x: number, y: number) => void = () => {}
  onHover: (x: number, y: number) => void = () => {}

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.toneMapping = THREE.NoToneMapping
    el.appendChild(this.renderer.domElement)
    this.scene.background = new THREE.Color('#dbe4e6')
    this.scene.fog = new THREE.Fog('#dbe4e6', 2200, 5200)
    this.sun.position.set(-700, 900, 500)
    this.sun.castShadow = true
    this.sun.shadow.mapSize.set(4096, 4096)
    Object.assign(this.sun.shadow.camera, { left: -1100, right: 1100, top: 1100, bottom: -1100, near: 10, far: 3000 })
    this.sun.shadow.normalBias = 1.5
    this.scene.add(this.sun, new THREE.HemisphereLight('#ffffff', '#b9c4c6', 1.7), this.cityGroup, this.defenceGroup, this.ghostGroup)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = true
    this.controls.maxPolarAngle = 1.45
    this.controls.minDistance = 120
    this.controls.maxDistance = 3200
    this.camera.position.set(700, 900, 1250)

    const drops = new Float32Array(2600 * 6)
    for (let k = 0; k < drops.length; k += 6) {
      const x = (Math.random() - 0.5) * 1700, y = Math.random() * 600, z = (Math.random() - 0.5) * 1700
      drops.set([x, y, z, x + 1.5, y + 16, z], k)
    }
    this.rain = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(drops, 3)), new THREE.LineBasicMaterial({ color: '#4d7fa3', transparent: true, opacity: 0 }))
    this.rain.frustumCulled = false
    this.scene.add(this.rain)

    let down = [0, 0]
    const ray = new THREE.Raycaster()
    const hit = (e: PointerEvent, fn: (x: number, y: number) => void) => {
      if (!this.terrain || !this.city) return
      const r = el.getBoundingClientRect()
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera)
      const p = ray.intersectObject(this.terrain)[0]?.point
      if (p) fn(p.x / this.city.dx + this.city.n / 2, p.z / this.city.dx + this.city.n / 2)
    }
    const dom = this.renderer.domElement
    dom.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; this.fly = null; this.orbit = false })
    dom.addEventListener('pointerup', (e) => { if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) hit(e, (x, y) => this.onPick(x, y)) })
    let lastMove = 0
    dom.addEventListener('pointermove', (e) => { if (!e.buttons && e.timeStamp - lastMove > 60 && this.hoverOn) { lastMove = e.timeStamp; hit(e, (x, y) => this.onHover(x, y)) } })
    new ResizeObserver(() => this.resize()).observe(el)
    this.resize()
    this.loop()
  }
  hoverOn = false

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.el
    this.renderer.setSize(w, h)
    this.camera.aspect = w / Math.max(1, h)
    this.camera.updateProjectionMatrix()
  }
  dispose() { cancelAnimationFrame(this.raf); this.renderer.dispose(); this.renderer.domElement.remove() }

  private wx = (x: number) => (x - this.city!.n / 2) * this.city!.dx
  private h(x: number, y: number) {
    const n = this.city!.n, i = Math.max(0, Math.min(n - 1, Math.round(x))), j = Math.max(0, Math.min(n - 1, Math.round(y)))
    return (this.city!.ground[j * n + i] - this.low) * LIFT
  }

  setCity(city: City) {
    this.city = city
    this.low = city.ground.reduce((a, b) => Math.min(a, b), Infinity)
    this.doors = doorsteps(city)
    for (const g of [this.cityGroup, this.defenceGroup, this.ghostGroup]) this.empty(g)
    this.runs = [null, null]
    this.buildTerrain()
    this.buildBuildings()
    this.buildWater()
    this.renderer.shadowMap.needsUpdate = true
    const y = this.h(city.n / 2, city.n / 2)
    this.camera.position.set(900, y + 1300, 1600)
    this.controls.target.set(0, y, 0)
    this.flyTo([620, 620, 1050], [0, 0, 40], 2.6)
  }

  private empty(g: THREE.Group) {
    for (const o of [...g.children]) {
      g.remove(o)
      const m = o as THREE.Mesh
      m.geometry?.dispose()
      const mat = m.material as THREE.MeshStandardMaterial | undefined
      mat?.map?.dispose()
      mat?.dispose?.()
    }
  }

  flyTo(offset: [number, number, number], at: [number, number, number], seconds = 2) {
    const y = this.city ? this.h(at[0] / this.city.dx + this.city.n / 2, at[2] / this.city.dx + this.city.n / 2) : 0
    const tt = new THREE.Vector3(at[0], y, at[2])
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    this.fly = { from: this.camera.position.clone(), to: tt.clone().add(new THREE.Vector3(...offset)), tf: this.controls.target.clone(), tt, t: 0, d: reduce ? 0.01 : seconds }
  }
  flyToCell(x: number, y: number, dist: number, seconds = 2) { this.flyTo([dist * 0.45, dist * 0.6, dist * 0.75], [this.wx(x), 0, this.wx(y)], seconds) }

  private buildTerrain() {
    const city = this.city!, { n, dx } = city
    const S = 2048, k = S / n
    const cv = document.createElement('canvas')
    cv.width = cv.height = S
    const g = cv.getContext('2d')!
    g.fillStyle = C.land
    g.fillRect(0, 0, S, S)
    const path = (r: Ring) => r.forEach((p, i) => (i ? g.lineTo((p[0] + 0.5) * k, (p[1] + 0.5) * k) : g.moveTo((p[0] + 0.5) * k, (p[1] + 0.5) * k)))
    const poly = (sets: Ring[][], colour: string) => { g.fillStyle = colour; for (const rs of sets) { g.beginPath(); rs.forEach((r) => { path(r); g.closePath() }); g.fill('evenodd') } }
    poly(city.greenRings, C.green)
    poly(city.waterRings, C.river)
    // Contour lines every metre or five give the flat parts some shape.
    const hi = city.ground.reduce((a, b) => Math.max(a, b), -Infinity), step = hi - this.low > 40 ? 5 : 1
    g.fillStyle = 'rgba(70,90,95,.17)'
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const c = j * n + i, a = Math.floor(city.ground[c] / step)
      if (city.water[c]) continue
      if (a !== Math.floor(city.ground[c + 1] / step)) g.fillRect((i + 1) * k - 1, j * k, 2, k)
      if (a !== Math.floor(city.ground[c + n] / step)) g.fillRect(i * k, (j + 1) * k - 1, k, 2)
    }
    g.strokeStyle = C.road
    g.lineCap = g.lineJoin = 'round'
    for (const r of city.roads) { g.lineWidth = Math.max(3, (r.width / dx) * k); g.beginPath(); path(r.line); g.stroke() }
    const map = new THREE.CanvasTexture(cv)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8

    const size = (n - 1) * dx
    const geo = new THREE.PlaneGeometry(size, size, n - 1, n - 1).rotateX(-Math.PI / 2).translate(-dx / 2, 0, -dx / 2)
    const uv = geo.attributes.uv as THREE.BufferAttribute
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) uv.setXY(j * n + i, (i + 0.5) / n, 1 - (j + 0.5) / n)
    this.terrain = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map }))
    this.terrain.receiveShadow = true
    this.shapeTerrain([])
    this.cityGroup.add(this.terrain)

    // Cut edge, like an architect's model.
    const edge: number[] = [], idx: number[] = []
    const rim: [number, number][] = []
    for (let i = 0; i < n; i++) rim.push([i, 0])
    for (let j = 1; j < n; j++) rim.push([n - 1, j])
    for (let i = n - 2; i >= 0; i--) rim.push([i, n - 1])
    for (let j = n - 2; j >= 0; j--) rim.push([0, j])
    rim.forEach(([x, y], q) => {
      edge.push(this.wx(x), this.h(x, y), this.wx(y), this.wx(x), -45, this.wx(y))
      if (q) idx.push(q * 2 - 2, q * 2 - 1, q * 2, q * 2, q * 2 - 1, q * 2 + 1)
    })
    const eg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(edge, 3))
    eg.setIndex(idx)
    eg.computeVertexNormals()
    this.cityGroup.add(new THREE.Mesh(eg, new THREE.MeshLambertMaterial({ color: '#c9b99b', side: THREE.DoubleSide })))
  }

  private shapeTerrain(defences: Defence[]) {
    const city = this.city!, pos = this.terrain!.geometry.attributes.position as THREE.BufferAttribute
    for (let c = 0; c < city.n * city.n; c++) pos.setY(c, (city.ground[c] - this.low) * LIFT)
    for (const d of defences) if (d.kind === 'pond') for (const c of footprint(city, d.x, d.y, POND_RADIUS)) pos.setY(c, (city.ground[c] - this.low - POND_DEPTH) * LIFT)
    pos.needsUpdate = true
    this.terrain!.geometry.computeVertexNormals()
    this.terrain!.geometry.computeBoundingSphere()
  }

  private buildBuildings() {
    const city = this.city!, P: number[] = [], I: number[] = []
    city.buildings.forEach((b, id) => {
      let ring = b.ring
      const [f, l] = [ring[0], ring[ring.length - 1]]
      if (f[0] === l[0] && f[1] === l[1]) ring = ring.slice(0, -1)
      if (ring.length < 3 || ring.some((p) => p[0] < 0 || p[1] < 0 || p[0] > city.n - 1 || p[1] > city.n - 1)) return
      let base = Infinity
      for (const p of ring) base = Math.min(base, this.h(p[0], p[1]))
      const top = base + b.height * 1.25 + 1
      const v = ring.map((p) => new THREE.Vector2(this.wx(p[0]), this.wx(p[1])))
      if (THREE.ShapeUtils.isClockWise(v)) v.reverse()
      const tri = (a: number[], b2: number[], c: number[]) => { P.push(...a, ...b2, ...c); I.push(id, id, id) }
      for (const [a, b2, c] of THREE.ShapeUtils.triangulateShape(v, [])) tri([v[a].x, top, v[a].y], [v[c].x, top, v[c].y], [v[b2].x, top, v[b2].y])
      v.forEach((a, k) => {
        const e = v[(k + 1) % v.length]
        tri([a.x, base - 3, a.y], [a.x, top, a.y], [e.x, base - 3, e.y])
        tri([e.x, base - 3, e.y], [a.x, top, a.y], [e.x, top, e.y])
      })
    })
    const w = 256, rows = Math.max(1, Math.ceil(city.buildingCount / w))
    this.bTex?.dispose()
    this.bTex = new THREE.DataTexture(new Float32Array(w * rows * 4), w, rows, THREE.RGBAFormat, THREE.FloatType)
    this.bTex.needsUpdate = true
    this.u.bt.value = this.bTex
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    geo.setAttribute('bid', new THREE.Float32BufferAttribute(I, 1))
    geo.computeVertexNormals()
    const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', side: THREE.DoubleSide })
    mat.onBeforeCompile = (s) => {
      s.uniforms.bt = this.u.bt
      s.uniforms.split = this.u.split
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute float bid; varying vec2 vFlood; uniform sampler2D bt;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nint b = int(bid + .5); vFlood = texelFetch(bt, ivec2(b % 256, b / 256), 0).rg;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vFlood; uniform float split;')
        .replace('#include <color_fragment>', '#include <color_fragment>\nfloat fl = gl_FragCoord.x < split ? vFlood.x : vFlood.y; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.86, .13, .22), fl); if (gl_FragCoord.x >= split) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.05, .55, .30), vFlood.x * (1. - vFlood.y));')
    }
    const m = new THREE.Mesh(geo, mat)
    m.castShadow = m.receiveShadow = true
    this.cityGroup.add(m)
  }

  private buildWater() {
    const city = this.city!, { n, dx } = city
    this.tex.forEach((t) => t.dispose())
    this.texFrame = [-1, -1, -1, -1]
    this.tex = [0, 1, 2, 3].map(() => {
      const t = new THREE.DataTexture(new Uint16Array(n * n), n, n, THREE.RedFormat, THREE.HalfFloatType)
      t.minFilter = t.magFilter = THREE.LinearFilter
      t.needsUpdate = true
      return t
    })
    const bed = new Float32Array(n * n)
    for (let c = 0; c < n * n; c++) bed[c] = city.ground[c] - this.low
    for (const side of [0, 1]) {
      const geo = new THREE.PlaneGeometry(1, 1, n - 1, n - 1)
      const pos = geo.attributes.position as THREE.BufferAttribute, uv = geo.attributes.uv as THREE.BufferAttribute
      for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        pos.setXYZ(j * n + i, (i - n / 2) * dx, bed[j * n + i], (j - n / 2) * dx)
        uv.setXY(j * n + i, (i + 0.5) / n, (j + 0.5) / n)
      }
      const mat = new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        uniforms: { a: { value: this.tex[side * 2] }, b: { value: this.tex[side * 2 + 1] }, mixT: this.u.mixT, split: this.u.split, clock: this.u.clock, texel: { value: 1 / n } },
        vertexShader: `
          uniform sampler2D a, b; uniform float mixT; varying vec2 vUv; varying vec3 vP;
          void main() {
            vUv = uv;
            float d = mix(texture2D(a, uv).r, texture2D(b, uv).r, mixT);
            vec3 p = position;
            p.y = (p.y + d) * ${LIFT.toFixed(2)} + (d > .03 ? .35 : -.8);
            vP = p;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.);
          }`,
        fragmentShader: `
          uniform sampler2D a, b; uniform float mixT, split, clock; varying vec2 vUv; varying vec3 vP;
          void main() {
            if (${side ? 'gl_FragCoord.x < split' : 'gl_FragCoord.x >= split'}) discard;
            float d = mix(texture2D(a, vUv).r, texture2D(b, vUv).r, mixT);
            float alpha = smoothstep(.04, .3, d);
            if (alpha < .01) discard;
            vec3 col = mix(vec3(.36, .69, .90), vec3(.04, .37, .77), smoothstep(.1, .9, d));
            col = mix(col, vec3(.02, .16, .42), smoothstep(.9, 2.6, d));
            float w = sin(vP.x * .21 + clock * 1.7 + sin(vP.z * .13)) * sin(vP.z * .24 - clock * 1.3 + sin(vP.x * .09));
            col += .035 * smoothstep(.2, 1., w);
            col = mix(vec3(.80, .92, .98), col, smoothstep(.04, .22, d) * .75 + .25);
            gl_FragColor = vec4(col, alpha * .88);
            #include <colorspace_fragment>
          }`.replace('gl_FragColor = vec4(col', 'col = pow(col, vec3(2.2)); gl_FragColor = vec4(col'),
      })
      const m = new THREE.Mesh(geo, mat)
      m.frustumCulled = false
      m.renderOrder = 2
      this.cityGroup.add(m)
    }
  }

  /** Fly to where the plan helps most. */
  flyToPlan(ds: Defence[], seconds = 3) {
    const p = ds.map((d) => (d.kind === 'wall' ? [(d.ax + d.bx) / 2, (d.ay + d.by) / 2] : [d.x, d.y]))
    if (p.length) this.flyToCell(p.reduce((s, q) => s + q[0], 0) / p.length, p.reduce((s, q) => s + q[1], 0) / p.length, 900, seconds)
  }

  /** Give the runs to show. With no plan, both sides show the same run. */
  setRuns(base: Uint16Array[] | null, plan: Uint16Array[] | null) {
    this.runs = [base, plan ?? base]
    this.texFrame = [-1, -1, -1, -1]
  }
  /** share of the width that shows the run without defences */
  setSplit(share: number) { this.u.split.value = share * this.renderer.domElement.width }

  setTime(frame: number, raining: boolean) {
    this.raining = raining ? 1 : 0
    if (!this.runs[0] || !this.city) return
    const last = this.runs[0].length - 1, f0 = Math.min(last, Math.floor(frame)), f1 = Math.min(last, f0 + 1)
    this.u.mixT.value = frame - f0
    let moved = false
    for (const side of [0, 1]) for (const [k, f] of [[0, f0], [1, f1]]) {
      const slot = side * 2 + k
      if (this.texFrame[slot] === f) continue
      const src = this.runs[side]![f], dst = this.tex[slot].image.data as Uint16Array
      for (let c = 0; c < src.length; c++) dst[c] = HALF[src[c]]
      this.tex[slot].needsUpdate = true
      this.texFrame[slot] = f
      moved = true
    }
    if (!moved) return
    const { start, cells } = this.doors!, out = this.bTex!.image.data as unknown as Float32Array, limit = FLOODED * 1000
    for (let b = 0; b < this.city.buildingCount; b++) for (const side of [0, 1]) {
      const src = this.runs[side]![f0]
      let wet = 0
      for (let q = start[b]; q < start[b + 1]; q++) if (src[cells[q]] >= limit) { wet = 1; break }
      out[b * 4 + side] = wet
    }
    this.bTex!.needsUpdate = true
  }

  private draw(group: THREE.Group, d: Defence, ghost: boolean) {
    const city = this.city!
    const mat = (color: string, opacity = 1) => new THREE.MeshLambertMaterial({ color, transparent: ghost || opacity < 1, opacity: ghost ? 0.55 : opacity })
    if (d.kind === 'wall') {
      const cells = wallCells(city, d)
      if (!cells.length) return
      const m = new THREE.InstancedMesh(new THREE.BoxGeometry(city.dx, 1, city.dx), mat(C.orange), cells.length)
      const M = new THREE.Matrix4(), tall = WALL_HEIGHT * LIFT + 4
      cells.forEach((c, k) => {
        const x = c % city.n, y = (c / city.n) | 0
        m.setMatrixAt(k, M.makeScale(1, tall + 4, 1).setPosition(this.wx(x), this.h(x, y) + tall / 2 - 2, this.wx(y)))
      })
      m.castShadow = !ghost
      m.frustumCulled = false
      group.add(m)
      return
    }
    const r = d.kind === 'pond' ? POND_RADIUS : GARDEN_RADIUS
    const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 1.8, 6, 40).rotateX(Math.PI / 2), mat(C.orange))
    ring.position.set(this.wx(d.x), this.h(d.x, d.y) + 2, this.wx(d.y))
    group.add(ring)
    if (d.kind === 'garden') {
      const cells = footprint(city, d.x, d.y, r)
      const m = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(3.4, 1), mat('#3f8f4f'), Math.max(1, cells.length))
      const M = new THREE.Matrix4()
      cells.forEach((c, k) => { const x = c % city.n, y = (c / city.n) | 0, s = 0.6 + ((c * 7919) % 10) / 14; m.setMatrixAt(k, M.makeScale(s, s * 1.3, s).setPosition(this.wx(x), this.h(x, y) + 3 * s, this.wx(y))) })
      m.castShadow = !ghost
      m.frustumCulled = false
      group.add(m)
    }
  }
  setDefences(ds: Defence[]) {
    if (!this.city) return
    this.empty(this.defenceGroup)
    this.shapeTerrain(ds)
    ds.forEach((d) => this.draw(this.defenceGroup, d, false))
    this.renderer.shadowMap.needsUpdate = true
  }
  setGhosts(ds: Defence[]) {
    if (!this.city) return
    this.empty(this.ghostGroup)
    ds.forEach((d) => this.draw(this.ghostGroup, d, true))
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    // While a search runs, leave the graphics card to the solver.
    if (this.saveGpu && performance.now() - this.last < 90) return
    const now = performance.now(), dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    this.u.clock.value += dt
    if (this.fly) {
      const f = this.fly
      f.t = Math.min(1, f.t + dt / f.d)
      const e = f.t < 0.5 ? 4 * f.t ** 3 : 1 - (-2 * f.t + 2) ** 3 / 2
      this.camera.position.lerpVectors(f.from, f.to, e)
      this.controls.target.lerpVectors(f.tf, f.tt, e)
      if (f.t === 1) this.fly = null
    }
    this.controls.autoRotate = this.orbit && !this.fly
    this.controls.autoRotateSpeed = 0.5
    this.controls.update()
    const mat = this.rain.material as THREE.LineBasicMaterial
    mat.opacity += (this.raining * 0.42 - mat.opacity) * Math.min(1, dt * 3)
    this.rain.visible = mat.opacity > 0.01
    this.rain.position.y = this.controls.target.y - ((this.u.clock.value * 480) % 300)
    this.renderer.render(this.scene, this.camera)
  }
}
