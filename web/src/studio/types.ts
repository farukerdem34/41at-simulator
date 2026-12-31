import type { RouteDirection } from '../wasm/bridge.ts';

export type LayerName =
  | 'route'
  | 'stops'
  | 'buildings'
  | 'props'
  | 'roads'
  | 'parks'
  | 'water'
  | 'terrain';

export type ToolMode =
  | 'select'
  | 'route'
  | 'stop'
  | 'building'
  | 'prop'
  | 'road'
  | 'park'
  | 'water'
  | 'terrain';

export type GizmoMode = 'translate' | 'rotate' | 'scale';
export type CameraMode = 'freefly' | 'orbit' | 'topdown';

export interface SelectionRef {
  layer: LayerName;
  id: string;
}

export interface RoutePointRec {
  id: string;
  x: number;
  y: number;
  z: number;
  cumDist: number;
  rx: number;
  rz: number;
  isBridge: boolean;
  halfWidth: number;
  isCustom: boolean;
}

export interface StopRec {
  id: string;
  x: number;
  y: number;
  z: number;
  isMajor: boolean;
  routeDist: number;
  name: string;
  isCustom: boolean;
  origMatch: { x: number; z: number; name?: string } | null;
  dirtyFromBaseline: boolean;
}

export interface PolyBuildingRec {
  id: string;
  cx: number;
  baseY: number;
  cz: number;
  radius: number;
  height: number;
  kind: number;
  colorIdx: number;
  verts: Array<[number, number]>;
  tris: Array<[number, number, number]>;
  isCustom: boolean;
  origMatch: { x: number; z: number } | null;
  dirtyFromBaseline: boolean;
}

export interface RoadSegRec {
  id: string;
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
  halfWidth: number;
  roadClass: number;
  isBridge: boolean;
  isCustom: boolean;
  origMatch: { x1: number; z1: number; x2: number; z2: number } | null;
  dirtyFromBaseline: boolean;
}

export interface ParkTriRec {
  id: string;
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
  x3: number;
  y3: number;
  z3: number;
  kind: number;
  isCustom: boolean;
  origMatch: { cx: number; cz: number } | null;
  dirtyFromBaseline: boolean;
}

export interface WaterTriRec {
  id: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  x3: number;
  z3: number;
  waterY: number;
  isCustom: boolean;
  origMatch: { cx: number; cz: number } | null;
  dirtyFromBaseline: boolean;
}

export type PropTag = 'TL' | 'CW' | 'TR' | 'WL' | 'GN' | 'FL';

export type PropRec =
  | {
      id: string;
      tag: 'TL';
      x: number;
      y: number;
      z: number;
      yawDeg: number;
      routeDist: number;
      phaseOffset: number;
      isCustom: boolean;
      origMatch: { tag: 'TL'; x: number; z: number } | null;
      dirtyFromBaseline: boolean;
    }
  | {
      id: string;
      tag: 'CW';
      x: number;
      y: number;
      z: number;
      yawDeg: number;
      isCustom: boolean;
      origMatch: { tag: 'CW'; x: number; z: number } | null;
      dirtyFromBaseline: boolean;
    }
  | {
      id: string;
      tag: 'TR';
      x: number;
      y: number;
      z: number;
      h: number;
      var: number;
      isCustom: boolean;
      origMatch: { tag: 'TR'; x: number; z: number } | null;
      dirtyFromBaseline: boolean;
    }
  | {
      id: string;
      tag: 'WL';
      x1: number;
      y1: number;
      z1: number;
      x2: number;
      y2: number;
      z2: number;
      h: number;
      isCustom: boolean;
      origMatch: { tag: 'WL'; x1: number; z1: number; x2: number; z2: number } | null;
      dirtyFromBaseline: boolean;
    }
  | {
      id: string;
      tag: 'GN';
      x: number;
      y: number;
      z: number;
      yawDeg: number;
      variant: number;
      isCustom: boolean;
      origMatch: { tag: 'GN'; x: number; z: number } | null;
      dirtyFromBaseline: boolean;
    }
  | {
      id: string;
      tag: 'FL';
      x: number;
      y: number;
      z: number;
      h: number;
      isCustom: boolean;
      origMatch: { tag: 'FL'; x: number; z: number } | null;
      dirtyFromBaseline: boolean;
    };

