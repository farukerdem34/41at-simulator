import assert from 'node:assert/strict';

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

const { PlayerBusModel } = await import('../src/renderer/playerBus.ts');

const model = new PlayerBusModel();
assert.ok(model.group.children.length >= 15, 'bus has body, details, wheels, doors, lamps and beams');

const base = {
  simTime: 1,
  busSpeed: 10,
  frontWheelRad: 0.3,
  doorAnim: 0,
  wiperPhase: 0.5,
  leftSignal: true,
  rightSignal: false,
  headlightsOn: true,
  nightFactor: 0,
  isWet: false,
  braking: false,
  gear: 1,
  busX: 0,
  busY: 0,
  busZ: 0,
  busYaw: 0,
  busPitch: 0,
  busRoll: 0,
  steerWheelDeg: 0,
};

model.update(base as never, 1);
const doorBefore = model.group.children.find((c) => c.type === 'Mesh' && c.position.y === 1.7);
assert.ok(doorBefore, 'door leaf exists');
const zBefore = doorBefore.position.z;
const xBefore = doorBefore.position.x;
model.update({ ...base, simTime: 1.05, doorAnim: 1, braking: true, gear: -1 } as never, 1);
assert.ok(Math.abs(doorBefore.position.z - zBefore) > 0.3, 'door slides open');
assert.ok(doorBefore.position.x < xBefore, 'door clears body when open');

console.log('player bus ok');
