import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createGlowTexture, createHeadlightRig, type HeadlightRig } from './lightEffects.ts';

type RGB = [number, number, number];
type Point2 = [number, number];

const GLASS = 0x1a222d;
const TRIM = 0x24272c;
const RUBBER = 0x17181c;
const HUB = 0xa8afb8;
const SKIN = 0xd9b08f;
const HAIR = 0x2c221c;
const SHOE = 0x1c1d20;
const PANTS_COLORS = [0x262c38, 0x2f3542, 0x3a3028];
const TAXI_SIGN = 0xf2cf3a;

function hexToRgb(hex: number): RGB {
  return [((hex >> 16) & 0xff) / 255, ((hex >> 8) & 0xff) / 255, (hex & 0xff) / 255];
}

function compose(
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
}

function normalShade(nx: number, ny: number, nz: number): number {
  if (ny > 0.55) return 1.12;
  if (ny < -0.4) return 0.62;
  if (nz > 0.55) return 1.0;
  if (nz < -0.55) return 0.8;
  if (Math.abs(nx) > 0.55) return nx > 0 ? 0.9 : 0.84;
  return 0.86;
}

function bakeVertexColors(geo: THREE.BufferGeometry, colorHex: number | null): void {
  const norm = geo.getAttribute('normal');
  const count = geo.getAttribute('position').count;
  const colors = new Float32Array(count * 3);
  const base = colorHex === null ? null : hexToRgb(colorHex);
  for (let i = 0; i < count; i++) {
    const shade = norm ? normalShade(norm.getX(i), norm.getY(i), norm.getZ(i)) : 0.9;
    if (base) {
      colors[i * 3] = Math.min(1, base[0] * shade);
      colors[i * 3 + 1] = Math.min(1, base[1] * shade);
      colors[i * 3 + 2] = Math.min(1, base[2] * shade);
    } else {
      colors[i * 3] = shade;
      colors[i * 3 + 1] = shade;
      colors[i * 3 + 2] = shade;
    }
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

export interface Part {
  geo: THREE.BufferGeometry;
  colorHex: number | null;
  matrix?: THREE.Matrix4;
}

export function mergeParts(parts: Part[]): THREE.BufferGeometry {
  const prepared = parts.map((part) => {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    if (part.matrix) g.applyMatrix4(part.matrix);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    bakeVertexColors(g, part.colorHex);
    return g;
  });
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) throw new Error('npc geometry merge failed');
  return merged;
}

function mergeRaw(parts: Array<{ geo: THREE.BufferGeometry; matrix?: THREE.Matrix4 }>): THREE.BufferGeometry {
  const prepared = parts.map((part) => {
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    if (part.matrix) g.applyMatrix4(part.matrix);
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    return g;
  });
  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) throw new Error('npc lamp merge failed');
  return merged;
}

export function boxPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  colorHex: number,
  rx = 0,
  ry = 0,
  rz = 0,
): Part {
  return { geo: new THREE.BoxGeometry(w, h, d), colorHex, matrix: compose(x, y, z, rx, ry, rz) };
}

export function slopedPart(
  z1: number,
  y1: number,
  z2: number,
  y2: number,
  width: number,
  thickness: number,
  colorHex: number,
): Part {
  const len = Math.hypot(z2 - z1, y2 - y1);
  const theta = Math.atan2(z2 - z1, y2 - y1);
  const ny = -(z2 - z1) / len;
  const nz = (y2 - y1) / len;
  const off = thickness * 0.5 + 0.008;
  return {
    geo: new THREE.BoxGeometry(width, len, thickness),
    colorHex,
    matrix: compose(0, (y1 + y2) / 2 + ny * off, (z1 + z2) / 2 + nz * off, theta, 0, 0),
  };
}

