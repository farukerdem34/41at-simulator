import * as THREE from 'three';
import type { FrameState } from '../wasm/bridge.ts';
import { createGlowTexture, createHeadlightRig, type HeadlightRig } from './lightEffects.ts';
import { boxPart, buildBodyGeometry, buildWheelGeo, mergeParts, slopedPart } from './npcModels.ts';

const BODY_COLOR = 0xf5c61c;
const GLASS = 0x1a222d;
const TRIM = 0x24272c;
const WHITE = 0xf2f4f6;
const WHEEL_R = 0.5;
const DOOR_X = -1.31;
const DOOR_Z_FRONT = 4.55;
const DOOR_Z_MID = 0.35;
const DOOR_W_FRONT = 1.0;
const DOOR_W_MID = 1.3;

interface DoorHandles {
  centerZ: number;
  leafW: number;
  frontLeaf: THREE.Mesh;
  rearLeaf: THREE.Mesh;
}

export class PlayerBusModel {
  readonly group = new THREE.Group();

  private readonly wheels: THREE.Mesh[] = [];
  private readonly steerPivots: THREE.Group[] = [];
  private readonly doors: DoorHandles[] = [];
  private readonly leftWiper = new THREE.Group();
  private readonly rightWiper = new THREE.Group();
  private readonly headMat = new THREE.MeshStandardMaterial({
    color: 0xfff8cd,
    emissive: 0xfff2b2,
    emissiveIntensity: 0,
    roughness: 0.25,
    metalness: 0.1,
  });
  private readonly brakeMat = new THREE.MeshStandardMaterial({
    color: 0xe11c1c,
    emissive: 0xff2820,
    emissiveIntensity: 0,
    roughness: 0.3,
  });
  private readonly reverseMat = new THREE.MeshStandardMaterial({
    color: 0x6a7078,
    emissive: 0xf2f4f6,
    emissiveIntensity: 0,
    roughness: 0.3,
  });
  private readonly leftIndicatorMat = new THREE.MeshStandardMaterial({
    color: 0x4a3110,
    emissive: 0xffa61a,
    emissiveIntensity: 0,
    roughness: 0.3,
  });
  private readonly rightIndicatorMat = new THREE.MeshStandardMaterial({
    color: 0x4a3110,
    emissive: 0xffa61a,
    emissiveIntensity: 0,
    roughness: 0.3,
  });
  private readonly tailGlowMat = new THREE.SpriteMaterial({
    map: createGlowTexture(),
    color: 0xb01812,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    fog: false,
  });
  private readonly tailGlows: THREE.Sprite[] = [];
  private readonly headRig: HeadlightRig;
  private lastSimTime = 0;

