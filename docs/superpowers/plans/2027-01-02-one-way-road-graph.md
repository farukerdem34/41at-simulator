# One-Way Road Graph Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add forward/reverse one-way roads and deterministic legal-turn NPC roaming across the main corridor and full side-road network.

**Architecture:** Append compatible travel-rule metadata to route/road data, then build a deterministic directed graph in Blood during simulation finalization. Keep the authored route for bus physics and trip logic while a new graph-backed traffic manager handles NPC spawning, road following, turns, collisions, and recycling; preserve the existing 13-float NPC render contract.

**Tech Stack:** Blood/WASM, Python 3 standard library, TypeScript, Three.js, Node.js built-in test assertions.

**Spec:** `docs/superpowers/specs/2027-01-02-one-way-road-graph-design.md`

## Global Constraints

- Travel rules are exactly `0 = bidirectional`, `1 = forward along stored endpoints`, `-1 = reverse along stored endpoints`; missing and out-of-range values normalize to `0` in Blood, Python, and TypeScript.
- One-way rules constrain NPCs only. Do not add player wrong-way blockers, penalties, or HUD warnings.
- Do not add destination routing, A*, OSM turn-restriction relations, pedestrian graph navigation, or new runtime dependencies.
- Preserve right-hand traffic, deterministic turn choices, the current traffic pool/time-of-day targets, and the 13-float NPC output layout.
- The player bus, stops, pedestrians, and parked-car generation remain on the authored `RoutePoint` sequence.
- Every behavior change is test-first. Run `blood check && blood test` after Blood edits and the relevant Python/TypeScript tests after their edits.
- Use an isolated worktree at execution time via `superpowers:using-git-worktrees`; keep each task's commit atomic and do not stage unrelated generated files.
- Real data is regenerated only from local extracts with `python3 scripts/build_real_world.py`. WASM production builds use the existing `BLOOD_WASM_LD` setup.

## Review Focus

- Legacy or malformed travel-rule input: it must become bidirectional, never an accidental one-way restriction (Tasks 1 and 3 parser/round-trip tests).
- Same-XZ roads at different elevations: vehicles must not jump between an overpass and the road below (Task 5 grade-separation test).
- One-way dead ends and disconnected components: NPCs must stop without inventing a reverse arc or visibly recycling nearby (Tasks 6–8 tests).
- Reversed route/OSM tangent order: the imported rule must reverse relative to the active route file (Task 2 tangent tests).
- Dense junction conflicts and collision recovery: vehicles must yield and resume on a legal arc rather than resetting onto the bus route (Tasks 8 and 9 simulation regressions).

---

## File Structure

- **Create `road_graph.blood`:** nodes, directed arcs, topology construction, arc poses, legal successors, turn choice, and lane bands.
- **Create `graph_traffic.blood`:** graph-backed NPC pool, motion, spawning, car following, junction behavior, collisions, and recycling.
- **Create `scripts/test_one_way.py`:** OSM tag and route-tangent conversion tests.
- **Modify `types.blood`, `loader.blood`, `sim_tests.blood`:** travel-rule schema, parsers, and Blood tests.
- **Modify `traffic.blood`:** shared `TrafficCar` fields and reusable driver/collision utilities; remove obsolete route-only manager code after graph parity.
- **Modify `wasm_api.blood`:** construct/store the graph and call graph-backed traffic functions.
- **Modify `scripts/build_real_world.py`:** OSM travel-rule import and enriched route/road writers.
- **Modify `scripts/studio_overrides.py`, `scripts/test_studio_overrides.py`:** override persistence.
- **Modify `web/src/studio/{types,datCodec,overrides,tools,ui}.ts`, `web/scripts/test-studio-core.ts`:** Studio travel-rule editing and round-trips.
- **Modify generated `data/*.dat`:** regenerated direction metadata in the final task only.

### Task 1: Blood Travel-Rule Schema and Parsers

**Files:**
- Modify: `types.blood`, `loader.blood`
- Test: `sim_tests.blood`

