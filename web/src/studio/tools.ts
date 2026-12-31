import * as THREE from 'three';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { StudioCameraController } from './cameraController.ts';
import { makeCustomId, recomputeRouteMetrics } from './datCodec.ts';
import { triangulatePolygonXZ } from './earcut.ts';
import { projectPointToRoute, reprojectStopsToRoute } from './geometryOps.ts';
import type { EditCommand, HistoryManager } from './history.ts';
import { chunkKeyForXZ, type StudioSceneManager } from './studioScene.ts';
import type {
  GizmoMode,
  LayerName,
  ParkTriRec,
  PolyBuildingRec,
  PropRec,
  PropTag,
  RoadSegRec,
  RoutePointRec,
  SelectionRef,
  StopRec,
  StudioWorldDoc,
  TerrainCellRec,
  ToolMode,
  WaterTriRec,
} from './types.ts';

export interface ToolOptions {
  buildingDrawMode: 'box' | 'polygon';
  buildingHeight: number;
  buildingKind: number;
  buildingColorIdx: number;
  propTag: PropTag;
  propHeight: number;
  propVariant: number;
  roadHalfWidth: number;
  roadClass: number;
  roadIsBridge: boolean;
  parkSubMode: 'polygon' | 'erase' | 'retype';
  parkKind: number;
  waterSubMode: 'polygon' | 'erase' | 'setY';
  waterY: number;
  polyBrushRadius: number;
  terrainBrushMode: 'raise' | 'lower' | 'flatten' | 'conform' | 'paint';
  terrainBrushRadius: number;
  terrainBrushStrength: number;
  terrainLandType: number;
}

export class StudioToolManager {
  private readonly sceneMgr: StudioSceneManager;
  private readonly camCtrl: StudioCameraController;
  private readonly history: HistoryManager;
  private readonly canvas: HTMLCanvasElement;
  readonly transformControls: TransformControls;
  private readonly gizmoProxy = new THREE.Object3D();

  doc: StudioWorldDoc | null = null;
  activeTool: ToolMode = 'select';
  gizmoMode: GizmoMode = 'translate';
  selection: SelectionRef[] = [];

  readonly options: ToolOptions = {
    buildingDrawMode: 'box',
    buildingHeight: 16,
    buildingKind: 0,
    buildingColorIdx: 0,
    propTag: 'TR',
    propHeight: 8.5,
    propVariant: 1,
    roadHalfWidth: 4.0,
    roadClass: 2,
    roadIsBridge: false,
    parkSubMode: 'polygon',
    parkKind: 1,
    waterSubMode: 'polygon',
    waterY: 1.5,
    polyBrushRadius: 20,
    terrainBrushMode: 'raise',
    terrainBrushRadius: 35,
    terrainBrushStrength: 2.0,
    terrainLandType: 1,
  };

  private draftPoints: THREE.Vector3[] = [];
  private isSculpting = false;
  private sculptFlattenY = 100;
  private sculptDirtyChunks = new Set<string>();
  private sculptBefore = new Map<number, { y00: number; y10: number; y11: number; y01: number; landType: number; dirty: boolean }>();

  private gizmoStartCenter = new THREE.Vector3();
  private gizmoSnapshots: Array<{ ref: SelectionRef; json: string }> = [];
  private gizmoDirtyChunks = new Set<string>();

  onStateChange?: () => void;
  onCursorMove?: (pos: THREE.Vector3, routeDist: number | null) => void;
  onToast?: (msg: string) => void;

  constructor(
    sceneMgr: StudioSceneManager,
    camCtrl: StudioCameraController,
    history: HistoryManager,
    canvas: HTMLCanvasElement,
  ) {
    this.sceneMgr = sceneMgr;
    this.camCtrl = camCtrl;
    this.history = history;
    this.canvas = canvas;

    this.sceneMgr.scene.add(this.gizmoProxy);
    this.transformControls = new TransformControls(this.sceneMgr.camera, this.canvas);
    this.transformControls.setSize(0.85);
    this.sceneMgr.scene.add(this.transformControls.getHelper());

    this.transformControls.addEventListener('dragging-changed', (ev) => {
      const dragging = Boolean((ev as { value?: unknown }).value);
      this.camCtrl.blocked = dragging;
    });
    this.transformControls.addEventListener('mouseDown', () => this.onGizmoDown());
    this.transformControls.addEventListener('objectChange', () => this.onGizmoChange());
    this.transformControls.addEventListener('mouseUp', () => this.onGizmoUp());

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('dblclick', this.onDoubleClick);
  }

  setDoc(doc: StudioWorldDoc | null): void {
    this.doc = doc;
    this.selection = [];
    this.cancelDraft();
    this.syncGizmo();
  }

  setTool(tool: ToolMode): void {
    this.activeTool = tool;
    this.cancelDraft();
    if (tool !== 'terrain') {
      this.sceneMgr.setBrushRing(false);
    }
    this.syncGizmo();
    this.onStateChange?.();
  }

  setGizmoMode(mode: GizmoMode): void {
    this.gizmoMode = mode;
    this.transformControls.setMode(mode);
    this.onStateChange?.();
  }

  clearSelection(): void {
    this.selection = [];
    this.syncGizmo();
    this.onStateChange?.();
  }

  cancelDraft(): void {
    this.draftPoints = [];
    this.sceneMgr.setDrawPreview([]);
  }

  finishDraft(): void {
    if (!this.doc || this.draftPoints.length < 3) return;
    if (this.activeTool === 'building' && this.options.buildingDrawMode === 'polygon') {
      this.commitPolygonBuilding(this.draftPoints);
    } else if (this.activeTool === 'park' && this.options.parkSubMode === 'polygon') {
      this.commitPolygonPark(this.draftPoints);
    } else if (this.activeTool === 'water' && this.options.waterSubMode === 'polygon') {
      this.commitPolygonWater(this.draftPoints);
    }
    this.cancelDraft();
  }

