#!/usr/bin/env python3
"""Unit tests for scripts/studio_overrides.py."""

import json
import random
import tempfile
import unittest
from pathlib import Path

from studio_overrides import apply_overrides_to_data_dir


class StudioOverridesTests(unittest.TestCase):
    def _write_sample_dir(self, d: Path, shuffle: bool = False) -> None:
        rng = random.Random(42)

        def maybe_shuffle(rows: list[str]) -> list[str]:
            if shuffle:
                rows = list(rows)
                rng.shuffle(rows)
            return rows

        (d / "route3d.dat").write_text(
            "# x y z is_bridge\n0.00 100.00 0.00 0\n0.00 100.00 100.00 0\n0.00 102.00 200.00 1\n",
            encoding="utf-8",
        )
        (d / "stops3d.dat").write_text(
            "# x|y|z|is_major|route_dist_m|name\n"
            "-6.50|100.00|40.00|1|40.00|Durak A\n"
            "-6.50|101.00|150.00|0|150.00|Durak B\n",
            encoding="utf-8",
        )
        (d / "route3d_ytu_ayazaga.dat").write_text(
            "# x y z is_bridge\n0.00 102.00 200.00 0\n0.00 100.00 0.00 0\n",
            encoding="utf-8",
        )
        (d / "stops3d_ytu_ayazaga.dat").write_text(
            "# x|y|z|is_major|route_dist_m|name\n6.50|100.00|50.00|1|150.00|Durak Rev\n",
            encoding="utf-8",
        )

        bld_blocks = [
            "B 20.00 100.00 20.00 7.07 14.00 0 1 4 2\nV 15.00 15.00 25.00 15.00 25.00 25.00 15.00 25.00\nT 0 1 2 0 2 3",
            "B -30.00 98.00 80.00 7.07 20.00 3 2 4 2\nV -35.00 75.00 -25.00 75.00 -25.00 85.00 -35.00 85.00\nT 0 1 2 0 2 3",
        ]
        bld_blocks = maybe_shuffle(bld_blocks)
        (d / "buildings_poly.dat").write_text(
            "# B\n" + "\n".join(bld_blocks) + "\n", encoding="utf-8"
        )
        (d / "buildings3d.dat").write_text(
            "# kind\napartman 20.00 100.00 20.00 10.00 14.00 10.00 1\n",
            encoding="utf-8",
        )

        prop_rows = maybe_shuffle(
            [
                "TL 7.80 100.00 60.00 0.00 60.00 0.00",
                "CW 0.00 100.00 30.00 0.00",
                "TR 12.00 100.00 45.00 8.00 1",
                "WL -20.00 100.00 10.00 -20.00 100.00 30.00 9.00",
            ]
        )
        (d / "osm_props.dat").write_text("# props\n" + "\n".join(prop_rows) + "\n", encoding="utf-8")

        road_rows = maybe_shuffle(
            [
                "10.00 100.00 50.00 60.00 100.00 50.00 4.00 2 0",
                "-10.00 100.00 90.00 -50.00 100.00 90.00 3.50 3 0",
            ]
        )
        (d / "roads3d.dat").write_text("# roads\n" + "\n".join(road_rows) + "\n", encoding="utf-8")

        park_rows = maybe_shuffle(
            [
                "30.00 100.00 30.00 40.00 100.00 30.00 40.00 100.00 40.00 1",
                "-40.00 100.00 30.00 -30.00 100.00 30.00 -30.00 100.00 40.00 0",
            ]
        )
        (d / "parks_poly.dat").write_text("# parks\n" + "\n".join(park_rows) + "\n", encoding="utf-8")

        water_rows = maybe_shuffle(
            [
                "100.00 100.00 120.00 100.00 120.00 120.00 1.50",
            ]
        )
        (d / "water_poly.dat").write_text("# water\n" + "\n".join(water_rows) + "\n", encoding="utf-8")

        terr_rows = maybe_shuffle(
            [
                "0.00 0.00 25.00 25.00 100.00 100.00 100.00 100.00 0",
                "25.00 0.00 50.00 25.00 100.00 101.00 101.00 100.00 0",
            ]
        )
        (d / "terrain_grid.dat").write_text("# terrain\n" + "\n".join(terr_rows) + "\n", encoding="utf-8")

    def test_apply_all_layers_order_independent(self) -> None:
        overrides = {
            "version": 1,
            "directions": {
                "ayazaga-to-ytu": {
                    "route": {
                        "edits": [{"match": {"x": 0.0, "z": 100.0, "tol": 1.0}, "set": {"x": 15.0, "half_width": 9.5}}],
                        "inserts": [{"afterMatch": {"x": 0.0, "z": 0.0, "tol": 1.0}, "point": {"x": 5.0, "y": 100.0, "z": 50.0, "is_bridge": 0, "half_width": 8.0}}],
                        "deletes": [{"match": {"x": 0.0, "z": 200.0, "tol": 1.0}}],
                    },
                    "stops": {
                        "edits": [{"match": {"x": -6.5, "z": 40.0, "tol": 2.0, "name": "Durak A"}, "set": {"name": "Yeni Durak A"}}],
                        "adds": [{"id": "custom_s1", "x": -6.5, "y": 100.5, "z": 95.0, "is_major": 1, "route_dist": 0.0, "name": "Ek Durak"}],
                        "deletes": [{"match": {"x": -6.5, "z": 150.0, "tol": 2.0}}],
                    },
                }
            },
            "shared": {
                "buildings": {
                    "edits": [{"match": {"x": 20.0, "z": 20.0, "tol": 2.0}, "set": {"height": 32.0, "kind": 2}}],
                    "adds": [{"id": "custom_b1", "cx": 55.0, "base_y": 100.0, "cz": 55.0, "radius": 7.0, "height": 18.0, "kind": 0, "color_idx": 2, "verts": [[50.0, 50.0], [60.0, 50.0], [60.0, 60.0], [50.0, 60.0]], "tris": [[0, 1, 2], [0, 2, 3]]}],
                    "deletes": [{"match": {"x": -30.0, "z": 80.0, "tol": 2.0}}],
                },
                "props": {
                    "edits": [{"match": {"tag": "TR", "x": 12.0, "z": 45.0, "tol": 1.0}, "set": {"h": 14.5}}],
                    "adds": [
                        {"id": "custom_gn1", "tag": "GN", "x": 0.0, "y": 100.0, "z": 70.0, "yaw_deg": 0.0, "variant": 1},
                        {"id": "custom_fl1", "tag": "FL", "x": 9.0, "y": 100.0, "z": 20.0, "h": 15.0},
                    ],
                    "deletes": [{"match": {"tag": "CW", "x": 0.0, "z": 30.0, "tol": 1.0}}],
                },
                "roads": {
                    "edits": [{"match": {"x1": 10.0, "z1": 50.0, "x2": 60.0, "z2": 50.0, "tol": 2.0}, "set": {"half_width": 6.0}}],
                    "adds": [{"id": "custom_r1", "x1": 0.0, "y1": 100.0, "z1": 10.0, "x2": 30.0, "y2": 100.0, "z2": 10.0, "half_width": 3.0, "road_class": 2, "is_bridge": 0}],
                    "deletes": [{"match": {"x1": -10.0, "z1": 90.0, "x2": -50.0, "z2": 90.0, "tol": 2.0}}],
                },
                "parks": {
                    "adds": [{"id": "custom_p1", "x1": 0.0, "y1": 100.0, "z1": 0.0, "x2": 5.0, "y2": 100.0, "z2": 0.0, "x3": 5.0, "y3": 100.0, "z3": 5.0, "kind": 2}],
                    "deletes": [{"match": {"cx": -33.33, "cz": 33.33, "tol": 2.0}}],
                },
                "water": {
                    "edits": [{"match": {"cx": 113.33, "cz": 106.67, "tol": 2.0}, "set": {"water_y": 2.75}}],
                },
                "terrain": {
                    "edits": [{"match": {"x0": 25.0, "z0": 0.0, "tol": 1.0}, "set": {"y00": 108.5, "land_type": 1}}],
                },
            },
        }

        with tempfile.TemporaryDirectory() as tmp1, tempfile.TemporaryDirectory() as tmp2:
            d1, d2 = Path(tmp1), Path(tmp2)
            self._write_sample_dir(d1, shuffle=False)
            self._write_sample_dir(d2, shuffle=True)
            ov_path = d1 / "studio_overrides.json"
            ov_path.write_text(json.dumps(overrides), encoding="utf-8")

            res1 = apply_overrides_to_data_dir(d1, ov_path)
            res2 = apply_overrides_to_data_dir(d2, ov_path)
            self.assertEqual(res1, res2)

            route_lines = [l for l in (d1 / "route3d.dat").read_text().splitlines() if l and not l.startswith("#")]
            self.assertEqual(len(route_lines), 3)
            self.assertIn("5.00 100.00 50.00 0 8.00", route_lines[1])
            self.assertIn("15.00 100.00 100.00 0 9.50", route_lines[2])

            stops_txt = (d1 / "stops3d.dat").read_text()
            self.assertIn("Yeni Durak A", stops_txt)
            self.assertIn("Ek Durak", stops_txt)
            self.assertNotIn("Durak B", stops_txt)

            b_poly = (d1 / "buildings_poly.dat").read_text()
            b_box = (d1 / "buildings3d.dat").read_text()
            self.assertIn("B 20.00 100.00 20.00 7.07 32.00 2 1", b_poly)
            self.assertIn("B 55.00 100.00 55.00 7.00 18.00 0 2", b_poly)
            self.assertNotIn("-30.00", b_poly)
            self.assertIn("apartman 55.00 100.00 55.00", b_box)

            props_txt = (d1 / "osm_props.dat").read_text()
            self.assertIn("TR 12.00 100.00 45.00 14.50 1", props_txt)
            self.assertIn("GN 0.00 100.00 70.00 0.00 1", props_txt)
            self.assertIn("FL 9.00 100.00 20.00 15.00", props_txt)
            self.assertNotIn("CW 0.00", props_txt)

            roads_txt = (d1 / "roads3d.dat").read_text()
            self.assertIn("6.00 2 0", roads_txt)
            self.assertIn("0.00 100.00 10.00 30.00 100.00 10.00", roads_txt)
            self.assertNotIn("-50.00", roads_txt)

            water_txt = (d1 / "water_poly.dat").read_text()
            self.assertIn("2.75", water_txt)

            terr_txt = (d1 / "terrain_grid.dat").read_text()
            self.assertIn("25.00 0.00 50.00 25.00 108.50 101.00 101.00 100.00 1", terr_txt)


if __name__ == "__main__":
    unittest.main()