**Interfaces:**
- Produces: `TRAVEL_BIDIRECTIONAL: i32 = 0`, `TRAVEL_FORWARD: i32 = 1`, `TRAVEL_REVERSE: i32 = -1`.
- Produces: `normalize_travel_rule(value: i32) -> i32`.
- Produces: `RoutePoint.travel_rule: i32` and `RoadSeg.travel_rule: i32`; route point `i` describes segment `i -> i+1`, and the final point inherits the previous rule.

- [ ] **Step 1: Write failing parser tests**

Add `test "travel rules parse forward reverse and legacy defaults"` to `sim_tests.blood`. Parse route/road fixtures with appended `1`, `-1`, `0`, `7`, and no final field. Assert exact normalized values, final-route-point inheritance, and unchanged geometry/width/bridge fields.

- [ ] **Step 2: Verify the tests fail**

Run: `blood check && blood test`  
Expected: compilation failure because `travel_rule` and `normalize_travel_rule` do not exist.

- [ ] **Step 3: Implement the schema and optional fields**

Add the constants/helper and struct fields. In `parse_route_text` and `parse_roads_text`, read the optional sixth/tenth field respectively and normalize it. After route parsing, set the final point's rule to the previous point's rule, or `0` for a single-point route. Update explicit `RoutePoint`/`RoadSeg` literals outside the parsers with `travel_rule: 0` so legacy fixtures continue compiling.

- [ ] **Step 4: Verify Blood compatibility**

Run: `blood check && blood test`  
Expected: all existing and new tests pass.

- [ ] **Step 5: Commit**

```bash
git add types.blood loader.blood sim_tests.blood
git commit -m "add travel rules to road data parsers"
```

### Task 2: OSM One-Way Import and Route-Tangent Conversion

**Files:**
- Modify: `scripts/build_real_world.py`
- Test: `scripts/test_one_way.py`

**Interfaces:**
- Produces: `parse_osm_travel_rule(props: dict) -> int`.
- Produces: `travel_rule_for_route(osm_rule: int, osm_dx: float, osm_dz: float, route_dx: float, route_dz: float) -> int`; returns `0` when `abs(normalized_dot) < 0.5`, otherwise converts sign for route order.
- Produces: `RoadHint(half_width: float, road_class: int, travel_rule: int, dx: float, dz: float)` and `RoadWidthGrid.nearest(px: float, pz: float, max_radius: float = 18.0) -> Optional[RoadHint]`.
- Modifies: route point tuples become `(x, y, z, cum_dist, is_bridge, half_width, travel_rule)`; side-road tuples append `travel_rule`.

- [ ] **Step 1: Write failing OSM and tangent tests**

Cover `yes/true/1 -> 1`, `-1/reverse -> -1`, `no/false/0 -> 0`, missing/unknown `-> 0`, roundabout and `motorway`/`motorway_link` implied forward, and explicit `oneway=no` overriding implied rules. Test aligned, reversed, and perpendicular route tangents. Test legacy route/road writers emit explicit normalized rules.

- [ ] **Step 2: Verify the tests fail**

Run: `PYTHONPATH=scripts python3 -m unittest scripts/test_one_way.py`  
Expected: import failure for the new helpers.

- [ ] **Step 3: Implement import and propagate metadata**

Add the helper and `RoadHint` dataclass. Extend the road-hint grid to retain direction and normalized segment tangent while preserving width/class lookup. For each authored-route segment, use its tangent to convert the matched OSM rule; unmatched or low-alignment one-way hints become `0`. Apply the direct OSM rule to side-road tuples, update all tuple destructuring/`RouteSpatialIndex` layouts, and write the appended fields in both route files and `roads3d.dat`.

- [ ] **Step 4: Verify import tests and existing overrides**

