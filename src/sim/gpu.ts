import { FILM, FRAME_SECONDS, G, MANNING, MMH, type Options, peakAtDoors, prepare, RAIN_SECONDS, TOTAL_SECONDS } from './solver'
import type { Defence, RunResult, Storm, Terrain } from './types'

const VERT = `#version 300 es
void main() { gl_Position = vec4(vec2(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1.), 0, 1); }`

const HEAD = `#version 300 es
precision highp float;
uniform highp sampler2D H, Q, B, R; // depth, face fluxes, bed level, record
uniform float dt, dx;
uniform int n;
`
// Reading four 32-bit channels per neighbour is slow on laptop graphics, so each texture holds only
// what its readers need.
const FLUX = HEAD + `
layout(location = 0) out vec2 o;
float face(float q, float za, float ha, float zb, float hb) {
  float ea = za + ha, eb = zb + hb;
  float hf = max(ea, eb) - max(za, zb);
  if (hf <= ${FILM}) return 0.;
  float v = (q - ${G} * hf * dt * (eb - ea) / dx) / (1. + ${G} * dt * ${MANNING ** 2} * abs(q) / pow(hf, 7. / 3.));
  float cap = min(hf * sqrt(${G} * hf), (v > 0. ? ha : hb) * dx / (4. * dt));
  return clamp(v, -cap, cap);
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), l = p % n; // several cities can sit side by side in one texture
  float h = texelFetch(H, p, 0).r, z = texelFetch(B, p, 0).r;
  vec2 q = texelFetch(Q, p, 0).rg;
  ivec2 e = p + ivec2(1, 0), s = p + ivec2(0, 1);
  o.x = l.x < n - 1 ? face(q.x, z, h, texelFetch(B, e, 0).r, texelFetch(H, e, 0).r) : 0.;
  o.y = l.y < n - 1 ? face(q.y, z, h, texelFetch(B, s, 0).r, texelFetch(H, s, 0).r) : 0.;
}`
const DEPTH = HEAD + `
uniform highp sampler2D K; // soak rate, is water
layout(location = 0) out float o;
uniform float rain, stage;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), l = p % n;
  vec2 q = texelFetch(Q, p, 0).rg, k = texelFetch(K, p, 0).rg;
  float w = l.x > 0 ? texelFetch(Q, p - ivec2(1, 0), 0).r : 0.;
  float u = l.y > 0 ? texelFetch(Q, p - ivec2(0, 1), 0).g : 0.;
  if (k.g > .5) { o = stage; return; }
  float d = max(0., texelFetch(H, p, 0).r + dt / dx * (w - q.x + u - q.y)) + rain;
  d -= min(d, k.r * dt);
  if (l.x == 0 || l.y == 0 || l.x == n - 1 || l.y == n - 1) d -= d * min(1., dt / dx * sqrt(${G} * d));
  o = d;
}`
// Depths change slowly, so the running maximum is sampled every few seconds of storm time.
const RECORD = HEAD + `
layout(location = 0) out vec4 o; // deepest, fastest flow (x, y), unused
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy), l = p % n;
  vec4 r = texelFetch(R, p, 0);
  vec2 q = texelFetch(Q, p, 0).rg;
  float w = l.x > 0 ? texelFetch(Q, p - ivec2(1, 0), 0).r : 0.;
  float u = l.y > 0 ? texelFetch(Q, p - ivec2(0, 1), 0).g : 0.;
  vec2 v = vec2(w + q.x, u + q.y) / 2.;
  o = vec4(max(r.r, texelFetch(H, p, 0).r), dot(v, v) > dot(r.gb, r.gb) ? v : r.gb, 0);
}`
const RECORD_EVERY = 6 // steps

/** The same scheme as solver.ts, run as fragment shaders. Returns null when the browser can't do it. */
export class GpuSolver {
  private flux; private depth; private record; private vao
  private constructor(private gl: WebGL2RenderingContext) {
    this.flux = this.program(FLUX)
    this.depth = this.program(DEPTH)
    this.record = this.program(RECORD)
    this.vao = gl.createVertexArray()
  }

  static create(): GpuSolver | null {
    try {
      const gl = new OffscreenCanvas(1, 1).getContext('webgl2', { powerPreference: 'high-performance' }) as WebGL2RenderingContext | null
      if (!gl || !gl.getExtension('EXT_color_buffer_float')) return null
      return new GpuSolver(gl)
    } catch { return null }
  }

