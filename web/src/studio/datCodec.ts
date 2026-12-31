import { ROUTE_DIRECTIONS, type RouteDirection } from '../wasm/bridge.ts';
import type {
  ParkTriRec,
  PolyBuildingRec,
  PropRec,
  RoadSegRec,
  RoutePointRec,
  StopRec,
  StudioOverridesFile,
  StudioWorldDoc,
  TerrainCellRec,
  WaterTriRec,
} from './types.ts';

let customCounter = 0;
export function makeCustomId(prefix: string): string {
  customCounter += 1;
  return `custom_${prefix}_${Date.now().toString(36)}_${customCounter}`;
}

export function recomputeRouteMetrics(route: RoutePointRec[]): void {
  let cum = 0;
  const n = route.length;
  for (let i = 0; i < n; i++) {
    if (i > 0) {
      const dx = route[i].x - route[i - 1].x;
      const dz = route[i].z - route[i - 1].z;
      cum += Math.hypot(dx, dz);
    }
    route[i].cumDist = cum;
  }
  for (let i = 0; i < n; i++) {
    let sx = 0;
    let sz = 0;
    if (i > 0) {
      const dx = route[i].x - route[i - 1].x;
      const dz = route[i].z - route[i - 1].z;
      const len = Math.hypot(dx, dz);
      if (len > 0.01) {
        sx += -dz / len;
        sz += dx / len;
      }
    }
    if (i + 1 < n) {
      const dx = route[i + 1].x - route[i].x;
      const dz = route[i + 1].z - route[i].z;
      const len = Math.hypot(dx, dz);
      if (len > 0.01) {
        sx += -dz / len;
        sz += dx / len;
      }
    }
    const slen = Math.hypot(sx, sz);
    if (slen > 0.01) {
      route[i].rx = sx / slen;
      route[i].rz = sz / slen;
    } else {
      route[i].rx = 1;
      route[i].rz = 0;
    }
  }
}

export function parseRouteDat(text: string): RoutePointRec[] {
  const pts: RoutePointRec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    if (p.length < 3) continue;
    const x = Number(p[0]);
    const y = Number(p[1]);
    const z = Number(p[2]);
    const isBridge = p.length >= 4 ? Number(p[3]) !== 0 : false;
    const halfWidth = p.length >= 5 ? Math.max(2, Math.min(20, Number(p[4]))) : 7.2;
    pts.push({
      id: `route_${pts.length}`,
      x,
      y,
      z,
      cumDist: 0,
      rx: 1,
      rz: 0,
      isBridge,
      halfWidth,
      isCustom: false,
    });
  }
  recomputeRouteMetrics(pts);
  return pts;
}

export function serializeRouteDat(route: ReadonlyArray<RoutePointRec>): string {
  const lines = ['# x y z is_bridge half_width'];
  for (const p of route) {
    lines.push(
      `${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${p.isBridge ? 1 : 0} ${p.halfWidth.toFixed(2)}`,
    );
  }
  return lines.join('\n') + '\n';
}

export function parseStopsDat(text: string): StopRec[] {
  const stops: StopRec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split('|');
    if (p.length < 6) continue;
    const x = Number(p[0]);
    const y = Number(p[1]);
    const z = Number(p[2]);
    const isMajor = Number(p[3]) !== 0;
    const routeDist = Number(p[4]);
    const name = p[5];
    stops.push({
      id: `stop_${stops.length}`,
      x,
      y,
      z,
      isMajor,
      routeDist,
      name,
      isCustom: false,
      origMatch: { x, z, name },
      dirtyFromBaseline: false,
    });
  }
  return stops;
}

export function serializeStopsDat(stops: ReadonlyArray<StopRec>): string {
  const lines = ['# x|y|z|is_major|route_dist_m|name'];
  for (const s of stops) {
    lines.push(
      `${s.x.toFixed(2)}|${s.y.toFixed(2)}|${s.z.toFixed(2)}|${s.isMajor ? 1 : 0}|${s.routeDist.toFixed(2)}|${s.name}`,
    );
  }
  return lines.join('\n') + '\n';
}

