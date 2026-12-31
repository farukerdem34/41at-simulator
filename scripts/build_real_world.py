#!/usr/bin/env python3
"""
Real-World 1:1 Data Pipeline for Istanbul 41AT (Ayazaga <-> Davutpasa YTU).

Reads local extracts:
  - data/41at_route.geojson          (exact IETT 41AT relations 19870730 / 15531849 & stops)
  - data/raw/istanbul_41at.geojsonseq (OSM extract: buildings, roads, water, parks, props)
  - data/raw/istanbul_41at_cop30.asc  (Copernicus 30m DEM AAIGrid)

Writes:
  - data/route3d.dat                  (Ayazaga -> Davutpasa YTU)
  - data/stops3d.dat                  (Ayazaga -> Davutpasa YTU stops)
  - data/route3d_ytu_ayazaga.dat      (Davutpasa YTU -> Ayazaga)
  - data/stops3d_ytu_ayazaga.dat      (Davutpasa YTU -> Ayazaga stops)
  - data/buildings3d.dat              (legacy centroid summary for backward compatibility)
  - data/buildings_poly.dat           (1:1 OSM building footprints + ear-clipped roofs)
  - data/roads3d.dat                  (1:1 OSM road network + bridges/viaducts)
  - data/terrain_grid.dat             (25m COP30 DEM terrain mesh)
  - data/water_poly.dat               (triangulated Halic / streams / pools)
  - data/parks_poly.dat               (triangulated parks, forests, cemeteries)
  - data/osm_props.dat                (traffic signals, crosswalks, trees, historic city walls)
"""

from __future__ import annotations

import hashlib
import json
import math
import re
import time
from pathlib import Path
from typing import Dict, Iterable, List, Optional, Set, Tuple

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"

ROUTE_GEOJSON = DATA_DIR / "41at_route.geojson"
OSM_GEOJSONSEQ = RAW_DIR / "istanbul_41at.geojsonseq"
DEM_ASC = RAW_DIR / "istanbul_41at_cop30.asc"

FWD_REL_ID = 19870730
REV_REL_ID = 15531849

MAJOR_STOP_KEYWORDS = (
    "ayazağa",
    "ayazaga",
    "itü",
    "itu",
    "levent",
    "zincirlikuyu",
    "mecidiyeköy",
    "mecidiyekoy",
    "şişli",
    "sisli",
    "halıcıoğlu",
    "halicioglu",
    "edirnekapı",
    "edirnekapi",
    "topkapı",
    "topkapi",
    "davutpaşa",
    "davutpasa",
)

ROAD_CLASSES: Dict[str, Tuple[int, float]] = {
    "motorway": (0, 6.8),
    "motorway_link": (0, 4.5),
    "trunk": (0, 6.2),
    "trunk_link": (0, 4.2),
    "primary": (1, 5.2),
    "primary_link": (1, 3.8),
    "secondary": (2, 4.2),
    "secondary_link": (2, 3.5),
    "tertiary": (2, 3.6),
    "tertiary_link": (2, 3.2),
    "residential": (3, 2.8),
    "unclassified": (3, 2.8),
    "living_street": (3, 2.5),
}


class DemGrid:
    """Fast bilinear sampler over an Esri ASCII Grid (.asc)."""

    def __init__(self, path: Path) -> None:
        with open(path, "r", encoding="utf-8") as f:
            hdr: Dict[str, float] = {}
            while len(hdr) < 5:
                line = f.readline()
                if not line:
                    raise RuntimeError("Unexpected EOF in DEM header")
                parts = line.strip().split()
                if len(parts) == 2:
                    hdr[parts[0].lower()] = float(parts[1])
            # Optional NODATA_value line
            pos = f.tell()
            peek = f.readline()
            nodata = -9999.0
            if peek and peek.strip().lower().startswith("nodata_value"):
                nodata = float(peek.strip().split()[1])
            else:
                f.seek(pos)

            self.ncols = int(hdr["ncols"])
            self.nrows = int(hdr["nrows"])
            self.xll = hdr["xllcorner"]
            self.yll = hdr["yllcorner"]
            self.cellsize = hdr["cellsize"]
            self.nodata = nodata

            rows: List[List[float]] = []
            for line in f:
                s = line.strip()
                if not s:
                    continue
                vals = [0.0 if float(v) == nodata else float(v) for v in s.split()]
                rows.append(vals)
            if len(rows) != self.nrows:
                print(f"[warn] DEM nrows={self.nrows}, read {len(rows)} rows")
                self.nrows = len(rows)
            self.rows = rows

    def sample(self, lon: float, lat: float) -> float:
        fx = (lon - self.xll) / self.cellsize - 0.5
        fy = (self.nrows - 1) - ((lat - self.yll) / self.cellsize - 0.5)
        c0 = max(0, min(self.ncols - 1, int(math.floor(fx))))
        r0 = max(0, min(self.nrows - 1, int(math.floor(fy))))
        c1 = max(0, min(self.ncols - 1, c0 + 1))
        r1 = max(0, min(self.nrows - 1, r0 + 1))
        tx = max(0.0, min(1.0, fx - c0))
        ty = max(0.0, min(1.0, fy - r0))
        v00 = self.rows[r0][c0]
        v10 = self.rows[r0][c1]
        v01 = self.rows[r1][c0]
        v11 = self.rows[r1][c1]
        top = v00 * (1.0 - tx) + v10 * tx
        bot = v01 * (1.0 - tx) + v11 * tx
        val = top * (1.0 - ty) + bot * ty
        return 0.0 if val < 0.0 else val


class Projection:
    def __init__(self, lon0: float, lat0: float) -> None:
        self.lon0 = lon0
        self.lat0 = lat0
        self.cos_lat0 = math.cos(math.radians(lat0))
        self.scale_x = 111320.0 * self.cos_lat0
        self.scale_z = 111320.0

    def to_xz(self, lon: float, lat: float) -> Tuple[float, float]:
        return (lon - self.lon0) * self.scale_x, -(lat - self.lat0) * self.scale_z

    def to_lonlat(self, x: float, z: float) -> Tuple[float, float]:
        return self.lon0 + x / self.scale_x, self.lat0 - z / self.scale_z


class RoadWidthGrid:
    """50m grid spatial index over OSM road segments for per-point width & road class lookups."""

    def __init__(self, segs: List[Tuple[float, float, float, float, float, int]], cell: float = 50.0) -> None:
        self.segs = segs
        self.cell = cell
        self.cells: Dict[Tuple[int, int], List[int]] = {}
        for idx, (x1, z1, x2, z2, _, _) in enumerate(segs):
            cx0 = int(math.floor(min(x1, x2) / cell))
            cx1 = int(math.floor(max(x1, x2) / cell))
            cz0 = int(math.floor(min(z1, z2) / cell))
            cz1 = int(math.floor(max(z1, z2) / cell))
            for cx in range(cx0, cx1 + 1):
                for cz in range(cz0, cz1 + 1):
                    self.cells.setdefault((cx, cz), []).append(idx)

    def nearest(self, px: float, pz: float, max_radius: float = 18.0) -> Optional[Tuple[float, int]]:
        """Return (half_width, road_class) of nearest OSM road segment within max_radius."""
        steps = int(math.ceil(max_radius / self.cell))
        cx = int(math.floor(px / self.cell))
        cz = int(math.floor(pz / self.cell))
        seen: Set[int] = set()
        best_d2 = max_radius * max_radius
        best_res: Optional[Tuple[float, int]] = None
        for ix in range(cx - steps, cx + steps + 1):
            for iz in range(cz - steps, cz + steps + 1):
                for idx in self.cells.get((ix, iz), ()):
                    if idx in seen:
                        continue
                    seen.add(idx)
                    x1, z1, x2, z2, hw, rclass = self.segs[idx]
                    dx, dz = x2 - x1, z2 - z1
                    l2 = dx * dx + dz * dz
                    t = 0.0 if l2 < 1e-6 else max(0.0, min(1.0, ((px - x1) * dx + (pz - z1) * dz) / l2))
                    qx, qz = x1 + t * dx, z1 + t * dz
                    d2 = (px - qx) ** 2 + (pz - qz) ** 2
                    if d2 <= best_d2:
                        best_d2 = d2
                        best_res = (hw, rclass)
        return best_res


