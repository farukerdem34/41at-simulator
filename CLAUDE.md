This is a Blood package (`package.blood` + `.blood` files) targeting WebAssembly (`wasm32-unknown-unknown --emit cdylib`), paired with a Three.js 8-bit nostalgic web frontend under `web/`.

Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after Blood edits (both auto-sync disk).

## Architecture
- **Blood WASM Simulation Core (repo root):** `types.blood`, `physics.blood`, `traffic.blood`, `pedestrians.blood`, `world_props.blood`, `landmarks.blood`, `atmosphere.blood`, `loader.blood`, `render.blood`, and `wasm_api.blood` (`@export` bridge via `std.hot` state handles, no `std.Unsafe`, no `std.sys.Fs` in exported code).
- **Web Frontend (`web/`):** Vite + TypeScript + Three.js (WebGL2).
  - Fetches `data/*.dat` in parallel and feeds them into Blood WASM (`sim_builder_load_file` -> `sim_builder_finalize`).
  - Renders static & dynamic 3D world and 3D IETT cockpit at a low internal resolution (`480x270`) with `image-rendering: pixelated` and a 4x4 Bayer ordered dithering + color quantization post-pass.
  - Renders a 2D `<canvas>` HUD matching the 1280x720 layout and a `CanvasTexture` cockpit instrument cluster.
  - Plays `assets/sfx/*.wav` and procedural Web Audio SFX through an 8-bit bitcrusher master stage.

## Real-World 1:1 Data Pipeline
- Raw extracts live under `data/raw/` (`istanbul_41at.geojsonseq` from OSM PBF, `istanbul_41at_cop30.asc` from OpenTopography COP30 DEM).
- Regenerate `data/*.dat` from local raw extracts with: `python3 scripts/build_real_world.py` (or `python3 scripts/build_data.py`).

## Build & Verify
- Requires `wasm-ld` (on macOS: `brew install lld`, `BLOOD_WASM_LD=/opt/homebrew/opt/lld/bin/wasm-ld`).
- Blood checks & unit tests: `blood check && blood test`
- Web build & dev commands (from `web/`):
  - `npm run build:wasm` — compile `at_sim` to `web/public/at_sim.wasm`
  - `npm run sync:assets` — copy `data/*.dat` and `assets/sfx/*.wav` into `web/public/`
  - `npm run typecheck` — run `tsc --noEmit`
  - `npm run dev` — sync assets and start Vite dev server
  - `npm run build` — build WASM, sync assets, typecheck, and bundle production static site in `web/dist/`