export function parsePolyBuildingsDat(text: string): PolyBuildingRec[] {
  const blds: PolyBuildingRec[] = [];
  let pending: PolyBuildingRec | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    const tag = p[0];
    if (tag === 'B' && p.length >= 10) {
      const cx = Number(p[1]);
      const baseY = Number(p[2]);
      const cz = Number(p[3]);
      pending = {
        id: `bld_${blds.length}`,
        cx,
        baseY,
        cz,
        radius: Number(p[4]),
        height: Number(p[5]),
        kind: Math.round(Number(p[6])),
        colorIdx: Math.round(Number(p[7])),
        verts: [],
        tris: [],
        isCustom: false,
        origMatch: { x: cx, z: cz },
        dirtyFromBaseline: false,
      };
    } else if (tag === 'V' && pending) {
      for (let k = 1; k + 1 < p.length; k += 2) {
        pending.verts.push([Number(p[k]), Number(p[k + 1])]);
      }
    } else if (tag === 'T' && pending) {
      for (let k = 1; k + 2 < p.length; k += 3) {
        pending.tris.push([Math.round(Number(p[k])), Math.round(Number(p[k + 1])), Math.round(Number(p[k + 2]))]);
      }
      if (pending.verts.length >= 3 && pending.tris.length >= 1) {
        blds.push(pending);
      }
      pending = null;
    }
  }
  return blds;
}

export function serializePolyBuildingsDat(blds: ReadonlyArray<PolyBuildingRec>): string {
  const lines = ['# B cx base_y cz radius height kind color_idx n_verts n_tris'];
  for (const b of blds) {
    if (b.verts.length < 3 || b.tris.length < 1) continue;
    lines.push(
      `B ${b.cx.toFixed(2)} ${b.baseY.toFixed(2)} ${b.cz.toFixed(2)} ${b.radius.toFixed(2)} ${b.height.toFixed(2)} ${b.kind} ${b.colorIdx} ${b.verts.length} ${b.tris.length}`,
    );
    lines.push('V ' + b.verts.map(([vx, vz]) => `${vx.toFixed(2)} ${vz.toFixed(2)}`).join(' '));
    lines.push('T ' + b.tris.map(([t0, t1, t2]) => `${t0} ${t1} ${t2}`).join(' '));
  }
  return lines.join('\n') + '\n';
}

export function serializeBoxBuildingsDat(blds: ReadonlyArray<PolyBuildingRec>): string {
  const lines = ['# kind x y z width height depth color_idx'];
  for (const b of blds) {
    if (b.verts.length < 3) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [vx, vz] of b.verts) {
      if (vx < minX) minX = vx;
      if (vx > maxX) maxX = vx;
      if (vz < minZ) minZ = vz;
      if (vz > maxZ) maxZ = vz;
    }
    const w = Math.max(4, maxX - minX);
    const d = Math.max(4, maxZ - minZ);
    const kindStr = b.kind === 1 ? 'mosque' : 'apartman';
    lines.push(
      `${kindStr} ${b.cx.toFixed(2)} ${b.baseY.toFixed(2)} ${b.cz.toFixed(2)} ${w.toFixed(2)} ${b.height.toFixed(2)} ${d.toFixed(2)} ${b.colorIdx}`,
    );
  }
  return lines.join('\n') + '\n';
}

export function parseRoadsDat(text: string): RoadSegRec[] {
  const roads: RoadSegRec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    if (p.length < 9) continue;
    const x1 = Number(p[0]);
    const y1 = Number(p[1]);
    const z1 = Number(p[2]);
    const x2 = Number(p[3]);
    const y2 = Number(p[4]);
    const z2 = Number(p[5]);
    roads.push({
      id: `road_${roads.length}`,
      x1,
      y1,
      z1,
      x2,
      y2,
      z2,
      halfWidth: Number(p[6]),
      roadClass: Math.round(Number(p[7])),
      isBridge: Number(p[8]) !== 0,
      isCustom: false,
      origMatch: { x1, z1, x2, z2 },
      dirtyFromBaseline: false,
    });
  }
  return roads;
}

