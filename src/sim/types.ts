/** Everything the solver needs to know about one square of city. Row 0 is the north edge. */
export interface Terrain {
  n: number // cells per side
  dx: number // cell size, metres
  ground: Float32Array // bare ground elevation, metres
  building: Int32Array // building id + 1, or 0
  buildingCount: number
  water: Uint8Array // 1 = river, lake or sea
  road: Uint8Array
  green: Uint8Array
}

/** Defences are stored in cell coordinates. */
export type Defence =
  | { kind: 'wall'; ax: number; ay: number; bx: number; by: number }
  | { kind: 'pond'; x: number; y: number }
  | { kind: 'garden'; x: number; y: number }

export interface Storm {
  rain: number // mm per hour while it rains
  river: number // metres the river or sea rises at the peak
}

export interface RunResult {
  frames: Uint16Array[] // depth in millimetres, one per FRAME_SECONDS
  peak: Float32Array // deepest water seen in each cell, metres
  flux: Float32Array // largest unit discharge, m2/s
  fluxX: Float32Array
  fluxY: Float32Array
  buildingPeak: Float32Array // deepest water touching each building
  steps: number
  balance: { rain: number; river: number; soaked: number; left: number; stored: number }
}
