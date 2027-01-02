# One-Way Roads and Legal-Turn Side-Road Navigation

**Status:** Draft for design review  
**Date:** 2027-01-02  
**Scope:** Main 41AT corridor, side-road network, OSM data pipeline, Blood WASM traffic simulation, and Developer Map Studio

## Intent

Roads must not be implicitly bidirectional. NPC vehicles must be able to roam beyond the authored 41AT bus route, using the surrounding road network and making legal turns at junctions. Forward-only, reverse-only, and bidirectional roads must all work in the same model.

The desired result is more varied and realistic ambient traffic, not a destination-based transportation simulation.

## Current State

- `traffic.blood` places main-corridor vehicles on the authored route, alternates their direction, and derives direction from the sign of their lane offset.
- Side roads in `types.blood` are straight renderable `RoadSeg` records. Current junction vehicles perform short scripted crossings/merges but do not continuously navigate the side-road network.
- `scripts/build_real_world.py` imports OSM road class and lane-count hints but discards `oneway` information.
- Route and road `.dat` records have no direction field.
- Studio can create and edit route/road geometry but has no travel-rule property.
- The player bus, stops, pedestrians, and parked cars are route-based. The frontend consumes world-space NPC poses through a 13-float traffic record and does not need to understand road topology.

## Goals

1. Represent bidirectional, forward-only, and reverse-only travel on every main-route and side-road segment.
2. Import OSM one-way semantics without breaking legacy `.dat` files or synthetic data.
3. Build a connected, directed road graph from the active main route and all loaded side roads.
4. Let NPCs roam that graph near the player, continue across junctions, and choose only legal outgoing arcs.
5. Preserve right-hand traffic, car following, collision avoidance, signals/yielding, deterministic behavior, and the existing nearby-traffic performance window.
6. Allow direction rules to survive Studio save/load and override reapplications.
7. Keep the existing frontend NPC rendering contract unchanged.

## Non-Goals

- Destination selection, A* routing, schedules, or complete origin/destination trips.
- OSM turn-restriction relations, lane-connectivity tags, vehicle access restrictions, or detailed `lanes:forward`/`lanes:backward` modeling.
- Pedestrian navigation on the road graph.
- Physically preventing the player bus from driving the wrong way, penalties, or a wrong-way HUD warning.
- New road signs, one-way arrows, or a general road-marking redesign.
- Perfect navigation of malformed OSM geometry or roads outside the loaded simulation area.

## Anti-Goals / Failure Conditions

- Any spawn, turn, recovery, or lane-change path may place an NPC on an arc prohibited by its travel rule.
- Vehicles must not reverse along a one-way arc merely to escape a dead end or collision.
- Crossings at different elevations must not become junctions.
- Vehicles must not visibly teleport or disappear near the player just because a road is disconnected or one-way.
- The player bus route, stops, and trip progression must not be rewritten around NPC topology.
- Unspecified legacy roads must not silently become one-way.

## Approaches Considered

### 1. Legal-turn roaming — selected

NPCs spawn on nearby graph arcs, follow those arcs, and choose a legal outgoing arc at each junction. A continuity bias favors going straight, with deterministic variation for other legal turns. Vehicles outside the active window are recycled.

**Trade-off:** varied network-wide ambient traffic with bounded per-frame work, but trips have no purposeful destination.

### 2. Destination-based routing

Each NPC receives an origin/destination and follows an A* path through the directed graph.

**Trade-off:** more purposeful movement, but adds pathfinding, path storage, disconnected-route handling, and computation that is unnecessary for the requested ambient behavior.

### 3. Authored traffic paths

NPCs follow predefined loops or paths.

**Trade-off:** deterministic and inexpensive, but repetitive and fragile when Studio edits change the network.

## Design

### 1. Travel-Rule Data Model

Add an integer travel rule to both `RoutePoint` and `RoadSeg` (and their Studio record equivalents):

- `0`: bidirectional.
- `1`: forward only, along stored point/endpoint order.
- `-1`: reverse only, opposite stored point/endpoint order.

For a route point, the rule describes the outgoing segment to the next point; the final point inherits the previous segment's rule. For a side road, forward is `(x1,z1) -> (x2,z2)`.

Append the field to existing text records:

```text
# route: x y z is_bridge half_width travel_rule
# roads: x1 y1 z1 x2 y2 z2 half_width road_class is_bridge travel_rule
```

Missing fields parse as `0`, preserving every legacy file as bidirectional. Invalid values are rejected or normalized to `0` consistently in Blood, TypeScript, and Python; the implementation should use one documented choice across all three.

