import * as THREE from 'three';
import { type FrameState, ROUTE_STRIDE, type StaticWorldBuffers, TRAFFIC_STRIDE } from '../wasm/bridge.ts';
import { computeBeamIntensity } from './lightEffects.ts';
import {
  animatePedestrian,
  NpcModelFactory,
  type PedHandles,
  updateVehicleWheels,
  type VehicleHandles,
} from './npcModels.ts';

interface TrafficLightMesh {
  redMat: THREE.MeshStandardMaterial;
  yelMat: THREE.MeshStandardMaterial;
  grnMat: THREE.MeshStandardMaterial;
  routeDist: number;
  phaseOffset: number;
}

const COAT_COLORS = [0x2a4062, 0x913438, 0xbca27a, 0x3e5c40, 0x7a683e, 0x4c4e56];
const CAR_COLORS = [0xebedf0, 0xb4bac4, 0x2c4876, 0x9e3232, 0x405446, 0x282b30];
const TRAFFIC_CULL_DIST = 280;
const PED_CULL_DIST = 165;

export class DynamicEntitiesManager {
  private readonly rootGroup = new THREE.Group();
  private readonly factory = new NpcModelFactory();
  private readonly vehicleHandles: Array<VehicleHandles | null> = [];
  private readonly vehicleTypes: number[] = [];
  private readonly vehicleSeen: number[] = [];
  private readonly pedHandles: Array<PedHandles | null> = [];
  private readonly pedSeen: number[] = [];
  private readonly tlightList: TrafficLightMesh[] = [];
  private readonly stopBayGroup = new THREE.Group();
  private readonly stopBayFillMat: THREE.MeshBasicMaterial;
  private readonly stopBayBorderMat: THREE.MeshBasicMaterial;
  private readonly stopBeaconMesh: THREE.Mesh;
  private readonly rainLines: THREE.LineSegments;
  private readonly rainPositions: Float32Array;
  private readonly stops: Float32Array;
  private readonly route: Float32Array;
  private lastStopIdx = -1;
  private lastSimTime = 0;
  private frameId = 0;