Run: `PYTHONPATH=scripts python3 -m unittest scripts/test_one_way.py scripts/test_studio_overrides.py`  
Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add scripts/build_real_world.py scripts/test_one_way.py
git commit -m "import OSM one-way road rules"
```

### Task 3: Studio and Override Travel-Rule Persistence

**Files:**
- Modify: `web/src/studio/types.ts`, `web/src/studio/datCodec.ts`, `web/src/studio/overrides.ts`, `web/src/studio/tools.ts`, `web/src/studio/ui.ts`
- Modify: `scripts/studio_overrides.py`
- Test: `web/scripts/test-studio-core.ts`, `scripts/test_studio_overrides.py`

**Interfaces:**
- Consumes: Task 1 numeric semantics and Task 2 appended file layout.
- Produces: `export type TravelRule = -1 | 0 | 1`, `normalizeTravelRule(value: unknown) -> TravelRule`, `RoutePointRec.travelRule`, `RoadSegRec.travelRule`, and `ToolOptions.roadTravelRule`.
- Produces: Python override support for `travel_rule` in route replacement and road add/edit/write operations.

- [ ] **Step 1: Write failing Studio and override tests**

Extend sample route/road data with `1` and `-1`; assert parsing, serialization, playtest buffers, `computeStudioOverrides`, undo/redo snapshots, and new-road default `0`. Add a Python regression that applies route/road overrides twice and confirms travel rules survive unchanged. Include malformed values and legacy records, asserting `0`.

- [ ] **Step 2: Verify the tests fail**

Run: `node --experimental-strip-types web/scripts/test-studio-core.ts` and `PYTHONPATH=scripts python3 -m unittest scripts/test_studio_overrides.py`  
Expected: assertions fail because the new property is absent or dropped.

- [ ] **Step 3: Implement end-to-end persistence and controls**

Add/normalize `travelRule` in TypeScript records and codecs. Include it in override payloads, route replacement types, gizmo/undo snapshots, and new road records. Add three-option selectors (`0` Çift Yön, `1` İleri Tek Yön, `-1` Ters Tek Yön) to road creation, road inspection, and route-point inspection. Mirror the field through every Python route/road parse/write/replace/edit/add path.

- [ ] **Step 4: Verify Studio and type safety**

Run: `node --experimental-strip-types web/scripts/test-studio-core.ts`, `PYTHONPATH=scripts python3 -m unittest scripts/test_studio_overrides.py`, and `npm --prefix web run typecheck`  
Expected: all pass.

- [ ] **Step 5: Commit**

```bash
git add web/src/studio/types.ts web/src/studio/datCodec.ts web/src/studio/overrides.ts web/src/studio/tools.ts web/src/studio/ui.ts web/scripts/test-studio-core.ts scripts/studio_overrides.py scripts/test_studio_overrides.py
git commit -m "persist one-way rules in map studio"
```

### Task 4: Directed Graph Primitives

**Files:**
- Create: `road_graph.blood`
- Test: `sim_tests.blood`

**Interfaces:**
- Consumes: `RoutePoint` and `RoadSeg` from Task 1.
- Produces: `RoadNode { x, y, z, out_arcs: Vec<u64> }`.
- Produces: `RoadArc { source_kind: i32, source_idx: u64, from_node: u64, to_node: u64, reverse_arc: i64, x1, y1, z1, x2, y2, z2, length, half_width: f64, road_class: i32, is_bridge: bool }`; coordinates are already in travel direction and `reverse_arc == -1` means none.
- Produces: `RoadGraph { nodes: Vec<RoadNode>, arcs: Vec<RoadArc> }`, `build_road_graph(route: [RoutePoint], roads: [RoadSeg]) -> RoadGraph`, and `sample_road_arc(arcs: [RoadArc], arc_idx: u64, dist: f64) -> RouteDistPose`.
- Produces: `GraphJunction { node_idx: u64, tlight_idx: i64 }` for later tasks.

- [ ] **Step 1: Write failing arc and pose tests**

For one bidirectional segment, assert two opposite arcs, swapped endpoints, and valid reverse indices. For forward/reverse fixtures, assert exactly one correctly oriented arc and `reverse_arc == -1`. Sample forward/reverse arc midpoints and assert position, heading, pitch, and clamped distance. Include empty roads and degenerate segments.

- [ ] **Step 2: Verify the tests fail**

Run: `blood check && blood test`  
Expected: graph types/functions are undefined.

- [ ] **Step 3: Implement endpoint graph construction**

Create the graph module. Merge endpoint keys deterministically with a `0.75 m` XZ tolerance only when endpoint elevation differs by no more than `1.0 m`; skip segments shorter than `0.10 m`. Add main-route arcs before side-road arcs, forward arc before reverse arc, and populate node outgoing lists in that stable order. Implement linear arc pose sampling with the same right-normal/yaw conventions as `sample_route_at_dist`.

- [ ] **Step 4: Verify graph primitives**

Run: `blood check && blood test`  
Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add road_graph.blood sim_tests.blood
git commit -m "add directed road graph primitives"
```

