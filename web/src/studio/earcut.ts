/**
 * 2D XZ polygon ear-clipping triangulator for building, park, and water drawing.
 */

function signedAreaXZ(pts: ReadonlyArray<[number, number]>): number {
  let area = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const [x1, z1] = pts[i];
    const [x2, z2] = pts[(i + 1) % n];
    area += x1 * z2 - x2 * z1;
  }
  return area * 0.5;
}

function cross2D(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

function pointInTriXZ(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
): boolean {
  const c1 = cross2D(ax, az, bx, bz, px, pz);
  const c2 = cross2D(bx, bz, cx, cz, px, pz);
  const c3 = cross2D(cx, cz, ax, az, px, pz);
  return c1 >= -1e-9 && c2 >= -1e-9 && c3 >= -1e-9;
}

export function triangulatePolygonXZ(
  inputPts: ReadonlyArray<[number, number]>,
): Array<[number, number, number]> {
  if (inputPts.length < 3) return [];
  const n = inputPts.length;
  const ccw = signedAreaXZ(inputPts) >= 0;

  // Build index ring oriented CCW so ear checks always expect cross > 0
  const idx: number[] = [];
  for (let i = 0; i < n; i++) {
    idx.push(ccw ? i : n - 1 - i);
  }

  const tris: Array<[number, number, number]> = [];
  let guard = n * n * 2;
  let pos = 0;

  while (idx.length > 3 && guard > 0) {
    guard--;
    const m = idx.length;
    const i0 = idx[(pos + m - 1) % m];
    const i1 = idx[pos % m];
    const i2 = idx[(pos + 1) % m];

    const [ax, az] = inputPts[i0];
    const [bx, bz] = inputPts[i1];
    const [cx, cz] = inputPts[i2];

    const cr = cross2D(ax, az, bx, bz, cx, cz);
    if (cr > 1e-8) {
      let containsAny = false;
      for (let k = 0; k < m; k++) {
        const ik = idx[k];
        if (ik === i0 || ik === i1 || ik === i2) continue;
        const [px, pz] = inputPts[ik];
        if (pointInTriXZ(px, pz, ax, az, bx, bz, cx, cz)) {
          containsAny = true;
          break;
        }
      }
      if (!containsAny) {
        tris.push(ccw ? [i0, i1, i2] : [i0, i2, i1]);
        idx.splice(pos % m, 1);
        pos = pos % idx.length;
        continue;
      }
    }
    pos = (pos + 1) % m;
  }

  if (idx.length === 3) {
    const [i0, i1, i2] = idx;
    tris.push(ccw ? [i0, i1, i2] : [i0, i2, i1]);
  }
  return tris;
}