function extrudeProfile(pts: Point2[], width: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) shape.lineTo(pts[i][0], pts[i][1]);
  shape.closePath();
  const depth = Math.max(0.04, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 1,
    steps: 1,
    curveSegments: 1,
  });
  geo.rotateY(-Math.PI / 2);
  geo.translate(width / 2 - bevel, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

export function buildBodyGeometry(profiles: Array<{ pts: Point2[]; width: number; bevel?: number }>): THREE.BufferGeometry {
  const raw = profiles.map((p) => extrudeProfile(p.pts, p.width, p.bevel ?? 0.04));
  const nonIndexed = raw.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(nonIndexed, false);
  for (const g of raw) g.dispose();
  for (const g of nonIndexed) if (!raw.includes(g)) g.dispose();
  if (!merged) throw new Error('body geometry merge failed');
  merged.computeVertexNormals();
  bakeVertexColors(merged, null);
  return merged;
}

interface VehicleSpec {
  type: number;
  halfW: number;
  halfL: number;
  wheelR: number;
  headX: number;
  headY: number;
  headZ: number;
  tailX: number;
  tailY: number;
  tailZ: number;
  blinkerX: number;
  blinkerY: number;
  poolLength: number;
  poolWidth: number;
  tailGlowScale: number;
  bodyColor: number;
}

interface VehicleTemplate {
  bodyGeo: THREE.BufferGeometry;
  detailGeo: THREE.BufferGeometry;
  headGeo: THREE.BufferGeometry;
  tailGeo: THREE.BufferGeometry;
  leftBlinkerGeo: THREE.BufferGeometry;
  rightBlinkerGeo: THREE.BufferGeometry;
  wheelGeo: THREE.BufferGeometry;
  wheelPositions: Array<{ x: number; y: number; z: number; front: boolean }>;
  spec: VehicleSpec;
}

function buildLampGeo(parts: Array<{ w: number; h: number; d: number; x: number; y: number; z: number }>): THREE.BufferGeometry {
  return mergeRaw(
    parts.map((p) => ({
      geo: new THREE.BoxGeometry(p.w, p.h, p.d),
      matrix: compose(p.x, p.y, p.z),
    })),
  );
}

function buildBlinkerGeo(x: number, y: number, zFront: number, zRear: number, side: number): THREE.BufferGeometry {
  return buildLampGeo([
    { w: 0.13, h: 0.12, d: 0.06, x: x * side, y, z: zFront },
    { w: 0.13, h: 0.12, d: 0.06, x: x * side, y, z: zRear },
  ]);
}

export function buildWheelGeo(radius: number, width: number): THREE.BufferGeometry {
  const tire = new THREE.CylinderGeometry(radius, radius, width, 12, 1, false);
  const hub = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width * 1.04, 8, 1, false);
  const matrix = compose(0, 0, 0, 0, 0, Math.PI / 2);
  const merged = mergeParts([
    { geo: tire, colorHex: RUBBER, matrix },
    { geo: hub, colorHex: HUB, matrix },
  ]);
  tire.dispose();
  hub.dispose();
  return merged;
}

function buildSedan(type: number): Omit<VehicleTemplate, 'wheelGeo' | 'wheelPositions'> {
  const isTaxi = type === 0;
  const bodyGeo = buildBodyGeometry([
    {
      pts: [
        [-2.08, 0.38],
        [-2.1, 0.64],
        [-2.02, 0.86],
        [-1.55, 0.95],
        [1.45, 0.95],
        [1.95, 0.86],
        [2.08, 0.72],
        [2.1, 0.5],
        [2.04, 0.36],
      ],
      width: 1.85,
      bevel: 0.04,
    },
    {
      pts: [
        [-1.32, 0.94],
        [-0.95, 1.5],
        [-0.72, 1.58],
        [0.28, 1.58],
        [0.55, 1.5],
        [1.02, 0.94],
      ],
      width: 1.62,
      bevel: 0.05,
    },
  ]);

  const detailParts: Part[] = [
    boxPart(0.035, 0.34, 1.42, 0.825, 1.27, -0.17, GLASS),
    boxPart(0.035, 0.34, 1.42, -0.825, 1.27, -0.17, GLASS),
    slopedPart(1.02, 0.95, 0.55, 1.5, 1.4, 0.04, GLASS),
    slopedPart(-1.32, 0.95, -0.95, 1.5, 1.4, 0.04, GLASS),
    boxPart(1.82, 0.16, 0.14, 0, 0.45, 2.12, TRIM),
    boxPart(1.82, 0.16, 0.14, 0, 0.45, -2.12, TRIM),
    boxPart(0.78, 0.11, 0.05, 0, 0.68, 2.12, TRIM),
    boxPart(0.16, 0.09, 0.2, 0.97, 1.08, 0.68, TRIM),
    boxPart(0.16, 0.09, 0.2, -0.97, 1.08, 0.68, TRIM),
  ];
  if (isTaxi) {
    detailParts.push(
      boxPart(0.5, 0.05, 0.26, 0, 1.63, -0.12, TRIM),
      boxPart(0.44, 0.15, 0.2, 0, 1.72, -0.12, TAXI_SIGN),
    );
  }
  const detailGeo = mergeParts(detailParts);
  const headGeo = buildLampGeo([
    { w: 0.32, h: 0.16, d: 0.05, x: 0.62, y: 0.72, z: 2.11 },
    { w: 0.32, h: 0.16, d: 0.05, x: -0.62, y: 0.72, z: 2.11 },
  ]);
  const tailGeo = buildLampGeo([
    { w: 0.3, h: 0.16, d: 0.05, x: 0.68, y: 0.74, z: -2.11 },
    { w: 0.3, h: 0.16, d: 0.05, x: -0.68, y: 0.74, z: -2.11 },
  ]);
  return {
    bodyGeo,
    detailGeo,
    headGeo,
    tailGeo,
    leftBlinkerGeo: buildBlinkerGeo(0.86, 0.72, 2.11, -2.11, 1),
    rightBlinkerGeo: buildBlinkerGeo(0.86, 0.72, 2.11, -2.11, -1),
    spec: {
      type,
      halfW: 0.925,
      halfL: 2.1,
      wheelR: 0.33,
      headX: 0.62,
      headY: 0.72,
      headZ: 2.11,
      tailX: 0.68,
      tailY: 0.74,
      tailZ: -2.11,
      blinkerX: 0.86,
      blinkerY: 0.72,
      poolLength: 18,
      poolWidth: 3.4,
      tailGlowScale: 0.65,
      bodyColor: isTaxi ? 0xf4be1e : 0xebedf0,
    },
  };
}