### Task 5: Crossing Splits and Grade Separation

**Files:**
- Modify: `road_graph.blood`
- Test: `sim_tests.blood`

**Interfaces:**
- Consumes: Task 4 graph types and `build_road_graph`.
- Produces: the same graph API with same-level interior intersections split before directed arcs are emitted.

- [ ] **Step 1: Write failing topology tests**

Cross a horizontal main-route segment and vertical side road at their midpoints; assert one shared crossing node, four split source pieces, and eight directed arcs. Repeat with `6 m` vertical separation and assert no crossing connection/split. Add T-junction, shared-endpoint, duplicate-intersection, and deterministic repeat-build assertions.

- [ ] **Step 2: Verify the topology tests fail**

Run: `blood check && blood test`  
Expected: midpoint crossing remains disconnected.

- [ ] **Step 3: Implement split collection and filtered intersections**

Collect interior intersection parameters per source segment, including T-junction projections, then split once at sorted unique parameters. Connect a crossing only when interpolated elevation differs by at most `3.0 m` and either the difference is at most `1.0 m` or neither source segment has `is_bridge`; otherwise treat it as grade-separated. Use deterministic spatial buckets for candidate pairs and stable `(source_idx, parameter)` ordering; do not change the public graph API.

- [ ] **Step 4: Verify topology and existing behavior**

Run: `blood check && blood test`  
Expected: all graph and existing tests pass.

- [ ] **Step 5: Commit**

```bash
git add road_graph.blood sim_tests.blood
git commit -m "connect same-level road intersections"
```

### Task 6: Legal Successors, Turn Choice, and Lane Bands

**Files:**
- Modify: `road_graph.blood`
- Test: `sim_tests.blood`

**Interfaces:**
- Produces: `legal_next_arcs(graph: RoadGraph, arc_idx: u64) -> Vec<u64>`.
- Produces: `choose_next_arc(graph: RoadGraph, arc_idx: u64, vehicle_id: u64) -> i64`; returns `-1` at a one-way dead end.
- Produces: `legal_lane_offsets(graph: RoadGraph, arc_idx: u64) -> Vec<f64>` and `nearest_legal_lane(graph: RoadGraph, arc_idx: u64, lane: f64) -> f64`.

- [ ] **Step 1: Write failing successor and lane tests**

Assert no reverse candidate when another exit exists, reverse as the only bidirectional dead-end exit, and no candidate at a one-way dead end. At a straight/right junction, scan vehicle IDs `0..99` and assert deterministic repeated choices, at least one straight-biased choice, and at least one legal right turn. Assert bidirectional arcs use the right-hand band and one-way arcs never gain a reverse lane.

- [ ] **Step 2: Verify the tests fail**

Run: `blood check && blood test`  
Expected: successor/lane functions are undefined.

- [ ] **Step 3: Implement deterministic policy**

Exclude the current reverse arc unless it is the only exit. Use a stable integer hash of `(vehicle_id, to_node)`; choose the maximum-heading-dot straight continuation with `70%` probability when alternatives exist, otherwise choose among non-U-turn alternatives in stable arc order. For directed bidirectional arcs return right-side offsets `[2.0]` or `[2.0, 4.8]` when width permits; for one-way arcs return `[0.0]` below `5.0 m` half-width and `[-1.8, 1.8]` otherwise. Clamp nearest-lane selection to those exact sets.

- [ ] **Step 4: Verify policy tests**

Run: `blood check && blood test`  
Expected: all tests pass and repeated runs give identical choices.

- [ ] **Step 5: Commit**

```bash
git add road_graph.blood sim_tests.blood
git commit -m "choose legal turns and lanes deterministically"
```

### Task 7: Graph-Based Vehicle Motion

**Files:**
- Modify: `traffic.blood`
- Create: `graph_traffic.blood`
- Test: `sim_tests.blood`