  constructor() {
    this.group.rotation.order = 'YXZ';
    const vertexMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.55,
      metalness: 0.1,
    });

    // Rounded IETT bus shell (11.4 m body, yellow lower shell + glazed upper cabin)
    const bodyGeo = buildBodyGeometry([
      {
        pts: [
          [-5.68, 0.42],
          [-5.7, 0.95],
          [-5.65, 1.3],
          [5.45, 1.3],
          [5.65, 1.15],
          [5.7, 0.9],
          [5.58, 0.4],
        ],
        width: 2.55,
        bevel: 0.07,
      },
      {
        pts: [
          [-5.68, 1.25],
          [-5.68, 2.92],
          [-5.5, 3.16],
          [5.33, 3.18],
          [5.57, 3.02],
          [5.7, 2.55],
          [5.66, 1.25],
        ],
        width: 2.44,
        bevel: 0.08,
      },
    ]);
    const bodyMesh = new THREE.Mesh(
      bodyGeo,
      new THREE.MeshStandardMaterial({
        color: BODY_COLOR,
        vertexColors: true,
        roughness: 0.36,
        metalness: 0.14,
      }),
    );
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    this.group.add(bodyMesh);

    const detailParts = [
      boxPart(2.3, 0.08, 10.6, 0, 3.19, 0, WHITE),
      boxPart(1.7, 0.24, 3.1, 0, 3.35, -0.6, 0xe4e8ec),
      boxPart(0.9, 0.06, 2.4, 0, 3.49, -0.6, 0x9aa4ae),
      slopedPart(5.7, 1.32, 5.52, 2.8, 2.18, 0.05, GLASS),
      boxPart(1.95, 0.8, 0.05, 0, 2.2, -5.68, GLASS),
      boxPart(1.85, 0.36, 0.06, 0, 2.97, 5.62, 0x14171c),
      boxPart(1.62, 0.2, 0.03, 0, 2.97, 5.66, 0xff8a1e),
      boxPart(2.5, 0.22, 0.16, 0, 0.55, 5.68, TRIM),
      boxPart(2.5, 0.22, 0.16, 0, 0.55, -5.68, TRIM),
      boxPart(0.18, 0.05, 0.05, 1.32, 2.55, 5.3, TRIM),
      boxPart(0.16, 0.42, 0.24, 1.44, 2.3, 5.3, TRIM),
      boxPart(0.18, 0.05, 0.05, -1.32, 2.55, 5.3, TRIM),
      boxPart(0.16, 0.42, 0.24, -1.44, 2.3, 5.3, TRIM),
      boxPart(0.8, 0.05, 0.8, 0, 3.25, 2.6, 0xc8ced6),
      boxPart(0.8, 0.05, 0.8, 0, 3.25, -3.0, 0xc8ced6),
    ];
    const windowSegments: Array<[number, number]> = [
      [-5.0, -3.55],
      [-3.3, -1.85],
      [-1.6, -0.45],
      [1.1, 1.9],
      [2.15, 3.75],
      [4.0, 5.05],
    ];
    for (const [z0, z1] of windowSegments) {
      const len = z1 - z0;
      const zc = (z0 + z1) / 2;
      detailParts.push(boxPart(0.04, 0.95, len, 1.235, 2.15, zc, GLASS));
      if (z1 < 4.0) {
        detailParts.push(boxPart(0.04, 0.95, len, -1.235, 2.15, zc, GLASS));
      }
    }
    const detailMesh = new THREE.Mesh(mergeParts(detailParts), vertexMat);
    detailMesh.castShadow = true;
    detailMesh.receiveShadow = true;
    this.group.add(detailMesh);

    // Wheels (front pair steers, all roll from speed)
    const wheelGeo = buildWheelGeo(WHEEL_R, 0.32);
    const wheelMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.85,
      metalness: 0.05,
    });
    const wheelPositions = [
      { x: 1.16, z: 3.35, front: true },
      { x: -1.16, z: 3.35, front: true },
      { x: 1.16, z: -3.05, front: false },
      { x: -1.16, z: -3.05, front: false },
    ];
    for (const wp of wheelPositions) {
      const wheel = new THREE.Mesh(wheelGeo, wheelMat);
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      if (wp.front) {
        const pivot = new THREE.Group();
        pivot.position.set(wp.x, WHEEL_R, wp.z);
        pivot.add(wheel);
        this.group.add(pivot);
        this.steerPivots.push(pivot);
      } else {
        wheel.position.set(wp.x, WHEEL_R, wp.z);
        this.group.add(wheel);
      }
      this.wheels.push(wheel);
    }

    // Plug doors on the right (-X) side: front passenger door and middle exit door
    const makeDoor = (centerZ: number, width: number): void => {
      const leafW = width / 2 - 0.01;
      const leafGeo = mergeParts([
        boxPart(0.06, 1.15, leafW, 0, -0.625, 0, BODY_COLOR),
        boxPart(0.065, 1.15, leafW, 0, 0.55, 0, GLASS),
        boxPart(0.068, 0.06, leafW, 0, 0.0, 0, TRIM),
        boxPart(0.065, 0.08, leafW, 0, 1.16, 0, TRIM),
      ]);
      const frontLeaf = new THREE.Mesh(leafGeo, vertexMat);
      const rearLeaf = new THREE.Mesh(leafGeo, vertexMat);
      frontLeaf.castShadow = true;
      frontLeaf.receiveShadow = true;
      rearLeaf.castShadow = true;
      rearLeaf.receiveShadow = true;
      frontLeaf.position.set(DOOR_X, 1.7, centerZ + leafW / 2 + 0.005);
      rearLeaf.position.set(DOOR_X, 1.7, centerZ - leafW / 2 - 0.005);
      this.group.add(frontLeaf, rearLeaf);
      this.doors.push({ centerZ, leafW, frontLeaf, rearLeaf });
    };
    makeDoor(DOOR_Z_FRONT, DOOR_W_FRONT);
    makeDoor(DOOR_Z_MID, DOOR_W_MID);

    // Exterior lamps
    const addLamp = (mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number): void => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      this.group.add(m);
    };
    for (const sx of [-0.92, 0.92]) {
      addLamp(this.headMat, 0.36, 0.22, 0.06, sx, 0.85, 5.7);
      addLamp(this.brakeMat, 0.38, 0.24, 0.06, sx, 0.9, -5.7);
      addLamp(this.reverseMat, 0.2, 0.12, 0.05, sx * 0.62, 0.72, -5.72);
    }
    addLamp(this.leftIndicatorMat, 0.14, 0.14, 0.06, 1.04, 0.86, 5.69);
    addLamp(this.leftIndicatorMat, 0.14, 0.14, 0.06, 1.04, 0.9, -5.69);
    addLamp(this.rightIndicatorMat, 0.14, 0.14, 0.06, -1.04, 0.86, 5.69);
    addLamp(this.rightIndicatorMat, 0.14, 0.14, 0.06, -1.04, 0.9, -5.69);

    for (const sx of [-0.92, 0.92]) {
      const s = new THREE.Sprite(this.tailGlowMat);
      s.position.set(sx, 0.9, -5.77);
      s.scale.set(0.95, 0.95, 1);
      s.visible = false;
      this.group.add(s);
      this.tailGlows.push(s);
    }

    // Windshield wipers
    const bladeGeo = new THREE.BoxGeometry(0.04, 0.95, 0.03);
    const bladeMat = new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.6, metalness: 0.2 });
    const mkBlade = (grp: THREE.Group, x: number): void => {
      grp.position.set(x, 1.36, 5.73);
      const blade = new THREE.Mesh(bladeGeo, bladeMat);
      blade.position.y = 0.475;
      grp.add(blade);
      this.group.add(grp);
    };
    mkBlade(this.leftWiper, 0.55);
    mkBlade(this.rightWiper, -0.35);

    this.headRig = createHeadlightRig({
      lampSpacing: 0.92,
      lightY: 0.85,
      poolStart: 5.85,
      poolLength: 34,
      poolWidth: 2.9,
      poolY: 0.09,
      coneLength: 24,
      coneRadius: 2.3,
      lensGlow: true,
    });
    this.group.add(this.headRig.group);
  }

  update(state: FrameState, beamInt: number): void {
    const dt = Math.max(0, Math.min(0.1, state.simTime - this.lastSimTime));
    this.lastSimTime = state.simTime;

    const rollDelta = -(state.busSpeed * dt) / WHEEL_R;
    for (const w of this.wheels) w.rotation.x += rollDelta;
    for (const p of this.steerPivots) p.rotation.y = state.frontWheelRad;

    const open = Math.max(0, Math.min(1, state.doorAnim));
    for (const door of this.doors) {
      const slide = open * door.leafW * 0.92;
      const x = DOOR_X - open * 0.07;
      door.frontLeaf.position.set(x, 1.7, door.centerZ + door.leafW / 2 + 0.005 + slide);
      door.rearLeaf.position.set(x, 1.7, door.centerZ - door.leafW / 2 - 0.005 - slide);
    }

    const sweep = 0.5 - 0.5 * Math.cos(state.wiperPhase);
    const wAng = -0.25 + sweep * 1.45;
    this.leftWiper.rotation.z = wAng;
    this.rightWiper.rotation.z = wAng;

    const blinkOn = Math.sin(state.simTime * 7.5) > 0;
    const leftOn = state.leftSignal && blinkOn;
    const rightOn = state.rightSignal && blinkOn;
    this.leftIndicatorMat.color.setHex(leftOn ? 0xffb020 : 0x4a3110);
    this.leftIndicatorMat.emissiveIntensity = leftOn ? 2.0 : 0;
    this.rightIndicatorMat.color.setHex(rightOn ? 0xffb020 : 0x4a3110);
    this.rightIndicatorMat.emissiveIntensity = rightOn ? 2.0 : 0;
    this.headMat.color.setHex(beamInt > 0.05 ? 0xfff8cd : 0xc0c5cc);
    this.headMat.emissiveIntensity = beamInt > 0.05 ? 1.8 * beamInt : 0;
    this.brakeMat.color.setHex(state.braking ? 0xff2828 : 0x8a1818);
    this.brakeMat.emissiveIntensity = state.braking ? 2.1 : beamInt > 0.1 ? 0.6 : 0;
    this.reverseMat.color.setHex(state.gear < 0 ? 0xf2f4f6 : 0x6a7078);
    this.reverseMat.emissiveIntensity = state.gear < 0 ? 1.4 : 0;
    this.headRig.setIntensity(beamInt, state.isWet);

    const tailGlow = state.braking ? 0.95 : beamInt > 0.1 ? 0.32 : 0;
    this.tailGlowMat.opacity = tailGlow;
    this.tailGlowMat.color.setHex(state.braking ? 0xff2a18 : 0xb01812);
    for (const s of this.tailGlows) s.visible = tailGlow > 0.03;
  }
}