function buildMinibus(): Omit<VehicleTemplate, 'wheelGeo' | 'wheelPositions'> {
  const bodyGeo = buildBodyGeometry([
    {
      pts: [
        [-2.74, 0.4],
        [-2.77, 0.72],
        [-2.7, 1.04],
        [-2.42, 1.14],
        [2.08, 1.14],
        [2.56, 1.06],
        [2.73, 0.96],
        [2.77, 0.72],
        [2.72, 0.36],
      ],
      width: 2.0,
      bevel: 0.05,
    },
    {
      pts: [
        [-2.68, 1.1],
        [-2.58, 1.98],
        [-2.35, 2.22],
        [2.05, 2.24],
        [2.36, 2.06],
        [2.6, 1.6],
        [2.72, 1.1],
      ],
      width: 1.9,
      bevel: 0.06,
    },
  ]);
  const detailParts: Part[] = [
    boxPart(1.25, 0.16, 1.7, 0, 2.31, 0.25, 0xcfd3d8),
    slopedPart(2.72, 1.12, 2.36, 2.02, 1.76, 0.04, GLASS),
    boxPart(1.55, 0.55, 0.04, 0, 1.85, -2.72, GLASS),
    boxPart(1.94, 0.18, 0.14, 0, 0.45, 2.76, TRIM),
    boxPart(1.94, 0.18, 0.14, 0, 0.45, -2.76, TRIM),
    boxPart(1.0, 0.14, 0.05, 0, 0.78, 2.77, TRIM),
    boxPart(0.14, 0.1, 0.22, 1.04, 1.3, 1.95, TRIM),
    boxPart(0.14, 0.1, 0.22, -1.04, 1.3, 1.95, TRIM),
  ];
  for (const sx of [0.955, -0.955]) {
    detailParts.push(
      boxPart(0.035, 0.48, 1.15, sx, 1.72, -1.95, GLASS),
      boxPart(0.035, 0.48, 1.25, sx, 1.72, -0.62, GLASS),
      boxPart(0.035, 0.48, 1.2, sx, 1.72, 0.72, GLASS),
    );
  }
  return {
    bodyGeo,
    detailGeo: mergeParts(detailParts),
    headGeo: buildLampGeo([
      { w: 0.34, h: 0.18, d: 0.05, x: 0.72, y: 0.78, z: 2.78 },
      { w: 0.34, h: 0.18, d: 0.05, x: -0.72, y: 0.78, z: 2.78 },
    ]),
    tailGeo: buildLampGeo([
      { w: 0.26, h: 0.2, d: 0.05, x: 0.8, y: 0.82, z: -2.78 },
      { w: 0.26, h: 0.2, d: 0.05, x: -0.8, y: 0.82, z: -2.78 },
    ]),
    leftBlinkerGeo: buildBlinkerGeo(0.94, 0.78, 2.78, -2.78, 1),
    rightBlinkerGeo: buildBlinkerGeo(0.94, 0.78, 2.78, -2.78, -1),
    spec: {
      type: 2,
      halfW: 1.0,
      halfL: 2.77,
      wheelR: 0.36,
      headX: 0.72,
      headY: 0.78,
      headZ: 2.78,
      tailX: 0.8,
      tailY: 0.82,
      tailZ: -2.78,
      blinkerX: 0.94,
      blinkerY: 0.78,
      poolLength: 20,
      poolWidth: 3.8,
      tailGlowScale: 0.72,
      bodyColor: 0xeef0f4,
    },
  };
}

