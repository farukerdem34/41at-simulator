This is a Blood package (`package.blood` + `.blood` files).
Run `blood guide` for syntax/laws, `blood guide std` for typed stdlib signatures, and `blood guide list` for all topics.
Run `blood check` and `blood test` after edits (both auto-sync disk).

## Real-World 1:1 Data Pipeline & Visual Verification
- Raw extracts live under `data/raw/` (`istanbul_41at.geojsonseq` from OSM PBF, `istanbul_41at_cop30.asc` from OpenTopography COP30 DEM).
- Regenerate `data/*.dat` from local raw extracts with: `python3 scripts/build_real_world.py` (or `python3 scripts/build_data.py`).
- Build binary with `blood build -o build/at_sim` and capture verification screenshots at 5 iconic 41AT viewpoints with `./build/at_sim --capture-views` (saves PNGs under `build/shots/`).
