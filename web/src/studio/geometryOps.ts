import type { RoutePointRec, StopRec, TerrainCellRec } from './types.ts';

export interface RouteProjection {
  segIdx: number;
  t: number;
  routeDist: number;
  x: number;
  y: number;
  z: number;
  fx: number;
  fz: number;
  rx: number;
  rz: number;
  halfWidth: number;
  distSq: number;
}

export function projectPointToRoute(
  px: number,
  pz: number,
  route: ReadonlyArray<RoutePointRec>,
): RouteProjection | null {
  if (route.length < 2) return null;
  let bestSeg = 0;
  let bestT = 0;
  let bestD2 = Infinity;
  let bestQx = route[0].x;
  let bestQz = route[0].z;

  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len2 = dx * dx + dz * dz;
    const rawT = len2 > 1e-6 ? ((px - a.x) * dx + (pz - a.z) * dz) / len2 : 0;
    const t = Math.max(0, Math.min(1, rawT));
    const qx = a.x + t * dx;
    const qz = a.z + t * dz;
    const d2 = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    if (d2 < bestD2) {
      bestD2 = d2;
      bestSeg = i;
      bestT = t;
      bestQx = qx;
      bestQz = qz;
    }
  }

  const p0 = route[bestSeg];
  const p1 = route[bestSeg + 1];
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  const len = Math.max(0.001, Math.hypot(dx, dz));
  const fx = dx / len;
  const fz = dz / len;
  const rx = -fz;
  const rz = fx;
  const y = p0.y + bestT * (p1.y - p0.y);
  const routeDist = p0.cumDist + bestT * (p1.cumDist - p0.cumDist);
  const halfWidth = p0.halfWidth + bestT * (p1.halfWidth - p0.halfWidth);

  return {
    segIdx: bestSeg,
    t: bestT,
    routeDist,
    x: bestQx,
    y,
    z: bestQz,
    fx,
    fz,
    rx,
    rz,
    halfWidth,
    distSq: bestD2,
  };
}

export function reprojectStopsToRoute(stops: StopRec[], route: ReadonlyArray<RoutePointRec>): void {
  if (route.length < 2) return;
  for (const s of stops) {
    const proj = projectPointToRoute(s.x, s.z, route);
    if (proj && Math.abs(s.routeDist - proj.routeDist) > 0.02) {
      s.routeDist = proj.routeDist;
      s.dirtyFromBaseline = true;
    }
  }
}

export function snapStopsToRoute(
  stops: StopRec[],
  route: ReadonlyArray<RoutePointRec>,
  curbGap = 1.3,
): number {
  if (route.length < 2) return 0;
  let changed = 0;
  for (const s of stops) {
    const proj = projectPointToRoute(s.x, s.z, route);
    if (!proj) continue;
    const lat = -(proj.halfWidth + curbGap);
    const nx = proj.x + proj.rx * lat;
    const nz = proj.z + proj.rz * lat;
    const ny = proj.y;
    if (
      Math.hypot(s.x - nx, s.z - nz) > 0.05 ||
      Math.abs(s.y - ny) > 0.05 ||
      Math.abs(s.routeDist - proj.routeDist) > 0.05
    ) {
      s.x = nx;
      s.y = ny;
      s.z = nz;
      s.routeDist = proj.routeDist;
      s.dirtyFromBaseline = true;
      changed++;
    }
  }
  return changed;
}

export function conformTerrainToRoute(
  terrain: TerrainCellRec[],
  route: ReadonlyArray<RoutePointRec>,
  corridorMargin = 8.0,
  blendWidth = 22.0,
): number[] {
  if (route.length < 2 || terrain.length === 0) return [];
  const modifiedIndices: number[] = [];

  // Bucket route segments into 60m spatial hash cells for fast lookup
  const cellSize = 60;
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < route.length - 1; i++) {
    const a = route[i];
    const b = route[i + 1];
    const minGx = Math.floor(Math.min(a.x, b.x) / cellSize) - 1;
    const maxGx = Math.floor(Math.max(a.x, b.x) / cellSize) + 1;
    const minGz = Math.floor(Math.min(a.z, b.z) / cellSize) - 1;
    const maxGz = Math.floor(Math.max(a.z, b.z) / cellSize) + 1;
    for (let gx = minGx; gx <= maxGx; gx++) {
      for (let gz = minGz; gz <= maxGz; gz++) {
        const key = `${gx},${gz}`;
        let list = buckets.get(key);
        if (!list) {
          list = [];
          buckets.set(key, list);
        }
        list.push(i);
      }
    }
  }

  const maxSearch = corridorMargin + blendWidth + 16;
  const maxSearch2 = maxSearch * maxSearch;

  const sampleCorner = (vx: number, vz: number, curY: number): number => {
    const gx = Math.floor(vx / cellSize);
    const gz = Math.floor(vz / cellSize);
    let bestD2 = maxSearch2;
    let targetY = curY;
    let hw = 7.2;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const segs = buckets.get(`${gx + ox},${gz + oz}`);
        if (!segs) continue;
        for (const si of segs) {
          const a = route[si];
          const b = route[si + 1];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const len2 = dx * dx + dz * dz;
          const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((vx - a.x) * dx + (vz - a.z) * dz) / len2)) : 0;
          const qx = a.x + t * dx;
          const qz = a.z + t * dz;
          const d2 = (vx - qx) * (vx - qx) + (vz - qz) * (vz - qz);
          if (d2 < bestD2) {
            bestD2 = d2;
            targetY = a.y + t * (b.y - a.y) - 0.18;
            hw = a.halfWidth + t * (b.halfWidth - a.halfWidth);
          }
        }
      }
    }
    if (bestD2 >= maxSearch2) return curY;
    const dist = Math.sqrt(bestD2);
    const flatLimit = hw + corridorMargin;
    if (dist <= flatLimit) return targetY;
    if (dist >= flatLimit + blendWidth) return curY;
    const w = (dist - flatLimit) / blendWidth;
    const smooth = w * w * (3 - 2 * w);
    return targetY * (1 - smooth) + curY * smooth;
  };

  for (let i = 0; i < terrain.length; i++) {
    const c = terrain[i];
    const ny00 = sampleCorner(c.x0, c.z0, c.y00);
    const ny10 = sampleCorner(c.x1, c.z0, c.y10);
    const ny11 = sampleCorner(c.x1, c.z1, c.y11);
    const ny01 = sampleCorner(c.x0, c.z1, c.y01);
    if (
      Math.abs(ny00 - c.y00) > 0.01 ||
      Math.abs(ny10 - c.y10) > 0.01 ||
      Math.abs(ny11 - c.y11) > 0.01 ||
      Math.abs(ny01 - c.y01) > 0.01
    ) {
      c.y00 = ny00;
      c.y10 = ny10;
      c.y11 = ny11;
      c.y01 = ny01;
      c.dirtyFromBaseline = true;
      modifiedIndices.push(i);
    }
  }
  return modifiedIndices;
}
