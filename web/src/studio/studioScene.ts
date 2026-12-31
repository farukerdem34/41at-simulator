import * as THREE from 'three';
import { RETRO_HEIGHT, RETRO_WIDTH, RetroPostPipeline } from '../renderer/retroPost.ts';
import type {
  LayerName,
  PolyBuildingRec,
  PropRec,
  RoadSegRec,
  SelectionRef,
  StudioWorldDoc,
} from './types.ts';

export const CHUNK_SIZE = 400;

export function chunkKeyForXZ(x: number, z: number): string {
  return `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`;
}

export interface LayerState {
  visible: boolean;
  locked: boolean;
}

class GeomBuf {
  pos: number[] = [];
  col: number[] = [];
  norm: number[] = [];

  pushTri(
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    r: number, g: number, b: number,
    nx = 0, ny = 1, nz = 0,
  ): void {
    this.pos.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
    const cr = r / 255;
    const cg = g / 255;
    const cb = b / 255;
    this.col.push(cr, cg, cb, cr, cg, cb, cr, cg, cb);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  pushQuad(
    x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number,
    x3: number, y3: number, z3: number,
    x4: number, y4: number, z4: number,
    r: number, g: number, b: number,
    nx = 0, ny = 1, nz = 0,
  ): void {
    this.pushTri(x1, y1, z1, x2, y2, z2, x3, y3, z3, r, g, b, nx, ny, nz);
    this.pushTri(x1, y1, z1, x3, y3, z3, x4, y4, z4, r, g, b, nx, ny, nz);
  }

  toGeometry(): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }
}

const BLD_PALETTE: Array<[number, number, number]> = [
  [212, 196, 174],
  [196, 178, 158],
  [184, 188, 194],
  [216, 186, 152],
];

const SKY_PALETTE: Array<[number, number, number]> = [
  [124, 156, 186],
  [144, 168, 192],
  [110, 140, 172],
];

