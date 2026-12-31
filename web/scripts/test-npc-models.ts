import assert from 'node:assert/strict';
import * as THREE from 'three';

// Minimal canvas stub so procedural light textures can be constructed under Node.
const stubCtx = {
  createRadialGradient: () => ({ addColorStop() {} }),
  createLinearGradient: () => ({ addColorStop() {} }),
  createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  putImageData() {},
  fillRect() {},
  set fillStyle(_v: unknown) {},
};
(globalThis as unknown as { document: unknown }).document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => stubCtx }),
};

const { NpcModelFactory, computeGaitPose } = await import('../src/renderer/npcModels.ts');

const factory = new NpcModelFactory();
for (let type = 0; type <= 4; type++) {
  const v = factory.createVehicle(type);
  assert.ok(v.group.children.length >= 10, `vehicle ${type} has body/detail/lamps/wheels/lights`);
  assert.equal(v.wheels.length, 4, `vehicle ${type} has four wheels`);
  assert.equal(v.steerPivots.length, 2, `vehicle ${type} has two front steering pivots`);
  v.group.traverse((obj: { geometry?: { getAttribute: (n: string) => { count: number; getX: (i: number) => number; getY: (i: number) => number; getZ: (i: number) => number } } }) => {
    if (!obj.geometry) return;
    const pos = obj.geometry.getAttribute('position');
    assert.ok(pos.count > 0, 'geometry has vertices');
    const n = Math.min(pos.count, 60);
    for (let i = 0; i < n; i++) {
      const sum = pos.getX(i) + pos.getY(i) + pos.getZ(i);
      assert.ok(Number.isFinite(sum), `vehicle ${type} geometry has finite positions`);
    }
  });
}

for (let i = 0; i < 4; i++) {
  const p = factory.createPedestrian();
  assert.ok(p.group.children.length >= 1, 'pedestrian has body group');
  assert.equal(p.leftHip.children.length, 2, 'left hip holds thigh and knee pivot');
  assert.equal(p.leftElbow.children.length, 1, 'elbow holds forearm');
}

const a = computeGaitPose(0.6);
const b = computeGaitPose(2.1);
assert.notEqual(a.leftHip, b.leftHip);
assert.notEqual(a.leftHip, a.rightHip);
assert.ok(a.leftKnee >= 0 && a.rightKnee >= 0);
assert.ok(Math.abs(a.bob) <= 0.03);

// Pool stability: handles stay tied to their source index while NPCs move/leave
const { DynamicEntitiesManager } = await import('../src/renderer/dynamicEntities.ts');
const emptyWorld = {
  direction: 'ayazaga-to-ytu' as const,
  route: new Float32Array(0), stops: new Float32Array(0), terrain: new Float32Array(0),
  polyBuildings: new Float32Array(0), bldVerts: new Float32Array(0), bldTris: new Float32Array(0),
  boxBuildings: new Float32Array(0), sideRoads: new Float32Array(0), waterTris: new Float32Array(0),
  parkTris: new Float32Array(0), lamps: new Float32Array(0), trees: new Float32Array(0),
  tlights: new Float32Array(0), crosswalks: new Float32Array(0), osmWalls: new Float32Array(0),
  parkedCars: new Float32Array(0), lmSkyscrapers: new Float32Array(0), lmWaters: new Float32Array(0),
  lmGantries: new Float32Array(0), lmFlags: new Float32Array(0), lmWalls: new Float32Array(0),
  stopNames: [], weatherLabel: '',
};
const scene = new THREE.Scene();
const mgr = new DynamicEntitiesManager(scene, emptyWorld as never);
const frame = {
  busX: 0, busY: 0, busZ: 0, nextStopIdx: -1, tripFinished: true, inStopBay: false, boarding: false,
  simTime: 0, isWet: false, headlightsOn: false, nightFactor: 0, windKmh: 0,
};
const carAt = (x: number, z: number, type = 1, speed = 10, id = 0) => {
  const a = new Float32Array(13);
  a[0] = x; a[2] = z; a[5] = type; a[9] = speed; a[12] = id;
  return a;
};
const twoCars = new Float32Array(26);
twoCars.set(carAt(10, 20, 1, 10, 0), 0);
twoCars.set(carAt(30, 20, 3, 10, 1), 13);
mgr.update(scene, { ...frame, simTime: 0 } as never, twoCars, new Float32Array(0), new Float32Array(0), new Float32Array(0));
const pools = (mgr as unknown as { vehicleHandles: Array<{ group: THREE.Group; wheels: THREE.Mesh[] } | null> }).vehicleHandles;
const car0 = pools[0]!;
const car1 = pools[1]!;
assert.ok(car0 && car1 && car0 !== car1, 'distinct per-index handles');
const wheelBefore = car0.wheels[0].rotation.x;
mgr.update(scene, { ...frame, simTime: 0.05 } as never, twoCars, new Float32Array(0), new Float32Array(0), new Float32Array(0));
assert.ok(pools[0] === car0 && pools[1] === car1, 'handles stay stable across frames');
assert.notEqual(car0.wheels[0].rotation.x, wheelBefore, 'wheels spin with speed');
// Removing car 0 must not reassign car 1's handle
mgr.update(scene, { ...frame, simTime: 0.1 } as never, carAt(30, 20, 3, 10, 1), new Float32Array(0), new Float32Array(0), new Float32Array(0));
assert.ok(pools[1] === car1, 'remaining car keeps its handle');
assert.equal(car0.group.visible, false, 'removed car hidden');
mgr.dispose(scene);

console.log('npc models ok');