export function serializeRoadsDat(roads: ReadonlyArray<RoadSegRec>): string {
  const lines = ['# x1 y1 z1 x2 y2 z2 half_width road_class is_bridge'];
  for (const r of roads) {
    lines.push(
      `${r.x1.toFixed(2)} ${r.y1.toFixed(2)} ${r.z1.toFixed(2)} ${r.x2.toFixed(2)} ${r.y2.toFixed(2)} ${r.z2.toFixed(2)} ${r.halfWidth.toFixed(2)} ${r.roadClass} ${r.isBridge ? 1 : 0}`,
    );
  }
  return lines.join('\n') + '\n';
}

export function parseParksDat(text: string): ParkTriRec[] {
  const tris: ParkTriRec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    if (p.length < 10) continue;
    const x1 = Number(p[0]);
    const y1 = Number(p[1]);
    const z1 = Number(p[2]);
    const x2 = Number(p[3]);
    const y2 = Number(p[4]);
    const z2 = Number(p[5]);
    const x3 = Number(p[6]);
    const y3 = Number(p[7]);
    const z3 = Number(p[8]);
    tris.push({
      id: `park_${tris.length}`,
      x1,
      y1,
      z1,
      x2,
      y2,
      z2,
      x3,
      y3,
      z3,
      kind: Math.round(Number(p[9])),
      isCustom: false,
      origMatch: { cx: (x1 + x2 + x3) / 3, cz: (z1 + z2 + z3) / 3 },
      dirtyFromBaseline: false,
    });
  }
  return tris;
}

export function serializeParksDat(tris: ReadonlyArray<ParkTriRec>): string {
  const lines = ['# x1 y1 z1 x2 y2 z2 x3 y3 z3 kind'];
  for (const t of tris) {
    lines.push(
      `${t.x1.toFixed(2)} ${t.y1.toFixed(2)} ${t.z1.toFixed(2)} ${t.x2.toFixed(2)} ${t.y2.toFixed(2)} ${t.z2.toFixed(2)} ${t.x3.toFixed(2)} ${t.y3.toFixed(2)} ${t.z3.toFixed(2)} ${t.kind}`,
    );
  }
  return lines.join('\n') + '\n';
}

export function parseWaterDat(text: string): WaterTriRec[] {
  const tris: WaterTriRec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    if (p.length < 7) continue;
    const x1 = Number(p[0]);
    const z1 = Number(p[1]);
    const x2 = Number(p[2]);
    const z2 = Number(p[3]);
    const x3 = Number(p[4]);
    const z3 = Number(p[5]);
    tris.push({
      id: `water_${tris.length}`,
      x1,
      z1,
      x2,
      z2,
      x3,
      z3,
      waterY: Number(p[6]),
      isCustom: false,
      origMatch: { cx: (x1 + x2 + x3) / 3, cz: (z1 + z2 + z3) / 3 },
      dirtyFromBaseline: false,
    });
  }
  return tris;
}

export function serializeWaterDat(tris: ReadonlyArray<WaterTriRec>): string {
  const lines = ['# x1 z1 x2 z2 x3 z3 water_y'];
  for (const t of tris) {
    lines.push(
      `${t.x1.toFixed(2)} ${t.z1.toFixed(2)} ${t.x2.toFixed(2)} ${t.z2.toFixed(2)} ${t.x3.toFixed(2)} ${t.z3.toFixed(2)} ${t.waterY.toFixed(2)}`,
    );
  }
  return lines.join('\n') + '\n';
}

