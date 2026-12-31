# Realistic Evening Headlights Plan

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Replace the flat translucent quad with believable night headlights for the player bus and NPC traffic.

**Architecture:** New `web/src/renderer/lightEffects.ts` owns procedural gradient textures, additive light pools, volumetric cone quads, and lens glow sprites. `cockpit.ts` uses it for the player bus (first- and third-person) and `dynamicEntities.ts` for NPC vehicles. Light intensity derives from `headlightsOn`, `nightFactor`, and `isWet`.

**Tech Stack:** Three.js r172 (CanvasTexture, Sprite, additive MeshBasicMaterial), TypeScript.

**Spec:** `NOTES.md` item 3.

## Global Constraints
- Retro pipeline stays 480x270, pixelated, no WebGL2 features beyond current renderer.
- Headlights must not bleed through when off in daylight.
- Existing cockpit cluster and controls unchanged.

## Review Focus
- First-person evening view must show soft widening road illumination ahead, not a hard-edged trapezoid.
- Third-person exterior must show lens glow + forward beam + ground pools.
- NPC vehicles show glow/pools only at night/wet or when state says lights on.

### Task 1: Shared light effect module

**Files:** Create `web/src/renderer/lightEffects.ts`

**Interfaces:**
- Produces: `computeBeamIntensity(headlightsOn: boolean, nightFactor: number, isWet: boolean): number` (pure, testable), `createGlowTexture()`, `createBeamPoolTexture()`, `createHeadlightRig(color?: number)` with `.group`, `.setIntensity(v)`, `.dispose()`.

- [ ] Canvas 64x64 radial glow texture (white center → transparent) and 64x128 elongated elliptical pool texture with soft falloff; generated once and shared.
- [ ] Rig contains: two lens glow sprites (`THREE.Sprite`, additive), two ground pools (`PlaneGeometry` rotated flat, additive, `depthWrite:false`, opacity scaled), and two cone volumes (crossed quads or cone with vertical gradient) for visible beam shaft.
- [ ] `setIntensity(0..1)` updates pool/cone/glow opacity/visibility; group positioned/rotated by caller.
- [ ] Assert self-check in `web/scripts/test-light-effects.ts` for `computeBeamIntensity` (0 in daylight off; >0 at night; max when on) runnable with `node --experimental-strip-types`.

### Task 2: Player bus headlights

**Files:** Modify `web/src/renderer/cockpit.ts`

- [ ] Remove hard-edged `beamMat` quad strips; add `HeadlightRig` attached to bus pose in both first- and third-person (first-person beam starts ahead of windshield so it is visible on road, y≈0.08; exterior starts at front lamps y≈0.85).
- [ ] Add lens glow sprites at exterior headlight positions and red brake glow when braking.
- [ ] Drive `rig.setIntensity(computeBeamIntensity(...))`; wet boosts pool spread/opacity slightly.

### Task 3: NPC headlight beams & glow

**Files:** Modify `web/src/renderer/dynamicEntities.ts`

- [ ] Add compact per-vehicle headlight rig (two glow sprites, one shared-shape forward ground pool, two tail glow sprites) reused per pool via shared geometry/material instances; visible only when lights on.
- [ ] Set intensity per vehicle using `computeBeamIntensity` plus local `flashing`/braking; hide pools for vehicles beyond ~140 m from camera/bus.
- [ ] Verify `npm run typecheck`, `npm run build:wasm`, `npm run build`.
