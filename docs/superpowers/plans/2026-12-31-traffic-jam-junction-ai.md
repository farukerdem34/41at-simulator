# Traffic Congestion & Intersection AI Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Reduce unrealistic gridlock and stop junction-mode cars from colliding/derailing at intersections.

**Architecture:** Lower active vehicle ceilings in `traffic.blood`, cap junction-spawned cars, fix collision resolution corrupting junction modes, and add yield/gap-acceptance logic so main-corridor and cross-street cars never enter a junction box occupied by conflicting traffic.

**Tech Stack:** Blood v0.0.28.

**Spec:** `NOTES.md` item 2.

## Global Constraints
- `blood check && blood test` after edits.
- Preserve simulated determinism.
- Existing traffic test "bidirectional traffic stops for red lights and detects collisions" must pass.

## Review Focus
- A cross-street car on an unsignalized junction must yield to an approaching main-corridor car, then go once clear.
- A main-corridor car must brake for a cross/turning car inside the junction box instead of driving through it.
- Collision resolution must not rewrite `CROSS_STRAIGHT` / `SIDE_MERGE_IN` / `MAIN_TURN_OUT` cars into `INCIDENT_HAZARD`.

### Task 1: Density and spawn tuning

**Files:** Modify `traffic.blood`, `sim_tests.blood`
- [ ] Lower `target_traffic_count`: peak 72→48, day 50→34, evening 36→24, night 26→16.
- [ ] Cap junction-mode active cars `j_count >= 10` → `>= 4`; reduce junction spawn frequency (`car_idx % 7 == 0` → `% 11 == 0`).
- [ ] Reduce random curb stops (bucket modulus 197→401, duration 7+→4+).
- [ ] Test: `target_traffic_count` peak/day/evening/night values.

### Task 2: Junction-mode protection from collision hazards

**Files:** Modify `traffic.blood`, `sim_tests.blood`
- [ ] In `resolve_npc_npc_collisions`, only switch a car to `AI_MODE_INCIDENT_HAZARD` when `is_main_corridor_mode(a.ai_mode)` and same for b.
- [ ] Test: place two junction-mode cars overlapping, run collision resolution (via `update_traffic` or expose helper), assert modes stay junction modes and are separated.

### Task 3: Main corridor yields to junction box occupancy

**Files:** Modify `traffic.blood`, `sim_tests.blood`
- [ ] Add `pub fn junction_box_occupied(j: TrafficJunction, cars: [TrafficCar], self_idx: u64) -> bool`: true when any active non-main-mode car is within 12 m of `j` (x/z), or a `SIDE_MERGE_IN`/`MAIN_TURN_OUT` with `turn_t > 0`.
- [ ] Add `pub fn main_corridor_gap_for_cross(j: TrafficJunction, cars: [TrafficCar], bus: BusState, bus_rdist: f64, cross_dir: f64) -> bool`: true if no main-corridor car approaching `j` in either direction/lane within 5 s ETA (|route_dist - j.route_dist| / max(speed, 4)), and bus is not within 18 m approaching.
- [ ] In main corridor (CRUISE/LANE_CHANGE) loop, before integrating, scan junctions 2..45 m ahead; if `junction_box_occupied`, apply IDM stop constraint at the stop line (6 m before junction).
- [ ] Add junction-mode cars in/near our lane to `find_leader_in_lane` as stopped obstacles using sampled route forward/lateral projection (fwd 0..45 m, |lat-lane| < 2.2).
- [ ] Test `junction_box_occupied` with a placed cross car; test main car slows when junction is occupied.

### Task 4: Cross-street & merge gap acceptance

**Files:** Modify `traffic.blood`, `sim_tests.blood`
- [ ] `CROSS_STRAIGHT`: at signalized junction obey cross phase; at unsignalized junction require `main_corridor_gap_for_cross` within 6 m of stop line, braking at stop line otherwise.
- [ ] `SIDE_MERGE_IN`: replace hard-coded `d_j in (-24,24)` check with time-to-junction check across both directions/lanes (ETA < 4.5 s in lane near 4.8), using `main_corridor_gap_for_cross`; remove over-broad bus 22 m blanket (keep only when bus is in right lane/near bay).
- [ ] `MAIN_TURN_OUT` initiation additionally requires no cross car within 14 m of junction and `j_count < 4`.
- [ ] Test: unsignalized cross car holds at stop line with approaching main car, proceeds when clear.