The WASM static render buffers may retain their current strides because travel rules are simulation metadata, not required by the existing renderer.

### 2. OSM Import

Use a shared parser for OSM direction semantics:

- `oneway=yes`, `true`, or `1` -> forward only.
- `oneway=-1` or `reverse` -> reverse only.
- `oneway=no`, `false`, or `0` -> bidirectional.
- Missing/unknown values -> bidirectional unless an OSM-implied rule applies.
- `junction=roundabout` implies forward only unless explicitly `oneway=no`.
- Motorway-style OSM ways follow the standard implied one-way rule unless explicitly `oneway=no`.

Side-road segments retain OSM coordinate order, so their stored rule maps directly.

For the authored bus route, associate route segments with nearby OSM road hints using distance and tangent alignment. Convert an OSM forward/reverse rule into the active route file's coordinate order using the dot product of the route and OSM tangents. If no confident match exists, use bidirectional rather than guessing.

The synthetic `build_data.py` pipeline may emit explicit `0` values or rely on the legacy default.

### 3. Directed Road Graph

Build the graph in Blood during `sim_builder_finalize`, after the active route and shared side roads have loaded. Rebuilding on simulation creation automatically incorporates Studio-produced `.dat` buffers without a second topology pipeline.

The graph contains:

- **Nodes:** merged junction/endpoint positions, including elevation and outgoing adjacency.
- **Undirected source segments:** geometry, width, road class, bridge state, travel rule, and stable source index.
- **Directed arcs:** one arc for a one-way segment; two opposite arcs for a bidirectional segment. Every arc knows its source, from/to nodes, length, heading, legal lane band, and reverse-arc index when one exists.

Graph construction must:

1. Merge coincident/near-coincident endpoints deterministically.
2. Split segments at genuine same-level crossings, including main-route/side-road intersections, rather than requiring intersections to be existing endpoints.
3. Avoid connecting overpasses, bridges, tunnels, or other crossings with meaningful vertical separation. Bridge flags and interpolated elevation both inform this decision.
4. Use spatial buckets/hash lookup rather than an unbounded all-pairs per-frame structure. Build-time pairwise checks may only be used if measurements show they are acceptable for the real data.
5. Produce stable node/arc ordering independent of hash iteration order so turn choices remain deterministic.

Exact snap distances, vertical separation thresholds, spatial-bucket representation, and numeric intersection tolerances are builder decisions to be tuned with real-world topology tests.

The authored `route` array remains unchanged for bus physics, stops, trip progress, pedestrians, and route-relative UI. The graph includes corresponding main-route segments so NPCs can enter and leave the corridor naturally.

### 4. NPC State and Road Following

Replace route-distance-only navigation with graph navigation state on each active NPC:

- Current directed arc and distance along it.
- Current/target legal lane within that arc.
- Selected next arc and turn progress when crossing a node.
- Existing speed, driver style, vehicle type, world pose, signals, and collision state where reusable.

Along an arc, interpolate position/elevation and derive heading from the directed geometry. Offset the vehicle to the right side for its travel direction. On bidirectional roads, opposite arcs use opposite carriageways. On one-way roads, legal lanes use the available carriageway without creating a reverse arc.

At a junction:

1. Enumerate outgoing arcs from the current node.
2. Exclude the current arc's reverse arc when any other legal continuation exists (no casual U-turns).
3. Score continuing straight above left/right turns; use a stable vehicle/node hash for deterministic variation.
4. Reserve/enter the junction only when signal, occupancy, and gap rules permit.
5. Interpolate through a short bounded turn curve into the selected arc and compatible lane, rather than snapping heading at the node.

A bidirectional dead end may use its reverse arc as the only legal continuation. At a one-way dead end with no outgoing arc, the NPC stops; recycle it only once it is outside the player's visible nearby window. Disconnected components are valid and must not cause crashes or illegal fallback arcs.

### 5. Longitudinal Behavior, Lanes, and Collisions

Retain IDM driver parameters and world-space vehicle dimensions, but make leader detection graph-aware:

- Follow vehicles on the same directed arc and into the selected next arc.
- Treat vehicles occupying an upcoming junction as obstacles where appropriate.
- Use local spatial neighbor queries for nearby cross-traffic and collision candidates instead of comparing only `route_dist`.
- Restrict lane changes to legal lanes on the current directed arc. Recovery and NPC/NPC collision resolution must preserve the current legal arc and must never infer direction from lane sign.
- Preserve bus/NPC collision response. After an incident, rejoin only a legal arc/lane; do not reset a side-road NPC onto the authored bus route.

The existing 13-float NPC output remains world-space pose/animation state, so Three.js rendering requires no topology changes.