export interface TerrainCellRec {
  id: string;
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  y00: number;
  y10: number;
  y11: number;
  y01: number;
  landType: number;
  origY00: number;
  origY10: number;
  origY11: number;
  origY01: number;
  origLandType: number;
  dirtyFromBaseline: boolean;
}

export interface DeletedRecordsState {
  stops: Array<{ x: number; z: number; name?: string }>;
  buildings: Array<{ x: number; z: number }>;
  props: Array<{ tag: PropTag; x: number; z: number; x1?: number; z1?: number; x2?: number; z2?: number }>;
  roads: Array<{ x1: number; z1: number; x2: number; z2: number }>;
  parks: Array<{ cx: number; cz: number }>;
  water: Array<{ cx: number; cz: number }>;
}

export interface StudioWorldDoc {
  direction: RouteDirection;
  route: RoutePointRec[];
  routeModified: boolean;
  stops: StopRec[];
  buildings: PolyBuildingRec[];
  roads: RoadSegRec[];
  parks: ParkTriRec[];
  water: WaterTriRec[];
  props: PropRec[];
  terrain: TerrainCellRec[];
  weatherText: string;
  deleted: DeletedRecordsState;
}

export interface StudioOverridesFile {
  version: 1;
  directions: Record<
    string,
    {
      route?: {
        replace?: Array<{ x: number; y: number; z: number; is_bridge: number; half_width: number }> | null;
        edits?: Array<Record<string, unknown>>;
        inserts?: Array<Record<string, unknown>>;
        deletes?: Array<Record<string, unknown>>;
      };
      stops?: {
        edits?: Array<{ match: { x: number; z: number; tol?: number; name?: string }; set: Record<string, unknown> }>;
        adds?: Array<Record<string, unknown>>;
        deletes?: Array<{ match: { x: number; z: number; tol?: number; name?: string } }>;
        reproject_route_dist?: boolean;
      };
    }
  >;
  shared: {
    buildings?: {
      edits?: Array<{ match: { x: number; z: number; tol?: number }; set: Record<string, unknown> }>;
      adds?: Array<Record<string, unknown>>;
      deletes?: Array<{ match: { x: number; z: number; tol?: number } }>;
    };
    props?: {
      edits?: Array<{ match: Record<string, unknown>; set: Record<string, unknown> }>;
      adds?: Array<Record<string, unknown>>;
      deletes?: Array<{ match: Record<string, unknown> }>;
    };
    roads?: {
      edits?: Array<{ match: { x1: number; z1: number; x2: number; z2: number; tol?: number }; set: Record<string, unknown> }>;
      adds?: Array<Record<string, unknown>>;
      deletes?: Array<{ match: { x1: number; z1: number; x2: number; z2: number; tol?: number } }>;
    };
    parks?: {
      edits?: Array<{ match: { cx: number; cz: number; tol?: number }; set: Record<string, unknown> }>;
      adds?: Array<Record<string, unknown>>;
      deletes?: Array<{ match: { cx: number; cz: number; tol?: number } }>;
    };
    water?: {
      edits?: Array<{ match: { cx: number; cz: number; tol?: number }; set: Record<string, unknown> }>;
      adds?: Array<Record<string, unknown>>;
      deletes?: Array<{ match: { cx: number; cz: number; tol?: number } }>;
    };
    terrain?: {
      edits?: Array<{ match: { x0: number; z0: number; tol?: number }; set: Record<string, unknown> }>;
    };
  };
}