class RouteSpatialIndex:
    """100m grid hash index over one or more route polylines for fast nearest-distance queries."""

    def __init__(self, routes: List[List[Tuple[float, float, float, float, int, float]]], cell: float = 100.0) -> None:
        # Each segment: (ax, ay, az, ad, ab, ahw, bx, by, bz, bd, bb, bhw)
        self.segs: List[Tuple[float, float, float, float, int, float, float, float, float, float, int, float]] = []
        self.cell = cell
        self.cells: Dict[Tuple[int, int], List[int]] = {}
        for route_pts in routes:
            for i in range(len(route_pts) - 1):
                ax, ay, az, ad, ab, ahw = route_pts[i]
                bx, by, bz, bd, bb, bhw = route_pts[i + 1]
                seg_id = len(self.segs)
                self.segs.append((ax, ay, az, ad, ab, ahw, bx, by, bz, bd, bb, bhw))
                cx0 = int(math.floor(min(ax, bx) / cell))
                cx1 = int(math.floor(max(ax, bx) / cell))
                cz0 = int(math.floor(min(az, bz) / cell))
                cz1 = int(math.floor(max(az, bz) / cell))
                for cx in range(cx0, cx1 + 1):
                    for cz in range(cz0, cz1 + 1):
                        self.cells.setdefault((cx, cz), []).append(seg_id)

    def _nearest_internal(
        self, px: float, pz: float, max_radius: float
    ) -> Optional[Tuple[float, float, float, float, float, int, float, float]]:
        steps = int(math.ceil(max_radius / self.cell))
        cx = int(math.floor(px / self.cell))
        cz = int(math.floor(pz / self.cell))
        seen: Set[int] = set()
        best_d2 = max_radius * max_radius
        best_res = None
        for ix in range(cx - steps, cx + steps + 1):
            for iz in range(cz - steps, cz + steps + 1):
                seg_ids = self.cells.get((ix, iz))
                if not seg_ids:
                    continue
                for seg_id in seg_ids:
                    if seg_id in seen:
                        continue
                    seen.add(seg_id)
                    ax, ay, az, ad, ab, ahw, bx, by, bz, bd, bb, bhw = self.segs[seg_id]
                    dx = bx - ax
                    dz = bz - az
                    len2 = dx * dx + dz * dz
                    t = 0.0 if len2 < 1e-9 else max(0.0, min(1.0, ((px - ax) * dx + (pz - az) * dz) / len2))
                    qx = ax + t * dx
                    qz = az + t * dz
                    d2 = (px - qx) ** 2 + (pz - qz) ** 2
                    if d2 <= best_d2:
                        best_d2 = d2
                        qy = ay + t * (by - ay)
                        rdist = ad + t * (bd - ad)
                        is_br = 1 if (ab or bb) else 0
                        yaw = math.degrees(math.atan2(dx, dz))
                        hw = ahw + t * (bhw - ahw)
                        best_res = (math.sqrt(d2), qx, qy, qz, rdist, is_br, yaw, hw)
        return best_res

    def nearest(self, px: float, pz: float, max_radius: float) -> Optional[Tuple[float, float, float, float, float, int]]:
        """Return (dist, qx, qy, qz, route_dist, is_bridge) or None if > max_radius."""
        res = self._nearest_internal(px, pz, max_radius)
        if res is None:
            return None
        return res[:6]

    def nearest_hw(self, px: float, pz: float, max_radius: float = 40.0) -> float:
        """Return local route half_width within max_radius, defaulting to 7.2."""
        res = self._nearest_internal(px, pz, max_radius)
        return res[7] if res is not None else 7.2

    def nearest_yaw(self, px: float, pz: float, max_radius: float) -> float:
        """Return tangent yaw in degrees of closest segment within max_radius."""
        res = self._nearest_internal(px, pz, max_radius)
        return res[6] if res is not None else 0.0


def det_range(key: str, salt: str, lo: float, hi: float) -> float:
    digest = hashlib.md5(f"{key}:{salt}".encode("utf-8")).digest()
    frac = int.from_bytes(digest[:2], "big") / 65535.0
    return lo + frac * (hi - lo)


def norm_tr(s: str) -> str:
    return (
        s.lower()
        .replace("\u0307", "")
        .replace("ı", "i")
        .replace("ğ", "g")
        .replace("ü", "u")
        .replace("ş", "s")
        .replace("ö", "o")
        .replace("ç", "c")
    )


# Normalized name substring -> (fallback_height_m, forced_kind_or_None)
# kind: 0=apartman, 1=mosque, 2=glass skyscraper, 3=commercial/institutional, 4=historic
KNOWN_LANDMARK_PROFILES: List[Tuple[str, float, Optional[int]]] = [
    ("sapphire", 236.0, 2),
    ("ferko signature", 175.0, 2),
    ("trump", 155.0, 2),
    ("torun center", 148.0, 2),
    ("torun tower", 148.0, 2),
    ("metrocity", 143.0, 2),
    ("ozdilek", 140.0, 2),
    ("kanyon", 120.0, 2),
    ("maya akar", 110.0, 2),
    ("zorlu", 110.0, 2),
    ("yapikredi plaza", 78.0, 2),
    ("polat plaza", 72.0, 2),
    ("1. levent plaza", 54.0, 2),
    ("pol center", 48.0, 2),
    ("cevahir", 52.0, 3),
    ("perpa ticaret merkezi", 43.0, 3),
    ("cemil tascioglu", 36.0, 3),
    ("sehir hastanesi", 36.0, 3),
    ("mef universitesi", 20.0, 3),
    ("istinye universitesi", 20.0, 3),
    ("beykent universitesi", 20.0, 3),
    ("fakulte", 20.0, 3),
    ("panorama 1453", 22.0, 4),
    ("istanbul surlari", 12.0, 4),
    ("mihrimah sultan", 26.0, 1),
]

NAMED_BUILDING_COLORS: Dict[str, int] = {
    "white": 0, "ivory": 0, "cream": 0, "snow": 0, "offwhite": 0,
    "beige": 1, "yellow": 1, "lightyellow": 1, "tan": 1, "sand": 1, "gold": 1, "khaki": 1, "ochre": 1,
    "red": 2, "brown": 2, "maroon": 2, "orange": 2, "terracotta": 2, "brick": 2, "salmon": 2, "pink": 2,
    "grey": 3, "gray": 3, "silver": 3, "blue": 3, "slate": 3, "black": 3, "charcoal": 3, "green": 3,
}


def match_landmark_profile(name_norm: str) -> Optional[Tuple[float, Optional[int]]]:
    if not name_norm:
        return None
    for kw, fh, fkind in KNOWN_LANDMARK_PROFILES:
        if kw in name_norm:
            return fh, fkind
    return None


def parse_building_color(props: dict, kind: int, key: str) -> int:
    if kind == 2:
        return int(det_range(key, "s", 0.0, 2.999))
    raw_col = props.get("building:colour")
    if raw_col:
        cstr = str(raw_col).strip().lower().split(";")[0]
        if cstr in NAMED_BUILDING_COLORS:
            return NAMED_BUILDING_COLORS[cstr]
        if cstr.startswith("#") and len(cstr) == 7:
            try:
                r = int(cstr[1:3], 16)
                g = int(cstr[3:5], 16)
                b = int(cstr[5:7], 16)
                if max(r, g, b) - min(r, g, b) < 28:
                    return 0 if (r + g + b) >= 620 else 3
                if r > b + 35 and r > g + 22:
                    return 2
                if r > b + 25 and g > b + 15:
                    return 1
                if b >= r:
                    return 3
                return 0
            except ValueError:
                pass
    return int(det_range(key, "c", 0.0, 3.999))


def parse_height(props: dict, is_mosque: bool, key: str, profile_h: Optional[float] = None) -> float:
    raw_h = props.get("height")
    if raw_h is not None:
        m = re.search(r"[-+]?\d+(?:\.\d+)?", str(raw_h).replace(",", "."))
        if m:
            val = float(m.group(0))
            if 2.5 <= val <= 320.0:
                return val

    raw_levels = props.get("building:levels")
    if raw_levels is not None:
        m = re.search(r"\d+(?:\.\d+)?", str(raw_levels).replace(",", "."))
        if m:
            lv = float(m.group(0))
            if 1.0 <= lv <= 90.0:
                return max(4.0, lv * 3.3)

    if profile_h is not None:
        return profile_h
    if is_mosque:
        return 18.0
    btype = str(props.get("building") or props.get("building:part") or "yes").lower()
    if btype in ("commercial", "office", "retail", "hotel", "hospital", "university"):
        return det_range(key, "h", 16.0, 30.0)
    if btype in ("industrial", "warehouse"):
        return det_range(key, "h", 8.0, 14.0)
    if btype in ("house", "detached", "hut", "garage", "shed"):
        return det_range(key, "h", 5.0, 9.0)
    return det_range(key, "h", 11.0, 21.0)


def polygon_signed_area_xz(pts: List[Tuple[float, float]]) -> float:
    area = 0.0
    n = len(pts)
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        area += x1 * z2 - x2 * z1
    return 0.5 * area


