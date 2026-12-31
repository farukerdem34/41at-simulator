import * as THREE from 'three';
import { type FrameState, ROUTE_STRIDE, type StaticWorldBuffers, TRAFFIC_STRIDE } from '../wasm/bridge.ts';
import { computeBeamIntensity, createGlowTexture, createHeadlightRig, type HeadlightRig } from './lightEffects.ts';

interface VehicleMesh {
  group: THREE.Group;
  bodyMat: THREE.MeshBasicMaterial;
  headMat: THREE.MeshBasicMaterial;
  brakeMat: THREE.MeshBasicMaterial;
  leftBlinkerMat: THREE.MeshBasicMaterial;
  rightBlinkerMat: THREE.MeshBasicMaterial;
  frontLeftWheel: THREE.Mesh;
  frontRightWheel: THREE.Mesh;
  taxiTop: THREE.Mesh;
  headRig: HeadlightRig;
  tailGlowMat: THREE.SpriteMaterial;
  tailGlows: THREE.Sprite[];
}

interface PedMesh {
  group: THREE.Group;
  coatMat: THREE.MeshBasicMaterial;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
}

interface TrafficLightMesh {
  redMat: THREE.MeshBasicMaterial;
  yelMat: THREE.MeshBasicMaterial;
  grnMat: THREE.MeshBasicMaterial;
  routeDist: number;
  phaseOffset: number;
}

const COAT_COLORS = [0x2a4062, 0x913438, 0xbca27a, 0x3e5c40, 0x7a683e, 0x4c4e56];
const CAR_COLORS = [0xebedf0, 0xb4bac4, 0x2c4876, 0x9e3232, 0x405446, 0x282b30];

export class DynamicEntitiesManager {
  private readonly rootGroup = new THREE.Group();
  private readonly trafficPool: VehicleMesh[] = [];
  private readonly pedPool: PedMesh[] = [];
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