export function parseOsmPropsDat(text: string): PropRec[] {
  const props: PropRec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    const tag = p[0];
    const id = `prop_${props.length}`;
    if (tag === 'TL' && p.length >= 7) {
      const x = Number(p[1]);
      const z = Number(p[3]);
      props.push({
        id,
        tag: 'TL',
        x,
        y: Number(p[2]),
        z,
        yawDeg: Number(p[4]),
        routeDist: Number(p[5]),
        phaseOffset: Number(p[6]),
        isCustom: false,
        origMatch: { tag: 'TL', x, z },
        dirtyFromBaseline: false,
      });
    } else if (tag === 'CW' && p.length >= 5) {
      const x = Number(p[1]);
      const z = Number(p[3]);
      props.push({
        id,
        tag: 'CW',
        x,
        y: Number(p[2]),
        z,
        yawDeg: Number(p[4]),
        isCustom: false,
        origMatch: { tag: 'CW', x, z },
        dirtyFromBaseline: false,
      });
    } else if (tag === 'TR' && p.length >= 6) {
      const x = Number(p[1]);
      const z = Number(p[3]);
      props.push({
        id,
        tag: 'TR',
        x,
        y: Number(p[2]),
        z,
        h: Number(p[4]),
        var: Math.round(Number(p[5])),
        isCustom: false,
        origMatch: { tag: 'TR', x, z },
        dirtyFromBaseline: false,
      });
    } else if (tag === 'WL' && p.length >= 8) {
      const x1 = Number(p[1]);
      const z1 = Number(p[3]);
      const x2 = Number(p[4]);
      const z2 = Number(p[6]);
      props.push({
        id,
        tag: 'WL',
        x1,
        y1: Number(p[2]),
        z1,
        x2,
        y2: Number(p[5]),
        z2,
        h: Number(p[7]),
        isCustom: false,
        origMatch: { tag: 'WL', x1, z1, x2, z2 },
        dirtyFromBaseline: false,
      });
    } else if (tag === 'GN' && p.length >= 6) {
      const x = Number(p[1]);
      const z = Number(p[3]);
      props.push({
        id,
        tag: 'GN',
        x,
        y: Number(p[2]),
        z,
        yawDeg: Number(p[4]),
        variant: Math.round(Number(p[5])),
        isCustom: false,
        origMatch: { tag: 'GN', x, z },
        dirtyFromBaseline: false,
      });
    } else if (tag === 'FL' && p.length >= 5) {
      const x = Number(p[1]);
      const z = Number(p[3]);
      props.push({
        id,
        tag: 'FL',
        x,
        y: Number(p[2]),
        z,
        h: Number(p[4]),
        isCustom: false,
        origMatch: { tag: 'FL', x, z },
        dirtyFromBaseline: false,
      });
    }
  }
  return props;
}

export function serializeOsmPropsDat(props: ReadonlyArray<PropRec>): string {
  const lines = [
    '# TL x y z yaw_deg route_dist phase_offset | CW x y z yaw_deg | TR x y z h var | WL x1 y1 z1 x2 y2 z2 h | GN x y z yaw_deg variant | FL x y z h',
  ];
  for (const p of props) {
    if (p.tag === 'TL') {
      lines.push(
        `TL ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${p.yawDeg.toFixed(2)} ${p.routeDist.toFixed(2)} ${p.phaseOffset.toFixed(2)}`,
      );
    } else if (p.tag === 'CW') {
      lines.push(`CW ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${p.yawDeg.toFixed(2)}`);
    } else if (p.tag === 'TR') {
      lines.push(`TR ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${p.h.toFixed(2)} ${p.var}`);
    } else if (p.tag === 'WL') {
      lines.push(
        `WL ${p.x1.toFixed(2)} ${p.y1.toFixed(2)} ${p.z1.toFixed(2)} ${p.x2.toFixed(2)} ${p.y2.toFixed(2)} ${p.z2.toFixed(2)} ${p.h.toFixed(2)}`,
      );
    } else if (p.tag === 'GN') {
      lines.push(`GN ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${p.yawDeg.toFixed(2)} ${p.variant}`);
    } else if (p.tag === 'FL') {
      lines.push(`FL ${p.x.toFixed(2)} ${p.y.toFixed(2)} ${p.z.toFixed(2)} ${p.h.toFixed(2)}`);
    }
  }
  return lines.join('\n') + '\n';
}

export function parseTerrainDat(text: string): TerrainCellRec[] {
  const cells: TerrainCellRec[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const p = line.split(/\s+/);
    if (p.length < 9) continue;
    const y00 = Number(p[4]);
    const y10 = Number(p[5]);
    const y11 = Number(p[6]);
    const y01 = Number(p[7]);
    const landType = Math.round(Number(p[8]));
    cells.push({
      id: `terr_${cells.length}`,
      x0: Number(p[0]),
      z0: Number(p[1]),
      x1: Number(p[2]),
      z1: Number(p[3]),
      y00,
      y10,
      y11,
      y01,
      landType,
      origY00: y00,
      origY10: y10,
      origY11: y11,
      origY01: y01,
      origLandType: landType,
      dirtyFromBaseline: false,
    });
  }
  return cells;
}