**Interfaces:**
- Consumes: `RoadGraph`, arc poses, `choose_next_arc`, and lane helpers.
- Adds to `TrafficCar`: `arc_idx: u64`, `arc_dist: f64`, `next_arc_idx: i64`; existing `turn_t` stores normalized node-turn progress. Legacy `direction` no longer determines graph legality.
- Produces: `make_graph_car(graph: RoadGraph, arc_idx: u64, vehicle_id: u64) -> TrafficCar`.
- Produces: `sync_graph_car_pose(mut car: TrafficCar, graph: RoadGraph)` and `advance_graph_car(mut car: TrafficCar, graph: RoadGraph, dt: f64)`.

- [ ] **Step 1: Write failing motion tests**

Create a three-segment directed chain with a legal turn. Advance a car in small `dt` steps and assert it crosses at least two nodes, follows the selected arc, has no node-handoff position jump greater than `1.0 m`, and has no instantaneous `180°` heading flip except at a legal dead-end U-turn. Assert forward/reverse one-way cars never enter a prohibited arc, a bidirectional dead end U-turns, and a one-way dead end stops on its final arc.

- [ ] **Step 2: Verify the tests fail**

Run: `blood check && blood test`  
Expected: new fields/functions are undefined.

- [ ] **Step 3: Implement road and turn motion**

Initialize all existing vehicle fields plus graph state. Give legacy route-only constructors `arc_idx: 0`, `arc_dist: route_dist`, and `next_arc_idx: -1` so they continue compiling until Task 9. Move along the current directed arc, select successors through Task 6, and interpolate a bounded quadratic turn from current to next arc/lane using `turn_t`; never snap directly to a prohibited or reverse arc. At a true one-way dead end set speed to zero and retain `arc_idx`. Keep world pose/yaw/pitch and render-facing fields synchronized.

- [ ] **Step 4: Verify motion tests**

Run: `blood check && blood test`  
Expected: all tests pass.

- [ ] **Step 5: Commit**

```bash
git add traffic.blood graph_traffic.blood sim_tests.blood
git commit -m "move NPC vehicles along directed road arcs"
```

### Task 8: Graph Traffic Pool, Following, Collisions, and Recycling

**Files:**
- Modify: `graph_traffic.blood`, `traffic.blood`
- Test: `sim_tests.blood`

**Interfaces:**
- Produces: `init_graph_traffic(graph: RoadGraph, bus: BusState, parked: [ParkedCar], time_hours: f64) -> Vec<TrafficCar>`.
- Produces: `clear_graph_traffic_near_bus(mut cars: Vec<TrafficCar>, graph: RoadGraph, bus: BusState, parked: [ParkedCar])`.
- Produces: `update_graph_traffic(mut cars: Vec<TrafficCar>, graph: RoadGraph, bus: BusState, parked: [ParkedCar], junctions: [GraphJunction], sim_time: f64, time_hours: f64, horn_pressed: bool, dt: f64) -> TrafficStepEvents`.
- Produces: `resolve_graph_traffic_collisions(mut bus: BusState, mut cars: Vec<TrafficCar>, graph: RoadGraph) -> bool`.

- [ ] **Step 1: Write failing pool and recovery tests**

Use mixed one-way/bidirectional components to assert all initial/recycled spawns are legal and at least `70 m` from the bus, time-of-day pool targets are retained, and vehicles beyond `650 m` recycle. Assert same-arc/next-arc leaders brake with IDM, lane changes stay in Task 6 sets, collision displacement preserves legal arcs, a visible one-way-dead-end car is not recycled before it is beyond `650 m`, and an empty/unusable graph produces no active traffic.

- [ ] **Step 2: Verify the tests fail**

Run: `blood check && blood test`  
Expected: graph pool functions are undefined.

- [ ] **Step 3: Implement the graph-backed manager**

Reuse `TRAFFIC_POOL_SIZE`, driver profiles, `target_traffic_count`, and IDM. Spawn on stable arc candidates between `70 m` and `520 m` from the bus with clearance checks; recycle beyond `650 m`. Add same/next-arc leader detection, local spatial collision candidates, legal lane changes, bus/NPC response, and graph-safe incident recovery. Keep junctions as a parameter so Task 9 can add controls without another public signature change.

- [ ] **Step 4: Verify manager regressions**