export class StudioSceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private readonly retroPost: RetroPostPipeline;

  retroPreview = false;

  readonly layerStates: Record<LayerName, LayerState> = {
    route: { visible: true, locked: false },
    stops: { visible: true, locked: false },
    buildings: { visible: true, locked: false },
    props: { visible: true, locked: false },
    roads: { visible: true, locked: false },
    parks: { visible: true, locked: false },
    water: { visible: true, locked: false },
    terrain: { visible: true, locked: false },
  };

  private readonly matVertex: THREE.MeshLambertMaterial;
  private readonly matWater: THREE.MeshLambertMaterial;

  private readonly groups: Record<LayerName, THREE.Group>;
  private readonly selectionGroup = new THREE.Group();
  private readonly drawPreviewGroup = new THREE.Group();
  private readonly brushRing: THREE.Mesh;

  private terrainChunks = new Map<string, { indices: number[]; mesh: THREE.Mesh | null }>();
  private buildingChunks = new Map<string, { indices: number[]; mesh: THREE.Mesh | null }>();
  private roadChunks = new Map<string, { indices: number[]; mesh: THREE.Mesh | null }>();
  private parkChunks = new Map<string, { indices: number[]; mesh: THREE.Mesh | null }>();
  private waterMesh: THREE.Mesh | null = null;
  private routeMesh: THREE.Mesh | null = null;
  private routeLine: THREE.Line | null = null;
  private routeHandleGroup = new THREE.Group();
  private stopMeshes: THREE.Object3D[] = [];
  private propMeshes: THREE.Object3D[] = [];

  private doc: StudioWorldDoc | null = null;
  private raycaster = new THREE.Raycaster();
  private lastRouteCamCheck = new THREE.Vector3(1e9, 1e9, 1e9);

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#7ca3c8');
    this.scene.fog = new THREE.Fog('#8db0d0', 950, 3200);

    this.camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.25, 4200);
    this.retroPost = new RetroPostPipeline();

    const hemi = new THREE.HemisphereLight('#e8f1ff', '#4b5563', 0.95);
    const dir = new THREE.DirectionalLight('#fff4de', 1.15);
    dir.position.set(220, 480, 180);
    const amb = new THREE.AmbientLight('#ffffff', 0.25);
    this.scene.add(hemi, dir, amb);

    this.matVertex = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.matWater = new THREE.MeshLambertMaterial({
      color: '#2d6894',
      transparent: true,
      opacity: 0.85,
      side: THREE.DoubleSide,
    });

    this.groups = {
      terrain: new THREE.Group(),
      water: new THREE.Group(),
      parks: new THREE.Group(),
      roads: new THREE.Group(),
      route: new THREE.Group(),
      buildings: new THREE.Group(),
      stops: new THREE.Group(),
      props: new THREE.Group(),
    };
    for (const g of Object.values(this.groups)) {
      this.scene.add(g);
    }
    this.groups.route.add(this.routeHandleGroup);
    this.scene.add(this.selectionGroup, this.drawPreviewGroup);

    const ringGeom = new THREE.RingGeometry(0.85, 1.0, 40);
    ringGeom.rotateX(-Math.PI / 2);
    this.brushRing = new THREE.Mesh(
      ringGeom,
      new THREE.MeshBasicMaterial({ color: '#f59e0b', side: THREE.DoubleSide, depthTest: false }),
    );
    this.brushRing.visible = false;
    this.brushRing.renderOrder = 20;
    this.scene.add(this.brushRing);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, width);
    const h = Math.max(1, height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    if (this.retroPreview) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(RETRO_WIDTH, RETRO_HEIGHT, false);
    } else {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h, false);
    }
  }

  setRetroPreview(enabled: boolean, viewportWidth: number, viewportHeight: number): void {
    this.retroPreview = enabled;
    this.resize(viewportWidth, viewportHeight);
  }

  setLayerVisible(layer: LayerName, visible: boolean): void {
    this.layerStates[layer].visible = visible;
    this.groups[layer].visible = visible;
  }

  setLayerLocked(layer: LayerName, locked: boolean): void {
    this.layerStates[layer].locked = locked;
  }

  loadDoc(doc: StudioWorldDoc): void {
    this.doc = doc;
    this.rebuildAll();
  }

  rebuildAll(): void {
    if (!this.doc) return;
    this.reindexTerrainChunks();
    this.reindexBuildingChunks();
    this.reindexRoadChunks();
    this.reindexParkChunks();
    this.rebuildWater();
    this.rebuildRoute();
    this.rebuildStops();
    this.rebuildProps();
  }

  rebuildLayer(layer: LayerName, dirtyChunks?: Set<string>): void {
    if (!this.doc) return;
    switch (layer) {
      case 'terrain':
        if (dirtyChunks && dirtyChunks.size > 0) {
          for (const ck of dirtyChunks) this.rebuildTerrainChunk(ck);
        } else {
          this.reindexTerrainChunks();
        }
        break;
      case 'buildings':
        if (dirtyChunks && dirtyChunks.size > 0) {
          this.reindexBuildingChunks(dirtyChunks);
        } else {
          this.reindexBuildingChunks();
        }
        break;
      case 'roads':
        if (dirtyChunks && dirtyChunks.size > 0) {
          this.reindexRoadChunks(dirtyChunks);
        } else {
          this.reindexRoadChunks();
        }
        break;
      case 'parks':
        if (dirtyChunks && dirtyChunks.size > 0) {
          this.reindexParkChunks(dirtyChunks);
        } else {
          this.reindexParkChunks();
        }
        break;
      case 'water':
        this.rebuildWater();
        break;
      case 'route':
        this.rebuildRoute();
        break;
      case 'stops':
        this.rebuildStops();
        break;
      case 'props':
        this.rebuildProps();
        break;
    }
  }

  private disposeGroupMeshes(group: THREE.Group): void {
    for (let i = group.children.length - 1; i >= 0; i--) {
      const ch = group.children[i];
      if (ch instanceof THREE.Mesh || ch instanceof THREE.Line) {
        ch.geometry.dispose();
        group.remove(ch);
      }
    }
  }

  private reindexTerrainChunks(): void {
    if (!this.doc) return;
    for (const c of this.terrainChunks.values()) {
      if (c.mesh) {
        c.mesh.geometry.dispose();
        this.groups.terrain.remove(c.mesh);
      }
    }
    this.terrainChunks.clear();
    for (let i = 0; i < this.doc.terrain.length; i++) {
      const c = this.doc.terrain[i];
      const ck = chunkKeyForXZ((c.x0 + c.x1) * 0.5, (c.z0 + c.z1) * 0.5);
      let entry = this.terrainChunks.get(ck);
      if (!entry) {
        entry = { indices: [], mesh: null };
        this.terrainChunks.set(ck, entry);
      }
      entry.indices.push(i);
    }
    for (const ck of this.terrainChunks.keys()) {
      this.rebuildTerrainChunk(ck);
    }
  }

  private rebuildTerrainChunk(ck: string): void {
    if (!this.doc) return;
    const entry = this.terrainChunks.get(ck);
    if (!entry) return;
    if (entry.mesh) {
      entry.mesh.geometry.dispose();
      this.groups.terrain.remove(entry.mesh);
      entry.mesh = null;
    }
    const gb = new GeomBuf();
    for (const idx of entry.indices) {
      const c = this.doc.terrain[idx];
      if (!c) continue;
      let r = 112;
      let g = 116;
      let b = 104;
      if (c.landType === 1) {
        r = 68;
        g = 122;
        b = 64;
      } else if (c.landType === 2) {
        r = 45;
        g = 96;
        b = 132;
      }
      gb.pushQuad(c.x0, c.y00, c.z0, c.x1, c.y10, c.z0, c.x1, c.y11, c.z1, c.x0, c.y01, c.z1, r, g, b);
    }
    const geom = gb.toGeometry();
    if (geom) {
      const mesh = new THREE.Mesh(geom, this.matVertex);
      mesh.userData = { layer: 'terrain', chunkKey: ck };
      this.groups.terrain.add(mesh);
      entry.mesh = mesh;
    }
  }

  private reindexBuildingChunks(onlyChunks?: Set<string>): void {
    if (!this.doc) return;
    if (!onlyChunks) {
      for (const c of this.buildingChunks.values()) {
        if (c.mesh) {
          c.mesh.geometry.dispose();
          this.groups.buildings.remove(c.mesh);
        }
      }
      this.buildingChunks.clear();
    } else {
      for (const entry of this.buildingChunks.values()) entry.indices = [];
    }

    for (let i = 0; i < this.doc.buildings.length; i++) {
      const b = this.doc.buildings[i];
      const ck = chunkKeyForXZ(b.cx, b.cz);
      let entry = this.buildingChunks.get(ck);
      if (!entry) {
        entry = { indices: [], mesh: null };
        this.buildingChunks.set(ck, entry);
      }
      entry.indices.push(i);
    }

    const targets = onlyChunks ? Array.from(onlyChunks) : Array.from(this.buildingChunks.keys());
    for (const ck of targets) {
      this.rebuildBuildingChunk(ck);
    }
  }

  private rebuildBuildingChunk(ck: string): void {
    if (!this.doc) return;
    const entry = this.buildingChunks.get(ck);
    if (!entry) return;
    if (entry.mesh) {
      entry.mesh.geometry.dispose();
      this.groups.buildings.remove(entry.mesh);
      entry.mesh = null;
    }
    const gb = new GeomBuf();
    for (const idx of entry.indices) {
      const b = this.doc.buildings[idx];
      if (!b || b.verts.length < 3) continue;
      let col: [number, number, number];
      if (b.kind === 1) col = [226, 224, 214];
      else if (b.kind === 2) col = SKY_PALETTE[Math.abs(b.colorIdx) % SKY_PALETTE.length];
      else if (b.kind === 4) col = [178, 146, 114];
      else col = BLD_PALETTE[Math.abs(b.colorIdx) % BLD_PALETTE.length];

      const y0 = b.baseY - 0.5;
      const y1 = b.baseY + b.height;
      // Roof
      for (const [t0, t1, t2] of b.tris) {
        const v0 = b.verts[t0];
        const v1 = b.verts[t1];
        const v2 = b.verts[t2];
        if (!v0 || !v1 || !v2) continue;
        gb.pushTri(v0[0], y1, v0[1], v1[0], y1, v1[1], v2[0], y1, v2[1], col[0] * 0.92, col[1] * 0.92, col[2] * 0.94);
      }
      // Walls
      for (let k = 0; k < b.verts.length; k++) {
        const [ax, az] = b.verts[k];
        const [bx, bz] = b.verts[(k + 1) % b.verts.length];
        const dx = bx - ax;
        const dz = bz - az;
        const len = Math.hypot(dx, dz) || 1;
        const nx = dz / len;
        const nz = -dx / len;
        const shade = 0.78 + 0.22 * Math.abs(nx * 0.6 + nz * 0.8);
        gb.pushQuad(
          ax, y0, az,
          bx, y0, bz,
          bx, y1, bz,
          ax, y1, az,
          col[0] * shade, col[1] * shade, col[2] * shade,
          nx, 0, nz,
        );
      }
    }
    const geom = gb.toGeometry();
    if (geom) {
      const mesh = new THREE.Mesh(geom, this.matVertex);
      mesh.userData = { layer: 'buildings', chunkKey: ck };
      this.groups.buildings.add(mesh);
      entry.mesh = mesh;
    }
  }

  private reindexRoadChunks(onlyChunks?: Set<string>): void {
    if (!this.doc) return;
    if (!onlyChunks) {
      for (const c of this.roadChunks.values()) {
        if (c.mesh) {
          c.mesh.geometry.dispose();
          this.groups.roads.remove(c.mesh);
        }
      }
      this.roadChunks.clear();
    } else {
      for (const entry of this.roadChunks.values()) entry.indices = [];
    }

    for (let i = 0; i < this.doc.roads.length; i++) {
      const r = this.doc.roads[i];
      const ck = chunkKeyForXZ((r.x1 + r.x2) * 0.5, (r.z1 + r.z2) * 0.5);
      let entry = this.roadChunks.get(ck);
      if (!entry) {
        entry = { indices: [], mesh: null };
        this.roadChunks.set(ck, entry);
      }
      entry.indices.push(i);
    }

    const targets = onlyChunks ? Array.from(onlyChunks) : Array.from(this.roadChunks.keys());
    for (const ck of targets) {
      this.rebuildRoadChunk(ck);
    }
  }

  private rebuildRoadChunk(ck: string): void {
    if (!this.doc) return;
    const entry = this.roadChunks.get(ck);
    if (!entry) return;
    if (entry.mesh) {
      entry.mesh.geometry.dispose();
      this.groups.roads.remove(entry.mesh);
      entry.mesh = null;
    }
    const gb = new GeomBuf();
    for (const idx of entry.indices) {
      const r = this.doc.roads[idx];
      if (!r) continue;
      const dx = r.x2 - r.x1;
      const dz = r.z2 - r.z1;
      const len = Math.hypot(dx, dz);
      if (len < 0.1) continue;
      const rx = -dz / len;
      const rz = dx / len;
      const c = r.isBridge ? 110 : r.roadClass <= 1 ? 66 : 82;
      const ay = 0.07;
      gb.pushQuad(
        r.x1 - rx * r.halfWidth, r.y1 + ay, r.z1 - rz * r.halfWidth,
        r.x1 + rx * r.halfWidth, r.y1 + ay, r.z1 + rz * r.halfWidth,
        r.x2 + rx * r.halfWidth, r.y2 + ay, r.z2 + rz * r.halfWidth,
        r.x2 - rx * r.halfWidth, r.y2 + ay, r.z2 - rz * r.halfWidth,
        c, c + 3, c + 8,
      );
    }
    const geom = gb.toGeometry();
    if (geom) {
      const mesh = new THREE.Mesh(geom, this.matVertex);
      mesh.userData = { layer: 'roads', chunkKey: ck };
      this.groups.roads.add(mesh);
      entry.mesh = mesh;
    }
  }

  private reindexParkChunks(onlyChunks?: Set<string>): void {
    if (!this.doc) return;
    if (!onlyChunks) {
      for (const c of this.parkChunks.values()) {
        if (c.mesh) {
          c.mesh.geometry.dispose();
          this.groups.parks.remove(c.mesh);
        }
      }
      this.parkChunks.clear();
    } else {
      for (const entry of this.parkChunks.values()) entry.indices = [];
    }

    for (let i = 0; i < this.doc.parks.length; i++) {
      const p = this.doc.parks[i];
      const ck = chunkKeyForXZ((p.x1 + p.x2 + p.x3) / 3, (p.z1 + p.z2 + p.z3) / 3);
      let entry = this.parkChunks.get(ck);
      if (!entry) {
        entry = { indices: [], mesh: null };
        this.parkChunks.set(ck, entry);
      }
      entry.indices.push(i);
    }

    const targets = onlyChunks ? Array.from(onlyChunks) : Array.from(this.parkChunks.keys());
    for (const ck of targets) {
      this.rebuildParkChunk(ck);
    }
  }

  private rebuildParkChunk(ck: string): void {
    if (!this.doc) return;
    const entry = this.parkChunks.get(ck);
    if (!entry) return;
    if (entry.mesh) {
      entry.mesh.geometry.dispose();
      this.groups.parks.remove(entry.mesh);
      entry.mesh = null;
    }
    const gb = new GeomBuf();
    for (const idx of entry.indices) {
      const p = this.doc.parks[idx];
      if (!p) continue;
      const r = p.kind === 2 ? 52 : p.kind === 1 ? 66 : 74;
      const g = p.kind === 2 ? 116 : p.kind === 1 ? 132 : 148;
      const b = p.kind === 2 ? 56 : p.kind === 1 ? 54 : 62;
      gb.pushTri(p.x1, p.y1 + 0.08, p.z1, p.x2, p.y2 + 0.08, p.z2, p.x3, p.y3 + 0.08, p.z3, r, g, b);
    }
    const geom = gb.toGeometry();
    if (geom) {
      const mesh = new THREE.Mesh(geom, this.matVertex);
      mesh.userData = { layer: 'parks', chunkKey: ck };
      this.groups.parks.add(mesh);
      entry.mesh = mesh;
    }
  }

  private rebuildWater(): void {
    if (!this.doc) return;
    if (this.waterMesh) {
      this.waterMesh.geometry.dispose();
      this.groups.water.remove(this.waterMesh);
      this.waterMesh = null;
    }
    if (this.doc.water.length === 0) return;
    const pos: number[] = [];
    const norm: number[] = [];
    for (const w of this.doc.water) {
      pos.push(w.x1, w.waterY + 0.05, w.z1, w.x2, w.waterY + 0.05, w.z2, w.x3, w.waterY + 0.05, w.z3);
      norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
    }
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
    geom.computeBoundingSphere();
    this.waterMesh = new THREE.Mesh(geom, this.matWater);
    this.waterMesh.userData = { layer: 'water' };
    this.groups.water.add(this.waterMesh);
  }

  private rebuildRoute(): void {
    if (!this.doc) return;
    if (this.routeMesh) {
      this.routeMesh.geometry.dispose();
      this.groups.route.remove(this.routeMesh);
      this.routeMesh = null;
    }
    if (this.routeLine) {
      this.routeLine.geometry.dispose();
      this.groups.route.remove(this.routeLine);
      this.routeLine = null;
    }
    const pts = this.doc.route;
    if (pts.length < 2) return;

    const gb = new GeomBuf();
    const linePts: THREE.Vector3[] = [];
    for (let i = 0; i < pts.length; i++) {
      linePts.push(new THREE.Vector3(pts[i].x, pts[i].y + 0.28, pts[i].z));
      if (i + 1 >= pts.length) continue;
      const a = pts[i];
      const b = pts[i + 1];
      const br = a.isBridge || b.isBridge;
      const col = br ? [130, 134, 146] : [54, 58, 66];
      gb.pushQuad(
        a.x - a.rx * a.halfWidth, a.y + 0.1, a.z - a.rz * a.halfWidth,
        a.x + a.rx * a.halfWidth, a.y + 0.1, a.z + a.rz * a.halfWidth,
        b.x + b.rx * b.halfWidth, b.y + 0.1, b.z + b.rz * b.halfWidth,
        b.x - b.rx * b.halfWidth, b.y + 0.1, b.z - b.rz * b.halfWidth,
        col[0], col[1], col[2],
      );
    }
    const geom = gb.toGeometry();
    if (geom) {
      this.routeMesh = new THREE.Mesh(geom, this.matVertex);
      this.routeMesh.userData = { layer: 'route', kind: 'ribbon' };
      this.groups.route.add(this.routeMesh);
    }

    const lineGeom = new THREE.BufferGeometry().setFromPoints(linePts);
    this.routeLine = new THREE.Line(
      lineGeom,
      new THREE.LineBasicMaterial({ color: '#facc15' }),
    );
    this.groups.route.add(this.routeLine);
    this.lastRouteCamCheck.set(1e9, 1e9, 1e9);
    this.refreshNearbyRouteHandles(true);
  }

  refreshNearbyRouteHandles(force = false): void {
    if (!this.doc) return;
    if (!force && this.camera.position.distanceToSquared(this.lastRouteCamCheck) < 40 * 40) {
      return;
    }
    this.lastRouteCamCheck.copy(this.camera.position);
    this.disposeGroupMeshes(this.routeHandleGroup);

    const cx = this.camera.position.x;
    const cz = this.camera.position.z;
    const maxD2 = 750 * 750;
    const geom = new THREE.SphereGeometry(0.95, 10, 8);
    const matNormal = new THREE.MeshBasicMaterial({ color: '#fbbf24' });
    const matBridge = new THREE.MeshBasicMaterial({ color: '#38bdf8' });

    for (const p of this.doc.route) {
      const dx = p.x - cx;
      const dz = p.z - cz;
      if (dx * dx + dz * dz > maxD2) continue;
      const m = new THREE.Mesh(geom, p.isBridge ? matBridge : matNormal);
      m.position.set(p.x, p.y + 0.55, p.z);
      m.userData = { layer: 'route', id: p.id };
      this.routeHandleGroup.add(m);
    }
  }

  private rebuildStops(): void {
    if (!this.doc) return;
    this.disposeGroupMeshes(this.groups.stops);
    this.stopMeshes = [];

    const boxGeom = new THREE.BoxGeometry(2.4, 3.0, 4.4);
    const matMinor = new THREE.MeshLambertMaterial({ color: '#f59e0b' });
    const matMajor = new THREE.MeshLambertMaterial({ color: '#ef4444' });

    for (const s of this.doc.stops) {
      const m = new THREE.Mesh(boxGeom, s.isMajor ? matMajor : matMinor);
      m.position.set(s.x, s.y + 1.5, s.z);
      m.userData = { layer: 'stops', id: s.id };
      this.groups.stops.add(m);
      this.stopMeshes.push(m);
    }
  }

  private rebuildProps(): void {
    if (!this.doc) return;
    this.disposeGroupMeshes(this.groups.props);
    this.propMeshes = [];

    const tlGeom = new THREE.CylinderGeometry(0.35, 0.35, 5.2, 6);
    const cwGeom = new THREE.BoxGeometry(3.2, 0.14, 7.2);
    const trGeom = new THREE.ConeGeometry(1.8, 1.0, 6);
    const gnGeom = new THREE.BoxGeometry(12.0, 1.2, 1.0);
    const flGeom = new THREE.CylinderGeometry(0.16, 0.22, 1.0, 6);

    const tlMat = new THREE.MeshLambertMaterial({ color: '#ef4444' });
    const cwMat = new THREE.MeshLambertMaterial({ color: '#e5e7eb' });
    const trMat = new THREE.MeshLambertMaterial({ color: '#22c55e' });
    const wlMat = new THREE.MeshLambertMaterial({ color: '#a89070' });
    const gnMat = new THREE.MeshLambertMaterial({ color: '#1d4ed8' });
    const flMat = new THREE.MeshLambertMaterial({ color: '#dc2626' });

    for (const p of this.doc.props) {
      let mesh: THREE.Mesh;
      if (p.tag === 'TL') {
        mesh = new THREE.Mesh(tlGeom, tlMat);
        mesh.position.set(p.x, p.y + 2.6, p.z);
        mesh.rotation.y = (p.yawDeg * Math.PI) / 180;
      } else if (p.tag === 'CW') {
        mesh = new THREE.Mesh(cwGeom, cwMat);
        mesh.position.set(p.x, p.y + 0.12, p.z);
        mesh.rotation.y = (p.yawDeg * Math.PI) / 180;
      } else if (p.tag === 'TR') {
        mesh = new THREE.Mesh(trGeom, trMat);
        mesh.scale.set(1, p.h, 1);
        mesh.position.set(p.x, p.y + p.h * 0.5, p.z);
      } else if (p.tag === 'WL') {
        const dx = p.x2 - p.x1;
        const dz = p.z2 - p.z1;
        const len = Math.max(0.5, Math.hypot(dx, dz));
        const geom = new THREE.BoxGeometry(2.0, p.h, len);
        mesh = new THREE.Mesh(geom, wlMat);
        mesh.position.set((p.x1 + p.x2) * 0.5, (p.y1 + p.y2) * 0.5 + p.h * 0.5, (p.z1 + p.z2) * 0.5);
        mesh.rotation.y = Math.atan2(dx, dz);
      } else if (p.tag === 'GN') {
        mesh = new THREE.Mesh(gnGeom, gnMat);
        mesh.position.set(p.x, p.y + 5.8, p.z);
        mesh.rotation.y = (p.yawDeg * Math.PI) / 180;
      } else {
        mesh = new THREE.Mesh(flGeom, flMat);
        mesh.scale.set(1, p.h, 1);
        mesh.position.set(p.x, p.y + p.h * 0.5, p.z);
      }
      mesh.userData = { layer: 'props', id: p.id };
      this.groups.props.add(mesh);
      this.propMeshes.push(mesh);
    }
  }

  updateSelectionVisuals(selection: ReadonlyArray<SelectionRef>): void {
    this.disposeGroupMeshes(this.selectionGroup);
    if (!this.doc || selection.length === 0) return;

    const ringGeom = new THREE.RingGeometry(2.0, 2.6, 24);
    ringGeom.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color: '#38bdf8', side: THREE.DoubleSide, depthTest: false });

    for (const sel of selection) {
      const pos = this.getRecordCenter(sel);
      if (!pos) continue;
      const m = new THREE.Mesh(ringGeom, mat);
      m.position.set(pos.x, pos.y + 0.5, pos.z);
      m.scale.setScalar(sel.layer === 'buildings' ? 3.2 : 1.4);
      m.renderOrder = 25;
      this.selectionGroup.add(m);
    }
  }

  getRecordCenter(sel: SelectionRef): THREE.Vector3 | null {
    if (!this.doc) return null;
    if (sel.layer === 'route') {
      const p = this.doc.route.find((r) => r.id === sel.id);
      return p ? new THREE.Vector3(p.x, p.y, p.z) : null;
    }
    if (sel.layer === 'stops') {
      const s = this.doc.stops.find((x) => x.id === sel.id);
      return s ? new THREE.Vector3(s.x, s.y, s.z) : null;
    }
    if (sel.layer === 'buildings') {
      const b = this.doc.buildings.find((x) => x.id === sel.id);
      return b ? new THREE.Vector3(b.cx, b.baseY + b.height * 0.5, b.cz) : null;
    }
    if (sel.layer === 'props') {
      const p = this.doc.props.find((x) => x.id === sel.id);
      if (!p) return null;
      return p.tag === 'WL'
        ? new THREE.Vector3((p.x1 + p.x2) * 0.5, (p.y1 + p.y2) * 0.5, (p.z1 + p.z2) * 0.5)
        : new THREE.Vector3(p.x, p.y, p.z);
    }
    if (sel.layer === 'roads') {
      const r = this.doc.roads.find((x) => x.id === sel.id);
      return r ? new THREE.Vector3((r.x1 + r.x2) * 0.5, (r.y1 + r.y2) * 0.5, (r.z1 + r.z2) * 0.5) : null;
    }
    if (sel.layer === 'parks') {
      const pk = this.doc.parks.find((x) => x.id === sel.id);
      return pk ? new THREE.Vector3((pk.x1 + pk.x2 + pk.x3) / 3, pk.y1, (pk.z1 + pk.z2 + pk.z3) / 3) : null;
    }
    if (sel.layer === 'water') {
      const w = this.doc.water.find((x) => x.id === sel.id);
      return w ? new THREE.Vector3((w.x1 + w.x2 + w.x3) / 3, w.waterY, (w.z1 + w.z2 + w.z3) / 3) : null;
    }
    return null;
  }

  setBrushRing(visible: boolean, x = 0, y = 0, z = 0, radius = 25): void {
    this.brushRing.visible = visible;
    if (visible) {
      this.brushRing.position.set(x, y + 0.35, z);
      this.brushRing.scale.setScalar(radius);
    }
  }

  setDrawPreview(points: ReadonlyArray<THREE.Vector3>, closed = false): void {
    this.disposeGroupMeshes(this.drawPreviewGroup);
    if (points.length === 0) return;
    const dotGeom = new THREE.SphereGeometry(0.65, 8, 8);
    const dotMat = new THREE.MeshBasicMaterial({ color: '#38bdf8' });
    for (const pt of points) {
      const d = new THREE.Mesh(dotGeom, dotMat);
      d.position.copy(pt).setY(pt.y + 0.4);
      this.drawPreviewGroup.add(d);
    }
    if (points.length >= 2) {
      const linePts = points.map((p) => new THREE.Vector3(p.x, p.y + 0.4, p.z));
      if (closed) linePts.push(linePts[0].clone());
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(linePts),
        new THREE.LineBasicMaterial({ color: '#38bdf8' }),
      );
      this.drawPreviewGroup.add(line);
    }
  }

  raycastGround(ndcX: number, ndcY: number, fallbackY = 100): THREE.Vector3 {
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    const meshes: THREE.Object3D[] = [];
    for (const entry of this.terrainChunks.values()) {
      if (entry.mesh) meshes.push(entry.mesh);
    }
    const hits = this.raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      return hits[0].point.clone();
    }
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -fallbackY);
    const out = new THREE.Vector3();
    this.raycaster.ray.intersectPlane(plane, out);
    return out;
  }

  pickAtNdc(ndcX: number, ndcY: number): SelectionRef | null {
    if (!this.doc) return null;
    this.raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);

    const targets: THREE.Object3D[] = [];
    if (this.layerStates.stops.visible && !this.layerStates.stops.locked) {
      targets.push(...this.stopMeshes);
    }
    if (this.layerStates.props.visible && !this.layerStates.props.locked) {
      targets.push(...this.propMeshes);
    }
    if (this.layerStates.route.visible && !this.layerStates.route.locked) {
      targets.push(...this.routeHandleGroup.children);
    }
    if (this.layerStates.buildings.visible && !this.layerStates.buildings.locked) {
      for (const c of this.buildingChunks.values()) if (c.mesh) targets.push(c.mesh);
    }
    if (this.layerStates.roads.visible && !this.layerStates.roads.locked) {
      for (const c of this.roadChunks.values()) if (c.mesh) targets.push(c.mesh);
    }
    if (this.layerStates.parks.visible && !this.layerStates.parks.locked) {
      for (const c of this.parkChunks.values()) if (c.mesh) targets.push(c.mesh);
    }
    if (this.layerStates.water.visible && !this.layerStates.water.locked && this.waterMesh) {
      targets.push(this.waterMesh);
    }

    const hits = this.raycaster.intersectObjects(targets, false);
    if (hits.length === 0) return null;

    const hit = hits[0];
    const ud = hit.object.userData as { layer?: LayerName; id?: string; chunkKey?: string };
    if (ud.id && ud.layer) {
      return { layer: ud.layer, id: ud.id };
    }

    const pt = hit.point;
    if (ud.layer === 'buildings' && ud.chunkKey) {
      const entry = this.buildingChunks.get(ud.chunkKey);
      if (entry) {
        let best: PolyBuildingRec | null = null;
        let bestD2 = Infinity;
        for (const idx of entry.indices) {
          const b = this.doc.buildings[idx];
          const d2 = (b.cx - pt.x) ** 2 + (b.cz - pt.z) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = b;
          }
        }
        if (best) return { layer: 'buildings', id: best.id };
      }
    }
    if (ud.layer === 'roads' && ud.chunkKey) {
      const entry = this.roadChunks.get(ud.chunkKey);
      if (entry) {
        let best: RoadSegRec | null = null;
        let bestD2 = Infinity;
        for (const idx of entry.indices) {
          const r = this.doc.roads[idx];
          const mx = (r.x1 + r.x2) * 0.5;
          const mz = (r.z1 + r.z2) * 0.5;
          const d2 = (mx - pt.x) ** 2 + (mz - pt.z) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            best = r;
          }
        }
        if (best) return { layer: 'roads', id: best.id };
      }
    }
    if (ud.layer === 'parks' && ud.chunkKey) {
      const entry = this.parkChunks.get(ud.chunkKey);
      if (entry) {
        let bestId: string | null = null;
        let bestD2 = Infinity;
        for (const idx of entry.indices) {
          const p = this.doc.parks[idx];
          const cx = (p.x1 + p.x2 + p.x3) / 3;
          const cz = (p.z1 + p.z2 + p.z3) / 3;
          const d2 = (cx - pt.x) ** 2 + (cz - pt.z) ** 2;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestId = p.id;
          }
        }
        if (bestId) return { layer: 'parks', id: bestId };
      }
    }
    if (ud.layer === 'water') {
      let bestId: string | null = null;
      let bestD2 = Infinity;
      for (const w of this.doc.water) {
        const cx = (w.x1 + w.x2 + w.x3) / 3;
        const cz = (w.z1 + w.z2 + w.z3) / 3;
        const d2 = (cx - pt.x) ** 2 + (cz - pt.z) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestId = w.id;
        }
      }
      if (bestId) return { layer: 'water', id: bestId };
    }
    return null;
  }

  sampleTerrainHeightAt(x: number, z: number, fallback = 100): number {
    if (!this.doc) return fallback;
    const ck = chunkKeyForXZ(x, z);
    const entry = this.terrainChunks.get(ck);
    if (!entry) return fallback;
    for (const idx of entry.indices) {
      const c = this.doc.terrain[idx];
      if (x >= c.x0 && x <= c.x1 && z >= c.z0 && z <= c.z1) {
        const tx = (x - c.x0) / Math.max(0.01, c.x1 - c.x0);
        const tz = (z - c.z0) / Math.max(0.01, c.z1 - c.z0);
        const y0 = c.y00 * (1 - tx) + c.y10 * tx;
        const y1 = c.y01 * (1 - tx) + c.y11 * tx;
        return y0 * (1 - tz) + y1 * tz;
      }
    }
    return fallback;
  }

  render(): void {
    this.refreshNearbyRouteHandles(false);
    if (this.retroPreview) {
      this.retroPost.render(this.renderer, this.scene, this.camera);
    } else {
      this.renderer.setRenderTarget(null);
      this.renderer.render(this.scene, this.camera);
    }
  }

  dispose(): void {
    this.retroPost.dispose();
    this.matVertex.dispose();
    this.matWater.dispose();
    this.renderer.dispose();
  }
}

export function propHitCenter(p: PropRec): [number, number, number] {
  return p.tag === 'WL'
    ? [(p.x1 + p.x2) * 0.5, (p.y1 + p.y2) * 0.5, (p.z1 + p.z2) * 0.5]
    : [p.x, p.y, p.z];
}
