#!/usr/bin/env python3
"""
Phase 1: 3D Data Pipeline for Istanbul 41AT (Ayazaga -> Davutpasa YTU).

Reads:
  - data/41at_route.geojson
  - data/41at_buildings.geojson

Fetches (with graceful fallback):
  - Open-Meteo Elevation API for route altitudes (y)
  - Open-Meteo Forecast API for current Istanbul weather

Writes:
  - data/route3d.dat
  - data/stops3d.dat
  - data/buildings3d.dat
  - data/weather.dat
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Iterable, List, Optional, Tuple

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"

TARGET_REL_ID = 19870730
TARGET_REL_KEY = f"relation/{TARGET_REL_ID}"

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


def latlon_to_xz(lon: float, lat: float, lon0: float, lat0: float) -> Tuple[float, float]:
    """Convert WGS84 lon/lat to local raylib XZ meters (East +X, North -Z)."""
    cos_lat0 = math.cos(math.radians(lat0))
    x = (lon - lon0) * 111320.0 * cos_lat0
    z = -(lat - lat0) * 111320.0
    return x, z


def fetch_json(url: str, retries: int = 4, timeout: int = 12) -> Optional[dict]:
    last_err: Optional[Exception] = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "at_sim/0.1 (Istanbul 41AT 3D Simulator)"},
            )
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            last_err = exc
            delay = 2.0 * (attempt + 1) if exc.code == 429 else 0.6 * (attempt + 1)
            time.sleep(delay)
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last_err = exc
            time.sleep(0.6 * (attempt + 1))
    print(f"[warn] API fetch failed for {url[:80]}...: {last_err}")
    return None


def simplify_route(
    coords: List[Tuple[float, float]], lon0: float, lat0: float, min_step_m: float = 2.0
) -> List[Tuple[float, float, float, float]]:
    """
    Keep (lon, lat, x, z) points spaced by at least min_step_m, preserving first and last.
    """
    out: List[Tuple[float, float, float, float]] = []
    for idx, (lon, lat) in enumerate(coords):
        x, z = latlon_to_xz(lon, lat, lon0, lat0)
        if idx == 0 or idx == len(coords) - 1:
            if out and idx == len(coords) - 1:
                px, pz = out[-1][2], out[-1][3]
                if math.hypot(x - px, z - pz) < 0.25:
                    out[-1] = (lon, lat, x, z)
                    continue
            out.append((lon, lat, x, z))
            continue
        px, pz = out[-1][2], out[-1][3]
        if math.hypot(x - px, z - pz) >= min_step_m:
            out.append((lon, lat, x, z))
    return out


def fetch_elevations(points: List[Tuple[float, float, float, float]]) -> List[float]:
    """Fetch elevations in batches of 90 from Open-Meteo Elevation API."""
    n = len(points)
    elevs: List[Optional[float]] = [None] * n
    batch_size = 90
    for start in range(0, n, batch_size):
        batch = points[start : start + batch_size]
        lats = ",".join(f"{p[1]:.6f}" for p in batch)
        lons = ",".join(f"{p[0]:.6f}" for p in batch)
        url = f"https://api.open-meteo.com/v1/elevation?latitude={lats}&longitude={lons}"
        data = fetch_json(url)
        if data and isinstance(data.get("elevation"), list) and len(data["elevation"]) == len(batch):
            for offset, val in enumerate(data["elevation"]):
                if val is not None:
                    elevs[start + offset] = float(val)
        time.sleep(0.35)

    # Interpolate any missing entries gracefully
    known_indices = [i for i, v in enumerate(elevs) if v is not None]
    if not known_indices:
        print("[warn] No elevations fetched; defaulting route y to 60.0m")
        return [60.0] * n

    first_known = known_indices[0]
    for i in range(first_known):
        elevs[i] = elevs[first_known]
    last_known = known_indices[-1]
    for i in range(last_known + 1, n):
        elevs[i] = elevs[last_known]

    for k in range(len(known_indices) - 1):
        i0 = known_indices[k]
        i1 = known_indices[k + 1]
        if i1 - i0 > 1:
            v0 = elevs[i0]
            v1 = elevs[i1]
            assert v0 is not None and v1 is not None
            for i in range(i0 + 1, i1):
                t = (i - i0) / (i1 - i0)
                elevs[i] = v0 + (v1 - v0) * t

    raw = [float(v) for v in elevs]  # type: ignore[arg-type]

    # Light 3-point moving average to smooth DEM jitter while preserving endpoints
    smoothed = list(raw)
    for i in range(1, n - 1):
        smoothed[i] = 0.25 * raw[i - 1] + 0.5 * raw[i] + 0.25 * raw[i + 1]
    return smoothed


def project_point_to_route(
    px: float,
    pz: float,
    route_xz: List[Tuple[float, float]],
    route_y: List[float],
    cum_dists: List[float],
) -> Tuple[float, float, float, float, float]:
    """
    Project (px, pz) onto closest route segment.
    Returns (dist_to_route, proj_x, proj_y, proj_z, route_dist_m).
    """
    best_d2 = float("inf")
    best_proj = (route_xz[0][0], route_y[0], route_xz[0][1], 0.0)
    for i in range(len(route_xz) - 1):
        ax, az = route_xz[i]
        bx, bz = route_xz[i + 1]
        dx = bx - ax
        dz = bz - az
        seg_len2 = dx * dx + dz * dz
        if seg_len2 < 1e-9:
            t = 0.0
        else:
            t = ((px - ax) * dx + (pz - az) * dz) / seg_len2
            if t < 0.0:
                t = 0.0
            elif t > 1.0:
                t = 1.0
        qx = ax + t * dx
        qz = az + t * dz
        d2 = (px - qx) ** 2 + (pz - qz) ** 2
        if d2 < best_d2:
            best_d2 = d2
            qy = route_y[i] + t * (route_y[i + 1] - route_y[i])
            seg_len = math.sqrt(seg_len2)
            rdist = cum_dists[i] + t * seg_len
            best_proj = (qx, qy, qz, rdist)
    return math.sqrt(best_d2), best_proj[0], best_proj[1], best_proj[2], best_proj[3]


def parse_height(props: dict, is_mosque: bool, key: str) -> float:
    raw_h = props.get("height")
    if raw_h is not None:
        m = re.search(r"[-+]?\d+(?:\.\d+)?", str(raw_h).replace(",", "."))
        if m:
            val = float(m.group(0))
            if 2.0 <= val <= 250.0:
                return val

    raw_levels = props.get("building:levels")
    if raw_levels is not None:
        m = re.search(r"\d+(?:\.\d+)?", str(raw_levels).replace(",", "."))
        if m:
            lv = float(m.group(0))
            if 1.0 <= lv <= 80.0:
                return max(4.0, lv * 3.2)

    if is_mosque:
        return 18.0

    # Deterministic 10.0m - 20.0m default height for apartman
    digest = hashlib.md5(key.encode("utf-8")).digest()
    frac = int.from_bytes(digest[:2], "big") / 65535.0
    return 10.0 + frac * 10.0


def det_range(key: str, salt: str, lo: float, hi: float) -> float:
    digest = hashlib.md5(f"{key}:{salt}".encode("utf-8")).digest()
    frac = int.from_bytes(digest[:2], "big") / 65535.0
    return lo + frac * (hi - lo)


def wmo_label(code: int) -> str:
    if code == 0:
        return "Acik"
    if code in (1, 2):
        return "Az Bulutlu"
    if code == 3:
        return "Bulutlu"
    if code in (45, 48):
        return "Sisli"
    if code in (51, 53, 55, 56, 57):
        return "Cisenti"
    if code in (61, 63, 65, 66, 67, 80, 81, 82):
        return "Yagmurlu"
    if code in (71, 73, 75, 77, 85, 86):
        return "Karli"
    if code in (95, 96, 99):
        return "Firtinali"
    return "Bulutlu"


def build_route_and_stops(
    route_geojson: dict,
) -> Tuple[float, float, List[Tuple[float, float, float]], List[float], List[Tuple[float, float, float, int, float, str]]]:
    features = route_geojson.get("features", [])
    main_line = None
    for ft in features:
        geom = ft.get("geometry", {})
        props = ft.get("properties", {})
        if geom.get("type") == "LineString" and props.get("@id") == TARGET_REL_KEY:
            main_line = geom.get("coordinates", [])
            break

    if not main_line or len(main_line) < 2:
        raise RuntimeError(f"Could not find LineString for {TARGET_REL_KEY}")

    coords_2d = [(float(c[0]), float(c[1])) for c in main_line]
    lon0, lat0 = coords_2d[0]

    simplified = simplify_route(coords_2d, lon0, lat0, min_step_m=2.0)
    print(f"[route] {len(coords_2d)} raw -> {len(simplified)} simplified points")

    elevs = fetch_elevations(simplified)
    route_3d = [(p[2], y, p[3]) for p, y in zip(simplified, elevs)]

    cum_dists: List[float] = [0.0]
    for i in range(1, len(route_3d)):
        dx = route_3d[i][0] - route_3d[i - 1][0]
        dz = route_3d[i][2] - route_3d[i - 1][2]
        cum_dists.append(cum_dists[-1] + math.hypot(dx, dz))
    print(f"[route] total horizontal length: {cum_dists[-1]:.1f} m ({cum_dists[-1]/1000.0:.2f} km)")

    route_xz = [(p[0], p[2]) for p in route_3d]
    route_y = [p[1] for p in route_3d]

    # Extract stops for TARGET_REL_ID
    raw_stops: List[Tuple[float, float, float, float, str]] = []
    for ft in features:
        geom = ft.get("geometry", {})
        if geom.get("type") != "Point":
            continue
        props = ft.get("properties", {})
        rels = [r.get("rel") for r in props.get("@relations", [])]
        if TARGET_REL_ID not in rels:
            continue
        hw = props.get("highway")
        pt = props.get("public_transport")
        if hw != "bus_stop" and pt not in ("platform", "stop_position"):
            continue
        name = str(props.get("name") or "Durak").replace("|", "-").strip()
        lon, lat = float(geom["coordinates"][0]), float(geom["coordinates"][1])
        sx, sz = latlon_to_xz(lon, lat, lon0, lat0)
        _, _, sy, _, rdist = project_point_to_route(sx, sz, route_xz, route_y, cum_dists)
        raw_stops.append((sx, sy, sz, rdist, name))

    raw_stops.sort(key=lambda s: s[3])

    # Deduplicate by name or <40m distance
    deduped: List[Tuple[float, float, float, float, str]] = []
    for sx, sy, sz, rdist, name in raw_stops:
        duplicate = False
        for ex, _, ez, edist, ename in deduped:
            if math.hypot(sx - ex, sz - ez) < 40.0 or (name == ename and abs(rdist - edist) < 120.0):
                duplicate = True
                break
        if not duplicate:
            deduped.append((sx, sy, sz, rdist, name))

    stops_out: List[Tuple[float, float, float, int, float, str]] = []
    for idx, (sx, sy, sz, rdist, name) in enumerate(deduped):
        low = name.lower()
        is_major = 1 if (idx == 0 or idx == len(deduped) - 1 or any(kw in low for kw in MAJOR_STOP_KEYWORDS)) else 0
        stops_out.append((sx, sy, sz, is_major, rdist, name))

    print(f"[stops] {len(raw_stops)} raw -> {len(stops_out)} unique stops ({sum(s[3] for s in stops_out)} major)")
    return lon0, lat0, route_3d, cum_dists, stops_out


def build_buildings(
    buildings_geojson: dict,
    lon0: float,
    lat0: float,
    route_3d: List[Tuple[float, float, float]],
    cum_dists: List[float],
) -> List[Tuple[str, float, float, float, float, float, float, int]]:
    route_xz = [(p[0], p[2]) for p in route_3d]
    route_y = [p[1] for p in route_3d]

    out: List[Tuple[str, float, float, float, float, float, float, int]] = []
    mosque_count = 0
    for idx, ft in enumerate(buildings_geojson.get("features", [])):
        geom = ft.get("geometry", {})
        if geom.get("type") != "Point":
            continue
        props = ft.get("properties", {})
        lon, lat = float(geom["coordinates"][0]), float(geom["coordinates"][1])
        bx, bz = latlon_to_xz(lon, lat, lon0, lat0)

        is_mosque = props.get("amenity") == "place_of_worship"
        kind = "mosque" if is_mosque else "apartman"
        if is_mosque:
            mosque_count += 1

        key = str(props.get("@id") or f"b_{idx}_{lon:.5f}_{lat:.5f}")
        height = parse_height(props, is_mosque, key)

        if is_mosque:
            width = det_range(key, "w", 18.0, 22.0)
            depth = det_range(key, "d", 18.0, 22.0)
            color_idx = 0
        else:
            width = det_range(key, "w", 10.0, 18.0)
            depth = det_range(key, "d", 10.0, 18.0)
            color_idx = int(det_range(key, "c", 0.0, 3.999))

        dist, px, py, pz, _ = project_point_to_route(bx, bz, route_xz, route_y, cum_dists)

        # Keep buildings off the asphalt road strip
        clearance = 14.0 + 0.5 * max(width, depth) * 0.5
        min_center_dist = 11.0
        if dist < min_center_dist:
            vx = bx - px
            vz = bz - pz
            vlen = math.hypot(vx, vz)
            if vlen < 1e-4:
                vx, vz = 1.0, 0.0
                vlen = 1.0
            bx = px + (vx / vlen) * clearance
            bz = pz + (vz / vlen) * clearance

        out.append((kind, bx, py, bz, width, height, depth, color_idx))

    print(f"[buildings] {len(out)} total ({mosque_count} mosques, {len(out) - mosque_count} apartman)")
    return out


def fetch_weather() -> Tuple[float, float, float, float, int, str]:
    url = (
        "https://api.open-meteo.com/v1/forecast"
        "?latitude=41.06&longitude=28.98"
        "&current=temperature_2m,precipitation,rain,wind_speed_10m,weather_code"
    )
    data = fetch_json(url)
    if data and isinstance(data.get("current"), dict):
        cur = data["current"]
        temp_c = float(cur.get("temperature_2m", 12.0))
        precip_mm = float(cur.get("precipitation", 0.0))
        rain_mm = float(cur.get("rain", 0.0))
        wind_kmh = float(cur.get("wind_speed_10m", 8.0))
        wcode = int(cur.get("weather_code", 1))
        label = wmo_label(wcode)
        print(f"[weather] {temp_c:.1f}C, precip={precip_mm:.2f}mm, wind={wind_kmh:.1f}km/h, code={wcode} ({label})")
        return temp_c, precip_mm, rain_mm, wind_kmh, wcode, label

    print("[warn] Weather API unavailable; using default Istanbul weather")
    return 14.0, 0.0, 0.0, 10.0, 1, "Az Bulutlu"


def main() -> None:
    real_osm = DATA_DIR / "raw" / "istanbul_41at.geojsonseq"
    real_dem = DATA_DIR / "raw" / "istanbul_41at_cop30.asc"
    if real_osm.exists() and real_dem.exists():
        import build_real_world  # type: ignore

        build_real_world.main()
        weather = fetch_weather()
        with open(DATA_DIR / "weather.dat", "w", encoding="utf-8") as f:
            f.write("# temp_c|precip_mm|rain_mm|wind_kmh|weather_code|label\n")
            temp_c, precip_mm, rain_mm, wind_kmh, wcode, label = weather
            f.write(f"{temp_c:.2f}|{precip_mm:.2f}|{rain_mm:.2f}|{wind_kmh:.2f}|{wcode}|{label}\n")
        return

    with open(DATA_DIR / "41at_route.geojson", "r", encoding="utf-8") as f:
        route_geojson = json.load(f)
    with open(DATA_DIR / "41at_buildings.geojson", "r", encoding="utf-8") as f:
        buildings_geojson = json.load(f)

    lon0, lat0, route_3d, cum_dists, stops = build_route_and_stops(route_geojson)
    buildings = build_buildings(buildings_geojson, lon0, lat0, route_3d, cum_dists)
    weather = fetch_weather()

    with open(DATA_DIR / "route3d.dat", "w", encoding="utf-8") as f:
        f.write("# x y z\n")
        for x, y, z in route_3d:
            f.write(f"{x:.2f} {y:.2f} {z:.2f}\n")

    with open(DATA_DIR / "stops3d.dat", "w", encoding="utf-8") as f:
        f.write("# x|y|z|is_major|route_dist_m|name\n")
        for sx, sy, sz, is_major, rdist, name in stops:
            f.write(f"{sx:.2f}|{sy:.2f}|{sz:.2f}|{is_major}|{rdist:.2f}|{name}\n")

    with open(DATA_DIR / "buildings3d.dat", "w", encoding="utf-8") as f:
        f.write("# kind x y z width height depth color_idx\n")
        for kind, bx, by, bz, w, h, d, cidx in buildings:
            f.write(f"{kind} {bx:.2f} {by:.2f} {bz:.2f} {w:.2f} {h:.2f} {d:.2f} {cidx}\n")

    with open(DATA_DIR / "weather.dat", "w", encoding="utf-8") as f:
        f.write("# temp_c|precip_mm|rain_mm|wind_kmh|weather_code|label\n")
        temp_c, precip_mm, rain_mm, wind_kmh, wcode, label = weather
        f.write(f"{temp_c:.2f}|{precip_mm:.2f}|{rain_mm:.2f}|{wind_kmh:.2f}|{wcode}|{label}\n")

    print("[done] Wrote route3d.dat, stops3d.dat, buildings3d.dat, weather.dat")


if __name__ == "__main__":
    main()