  private program(src: string) {
    const gl = this.gl, p = gl.createProgram()!
    for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, src]] as const) {
      const s = gl.createShader(type)!
      gl.shaderSource(s, code); gl.compileShader(s)
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader')
      gl.attachShader(p, s)
    }
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link')
    return { p, u: (name: string) => gl.getUniformLocation(p, name) }
  }

  private texture(w: number, h: number, channels: 1 | 2 | 4, data: Float32Array | null = null) {
    const gl = this.gl, [store, format] = channels === 1 ? [gl.R32F, gl.RED] : channels === 2 ? [gl.RG32F, gl.RG] : [gl.RGBA32F, gl.RGBA], t = gl.createTexture()!
    gl.activeTexture(gl.TEXTURE7)
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, store, w, h, 0, format, gl.FLOAT, data)
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST)
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE)
    gl.bindTexture(gl.TEXTURE_2D, null)
    return t
  }

  private target(texture: WebGLTexture) {
    const gl = this.gl, f = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
    return f
  }

  /**
   * Runs one storm over many versions of the same city at once. The versions are tiled into one
   * texture: one draw call then advances every plan.
   */
  simulate(t: Terrain, storm: Storm, plans: Defence[][], opt: Options = {}): RunResult[] {
    const gl = this.gl, { n, dx } = t, N = n * n
    const cols = Math.ceil(Math.sqrt(plans.length)), rows = Math.ceil(plans.length / cols), W = cols * n, H = rows * n
    const origin = plans.map((_, k) => Math.floor(k / cols) * n * W + (k % cols) * n)
    const at = (k: number, c: number) => origin[k] + ((c / n) | 0) * W + (c % n)
    // Subtracting the lowest point keeps 32-bit floats precise in mountain cities.
    let low = Infinity
    for (const v of t.ground) low = Math.min(low, v)
    const bed = new Float32Array(W * H), ground = new Float32Array(W * H * 2)
    plans.forEach((defences, k) => {
      const { z, soak } = prepare(t, defences)
      for (let c = 0; c < N; c++) { const o = at(k, c); bed[o] = z[c] - low; ground[o * 2] = soak[c]; ground[o * 2 + 1] = t.water[c] }
    })
    // Units: 0-1 depth, 2-3 flux, 4-5 record, 6 bed, 7 soak.
    const tex = [1, 1, 2, 2, 4, 4].map((c) => this.texture(W, H, c as 1 | 2 | 4))
    tex.push(this.texture(W, H, 1, bed), this.texture(W, H, 2, ground))
    const fbo = tex.slice(0, 6).map((x) => this.target(x))
    tex.forEach((x, unit) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, x) })
    gl.viewport(0, 0, W, H)
    gl.bindVertexArray(this.vao)
    const programs = [this.flux, this.depth, this.record].map(({ p, u }) => {
      gl.useProgram(p)
      gl.uniform1i(u('B'), 6); gl.uniform1i(u('K'), 7); gl.uniform1i(u('n'), n); gl.uniform1f(u('dx'), dx)
      return { p, H: u('H'), Q: u('Q'), R: u('R'), dt: u('dt'), rain: u('rain'), stage: u('stage') }
    })
    const [flux, depth, record] = programs
    let h = 0, q = 0, r = 0 // which of each pair is current
    const pass = (prog: (typeof programs)[0], target: number) => {
      gl.useProgram(prog.p)
      gl.uniform1i(prog.H, h); gl.uniform1i(prog.Q, 2 + q)
      if (prog === record) gl.uniform1i(prog.R, 4 + r)
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[target])
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
    const depths = new Float32Array(W * H), total = opt.seconds ?? TOTAL_SECONDS
    const frames: Uint16Array[][] = plans.map(() => (opt.frames ? [new Uint16Array(N)] : []))
    let hmax = 0.05, steps = 0
    for (let time = 0; time < total - 1e-3;) {
      const span = Math.min(FRAME_SECONDS, total - time)
      const rising = (storm.river / RAIN_SECONDS) * FRAME_SECONDS
      const m = Math.ceil(span / Math.min(4, (0.6 * dx) / Math.sqrt(G * (hmax * 1.1 + rising + 0.15)))), dt = span / m
      gl.useProgram(flux.p); gl.uniform1f(flux.dt, dt)
      gl.useProgram(depth.p); gl.uniform1f(depth.dt, dt)
      gl.uniform1f(depth.rain, time < RAIN_SECONDS - 1e-3 ? storm.rain * MMH * dt : 0)
      for (let k = 0; k < m; k++) {
        pass(flux, 3 - q); q = 1 - q
        gl.useProgram(depth.p)
        gl.uniform1f(depth.stage, storm.river * Math.min(1, (time + k * dt) / RAIN_SECONDS))
        pass(depth, 1 - h); h = 1 - h
        if (++steps % RECORD_EVERY === 0 || k === m - 1) { pass(record, 5 - r); r = 1 - r }
      }
      time += span
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[h])
      gl.readPixels(0, 0, W, H, gl.RED, gl.FLOAT, depths)
      hmax = 0.05
      for (let o = 0; o < depths.length; o++) if (depths[o] > hmax) hmax = depths[o]
      if (opt.frames) plans.forEach((_, k) => {
        const out = new Uint16Array(N)
        for (let c = 0; c < N; c++) out[c] = Math.min(65535, depths[at(k, c)] * 1000)
        frames[k].push(out)
      })
    }
    const rec = new Float32Array(W * H * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo[4 + r])
    gl.readPixels(0, 0, W, H, gl.RGBA, gl.FLOAT, rec)
    for (const x of tex) gl.deleteTexture(x)
    for (const x of fbo) gl.deleteFramebuffer(x)
    return plans.map((_, k) => {
      const pick = (f: (o: number) => number) => { const out = new Float32Array(N); for (let c = 0; c < N; c++) out[c] = f(at(k, c) * 4); return out }
      const peak = pick((o) => rec[o])
      return { frames: frames[k], peak, flux: pick((o) => Math.hypot(rec[o + 1], rec[o + 2])), fluxX: pick((o) => rec[o + 1]), fluxY: pick((o) => rec[o + 2]), buildingPeak: peakAtDoors(t, peak), steps, balance: { rain: 0, river: 0, soaked: 0, left: 0, stored: 0 } }
    })
  }
}