function buildBus(): Omit<VehicleTemplate, 'wheelGeo' | 'wheelPositions'> {
  const bodyGeo = buildBodyGeometry([
    {
      pts: [
        [-4.78, 0.42],
        [-4.83, 0.82],
        [-4.8, 1.16],
        [4.6, 1.16],
        [4.78, 1.04],
        [4.83, 0.78],
        [4.72, 0.4],
      ],
      width: 2.36,
      bevel: 0.06,
    },
    {
      pts: [
        [-4.78, 1.12],
        [-4.78, 2.72],
        [-4.64, 2.96],
        [4.44, 2.98],
        [4.68, 2.82],
        [4.8, 2.4],
        [4.76, 1.12],
      ],
      width: 2.26,
      bevel: 0.07,
    },
  ]);
  const detailParts: Part[] = [
    slopedPart(4.78, 1.2, 4.56, 2.85, 2.02, 0.04, GLASS),
    boxPart(1.75, 0.62, 0.05, 0, 2.2, -4.82, GLASS),
    boxPart(1.7, 0.3, 0.05, 0, 2.84, 4.83, 0x14171c),
    boxPart(1.5, 0.16, 0.03, 0, 2.84, 4.86, 0xff8a1e),
    boxPart(1.5, 0.18, 2.2, 0, 3.06, -1.3, 0xcfd3d8),
    boxPart(1.5, 0.18, 2.2, 0, 3.06, 1.5, 0xcfd3d8),
    boxPart(2.3, 0.2, 0.14, 0, 0.5, 4.82, TRIM),
    boxPart(2.3, 0.2, 0.14, 0, 0.5, -4.82, TRIM),
    boxPart(0.18, 0.14, 0.26, 1.24, 1.55, 4.2, TRIM),
    boxPart(0.18, 0.14, 0.26, -1.24, 1.55, 4.2, TRIM),
  ];
  const windowCenters: Array<[number, number]> = [
    [-3.6, 1.5],
    [-1.95, 1.5],
    [-0.3, 1.5],
    [1.35, 1.5],
    [3.0, 1.4],
  ];
  for (const sx of [1.145, -1.145]) {
    for (const [zc, len] of windowCenters) {
      detailParts.push(boxPart(0.035, 0.82, len, sx, 2.06, zc, GLASS));
    }
  }
  return {
    bodyGeo,
    detailGeo: mergeParts(detailParts),
    headGeo: buildLampGeo([
      { w: 0.34, h: 0.18, d: 0.05, x: 0.86, y: 0.9, z: 4.84 },
      { w: 0.34, h: 0.18, d: 0.05, x: -0.86, y: 0.9, z: 4.84 },
    ]),
    tailGeo: buildLampGeo([
      { w: 0.28, h: 0.22, d: 0.05, x: 0.92, y: 0.95, z: -4.84 },
      { w: 0.28, h: 0.22, d: 0.05, x: -0.92, y: 0.95, z: -4.84 },
    ]),
    leftBlinkerGeo: buildBlinkerGeo(1.1, 0.9, 4.84, -4.84, 1),
    rightBlinkerGeo: buildBlinkerGeo(1.1, 0.9, 4.84, -4.84, -1),
    spec: {
      type: 3,
      halfW: 1.18,
      halfL: 4.83,
      wheelR: 0.46,
      headX: 0.86,
      headY: 0.9,
      headZ: 4.84,
      tailX: 0.92,
      tailY: 0.95,
      tailZ: -4.84,
      blinkerX: 1.1,
      blinkerY: 0.9,
      poolLength: 24,
      poolWidth: 4.8,
      tailGlowScale: 0.85,
      bodyColor: 0xf5c61c,
    },
  };
}

