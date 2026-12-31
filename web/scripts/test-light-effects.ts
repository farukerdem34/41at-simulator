import assert from 'node:assert/strict';
import { computeBeamIntensity } from '../src/renderer/lightEffects.ts';

assert.equal(computeBeamIntensity(false, 0, false), 0, 'dry daytime headlights off should be dark');
assert.equal(computeBeamIntensity(true, 0, false), 1, 'manual switch gives full intensity');
assert.ok(computeBeamIntensity(false, 0.95, false) > 0.7, 'evening auto beams should be strong');
assert.ok(computeBeamIntensity(false, 0.5, false) > 0.1, 'dusk auto beams should start');
assert.ok(computeBeamIntensity(false, 0, true) > 0.05, 'rain should show faint lights');
assert.ok(computeBeamIntensity(true, 0.9, true) <= 1, 'intensity clamps to 1');

console.log('light effects ok');