  deleteSelection(): void {
    if (!this.doc || this.selection.length === 0) return;
    const doc = this.doc;
    const items = [...this.selection];
    const dirtyLayers = new Set<LayerName>();
    const dirtyChunks = new Set<string>();

    const removedStops: Array<{ idx: number; rec: StopRec }> = [];
    const removedBlds: Array<{ idx: number; rec: PolyBuildingRec }> = [];
    const removedProps: Array<{ idx: number; rec: PropRec }> = [];
    const removedRoads: Array<{ idx: number; rec: RoadSegRec }> = [];
    const removedParks: Array<{ idx: number; rec: ParkTriRec }> = [];
    const removedWater: Array<{ idx: number; rec: WaterTriRec }> = [];
    const removedRoute: Array<{ idx: number; rec: RoutePointRec }> = [];

    for (const sel of items) {
      dirtyLayers.add(sel.layer);
      if (sel.layer === 'stops') {
        const idx = doc.stops.findIndex((x) => x.id === sel.id);
        if (idx >= 0) removedStops.push({ idx, rec: doc.stops[idx] });
      } else if (sel.layer === 'buildings') {
        const idx = doc.buildings.findIndex((x) => x.id === sel.id);
        if (idx >= 0) {
          removedBlds.push({ idx, rec: doc.buildings[idx] });
          dirtyChunks.add(chunkKeyForXZ(doc.buildings[idx].cx, doc.buildings[idx].cz));
        }
      } else if (sel.layer === 'props') {
        const idx = doc.props.findIndex((x) => x.id === sel.id);
        if (idx >= 0) removedProps.push({ idx, rec: doc.props[idx] });
      } else if (sel.layer === 'roads') {
        const idx = doc.roads.findIndex((x) => x.id === sel.id);
        if (idx >= 0) {
          removedRoads.push({ idx, rec: doc.roads[idx] });
          const r = doc.roads[idx];
          dirtyChunks.add(chunkKeyForXZ((r.x1 + r.x2) * 0.5, (r.z1 + r.z2) * 0.5));
        }
      } else if (sel.layer === 'parks') {
        const idx = doc.parks.findIndex((x) => x.id === sel.id);
        if (idx >= 0) {
          removedParks.push({ idx, rec: doc.parks[idx] });
          const p = doc.parks[idx];
          dirtyChunks.add(chunkKeyForXZ((p.x1 + p.x2 + p.x3) / 3, (p.z1 + p.z2 + p.z3) / 3));
        }
      } else if (sel.layer === 'water') {
        const idx = doc.water.findIndex((x) => x.id === sel.id);
        if (idx >= 0) removedWater.push({ idx, rec: doc.water[idx] });
      } else if (sel.layer === 'route' && doc.route.length > 2) {
        const idx = doc.route.findIndex((x) => x.id === sel.id);
        if (idx >= 0) removedRoute.push({ idx, rec: doc.route[idx] });
      }
    }

    const prevRouteMod = doc.routeModified;
    const prevStopDists = doc.stops.map((s) => s.routeDist);

    const cmd: EditCommand = {
      label: `Seçimi sil (${items.length})`,
      dirtyLayers: Array.from(dirtyLayers),
      dirtyChunks,
      execute: () => {
        for (const { rec } of [...removedStops].sort((a, b) => b.idx - a.idx)) {
          const i = doc.stops.indexOf(rec);
          if (i >= 0) doc.stops.splice(i, 1);
          if (!rec.isCustom && rec.origMatch) doc.deleted.stops.push(rec.origMatch);
        }
        for (const { rec } of [...removedBlds].sort((a, b) => b.idx - a.idx)) {
          const i = doc.buildings.indexOf(rec);
          if (i >= 0) doc.buildings.splice(i, 1);
          if (!rec.isCustom && rec.origMatch) doc.deleted.buildings.push(rec.origMatch);
        }
        for (const { rec } of [...removedProps].sort((a, b) => b.idx - a.idx)) {
          const i = doc.props.indexOf(rec);
          if (i >= 0) doc.props.splice(i, 1);
          if (!rec.isCustom && rec.origMatch) {
            const m = rec.origMatch;
            doc.deleted.props.push(
              m.tag === 'WL' ? { tag: 'WL', x: m.x1, z: m.z1, x1: m.x1, z1: m.z1, x2: m.x2, z2: m.z2 } : m,
            );
          }
        }
        for (const { rec } of [...removedRoads].sort((a, b) => b.idx - a.idx)) {
          const i = doc.roads.indexOf(rec);
          if (i >= 0) doc.roads.splice(i, 1);
          if (!rec.isCustom && rec.origMatch) doc.deleted.roads.push(rec.origMatch);
        }
        for (const { rec } of [...removedParks].sort((a, b) => b.idx - a.idx)) {
          const i = doc.parks.indexOf(rec);
          if (i >= 0) doc.parks.splice(i, 1);
          if (!rec.isCustom && rec.origMatch) doc.deleted.parks.push(rec.origMatch);
        }
        for (const { rec } of [...removedWater].sort((a, b) => b.idx - a.idx)) {
          const i = doc.water.indexOf(rec);
          if (i >= 0) doc.water.splice(i, 1);
          if (!rec.isCustom && rec.origMatch) doc.deleted.water.push(rec.origMatch);
        }
        for (const { rec } of [...removedRoute].sort((a, b) => b.idx - a.idx)) {
          if (doc.route.length <= 2) break;
          const i = doc.route.indexOf(rec);
          if (i >= 0) doc.route.splice(i, 1);
        }
        if (removedRoute.length > 0) {
          doc.routeModified = true;
          recomputeRouteMetrics(doc.route);
          reprojectStopsToRoute(doc.stops, doc.route);
          dirtyLayers.add('stops');
        }
        this.selection = [];
        this.syncGizmo();
        for (const l of dirtyLayers) this.sceneMgr.rebuildLayer(l, dirtyChunks);
        this.onStateChange?.();
      },
      revert: () => {
        for (const { idx, rec } of [...removedStops].sort((a, b) => a.idx - b.idx)) {
          doc.stops.splice(idx, 0, rec);
          if (!rec.isCustom && rec.origMatch) doc.deleted.stops.pop();
        }
        for (const { idx, rec } of [...removedBlds].sort((a, b) => a.idx - b.idx)) {
          doc.buildings.splice(idx, 0, rec);
          if (!rec.isCustom && rec.origMatch) doc.deleted.buildings.pop();
        }
        for (const { idx, rec } of [...removedProps].sort((a, b) => a.idx - b.idx)) {
          doc.props.splice(idx, 0, rec);
          if (!rec.isCustom && rec.origMatch) doc.deleted.props.pop();
        }
        for (const { idx, rec } of [...removedRoads].sort((a, b) => a.idx - b.idx)) {
          doc.roads.splice(idx, 0, rec);
          if (!rec.isCustom && rec.origMatch) doc.deleted.roads.pop();
        }
        for (const { idx, rec } of [...removedParks].sort((a, b) => a.idx - b.idx)) {
          doc.parks.splice(idx, 0, rec);
          if (!rec.isCustom && rec.origMatch) doc.deleted.parks.pop();
        }
        for (const { idx, rec } of [...removedWater].sort((a, b) => a.idx - b.idx)) {
          doc.water.splice(idx, 0, rec);
          if (!rec.isCustom && rec.origMatch) doc.deleted.water.pop();
        }
        for (const { idx, rec } of [...removedRoute].sort((a, b) => a.idx - b.idx)) {
          doc.route.splice(idx, 0, rec);
        }
        if (removedRoute.length > 0) {
          doc.routeModified = prevRouteMod;
          recomputeRouteMetrics(doc.route);
          doc.stops.forEach((s, i) => {
            if (i < prevStopDists.length) s.routeDist = prevStopDists[i];
          });
        }
        this.selection = items;
        this.syncGizmo();
        for (const l of dirtyLayers) this.sceneMgr.rebuildLayer(l, dirtyChunks);
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  syncGizmo(): void {
    this.sceneMgr.updateSelectionVisuals(this.selection);
    if (!this.doc || this.selection.length === 0 || (this.activeTool !== 'select' && this.activeTool !== 'route' && this.activeTool !== 'stop')) {
      this.transformControls.detach();
      return;
    }
    const center = new THREE.Vector3();
    let count = 0;
    for (const sel of this.selection) {
      const p = this.sceneMgr.getRecordCenter(sel);
      if (p) {
        center.add(p);
        count++;
      }
    }
    if (count === 0) {
      this.transformControls.detach();
      return;
    }
    center.divideScalar(count);
    this.gizmoProxy.position.copy(center);
    this.gizmoProxy.rotation.set(0, 0, 0);
    this.gizmoProxy.scale.set(1, 1, 1);
    this.transformControls.attach(this.gizmoProxy);
  }

  private getNdc(e: MouseEvent): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
    return [x, y];
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.doc || e.button !== 0 || this.transformControls.dragging || this.transformControls.axis !== null) {
      return;
    }
    const [ndcX, ndcY] = this.getNdc(e);

    if (this.activeTool === 'select') {
      const picked = this.sceneMgr.pickAtNdc(ndcX, ndcY);
      if (e.shiftKey && picked) {
        const exists = this.selection.findIndex((s) => s.layer === picked.layer && s.id === picked.id);
        if (exists >= 0) this.selection.splice(exists, 1);
        else this.selection.push(picked);
      } else {
        this.selection = picked ? [picked] : [];
      }
      this.syncGizmo();
      this.onStateChange?.();
      return;
    }

    const pt = this.sceneMgr.raycastGround(ndcX, ndcY);

    if (this.activeTool === 'route') {
      const picked = this.sceneMgr.pickAtNdc(ndcX, ndcY);
      if (picked && picked.layer === 'route') {
        this.selection = [picked];
        this.syncGizmo();
        this.onStateChange?.();
      } else {
        this.insertRouteWaypointAt(pt);
      }
      return;
    }

    if (this.activeTool === 'stop') {
      const picked = this.sceneMgr.pickAtNdc(ndcX, ndcY);
      if (picked && picked.layer === 'stops') {
        this.selection = [picked];
        this.syncGizmo();
        this.onStateChange?.();
      } else {
        this.placeNewStopAt(pt);
      }
      return;
    }

    if (this.activeTool === 'building') {
      if (this.options.buildingDrawMode === 'box') {
        this.draftPoints.push(pt);
        this.sceneMgr.setDrawPreview(this.draftPoints);
        if (this.draftPoints.length === 2) {
          this.commitBoxBuilding(this.draftPoints[0], this.draftPoints[1]);
          this.cancelDraft();
        }
      } else {
        this.draftPoints.push(pt);
        this.sceneMgr.setDrawPreview(this.draftPoints, false);
      }
      return;
    }

    if (this.activeTool === 'prop') {
      if (this.options.propTag === 'WL') {
        this.draftPoints.push(pt);
        this.sceneMgr.setDrawPreview(this.draftPoints);
        if (this.draftPoints.length === 2) {
          this.placeWallProp(this.draftPoints[0], this.draftPoints[1]);
          this.cancelDraft();
        }
      } else {
        this.placePointProp(pt);
      }
      return;
    }

    if (this.activeTool === 'road') {
      this.draftPoints.push(pt);
      this.sceneMgr.setDrawPreview(this.draftPoints);
      if (this.draftPoints.length === 2) {
        this.placeRoadSeg(this.draftPoints[0], this.draftPoints[1]);
        this.cancelDraft();
      }
      return;
    }

    if (this.activeTool === 'park') {
      if (this.options.parkSubMode === 'polygon') {
        this.draftPoints.push(pt);
        this.sceneMgr.setDrawPreview(this.draftPoints, false);
      } else {
        this.applyParkBrush(pt);
      }
      return;
    }

    if (this.activeTool === 'water') {
      if (this.options.waterSubMode === 'polygon') {
        this.draftPoints.push(pt);
        this.sceneMgr.setDrawPreview(this.draftPoints, false);
      } else {
        this.applyWaterBrush(pt);
      }
      return;
    }

    if (this.activeTool === 'terrain') {
      if (this.sceneMgr.layerStates.terrain.locked) {
        this.onToast?.('Arazi katmanı kilitli!');
        return;
      }
      this.isSculpting = true;
      this.sculptFlattenY = pt.y;
      this.sculptDirtyChunks.clear();
      this.sculptBefore.clear();
      this.applyTerrainBrushAt(pt);
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.doc) return;
    const [ndcX, ndcY] = this.getNdc(e);
    const pt = this.sceneMgr.raycastGround(ndcX, ndcY);
    const proj = projectPointToRoute(pt.x, pt.z, this.doc.route);
    this.onCursorMove?.(pt, proj ? proj.routeDist : null);

    if (this.activeTool === 'terrain') {
      this.sceneMgr.setBrushRing(true, pt.x, pt.y, pt.z, this.options.terrainBrushRadius);
      if (this.isSculpting) {
        this.applyTerrainBrushAt(pt);
      }
    } else if (
      (this.activeTool === 'park' && this.options.parkSubMode !== 'polygon') ||
      (this.activeTool === 'water' && this.options.waterSubMode !== 'polygon')
    ) {
      this.sceneMgr.setBrushRing(true, pt.x, pt.y, pt.z, this.options.polyBrushRadius);
    } else {
      this.sceneMgr.setBrushRing(false);
    }
  };

  private onPointerUp = (): void => {
    if (!this.isSculpting || !this.doc) return;
    this.isSculpting = false;
    if (this.sculptBefore.size === 0) return;

    const doc = this.doc;
    const before = new Map(this.sculptBefore);
    const after = new Map<number, { y00: number; y10: number; y11: number; y01: number; landType: number; dirty: boolean }>();
    for (const idx of before.keys()) {
      const c = doc.terrain[idx];
      after.set(idx, { y00: c.y00, y10: c.y10, y11: c.y11, y01: c.y01, landType: c.landType, dirty: c.dirtyFromBaseline });
    }
    const dirtyChunks = new Set(this.sculptDirtyChunks);

    const cmd: EditCommand = {
      label: `Arazi fırçası (${this.options.terrainBrushMode})`,
      dirtyLayers: ['terrain'],
      dirtyChunks,
      execute: () => {
        for (const [idx, val] of after.entries()) {
          const c = doc.terrain[idx];
          c.y00 = val.y00;
          c.y10 = val.y10;
          c.y11 = val.y11;
          c.y01 = val.y01;
          c.landType = val.landType;
          c.dirtyFromBaseline = val.dirty;
        }
        this.sceneMgr.rebuildLayer('terrain', dirtyChunks);
        this.onStateChange?.();
      },
      revert: () => {
        for (const [idx, val] of before.entries()) {
          const c = doc.terrain[idx];
          c.y00 = val.y00;
          c.y10 = val.y10;
          c.y11 = val.y11;
          c.y01 = val.y01;
          c.landType = val.landType;
          c.dirtyFromBaseline = val.dirty;
        }
        this.sceneMgr.rebuildLayer('terrain', dirtyChunks);
        this.onStateChange?.();
      },
    };
    this.history.pushExecuted(cmd);
    this.onStateChange?.();
  };

  private onDoubleClick = (): void => {
    this.finishDraft();
  };

  private insertRouteWaypointAt(pt: THREE.Vector3): void {
    if (!this.doc || this.doc.route.length < 2) return;
    const doc = this.doc;
    const proj = projectPointToRoute(pt.x, pt.z, doc.route);
    if (!proj) return;
    const insertIdx = proj.segIdx + 1;
    const p0 = doc.route[proj.segIdx];
    const newPt: RoutePointRec = {
      id: makeCustomId('rt'),
      x: pt.x,
      y: proj.y,
      z: pt.z,
      cumDist: 0,
      rx: p0.rx,
      rz: p0.rz,
      isBridge: p0.isBridge,
      halfWidth: p0.halfWidth,
      isCustom: true,
    };
    const prevMod = doc.routeModified;
    const prevStopDists = doc.stops.map((s) => s.routeDist);

    const cmd: EditCommand = {
      label: 'Güzergâh noktası ekle',
      dirtyLayers: ['route', 'stops'],
      execute: () => {
        doc.route.splice(insertIdx, 0, newPt);
        doc.routeModified = true;
        recomputeRouteMetrics(doc.route);
        reprojectStopsToRoute(doc.stops, doc.route);
        this.selection = [{ layer: 'route', id: newPt.id }];
        this.sceneMgr.rebuildLayer('route');
        this.sceneMgr.rebuildLayer('stops');
        this.syncGizmo();
        this.onStateChange?.();
      },
      revert: () => {
        doc.route.splice(insertIdx, 1);
        doc.routeModified = prevMod;
        recomputeRouteMetrics(doc.route);
        doc.stops.forEach((s, i) => {
          if (i < prevStopDists.length) s.routeDist = prevStopDists[i];
        });
        this.selection = [];
        this.sceneMgr.rebuildLayer('route');
        this.sceneMgr.rebuildLayer('stops');
        this.syncGizmo();
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private placeNewStopAt(pt: THREE.Vector3): void {
    if (!this.doc) return;
    const doc = this.doc;
    const proj = projectPointToRoute(pt.x, pt.z, doc.route);
    const sx = proj ? proj.x - proj.rx * (proj.halfWidth + 1.3) : pt.x;
    const sy = proj ? proj.y : pt.y;
    const sz = proj ? proj.z - proj.rz * (proj.halfWidth + 1.3) : pt.z;
    const rec: StopRec = {
      id: makeCustomId('stop'),
      x: sx,
      y: sy,
      z: sz,
      isMajor: false,
      routeDist: proj ? proj.routeDist : 0,
      name: `Yeni Durak ${doc.stops.length + 1}`,
      isCustom: true,
      origMatch: null,
      dirtyFromBaseline: true,
    };
    const cmd: EditCommand = {
      label: `Durak ekle (${rec.name})`,
      dirtyLayers: ['stops'],
      execute: () => {
        doc.stops.push(rec);
        this.selection = [{ layer: 'stops', id: rec.id }];
        this.sceneMgr.rebuildLayer('stops');
        this.syncGizmo();
        this.onStateChange?.();
      },
      revert: () => {
        const i = doc.stops.indexOf(rec);
        if (i >= 0) doc.stops.splice(i, 1);
        this.selection = [];
        this.sceneMgr.rebuildLayer('stops');
        this.syncGizmo();
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private commitBoxBuilding(a: THREE.Vector3, b: THREE.Vector3): void {
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minZ = Math.min(a.z, b.z);
    const maxZ = Math.max(a.z, b.z);
    const pts: THREE.Vector3[] = [
      new THREE.Vector3(minX, a.y, minZ),
      new THREE.Vector3(maxX, a.y, minZ),
      new THREE.Vector3(maxX, a.y, maxZ),
      new THREE.Vector3(minX, a.y, maxZ),
    ];
    if (maxX - minX < 1.5 || maxZ - minZ < 1.5) return;
    this.commitPolygonBuilding(pts);
  }

  private commitPolygonBuilding(pts: ReadonlyArray<THREE.Vector3>): void {
    if (!this.doc || pts.length < 3) return;
    const doc = this.doc;
    const verts: Array<[number, number]> = pts.map((p) => [p.x, p.z]);
    const tris = triangulatePolygonXZ(verts);
    if (tris.length === 0) return;

    const cx = verts.reduce((s, v) => s + v[0], 0) / verts.length;
    const cz = verts.reduce((s, v) => s + v[1], 0) / verts.length;
    const radius = Math.max(...verts.map(([vx, vz]) => Math.hypot(vx - cx, vz - cz)));
    const baseY = Math.min(...pts.map((p) => p.y));

    const rec: PolyBuildingRec = {
      id: makeCustomId('bld'),
      cx,
      baseY,
      cz,
      radius,
      height: this.options.buildingHeight,
      kind: this.options.buildingKind,
      colorIdx: this.options.buildingColorIdx,
      verts,
      tris,
      isCustom: true,
      origMatch: null,
      dirtyFromBaseline: true,
    };
    const dirtyChunks = new Set([chunkKeyForXZ(cx, cz)]);

    const cmd: EditCommand = {
      label: 'Bina ekle',
      dirtyLayers: ['buildings'],
      dirtyChunks,
      execute: () => {
        doc.buildings.push(rec);
        this.selection = [{ layer: 'buildings', id: rec.id }];
        this.sceneMgr.rebuildLayer('buildings', dirtyChunks);
        this.syncGizmo();
        this.onStateChange?.();
      },
      revert: () => {
        const i = doc.buildings.indexOf(rec);
        if (i >= 0) doc.buildings.splice(i, 1);
        this.selection = [];
        this.sceneMgr.rebuildLayer('buildings', dirtyChunks);
        this.syncGizmo();
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private placePointProp(pt: THREE.Vector3): void {
    if (!this.doc) return;
    const doc = this.doc;
    const proj = projectPointToRoute(pt.x, pt.z, doc.route);
    const yawDeg = proj ? (Math.atan2(proj.fx, proj.fz) * 180) / Math.PI : 0;
    const tag = this.options.propTag;
    let rec: PropRec;
    if (tag === 'TL') {
      rec = {
        id: makeCustomId('prop'),
        tag: 'TL',
        x: pt.x,
        y: pt.y,
        z: pt.z,
        yawDeg,
        routeDist: proj ? proj.routeDist : 0,
        phaseOffset: 0,
        isCustom: true,
        origMatch: null,
        dirtyFromBaseline: true,
      };
    } else if (tag === 'CW') {
      rec = {
        id: makeCustomId('prop'),
        tag: 'CW',
        x: pt.x,
        y: pt.y,
        z: pt.z,
        yawDeg,
        isCustom: true,
        origMatch: null,
        dirtyFromBaseline: true,
      };
    } else if (tag === 'TR') {
      rec = {
        id: makeCustomId('prop'),
        tag: 'TR',
        x: pt.x,
        y: pt.y,
        z: pt.z,
        h: this.options.propHeight,
        var: this.options.propVariant,
        isCustom: true,
        origMatch: null,
        dirtyFromBaseline: true,
      };
    } else if (tag === 'GN') {
      rec = {
        id: makeCustomId('prop'),
        tag: 'GN',
        x: pt.x,
        y: pt.y,
        z: pt.z,
        yawDeg,
        variant: this.options.propVariant,
        isCustom: true,
        origMatch: null,
        dirtyFromBaseline: true,
      };
    } else {
      rec = {
        id: makeCustomId('prop'),
        tag: 'FL',
        x: pt.x,
        y: pt.y,
        z: pt.z,
        h: Math.max(8, this.options.propHeight),
        isCustom: true,
        origMatch: null,
        dirtyFromBaseline: true,
      };
    }

    const cmd: EditCommand = {
      label: `Obje ekle (${tag})`,
      dirtyLayers: ['props'],
      execute: () => {
        doc.props.push(rec);
        this.selection = [{ layer: 'props', id: rec.id }];
        this.sceneMgr.rebuildLayer('props');
        this.syncGizmo();
        this.onStateChange?.();
      },
      revert: () => {
        const i = doc.props.indexOf(rec);
        if (i >= 0) doc.props.splice(i, 1);
        this.selection = [];
        this.sceneMgr.rebuildLayer('props');
        this.syncGizmo();
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private placeWallProp(a: THREE.Vector3, b: THREE.Vector3): void {
    if (!this.doc) return;
    const doc = this.doc;
    const rec: PropRec = {
      id: makeCustomId('prop'),
      tag: 'WL',
      x1: a.x,
      y1: a.y,
      z1: a.z,
      x2: b.x,
      y2: b.y,
      z2: b.z,
      h: this.options.propHeight,
      isCustom: true,
      origMatch: null,
      dirtyFromBaseline: true,
    };
    const cmd: EditCommand = {
      label: 'Sur ekle (WL)',
      dirtyLayers: ['props'],
      execute: () => {
        doc.props.push(rec);
        this.selection = [{ layer: 'props', id: rec.id }];
        this.sceneMgr.rebuildLayer('props');
        this.syncGizmo();
        this.onStateChange?.();
      },
      revert: () => {
        const i = doc.props.indexOf(rec);
        if (i >= 0) doc.props.splice(i, 1);
        this.selection = [];
        this.sceneMgr.rebuildLayer('props');
        this.syncGizmo();
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private placeRoadSeg(a: THREE.Vector3, b: THREE.Vector3): void {
    if (!this.doc) return;
    const doc = this.doc;
    const rec: RoadSegRec = {
      id: makeCustomId('road'),
      x1: a.x,
      y1: a.y,
      z1: a.z,
      x2: b.x,
      y2: b.y,
      z2: b.z,
      halfWidth: this.options.roadHalfWidth,
      roadClass: this.options.roadClass,
      isBridge: this.options.roadIsBridge,
      isCustom: true,
      origMatch: null,
      dirtyFromBaseline: true,
    };
    const dirtyChunks = new Set([chunkKeyForXZ((a.x + b.x) * 0.5, (a.z + b.z) * 0.5)]);
    const cmd: EditCommand = {
      label: 'Yan yol ekle',
      dirtyLayers: ['roads'],
      dirtyChunks,
      execute: () => {
        doc.roads.push(rec);
        this.selection = [{ layer: 'roads', id: rec.id }];
        this.sceneMgr.rebuildLayer('roads', dirtyChunks);
        this.syncGizmo();
        this.onStateChange?.();
      },
      revert: () => {
        const i = doc.roads.indexOf(rec);
        if (i >= 0) doc.roads.splice(i, 1);
        this.selection = [];
        this.sceneMgr.rebuildLayer('roads', dirtyChunks);
        this.syncGizmo();
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private commitPolygonPark(pts: ReadonlyArray<THREE.Vector3>): void {
    if (!this.doc || pts.length < 3) return;
    const doc = this.doc;
    const verts: Array<[number, number]> = pts.map((p) => [p.x, p.z]);
    const tris = triangulatePolygonXZ(verts);
    if (tris.length === 0) return;

    const added: ParkTriRec[] = [];
    const dirtyChunks = new Set<string>();
    for (const [i0, i1, i2] of tris) {
      const p0 = pts[i0];
      const p1 = pts[i1];
      const p2 = pts[i2];
      const rec: ParkTriRec = {
        id: makeCustomId('park'),
        x1: p0.x,
        y1: p0.y,
        z1: p0.z,
        x2: p1.x,
        y2: p1.y,
        z2: p1.z,
        x3: p2.x,
        y3: p2.y,
        z3: p2.z,
        kind: this.options.parkKind,
        isCustom: true,
        origMatch: null,
        dirtyFromBaseline: true,
      };
      added.push(rec);
      dirtyChunks.add(chunkKeyForXZ((p0.x + p1.x + p2.x) / 3, (p0.z + p1.z + p2.z) / 3));
    }
    const cmd: EditCommand = {
      label: `Park poligonu (${added.length} üçgen)`,
      dirtyLayers: ['parks'],
      dirtyChunks,
      execute: () => {
        doc.parks.push(...added);
        this.sceneMgr.rebuildLayer('parks', dirtyChunks);
        this.onStateChange?.();
      },
      revert: () => {
        for (const r of added) {
          const i = doc.parks.indexOf(r);
          if (i >= 0) doc.parks.splice(i, 1);
        }
        this.sceneMgr.rebuildLayer('parks', dirtyChunks);
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private commitPolygonWater(pts: ReadonlyArray<THREE.Vector3>): void {
    if (!this.doc || pts.length < 3) return;
    const doc = this.doc;
    const verts: Array<[number, number]> = pts.map((p) => [p.x, p.z]);
    const tris = triangulatePolygonXZ(verts);
    if (tris.length === 0) return;

    const added: WaterTriRec[] = tris.map(([i0, i1, i2]) => ({
      id: makeCustomId('water'),
      x1: pts[i0].x,
      z1: pts[i0].z,
      x2: pts[i1].x,
      z2: pts[i1].z,
      x3: pts[i2].x,
      z3: pts[i2].z,
      waterY: this.options.waterY,
      isCustom: true,
      origMatch: null,
      dirtyFromBaseline: true,
    }));

    const cmd: EditCommand = {
      label: `Su poligonu (${added.length} üçgen)`,
      dirtyLayers: ['water'],
      execute: () => {
        doc.water.push(...added);
        this.sceneMgr.rebuildLayer('water');
        this.onStateChange?.();
      },
      revert: () => {
        for (const r of added) {
          const i = doc.water.indexOf(r);
          if (i >= 0) doc.water.splice(i, 1);
        }
        this.sceneMgr.rebuildLayer('water');
        this.onStateChange?.();
      },
    };
    this.history.executeAndPush(cmd);
  }

  private applyParkBrush(pt: THREE.Vector3): void {
    if (!this.doc) return;
    const doc = this.doc;
    const r2 = this.options.polyBrushRadius ** 2;
    const matched: Array<{ idx: number; rec: ParkTriRec; prevKind: number; prevDirty: boolean }> = [];
    const dirtyChunks = new Set<string>();
    for (let i = 0; i < doc.parks.length; i++) {
      const p = doc.parks[i];
      const cx = (p.x1 + p.x2 + p.x3) / 3;
      const cz = (p.z1 + p.z2 + p.z3) / 3;
      if ((cx - pt.x) ** 2 + (cz - pt.z) ** 2 <= r2) {
        matched.push({ idx: i, rec: p, prevKind: p.kind, prevDirty: p.dirtyFromBaseline });
        dirtyChunks.add(chunkKeyForXZ(cx, cz));
      }
    }
    if (matched.length === 0) return;

    if (this.options.parkSubMode === 'erase') {
      const cmd: EditCommand = {
        label: `Park sil (${matched.length})`,
        dirtyLayers: ['parks'],
        dirtyChunks,
        execute: () => {
          for (const m of [...matched].sort((a, b) => b.idx - a.idx)) {
            const i = doc.parks.indexOf(m.rec);
            if (i >= 0) doc.parks.splice(i, 1);
            if (!m.rec.isCustom && m.rec.origMatch) doc.deleted.parks.push(m.rec.origMatch);
          }
          this.sceneMgr.rebuildLayer('parks', dirtyChunks);
          this.onStateChange?.();
        },
        revert: () => {
          for (const m of [...matched].sort((a, b) => a.idx - b.idx)) {
            doc.parks.splice(m.idx, 0, m.rec);
            if (!m.rec.isCustom && m.rec.origMatch) doc.deleted.parks.pop();
          }
          this.sceneMgr.rebuildLayer('parks', dirtyChunks);
          this.onStateChange?.();
        },
      };
      this.history.executeAndPush(cmd);
    } else {
      const newKind = this.options.parkKind;
      const cmd: EditCommand = {
        label: `Park tipi değiştir (${matched.length})`,
        dirtyLayers: ['parks'],
        dirtyChunks,
        execute: () => {
          for (const m of matched) {
            m.rec.kind = newKind;
            m.rec.dirtyFromBaseline = true;
          }
          this.sceneMgr.rebuildLayer('parks', dirtyChunks);
          this.onStateChange?.();
        },
        revert: () => {
          for (const m of matched) {
            m.rec.kind = m.prevKind;
            m.rec.dirtyFromBaseline = m.prevDirty;
          }
          this.sceneMgr.rebuildLayer('parks', dirtyChunks);
          this.onStateChange?.();
        },
      };
      this.history.executeAndPush(cmd);
    }
  }

  private applyWaterBrush(pt: THREE.Vector3): void {
    if (!this.doc) return;
    const doc = this.doc;
    const r2 = this.options.polyBrushRadius ** 2;
    const matched: Array<{ idx: number; rec: WaterTriRec; prevY: number; prevDirty: boolean }> = [];
    for (let i = 0; i < doc.water.length; i++) {
      const w = doc.water[i];
      const cx = (w.x1 + w.x2 + w.x3) / 3;
      const cz = (w.z1 + w.z2 + w.z3) / 3;
      if ((cx - pt.x) ** 2 + (cz - pt.z) ** 2 <= r2) {
        matched.push({ idx: i, rec: w, prevY: w.waterY, prevDirty: w.dirtyFromBaseline });
      }
    }
    if (matched.length === 0) return;

    if (this.options.waterSubMode === 'erase') {
      const cmd: EditCommand = {
        label: `Su sil (${matched.length})`,
        dirtyLayers: ['water'],
        execute: () => {
          for (const m of [...matched].sort((a, b) => b.idx - a.idx)) {
            const i = doc.water.indexOf(m.rec);
            if (i >= 0) doc.water.splice(i, 1);
            if (!m.rec.isCustom && m.rec.origMatch) doc.deleted.water.push(m.rec.origMatch);
          }
          this.sceneMgr.rebuildLayer('water');
          this.onStateChange?.();
        },
        revert: () => {
          for (const m of [...matched].sort((a, b) => a.idx - b.idx)) {
            doc.water.splice(m.idx, 0, m.rec);
            if (!m.rec.isCustom && m.rec.origMatch) doc.deleted.water.pop();
          }
          this.sceneMgr.rebuildLayer('water');
          this.onStateChange?.();
        },
      };
      this.history.executeAndPush(cmd);
    } else {
      const newY = this.options.waterY;
      const cmd: EditCommand = {
        label: `Su seviyesi değiştir (${matched.length})`,
        dirtyLayers: ['water'],
        execute: () => {
          for (const m of matched) {
            m.rec.waterY = newY;
            m.rec.dirtyFromBaseline = true;
          }
          this.sceneMgr.rebuildLayer('water');
          this.onStateChange?.();
        },
        revert: () => {
          for (const m of matched) {
            m.rec.waterY = m.prevY;
            m.rec.dirtyFromBaseline = m.prevDirty;
          }
          this.sceneMgr.rebuildLayer('water');
          this.onStateChange?.();
        },
      };
      this.history.executeAndPush(cmd);
    }
  }

  private applyTerrainBrushAt(pt: THREE.Vector3): void {
    if (!this.doc) return;
    const doc = this.doc;
    const R = this.options.terrainBrushRadius;
    const R2 = R * R;
    const mode = this.options.terrainBrushMode;
    const strength = this.options.terrainBrushStrength;
    const touched = new Set<string>();

    const falloff = (x: number, z: number): number => {
      const d2 = (x - pt.x) ** 2 + (z - pt.z) ** 2;
      if (d2 >= R2) return 0;
      const t = 1 - Math.sqrt(d2) / R;
      return t * t * (3 - 2 * t);
    };

    const recordBefore = (idx: number, c: TerrainCellRec): void => {
      if (!this.sculptBefore.has(idx)) {
        this.sculptBefore.set(idx, {
          y00: c.y00,
          y10: c.y10,
          y11: c.y11,
          y01: c.y01,
          landType: c.landType,
          dirty: c.dirtyFromBaseline,
        });
      }
    };

    for (let i = 0; i < doc.terrain.length; i++) {
      const c = doc.terrain[i];
      const cx = (c.x0 + c.x1) * 0.5;
      const cz = (c.z0 + c.z1) * 0.5;
      if ((cx - pt.x) ** 2 + (cz - pt.z) ** 2 > (R + 30) ** 2) continue;

      const f00 = falloff(c.x0, c.z0);
      const f10 = falloff(c.x1, c.z0);
      const f11 = falloff(c.x1, c.z1);
      const f01 = falloff(c.x0, c.z1);
      if (f00 <= 0 && f10 <= 0 && f11 <= 0 && f01 <= 0) continue;

      recordBefore(i, c);
      if (mode === 'raise' || mode === 'lower') {
        const sgn = mode === 'raise' ? 1 : -1;
        c.y00 += f00 * strength * 0.35 * sgn;
        c.y10 += f10 * strength * 0.35 * sgn;
        c.y11 += f11 * strength * 0.35 * sgn;
        c.y01 += f01 * strength * 0.35 * sgn;
      } else if (mode === 'flatten') {
        const a = Math.min(1, strength * 0.25);
        c.y00 += (this.sculptFlattenY - c.y00) * f00 * a;
        c.y10 += (this.sculptFlattenY - c.y10) * f10 * a;
        c.y11 += (this.sculptFlattenY - c.y11) * f11 * a;
        c.y01 += (this.sculptFlattenY - c.y01) * f01 * a;
      } else if (mode === 'conform') {
        const applyCorner = (vx: number, vz: number, curY: number, w: number): number => {
          if (w <= 0) return curY;
          const proj = projectPointToRoute(vx, vz, doc.route);
          if (!proj) return curY;
          return curY + (proj.y - 0.18 - curY) * w * 0.65;
        };
        c.y00 = applyCorner(c.x0, c.z0, c.y00, f00);
        c.y10 = applyCorner(c.x1, c.z0, c.y10, f10);
        c.y11 = applyCorner(c.x1, c.z1, c.y11, f11);
        c.y01 = applyCorner(c.x0, c.z1, c.y01, f01);
      } else if (mode === 'paint') {
        if ((cx - pt.x) ** 2 + (cz - pt.z) ** 2 <= R2) {
          c.landType = this.options.terrainLandType;
        }
      }
      c.dirtyFromBaseline = true;
      const ck = chunkKeyForXZ(cx, cz);
      touched.add(ck);
      this.sculptDirtyChunks.add(ck);
    }

    if (touched.size > 0) {
      this.sceneMgr.rebuildLayer('terrain', touched);
    }
  }

  private findRecordObject(ref: SelectionRef): Record<string, unknown> | null {
    if (!this.doc) return null;
    const map: Record<LayerName, Array<{ id: string }>> = {
      route: this.doc.route,
      stops: this.doc.stops,
      buildings: this.doc.buildings,
      props: this.doc.props,
      roads: this.doc.roads,
      parks: this.doc.parks,
      water: this.doc.water,
      terrain: this.doc.terrain,
    };
    return (map[ref.layer].find((x) => x.id === ref.id) as unknown as Record<string, unknown>) ?? null;
  }

  private onGizmoDown(): void {
    this.gizmoStartCenter.copy(this.gizmoProxy.position);
    this.gizmoSnapshots = [];
    this.gizmoDirtyChunks.clear();
    for (const ref of this.selection) {
      const obj = this.findRecordObject(ref);
      if (obj) this.gizmoSnapshots.push({ ref, json: JSON.stringify(obj) });
    }
  }

  private onGizmoChange(): void {
    if (!this.doc || this.gizmoSnapshots.length === 0) return;
    const dx = this.gizmoProxy.position.x - this.gizmoStartCenter.x;
    const dy = this.gizmoProxy.position.y - this.gizmoStartCenter.y;
    const dz = this.gizmoProxy.position.z - this.gizmoStartCenter.z;
    const rotY = this.gizmoProxy.rotation.y;
    const scaleY = this.gizmoProxy.scale.y;
    const scaleXZ = (this.gizmoProxy.scale.x + this.gizmoProxy.scale.z) * 0.5;
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);

    const dirtyLayers = new Set<LayerName>();
    const chunks = new Set<string>();

    for (const snap of this.gizmoSnapshots) {
      const base = JSON.parse(snap.json) as Record<string, unknown>;
      const target = this.findRecordObject(snap.ref);
      if (!target) continue;
      Object.assign(target, JSON.parse(snap.json));

      const { layer } = snap.ref;
      dirtyLayers.add(layer);

      if (layer === 'route') {
        const r = target as unknown as RoutePointRec;
        r.x = Number(base.x) + dx;
        r.y = Number(base.y) + dy;
        r.z = Number(base.z) + dz;
        r.halfWidth = Math.max(2, Math.min(20, Number(base.halfWidth) * scaleXZ));
        this.doc.routeModified = true;
      } else if (layer === 'stops') {
        const s = target as unknown as StopRec;
        s.x = Number(base.x) + dx;
        s.y = Number(base.y) + dy;
        s.z = Number(base.z) + dz;
        s.dirtyFromBaseline = true;
      } else if (layer === 'buildings') {
        const b = target as unknown as PolyBuildingRec;
        const bcx = Number(base.cx);
        const bcz = Number(base.cz);
        chunks.add(chunkKeyForXZ(bcx, bcz));
        b.cx = bcx + dx;
        b.cz = bcz + dz;
        b.baseY = Number(base.baseY) + dy;
        b.height = Math.max(2, Number(base.height) * scaleY);
        b.verts = (base.verts as Array<[number, number]>).map(([vx, vz]) => {
          const lx = (vx - bcx) * scaleXZ;
          const lz = (vz - bcz) * scaleXZ;
          return [b.cx + lx * cosR + lz * sinR, b.cz - lx * sinR + lz * cosR];
        });
        b.radius = Math.max(...b.verts.map(([vx, vz]) => Math.hypot(vx - b.cx, vz - b.cz)));
        b.dirtyFromBaseline = true;
        chunks.add(chunkKeyForXZ(b.cx, b.cz));
      } else if (layer === 'props') {
        const p = target as unknown as PropRec;
        if (p.tag === 'WL') {
          const bp = base as Extract<PropRec, { tag: 'WL' }>;
          p.x1 = bp.x1 + dx;
          p.y1 = bp.y1 + dy;
          p.z1 = bp.z1 + dz;
          p.x2 = bp.x2 + dx;
          p.y2 = bp.y2 + dy;
          p.z2 = bp.z2 + dz;
          p.h = Math.max(1, bp.h * scaleY);
        } else {
          p.x = Number(base.x) + dx;
          p.y = Number(base.y) + dy;
          p.z = Number(base.z) + dz;
          if ('yawDeg' in p && typeof base.yawDeg === 'number') {
            p.yawDeg = base.yawDeg + (rotY * 180) / Math.PI;
          }
          if ('h' in p && typeof base.h === 'number') {
            p.h = Math.max(1, base.h * scaleY);
          }
        }
        p.dirtyFromBaseline = true;
      } else if (layer === 'roads') {
        const r = target as unknown as RoadSegRec;
        const bx1 = Number(base.x1);
        const bz1 = Number(base.z1);
        const bx2 = Number(base.x2);
        const bz2 = Number(base.z2);
        const bmx = (bx1 + bx2) * 0.5;
        const bmz = (bz1 + bz2) * 0.5;
        chunks.add(chunkKeyForXZ(bmx, bmz));
        const rotPt = (px: number, pz: number): [number, number] => {
          const lx = px - bmx;
          const lz = pz - bmz;
          return [bmx + dx + lx * cosR + lz * sinR, bmz + dz - lx * sinR + lz * cosR];
        };
        const [nx1, nz1] = rotPt(bx1, bz1);
        const [nx2, nz2] = rotPt(bx2, bz2);
        r.x1 = nx1;
        r.y1 = Number(base.y1) + dy;
        r.z1 = nz1;
        r.x2 = nx2;
        r.y2 = Number(base.y2) + dy;
        r.z2 = nz2;
        r.halfWidth = Math.max(1.5, Number(base.halfWidth) * scaleXZ);
        r.dirtyFromBaseline = true;
        chunks.add(chunkKeyForXZ((r.x1 + r.x2) * 0.5, (r.z1 + r.z2) * 0.5));
      } else if (layer === 'parks') {
        const pk = target as unknown as ParkTriRec;
        chunks.add(chunkKeyForXZ((Number(base.x1) + Number(base.x2) + Number(base.x3)) / 3, (Number(base.z1) + Number(base.z2) + Number(base.z3)) / 3));
        pk.x1 = Number(base.x1) + dx;
        pk.y1 = Number(base.y1) + dy;
        pk.z1 = Number(base.z1) + dz;
        pk.x2 = Number(base.x2) + dx;
        pk.y2 = Number(base.y2) + dy;
        pk.z2 = Number(base.z2) + dz;
        pk.x3 = Number(base.x3) + dx;
        pk.y3 = Number(base.y3) + dy;
        pk.z3 = Number(base.z3) + dz;
        pk.dirtyFromBaseline = true;
        chunks.add(chunkKeyForXZ((pk.x1 + pk.x2 + pk.x3) / 3, (pk.z1 + pk.z2 + pk.z3) / 3));
      } else if (layer === 'water') {
        const w = target as unknown as WaterTriRec;
        w.x1 = Number(base.x1) + dx;
        w.z1 = Number(base.z1) + dz;
        w.x2 = Number(base.x2) + dx;
        w.z2 = Number(base.z2) + dz;
        w.x3 = Number(base.x3) + dx;
        w.z3 = Number(base.z3) + dz;
        w.waterY = Number(base.waterY) + dy;
        w.dirtyFromBaseline = true;
      }
    }

    for (const c of chunks) this.gizmoDirtyChunks.add(c);
    if (dirtyLayers.has('route')) {
      recomputeRouteMetrics(this.doc.route);
    }
    for (const l of dirtyLayers) {
      this.sceneMgr.rebuildLayer(l, this.gizmoDirtyChunks);
    }
    this.sceneMgr.updateSelectionVisuals(this.selection);
  }

  private onGizmoUp(): void {
    if (!this.doc || this.gizmoSnapshots.length === 0) return;
    const doc = this.doc;
    const before = this.gizmoSnapshots.map((s) => ({ ref: s.ref, json: s.json }));
    const after: Array<{ ref: SelectionRef; json: string }> = [];
    const dirtyLayers = new Set<LayerName>();
    for (const snap of before) {
      const obj = this.findRecordObject(snap.ref);
      if (obj) after.push({ ref: snap.ref, json: JSON.stringify(obj) });
      dirtyLayers.add(snap.ref.layer);
    }

    if (dirtyLayers.has('route')) {
      recomputeRouteMetrics(doc.route);
      reprojectStopsToRoute(doc.stops, doc.route);
      dirtyLayers.add('stops');
      this.sceneMgr.rebuildLayer('stops');
    } else if (dirtyLayers.has('stops')) {
      reprojectStopsToRoute(doc.stops, doc.route);
    }

    const dirtyChunks = new Set(this.gizmoDirtyChunks);
    const cmd: EditCommand = {
      label: `Dönüştür (${before.length})`,
      dirtyLayers: Array.from(dirtyLayers),
      dirtyChunks,
      execute: () => {
        for (const s of after) {
          const obj = this.findRecordObject(s.ref);
          if (obj) Object.assign(obj, JSON.parse(s.json));
        }
        if (dirtyLayers.has('route')) {
          doc.routeModified = true;
          recomputeRouteMetrics(doc.route);
          reprojectStopsToRoute(doc.stops, doc.route);
        }
        for (const l of dirtyLayers) this.sceneMgr.rebuildLayer(l, dirtyChunks);
        this.syncGizmo();
        this.onStateChange?.();
      },
      revert: () => {
        for (const s of before) {
          const obj = this.findRecordObject(s.ref);
          if (obj) Object.assign(obj, JSON.parse(s.json));
        }
        if (dirtyLayers.has('route')) {
          recomputeRouteMetrics(doc.route);
          reprojectStopsToRoute(doc.stops, doc.route);
        }
        for (const l of dirtyLayers) this.sceneMgr.rebuildLayer(l, dirtyChunks);
        this.syncGizmo();
        this.onStateChange?.();
      },
    };
    this.history.pushExecuted(cmd);
    this.gizmoSnapshots = [];
    this.syncGizmo();
    this.onStateChange?.();
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('dblclick', this.onDoubleClick);
    this.transformControls.dispose();
  }
}