function buildTruck(): Omit<VehicleTemplate, 'wheelGeo' | 'wheelPositions'> {
  const bodyGeo = buildBodyGeometry([
    {
      pts: [
        [0.86, 0.46],
        [0.86, 1.06],
        [1.02, 1.24],
        [3.32, 1.24],
        [3.54, 1.08],
        [3.57, 0.78],
        [3.48, 0.42],
      ],
      width: 2.26,
      bevel: 0.05,
    },
    {
      pts: [
        [1.06, 1.2],
        [1.16, 2.28],
        [1.34, 2.44],
        [3.1, 2.44],
        [3.34, 2.28],
        [3.42, 1.2],
      ],
      width: 2.1,
      bevel: 0.06,
    },
  ]);
  const detailParts: Part[] = [
    boxPart(2.34, 2.5, 4.4, 0, 1.86, -1.25, 0xd7dade),
    boxPart(2.35, 0.14, 4.41, 0, 1.2, -1.25, 0x5c6a78),
    boxPart(2.36, 0.1, 0.05, 0, 1.86, -3.47, TRIM),
    boxPart(1.8, 0.28, 6.7, 0, 0.52, -0.15, 0x2b2e33),
    slopedPart(3.42, 1.26, 3.3, 2.28, 1.86, 0.04, GLASS),
    boxPart(0.035, 0.55, 1.0, 1.055, 1.86, 2.25, GLASS),
    boxPart(0.035, 0.55, 1.0, -1.055, 1.86, 2.25, GLASS),
    boxPart(1.5, 0.25, 0.05, 0, 0.95, 3.58, TRIM),
    boxPart(2.2, 0.22, 0.14, 0, 0.55, 3.58, TRIM),
    boxPart(2.3, 0.16, 0.12, 0, 0.45, -3.5, TRIM),
    boxPart(0.16, 0.1, 0.24, 1.18, 1.7, 3.15, TRIM),
    boxPart(0.16, 0.1, 0.24, -1.18, 1.7, 3.15, TRIM),
  ];
  return {
    bodyGeo,
    detailGeo: mergeParts(detailParts),
    headGeo: buildLampGeo([
      { w: 0.3, h: 0.2, d: 0.05, x: 0.82, y: 0.86, z: 3.58 },
      { w: 0.3, h: 0.2, d: 0.05, x: -0.82, y: 0.86, z: 3.58 },
    ]),
    tailGeo: buildLampGeo([
      { w: 0.26, h: 0.18, d: 0.05, x: 0.9, y: 0.86, z: -3.58 },
      { w: 0.26, h: 0.18, d: 0.05, x: -0.9, y: 0.86, z: -3.58 },
    ]),
    leftBlinkerGeo: buildBlinkerGeo(1.02, 0.86, 3.58, -3.58, 1),
    rightBlinkerGeo: buildBlinkerGeo(1.02, 0.86, 3.58, -3.58, -1),
    spec: {
      type: 4,
      halfW: 1.13,
      halfL: 3.57,
      wheelR: 0.44,
      headX: 0.82,
      headY: 0.86,
      headZ: 3.58,
      tailX: 0.9,
      tailY: 0.86,
      tailZ: -3.58,
      blinkerX: 1.02,
      blinkerY: 0.86,
      poolLength: 22,
      poolWidth: 4.2,
      tailGlowScale: 0.8,
      bodyColor: 0x9e3232,
    },
  };
}

export interface VehicleHandles {
  group: THREE.Group;
  bodyMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
  brakeMat: THREE.MeshStandardMaterial;
  leftBlinkerMat: THREE.MeshStandardMaterial;
  rightBlinkerMat: THREE.MeshStandardMaterial;
  wheels: THREE.Mesh[];
  steerPivots: THREE.Group[];
  wheelRadius: number;
  headRig: HeadlightRig;
  tailGlowMat: THREE.SpriteMaterial;
  tailGlows: THREE.Sprite[];
}

export interface PedHandles {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  headPivot: THREE.Group;
  coatMat: THREE.MeshStandardMaterial;
  leftHip: THREE.Group;
  rightHip: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftShoulder: THREE.Group;
  rightShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
}

export interface GaitPose {
  leftHip: number;
  rightHip: number;
  leftKnee: number;
  rightKnee: number;
  leftArm: number;
  rightArm: number;
  leftElbow: number;
  rightElbow: number;
  bob: number;
  sway: number;
}

/** Deterministic joint angles for one walk-cycle phase (radians). */
export function computeGaitPose(phase: number): GaitPose {
  const s = Math.sin(phase);
  const c = Math.cos(phase);
  return {
    leftHip: s * 0.52,
    rightHip: -s * 0.52,
    leftKnee: Math.max(0, Math.sin(phase - 0.9)) * 0.85,
    rightKnee: Math.max(0, Math.sin(phase + Math.PI - 0.9)) * 0.85,
    leftArm: -s * 0.42,
    rightArm: s * 0.42,
    leftElbow: 0.18 + Math.max(0, -s) * 0.35,
    rightElbow: 0.18 + Math.max(0, s) * 0.35,
    bob: Math.abs(c) * 0.025,
    sway: s * 0.025,
  };
}