export function serializeTerrainDat(cells: ReadonlyArray<TerrainCellRec>): string {
  const lines = ['# x0 z0 x1 z1 y00 y10 y11 y01 land_type'];
  for (const c of cells) {
    lines.push(
      `${c.x0.toFixed(2)} ${c.z0.toFixed(2)} ${c.x1.toFixed(2)} ${c.z1.toFixed(2)} ${c.y00.toFixed(2)} ${c.y10.toFixed(2)} ${c.y11.toFixed(2)} ${c.y01.toFixed(2)} ${c.landType}`,
    );
  }
  return lines.join('\n') + '\n';
}

export function parseWorldDocFromFiles(
  direction: RouteDirection,
  files: Record<string, string>,
  existingOverrides: StudioOverridesFile | null,
): StudioWorldDoc {
  const dirInfo = ROUTE_DIRECTIONS[direction];
  const route = parseRouteDat(files[dirInfo.routeFile] ?? '');
  const stops = parseStopsDat(files[dirInfo.stopsFile] ?? '');
  const buildings = parsePolyBuildingsDat(files['buildings_poly.dat'] ?? '');
  const roads = parseRoadsDat(files['roads3d.dat'] ?? '');
  const parks = parseParksDat(files['parks_poly.dat'] ?? '');
  const water = parseWaterDat(files['water_poly.dat'] ?? '');
  const props = parseOsmPropsDat(files['osm_props.dat'] ?? '');
  const terrain = parseTerrainDat(files['terrain_grid.dat'] ?? '');
  const weatherText = files['weather.dat'] || '14.0|0.0|0.0|8.0|1|Az Bulutlu\n';

  const doc: StudioWorldDoc = {
    direction,
    route,
    routeModified: false,
    stops,
    buildings,
    roads,
    parks,
    water,
    props,
    terrain,
    weatherText,
    deleted: { stops: [], buildings: [], props: [], roads: [], parks: [], water: [] },
  };

  if (existingOverrides) {
    hydrateOverrideProvenance(doc, existingOverrides);
  }
  return doc;
}