  constructor(scene: THREE.Scene, world: StaticWorldBuffers) {
    this.stops = world.stops;
    this.route = world.route;
    scene.add(this.rootGroup);

    // Traffic Lights
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x3e4248, roughness: 0.65, metalness: 0.25 });
    const housingMat = new THREE.MeshStandardMaterial({ color: 0x1c1e22, roughness: 0.7, metalness: 0.15 });
    for (let i = 0; i < world.tlights.length; i += 6) {
      const x = world.tlights[i];
      const y = world.tlights[i + 1];
      const z = world.tlights[i + 2];
      const yaw = (world.tlights[i + 3] * Math.PI) / 180;
      const routeDist = world.tlights[i + 4];
      const phaseOffset = world.tlights[i + 5];

      const g = new THREE.Group();
      g.position.set(x, y, z);
      g.rotation.y = yaw;

      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 5.4, 6), poleMat);
      pole.position.y = 2.7;
      pole.castShadow = true;
      pole.receiveShadow = true;
      g.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.14, 0.14), poleMat);
      arm.position.set(1.6, 5.2, 0);
      arm.castShadow = true;
      g.add(arm);

      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.15, 0.32), housingMat);
      housing.position.set(2.6, 4.95, 0);
      housing.castShadow = true;
      g.add(housing);

      const redMat = new THREE.MeshStandardMaterial({
        color: 0x441616,
        emissive: 0xff2d28,
        emissiveIntensity: 0,
        roughness: 0.3,
      });
      const yelMat = new THREE.MeshStandardMaterial({
        color: 0x443412,
        emissive: 0xffc319,
        emissiveIntensity: 0,
        roughness: 0.3,
      });
      const grnMat = new THREE.MeshStandardMaterial({
        color: 0x143e20,
        emissive: 0x2de85f,
        emissiveIntensity: 0,
        roughness: 0.3,
      });

      const lensGeo = new THREE.BoxGeometry(0.22, 0.22, 0.05);
      const redLens = new THREE.Mesh(lensGeo, redMat);
      redLens.position.set(2.6, 5.28, -0.17);
      const yelLens = new THREE.Mesh(lensGeo, yelMat);
      yelLens.position.set(2.6, 4.95, -0.17);
      const grnLens = new THREE.Mesh(lensGeo, grnMat);
      grnLens.position.set(2.6, 4.62, -0.17);
      g.add(redLens, yelLens, grnLens);

      this.rootGroup.add(g);
      this.tlightList.push({ redMat, yelMat, grnMat, routeDist, phaseOffset });
    }

    // Active Stop Bay Outline + Floating Green Beacon
    this.stopBayGroup.rotation.order = 'YXZ';
    this.stopBayFillMat = new THREE.MeshBasicMaterial({
      color: 0xeeb22e,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    this.stopBayBorderMat = new THREE.MeshBasicMaterial({ color: 0xeeb22e });

    const bayFill = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.02, 14.8), this.stopBayFillMat);
    const b1 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 15.0), this.stopBayBorderMat);
    b1.position.x = 1.65;
    const b2 = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 15.0), this.stopBayBorderMat);
    b2.position.x = -1.65;
    const b3 = new THREE.Mesh(new THREE.BoxGeometry(3.46, 0.03, 0.18), this.stopBayBorderMat);
    b3.position.z = 7.45;
    const b4 = new THREE.Mesh(new THREE.BoxGeometry(3.46, 0.03, 0.18), this.stopBayBorderMat);
    b4.position.z = -7.45;
    this.stopBayGroup.add(bayFill, b1, b2, b3, b4);
    this.rootGroup.add(this.stopBayGroup);

    this.stopBeaconMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.55, 1.1, 8),
      new THREE.MeshBasicMaterial({ color: 0x2ee066, transparent: true, opacity: 0.82 }),
    );
    this.rootGroup.add(this.stopBeaconMesh);

    // 3D Rain Streaks (180 drops * 2 vertices * 3 floats)
    this.rainPositions = new Float32Array(180 * 6);
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainLines = new THREE.LineSegments(
      rainGeo,
      new THREE.LineBasicMaterial({ color: 0xc3dcf5, transparent: true, opacity: 0.72 }),
    );
    this.rainLines.frustumCulled = false;
    this.rootGroup.add(this.rainLines);
  }

  dispose(scene: THREE.Scene): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    this.rootGroup.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
        geos.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) mats.add(m);
        } else {
          mats.add(obj.material);
        }
      } else if (obj instanceof THREE.Sprite) {
        mats.add(obj.material);
      }
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    scene.remove(this.rootGroup);
    this.vehicleHandles.length = 0;
    this.vehicleTypes.length = 0;
    this.vehicleSeen.length = 0;
    this.pedHandles.length = 0;
    this.pedSeen.length = 0;
    this.tlightList.length = 0;
  }

  private ensureVehicle(index: number, type: number): VehicleHandles {
    const existing = this.vehicleHandles[index];
    if (existing && this.vehicleTypes[index] === type) {
      return existing;
    }
    if (existing) {
      this.rootGroup.remove(existing.group);
    }
    const handles = this.factory.createVehicle(type);
    handles.group.visible = false;
    this.rootGroup.add(handles.group);
    this.vehicleHandles[index] = handles;
    this.vehicleTypes[index] = type;
    return handles;
  }

  private ensurePed(index: number): PedHandles {
    const existing = this.pedHandles[index];
    if (existing) return existing;
    const handles = this.factory.createPedestrian();
    handles.group.visible = false;
    this.rootGroup.add(handles.group);
    this.pedHandles[index] = handles;
    return handles;
  }

  update(
    _scene: THREE.Scene,
    state: FrameState,
    traffic: Float32Array,
    peds: Float32Array,
    rain: Float32Array,
    tlightPhases: Float32Array,
  ): void {
    // 1. Traffic lights phase (single source of truth from Blood WASM)
    for (let i = 0; i < this.tlightList.length; i++) {
      const tl = this.tlightList[i];
      const phase = i < tlightPhases.length ? Math.round(tlightPhases[i]) : 0;
      tl.redMat.color.setHex(phase === 2 ? 0xff2d28 : 0x441616);
      tl.redMat.emissiveIntensity = phase === 2 ? 2.4 : 0;
      tl.yelMat.color.setHex(phase === 1 ? 0xffc319 : 0x443412);
      tl.yelMat.emissiveIntensity = phase === 1 ? 2.4 : 0;
      tl.grnMat.color.setHex(phase === 0 ? 0x2de85f : 0x143e20);
      tl.grnMat.emissiveIntensity = phase === 0 ? 2.4 : 0;
    }

    // 2. Active stop bay & beacon
    const totalStops = this.stops.length / 5;
    if (!state.tripFinished && state.nextStopIdx >= 0 && state.nextStopIdx < totalStops) {
      this.stopBayGroup.visible = true;
      this.stopBeaconMesh.visible = true;
      const si = state.nextStopIdx * 5;
      const sx = this.stops[si];
      const sy = this.stops[si + 1];
      const sz = this.stops[si + 2];
      const rdist = this.stops[si + 4];
      if (this.lastStopIdx !== state.nextStopIdx) {
        this.lastStopIdx = state.nextStopIdx;
        const pose = sampleRoutePoseAtDist(this.route, rdist);
        const rx = -pose.fz;
        const rz = pose.fx;
        this.stopBayGroup.position.set(pose.x + rx * 4.6, pose.y + 0.04, pose.z + rz * 4.6);
        this.stopBayGroup.rotation.set(-pose.pitchRad, Math.atan2(pose.fx, pose.fz), 0);
      }
      const ok = state.inStopBay || state.boarding;
      const colHex = ok ? 0x34da70 : 0xecb22e;
      this.stopBayFillMat.color.setHex(colHex);
      this.stopBayBorderMat.color.setHex(colHex);
      const pulse = Math.sin(state.simTime * 4.0) * 0.4 + 0.6;
      this.stopBeaconMesh.position.set(sx, sy + 5.2 + pulse, sz);
    } else {
      this.stopBayGroup.visible = false;
      this.stopBeaconMesh.visible = false;
    }

    // 3. Dynamic Traffic Cars (stable per-source-index handles)
    const dt = Math.max(0, Math.min(0.1, state.simTime - this.lastSimTime));
    this.lastSimTime = state.simTime;
    this.frameId++;
    const headlightsOn = state.isWet || state.headlightsOn || state.nightFactor > 0.25;
    const ambientBeam = computeBeamIntensity(state.headlightsOn, state.nightFactor, state.isWet);
    const blinkOn = Math.sin(state.simTime * 7.5) > 0;
    const nTraffic = Math.floor(traffic.length / TRAFFIC_STRIDE);
    const cull2 = TRAFFIC_CULL_DIST * TRAFFIC_CULL_DIST;
    for (let i = 0; i < nTraffic; i++) {
      const o = i * TRAFFIC_STRIDE;
      const x = traffic[o];
      const y = traffic[o + 1];
      const z = traffic[o + 2];
      const dx = x - state.busX;
      const dz = z - state.busZ;
      if (dx * dx + dz * dz > cull2) continue;

      const vtype = Math.max(0, Math.min(4, Math.round(traffic[o + 5])));
      const carId = Math.max(0, Math.round(traffic[o + 12]));
      const vm = this.ensureVehicle(carId, vtype);
      vm.group.visible = true;
      this.vehicleSeen[carId] = this.frameId;

      const yaw = (traffic[o + 3] * Math.PI) / 180;
      const pitch = (traffic[o + 4] * Math.PI) / 180;
      const cidx = Math.round(traffic[o + 6]);
      const lightBits = Math.round(traffic[o + 7]);
      const steerRad = (traffic[o + 8] * Math.PI) / 180;
      const speed = traffic[o + 9];

      const braking = (lightBits & 1) !== 0;
      const leftBlink = ((lightBits & 2) !== 0 || (lightBits & 8) !== 0) && blinkOn;
      const rightBlink = ((lightBits & 4) !== 0 || (lightBits & 8) !== 0) && blinkOn;
      const flashing = (lightBits & 16) !== 0;

      const lean = -steerRad * Math.min(1, Math.abs(speed) / 16) * 0.06;
      vm.group.position.set(x, y, z);
      vm.group.rotation.set(-pitch, yaw, lean);

      if (vtype === 0) {
        vm.bodyMat.color.setHex(0xf4be1e);
      } else if (vtype === 2) {
        vm.bodyMat.color.setHex(0xeef0f4);
      } else if (vtype === 3) {
        vm.bodyMat.color.setHex(0xf5c61c);
      } else {
        vm.bodyMat.color.setHex(CAR_COLORS[Math.abs(cidx) % CAR_COLORS.length]);
      }
      vm.headMat.color.setHex(flashing ? 0xffffff : headlightsOn ? 0xfff8cd : 0xc3c8cd);
      vm.headMat.emissiveIntensity = flashing ? 2.2 : headlightsOn ? 1.6 : 0;
      vm.brakeMat.color.setHex(braking ? 0xff2020 : 0x871818);
      vm.brakeMat.emissiveIntensity = braking ? 2.0 : headlightsOn ? 0.55 : 0;
      vm.leftBlinkerMat.color.setHex(leftBlink ? 0xffa61a : 0x4a3110);
      vm.leftBlinkerMat.emissiveIntensity = leftBlink ? 1.8 : 0;
      vm.rightBlinkerMat.color.setHex(rightBlink ? 0xffa61a : 0x4a3110);
      vm.rightBlinkerMat.emissiveIntensity = rightBlink ? 1.8 : 0;
      updateVehicleWheels(vm, speed, dt, steerRad);

      const nearLights = dx * dx + dz * dz <= 140 * 140;
      const flashCycle = flashing ? (Math.sin(state.simTime * 16.0) > 0 ? 1.0 : 0.35) : 0;
      vm.headRig.setIntensity(nearLights ? Math.max(ambientBeam, flashCycle) : 0, state.isWet);
      const tailIntensity = braking ? 0.95 : ambientBeam > 0.1 ? 0.38 : 0;
      vm.tailGlowMat.opacity = tailIntensity;
      vm.tailGlowMat.color.setHex(braking ? 0xff2a18 : 0xb01812);
      for (const s of vm.tailGlows) s.visible = tailIntensity > 0.03;
    }
    for (let i = 0; i < this.vehicleHandles.length; i++) {
      const h = this.vehicleHandles[i];
      if (h && this.vehicleSeen[i] !== this.frameId) h.group.visible = false;
    }

    // 4. Pedestrians (stable per-source-index handles)
    const nPeds = Math.floor(peds.length / 7);
    const pedCull2 = PED_CULL_DIST * PED_CULL_DIST;
    for (let i = 0; i < nPeds; i++) {
      const o = i * 7;
      const pstate = Math.round(peds[o + 6]);
      if (pstate === 4) continue;
      const x = peds[o];
      const y = peds[o + 1];
      const z = peds[o + 2];
      const dx = x - state.busX;
      const dz = z - state.busZ;
      if (dx * dx + dz * dz > pedCull2) continue;

      const pm = this.ensurePed(i);
      pm.group.visible = true;
      this.pedSeen[i] = this.frameId;
      pm.group.position.set(x, y, z);
      pm.group.rotation.y = (peds[o + 3] * Math.PI) / 180;
      const walkPhase = peds[o + 4];
      const coatIdx = Math.round(peds[o + 5]);
      pm.coatMat.color.setHex(COAT_COLORS[Math.abs(coatIdx) % COAT_COLORS.length]);
      const moving = pstate === 0 || pstate === 2 || pstate === 3;
      animatePedestrian(pm, walkPhase, moving, state.simTime, i);
    }
    for (let i = 0; i < this.pedHandles.length; i++) {
      const h = this.pedHandles[i];
      if (h && this.pedSeen[i] !== this.frameId) h.group.visible = false;
    }

    // 5. Rain streaks
    this.rainLines.visible = state.isWet;
    if (state.isWet) {
      const windDx = (state.windKmh / 3.6 + 1.2) * 0.025;
      const nDrops = Math.min(180, Math.floor(rain.length / 4));
      for (let i = 0; i < nDrops; i++) {
        const rx = rain[i * 4];
        const ry = rain[i * 4 + 1];
        const rz = rain[i * 4 + 2];
        const len = rain[i * 4 + 3];
        const b = i * 6;
        this.rainPositions[b + 0] = rx;
        this.rainPositions[b + 1] = ry;
        this.rainPositions[b + 2] = rz;
        this.rainPositions[b + 3] = rx + windDx;
        this.rainPositions[b + 4] = ry - len;
        this.rainPositions[b + 5] = rz;
      }
      (this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }
  }
}