export function animatePedestrian(
  h: PedHandles,
  walkPhase: number,
  moving: boolean,
  simTime: number,
  seed: number,
): void {
  if (moving) {
    const p = computeGaitPose(walkPhase);
    h.leftHip.rotation.x = p.leftHip;
    h.rightHip.rotation.x = p.rightHip;
    h.leftKnee.rotation.x = p.leftKnee;
    h.rightKnee.rotation.x = p.rightKnee;
    h.leftShoulder.rotation.x = p.leftArm;
    h.rightShoulder.rotation.x = p.rightArm;
    h.leftElbow.rotation.x = p.leftElbow;
    h.rightElbow.rotation.x = p.rightElbow;
    h.bodyGroup.position.y = p.bob;
    h.bodyGroup.rotation.x = 0.05;
    h.bodyGroup.rotation.z = p.sway;
    h.headPivot.rotation.y = 0;
    return;
  }
  const t = simTime + seed * 1.37;
  h.leftHip.rotation.x = 0.02;
  h.rightHip.rotation.x = -0.02;
  h.leftKnee.rotation.x = 0.05;
  h.rightKnee.rotation.x = 0.05;
  h.leftShoulder.rotation.x = Math.sin(t * 1.1) * 0.06;
  h.rightShoulder.rotation.x = Math.sin(t * 1.1 + 1.2) * 0.06;
  h.leftElbow.rotation.x = 0.12;
  h.rightElbow.rotation.x = 0.12;
  h.bodyGroup.position.y = Math.sin(t * 1.8) * 0.012;
  h.bodyGroup.rotation.x = 0.02;
  h.bodyGroup.rotation.z = Math.sin(t * 0.9) * 0.035;
  h.headPivot.rotation.y = Math.sin(t * 0.55) * 0.45;
}

export function updateVehicleWheels(handles: VehicleHandles, speed: number, dt: number, steerRad: number): void {
  const delta = -(speed * dt) / handles.wheelRadius;
  for (const w of handles.wheels) w.rotation.x += delta;
  for (const p of handles.steerPivots) p.rotation.y = steerRad;
}