### 6. Spawning, Density, and Recycling

Keep the existing pool ceiling and time-of-day active-count targets as initial tuning defaults.

Spawn candidates come from directed arcs in a bounded world-space window around the bus, including both main and side roads. A candidate is valid only when:

- Its arc is legal by construction.
- It has sufficient clearance from the bus, other vehicles, and parked obstacles.
- It does not cause obvious visible pop-in close to the player.
- Its local network has a legal continuation, or its dead-end behavior can be handled without visible teleportation.

Recycle vehicles that are far outside the active window. Do not recycle a nearby visible vehicle solely because it is waiting at a signal, yielding, or stopped at a one-way dead end.

Teleporting the bus resets/reseeds nearby traffic through the same graph-aware spawn path.

### 7. Junction Control

Map existing signal records to graph nodes/arcs where possible and preserve main-corridor signal behavior. At unsignalized nodes, use junction-box occupancy and gap acceptance before entering conflicting paths.

Side-road navigation in this iteration does not require a new citywide signal-phase system. Existing signals remain authoritative where mapped; other junctions use deterministic yielding and occupancy rules.

### 8. Player and Other Simulation Systems

**Designer call, not separately confirmed by the user:** travel rules constrain NPCs only. The player bus remains free to drive wrong-way without a new penalty or physical blocker.

The bus continues using the authored `RoutePoint` sequence for physics, elevation, stops, and trip progression. Pedestrians, parked-car generation, landmarks, weather, audio, and frontend frame-state layout remain outside this redesign.

### 9. Studio and Override Persistence

- Add travel-rule parsing/serialization to `RoutePointRec` and `RoadSegRec`, defaulting old content to bidirectional.
- Add a three-option direction selector for road creation/inspection and route-segment inspection.
- New Studio roads default to bidirectional.
- Preserve the field through undo/redo, geometry edits, save/load, playtest buffers, and JSON override computation.
- Extend `scripts/studio_overrides.py` parsing, writing, replacements, edits, and additions so re-running the real-world pipeline does not discard direction rules.
- Regenerate `data/*.dat` from the local raw extracts after the importer changes.

### 10. Compatibility and Degraded Inputs

- Legacy files behave as fully bidirectional graphs.
- An empty side-road set still yields a main-route graph and main-corridor traffic.
- Malformed segments are skipped deterministically without creating arbitrary reverse arcs.
- If graph construction produces no usable arc, traffic remains inactive rather than falling back to direction-from-lane behavior.

## Verification and Acceptance

### Unit and Topology Tests

- Parse legacy, forward, reverse, and bidirectional route/road records in Blood and TypeScript.
- Parse all supported OSM tag forms and implied-rule overrides.
- Bidirectional source segment produces two opposite arcs; forward/reverse sources produce only the correct arc.
- Reversing route coordinate order converts the OSM rule correctly.
- Same-level endpoint/crossing segments connect and split correctly.
- Vertically separated crossings do not connect.
- Turn enumeration never returns a prohibited arc and avoids U-turns unless required at a bidirectional dead end.
- Studio and Python override round-trips preserve travel rules.

### Simulation Tests

- NPC spawning never selects an illegal direction on forward/reverse one-way fixtures.
- A roaming NPC crosses multiple main/side-road junctions while remaining on legal arcs.
- Straight continuation is favored, but legal alternate turns are possible deterministically.
- Lane changes, collisions, incident recovery, recycling, and bus teleport never create wrong-way travel.
- One-way and bidirectional dead ends behave as specified without nearby visible teleportation.
- Existing red-light, collision, junction-yield, density, and real-world 41AT traffic regression tests continue to pass, with route-based fixtures migrated to graph fixtures where necessary.
- The player bus can still traverse the authored route and complete stops unchanged.

### Commands and Real-Data Checks

Run after implementation:

```sh
blood check && blood test
python3 -m unittest scripts/test_studio_overrides.py
python3 scripts/build_real_world.py
cd web && npm run typecheck && npm run build
```

Inspect generated topology counts and run a browser playtest through both route directions, including side roads with forward/reverse one-way rules and at least one elevated crossing.

## Implementation Size and Staging

This is a multi-stage project. The implementation plan should separate:

1. Travel-rule formats/import/persistence.
2. Deterministic graph construction and topology tests.
3. Graph-based NPC movement and legal-turn roaming.
4. Graph-aware spawning, collisions, junction control, and regression migration.
5. Real-data regeneration, frontend/Studio verification, and playtesting.

Numeric geometry tolerances, exact turn-weight values, internal helper names, and spatial-index data structures are left to the builder, provided determinism and the acceptance rules above hold.