function hydrateOverrideProvenance(doc: StudioWorldDoc, ov: StudioOverridesFile): void {
  const dov = ov.directions?.[doc.direction];
  if (dov?.route?.replace && dov.route.replace.length >= 2) {
    doc.routeModified = true;
    for (const r of doc.route) r.isCustom = true;
  }
  if (dov?.stops) {
    for (const d of dov.stops.deletes ?? []) {
      doc.deleted.stops.push({ x: d.match.x, z: d.match.z, name: d.match.name });
    }
    for (const a of dov.stops.adds ?? []) {
      const ax = Number(a.x ?? 0);
      const az = Number(a.z ?? 0);
      const aname = String(a.name ?? '');
      const hit = doc.stops.find((s) => !s.isCustom && Math.hypot(s.x - ax, s.z - az) < 1.5 && s.name === aname);
      if (hit) {
        hit.isCustom = true;
        hit.origMatch = null;
        if (typeof a.id === 'string') hit.id = a.id;
      }
    }
    for (const e of dov.stops.edits ?? []) {
      const tx = Number(e.set?.x ?? e.match.x);
      const tz = Number(e.set?.z ?? e.match.z);
      const hit = doc.stops.find((s) => !s.isCustom && Math.hypot(s.x - tx, s.z - tz) < 2.5);
      if (hit) {
        hit.origMatch = { x: e.match.x, z: e.match.z, name: e.match.name };
        hit.dirtyFromBaseline = true;
      }
    }
  }

  const sh = ov.shared ?? {};
  if (sh.buildings) {
    for (const d of sh.buildings.deletes ?? []) {
      doc.deleted.buildings.push({ x: d.match.x, z: d.match.z });
    }
    for (const a of sh.buildings.adds ?? []) {
      const ax = Number(a.cx ?? 0);
      const az = Number(a.cz ?? 0);
      const hit = doc.buildings.find((b) => !b.isCustom && Math.hypot(b.cx - ax, b.cz - az) < 2.0);
      if (hit) {
        hit.isCustom = true;
        hit.origMatch = null;
        if (typeof a.id === 'string') hit.id = a.id;
      }
    }
    for (const e of sh.buildings.edits ?? []) {
      const tx = Number(e.set?.cx ?? e.match.x);
      const tz = Number(e.set?.cz ?? e.match.z);
      const hit = doc.buildings.find((b) => !b.isCustom && Math.hypot(b.cx - tx, b.cz - tz) < 3.0);
      if (hit) {
        hit.origMatch = { x: e.match.x, z: e.match.z };
        hit.dirtyFromBaseline = true;
      }
    }
  }

  if (sh.props) {
    for (const d of sh.props.deletes ?? []) {
      const m = d.match;
      doc.deleted.props.push({
        tag: String(m.tag ?? 'TR') as 'TL' | 'CW' | 'TR' | 'WL' | 'GN' | 'FL',
        x: Number(m.x ?? 0),
        z: Number(m.z ?? 0),
        x1: m.x1 !== undefined ? Number(m.x1) : undefined,
        z1: m.z1 !== undefined ? Number(m.z1) : undefined,
        x2: m.x2 !== undefined ? Number(m.x2) : undefined,
        z2: m.z2 !== undefined ? Number(m.z2) : undefined,
      });
    }
    for (const a of sh.props.adds ?? []) {
      const tag = String(a.tag ?? '');
      const ax = Number(a.x ?? a.x1 ?? 0);
      const az = Number(a.z ?? a.z1 ?? 0);
      const hit = doc.props.find((p) => {
        if (p.isCustom || p.tag !== tag) return false;
        const px = p.tag === 'WL' ? p.x1 : p.x;
        const pz = p.tag === 'WL' ? p.z1 : p.z;
        return Math.hypot(px - ax, pz - az) < 1.5;
      });
      if (hit) {
        hit.isCustom = true;
        hit.origMatch = null;
        if (typeof a.id === 'string') hit.id = a.id;
      }
    }
    for (const e of sh.props.edits ?? []) {
      const m = e.match;
      const s = e.set;
      const tag = String(m.tag ?? '');
      const tx = Number(s.x ?? s.x1 ?? m.x ?? m.x1 ?? 0);
      const tz = Number(s.z ?? s.z1 ?? m.z ?? m.z1 ?? 0);
      const hit = doc.props.find((p) => {
        if (p.isCustom || p.tag !== tag) return false;
        const px = p.tag === 'WL' ? p.x1 : p.x;
        const pz = p.tag === 'WL' ? p.z1 : p.z;
        return Math.hypot(px - tx, pz - tz) < 2.0;
      });
      if (hit) {
        if (hit.tag === 'WL') {
          hit.origMatch = {
            tag: 'WL',
            x1: Number(m.x1 ?? 0),
            z1: Number(m.z1 ?? 0),
            x2: Number(m.x2 ?? 0),
            z2: Number(m.z2 ?? 0),
          };
        } else {
          hit.origMatch = { tag: hit.tag, x: Number(m.x ?? 0), z: Number(m.z ?? 0) } as typeof hit.origMatch;
        }
        hit.dirtyFromBaseline = true;
      }
    }
  }

  if (sh.roads) {
    for (const d of sh.roads.deletes ?? []) {
      doc.deleted.roads.push({ x1: d.match.x1, z1: d.match.z1, x2: d.match.x2, z2: d.match.z2 });
    }
    for (const a of sh.roads.adds ?? []) {
      const x1 = Number(a.x1 ?? 0);
      const z1 = Number(a.z1 ?? 0);
      const hit = doc.roads.find((r) => !r.isCustom && Math.hypot(r.x1 - x1, r.z1 - z1) < 1.5);
      if (hit) {
        hit.isCustom = true;
        hit.origMatch = null;
        if (typeof a.id === 'string') hit.id = a.id;
      }
    }
    for (const e of sh.roads.edits ?? []) {
      const x1 = Number(e.set.x1 ?? e.match.x1);
      const z1 = Number(e.set.z1 ?? e.match.z1);
      const hit = doc.roads.find((r) => !r.isCustom && Math.hypot(r.x1 - x1, r.z1 - z1) < 2.5);
      if (hit) {
        hit.origMatch = { x1: e.match.x1, z1: e.match.z1, x2: e.match.x2, z2: e.match.z2 };
        hit.dirtyFromBaseline = true;
      }
    }
  }

  if (sh.parks) {
    for (const d of sh.parks.deletes ?? []) {
      doc.deleted.parks.push({ cx: d.match.cx, cz: d.match.cz });
    }
    for (const a of sh.parks.adds ?? []) {
      const cx = (Number(a.x1 ?? 0) + Number(a.x2 ?? 0) + Number(a.x3 ?? 0)) / 3;
      const cz = (Number(a.z1 ?? 0) + Number(a.z2 ?? 0) + Number(a.z3 ?? 0)) / 3;
      const hit = doc.parks.find(
        (pk) => !pk.isCustom && Math.hypot((pk.x1 + pk.x2 + pk.x3) / 3 - cx, (pk.z1 + pk.z2 + pk.z3) / 3 - cz) < 1.0,
      );
      if (hit) {
        hit.isCustom = true;
        hit.origMatch = null;
        if (typeof a.id === 'string') hit.id = a.id;
      }
    }
  }

  if (sh.water) {
    for (const d of sh.water.deletes ?? []) {
      doc.deleted.water.push({ cx: d.match.cx, cz: d.match.cz });
    }
    for (const a of sh.water.adds ?? []) {
      const cx = (Number(a.x1 ?? 0) + Number(a.x2 ?? 0) + Number(a.x3 ?? 0)) / 3;
      const cz = (Number(a.z1 ?? 0) + Number(a.z2 ?? 0) + Number(a.z3 ?? 0)) / 3;
      const hit = doc.water.find(
        (w) => !w.isCustom && Math.hypot((w.x1 + w.x2 + w.x3) / 3 - cx, (w.z1 + w.z2 + w.z3) / 3 - cz) < 1.0,
      );
      if (hit) {
        hit.isCustom = true;
        hit.origMatch = null;
        if (typeof a.id === 'string') hit.id = a.id;
      }
    }
  }

  if (sh.terrain?.edits?.length) {
    const cellMap = new Map<string, TerrainCellRec>();
    for (const c of doc.terrain) {
      cellMap.set(`${Math.round(c.x0 * 10)},${Math.round(c.z0 * 10)}`, c);
    }
    for (const e of sh.terrain.edits) {
      const c = cellMap.get(`${Math.round(e.match.x0 * 10)},${Math.round(e.match.z0 * 10)}`);
      if (c) c.dirtyFromBaseline = true;
    }
  }
}

