import * as THREE from 'three';

let glowTexture: THREE.CanvasTexture | null = null;
let poolTexture: THREE.CanvasTexture | null = null;
let coneTexture: THREE.CanvasTexture | null = null;

function finishTexture(tex: THREE.CanvasTexture): THREE.CanvasTexture {
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export function createGlowTexture(): THREE.CanvasTexture {
  if (glowTexture) return glowTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.22, 'rgba(255,252,235,0.82)');
    g.addColorStop(0.5, 'rgba(255,240,200,0.28)');
    g.addColorStop(1, 'rgba(255,230,180,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  glowTexture = finishTexture(new THREE.CanvasTexture(canvas));
  return glowTexture;
}

export function createBeamPoolTexture(): THREE.CanvasTexture {
  if (poolTexture) return poolTexture;
  const w = 64;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const img = ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      const d = y / (h - 1); // 0 = near bumper, 1 = far fade
      const env = Math.min(1, d / 0.07) * Math.pow(Math.max(0, 1 - d), 1.35);
      const halfW = 0.3 + 0.64 * d;
      for (let x = 0; x < w; x++) {
        const u = (x - (w - 1) / 2) / ((w - 1) / 2);
        const t = Math.max(0, 1 - Math.abs(u) / halfW);
        const lat = t * t * (3 - 2 * t);
        const a = Math.max(0, Math.min(1, env * lat * 1.15));
        const i = (y * w + x) * 4;
        img.data[i] = 255;
        img.data[i + 1] = 249;
        img.data[i + 2] = 228;
        img.data[i + 3] = Math.round(a * 255);
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  poolTexture = finishTexture(new THREE.CanvasTexture(canvas));
  return poolTexture;
}

function getConeTexture(): THREE.CanvasTexture {
  if (coneTexture) return coneTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 8;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, 'rgba(255,248,224,0.62)');
    g.addColorStop(0.35, 'rgba(255,244,210,0.24)');
    g.addColorStop(1, 'rgba(255,240,200,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 64);
  }
  coneTexture = finishTexture(new THREE.CanvasTexture(canvas));
  return coneTexture;
}

/** Visual headlight strength from player switch, night factor and rain. */
export function computeBeamIntensity(headlightsOn: boolean, nightFactor: number, isWet: boolean): number {
  if (headlightsOn) return 1.0;
  const auto = Math.max(0, Math.min(1, (nightFactor - 0.22) / 0.5));
  const wetBase = isWet ? 0.3 : 0.0;
  return Math.min(1, Math.max(auto, wetBase));
}

export interface HeadlightRigOptions {
  lampSpacing?: number;
  lightY?: number;
  poolStart?: number;
  poolLength?: number;
  poolWidth?: number;
  poolY?: number;
  coneLength?: number;
  coneRadius?: number;
  lensGlow?: boolean;
  singlePool?: boolean;
  color?: number;
}

interface OpacityEntry {
  mat: THREE.MeshBasicMaterial | THREE.SpriteMaterial;
  base: number;
  wetBoost: boolean;
}

/** Additive headlight visual: ground pools, soft cone volume and lens glow sprites. */
export class HeadlightRig {
  readonly group = new THREE.Group();
  private readonly mats: OpacityEntry[] = [];
  private readonly geos: THREE.BufferGeometry[] = [];
  private readonly poolMat: THREE.MeshBasicMaterial;
  private readonly baseColor: number;

  constructor(opts: HeadlightRigOptions = {}) {
    const spacing = opts.lampSpacing ?? 0.92;
    const lightY = opts.lightY ?? 0.85;
    const poolStart = opts.poolStart ?? 5.8;
    const poolLength = opts.poolLength ?? 34;
    const poolWidth = opts.poolWidth ?? 2.6;
    const poolY = opts.poolY ?? 0.09;
    const coneLength = opts.coneLength ?? 0;
    const coneRadius = opts.coneRadius ?? 2.2;
    const color = opts.color ?? 0xfff2c4;
    this.baseColor = color;

    const poolGeo = new THREE.PlaneGeometry(poolWidth, poolLength);
    poolGeo.rotateX(-Math.PI / 2);
    this.geos.push(poolGeo);
    this.poolMat = new THREE.MeshBasicMaterial({
      map: createBeamPoolTexture(),
      color,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const poolMat = this.poolMat;
    this.mats.push({ mat: poolMat, base: 0.62, wetBoost: true });
    const poolXs = opts.singlePool ? [0] : [-spacing, spacing];
    for (const x of poolXs) {
      const m = new THREE.Mesh(poolGeo, poolMat);
      m.position.set(x, poolY, poolStart + poolLength / 2);
      m.renderOrder = 2;
      this.group.add(m);
    }

    if (coneLength > 0) {
      const coneGeo = new THREE.CylinderGeometry(0.12, coneRadius, coneLength, 10, 1, true);
      coneGeo.rotateX(-Math.PI / 2);
      coneGeo.translate(0, 0, coneLength / 2);
      this.geos.push(coneGeo);
      const coneMat = new THREE.MeshBasicMaterial({
        map: getConeTexture(),
        color,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      this.mats.push({ mat: coneMat, base: 0.11, wetBoost: false });
      const coneXs = opts.singlePool ? [0] : [-spacing, spacing];
      for (const x of coneXs) {
        const c = new THREE.Mesh(coneGeo, coneMat);
        c.position.set(x, lightY, poolStart);
        c.renderOrder = 3;
        this.group.add(c);
      }
    }

    if (opts.lensGlow) {
      const glowMat = new THREE.SpriteMaterial({
        map: createGlowTexture(),
        color: 0xfff6dc,
        transparent: true,
        opacity: 0,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      });
      this.mats.push({ mat: glowMat, base: 0.95, wetBoost: false });
      for (const sx of [-spacing, spacing]) {
        const s = new THREE.Sprite(glowMat);
        s.position.set(sx, lightY, poolStart - 0.06);
        s.scale.set(1.35, 1.35, 1);
        this.group.add(s);
      }
    }
  }

  setIntensity(intensity: number, wet = false): void {
    const t = Math.max(0, Math.min(1, intensity));
    this.group.visible = t > 0.02;
    if (!this.group.visible) return;
    this.poolMat.color.setHex(wet ? 0xffe9b5 : this.baseColor);
    for (const entry of this.mats) {
      const boost = wet && entry.wetBoost ? 1.45 : 1.0;
      entry.mat.opacity = Math.min(1, entry.base * t * boost);
    }
  }

  dispose(): void {
    for (const g of this.geos) g.dispose();
    for (const e of this.mats) e.mat.dispose();
  }
}

export function createHeadlightRig(opts: HeadlightRigOptions = {}): HeadlightRig {
  return new HeadlightRig(opts);
}
