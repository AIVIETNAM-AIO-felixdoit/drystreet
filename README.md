![Chalk drawing of a small town on wet asphalt. A line of orange bricks holds back a puddle. Text: Dry Street, test the wall before you build it.](docs/banner.jpg)

# DryStreet

**DryStreet lets towns test flood walls, ponds and rain gardens on their real streets, and searches for the plan that keeps the most buildings dry.**

[![Live demo](https://img.shields.io/badge/live-demo-0b5fc4)](https://aivietnam-aio-felixdoit.github.io/drystreet/) [![Three.js](https://img.shields.io/badge/Three.js-WebGL%202-12293b?logo=threedotjs)](https://threejs.org) [![TypeScript](https://img.shields.io/badge/TypeScript-React-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org) [![MIT license](https://img.shields.io/badge/license-MIT-ff5a1f)](LICENSE)

- **[Live demo](https://aivietnam-aio-felixdoit.github.io/drystreet/)**: runs in the browser, no install and no account
- Made for **UrbanForge: Engineering Tomorrow's Cities** (Devpost), Urban Resilience track

## The problem

In a simulated storm over Hội An, Vietnam, 2,763 buildings flood. Spend up to $3M digging ponds at the deepest puddles and 4 of them stay dry. Spend the same on walls and ponds chosen by testing them first and 234 do.

Small towns rarely get to run that test. Flood modelling usually means specialist software and somebody trained to use it, so the choice falls back on where the water looked worst last time. A badly placed wall can also send water into a neighbour's home.

## What you can do

Open the app and a storm is already running over Hội An.

| Run a storm | Search for a plan | Compare |
|---|---|---|
| ![Rain over Hội An with flooded buildings in red](docs/storm.jpg) | ![Orange candidate walls and ponds across the town](docs/search.jpg) | ![Split view with and without defences](docs/compare.jpg) |

1. Search for any town, or pick one of four examples.
2. Set the rain and how far the river or sea rises.
3. Play or scrub through 75 minutes. Buildings turn red once water at the wall passes 30 cm.
4. Press "Find the best plan", or place walls, ponds and gardens yourself.
5. Drag the line to compare. Green buildings are the ones the plan kept dry, and the app also counts any it newly floods.
6. Copy a link that contains the whole plan, or export GeoJSON.

## How it works

```mermaid
flowchart LR
  A[Terrain tiles] --> C[6 m grid, 256 x 256]
  B[OpenStreetMap tiles] --> C
  C --> D[Storm with no defences]
  D --> E[About 25 candidate defences]
  E --> F[All simulated at once, 12 m grid]
  F --> G[Best two checked on the 6 m grid]
  G -->|budget left| F
  G --> H[Plan, split view, link, GeoJSON]
```

Water moves by the local inertial form of the shallow water equations from Bates, Horritt and Fewtrell (2010), the approach used in LISFLOOD-FP. Flow across each cell edge depends on the difference in water level and on Manning friction. It is written twice: as WebGL 2 shaders in [gpu.ts](src/sim/gpu.ts), and as plain TypeScript in [solver.ts](src/sim/solver.ts). The app falls back to the second one when the browser can't run the first.

The search is in [planner.ts](src/sim/planner.ts). Candidates come from the first storm: walls go across fast water near flooded homes, ponds and gardens go on open land nearby. City data is assembled in [city.ts](src/data/city.ts), and the 3D view is [CityView.ts](src/view/CityView.ts).

## Results

Buildings flooded in four towns, with a $3M limit. "Random" is the average of five random picks from the same candidates.

| Town | No defences | Random picks | Ponds at the deepest spots | DryStreet search |
|---|---|---|---|---|
| Hội An, Vietnam | 2,763 | 2,724 | 2,759 | 2,529 |
| Ellicott City, USA | 247 | 246 | 244 | 247 |
| Jakarta, Indonesia | 3,250 | 3,251 | 3,255 | 3,237 |
| Lisbon, Portugal | 2,129 | 2,133 | 2,125 | 2,128 |

Hội An is the clear win. In the other towns $3M changes very little however it is placed, and the simple rule is sometimes as good or better. For those storms the honest reading is that the budget is too small.

The buildings and terrain are real map data. The storms are simulated, and nothing here has been compared with a recorded flood. Run it again with `npm run bench`, which needs Google Chrome. Raw output is in [bench.jsonl](docs/bench.jsonl).

`npm run bench -- agree` compares the two solvers over the first 20 minutes of each storm. They differ by at most 0.9 cm RMS ([raw output](docs/agree.jsonl)).

`npm test` runs 9 tests: a lake stays flat over a bumpy bed, every drop of water is accounted for, steady rain on a slope matches the textbook Manning depth within 5%, walls have no diagonal gaps, ponds never dig under buildings or roads, the search stays in budget, and share links reject junk.

## Run it

You need Node 22 or newer. There are no keys and no `.env` file.

```bash
git clone https://github.com/AIVIETNAM-AIO-felixdoit/drystreet.git
cd drystreet
npm install
npm run dev
```

`npm run build` writes a static site to `dist/`.

## Bugs worth telling

The first version of the search ran one storm at a time. It was slow, and it crashed the tab on a laptop with integrated graphics. Shrinking the grid hardly helped. Tiling every candidate into one texture, splitting the state into smaller textures and slowing the 3D view during a search did.

A late change to tile loading reused a variable name and quietly produced a town without buildings. It passed the type checker. The solver comparison caught it before release, because both solvers suddenly reported zero flooded homes.

## Limits

- **It is not a flood forecast.** Use it to compare options, then ask an engineer.
- **No sewers or culverts.** Drainage is a fixed soak rate for streets and a higher one for green land.
- **Elevation is coarse in many countries.** The app names its elevation source at the bottom of the panel.
- **Costs are round planning figures I chose**, in [defences.ts](src/sim/defences.ts). They are not quotes.
- **Rain only falls inside the 1.5 km square**, so water arriving from upstream is missing.

## What's next

1. Upload a local elevation file.
2. Storm drains and culverts.
3. A comparison with a mapped real flood.
4. Longer walls and larger budgets for steep valleys.

## Credits

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, served by [OpenFreeMap](https://openfreemap.org) with the [OpenMapTiles](https://openmaptiles.org) schema. Terrain: [Mapzen terrain tiles](https://registry.opendata.aws/terrain-tiles/). Place search: [Photon](https://photon.komoot.io). Built with Three.js, React, Vite, @mapbox/vector-tile and pbf. Font: Archivo.

Code is under the [MIT license](LICENSE).