  constructor(scene: THREE.Scene, world: StaticWorldBuffers) {
    this.stops = world.stops;
    this.route = world.route;
    scene.add(this.rootGroup);

    // Traffic Lights
    const poleMat = new THREE.MeshBasicMaterial({ color: 0x3e4248 });
    const housingMat = new THREE.MeshBasicMaterial({ color: 0x1c1e22 });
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
      g.add(pole);

      const arm = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.14, 0.14), poleMat);
      arm.position.set(1.6, 5.2, 0);
      g.add(arm);

      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.15, 0.32), housingMat);
      housing.position.set(2.6, 4.95, 0);
      g.add(housing);

      const redMat = new THREE.MeshBasicMaterial({ color: 0x441616 });
      const yelMat = new THREE.MeshBasicMaterial({ color: 0x443412 });
      const grnMat = new THREE.MeshBasicMaterial({ color: 0x143e20 });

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

    this.createTrafficPool(80);
    this.createPedPool(240);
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
    this.trafficPool.length = 0;
    this.pedPool.length = 0;
    this.tlightList.length = 0;
  }

  private createTrafficPool(count: number): void {
    const wheelMat = new THREE.MeshBasicMaterial({ color: 0x19191c });
    const glassMat = new THREE.MeshBasicMaterial({ color: 0x202630 });
    for (let i = 0; i < count; i++) {
      const group = new THREE.Group();
      group.rotation.order = 'YXZ';
      group.visible = false;

      const bodyMat = new THREE.MeshBasicMaterial({ color: 0xebedf0 });
      const headMat = new THREE.MeshBasicMaterial({ color: 0xfff8cd });
      const brakeMat = new THREE.MeshBasicMaterial({ color: 0x871818 });
      const leftBlinkerMat = new THREE.MeshBasicMaterial({ color: 0x4a3110 });
      const rightBlinkerMat = new THREE.MeshBasicMaterial({ color: 0x4a3110 });

      const body = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.72, 4.2), bodyMat);
      body.position.y = 0.68;
      group.add(body);

      const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.58, 2.2), glassMat);
      cabin.position.set(0, 1.3, -0.22);
      group.add(cabin);

      const wheelGeo = new THREE.BoxGeometry(0.24, 0.62, 0.62);
      const frontLeftWheel = new THREE.Mesh(wheelGeo, wheelMat);
      frontLeftWheel.position.set(0.86, 0.31, 1.3);
      const frontRightWheel = new THREE.Mesh(wheelGeo, wheelMat);
      frontRightWheel.position.set(-0.86, 0.31, 1.3);
      const rearLeftWheel = new THREE.Mesh(wheelGeo, wheelMat);
      rearLeftWheel.position.set(0.86, 0.31, -1.3);
      const rearRightWheel = new THREE.Mesh(wheelGeo, wheelMat);
      rearRightWheel.position.set(-0.86, 0.31, -1.3);
      group.add(frontLeftWheel, frontRightWheel, rearLeftWheel, rearRightWheel);

      const taxiTop = new THREE.Mesh(
        new THREE.BoxGeometry(0.52, 0.16, 0.22),
        new THREE.MeshBasicMaterial({ color: 0xffe05f }),
      );
      taxiTop.position.set(0, 1.72, -0.15);
      group.add(taxiTop);

      for (const lx of [-0.62, 0.62]) {
        const hl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.05), headMat);
        hl.position.set(lx, 0.68, 2.12);
        group.add(hl);
        const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.18, 0.05), brakeMat);
        tl.position.set(lx, 0.72, -2.12);
        group.add(tl);
      }

      const blinkerGeo = new THREE.BoxGeometry(0.12, 0.14, 0.06);
      const lbFront = new THREE.Mesh(blinkerGeo, leftBlinkerMat);
      lbFront.position.set(0.86, 0.68, 2.11);
      const lbRear = new THREE.Mesh(blinkerGeo, leftBlinkerMat);
      lbRear.position.set(0.86, 0.72, -2.11);
      const rbFront = new THREE.Mesh(blinkerGeo, rightBlinkerMat);
      rbFront.position.set(-0.86, 0.68, 2.11);
      const rbRear = new THREE.Mesh(blinkerGeo, rightBlinkerMat);
      rbRear.position.set(-0.86, 0.72, -2.11);
      group.add(lbFront, lbRear, rbFront, rbRear);

      const headRig = createHeadlightRig({
        singlePool: true,
        lensGlow: true,
        lampSpacing: 0.62,
        lightY: 0.68,
        poolStart: 2.15,
        poolLength: 20,
        poolWidth: 4.2,
        poolY: 0.07,
        color: 0xfff4cc,
      });
      group.add(headRig.group);

      const tailGlowMat = new THREE.SpriteMaterial({
        map: createGlowTexture(),
        color: 0xb01812,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      const tailGlows: THREE.Sprite[] = [];
      for (const lx of [-0.62, 0.62]) {
        const s = new THREE.Sprite(tailGlowMat);
        s.position.set(lx, 0.72, -2.16);
        s.scale.set(0.7, 0.7, 1);
        s.visible = false;
        group.add(s);
        tailGlows.push(s);
      }

      this.rootGroup.add(group);
      this.trafficPool.push({
        group,
        bodyMat,
        headMat,
        brakeMat,
        leftBlinkerMat,
        rightBlinkerMat,
        frontLeftWheel,
        frontRightWheel,
        taxiTop,
        headRig,
        tailGlowMat,
        tailGlows,
      });
    }
  }

  private createPedPool(count: number): void {
    const pantsMat = new THREE.MeshBasicMaterial({ color: 0x262c38 });
    const skinMat = new THREE.MeshBasicMaterial({ color: 0xdab294 });
    const hairMat = new THREE.MeshBasicMaterial({ color: 0x2c221c });

    for (let i = 0; i < count; i++) {
      const group = new THREE.Group();
      group.visible = false;
      const coatMat = new THREE.MeshBasicMaterial({ color: COAT_COLORS[0] });

      const torso = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.56, 0.22), coatMat);
      torso.position.y = 1.06;
      group.add(torso);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 6, 4), skinMat);
      head.position.y = 1.48;
      group.add(head);

      const hair = new THREE.Mesh(new THREE.SphereGeometry(0.115, 6, 4), hairMat);
      hair.position.set(0, 1.52, -0.02);
      group.add(hair);

      const leftLeg = new THREE.Group();
      leftLeg.position.set(0.1, 0.76, 0);
      const llMesh = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.76, 0.15), pantsMat);
      llMesh.position.y = -0.38;
      leftLeg.add(llMesh);

      const rightLeg = new THREE.Group();
      rightLeg.position.set(-0.1, 0.76, 0);
      const rlMesh = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.76, 0.15), pantsMat);
      rlMesh.position.y = -0.38;
      rightLeg.add(rlMesh);

      const leftArm = new THREE.Group();
      leftArm.position.set(0.24, 1.28, 0);
      const laMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.11), coatMat);
      laMesh.position.y = -0.24;
      leftArm.add(laMesh);

      const rightArm = new THREE.Group();
      rightArm.position.set(-0.24, 1.28, 0);
      const raMesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.48, 0.11), coatMat);
      raMesh.position.y = -0.24;
      rightArm.add(raMesh);

      group.add(leftLeg, rightLeg, leftArm, rightArm);
      this.rootGroup.add(group);
      this.pedPool.push({ group, coatMat, leftLeg, rightLeg, leftArm, rightArm });
    }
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
      tl.yelMat.color.setHex(phase === 1 ? 0xffc319 : 0x443412);
      tl.grnMat.color.setHex(phase === 0 ? 0x2de85f : 0x143e20);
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

    // 3. Dynamic Traffic Cars
    const nTraffic = Math.floor(traffic.length / TRAFFIC_STRIDE);
    if (nTraffic > this.trafficPool.length) {
      this.createTrafficPool(nTraffic - this.trafficPool.length);
    }
    const headlightsOn = state.isWet || state.headlightsOn || state.nightFactor > 0.25;
    const ambientBeam = computeBeamIntensity(state.headlightsOn, state.nightFactor, state.isWet);
    const blinkOn = Math.sin(state.simTime * 7.5) > 0;
    for (let i = 0; i < this.trafficPool.length; i++) {
      const vm = this.trafficPool[i];
      if (i >= nTraffic) {
        vm.group.visible = false;
        continue;
      }
      const o = i * TRAFFIC_STRIDE;
      const x = traffic[o];
      const y = traffic[o + 1];
      const z = traffic[o + 2];
      const dx = x - state.busX;
      const dz = z - state.busZ;
      if (dx * dx + dz * dz > 280 * 280) {
        vm.group.visible = false;
        continue;
      }
      vm.group.visible = true;
      const yaw = (traffic[o + 3] * Math.PI) / 180;
      const pitch = (traffic[o + 4] * Math.PI) / 180;
      const vtype = Math.round(traffic[o + 5]);
      const cidx = Math.round(traffic[o + 6]);
      const lightBits = Math.round(traffic[o + 7]);
      const steerRad = (traffic[o + 8] * Math.PI) / 180;

      const braking = (lightBits & 1) !== 0;
      const leftBlink = ((lightBits & 2) !== 0 || (lightBits & 8) !== 0) && blinkOn;
      const rightBlink = ((lightBits & 4) !== 0 || (lightBits & 8) !== 0) && blinkOn;
      const flashing = (lightBits & 16) !== 0;

      vm.group.position.set(x, y, z);
      vm.group.rotation.set(-pitch, yaw, 0);

      // Scale cleanly by vehicle type (0=taxi, 1=sedan, 2=minibus, 3=bus, 4=truck)
      if (vtype === 0) {
        vm.group.scale.set(1, 1, 1);
        vm.bodyMat.color.setHex(0xf4be1e);
        vm.taxiTop.visible = true;
      } else if (vtype === 2) {
        vm.group.scale.set(1.08, 1.38, 1.32);
        vm.bodyMat.color.setHex(0xeef0f4);
        vm.taxiTop.visible = false;
      } else if (vtype === 3) {
        vm.group.scale.set(1.28, 1.75, 2.3);
        vm.bodyMat.color.setHex(0xf5c61c);
        vm.taxiTop.visible = false;
      } else if (vtype === 4) {
        vm.group.scale.set(1.22, 1.55, 1.7);
        vm.bodyMat.color.setHex(CAR_COLORS[Math.abs(cidx) % CAR_COLORS.length]);
        vm.taxiTop.visible = false;
      } else {
        vm.group.scale.set(1, 1, 1);
        vm.bodyMat.color.setHex(CAR_COLORS[Math.abs(cidx) % CAR_COLORS.length]);
        vm.taxiTop.visible = false;
      }
      vm.headMat.color.setHex(flashing ? 0xffffff : headlightsOn ? 0xfff8cd : 0xc3c8cd);
      vm.brakeMat.color.setHex(braking ? 0xff2020 : 0x871818);
      vm.leftBlinkerMat.color.setHex(leftBlink ? 0xffa61a : 0x4a3110);
      vm.rightBlinkerMat.color.setHex(rightBlink ? 0xffa61a : 0x4a3110);
      vm.frontLeftWheel.rotation.y = steerRad;
      vm.frontRightWheel.rotation.y = steerRad;

      const nearLights = dx * dx + dz * dz <= 140 * 140;
      const flashCycle = flashing ? (Math.sin(state.simTime * 16.0) > 0 ? 1.0 : 0.35) : 0;
      vm.headRig.setIntensity(nearLights ? Math.max(ambientBeam, flashCycle) : 0, state.isWet);
      const tailIntensity = braking ? 0.95 : ambientBeam > 0.1 ? 0.38 : 0;
      vm.tailGlowMat.opacity = tailIntensity;
      vm.tailGlowMat.color.setHex(braking ? 0xff2a18 : 0xb01812);
      for (const s of vm.tailGlows) s.visible = tailIntensity > 0.03;
    }

    // 4. Pedestrians
    const nPeds = Math.floor(peds.length / 7);
    if (nPeds > this.pedPool.length) {
      this.createPedPool(nPeds - this.pedPool.length);
    }
    for (let i = 0; i < this.pedPool.length; i++) {
      const pm = this.pedPool[i];
      if (i >= nPeds) {
        pm.group.visible = false;
        continue;
      }
      const o = i * 7;
      const pstate = Math.round(peds[o + 6]);
      if (pstate === 4) {
        pm.group.visible = false;
        continue;
      }
      const x = peds[o];
      const y = peds[o + 1];
      const z = peds[o + 2];
      const dx = x - state.busX;
      const dz = z - state.busZ;
      if (dx * dx + dz * dz > 165 * 165) {
        pm.group.visible = false;
        continue;
      }
      pm.group.visible = true;
      pm.group.position.set(x, y, z);
      pm.group.rotation.y = (peds[o + 3] * Math.PI) / 180;
      const walkPhase = peds[o + 4];
      const coatIdx = Math.round(peds[o + 5]);
      pm.coatMat.color.setHex(COAT_COLORS[Math.abs(coatIdx) % COAT_COLORS.length]);

      const swing = (Math.sin(walkPhase) * 28 * Math.PI) / 180;
      pm.leftLeg.rotation.x = swing;
      pm.rightLeg.rotation.x = -swing;
      pm.leftArm.rotation.x = -swing * 0.8;
      pm.rightArm.rotation.x = swing * 0.8;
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