export function serializeDocFiles(doc: StudioWorldDoc): Record<string, string> {
  const dirInfo = ROUTE_DIRECTIONS[doc.direction];
  return {
    [dirInfo.routeFile]: serializeRouteDat(doc.route),
    [dirInfo.stopsFile]: serializeStopsDat(doc.stops),
    'buildings_poly.dat': serializePolyBuildingsDat(doc.buildings),
    'buildings3d.dat': serializeBoxBuildingsDat(doc.buildings),
    'roads3d.dat': serializeRoadsDat(doc.roads),
    'parks_poly.dat': serializeParksDat(doc.parks),
    'water_poly.dat': serializeWaterDat(doc.water),
    'osm_props.dat': serializeOsmPropsDat(doc.props),
    'terrain_grid.dat': serializeTerrainDat(doc.terrain),
    'weather.dat': doc.weatherText,
  };
}

export function serializeAllToBuffers(doc: StudioWorldDoc): Map<number, Uint8Array> {
  const enc = new TextEncoder();
  const dirInfo = ROUTE_DIRECTIONS[doc.direction];
  const files = serializeDocFiles(doc);
  const map = new Map<number, Uint8Array>();
  map.set(0, enc.encode(files[dirInfo.routeFile]));
  map.set(1, enc.encode(files[dirInfo.stopsFile]));
  map.set(2, enc.encode(files['buildings3d.dat']));
  map.set(3, enc.encode(files['weather.dat']));
  map.set(4, enc.encode(files['terrain_grid.dat']));
  map.set(5, enc.encode(files['buildings_poly.dat']));
  map.set(6, enc.encode(files['roads3d.dat']));
  map.set(7, enc.encode(files['water_poly.dat']));
  map.set(8, enc.encode(files['parks_poly.dat']));
  map.set(9, enc.encode(files['osm_props.dat']));
  return map;
}
