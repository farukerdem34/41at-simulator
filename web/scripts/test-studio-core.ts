import assert from 'node:assert/strict';
import {
  makeCustomId,
  parseWorldDocFromFiles,
  recomputeRouteMetrics,
  serializeAllToBuffers,
  serializeDocFiles,
} from '../src/studio/datCodec.ts';
import { triangulatePolygonXZ } from '../src/studio/earcut.ts';
import {
  conformTerrainToRoute,
  reprojectStopsToRoute,
  snapStopsToRoute,
} from '../src/studio/geometryOps.ts';
import { HistoryManager } from '../src/studio/history.ts';
import { computeStudioOverrides } from '../src/studio/overrides.ts';

function runTests() {
  // 1. Earcut concave L-shape polygon triangulation
  const lShape: Array<[number, number]> = [
    [0, 0],
    [10, 0],
    [10, 4],
    [4, 4],
    [4, 10],
    [0, 10],
  ];
  const tris = triangulatePolygonXZ(lShape);
  assert.equal(tris.length, 4, '6-vertex L-polygon should triangulate into 4 triangles');

  // 2. Parse + roundtrip all .dat files
  const sampleFiles = {
    'route3d.dat': '0.00 100.00 0.00 0\n0.00 102.00 100.00 0 8.50\n0.00 104.00 200.00 1 9.00\n',
    'stops3d.dat': '-6.50|100.00|40.00|1|40.00|Durak 1\n-6.50|103.00|150.00|0|150.00|Durak 2\n',
    'buildings_poly.dat': 'B 30.00 100.00 30.00 7.07 18.00 0 1 4 2\nV 25.00 25.00 35.00 25.00 35.00 35.00 25.00 35.00\nT 0 1 2 0 2 3\n',
    'buildings3d.dat': '',
    'roads3d.dat': '10.00 100.00 20.00 50.00 100.00 20.00 4.00 2 0\n',
    'parks_poly.dat': '40.00 100.00 40.00 50.00 100.00 40.00 50.00 100.00 50.00 1\n',
    'water_poly.dat': '80.00 80.00 90.00 80.00 90.00 90.00 1.25\n',
    'osm_props.dat': 'TL 7.80 100.00 50.00 0.00 50.00 0.00\nGN 0.00 100.00 80.00 0.00 1\nFL 9.00 100.00 10.00 12.00\n',
    'terrain_grid.dat': '-25.00 0.00 25.00 50.00 95.00 95.00 95.00 95.00 0\n',
    'weather.dat': '15.0|0.0|0.0|10.0|1|Açık\n',
  };

  const doc = parseWorldDocFromFiles('ayazaga-to-ytu', sampleFiles, null);
  assert.equal(doc.route.length, 3);
  assert.equal(doc.route[0].halfWidth, 7.2);
  assert.equal(doc.route[1].halfWidth, 8.5);
  assert.equal(doc.props.length, 3);
  assert.equal(doc.buildings.length, 1);

  // 3. Route metrics, stop reproject & snap, terrain conform
  doc.route[1].x = 10;
  doc.routeModified = true;
  recomputeRouteMetrics(doc.route);
  assert.ok(doc.route[1].cumDist > 100.4);

  reprojectStopsToRoute(doc.stops, doc.route);
  assert.ok(doc.stops[0].routeDist > 35 && doc.stops[0].routeDist < 45);
  const snapped = snapStopsToRoute(doc.stops, doc.route, 1.3);
  assert.equal(snapped, 2);

  const modifiedCells = conformTerrainToRoute(doc.terrain, doc.route);
  assert.equal(modifiedCells.length, 1);
  assert.ok(doc.terrain[0].y00 > 97.5 && doc.terrain[0].y00 < 99.9);

  // 4. Undo/Redo + dirty tracking
  const hist = new HistoryManager();
  const prevHeight = doc.buildings[0].height;
  hist.executeAndPush({
    label: 'Bina yüksekliği',
    dirtyLayers: ['buildings'],
    execute() {
      doc.buildings[0].height = 45;
      doc.buildings[0].dirtyFromBaseline = true;
    },
    revert() {
      doc.buildings[0].height = prevHeight;
      doc.buildings[0].dirtyFromBaseline = false;
    },
  });
  assert.equal(doc.buildings[0].height, 45);
  assert.equal(hist.isDirty, true);
  hist.undo();
  assert.equal(doc.buildings[0].height, prevHeight);
  assert.equal(hist.isDirty, false);
  hist.redo();
  assert.equal(doc.buildings[0].height, 45);

  // 5. Overrides + serialization + buffers
  doc.buildings.push({
    id: makeCustomId('bld'),
    cx: 60,
    baseY: 100,
    cz: 60,
    radius: 7,
    height: 16,
    kind: 0,
    colorIdx: 2,
    verts: [
      [55, 55],
      [65, 55],
      [65, 65],
      [55, 65],
    ],
    tris: [
      [0, 1, 2],
      [0, 2, 3],
    ],
    isCustom: true,
    origMatch: null,
    dirtyFromBaseline: true,
  });

  const ov = computeStudioOverrides(doc, null);
  assert.ok(ov.directions['ayazaga-to-ytu'].route?.replace?.length === 3);
  assert.equal(ov.shared.buildings?.edits?.length, 1);
  assert.equal(ov.shared.buildings?.adds?.length, 1);
  assert.equal(ov.shared.terrain?.edits?.length, 1);

  const outFiles = serializeDocFiles(doc);
  assert.ok(outFiles['buildings3d.dat'].includes('apartman 60.00 100.00 60.00'));
  const bufs = serializeAllToBuffers(doc);
  assert.equal(bufs.size, 10);

  console.log('test-studio-core: all assertions passed!');
}

runTests();
