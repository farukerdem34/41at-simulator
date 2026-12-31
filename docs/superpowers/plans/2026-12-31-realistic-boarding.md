# Realistic Passenger Boarding Implementation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make passenger boarding feel physical and varied instead of a fixed 0.70 s Akbil metronome.

**Architecture:** Blood sim (`pedestrians.blood`) adds a deterministic queue for boarding passengers with per-passenger dwell intervals (including occasional slow taps) and varied alighting intervals/offsets. Web audio (`audio.ts`) adds natural pitch/gain jitter to the Akbil click.

**Tech Stack:** Blood v0.0.28 (WASM), Web Audio API.

**Spec:** `NOTES.md` item 1.

## Global Constraints
- Blood: `pub`/`priv`, `let`, no `mut` bindings, `blood check && blood test` after edits.
- Deterministic simulation (no wall-clock randomness in WASM).
- Existing test "pedestrians walk on sidewalks, queue one-by-one for akbil, and alight at terminus" must stay green.

## Review Focus
- Front passenger must not board before reaching the door; queued passengers must not overlap.
- Early door close must still revert all unboarded state-2 passengers to waiting.
- All waiting passengers must still board within the existing 8 s test window.

### Task 1: Deterministic timing helpers + variable intervals

**Files:** Modify `pedestrians.blood`, `sim_tests.blood`

**Interfaces:**
- Produces: `pub fn timing_hash_unit(seed: u64) -> f64`, `pub fn passenger_board_interval(seed: u64) -> f64`, `pub fn passenger_alight_interval(seed: u64) -> f64`.

- [x] Add pure helpers: hash mixes seed with integer LCG steps into `[0,1)`; board interval `0.42 + 0.58 * unit` (+`0.35` when `seed % 9 == 0`), alight interval `0.35 + 0.45 * unit`.
- [x] Test: intervals deterministic, in range, and not identical across seeds.
- [x] Use `passenger_board_interval(p_index + trip.stop_idx*31 + trip.stop_boarded*17)` when boarding; use `passenger_alight_interval(trip.stop_alighted*13 + trip.stop_idx*7)` for alight cooldown; stagger alight target by hash.
- [x] Run `blood check && blood test`.

### Task 2: Queue geometry at front door

**Files:** Modify `pedestrians.blood`

- [x] For state-2 passengers compute queue rank by distance to the front door; rank 0 walks to the door, rank r>0 walks to a point behind the door along bus rear + outward curb direction (`0.62 m` spacing).
- [x] Only the front passenger boards when `akbil_cooldown <= 0.0`; others face the queue ahead / idle.
- [x] Test: after opening doors and stepping, at least two state-2 passengers are at distinct positions (>0.25 m apart) and still all 4 board in 8 s.

### Task 3: Natural Akbil click variation

**Files:** Modify `web/src/audio.ts`

- [x] In `playOneShot`, when key is `akbil`, randomize `playbackRate` within `0.94..1.06` and gain within `0.88..1.0`.
- [x] Verify `npm run typecheck`.