Run: `blood check && blood test`  
Expected: all tests pass with no direction-from-lane fallback.

- [ ] **Step 5: Commit**

```bash
git add graph_traffic.blood traffic.blood sim_tests.blood
git commit -m "manage ambient traffic on the road graph"
```

### Task 9: Junction Control and WASM Integration

**Files:**
- Modify: `graph_traffic.blood`, `road_graph.blood`, `traffic.blood`, `wasm_api.blood`
- Test: `sim_tests.blood`

**Interfaces:**
- Produces: `build_graph_junctions(graph: RoadGraph, tlights: [TrafficLight]) -> Vec<GraphJunction>`; unmatched entries use `tlight_idx == -1` for unsignalized nodes.
- Produces: `graph_junction_clear(graph: RoadGraph, cars: [TrafficCar], bus: BusState, self_idx: u64, node_idx: u64) -> bool`.
- Modifies: `SimApp.road_graph: RoadGraph`; `sim_builder_finalize` constructs it before traffic initialization, and simulation/teleport/collision calls use Task 8 interfaces.

- [ ] **Step 1: Write failing integration and junction tests**

Assert signalized graph nodes hold conflicting traffic during red and release during green, unsignalized vehicles yield to occupied boxes/approaching traffic, and recovery resumes legally. Migrate the existing red-light, junction-yield, collision, density, and real-world 41AT fixtures to graph entry points. Assert bus stop/trip fixtures and the 13-float traffic output remain unchanged.

- [ ] **Step 2: Verify the tests fail**

Run: `blood check && blood test`  
Expected: graph junction/integration symbols are missing or the app still calls route-only traffic.

- [ ] **Step 3: Integrate graph traffic and remove the obsolete manager**

Map each existing traffic light to the nearest compatible graph node within `18.0 m`; leave unmatched signals unattached and create deterministic `tlight_idx == -1` records for unsignalized junction nodes. Apply existing phase timing plus occupancy/gap acceptance in `update_graph_traffic`. Build/store the graph during finalization, initialize/reseed/update/collide through graph APIs, and remove route-only spawn/update/junction code while retaining shared utilities and unchanged render serialization.

- [ ] **Step 4: Verify complete Blood behavior**

Run: `blood check && blood test`  
Expected: all existing and migrated tests pass, including real-world traffic movement.

- [ ] **Step 5: Commit**

```bash
git add graph_traffic.blood road_graph.blood traffic.blood wasm_api.blood sim_tests.blood
git commit -m "integrate legal-turn traffic into the simulator"
```

### Task 10: Real-World Data and Full Product Verification

**Files:**
- Regenerate: `data/route3d.dat`, `data/route3d_ytu_ayazaga.dat`, `data/roads3d.dat`, and any files changed by existing Studio overrides
- Modify only if verification exposes a scoped defect: files owning that defect and its regression test

**Interfaces:**
- Consumes: all previous task APIs and generated data formats.

- [ ] **Step 1: Regenerate and inspect real-world direction metadata**

Run: `python3 scripts/build_real_world.py`  
Expected: local pipeline completes; both route files and `roads3d.dat` contain appended normalized rules, with forward and reverse examples present and legacy overrides preserved.

- [ ] **Step 2: Run all automated verification**

Run: `blood check && blood test`, `PYTHONPATH=scripts python3 -m unittest scripts/test_one_way.py scripts/test_studio_overrides.py`, `node --experimental-strip-types web/scripts/test-studio-core.ts`, and `npm --prefix web run build`  
Expected: all tests pass and production WASM/site build succeeds.

- [ ] **Step 3: Browser-playtest both route directions**

Verify continuous NPC travel on main and side roads, no wrong-way arcs, stable junction yielding, no nearby visible recycling, no overpass connections, unchanged bus stops/trip progression, and editable Studio travel rules surviving save/playtest/reload. If a defect is found, add its failing regression before fixing and rerun Steps 1–2.

- [ ] **Step 4: Commit generated data and any verified fixes separately**

```bash
git add data/route3d.dat data/route3d_ytu_ayazaga.dat data/roads3d.dat
git commit -m "regenerate roads with one-way metadata"
# Commit any scoped verification fix separately with its regression test.
```
