import type { StudioOverridesFile, StudioWorldDoc } from './types.ts';

function cloneOverridesBase(existing: StudioOverridesFile | null): StudioOverridesFile {
  if (!existing) {
    return { version: 1, directions: {}, shared: {} };
  }
  return {
    version: 1,
    directions: JSON.parse(JSON.stringify(existing.directions ?? {})),
    shared: JSON.parse(JSON.stringify(existing.shared ?? {})),
  };
}

export function computeStudioOverrides(
  doc: StudioWorldDoc,
  existingOverrides: StudioOverridesFile | null,
): StudioOverridesFile {
  const out = cloneOverridesBase(existingOverrides);

  // Active direction: route + stops
  const dirEntry = out.directions[doc.direction] ?? {};
  if (doc.routeModified) {
    dirEntry.route = {
      replace: doc.route.map((p) => ({
        x: Number(p.x.toFixed(2)),
        y: Number(p.y.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        is_bridge: p.isBridge ? 1 : 0,
        half_width: Number(p.halfWidth.toFixed(2)),
      })),
    };
  }

  const stopEdits: Array<{ match: { x: number; z: number; tol?: number; name?: string }; set: Record<string, unknown> }> = [];
  const stopAdds: Array<Record<string, unknown>> = [];
  for (const s of doc.stops) {
    if (s.isCustom) {
      stopAdds.push({
        id: s.id,
        x: Number(s.x.toFixed(2)),
        y: Number(s.y.toFixed(2)),
        z: Number(s.z.toFixed(2)),
        is_major: s.isMajor ? 1 : 0,
        route_dist: Number(s.routeDist.toFixed(2)),
        name: s.name,
      });
    } else if (s.dirtyFromBaseline && s.origMatch) {
      stopEdits.push({
        match: { x: s.origMatch.x, z: s.origMatch.z, tol: 5.0, name: s.origMatch.name },
        set: {
          x: Number(s.x.toFixed(2)),
          y: Number(s.y.toFixed(2)),
          z: Number(s.z.toFixed(2)),
          is_major: s.isMajor ? 1 : 0,
          route_dist: Number(s.routeDist.toFixed(2)),
          name: s.name,
        },
      });
    }
  }
  dirEntry.stops = {
    edits: stopEdits,
    adds: stopAdds,
    deletes: doc.deleted.stops.map((d) => ({ match: { x: d.x, z: d.z, tol: 5.0, name: d.name } })),
    reproject_route_dist: doc.routeModified,
  };
  out.directions[doc.direction] = dirEntry;

  // Shared: buildings
  const bEdits: Array<{ match: { x: number; z: number; tol?: number }; set: Record<string, unknown> }> = [];
  const bAdds: Array<Record<string, unknown>> = [];
  for (const b of doc.buildings) {
    if (b.isCustom) {
      bAdds.push({
        id: b.id,
        cx: Number(b.cx.toFixed(2)),
        base_y: Number(b.baseY.toFixed(2)),
        cz: Number(b.cz.toFixed(2)),
        radius: Number(b.radius.toFixed(2)),
        height: Number(b.height.toFixed(2)),
        kind: b.kind,
        color_idx: b.colorIdx,
        verts: b.verts.map(([vx, vz]) => [Number(vx.toFixed(2)), Number(vz.toFixed(2))]),
        tris: b.tris,
      });
    } else if (b.dirtyFromBaseline && b.origMatch) {
      bEdits.push({
        match: { x: b.origMatch.x, z: b.origMatch.z, tol: 4.0 },
        set: {
          cx: Number(b.cx.toFixed(2)),
          base_y: Number(b.baseY.toFixed(2)),
          cz: Number(b.cz.toFixed(2)),
          radius: Number(b.radius.toFixed(2)),
          height: Number(b.height.toFixed(2)),
          kind: b.kind,
          color_idx: b.colorIdx,
          verts: b.verts.map(([vx, vz]) => [Number(vx.toFixed(2)), Number(vz.toFixed(2))]),
          tris: b.tris,
        },
      });
    }
  }
  out.shared.buildings = {
    edits: bEdits,
    adds: bAdds,
    deletes: doc.deleted.buildings.map((d) => ({ match: { x: d.x, z: d.z, tol: 4.0 } })),
  };

  // Shared: props
  const pEdits: Array<{ match: Record<string, unknown>; set: Record<string, unknown> }> = [];
  const pAdds: Array<Record<string, unknown>> = [];
  for (const p of doc.props) {
    const body = propPayload(p);
    if (p.isCustom) {
      pAdds.push({ id: p.id, ...body });
    } else if (p.dirtyFromBaseline && p.origMatch) {
      pEdits.push({
        match: { ...p.origMatch, tol: 3.0 },
        set: body,
      });
    }
  }
  out.shared.props = {
    edits: pEdits,
    adds: pAdds,
    deletes: doc.deleted.props.map((d) => ({ match: { ...d, tol: 3.0 } })),
  };

  // Shared: roads
  const rEdits: Array<{ match: { x1: number; z1: number; x2: number; z2: number; tol?: number }; set: Record<string, unknown> }> = [];
  const rAdds: Array<Record<string, unknown>> = [];
  for (const r of doc.roads) {
    const body = {
      x1: Number(r.x1.toFixed(2)),
      y1: Number(r.y1.toFixed(2)),
      z1: Number(r.z1.toFixed(2)),
      x2: Number(r.x2.toFixed(2)),
      y2: Number(r.y2.toFixed(2)),
      z2: Number(r.z2.toFixed(2)),
      half_width: Number(r.halfWidth.toFixed(2)),
      road_class: r.roadClass,
      is_bridge: r.isBridge ? 1 : 0,
    };
    if (r.isCustom) {
      rAdds.push({ id: r.id, ...body });
    } else if (r.dirtyFromBaseline && r.origMatch) {
      rEdits.push({ match: { ...r.origMatch, tol: 4.0 }, set: body });
    }
  }
  out.shared.roads = {
    edits: rEdits,
    adds: rAdds,
    deletes: doc.deleted.roads.map((d) => ({ match: { ...d, tol: 4.0 } })),
  };

  // Shared: parks
  const pkEdits: Array<{ match: { cx: number; cz: number; tol?: number }; set: Record<string, unknown> }> = [];
  const pkAdds: Array<Record<string, unknown>> = [];
  for (const pk of doc.parks) {
    const body = {
      x1: Number(pk.x1.toFixed(2)),
      y1: Number(pk.y1.toFixed(2)),
      z1: Number(pk.z1.toFixed(2)),
      x2: Number(pk.x2.toFixed(2)),
      y2: Number(pk.y2.toFixed(2)),
      z2: Number(pk.z2.toFixed(2)),
      x3: Number(pk.x3.toFixed(2)),
      y3: Number(pk.y3.toFixed(2)),
      z3: Number(pk.z3.toFixed(2)),
      kind: pk.kind,
    };
    if (pk.isCustom) {
      pkAdds.push({ id: pk.id, ...body });
    } else if (pk.dirtyFromBaseline && pk.origMatch) {
      pkEdits.push({ match: { ...pk.origMatch, tol: 2.0 }, set: body });
    }
  }
  out.shared.parks = {
    edits: pkEdits,
    adds: pkAdds,
    deletes: doc.deleted.parks.map((d) => ({ match: { ...d, tol: 2.0 } })),
  };

  // Shared: water
  const wEdits: Array<{ match: { cx: number; cz: number; tol?: number }; set: Record<string, unknown> }> = [];
  const wAdds: Array<Record<string, unknown>> = [];
  for (const w of doc.water) {
    const body = {
      x1: Number(w.x1.toFixed(2)),
      z1: Number(w.z1.toFixed(2)),
      x2: Number(w.x2.toFixed(2)),
      z2: Number(w.z2.toFixed(2)),
      x3: Number(w.x3.toFixed(2)),
      z3: Number(w.z3.toFixed(2)),
      water_y: Number(w.waterY.toFixed(2)),
    };
    if (w.isCustom) {
      wAdds.push({ id: w.id, ...body });
    } else if (w.dirtyFromBaseline && w.origMatch) {
      wEdits.push({ match: { ...w.origMatch, tol: 2.0 }, set: body });
    }
  }
  out.shared.water = {
    edits: wEdits,
    adds: wAdds,
    deletes: doc.deleted.water.map((d) => ({ match: { ...d, tol: 2.0 } })),
  };

  // Shared: terrain
  const tEdits: Array<{ match: { x0: number; z0: number; tol?: number }; set: Record<string, unknown> }> = [];
  for (const c of doc.terrain) {
    if (
      c.dirtyFromBaseline ||
      Math.abs(c.y00 - c.origY00) > 0.005 ||
      Math.abs(c.y10 - c.origY10) > 0.005 ||
      Math.abs(c.y11 - c.origY11) > 0.005 ||
      Math.abs(c.y01 - c.origY01) > 0.005 ||
      c.landType !== c.origLandType
    ) {
      tEdits.push({
        match: { x0: Number(c.x0.toFixed(2)), z0: Number(c.z0.toFixed(2)), tol: 2.0 },
        set: {
          y00: Number(c.y00.toFixed(2)),
          y10: Number(c.y10.toFixed(2)),
          y11: Number(c.y11.toFixed(2)),
          y01: Number(c.y01.toFixed(2)),
          land_type: c.landType,
        },
      });
    }
  }
  out.shared.terrain = { edits: tEdits };

  return out;
}

function propPayload(p: StudioWorldDoc['props'][number]): Record<string, unknown> {
  switch (p.tag) {
    case 'TL':
      return {
        tag: 'TL',
        x: Number(p.x.toFixed(2)),
        y: Number(p.y.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        yaw_deg: Number(p.yawDeg.toFixed(2)),
        route_dist: Number(p.routeDist.toFixed(2)),
        phase_offset: Number(p.phaseOffset.toFixed(2)),
      };
    case 'CW':
      return {
        tag: 'CW',
        x: Number(p.x.toFixed(2)),
        y: Number(p.y.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        yaw_deg: Number(p.yawDeg.toFixed(2)),
      };
    case 'TR':
      return {
        tag: 'TR',
        x: Number(p.x.toFixed(2)),
        y: Number(p.y.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        h: Number(p.h.toFixed(2)),
        var: p.var,
      };
    case 'WL':
      return {
        tag: 'WL',
        x1: Number(p.x1.toFixed(2)),
        y1: Number(p.y1.toFixed(2)),
        z1: Number(p.z1.toFixed(2)),
        x2: Number(p.x2.toFixed(2)),
        y2: Number(p.y2.toFixed(2)),
        z2: Number(p.z2.toFixed(2)),
        h: Number(p.h.toFixed(2)),
      };
    case 'GN':
      return {
        tag: 'GN',
        x: Number(p.x.toFixed(2)),
        y: Number(p.y.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        yaw_deg: Number(p.yawDeg.toFixed(2)),
        variant: p.variant,
      };
    case 'FL':
      return {
        tag: 'FL',
        x: Number(p.x.toFixed(2)),
        y: Number(p.y.toFixed(2)),
        z: Number(p.z.toFixed(2)),
        h: Number(p.h.toFixed(2)),
      };
  }
}