def simplify_ring_xz(ring: List[Tuple[float, float]], min_edge_m: float = 0.65, max_verts: int = 24) -> List[Tuple[float, float]]:
    if len(ring) < 3:
        return []
    # Remove duplicate closing vertex
    pts = list(ring)
    if math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) < 0.05:
        pts.pop()
    if len(pts) < 3:
        return []

    # Drop very short edges
    cleaned: List[Tuple[float, float]] = [pts[0]]
    for p in pts[1:]:
        if math.hypot(p[0] - cleaned[-1][0], p[1] - cleaned[-1][1]) >= min_edge_m:
            cleaned.append(p)
    if len(cleaned) >= 3 and math.hypot(cleaned[0][0] - cleaned[-1][0], cleaned[0][1] - cleaned[-1][1]) < min_edge_m:
        cleaned.pop()
    if len(cleaned) < 3:
        return []

    # Drop nearly collinear vertices iteratively if still large
    if len(cleaned) > max_verts:
        tol = min_edge_m
        while len(cleaned) > max_verts and tol < 12.0:
            next_pts: List[Tuple[float, float]] = []
            n = len(cleaned)
            for i in range(n):
                ax, az = cleaned[(i - 1) % n]
                bx, bz = cleaned[i]
                cx, cz = cleaned[(i + 1) % n]
                dx, dz = cx - ax, cz - az
                seg = math.hypot(dx, dz)
                if seg < 1e-6:
                    continue
                perp = abs((bx - ax) * dz - (bz - az) * dx) / seg
                if perp >= tol * 0.45 or len(cleaned) <= 4:
                    next_pts.append((bx, bz))
            if len(next_pts) >= 3 and len(next_pts) < len(cleaned):
                cleaned = next_pts
            else:
                # Uniform downsample preserving shape
                step = len(cleaned) / max_verts
                cleaned = [cleaned[int(i * step)] for i in range(max_verts)]
                break
            tol *= 1.5

    if len(cleaned) < 3:
        return []

    area = polygon_signed_area_xz(cleaned)
    if abs(area) < 2.0:
        return []
    # Enforce CCW in XZ (signed_area > 0)
    if area < 0.0:
        cleaned.reverse()
    return cleaned


def _point_in_tri(px: float, pz: float, ax: float, az: float, bx: float, bz: float, cx: float, cz: float) -> bool:
    c1 = (bx - ax) * (pz - az) - (bz - az) * (px - ax)
    c2 = (cx - bx) * (pz - bz) - (cz - bz) * (px - bx)
    c3 = (ax - cx) * (pz - cz) - (az - cz) * (px - cx)
    return c1 >= -1e-6 and c2 >= -1e-6 and c3 >= -1e-6


def ear_clip_xz(pts: List[Tuple[float, float]]) -> List[Tuple[int, int, int]]:
    """Ear-clip a CCW simple 2D polygon in XZ into triangle index triples."""
    n = len(pts)
    if n < 3:
        return []
    if n == 3:
        return [(0, 1, 2)]

    rem = list(range(n))
    tris: List[Tuple[int, int, int]] = []
    guard = 0
    max_guard = n * n + 10
    i = 0
    while len(rem) > 3 and guard < max_guard:
        guard += 1
        m = len(rem)
        i_prev = rem[(i - 1) % m]
        i_curr = rem[i % m]
        i_next = rem[(i + 1) % m]
        ax, az = pts[i_prev]
        bx, bz = pts[i_curr]
        cx, cz = pts[i_next]
        cross = (bx - ax) * (cz - az) - (bz - az) * (cx - ax)
        if cross > 1e-6:
            contains = False
            for j in rem:
                if j == i_prev or j == i_curr or j == i_next:
                    continue
                px, pz = pts[j]
                if _point_in_tri(px, pz, ax, az, bx, bz, cx, cz):
                    contains = True
                    break
            if not contains:
                tris.append((i_prev, i_curr, i_next))
                rem.pop(i % m)
                i = i % len(rem)
                continue
        i = (i + 1) % m

    if len(rem) == 3:
        tris.append((rem[0], rem[1], rem[2]))
    elif not tris:
        # Fallback fan for degenerate self-touching OSM polygons
        for k in range(1, n - 1):
            tris.append((0, k, k + 1))
    return tris


