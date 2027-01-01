# 41AT İstanbul — 8-Bit WebAssembly Bus Simulator

[![41AT İstanbul — Gameplay Video](https://img.youtube.com/vi/6vxmNiRRenM/maxresdefault.jpg)](https://www.youtube.com/watch?v=6vxmNiRRenM)

A 1:1 real-world recreation of Istanbul's **İETT 41AT** bus line (Ayazağa ↔ Davutpaşa YTÜ), built with a [Blood](https://github.com/anomalyco/blood) WebAssembly simulation core and a Three.js 8-bit retro frontend.

Drive a city bus along the real 41AT route through a complete OSM + Copernicus DEM reconstruction of Istanbul: real roads and bridges, building footprints, terrain elevation, Haliç water, parks, historic walls, traffic lights, crosswalks, street lamps, and live traffic and pedestrians. The render pipeline outputs a pixelated 480×270 frame with 4×4 Bayer ordered dithering and 5/6/5-bit color quantization, paired with a 1280×720 2D HUD and a 3D IETT driver cockpit.

## Features

- **Blood WASM simulation core** (`*.blood`): vehicle physics, route adherence, trip/stop loop, passenger boarding and alighting, IDM traffic with lane changes and junction maneuvers, traffic-light phases, rain, and time-of-day atmosphere.
- **Real-world data**: 41AT route and stops, OSM buildings/roads/water/parks/props, COP30 terrain, weather, and street props.
- **Retro 3D renderer**: Vite + TypeScript + Three.js (WebGL2) at 480×270 with a Bayer-dither post pass.
- **Driving simulation**: throttle/brake/reverse, steering, handbrake, doors, turn signals, wipers, headlights, horn, camera toggle, and trip scoring.
- **Living city**: NPC cars (taxi, sedan, minibus, bus, truck) with per-type models, wheel spin/steering, traffic lights, cross-street and merge junction AI, plus articulated pedestrians with walking, queueing, and boarding/alighting animation.
- **Atmosphere**: morning/noon/golden hour/night presets, rain, wet-road lighting, street-lamp pools, volumetric headlights and lens glow.
- **Audio**: synthesized Web Audio effects through a 6-bit bitcrusher master stage, plus `assets/sfx/*.wav` (engine, Akbil card tap, doors, route announcement).
- **Map Studio** (`web/studio.html`): developer map editor/playtest tool for inspecting and modifying real-world data.

## Architecture

### Blood WASM Simulation Core (repo root)

| File | Responsibility |
| --- | --- |
| `types.blood` | Shared state structs (`BusState`, `TripState`, `WorldData`, `Atmosphere`, traffic/prop types) |
| `physics.blood` | Bus dynamics, engine/gearbox, suspension, stop alignment, trip loop, rain drops |
| `traffic.blood` | NPC traffic simulation: IDM car-following, MOBIL lane changes, junctions, signals, recycling |
| `pedestrians.blood` | Pedestrian walkers, stop queues, Akbil boarding, alighting |
| `world_props.blood` | Traffic lights, street lamps, trees |
| `landmarks.blood` | Istanbul landmarks, gantries, flags, walls |
| `atmosphere.blood` | Time-of-day sun/night/sky/fog curves |
| `loader.blood` | Parsers for `data/*.dat` real-world extracts |
| `render.blood` | Camera, formatting, minimap projection helpers |
| `wasm_api.blood` | `@export` C ABI bridge (`sim_*`) using `std.hot` state handles |
| `sim_tests.blood` | Blood unit tests |

### Web Frontend (`web/`)

- **Vite + TypeScript + Three.js (WebGL2)**.
- `src/main.ts` fetches `data/*.dat` in parallel, builds the WASM world, and runs the render loop.
- `src/wasm/bridge.ts` allocates WASM memory, loads data files, and reads per-frame state plus dynamic traffic/pedestrian buffers.
- `src/renderer/worldBuilder.ts` builds the static world (terrain, roads, buildings, water, parks, lamps, landmarks) and applies atmosphere tinting.
- `src/renderer/dynamicEntities.ts` updates traffic lights, stop bay, pools of NPC vehicles/pedestrians, and rain.
- `src/renderer/npcModels.ts`, `playerBus.ts`, `lightEffects.ts`, `cockpit.ts` build the shaped low-poly vehicles/pedestrians, the animated player bus, headlights, and driver cockpit.
- `src/renderer/retroPost.ts` applies the 480×270 Bayer dither + color quantization pass.
- `src/hud.ts`, `src/audio.ts`, `src/input.ts` provide the 2D HUD, Web Audio engine, and keyboard/mouse input.
- `src/studio/` + `studio.html` contain the developer Map Studio.

## Requirements

- **Blood** `0.0.28` (includes the `std` store) and **Clang 16+**
- **`wasm-ld`** (on macOS: `brew install lld`; set `BLOOD_WASM_LD=/opt/homebrew/opt/lld/bin/wasm-ld` if it is not auto-detected)
- **Node.js 22+** and npm
- **Python 3** (only for regenerating world data and studio overrides)

## Quick Start

### 1. Verify the Blood simulation core

From the repository root:

```sh
blood check
blood test
```

### 2. Build and run the web app

From `web/`:

```sh
npm ci
npm run build:wasm    # compile at_sim -> web/public/at_sim.wasm
npm run sync:assets   # copy data/*.dat and assets/sfx/*.wav into web/public/
npm run dev           # sync assets and start Vite dev server (http://localhost:5173)
```

Other scripts:

```sh
npm run typecheck     # tsc --noEmit
npm run build         # WASM build + assets + typecheck + production bundle in web/dist/
npm run preview       # serve the production bundle
```

After the page loads, choose the direction on the start screen (`1` Ayazağa → Davutpaşa YTÜ, `2` Davutpaşa YTÜ → Ayazağa), then press **Enter / Space** or click the start button.

To open the developer Map Studio during dev, visit `/studio.html`.

## Controls

| Input | Action |
| --- | --- |
| `W` / `↑` | Throttle |
| `S` / `↓` | Brake (reverse when stopped) |
| `A` / `←`, `D` / `→` | Steer left / right |
| `Space` | Handbrake |
| `F` | Open / close doors (Akbil boarding at stops) |
| `Q` / `E` | Left / right turn signal |
| `L` | Headlights |
| `V` | Wipers |
| `H` | Horn |
| `C` | Toggle cockpit (first-person) / exterior camera |
| `T` | Cycle time of day (morning → noon → golden hour → night) |
| `R` | Toggle rain override |
| `N` | Warp to next stop |
| Right mouse drag | Look around |
| `Z` / `X` | Look left / right |
| `F1` or `U` | Toggle HUD |
| `F2` or `?` | Toggle help hint bar |
| `F3` | Toggle AI debug overlay |

## Real-World 1:1 Data Pipeline

Raw extracts live under `data/raw/`:

- `istanbul_41at.geojsonseq` — OSM extract (buildings, roads, water, parks, traffic signals, crosswalks, trees, walls)
- `istanbul_41at_cop30.asc` — Copernicus 30 m DEM (AAIGrid) from OpenTopography

Route and stop geometry comes from `data/41at_route.geojson` and `data/41at_buildings.geojson`.

Regenerate all `data/*.dat` files with:

```sh
python3 scripts/build_real_world.py
```

The legacy Phase-1 pipeline (`scripts/build_data.py`) builds the basic route/stops/buildings/weather files and can fetch elevation/weather from Open-Meteo.

Generated `data/*.dat` files:

- `route3d.dat`, `stops3d.dat` (Ayazağa → Davutpaşa YTÜ)
- `route3d_ytu_ayazaga.dat`, `stops3d_ytu_ayazaga.dat` (reverse direction)
- `buildings3d.dat`, `buildings_poly.dat`, `roads3d.dat`
- `terrain_grid.dat`, `water_poly.dat`, `parks_poly.dat`
- `osm_props.dat`, `weather.dat`

`web/scripts/sync-assets.mjs` copies these plus `assets/sfx/*.wav` into `web/public/{data,sfx}`.

## Project Structure

```text
.
├── *.blood                  Blood simulation core + sim_tests.blood
├── package.blood            Blood package manifest
├── data/                    Real-world data extracts and generated .dat files
├── assets/sfx/              Engine, Akbil, door, and announcement WAV files
├── scripts/                 Python data pipeline and studio override tools
├── docs/superpowers/plans/  Implementation plans for NOTES.md items
└── web/
    ├── index.html           Main game page
    ├── studio.html          Developer Map Studio page
    ├── src/                 TypeScript frontend, renderer, HUD, audio, WASM bridge
    └── scripts/             WASM build, asset sync, studio plugin, self-checks
```

## Testing & Verification

- **Blood checks & unit tests:**
  ```sh
  blood check
  blood test
  ```
- **Web typecheck and production build:**
  ```sh
  cd web
  npm run typecheck
  npm run build
  ```
- **Renderer self-checks** (run with Node from `web/`):
  ```sh
  node scripts/test-light-effects.ts
  node scripts/test-npc-models.ts
  node scripts/test-player-bus.ts
  ```
- **Studio override tests:**
  ```sh
  python3 scripts/test_studio_overrides.py
  ```

## Credits & Data Sources

- Map data © OpenStreetMap contributors, available under the Open Database License (ODbL).
- Terrain: Copernicus DEM (COP30) distributed via OpenTopography.
- Bus line: İETT 41AT (Ayazağa ↔ Davutpaşa YTÜ), Istanbul.
- Simulation language: [Blood](https://github.com/anomalyco/blood).
- 3D rendering: [Three.js](https://threejs.org/).
- Weather/elevation fallback in the legacy pipeline: Open-Meteo.
