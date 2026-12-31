#!/usr/bin/env python3
"""Spatial-fingerprint override engine for at_sim Developer Map Studio.

Applies data/studio_overrides.json patches onto generated data/*.dat files so
manual map edits survive re-runs of scripts/build_real_world.py.
"""

from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple


DIRECTION_FILES: Dict[str, Tuple[str, str]] = {
    "ayazaga-to-ytu": ("route3d.dat", "stops3d.dat"),
    "ytu-to-ayazaga": ("route3d_ytu_ayazaga.dat", "stops3d_ytu_ayazaga.dat"),
}


def _find_nearest_unused(
    items: List[Any],
    used: set[int],
    dist_fn: Callable[[Any], Optional[float]],
    tol: float,
) -> Optional[int]:
    best_idx: Optional[int] = None
    best_d2 = tol * tol
    for i, item in enumerate(items):
        if i in used:
            continue
        d2 = dist_fn(item)
        if d2 is not None and d2 <= best_d2:
            best_d2 = d2
            best_idx = i
    return best_idx


def _parse_route(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    pts: List[Dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        parts = s.split()
        if len(parts) < 3:
            continue
        pts.append(
            {
                "x": float(parts[0]),
                "y": float(parts[1]),
                "z": float(parts[2]),
                "is_bridge": int(parts[3]) if len(parts) >= 4 else 0,
                "half_width": float(parts[4]) if len(parts) >= 5 else 7.2,
            }
        )
    return pts


def _write_route(path: Path, pts: List[Dict[str, Any]]) -> None:
    lines = ["# x y z is_bridge half_width"]
    for p in pts:
        lines.append(
            f"{p['x']:.2f} {p['y']:.2f} {p['z']:.2f} {int(bool(p.get('is_bridge', 0)))} {float(p.get('half_width', 7.2)):.2f}"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _project_point_to_route_dist(x: float, z: float, route: List[Dict[str, Any]]) -> float:
    if len(route) < 2:
        return 0.0
    cum = [0.0]
    for i in range(1, len(route)):
        dx = route[i]["x"] - route[i - 1]["x"]
        dz = route[i]["z"] - route[i - 1]["z"]
        cum.append(cum[-1] + math.hypot(dx, dz))
    best_d2 = float("inf")
    best_dist = 0.0
    for i in range(len(route) - 1):
        a = route[i]
        b = route[i + 1]
        dx = b["x"] - a["x"]
        dz = b["z"] - a["z"]
        len2 = dx * dx + dz * dz
        t = ((x - a["x"]) * dx + (z - a["z"]) * dz) / len2 if len2 > 1e-6 else 0.0
        t = max(0.0, min(1.0, t))
        qx = a["x"] + t * dx
        qz = a["z"] + t * dz
        d2 = (x - qx) ** 2 + (z - qz) ** 2
        if d2 < best_d2:
            best_d2 = d2
            best_dist = cum[i] + t * (cum[i + 1] - cum[i])
    return best_dist


def _apply_route_overrides(path: Path, ov: Dict[str, Any]) -> Tuple[int, List[Dict[str, Any]]]:
    pts = _parse_route(path)
    if not ov:
        return 0, pts
    applied = 0
    replace = ov.get("replace")
    if isinstance(replace, list) and len(replace) >= 2:
        pts = [
            {
                "x": float(p["x"]),
                "y": float(p["y"]),
                "z": float(p["z"]),
                "is_bridge": int(bool(p.get("is_bridge", 0))),
                "half_width": float(p.get("half_width", 7.2)),
            }
            for p in replace
        ]
        _write_route(path, pts)
        return 1, pts

    deleted: set[int] = set()
    for d in ov.get("deletes", []):
        m = d.get("match", {})
        mx, mz, tol = float(m["x"]), float(m["z"]), float(m.get("tol", 2.0))
        idx = _find_nearest_unused(pts, deleted, lambda p: (p["x"] - mx) ** 2 + (p["z"] - mz) ** 2, tol)
        if idx is not None:
            deleted.add(idx)
            applied += 1

    used_edit: set[int] = set(deleted)
    for e in ov.get("edits", []):
        m = e.get("match", {})
        mx, mz, tol = float(m["x"]), float(m["z"]), float(m.get("tol", 2.0))
        idx = _find_nearest_unused(pts, used_edit, lambda p: (p["x"] - mx) ** 2 + (p["z"] - mz) ** 2, tol)
        if idx is not None:
            used_edit.add(idx)
            s = e.get("set", {})
            for k in ("x", "y", "z", "half_width"):
                if k in s:
                    pts[idx][k] = float(s[k])
            if "is_bridge" in s:
                pts[idx]["is_bridge"] = int(bool(s["is_bridge"]))
            applied += 1

    # Filter deleted before inserts
    kept = [p for i, p in enumerate(pts) if i not in deleted]
    for ins in ov.get("inserts", []):
        p = ins.get("point")
        if not p:
            continue
        rec = {
            "x": float(p["x"]),
            "y": float(p["y"]),
            "z": float(p["z"]),
            "is_bridge": int(bool(p.get("is_bridge", 0))),
            "half_width": float(p.get("half_width", 7.2)),
        }
        after = ins.get("afterMatch")
        if after:
            mx, mz, tol = float(after["x"]), float(after["z"]), float(after.get("tol", 3.0))
            idx = _find_nearest_unused(kept, set(), lambda q: (q["x"] - mx) ** 2 + (q["z"] - mz) ** 2, tol)
            if idx is not None:
                kept.insert(idx + 1, rec)
                applied += 1
                continue
        at_idx = ins.get("atIndex")
        if isinstance(at_idx, int):
            kept.insert(max(0, min(len(kept), at_idx)), rec)
        else:
            kept.append(rec)
        applied += 1

    if applied > 0:
        _write_route(path, kept)
    return applied, kept


def _parse_stops(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    stops: List[Dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        parts = s.split("|")
        if len(parts) < 6:
            continue
        stops.append(
            {
                "x": float(parts[0]),
                "y": float(parts[1]),
                "z": float(parts[2]),
                "is_major": int(parts[3]),
                "route_dist": float(parts[4]),
                "name": parts[5],
            }
        )
    return stops


def _write_stops(path: Path, stops: List[Dict[str, Any]]) -> None:
    lines = ["# x|y|z|is_major|route_dist_m|name"]
    for st in stops:
        lines.append(
            f"{st['x']:.2f}|{st['y']:.2f}|{st['z']:.2f}|{int(bool(st['is_major']))}|{st['route_dist']:.2f}|{st['name']}"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _apply_stops_overrides(
    path: Path, ov: Dict[str, Any], route: List[Dict[str, Any]], reproject: bool
) -> int:
    stops = _parse_stops(path)
    if not ov and not reproject:
        return 0
    applied = 0
    deleted: set[int] = set()
    for d in ov.get("deletes", []):
        m = d.get("match", {})
        mx, mz, tol = float(m["x"]), float(m["z"]), float(m.get("tol", 5.0))
        mname = m.get("name")
        idx = _find_nearest_unused(
            stops,
            deleted,
            lambda st: None if (mname and st["name"] != mname) else (st["x"] - mx) ** 2 + (st["z"] - mz) ** 2,
            tol,
        )
        if idx is None and mname:
            idx = _find_nearest_unused(
                stops, deleted, lambda st: (st["x"] - mx) ** 2 + (st["z"] - mz) ** 2, tol
            )
        if idx is not None:
            deleted.add(idx)
            applied += 1

    used_edit: set[int] = set(deleted)
    for e in ov.get("edits", []):
        m = e.get("match", {})
        mx, mz, tol = float(m["x"]), float(m["z"]), float(m.get("tol", 5.0))
        mname = m.get("name")
        idx = _find_nearest_unused(
            stops,
            used_edit,
            lambda st: None if (mname and st["name"] != mname) else (st["x"] - mx) ** 2 + (st["z"] - mz) ** 2,
            tol,
        )
        if idx is None and mname:
            idx = _find_nearest_unused(
                stops, used_edit, lambda st: (st["x"] - mx) ** 2 + (st["z"] - mz) ** 2, tol
            )
        if idx is not None:
            used_edit.add(idx)
            s = e.get("set", {})
            for k in ("x", "y", "z", "route_dist"):
                if k in s:
                    stops[idx][k] = float(s[k])
            if "is_major" in s:
                stops[idx]["is_major"] = int(bool(s["is_major"]))
            if "name" in s:
                stops[idx]["name"] = str(s["name"])
            applied += 1

    kept = [st for i, st in enumerate(stops) if i not in deleted]
    for a in ov.get("adds", []):
        kept.append(
            {
                "x": float(a["x"]),
                "y": float(a["y"]),
                "z": float(a["z"]),
                "is_major": int(bool(a.get("is_major", 0))),
                "route_dist": float(a.get("route_dist", 0.0)),
                "name": str(a["name"]),
            }
        )
        applied += 1

    if reproject and len(route) >= 2:
        for st in kept:
            st["route_dist"] = _project_point_to_route_dist(st["x"], st["z"], route)
        kept.sort(key=lambda st: st["route_dist"])

    if applied > 0 or reproject:
        _write_stops(path, kept)
    return applied


def _parse_poly_buildings(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    blds: List[Dict[str, Any]] = []
    pending: Optional[Dict[str, Any]] = None
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        parts = s.split()
        tag = parts[0]
        if tag == "B" and len(parts) >= 10:
            pending = {
                "cx": float(parts[1]),
                "base_y": float(parts[2]),
                "cz": float(parts[3]),
                "radius": float(parts[4]),
                "height": float(parts[5]),
                "kind": int(parts[6]),
                "color_idx": int(parts[7]),
                "verts": [],
                "tris": [],
            }
        elif tag == "V" and pending is not None:
            for k in range(1, len(parts) - 1, 2):
                pending["verts"].append((float(parts[k]), float(parts[k + 1])))
        elif tag == "T" and pending is not None:
            for k in range(1, len(parts) - 2, 3):
                pending["tris"].append((int(parts[k]), int(parts[k + 1]), int(parts[k + 2])))
            blds.append(pending)
            pending = None
    return blds


def _write_poly_and_box_buildings(
    poly_path: Path, box_path: Path, blds: List[Dict[str, Any]]
) -> None:
    poly_lines = ["# B cx base_y cz radius height kind color_idx n_verts n_tris"]
    box_lines = ["# kind x y z width height depth color_idx"]
    for b in blds:
        verts = b["verts"]
        tris = b["tris"]
        if len(verts) < 3 or len(tris) < 1:
            continue
        poly_lines.append(
            f"B {b['cx']:.2f} {b['base_y']:.2f} {b['cz']:.2f} {b['radius']:.2f} {b['height']:.2f} "
            f"{int(b['kind'])} {int(b['color_idx'])} {len(verts)} {len(tris)}"
        )
        poly_lines.append("V " + " ".join(f"{vx:.2f} {vz:.2f}" for vx, vz in verts))
        poly_lines.append("T " + " ".join(f"{t0} {t1} {t2}" for t0, t1, t2 in tris))

        xs = [vx for vx, _ in verts]
        zs = [vz for _, vz in verts]
        w = max(4.0, max(xs) - min(xs))
        d = max(4.0, max(zs) - min(zs))
        box_kind = "mosque" if int(b["kind"]) == 1 else "apartman"
        box_lines.append(
            f"{box_kind} {b['cx']:.2f} {b['base_y']:.2f} {b['cz']:.2f} {w:.2f} {b['height']:.2f} {d:.2f} {int(b['color_idx'])}"
        )
    poly_path.write_text("\n".join(poly_lines) + "\n", encoding="utf-8")
    box_path.write_text("\n".join(box_lines) + "\n", encoding="utf-8")


def _apply_buildings_overrides(poly_path: Path, box_path: Path, ov: Dict[str, Any]) -> int:
    if not ov:
        return 0
    blds = _parse_poly_buildings(poly_path)
    applied = 0
    deleted: set[int] = set()
    for d in ov.get("deletes", []):
        m = d.get("match", {})
        mx, mz, tol = float(m["x"]), float(m["z"]), float(m.get("tol", 4.0))
        idx = _find_nearest_unused(blds, deleted, lambda b: (b["cx"] - mx) ** 2 + (b["cz"] - mz) ** 2, tol)
        if idx is not None:
            deleted.add(idx)
            applied += 1

    used_edit: set[int] = set(deleted)
    for e in ov.get("edits", []):
        m = e.get("match", {})
        mx, mz, tol = float(m["x"]), float(m["z"]), float(m.get("tol", 4.0))
        idx = _find_nearest_unused(blds, used_edit, lambda b: (b["cx"] - mx) ** 2 + (b["cz"] - mz) ** 2, tol)
        if idx is not None:
            used_edit.add(idx)
            s = e.get("set", {})
            for k in ("cx", "base_y", "cz", "radius", "height"):
                if k in s:
                    blds[idx][k] = float(s[k])
            for k in ("kind", "color_idx"):
                if k in s:
                    blds[idx][k] = int(s[k])
            if "verts" in s:
                blds[idx]["verts"] = [(float(v[0]), float(v[1])) for v in s["verts"]]
            if "tris" in s:
                blds[idx]["tris"] = [(int(t[0]), int(t[1]), int(t[2])) for t in s["tris"]]
            applied += 1

    kept = [b for i, b in enumerate(blds) if i not in deleted]
    for a in ov.get("adds", []):
        verts = [(float(v[0]), float(v[1])) for v in a["verts"]]
        tris = [(int(t[0]), int(t[1]), int(t[2])) for t in a["tris"]]
        cx = float(a.get("cx", sum(v[0] for v in verts) / max(1, len(verts))))
        cz = float(a.get("cz", sum(v[1] for v in verts) / max(1, len(verts))))
        rad = float(a.get("radius", max((math.hypot(vx - cx, vz - cz) for vx, vz in verts), default=6.0)))
        kept.append(
            {
                "cx": cx,
                "base_y": float(a["base_y"]),
                "cz": cz,
                "radius": rad,
                "height": float(a["height"]),
                "kind": int(a.get("kind", 0)),
                "color_idx": int(a.get("color_idx", 0)),
                "verts": verts,
                "tris": tris,
            }
        )
        applied += 1

    if applied > 0:
        _write_poly_and_box_buildings(poly_path, box_path, kept)
    return applied


def _parse_osm_props(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    props: List[Dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        p = s.split()
        tag = p[0]
        if tag == "TL" and len(p) >= 7:
            props.append({"tag": "TL", "x": float(p[1]), "y": float(p[2]), "z": float(p[3]), "yaw_deg": float(p[4]), "route_dist": float(p[5]), "phase_offset": float(p[6])})
        elif tag == "CW" and len(p) >= 5:
            props.append({"tag": "CW", "x": float(p[1]), "y": float(p[2]), "z": float(p[3]), "yaw_deg": float(p[4])})
        elif tag == "TR" and len(p) >= 6:
            props.append({"tag": "TR", "x": float(p[1]), "y": float(p[2]), "z": float(p[3]), "h": float(p[4]), "var": int(p[5])})
        elif tag == "WL" and len(p) >= 8:
            props.append({"tag": "WL", "x1": float(p[1]), "y1": float(p[2]), "z1": float(p[3]), "x2": float(p[4]), "y2": float(p[5]), "z2": float(p[6]), "h": float(p[7])})
        elif tag == "GN" and len(p) >= 6:
            props.append({"tag": "GN", "x": float(p[1]), "y": float(p[2]), "z": float(p[3]), "yaw_deg": float(p[4]), "variant": int(p[5])})
        elif tag == "FL" and len(p) >= 5:
            props.append({"tag": "FL", "x": float(p[1]), "y": float(p[2]), "z": float(p[3]), "h": float(p[4])})
    return props


def _write_osm_props(path: Path, props: List[Dict[str, Any]]) -> None:
    lines = ["# TL x y z yaw_deg route_dist phase_offset | CW x y z yaw_deg | TR x y z h var | WL x1 y1 z1 x2 y2 z2 h | GN x y z yaw_deg variant | FL x y z h"]
    for p in props:
        tag = p["tag"]
        if tag == "TL":
            lines.append(f"TL {p['x']:.2f} {p['y']:.2f} {p['z']:.2f} {p['yaw_deg']:.2f} {p['route_dist']:.2f} {p['phase_offset']:.2f}")
        elif tag == "CW":
            lines.append(f"CW {p['x']:.2f} {p['y']:.2f} {p['z']:.2f} {p['yaw_deg']:.2f}")
        elif tag == "TR":
            lines.append(f"TR {p['x']:.2f} {p['y']:.2f} {p['z']:.2f} {p['h']:.2f} {int(p['var'])}")
        elif tag == "WL":
            lines.append(f"WL {p['x1']:.2f} {p['y1']:.2f} {p['z1']:.2f} {p['x2']:.2f} {p['y2']:.2f} {p['z2']:.2f} {p['h']:.2f}")
        elif tag == "GN":
            lines.append(f"GN {p['x']:.2f} {p['y']:.2f} {p['z']:.2f} {p['yaw_deg']:.2f} {int(p['variant'])}")
        elif tag == "FL":
            lines.append(f"FL {p['x']:.2f} {p['y']:.2f} {p['z']:.2f} {p['h']:.2f}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _prop_dist(p: Dict[str, Any], m: Dict[str, Any]) -> Optional[float]:
    if m.get("tag") and p["tag"] != m["tag"]:
        return None
    if p["tag"] == "WL":
        mx = float(m.get("x", 0.5 * (m.get("x1", 0.0) + m.get("x2", 0.0))))
        mz = float(m.get("z", 0.5 * (m.get("z1", 0.0) + m.get("z2", 0.0))))
        px = 0.5 * (p["x1"] + p["x2"])
        pz = 0.5 * (p["z1"] + p["z2"])
        return (px - mx) ** 2 + (pz - mz) ** 2
    mx, mz = float(m["x"]), float(m["z"])
    return (p["x"] - mx) ** 2 + (p["z"] - mz) ** 2


def _apply_props_overrides(path: Path, ov: Dict[str, Any]) -> int:
    if not ov:
        return 0
    props = _parse_osm_props(path)
    applied = 0
    deleted: set[int] = set()
    for d in ov.get("deletes", []):
        m = d.get("match", {})
        tol = float(m.get("tol", 3.0))
        idx = _find_nearest_unused(props, deleted, lambda p: _prop_dist(p, m), tol)
        if idx is not None:
            deleted.add(idx)
            applied += 1

    used_edit: set[int] = set(deleted)
    for e in ov.get("edits", []):
        m = e.get("match", {})
        tol = float(m.get("tol", 3.0))
        idx = _find_nearest_unused(props, used_edit, lambda p: _prop_dist(p, m), tol)
        if idx is not None:
            used_edit.add(idx)
            s = e.get("set", {})
            for k, v in s.items():
                if k in ("var", "variant"):
                    props[idx][k] = int(v)
                elif k != "tag":
                    props[idx][k] = float(v)
            applied += 1

    kept = [p for i, p in enumerate(props) if i not in deleted]
    for a in ov.get("adds", []):
        rec = dict(a)
        rec.pop("id", None)
        kept.append(rec)
        applied += 1

    if applied > 0:
        _write_osm_props(path, kept)
    return applied


def _parse_roads(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    roads: List[Dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        p = s.split()
        if len(p) < 9:
            continue
        roads.append(
            {
                "x1": float(p[0]),
                "y1": float(p[1]),
                "z1": float(p[2]),
                "x2": float(p[3]),
                "y2": float(p[4]),
                "z2": float(p[5]),
                "half_width": float(p[6]),
                "road_class": int(p[7]),
                "is_bridge": int(p[8]),
            }
        )
    return roads


def _write_roads(path: Path, roads: List[Dict[str, Any]]) -> None:
    lines = ["# x1 y1 z1 x2 y2 z2 half_width road_class is_bridge"]
    for r in roads:
        lines.append(
            f"{r['x1']:.2f} {r['y1']:.2f} {r['z1']:.2f} {r['x2']:.2f} {r['y2']:.2f} {r['z2']:.2f} "
            f"{r['half_width']:.2f} {int(r['road_class'])} {int(bool(r['is_bridge']))}"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _road_dist(r: Dict[str, Any], m: Dict[str, Any]) -> float:
    d_fwd = (r["x1"] - float(m["x1"])) ** 2 + (r["z1"] - float(m["z1"])) ** 2 + (r["x2"] - float(m["x2"])) ** 2 + (r["z2"] - float(m["z2"])) ** 2
    d_rev = (r["x1"] - float(m["x2"])) ** 2 + (r["z1"] - float(m["z2"])) ** 2 + (r["x2"] - float(m["x1"])) ** 2 + (r["z2"] - float(m["z1"])) ** 2
    return min(d_fwd, d_rev)


def _apply_roads_overrides(path: Path, ov: Dict[str, Any]) -> int:
    if not ov:
        return 0
    roads = _parse_roads(path)
    applied = 0
    deleted: set[int] = set()
    for d in ov.get("deletes", []):
        m = d.get("match", {})
        tol = float(m.get("tol", 4.0))
        idx = _find_nearest_unused(roads, deleted, lambda r: _road_dist(r, m), tol)
        if idx is not None:
            deleted.add(idx)
            applied += 1

    used_edit: set[int] = set(deleted)
    for e in ov.get("edits", []):
        m = e.get("match", {})
        tol = float(m.get("tol", 4.0))
        idx = _find_nearest_unused(roads, used_edit, lambda r: _road_dist(r, m), tol)
        if idx is not None:
            used_edit.add(idx)
            s = e.get("set", {})
            for k in ("x1", "y1", "z1", "x2", "y2", "z2", "half_width"):
                if k in s:
                    roads[idx][k] = float(s[k])
            if "road_class" in s:
                roads[idx]["road_class"] = int(s["road_class"])
            if "is_bridge" in s:
                roads[idx]["is_bridge"] = int(bool(s["is_bridge"]))
            applied += 1

    kept = [r for i, r in enumerate(roads) if i not in deleted]
    for a in ov.get("adds", []):
        kept.append(
            {
                "x1": float(a["x1"]),
                "y1": float(a["y1"]),
                "z1": float(a["z1"]),
                "x2": float(a["x2"]),
                "y2": float(a["y2"]),
                "z2": float(a["z2"]),
                "half_width": float(a["half_width"]),
                "road_class": int(a.get("road_class", 2)),
                "is_bridge": int(bool(a.get("is_bridge", 0))),
            }
        )
        applied += 1

    if applied > 0:
        _write_roads(path, kept)
    return applied


def _parse_parks(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    tris: List[Dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        p = s.split()
        if len(p) < 10:
            continue
        tris.append(
            {
                "x1": float(p[0]),
                "y1": float(p[1]),
                "z1": float(p[2]),
                "x2": float(p[3]),
                "y2": float(p[4]),
                "z2": float(p[5]),
                "x3": float(p[6]),
                "y3": float(p[7]),
                "z3": float(p[8]),
                "kind": int(p[9]),
            }
        )
    return tris


def _write_parks(path: Path, tris: List[Dict[str, Any]]) -> None:
    lines = ["# x1 y1 z1 x2 y2 z2 x3 y3 z3 kind"]
    for t in tris:
        lines.append(
            f"{t['x1']:.2f} {t['y1']:.2f} {t['z1']:.2f} {t['x2']:.2f} {t['y2']:.2f} {t['z2']:.2f} "
            f"{t['x3']:.2f} {t['y3']:.2f} {t['z3']:.2f} {int(t['kind'])}"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _apply_parks_overrides(path: Path, ov: Dict[str, Any]) -> int:
    if not ov:
        return 0
    tris = _parse_parks(path)
    applied = 0
    deleted: set[int] = set()
    for d in ov.get("deletes", []):
        m = d.get("match", {})
        mx, mz, tol = float(m["cx"]), float(m["cz"]), float(m.get("tol", 2.0))
        idx = _find_nearest_unused(
            tris,
            deleted,
            lambda t: (((t["x1"] + t["x2"] + t["x3"]) / 3.0) - mx) ** 2 + (((t["z1"] + t["z2"] + t["z3"]) / 3.0) - mz) ** 2,
            tol,
        )
        if idx is not None:
            deleted.add(idx)
            applied += 1

    used_edit: set[int] = set(deleted)
    for e in ov.get("edits", []):
        m = e.get("match", {})
        mx, mz, tol = float(m["cx"]), float(m["cz"]), float(m.get("tol", 2.0))
        idx = _find_nearest_unused(
            tris,
            used_edit,
            lambda t: (((t["x1"] + t["x2"] + t["x3"]) / 3.0) - mx) ** 2 + (((t["z1"] + t["z2"] + t["z3"]) / 3.0) - mz) ** 2,
            tol,
        )
        if idx is not None:
            used_edit.add(idx)
            s = e.get("set", {})
            for k in ("x1", "y1", "z1", "x2", "y2", "z2", "x3", "y3", "z3"):
                if k in s:
                    tris[idx][k] = float(s[k])
            if "kind" in s:
                tris[idx]["kind"] = int(s["kind"])
            applied += 1

    kept = [t for i, t in enumerate(tris) if i not in deleted]
    for a in ov.get("adds", []):
        kept.append(
            {
                "x1": float(a["x1"]),
                "y1": float(a["y1"]),
                "z1": float(a["z1"]),
                "x2": float(a["x2"]),
                "y2": float(a["y2"]),
                "z2": float(a["z2"]),
                "x3": float(a["x3"]),
                "y3": float(a["y3"]),
                "z3": float(a["z3"]),
                "kind": int(a.get("kind", 0)),
            }
        )
        applied += 1

    if applied > 0:
        _write_parks(path, kept)
    return applied


def _parse_water(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    tris: List[Dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        p = s.split()
        if len(p) < 7:
            continue
        tris.append(
            {
                "x1": float(p[0]),
                "z1": float(p[1]),
                "x2": float(p[2]),
                "z2": float(p[3]),
                "x3": float(p[4]),
                "z3": float(p[5]),
                "water_y": float(p[6]),
            }
        )
    return tris


def _write_water(path: Path, tris: List[Dict[str, Any]]) -> None:
    lines = ["# x1 z1 x2 z2 x3 z3 water_y"]
    for t in tris:
        lines.append(
            f"{t['x1']:.2f} {t['z1']:.2f} {t['x2']:.2f} {t['z2']:.2f} {t['x3']:.2f} {t['z3']:.2f} {t['water_y']:.2f}"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _apply_water_overrides(path: Path, ov: Dict[str, Any]) -> int:
    if not ov:
        return 0
    tris = _parse_water(path)
    applied = 0
    deleted: set[int] = set()
    for d in ov.get("deletes", []):
        m = d.get("match", {})
        mx, mz, tol = float(m["cx"]), float(m["cz"]), float(m.get("tol", 2.0))
        idx = _find_nearest_unused(
            tris,
            deleted,
            lambda t: (((t["x1"] + t["x2"] + t["x3"]) / 3.0) - mx) ** 2 + (((t["z1"] + t["z2"] + t["z3"]) / 3.0) - mz) ** 2,
            tol,
        )
        if idx is not None:
            deleted.add(idx)
            applied += 1

    used_edit: set[int] = set(deleted)
    for e in ov.get("edits", []):
        m = e.get("match", {})
        mx, mz, tol = float(m["cx"]), float(m["cz"]), float(m.get("tol", 2.0))
        idx = _find_nearest_unused(
            tris,
            used_edit,
            lambda t: (((t["x1"] + t["x2"] + t["x3"]) / 3.0) - mx) ** 2 + (((t["z1"] + t["z2"] + t["z3"]) / 3.0) - mz) ** 2,
            tol,
        )
        if idx is not None:
            used_edit.add(idx)
            s = e.get("set", {})
            for k in ("x1", "z1", "x2", "z2", "x3", "z3", "water_y"):
                if k in s:
                    tris[idx][k] = float(s[k])
            applied += 1

    kept = [t for i, t in enumerate(tris) if i not in deleted]
    for a in ov.get("adds", []):
        kept.append(
            {
                "x1": float(a["x1"]),
                "z1": float(a["z1"]),
                "x2": float(a["x2"]),
                "z2": float(a["z2"]),
                "x3": float(a["x3"]),
                "z3": float(a["z3"]),
                "water_y": float(a.get("water_y", 0.0)),
            }
        )
        applied += 1

    if applied > 0:
        _write_water(path, kept)
    return applied


def _parse_terrain(path: Path) -> List[Dict[str, Any]]:
    if not path.exists():
        return []
    cells: List[Dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        s = raw.strip()
        if not s or s.startswith("#"):
            continue
        p = s.split()
        if len(p) < 9:
            continue
        cells.append(
            {
                "x0": float(p[0]),
                "z0": float(p[1]),
                "x1": float(p[2]),
                "z1": float(p[3]),
                "y00": float(p[4]),
                "y10": float(p[5]),
                "y11": float(p[6]),
                "y01": float(p[7]),
                "land_type": int(p[8]),
            }
        )
    return cells


def _write_terrain(path: Path, cells: List[Dict[str, Any]]) -> None:
    lines = ["# x0 z0 x1 z1 y00 y10 y11 y01 land_type"]
    for c in cells:
        lines.append(
            f"{c['x0']:.2f} {c['z0']:.2f} {c['x1']:.2f} {c['z1']:.2f} "
            f"{c['y00']:.2f} {c['y10']:.2f} {c['y11']:.2f} {c['y01']:.2f} {int(c['land_type'])}"
        )
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _apply_terrain_overrides(path: Path, ov: Dict[str, Any]) -> int:
    edits = ov.get("edits", []) if ov else []
    if not edits:
        return 0
    cells = _parse_terrain(path)
    if not cells:
        return 0
    # Index by rounded (x0, z0) for O(1) lookup, fallback to nearest within tol
    index_map: Dict[Tuple[int, int], int] = {
        (round(c["x0"] * 10), round(c["z0"] * 10)): i for i, c in enumerate(cells)
    }
    applied = 0
    for e in edits:
        m = e.get("match", {})
        mx, mz = float(m["x0"]), float(m["z0"])
        tol = float(m.get("tol", 2.0))
        idx = index_map.get((round(mx * 10), round(mz * 10)))
        if idx is None:
            idx = _find_nearest_unused(
                cells, set(), lambda c: (c["x0"] - mx) ** 2 + (c["z0"] - mz) ** 2, tol
            )
        if idx is not None:
            s = e.get("set", {})
            for k in ("y00", "y10", "y11", "y01"):
                if k in s:
                    cells[idx][k] = float(s[k])
            if "land_type" in s:
                cells[idx]["land_type"] = int(s["land_type"])
            applied += 1
    if applied > 0:
        _write_terrain(path, cells)
    return applied


def apply_overrides_to_data_dir(data_dir: Path, overrides_path: Path) -> Dict[str, int]:
    if not overrides_path.exists():
        return {}
    data = json.loads(overrides_path.read_text(encoding="utf-8"))
    summary: Dict[str, int] = {}

    dirs_ov = data.get("directions", {})
    for dir_id, (route_file, stops_file) in DIRECTION_FILES.items():
        dov = dirs_ov.get(dir_id, {})
        r_ov = dov.get("route", {})
        s_ov = dov.get("stops", {})
        r_count, updated_route = _apply_route_overrides(data_dir / route_file, r_ov)
        reproj = bool(s_ov.get("reproject_route_dist", False) or r_count > 0)
        s_count = _apply_stops_overrides(data_dir / stops_file, s_ov, updated_route, reproj)
        summary[f"{dir_id}.route"] = r_count
        summary[f"{dir_id}.stops"] = s_count

    shared = data.get("shared", {})
    summary["buildings"] = _apply_buildings_overrides(
        data_dir / "buildings_poly.dat", data_dir / "buildings3d.dat", shared.get("buildings", {})
    )
    summary["props"] = _apply_props_overrides(data_dir / "osm_props.dat", shared.get("props", {}))
    summary["roads"] = _apply_roads_overrides(data_dir / "roads3d.dat", shared.get("roads", {}))
    summary["parks"] = _apply_parks_overrides(data_dir / "parks_poly.dat", shared.get("parks", {}))
    summary["water"] = _apply_water_overrides(data_dir / "water_poly.dat", shared.get("water", {}))
    summary["terrain"] = _apply_terrain_overrides(data_dir / "terrain_grid.dat", shared.get("terrain", {}))
    return summary
