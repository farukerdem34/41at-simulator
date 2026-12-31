# Player Bus Model & Animation Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace the boxy 3rd-person player bus with a shaped IETT bus and add real animation (wheels, steering, doors, wipers, signals, brake/head lights).

**Architecture:** Extract exterior bus construction from `cockpit.ts` into new `web/src/renderer/playerBus.ts` returning a `PlayerBusModel` (group + handles). Build body from beveled extruded side profile, separate glazing/roof/stripes/details, cylinder wheels, animated front/mid doors, wipers, mirrors, destination sign, signal/brake/head lamps (reuses `lightEffects.ts` headlight rig).

**Tech Stack:** Three.js r172, TypeScript.

**Spec:** `NOTES.md` item 4.1.

## Global Constraints
- `BusRigRenderer.update(state)` keeps its public behavior and first-person cockpit unchanged.
- Exterior model origin matches old layout (bus center at ground, forward +Z, right -X) so pose offsets stay valid.
- Dispose remains handled (scene teardown in main reloads scene).

## Review Focus
- Wheels roll with distance (`frontWheelRad`) and front wheels steer with steering input.
- Both doors visibly open/close driven by `doorAnim`.
- Turn signals blink on the correct side; brake lights brighten when braking; wipers sweep when wet/on.
- Body shape reads as a modern rounded IETT bus from all angles, not stacked boxes.

### Task 1: Extracted exterior model

**Files:** Create `web/src/renderer/playerBus.ts`, modify `web/src/renderer/cockpit.ts`

**Interfaces:**
- Produces: `class PlayerBusModel { group; update(state: FrameState): void; dispose? }`; `cockpit.ts` constructs it and delegates exterior updates.

- [x] Build extruded beveled side-profile body (~2.55 w × 3.15 h × 11.4 l) yellow with white roof, dark window band, wheel arches/cylinders, bumpers, mirrors, destination board, AC pod, roof hatches.
- [x] Build door groups (front right 2-leaf, middle right 2-leaf) with glass; wiper groups on windshield; lamp meshes with materials for head, brake, reverse, left/right signal.
- [x] Place headlight rig (from lightEffects) and brake glow; add wheels with pivots for spin/steer.
- [x] `update(state)`: position/rotation with pitch+yaw+roll; wheels spin by `frontWheelRad` and front steer by `steerWheelDeg * 0.6` clamped ±35°; doors rotate/slide by `doorAnim`; wipers by `wiperPhase` when `isWet`; signals blink with `sin(simTime*7.5)`; brake/reverse/headlight materials driven by state.
- [x] Verify `npm run typecheck`, `npm run build`.
