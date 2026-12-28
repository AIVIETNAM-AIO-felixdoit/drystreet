import type { Storm } from './sim/types'
export interface Place { name: string; note: string; lat: number; lon: number; storm: Storm }
export const PLACES: Place[] = [
  { name: 'Hội An, Vietnam', note: 'Old town on a rising river', lat: 15.879, lon: 108.328, storm: { rain: 80, river: 1 } },
  { name: 'Ellicott City, USA', note: 'Steep valley, flash floods in 2016 and 2018', lat: 39.268, lon: -76.798, storm: { rain: 120, river: 1 } },
  { name: 'Jakarta, Indonesia', note: 'Dense homes beside the Ciliwung', lat: -6.225, lon: 106.86, storm: { rain: 80, river: 1 } },
  { name: 'Lisbon, Portugal', note: 'Hills that drain into the old centre', lat: 38.711, lon: -9.139, storm: { rain: 80, river: 0 } },
]