function sampleRoutePoseAtDist(
  route: Float32Array,
  dist: number,
): { x: number; y: number; z: number; fx: number; fz: number; pitchRad: number } {
  const nPts = route.length / ROUTE_STRIDE;
  if (nPts < 2) {
    return { x: 0, y: 100, z: 0, fx: 0, fz: 1, pitchRad: 0 };
  }
  for (let i = 0; i < nPts - 1; i++) {
    const a = i * ROUTE_STRIDE;
    const b = (i + 1) * ROUTE_STRIDE;
    const d0 = route[a + 3];
    const d1 = route[b + 3];
    if (dist <= d1 || i === nPts - 2) {
      const span = Math.max(0.001, d1 - d0);
      const t = Math.max(0, Math.min(1, (dist - d0) / span));
      const x0 = route[a];
      const y0 = route[a + 1];
      const z0 = route[a + 2];
      const x1 = route[b];
      const y1 = route[b + 1];
      const z1 = route[b + 2];
      const dx = x1 - x0;
      const dy = y1 - y0;
      const dz = z1 - z0;
      const hlen = Math.max(0.001, Math.hypot(dx, dz));
      return {
        x: x0 + dx * t,
        y: y0 + dy * t,
        z: z0 + dz * t,
        fx: dx / hlen,
        fz: dz / hlen,
        pitchRad: Math.atan2(dy, hlen),
      };
    }
  }
  return { x: 0, y: 100, z: 0, fx: 0, fz: 1, pitchRad: 0 };
}