def point_in_poly_xz(px: float, pz: float, poly: List[Tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, zi = poly[i]
        xj, zj = poly[j]
        if ((zi > pz) != (zj > pz)) and (px < (xj - xi) * (pz - zi) / ((zj - zi) + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def simplify_line_xz(pts: List[Tuple[float, float]], min_step: float = 2.0) -> List[Tuple[float, float]]:
    if len(pts) < 2:
        return []
    out = [pts[0]]
    for p in pts[1:-1]:
        if math.hypot(p[0] - out[-1][0], p[1] - out[-1][1]) >= min_step:
            out.append(p)
    if math.hypot(pts[-1][0] - out[-1][0], pts[-1][1] - out[-1][1]) >= 0.25 or len(out) == 1:
        out.append(pts[-1])
    return out


def build_route_and_stops(
    route_geojson: dict,
    dem: DemGrid,
    osm_bridge_segments: List[Tuple[float, float, float, float]],
    road_width_grid: RoadWidthGrid,
    proj: Projection,
    rel_id: int,
) -> Tuple[List[Tuple[float, float, float, float, int, float]], List[Tuple[float, float, float, int, float, str]]]:
    rel_key = f"relation/{rel_id}"
    features = route_geojson.get("features", [])
    main_line = None
    for ft in features:
        geom = ft.get("geometry", {})
        props = ft.get("properties", {})
        if geom.get("type") == "LineString" and props.get("@id") == rel_key:
            main_line = geom.get("coordinates", [])
            break
    if not main_line or len(main_line) < 2:
        raise RuntimeError(f"Could not find LineString for {rel_key}")

    coords_2d = [(float(c[0]), float(c[1])) for c in main_line]

    # Subdivide long route segments (> 14m) and simplify >= 2.0m steps for smooth DEM slopes & fog
    simp: List[Tuple[float, float, float, float]] = []
    for idx, (lon, lat) in enumerate(coords_2d):
        x, z = proj.to_xz(lon, lat)
        if not simp:
            simp.append((lon, lat, x, z))
            continue
        plon, plat, px, pz = simp[-1]
        seg_d = math.hypot(x - px, z - pz)
        if seg_d > 14.0:
            steps_sub = int(math.ceil(seg_d / 12.0))
            for k in range(1, steps_sub):
                t = k / steps_sub
                slon = plon + t * (lon - plon)
                slat = plat + t * (lat - plat)
                sx, sz = proj.to_xz(slon, slat)
                simp.append((slon, slat, sx, sz))
            simp.append((lon, lat, x, z))
        elif idx == len(coords_2d) - 1:
            if seg_d < 0.25:
                simp[-1] = (lon, lat, x, z)
            else:
                simp.append((lon, lat, x, z))
        elif seg_d >= 2.0:
            simp.append((lon, lat, x, z))

    n = len(simp)
    raw_y = [dem.sample(lon, lat) for lon, lat, _, _ in simp]

    # Spatial check for OSM bridge segments near main route
    bridge_grid: Dict[Tuple[int, int], List[Tuple[float, float, float, float]]] = {}
    for x1, z1, x2, z2 in osm_bridge_segments:
        cx0 = int(math.floor(min(x1, x2) / 50.0))
        cx1 = int(math.floor(max(x1, x2) / 50.0))
        cz0 = int(math.floor(min(z1, z2) / 50.0))
        cz1 = int(math.floor(max(z1, z2) / 50.0))
        for cx in range(cx0, cx1 + 1):
            for cz in range(cz0, cz1 + 1):
                bridge_grid.setdefault((cx, cz), []).append((x1, z1, x2, z2))

    is_bridge = [0] * n
    for i, (_, _, x, z) in enumerate(simp):
        # Halic water crossing: DEM <= 5.0m (no natural street on 41AT is below 5m except Halic bridge)
        if raw_y[i] <= 5.0:
            is_bridge[i] = 1
            continue
        cx, cz = int(math.floor(x / 50.0)), int(math.floor(z / 50.0))
        for ix in range(cx - 1, cx + 2):
            for iz in range(cz - 1, cz + 2):
                for x1, z1, x2, z2 in bridge_grid.get((ix, iz), ()):
                    dx, dz = x2 - x1, z2 - z1
                    l2 = dx * dx + dz * dz
                    t = 0.0 if l2 < 1e-6 else max(0.0, min(1.0, ((x - x1) * dx + (z - z1) * dz) / l2))
                    if (x - (x1 + t * dx)) ** 2 + (z - (z1 + t * dz)) ** 2 <= 9.0 * 9.0:
                        is_bridge[i] = 1
                        break
                if is_bridge[i]:
                    break
            if is_bridge[i]:
                break

    # Bridge deck interpolation across contiguous bridge intervals (e.g., Halic Bridge & viaducts)
    y_out = list(raw_y)
    i = 0
    while i < n:
        if is_bridge[i]:
            j = i
            while j + 1 < n and is_bridge[j + 1]:
                j += 1
            left_idx = max(0, i - 1)
            right_idx = min(n - 1, j + 1)
            is_water_cross = min(raw_y[i : j + 1]) < 4.0
            if is_water_cross:
                # Only widen slightly to shore abutments (~15m) so Halic Bridge sits ~18-22m above water
                for k in range(max(0, i - 3), i):
                    if raw_y[k] > raw_y[left_idx]:
                        left_idx = k
                for k in range(j + 1, min(n, j + 4)):
                    if raw_y[k] > raw_y[right_idx]:
                        right_idx = k
            y_a = max(raw_y[left_idx], 18.0) if is_water_cross else raw_y[left_idx]
            y_b = max(raw_y[right_idx], 19.5) if is_water_cross else raw_y[right_idx]
            span = max(1, right_idx - left_idx)
            for k in range(left_idx + 1, right_idx):
                t = (k - left_idx) / span
                camber = 2.2 * math.sin(math.pi * t) if is_water_cross else 0.35 * math.sin(math.pi * t)
                deck_y = y_a + (y_b - y_a) * t + camber
                if deck_y > y_out[k]:
                    y_out[k] = deck_y
                    if is_water_cross or deck_y - raw_y[k] > 3.0:
                        is_bridge[k] = 1
            i = right_idx + 1
        else:
            i += 1

    # Smooth non-bridge DEM jitter lightly (2 passes)
    for _ in range(2):
        nxt = list(y_out)
        for idx in range(1, n - 1):
            if not is_bridge[idx]:
                nxt[idx] = 0.25 * y_out[idx - 1] + 0.50 * y_out[idx] + 0.25 * y_out[idx + 1]
        y_out = nxt

    cum_dists: List[float] = [0.0]
    for idx in range(1, n):
        dx = simp[idx][2] - simp[idx - 1][2]
        dz = simp[idx][3] - simp[idx - 1][3]
        cum_dists.append(cum_dists[-1] + math.hypot(dx, dz))

    raw_hw: List[float] = []
    for _, _, x, z in simp:
        rw_hit = road_width_grid.nearest(x, z, 18.0)
        hw = rw_hit[0] if rw_hit is not None else 7.2
        raw_hw.append(max(4.4, min(10.5, hw)))
    smooth_hw: List[float] = []
    for idx in range(n):
        lo = max(0, idx - 2)
        hi = min(n, idx + 3)
        smooth_hw.append(sum(raw_hw[lo:hi]) / (hi - lo))

    route_pts = [(simp[idx][2], y_out[idx], simp[idx][3], cum_dists[idx], is_bridge[idx], smooth_hw[idx]) for idx in range(n)]
    print(f"[route {rel_id}] {len(coords_2d)} raw -> {n} pts, len={cum_dists[-1]/1000.0:.2f} km, bridge_pts={sum(is_bridge)}, elev=[{min(y_out):.1f}, {max(y_out):.1f}]m, hw=[{min(smooth_hw):.1f}, {max(smooth_hw):.1f}]m")

    # Project directional stops onto this route
    ridx = RouteSpatialIndex([route_pts])
    raw_stops: List[Tuple[float, float, float, float, str]] = []
    for ft in features:
        geom = ft.get("geometry", {})
        if geom.get("type") != "Point":
            continue
        props = ft.get("properties", {})
        rels = [r.get("rel") for r in props.get("@relations", [])]
        if rel_id not in rels:
            continue
        hw = props.get("highway")
        pt = props.get("public_transport")
        if hw != "bus_stop" and pt not in ("platform", "stop_position"):
            continue
        name = str(props.get("name") or "Durak").replace("|", "-").strip()
        lon, lat = float(geom["coordinates"][0]), float(geom["coordinates"][1])
        sx, sz = proj.to_xz(lon, lat)
        hit = ridx.nearest(sx, sz, 1000.0)
        sy = hit[2] if hit else dem.sample(lon, lat)
        rdist = hit[4] if hit else 0.0
        raw_stops.append((sx, sy, sz, rdist, name))

    raw_stops.sort(key=lambda s: s[3])
    deduped: List[Tuple[float, float, float, float, str]] = []
    for sx, sy, sz, rdist, name in raw_stops:
        if any(math.hypot(sx - ex, sz - ez) < 40.0 or (name == ename and abs(rdist - edist) < 120.0) for ex, _, ez, edist, ename in deduped):
            continue
        deduped.append((sx, sy, sz, rdist, name))

    stops_out: List[Tuple[float, float, float, int, float, str]] = []
    for idx, (sx, sy, sz, rdist, name) in enumerate(deduped):
        low = name.lower()
        is_major = 1 if (idx == 0 or idx == len(deduped) - 1 or any(kw in low for kw in MAJOR_STOP_KEYWORDS)) else 0
        stops_out.append((sx, sy, sz, is_major, rdist, name))
    print(f"[stops {rel_id}] {len(stops_out)} stops ({sum(s[3] for s in stops_out)} major)")
    return route_pts, stops_out


def collect_osm_road_hints(
    proj: Projection,
) -> Tuple[List[Tuple[float, float, float, float]], RoadWidthGrid]:
    """Pre-scan geojsonseq for bridge highway segments and road widths/classes."""
    bridge_segs: List[Tuple[float, float, float, float]] = []
    width_segs: List[Tuple[float, float, float, float, float, int]] = []
    with open(OSM_GEOJSONSEQ, "r", encoding="utf-8") as f:
        for line in f:
            s = line.lstrip("\x1e").strip()
            if not s or '"highway"' not in s:
                continue
            ft = json.loads(s)
            g = ft.get("geometry", {})
            p = ft.get("properties", {})
            hw_tag = p.get("highway")
            if g.get("type") != "LineString" or hw_tag not in ROAD_CLASSES:
                continue
            if str(p.get("tunnel", "")).lower() == "yes":
                continue
            coords = g.get("coordinates", [])
            if len(coords) < 2:
                continue
            rclass, half_w = ROAD_CLASSES[hw_tag]
            raw_lanes = p.get("lanes")
            if raw_lanes:
                m = re.search(r"\d+", str(raw_lanes))
                if m:
                    lanes = max(1, min(8, int(m.group(0))))
                    half_w = max(2.6, lanes * 1.75)
            is_br = str(p.get("bridge", "")).lower() in ("yes", "viaduct", "cantilever", "suspension")
            pts_xz = [proj.to_xz(float(c[0]), float(c[1])) for c in coords]
            for k in range(len(pts_xz) - 1):
                x1, z1 = pts_xz[k]
                x2, z2 = pts_xz[k + 1]
                width_segs.append((x1, z1, x2, z2, half_w, rclass))
                if is_br:
                    bridge_segs.append((x1, z1, x2, z2))
    return bridge_segs, RoadWidthGrid(width_segs)


def iter_polygons(geom: dict) -> Iterable[List[Tuple[float, float]]]:
    gt = geom.get("type")
    coords = geom.get("coordinates", [])
    if gt == "Polygon" and coords:
        yield [(float(c[0]), float(c[1])) for c in coords[0]]
    elif gt == "MultiPolygon":
        for poly in coords:
            if poly and poly[0]:
                yield [(float(c[0]), float(c[1])) for c in poly[0]]


def main() -> None:
    t0 = time.time()
    print("[pipeline] Loading COP30 DEM...")
    dem = DemGrid(DEM_ASC)

    with open(ROUTE_GEOJSON, "r", encoding="utf-8") as f:
        route_geojson = json.load(f)

    # First get origin projection anchored at FWD_REL_ID start
    fwd_key = f"relation/{FWD_REL_ID}"
    origin_lon, origin_lat = 28.999, 41.116
    for ft in route_geojson.get("features", []):
        g = ft.get("geometry", {})
        if g.get("type") == "LineString" and ft.get("properties", {}).get("@id") == fwd_key:
            origin_lon, origin_lat = float(g["coordinates"][0][0]), float(g["coordinates"][0][1])
            break
    proj = Projection(origin_lon, origin_lat)

    bridge_segs, road_width_grid = collect_osm_road_hints(proj)
    route_fwd, stops_fwd = build_route_and_stops(route_geojson, dem, bridge_segs, road_width_grid, proj, FWD_REL_ID)
    route_rev, stops_rev = build_route_and_stops(route_geojson, dem, bridge_segs, road_width_grid, proj, REV_REL_ID)
    ridx = RouteSpatialIndex([route_fwd, route_rev])

    # Accumulators
    poly_buildings: List[Tuple[float, float, float, float, float, int, int, List[Tuple[float, float]], List[Tuple[int, int, int]]]] = []
    legacy_buildings: List[Tuple[str, float, float, float, float, float, float, int]] = []
    side_roads: List[Tuple[float, float, float, float, float, float, float, int, int]] = []
    water_polys_xz: List[Tuple[List[Tuple[float, float]], float]] = []
    water_tris: List[Tuple[float, float, float, float, float, float, float]] = []
    park_polys_xz: List[Tuple[List[Tuple[float, float]], int, bool]] = []
    park_tris: List[Tuple[float, float, float, float, float, float, float, float, float, int]] = []

    raw_tl: List[Tuple[float, float, float, float, float]] = []
    raw_cw: List[Tuple[float, float, float, float]] = []
    trees: List[Tuple[float, float, float, float, int]] = []
    walls: List[Tuple[float, float, float, float, float, float, float]] = []
    overpass_count = 0

    print("[pipeline] Streaming OSM geojsonseq...")
    with open(OSM_GEOJSONSEQ, "r", encoding="utf-8") as f:
        for line in f:
            s = line.lstrip("\x1e").strip()
            if not s:
                continue
            ft = json.loads(s)
            geom = ft.get("geometry", {})
            props = ft.get("properties", {})
            gt = geom.get("type")

            # 1. Buildings & 3D building:part (Polygon / MultiPolygon)
            has_building = "building" in props
            has_bpart = "building:part" in props and ("height" in props or "building:levels" in props)
            if (has_building or has_bpart) and gt in ("Polygon", "MultiPolygon"):
                btype = str(props.get("building", "")).lower()
                bpart = str(props.get("building:part", "")).lower()
                amenity = str(props.get("amenity", "")).lower()
                religion = str(props.get("religion", "")).lower()
                name_norm = norm_tr(str(props.get("name") or ""))
                profile = match_landmark_profile(name_norm)
                profile_h = profile[0] if profile is not None else None
                forced_kind = profile[1] if profile is not None else None

                is_church = (
                    btype == "church"
                    or religion in ("christian", "jewish")
                    or any(kw in name_norm for kw in ("kilise", "church", "sinagog", "synagogue", "katedral", "basilica"))
                )
                is_mosque = (not is_church) and (
                    btype == "mosque"
                    or bpart == "mosque"
                    or religion == "muslim"
                    or amenity == "place_of_worship"
                    or "cami" in name_norm
                    or forced_kind == 1
                )
                key = str(props.get("@id") or props.get("osm_id") or f"b_{len(poly_buildings)}")
                height = parse_height(props, is_mosque, key, profile_h=profile_h)

                if not has_building and has_bpart:
                    raw_mh = props.get("min_height")
                    min_h = 0.0
                    if raw_mh is not None:
                        m_mh = re.search(r"[-+]?\d+(?:\.\d+)?", str(raw_mh).replace(",", "."))
                        if m_mh:
                            min_h = float(m_mh.group(0))
                    if min_h > 6.0 and height < 24.0:
                        continue
                    max_r = 650.0 if height >= 40.0 else 260.0
                else:
                    max_r = 720.0 if height >= 40.0 else 320.0

                for ring_ll in iter_polygons(geom):
                    if len(ring_ll) < 3:
                        continue
                    # Quick centroid check
                    clon = sum(p[0] for p in ring_ll) / len(ring_ll)
                    clat = sum(p[1] for p in ring_ll) / len(ring_ll)
                    cx, cz = proj.to_xz(clon, clat)
                    hit = ridx.nearest(cx, cz, max_r)
                    if hit is None:
                        continue
                    local_hw = ridx.nearest_hw(cx, cz, 40.0)
                    if hit[0] < max(6.2, local_hw + 1.2):
                        continue  # On 41AT asphalt

                    ring_xz = [proj.to_xz(lon, lat) for lon, lat in ring_ll]
                    ring_xz = simplify_ring_xz(ring_xz, min_edge_m=0.65, max_verts=22)
                    if len(ring_xz) < 3:
                        continue

                    # Ensure no building vertex sits on the road centerline
                    vx_min_clear = max(5.5, local_hw + 0.5)
                    min_vx_dist = min((ridx.nearest(vx, vz, 14.0)[0] if ridx.nearest(vx, vz, 14.0) else 99.0) for vx, vz in ring_xz)
                    if min_vx_dist < vx_min_clear:
                        continue

                    tris = ear_clip_xz(ring_xz)
                    if not tris:
                        continue

                    # Base Y = min DEM across vertices + centroid so hillside buildings never float
                    dem_ys = [dem.sample(*proj.to_lonlat(vx, vz)) for vx, vz in ring_xz]
                    dem_ys.append(dem.sample(clon, clat))
                    base_y = min(dem_ys)
                    radius = max(math.hypot(vx - cx, vz - cz) for vx, vz in ring_xz)

                    is_historic = (
                        bool(props.get("historic"))
                        or is_church
                        or any(kw in name_norm for kw in ("sur", "kale", "kisla", "muze", "museum"))
                    )
                    is_tower_name = any(kw in name_norm for kw in ("tower", "plaza", "kule", "residence", "center", "signature"))
                    is_concrete_override = (
                        btype in ("hospital", "university", "school", "apartments", "residential") and not is_tower_name
                    )
                    is_commercial = (
                        btype in ("commercial", "office", "retail", "mall", "hospital", "university", "school", "college", "public", "civic", "transportation")
                        or bpart in ("commercial", "office", "retail", "hospital", "university")
                        or amenity in ("hospital", "clinic", "university", "school", "college", "townhall", "police", "library", "public_building", "marketplace", "bank")
                        or "shop" in props
                        or "office" in props
                    )

                    if forced_kind is not None:
                        kind = forced_kind
                    elif is_mosque:
                        kind = 1
                    elif is_historic:
                        kind = 4
                    elif height >= 42.0 and not is_concrete_override:
                        kind = 2
                    elif is_commercial:
                        kind = 3
                    else:
                        kind = 0

                    color_idx = parse_building_color(props, kind, key)
                    poly_buildings.append((cx, base_y, cz, radius, height, kind, color_idx, ring_xz, tris))

                    min_x = min(vx for vx, _ in ring_xz)
                    max_x = max(vx for vx, _ in ring_xz)
                    min_z = min(vz for _, vz in ring_xz)
                    max_z = max(vz for _, vz in ring_xz)
                    legacy_buildings.append(
                        ("mosque" if kind == 1 else "apartman", cx, base_y, cz, max(4.0, max_x - min_x), height, max(4.0, max_z - min_z), color_idx % 4)
                    )
                continue

            # 2. Side Roads, Viaducts & Pedestrian Overpasses (Üst Geçitler)
            hw = props.get("highway")
            if hw in ROAD_CLASSES and gt == "LineString":
                if str(props.get("tunnel", "")).lower() == "yes":
                    continue
                try:
                    layer = int(str(props.get("layer", "0")).split(";")[0])
                except ValueError:
                    layer = 0
                if layer < 0:
                    continue

                coords = geom.get("coordinates", [])
                if len(coords) < 2:
                    continue
                pts_xz = [proj.to_xz(float(c[0]), float(c[1])) for c in coords]
                pts_xz = simplify_line_xz(pts_xz, min_step=2.5)
                if len(pts_xz) < 2:
                    continue

                # Quick distance filter
                mid_x, mid_z = pts_xz[len(pts_xz) // 2]
                if ridx.nearest(mid_x, mid_z, 340.0) is None and ridx.nearest(pts_xz[0][0], pts_xz[0][1], 300.0) is None:
                    continue

                rclass, half_w = ROAD_CLASSES[hw]
                # Refine half_width from lanes if present
                raw_lanes = props.get("lanes")
                if raw_lanes:
                    m = re.search(r"\d+", str(raw_lanes))
                    if m:
                        lanes = max(1, min(8, int(m.group(0))))
                        half_w = max(2.4, lanes * 1.75)

                is_br = 1 if str(props.get("bridge", "")).lower() in ("yes", "viaduct", "cantilever", "suspension") else 0
                ys = []
                for px, pz in pts_xz:
                    dy = dem.sample(*proj.to_lonlat(px, pz))
                    if is_br:
                        ys.append(dy)
                    else:
                        rh = ridx.nearest(px, pz, 14.0)
                        if rh is not None and rh[5] == 0:
                            ys.append(min(dy, rh[2] - 0.05))
                        else:
                            ys.append(dy + 0.18)
                if is_br:
                    y0 = max(ys[0], 14.0 if min(ys) < 3.0 else ys[0] + max(0, layer) * 3.5)
                    y1 = max(ys[-1], 14.0 if min(ys) < 3.0 else ys[-1] + max(0, layer) * 3.5)
                    n_p = len(pts_xz)
                    ys = [y0 + (y1 - y0) * (k / (n_p - 1)) for k in range(n_p)]

                for k in range(len(pts_xz) - 1):
                    x1, z1 = pts_xz[k]
                    x2, z2 = pts_xz[k + 1]
                    y1, y2 = ys[k], ys[k + 1]
                    mx, mz = 0.5 * (x1 + x2), 0.5 * (z1 + z2)
                    h_mid = ridx.nearest(mx, mz, 260.0)
                    if h_mid is None:
                        continue
                    # Skip segments that overlap the main 41AT ribbon
                    h_a = ridx.nearest(x1, z1, 12.0)
                    h_b = ridx.nearest(x2, z2, 12.0)
                    if h_mid[0] < 7.5 and h_a is not None and h_a[0] < 7.5 and h_b is not None and h_b[0] < 7.5:
                        continue
                    side_roads.append((x1, y1, z1, x2, y2, z2, half_w, rclass, is_br))
                continue

            if hw in ("footway", "pedestrian", "steps", "path") and str(props.get("bridge", "")).lower() in ("yes", "viaduct") and gt == "LineString":
                coords = geom.get("coordinates", [])
                if len(coords) < 2:
                    continue
                pts_xz = [proj.to_xz(float(c[0]), float(c[1])) for c in coords]
                pts_xz = simplify_line_xz(pts_xz, min_step=1.8)
                if len(pts_xz) < 2:
                    continue
                mid_x, mid_z = pts_xz[len(pts_xz) // 2]
                if ridx.nearest(mid_x, mid_z, 160.0) is None and ridx.nearest(pts_xz[0][0], pts_xz[0][1], 160.0) is None:
                    continue
                ys = []
                for px, pz in pts_xz:
                    dy = dem.sample(*proj.to_lonlat(px, pz))
                    rh = ridx.nearest(px, pz, 22.0)
                    if rh is not None:
                        ys.append(max(dy + 5.6, rh[2] + 5.6))
                    else:
                        ys.append(dy + 5.4)
                for k in range(len(pts_xz) - 1):
                    x1, z1 = pts_xz[k]
                    x2, z2 = pts_xz[k + 1]
                    mx, mz = 0.5 * (x1 + x2), 0.5 * (z1 + z2)
                    if ridx.nearest(mx, mz, 160.0) is None:
                        continue
                    side_roads.append((x1, ys[k], z1, x2, ys[k + 1], z2, 1.8, 3, 1))
                    overpass_count += 1
                continue

            # 3. Water (Halic Bay, Streams, Ponds)
            nat = props.get("natural")
            ww = props.get("waterway")
            if (nat in ("water", "bay", "strait") or ww == "riverbank") and gt in ("Polygon", "MultiPolygon"):
                is_sea = nat in ("bay", "strait") or "haliç" in str(props.get("name", "")).lower()
                for ring_ll in iter_polygons(geom):
                    if len(ring_ll) < 3:
                        continue
                    ring_xz = [proj.to_xz(lon, lat) for lon, lat in ring_ll]
                    ring_xz = simplify_ring_xz(ring_xz, min_edge_m=3.0, max_verts=180)
                    if len(ring_xz) < 3:
                        continue
                    # Check proximity of any vertex or bbox
                    min_x, max_x = min(p[0] for p in ring_xz), max(p[0] for p in ring_xz)
                    min_z, max_z = min(p[1] for p in ring_xz), max(p[1] for p in ring_xz)
                    cx, cz = 0.5 * (min_x + max_x), 0.5 * (min_z + max_z)
                    diag = 0.5 * math.hypot(max_x - min_x, max_z - min_z)
                    if ridx.nearest(cx, cz, 850.0 + diag) is None:
                        continue
                    tris = ear_clip_xz(ring_xz)
                    if not tris:
                        continue
                    wy = 0.0 if is_sea else max(0.0, min(dem.sample(*proj.to_lonlat(px, pz)) for px, pz in ring_xz[:8]) - 0.15)
                    water_polys_xz.append((ring_xz, wy))
                    for a, b, c in tris:
                        ax, az = ring_xz[a]
                        bx, bz = ring_xz[b]
                        cxp, czp = ring_xz[c]
                        tcx, tcz = (ax + bx + cxp) / 3.0, (az + bz + czp) / 3.0
                        if ridx.nearest(tcx, tcz, 820.0) is not None:
                            water_tris.append((ax, az, bx, bz, cxp, czp, wy))
                continue

            # 4. Parks / Forests / Cemeteries / Green areas
            lu = props.get("landuse")
            le = props.get("leisure")
            if (le in ("park", "garden", "pitch") or lu in ("forest", "grass", "meadow", "cemetery", "recreation_ground", "village_green")) and gt in ("Polygon", "MultiPolygon"):
                pkind = 1 if lu == "forest" else (2 if lu == "cemetery" else 0)
                for ring_ll in iter_polygons(geom):
                    if len(ring_ll) < 3:
                        continue
                    ring_xz = [proj.to_xz(lon, lat) for lon, lat in ring_ll]
                    ring_xz = simplify_ring_xz(ring_xz, min_edge_m=2.5, max_verts=48)
                    if len(ring_xz) < 3:
                        continue
                    min_x, max_x = min(p[0] for p in ring_xz), max(p[0] for p in ring_xz)
                    min_z, max_z = min(p[1] for p in ring_xz), max(p[1] for p in ring_xz)
                    cx, cz = 0.5 * (min_x + max_x), 0.5 * (min_z + max_z)
                    diag = 0.5 * math.hypot(max_x - min_x, max_z - min_z)
                    if ridx.nearest(cx, cz, 460.0 + diag) is None:
                        continue
                    tris = ear_clip_xz(ring_xz)
                    if not tris:
                        continue
                    park_polys_xz.append((ring_xz, pkind, le == "pitch"))
                    ys = []
                    for vx, vz in ring_xz:
                        vy = dem.sample(*proj.to_lonlat(vx, vz)) + 0.06
                        rh = ridx.nearest(vx, vz, 22.0)
                        if rh is not None and rh[5] == 0:
                            vy = min(vy, rh[2] - 0.35)
                        ys.append(vy)
                    for a, b, c in tris:
                        ax, az = ring_xz[a]
                        bx, bz = ring_xz[b]
                        cxp, czp = ring_xz[c]
                        tcx, tcz = (ax + bx + cxp) / 3.0, (az + bz + czp) / 3.0
                        if ridx.nearest(tcx, tcz, 450.0) is not None:
                            park_tris.append((ax, ys[a], az, bx, ys[b], bz, cxp, ys[c], czp, pkind))
                continue

            # 5. Props: Traffic Signals, Crosswalks, Trees, Historic City Walls
            if gt == "Point":
                lon, lat = float(geom["coordinates"][0]), float(geom["coordinates"][1])
                px, pz = proj.to_xz(lon, lat)
                if hw == "traffic_signals":
                    hit = ridx.nearest(px, pz, 18.0)
                    if hit is not None and hit[5] == 0:
                        raw_tl.append((px, hit[2], pz, hit[4], float(len(raw_tl) % 4) * 7.0))
                elif hw == "crossing":
                    hit = ridx.nearest(px, pz, 14.0)
                    if hit is not None and hit[5] == 0:
                        raw_cw.append((hit[1], hit[2], hit[3], hit[4]))
                elif nat == "tree":
                    hit = ridx.nearest(px, pz, 110.0)
                    if hit is not None and hit[0] > ridx.nearest_hw(px, pz, 25.0) + 2.2:
                        ty = dem.sample(lon, lat)
                        h = 6.5 + (len(trees) % 5) * 1.1
                        trees.append((px, ty, pz, h, len(trees) % 3))

            if nat == "tree_row" and gt == "LineString":
                coords = geom.get("coordinates", [])
                if len(coords) >= 2:
                    pts_xz = [proj.to_xz(float(c[0]), float(c[1])) for c in coords]
                    mid_x, mid_z = pts_xz[len(pts_xz) // 2]
                    if ridx.nearest(mid_x, mid_z, 180.0) is not None or ridx.nearest(pts_xz[0][0], pts_xz[0][1], 180.0) is not None:
                        for k in range(len(pts_xz) - 1):
                            ax, az = pts_xz[k]
                            bx, bz = pts_xz[k + 1]
                            seg_len = math.hypot(bx - ax, bz - az)
                            steps_tr = max(1, int(seg_len / 9.0))
                            for st_i in range(steps_tr):
                                t = st_i / steps_tr
                                px = ax + t * (bx - ax)
                                pz = az + t * (bz - az)
                                hit = ridx.nearest(px, pz, 130.0)
                                if hit is not None and hit[0] > ridx.nearest_hw(px, pz, 25.0) + 2.5:
                                    ty = dem.sample(*proj.to_lonlat(px, pz))
                                    h = 6.8 + (len(trees) % 4) * 1.1
                                    trees.append((px, ty, pz, h, len(trees) % 2))

            if (props.get("historic") == "city_walls" or props.get("barrier") == "city_wall") and gt in ("LineString", "Polygon", "MultiPolygon"):
                lines_ll: List[List[Tuple[float, float]]] = []
                if gt == "LineString":
                    lines_ll.append([(float(c[0]), float(c[1])) for c in geom.get("coordinates", [])])
                else:
                    lines_ll.extend(iter_polygons(geom))
                for l_ll in lines_ll:
                    l_xz = simplify_line_xz([proj.to_xz(lo, la) for lo, la in l_ll], min_step=2.5)
                    for k in range(len(l_xz) - 1):
                        x1, z1 = l_xz[k]
                        x2, z2 = l_xz[k + 1]
                        if ridx.nearest(0.5 * (x1 + x2), 0.5 * (z1 + z2), 450.0) is not None:
                            y1 = dem.sample(*proj.to_lonlat(x1, z1))
                            y2 = dem.sample(*proj.to_lonlat(x2, z2))
                            walls.append((x1, y1, z1, x2, y2, z2, 11.5))

    # Scatter trees inside park / forest / cemetery polygons near route (excluding sports pitches)
    bld_grid: Dict[Tuple[int, int], List[Tuple[float, float, float]]] = {}
    for b_cx, _, b_cz, b_rad, *_ in poly_buildings:
        bld_grid.setdefault((int(math.floor(b_cx / 25.0)), int(math.floor(b_cz / 25.0))), []).append((b_cx, b_cz, b_rad))

    tree_grid: Dict[Tuple[int, int], List[Tuple[float, float]]] = {}
    for t_x, _, t_z, _, _ in trees:
        tree_grid.setdefault((int(math.floor(t_x / 10.0)), int(math.floor(t_z / 10.0))), []).append((t_x, t_z))

    park_trees_added = 0
    max_park_trees = 3200
    for ring_xz, pkind, is_pitch in park_polys_xz:
        if is_pitch or park_trees_added >= max_park_trees:
            continue
        min_x = min(p[0] for p in ring_xz)
        max_x = max(p[0] for p in ring_xz)
        min_z = min(p[1] for p in ring_xz)
        max_z = max(p[1] for p in ring_xz)
        spacing = 14.0 if pkind in (1, 2) else 20.0
        gx0 = math.floor(min_x / spacing) * spacing + 0.5 * spacing
        gz0 = math.floor(min_z / spacing) * spacing + 0.5 * spacing
        nx_p = max(1, int((max_x - gx0) / spacing) + 1)
        nz_p = max(1, int((max_z - gz0) / spacing) + 1)
        for ix_p in range(nx_p):
            tx_base = gx0 + ix_p * spacing
            for iz_p in range(nz_p):
                if park_trees_added >= max_park_trees:
                    break
                tz_base = gz0 + iz_p * spacing
                tkey = f"{int(tx_base)}_{int(tz_base)}"
                tx = tx_base + det_range(tkey, "jx", -spacing * 0.25, spacing * 0.25)
                tz = tz_base + det_range(tkey, "jz", -spacing * 0.25, spacing * 0.25)
                if not point_in_poly_xz(tx, tz, ring_xz):
                    continue
                hit = ridx.nearest(tx, tz, 180.0)
                if hit is None:
                    continue
                local_hw = ridx.nearest_hw(tx, tz, 30.0)
                if hit[0] <= local_hw + 2.8:
                    continue
                # Building clearance check
                bx_cell = int(math.floor(tx / 25.0))
                bz_cell = int(math.floor(tz / 25.0))
                near_bld = False
                for bix in range(bx_cell - 1, bx_cell + 2):
                    for biz in range(bz_cell - 1, bz_cell + 2):
                        for b_cx, b_cz, b_rad in bld_grid.get((bix, biz), ()):
                            if math.hypot(tx - b_cx, tz - b_cz) < b_rad + 2.5:
                                near_bld = True
                                break
                        if near_bld:
                            break
                    if near_bld:
                        break
                if near_bld:
                    continue
                # Avoid overlapping existing OSM trees
                tx_cell = int(math.floor(tx / 10.0))
                tz_cell = int(math.floor(tz / 10.0))
                near_tr = False
                for tix in range(tx_cell - 1, tx_cell + 2):
                    for tiz in range(tz_cell - 1, tz_cell + 2):
                        for ex, ez in tree_grid.get((tix, tiz), ()):
                            if (tx - ex) ** 2 + (tz - ez) ** 2 < 25.0:
                                near_tr = True
                                break
                        if near_tr:
                            break
                    if near_tr:
                        break
                if near_tr:
                    continue

                ty = dem.sample(*proj.to_lonlat(tx, tz))
                var = 2 if pkind == 2 else int(det_range(tkey, "tv", 0.0, 1.999))
                h = det_range(tkey, "th", 7.2, 12.0) if pkind == 2 else det_range(tkey, "th", 6.2, 10.5)
                trees.append((tx, ty, tz, h, var))
                tree_grid.setdefault((tx_cell, tz_cell), []).append((tx, tz))
                park_trees_added += 1

    # Emit real HighwayGantries (GN) on major arterial/highway segments away from stops
    all_stops_xz = [(s[0], s[2]) for s in stops_fwd] + [(s[0], s[2]) for s in stops_rev]
    gantries: List[Tuple[float, float, float, float, int]] = []
    next_gantry = 520.0
    for i in range(len(route_fwd) - 1):
        p0 = route_fwd[i]
        p1 = route_fwd[i + 1]
        if p0[4] or p1[4] or p0[3] < next_gantry:
            continue
        rw_hit = road_width_grid.nearest(p0[0], p0[2], 18.0)
        if rw_hit is None or rw_hit[1] > 1:
            continue
        if any((p0[0] - sx) ** 2 + (p0[2] - sz) ** 2 < 45.0 * 45.0 for sx, sz in all_stops_xz):
            continue
        dx = p1[0] - p0[0]
        dz = p1[2] - p0[2]
        if math.hypot(dx, dz) < 0.5:
            continue
        yaw = math.degrees(math.atan2(dx, dz))
        gantries.append((p0[0], p0[1], p0[2], yaw, len(gantries) % 2))
        next_gantry = p0[3] + 800.0

    # Emit real FlagPoles (FL) at civic / campus / memorial stops
    flag_kws = (
        "ataturk meydani",
        "maslak",
        "mecidiyekoy",
        "edirnekapi",
        "topkapi panorama",
        "davutpasa kampusu",
        "yildiz teknik",
    )
    flags: List[Tuple[float, float, float, float]] = []
    for sx, sy, sz, _, rdist, name in stops_fwd + stops_rev:
        n_norm = norm_tr(name)
        if not any(kw in n_norm for kw in flag_kws):
            continue
        if any((sx - fx) ** 2 + (sz - fz) ** 2 < 90.0 * 90.0 for fx, _, fz, _ in flags):
            continue
        yaw_deg = ridx.nearest_yaw(sx, sz, 45.0)
        yaw_rad = math.radians(yaw_deg)
        fx_dir, fz_dir = math.sin(yaw_rad), math.cos(yaw_rad)
        rx, rz = -fz_dir, fx_dir
        local_hw = ridx.nearest_hw(sx, sz, 40.0)
        off = local_hw + 4.2
        flags.append((sx + rx * off, sy + 0.16, sz + rz * off, 12.5))

    # Deduplicate traffic lights & crosswalks and orient along nearest route direction
    raw_tl.sort(key=lambda t: t[3])
    tlights: List[Tuple[float, float, float, float, float, float]] = []
    for px, py, pz, rdist, phase in raw_tl:
        if any(math.hypot(px - ex, pz - ez) < 42.0 for ex, _, ez, _, _, _ in tlights):
            continue
        yaw = ridx.nearest_yaw(px, pz, 30.0)
        tlights.append((px, py, pz, yaw, rdist, phase))

    raw_cw.sort(key=lambda c: c[3])
    crosswalks: List[Tuple[float, float, float, float]] = []
    for cx, cy, cz, rdist in raw_cw:
        if any(math.hypot(cx - ex, cz - ez) < 32.0 for ex, _, ez, _ in crosswalks):
            continue
        crosswalks.append((cx, cy, cz, ridx.nearest_yaw(cx, cz, 30.0)))

    # 6. Build 25m DEM terrain grid around both route directions (520m corridor)
    print("[pipeline] Generating 25m COP30 terrain mesh...")
    step = 25.0
    xs_all = [p[0] for p in route_fwd] + [p[0] for p in route_rev]
    zs_all = [p[2] for p in route_fwd] + [p[2] for p in route_rev]
    gx_min = math.floor((min(xs_all) - 520.0) / step) * step
    gx_max = math.ceil((max(xs_all) + 520.0) / step) * step
    gz_min = math.floor((min(zs_all) - 520.0) / step) * step
    gz_max = math.ceil((max(zs_all) + 520.0) / step) * step

    # Pre-index water and park polygons by AABB for fast terrain cell classification
    water_aabbs = [
        (min(p[0] for p in poly), max(p[0] for p in poly), min(p[1] for p in poly), max(p[1] for p in poly), poly)
        for poly, _ in water_polys_xz
    ]
    park_aabbs = [
        (min(p[0] for p in poly), max(p[0] for p in poly), min(p[1] for p in poly), max(p[1] for p in poly), poly)
        for poly, _, _ in park_polys_xz
    ]

    sroad_grid: Dict[Tuple[int, int], List[Tuple[float, float, float, float, float, float]]] = {}
    for x1, y1, z1, x2, y2, z2, _, _, br in side_roads:
        if br:
            continue
        cx0 = int(math.floor(min(x1, x2) / 50.0))
        cx1 = int(math.floor(max(x1, x2) / 50.0))
        cz0 = int(math.floor(min(z1, z2) / 50.0))
        cz1 = int(math.floor(max(z1, z2) / 50.0))
        for scx in range(cx0, cx1 + 1):
            for scz in range(cz0, cz1 + 1):
                sroad_grid.setdefault((scx, scz), []).append((x1, y1, z1, x2, y2, z2))

    def sample_terrain_y(gx: float, gz: float) -> float:
        lon, lat = proj.to_lonlat(gx, gz)
        gy = dem.sample(lon, lat)
        # Keep 25m terrain grid corners cleanly below non-bridge 41AT roadway
        rh = ridx.nearest(gx, gz, 28.0)
        if rh is not None and rh[5] == 0:
            gy = min(gy, rh[2] - 0.65)
        else:
            scx, scz = int(math.floor(gx / 50.0)), int(math.floor(gz / 50.0))
            best_d2 = 16.0 * 16.0
            sr_y: Optional[float] = None
            for ix in range(scx - 1, scx + 2):
                for iz in range(scz - 1, scz + 2):
                    for x1, y1, z1, x2, y2, z2 in sroad_grid.get((ix, iz), ()):
                        dx, dz = x2 - x1, z2 - z1
                        l2 = dx * dx + dz * dz
                        t = 0.0 if l2 < 1e-6 else max(0.0, min(1.0, ((gx - x1) * dx + (gz - z1) * dz) / l2))
                        d2 = (gx - (x1 + t * dx)) ** 2 + (gz - (z1 + t * dz)) ** 2
                        if d2 < best_d2:
                            best_d2 = d2
                            sr_y = y1 + t * (y2 - y1)
            if sr_y is not None:
                gy = min(gy, sr_y - 0.35)
        # Lower terrain under Halic water
        if gy <= 0.15:
            return -0.35
        return gy

    nx = int(round((gx_max - gx_min) / step))
    nz = int(round((gz_max - gz_min) / step))
    # Cache vertex heights for active cells only
    vcache: Dict[Tuple[int, int], float] = {}
    terrain_cells: List[Tuple[float, float, float, float, float, float, float, float, int]] = []

    for ix in range(nx):
        x0 = gx_min + ix * step
        x1 = x0 + step
        cx = x0 + 0.5 * step
        for iz in range(nz):
            z0 = gz_min + iz * step
            z1 = z0 + step
            cz = z0 + 0.5 * step
            if ridx.nearest(cx, cz, 520.0) is None:
                continue

            for vx_i, vz_i, vx, vz in ((ix, iz, x0, z0), (ix + 1, iz, x1, z0), (ix + 1, iz + 1, x1, z1), (ix, iz + 1, x0, z1)):
                if (vx_i, vz_i) not in vcache:
                    vcache[(vx_i, vz_i)] = sample_terrain_y(vx, vz)

            y00 = vcache[(ix, iz)]
            y10 = vcache[(ix + 1, iz)]
            y11 = vcache[(ix + 1, iz + 1)]
            y01 = vcache[(ix, iz + 1)]

            land_type = 0
            if max(y00, y10, y11, y01) <= 0.05:
                land_type = 2
            else:
                for ax0, ax1, az0, az1, poly in water_aabbs:
                    if ax0 <= cx <= ax1 and az0 <= cz <= az1 and point_in_poly_xz(cx, cz, poly):
                        land_type = 2
                        break
                if land_type == 0:
                    for ax0, ax1, az0, az1, poly in park_aabbs:
                        if ax0 <= cx <= ax1 and az0 <= cz <= az1 and point_in_poly_xz(cx, cz, poly):
                            land_type = 1
                            break

            terrain_cells.append((x0, z0, x1, z1, y00, y10, y11, y01, land_type))

    # Write all output .dat files
    print("[pipeline] Writing .dat files...")
    with open(DATA_DIR / "route3d.dat", "w", encoding="utf-8") as f:
        f.write("# x y z is_bridge half_width\n")
        for x, y, z, _, is_br, hw in route_fwd:
            f.write(f"{x:.2f} {y:.2f} {z:.2f} {is_br} {hw:.2f}\n")

    with open(DATA_DIR / "stops3d.dat", "w", encoding="utf-8") as f:
        f.write("# x|y|z|is_major|route_dist_m|name\n")
        for sx, sy, sz, is_major, rdist, name in stops_fwd:
            f.write(f"{sx:.2f}|{sy:.2f}|{sz:.2f}|{is_major}|{rdist:.2f}|{name}\n")

    with open(DATA_DIR / "route3d_ytu_ayazaga.dat", "w", encoding="utf-8") as f:
        f.write("# x y z is_bridge half_width\n")
        for x, y, z, _, is_br, hw in route_rev:
            f.write(f"{x:.2f} {y:.2f} {z:.2f} {is_br} {hw:.2f}\n")

    with open(DATA_DIR / "stops3d_ytu_ayazaga.dat", "w", encoding="utf-8") as f:
        f.write("# x|y|z|is_major|route_dist_m|name\n")
        for sx, sy, sz, is_major, rdist, name in stops_rev:
            f.write(f"{sx:.2f}|{sy:.2f}|{sz:.2f}|{is_major}|{rdist:.2f}|{name}\n")

    with open(DATA_DIR / "buildings3d.dat", "w", encoding="utf-8") as f:
        f.write("# kind x y z width height depth color_idx\n")
        for kind, bx, by, bz, w, h, d, cidx in legacy_buildings:
            f.write(f"{kind} {bx:.2f} {by:.2f} {bz:.2f} {w:.2f} {h:.2f} {d:.2f} {cidx}\n")

    with open(DATA_DIR / "buildings_poly.dat", "w", encoding="utf-8") as f:
        f.write("# B cx base_y cz radius height kind color_idx n_verts n_tris\n")
        for cx, by, cz, rad, h, kind, cidx, ring_xz, tris in poly_buildings:
            f.write(f"B {cx:.2f} {by:.2f} {cz:.2f} {rad:.2f} {h:.2f} {kind} {cidx} {len(ring_xz)} {len(tris)}\n")
            v_str = " ".join(f"{vx:.2f} {vz:.2f}" for vx, vz in ring_xz)
            t_str = " ".join(f"{a} {b} {c}" for a, b, c in tris)
            f.write(f"V {v_str}\n")
            f.write(f"T {t_str}\n")

    with open(DATA_DIR / "roads3d.dat", "w", encoding="utf-8") as f:
        f.write("# x1 y1 z1 x2 y2 z2 half_width road_class is_bridge\n")
        for x1, y1, z1, x2, y2, z2, hw, rc, br in side_roads:
            f.write(f"{x1:.2f} {y1:.2f} {z1:.2f} {x2:.2f} {y2:.2f} {z2:.2f} {hw:.2f} {rc} {br}\n")

    with open(DATA_DIR / "terrain_grid.dat", "w", encoding="utf-8") as f:
        f.write("# x0 z0 x1 z1 y00 y10 y11 y01 land_type\n")
        for x0, z0, x1, z1, y00, y10, y11, y01, lt in terrain_cells:
            f.write(f"{x0:.2f} {z0:.2f} {x1:.2f} {z1:.2f} {y00:.2f} {y10:.2f} {y11:.2f} {y01:.2f} {lt}\n")

    with open(DATA_DIR / "water_poly.dat", "w", encoding="utf-8") as f:
        f.write("# x1 z1 x2 z2 x3 z3 water_y\n")
        for x1, z1, x2, z2, x3, z3, wy in water_tris:
            f.write(f"{x1:.2f} {z1:.2f} {x2:.2f} {z2:.2f} {x3:.2f} {z3:.2f} {wy:.2f}\n")

    with open(DATA_DIR / "parks_poly.dat", "w", encoding="utf-8") as f:
        f.write("# x1 y1 z1 x2 y2 z2 x3 y3 z3 kind\n")
        for x1, y1, z1, x2, y2, z2, x3, y3, z3, pk in park_tris:
            f.write(f"{x1:.2f} {y1:.2f} {z1:.2f} {x2:.2f} {y2:.2f} {z2:.2f} {x3:.2f} {y3:.2f} {z3:.2f} {pk}\n")

    with open(DATA_DIR / "osm_props.dat", "w", encoding="utf-8") as f:
        f.write("# TL x y z yaw_deg route_dist phase_offset | CW x y z yaw_deg | TR x y z h var | WL x1 y1 z1 x2 y2 z2 h | GN x y z yaw_deg variant | FL x y z h\n")
        for x, y, z, yaw, rd, ph in tlights:
            f.write(f"TL {x:.2f} {y:.2f} {z:.2f} {yaw:.2f} {rd:.2f} {ph:.2f}\n")
        for x, y, z, yaw in crosswalks:
            f.write(f"CW {x:.2f} {y:.2f} {z:.2f} {yaw:.2f}\n")
        for x, y, z, h, var in trees:
            f.write(f"TR {x:.2f} {y:.2f} {z:.2f} {h:.2f} {var}\n")
        for x1, y1, z1, x2, y2, z2, h in walls:
            f.write(f"WL {x1:.2f} {y1:.2f} {z1:.2f} {x2:.2f} {y2:.2f} {z2:.2f} {h:.2f}\n")
        for x, y, z, yaw, var in gantries:
            f.write(f"GN {x:.2f} {y:.2f} {z:.2f} {yaw:.2f} {var}\n")
        for x, y, z, h in flags:
            f.write(f"FL {x:.2f} {y:.2f} {z:.2f} {h:.2f}\n")

    dt = time.time() - t0
    print(f"[done in {dt:.1f}s]")

    overrides_path = DATA_DIR / "studio_overrides.json"
    if overrides_path.exists():
        from studio_overrides import apply_overrides_to_data_dir

        ov_summary = apply_overrides_to_data_dir(DATA_DIR, overrides_path)
        print(f"[pipeline] Applied studio_overrides.json: {ov_summary}")
    print(f"  poly_buildings: {len(poly_buildings)} (skyscrapers={sum(1 for b in poly_buildings if b[5]==2)}, mosques={sum(1 for b in poly_buildings if b[5]==1)}, comm={sum(1 for b in poly_buildings if b[5]==3)}, hist={sum(1 for b in poly_buildings if b[5]==4)})")
    print(f"  side_roads:     {len(side_roads)} segments (bridges={sum(1 for r in side_roads if r[8]==1)}, foot_overpasses={overpass_count})")
    print(f"  terrain_grid:   {len(terrain_cells)} cells")
    print(f"  water_tris:     {len(water_tris)}")
    print(f"  park_tris:      {len(park_tris)}")
    print(f"  osm_props:      TL={len(tlights)}, CW={len(crosswalks)}, TR={len(trees)} (park_added={park_trees_added}), WL={len(walls)}, GN={len(gantries)}, FL={len(flags)}")


if __name__ == "__main__":
    main()
