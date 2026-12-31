import assert from 'node:assert/strict';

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

console.log('npc models ok');