export class NpcModelFactory {
  private readonly detailMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.52,
    metalness: 0.12,
  });
  private readonly wheelMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.05,
  });
  private readonly templates = new Map<number, VehicleTemplate>();
  private pedCounter = 0;

  private readonly pedTorsoGeo: THREE.BufferGeometry;
  private readonly pedHeadGeo: THREE.BufferGeometry;
  private readonly pedThighGeos: THREE.BufferGeometry[];
  private readonly pedShinGeos: THREE.BufferGeometry[];
  private readonly pedUpperArmGeo: THREE.BufferGeometry;
  private readonly pedForearmGeo: THREE.BufferGeometry;

  constructor() {
    const torso = new THREE.CapsuleGeometry(0.175, 0.36, 3, 8);
    const skirt = new THREE.CylinderGeometry(0.17, 0.215, 0.26, 8);
    this.pedTorsoGeo = mergeParts([
      { geo: torso, colorHex: null, matrix: compose(0, 1.1, 0, 0, 0, 0, 1.08, 1, 0.68) },
      { geo: skirt, colorHex: null, matrix: compose(0, 0.85, 0, 0, 0, 0, 1.02, 1, 0.68) },
    ]);
    torso.dispose();
    skirt.dispose();

    const head = new THREE.SphereGeometry(0.115, 8, 6);
    const hair = new THREE.SphereGeometry(0.12, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.58);
    this.pedHeadGeo = mergeParts([
      { geo: head, colorHex: SKIN, matrix: compose(0, 0.15, 0) },
      { geo: hair, colorHex: HAIR, matrix: compose(0, 0.17, -0.012) },
    ]);
    head.dispose();
    hair.dispose();

    this.pedThighGeos = [];
    this.pedShinGeos = [];
    for (const color of PANTS_COLORS) {
      const thigh = new THREE.CylinderGeometry(0.072, 0.058, 0.42, 7);
      this.pedThighGeos.push(mergeParts([{ geo: thigh, colorHex: color, matrix: compose(0, -0.21, 0) }]));
      thigh.dispose();

      const shin = new THREE.CylinderGeometry(0.058, 0.046, 0.42, 7);
      const shoe = new THREE.BoxGeometry(0.1, 0.075, 0.23);
      this.pedShinGeos.push(
        mergeParts([
          { geo: shin, colorHex: color, matrix: compose(0, -0.21, 0) },
          { geo: shoe, colorHex: SHOE, matrix: compose(0, -0.45, 0.045) },
        ]),
      );
      shin.dispose();
      shoe.dispose();
    }

    const upperArm = new THREE.CylinderGeometry(0.052, 0.045, 0.28, 7);
    this.pedUpperArmGeo = mergeParts([{ geo: upperArm, colorHex: null, matrix: compose(0, -0.14, 0) }]);
    upperArm.dispose();
    const forearm = new THREE.CylinderGeometry(0.045, 0.039, 0.26, 7);
    this.pedForearmGeo = mergeParts([{ geo: forearm, colorHex: null, matrix: compose(0, -0.13, 0) }]);
    forearm.dispose();
  }

  private templateFor(type: number): VehicleTemplate {
    const cached = this.templates.get(type);
    if (cached) return cached;
    let base: Omit<VehicleTemplate, 'wheelGeo' | 'wheelPositions'>;
    if (type === 0 || type === 1) base = buildSedan(type);
    else if (type === 2) base = buildMinibus();
    else if (type === 3) base = buildBus();
    else base = buildTruck();

    const spec = base.spec;
    const wheelGeo = buildWheelGeo(spec.wheelR, spec.type === 3 ? 0.28 : spec.type === 4 ? 0.28 : spec.type === 2 ? 0.24 : 0.22);
    const x = spec.halfW - 0.06;
    const frontAxle = spec.type === 0 || spec.type === 1 ? 1.32 : spec.type === 2 ? 1.75 : spec.type === 3 ? 3.05 : 2.55;
    const rearAxle = spec.type === 0 || spec.type === 1 ? -1.32 : spec.type === 2 ? -1.65 : spec.type === 3 ? -2.95 : -2.0;
    const template: VehicleTemplate = {
      ...base,
      wheelGeo,
      wheelPositions: [
        { x, y: spec.wheelR, z: frontAxle, front: true },
        { x: -x, y: spec.wheelR, z: frontAxle, front: true },
        { x, y: spec.wheelR, z: rearAxle, front: false },
        { x: -x, y: spec.wheelR, z: rearAxle, front: false },
      ],
    };
    this.templates.set(type, template);
    return template;
  }

  createVehicle(type: number): VehicleHandles {
    const tpl = this.templateFor(type);
    const spec = tpl.spec;
    const group = new THREE.Group();
    group.rotation.order = 'YXZ';

    const bodyMat = new THREE.MeshStandardMaterial({
      color: spec.bodyColor,
      vertexColors: true,
      roughness: 0.38,
      metalness: 0.14,
    });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xfff8cd,
      emissive: 0xfff2b2,
      emissiveIntensity: 0,
      roughness: 0.25,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x871818,
      emissive: 0xff2020,
      emissiveIntensity: 0,
      roughness: 0.3,
    });
    const leftBlinkerMat = new THREE.MeshStandardMaterial({
      color: 0x4a3110,
      emissive: 0xffa61a,
      emissiveIntensity: 0,
      roughness: 0.3,
    });
    const rightBlinkerMat = new THREE.MeshStandardMaterial({
      color: 0x4a3110,
      emissive: 0xffa61a,
      emissiveIntensity: 0,
      roughness: 0.3,
    });

    const bodyMesh = new THREE.Mesh(tpl.bodyGeo, bodyMat);
    bodyMesh.castShadow = true;
    bodyMesh.receiveShadow = true;
    const detailMesh = new THREE.Mesh(tpl.detailGeo, this.detailMat);
    detailMesh.castShadow = true;
    detailMesh.receiveShadow = true;
    group.add(bodyMesh, detailMesh);
    group.add(new THREE.Mesh(tpl.headGeo, headMat));
    group.add(new THREE.Mesh(tpl.tailGeo, brakeMat));
    group.add(new THREE.Mesh(tpl.leftBlinkerGeo, leftBlinkerMat));
    group.add(new THREE.Mesh(tpl.rightBlinkerGeo, rightBlinkerMat));

    const wheels: THREE.Mesh[] = [];
    const steerPivots: THREE.Group[] = [];
    for (const wp of tpl.wheelPositions) {
      const wheel = new THREE.Mesh(tpl.wheelGeo, this.wheelMat);
      wheel.castShadow = true;
      wheel.receiveShadow = true;
      if (wp.front) {
        const pivot = new THREE.Group();
        pivot.position.set(wp.x, wp.y, wp.z);
        pivot.add(wheel);
        group.add(pivot);
        steerPivots.push(pivot);
      } else {
        wheel.position.set(wp.x, wp.y, wp.z);
        group.add(wheel);
      }
      wheels.push(wheel);
    }

    const headRig = createHeadlightRig({
      singlePool: true,
      lensGlow: true,
      lampSpacing: spec.headX,
      lightY: spec.headY,
      poolStart: spec.halfL + 0.15,
      poolLength: spec.poolLength,
      poolWidth: spec.poolWidth,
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
    for (const sx of [spec.tailX, -spec.tailX]) {
      const s = new THREE.Sprite(tailGlowMat);
      s.position.set(sx, spec.tailY, spec.tailZ - 0.06);
      s.scale.set(spec.tailGlowScale, spec.tailGlowScale, 1);
      s.visible = false;
      group.add(s);
      tailGlows.push(s);
    }

    return {
      group,
      bodyMat,
      headMat,
      brakeMat,
      leftBlinkerMat,
      rightBlinkerMat,
      wheels,
      steerPivots,
      wheelRadius: spec.wheelR,
      headRig,
      tailGlowMat,
      tailGlows,
    };
  }

  createPedestrian(): PedHandles {
    const variant = this.pedCounter % this.pedThighGeos.length;
    this.pedCounter++;
    const group = new THREE.Group();
    const bodyGroup = new THREE.Group();
    group.add(bodyGroup);

    const coatMat = new THREE.MeshStandardMaterial({
      color: 0x2a4062,
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.02,
    });
    const torso = new THREE.Mesh(this.pedTorsoGeo, coatMat);
    torso.castShadow = true;
    torso.receiveShadow = true;
    bodyGroup.add(torso);

    const headPivot = new THREE.Group();
    headPivot.position.set(0, 1.47, 0);
    const head = new THREE.Mesh(this.pedHeadGeo, this.detailMat);
    head.castShadow = true;
    headPivot.add(head);
    bodyGroup.add(headPivot);

    const thighGeo = this.pedThighGeos[variant];
    const shinGeo = this.pedShinGeos[variant];

    const leftHip = new THREE.Group();
    leftHip.position.set(0.095, 0.88, 0);
    const leftThigh = new THREE.Mesh(thighGeo, this.detailMat);
    leftThigh.castShadow = true;
    leftHip.add(leftThigh);
    const leftKnee = new THREE.Group();
    leftKnee.position.set(0, -0.42, 0);
    const leftShin = new THREE.Mesh(shinGeo, this.detailMat);
    leftShin.castShadow = true;
    leftKnee.add(leftShin);
    leftHip.add(leftKnee);
    bodyGroup.add(leftHip);

    const rightHip = new THREE.Group();
    rightHip.position.set(-0.095, 0.88, 0);
    const rightThigh = new THREE.Mesh(thighGeo, this.detailMat);
    rightThigh.castShadow = true;
    rightHip.add(rightThigh);
    const rightKnee = new THREE.Group();
    rightKnee.position.set(0, -0.42, 0);
    const rightShin = new THREE.Mesh(shinGeo, this.detailMat);
    rightShin.castShadow = true;
    rightKnee.add(rightShin);
    rightHip.add(rightKnee);
    bodyGroup.add(rightHip);

    const makeArm = (side: number): { shoulder: THREE.Group; elbow: THREE.Group } => {
      const shoulder = new THREE.Group();
      shoulder.position.set(0.25 * side, 1.37, 0);
      const upper = new THREE.Mesh(this.pedUpperArmGeo, coatMat);
      upper.castShadow = true;
      shoulder.add(upper);
      const elbow = new THREE.Group();
      elbow.position.set(0, -0.28, 0);
      const forearm = new THREE.Mesh(this.pedForearmGeo, coatMat);
      forearm.castShadow = true;
      elbow.add(forearm);
      shoulder.add(elbow);
      bodyGroup.add(shoulder);
      return { shoulder, elbow };
    };
    const left = makeArm(1);
    const right = makeArm(-1);

    return {
      group,
      bodyGroup,
      headPivot,
      coatMat,
      leftHip,
      rightHip,
      leftKnee,
      rightKnee,
      leftShoulder: left.shoulder,
      rightShoulder: right.shoulder,
      leftElbow: left.elbow,
      rightElbow: right.elbow,
    };
  }
}
