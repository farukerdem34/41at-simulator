# NPC Models & Animation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace angular box NPC vehicles/pedestrians with shaped low-poly models that animate believably.

**Architecture:** New `web/src/renderer/npcModels.ts` builds shared low-poly geometries with baked directional vertex shading: five vehicle silhouettes (taxi, sedan, minibus, bus, truck) via extruded beveled side profiles + cylinder wheels, and articulated pedestrians (rounded torso/head, two-segment arms/legs, shoes). `dynamicEntities.ts` keeps the pools, updates transforms, wheel spin/steer, gait/idle animation from exported state.

**Tech Stack:** Three.js r172 ExtrudeGeometry/CapsuleGeometry/CylinderGeometry, vertex colors.

**Spec:** `NOTES.md` item 4.

## Global Constraints
- Keep collision dimensions semantically aligned (`vehicle_half_w/l`: car 1.85×4.2, minibus 2.0×5.54, bus 2.36×9.66, truck 2.26×7.14).
- Reuse shared geometries to avoid per-instance geometry explosion; dispose still works.
- Retro low-poly aesthetic; no textures required.

## Review Focus
- Each vehicle type must look distinct and match its physics footprint.
- Wheels must visibly roll (not just steer) with `speed`; stop rolling at 0 speed.
- Pedestrians must have knee/elbow bend, opposite arm swing, and idle sway while waiting (`state == 1`).
- Pool resize/dispose must not leak shared geometry.

### Task 1: Vehicle model builder

**Files:** Create `web/src/renderer/npcModels.ts`, modify `web/src/renderer/dynamicEntities.ts`

**Interfaces:**
- Produces: `createVehicleTemplate(type: number)` returning shared `{ geometries, partTransforms }` and `instantiateVehicle(type, colorIdx)` returning `VehicleHandles` with bodyMat, headMat, brakeMat, blinker mats, wheels[4], taxiTop, glass, type-specific extras.
- Produces: `stepWheelSpin(handles, speed, dt)` and per-wheel angle persistence.

- [ ] Extruded beveled profiles per type with dark glass panels, bumpers, wheel cylinders (tire+hub), lights, roof sign (taxi) or cargo box (truck) or destination board (bus).
- [ ] Replace `createTrafficPool` single-box model with per-type instantiation; map `vtype` to template geometry without non-uniform scale distortion.
- [ ] Animate wheels: rolling angle from `speed * dt / 0.33`, front steering from `steerRad`, body tiny lateral lean from steer/speed.
- [ ] Verify typecheck + build.

### Task 2: Articulated pedestrian model

**Files:** Modify `web/src/renderer/npcModels.ts`, `web/src/renderer/dynamicEntities.ts`

- [ ] Shared geometry: tapered torso/coat, head + hair, upper/lower leg groups with hip/knee pivots, upper/lower arm with shoulder/elbow pivots, shoes.
- [ ] Walk cycle from `walk_phase`: hip swing ±30°, knee bends on recovery, shoulder swing opposite, elbow slight bend, torso bob; waiting (`state == 1`) idle weight-shift/head sway using `simTime` + index; state 4 hidden.
- [ ] Apply coat colors per ped; keep pool count.
- [ ] Verify typecheck + build; add node assert self-check for gait angle pure helper if extracted.
