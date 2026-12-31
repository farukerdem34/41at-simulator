import * as THREE from 'three';
import { type FrameState, ROUTE_STRIDE, type StaticWorldBuffers } from '../wasm/bridge.ts';
import { getProceduralTextures } from './proceduralTextures.ts';

class GeometryBuilder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly norm: number[] = [];

  pushTri(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    x3: number,
    y3: number,
    z3: number,
    r: number,
    g: number,
    b: number,
    nx = 0,
    ny = 1,
    nz = 0,
  ): void {
    this.pos.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
    const cr = r / 255;
    const cg = g / 255;
    const cb = b / 255;
    this.col.push(cr, cg, cb, cr, cg, cb, cr, cg, cb);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  pushQuad(
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    x3: number,
    y3: number,
    z3: number,
    x4: number,
    y4: number,
    z4: number,
    r: number,
    g: number,
    b: number,
    nx = 0,
    ny = 1,
    nz = 0,
  ): void {
    this.pushTri(x1, y1, z1, x2, y2, z2, x3, y3, z3, r, g, b, nx, ny, nz);
    this.pushTri(x1, y1, z1, x3, y3, z3, x4, y4, z4, r, g, b, nx, ny, nz);
  }

  pushQuadVertCols(
    x1: number,
    y1: number,
    z1: number,
    r1: number,
    g1: number,
    b1: number,
    x2: number,
    y2: number,
    z2: number,
    r2: number,
    g2: number,
    b2: number,
    x3: number,
    y3: number,
    z3: number,
    r3: number,
    g3: number,
    b3: number,
    x4: number,
    y4: number,
    z4: number,
    r4: number,
    g4: number,
    b4: number,
    nx = 0,
    ny = 1,
    nz = 0,
  ): void {
    this.pos.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
    this.col.push(r1, g1, b1, r2, g2, b2, r3, g3, b3);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);

    this.pos.push(x1, y1, z1, x3, y3, z3, x4, y4, z4);
    this.col.push(r1, g1, b1, r3, g3, b3, r4, g4, b4);
    this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  }

  pushBox(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    r: number,
    g: number,
    b: number,
    yawRad = 0,
  ): void {
    const hx = sx * 0.5;
    const hy = sy * 0.5;
    const hz = sz * 0.5;
    const c = Math.cos(yawRad);
    const s = Math.sin(yawRad);

    const xform = (lx: number, ly: number, lz: number): [number, number, number] => [
      cx + lx * c + lz * s,
      cy + ly,
      cz - lx * s + lz * c,
    ];

    const p000 = xform(-hx, -hy, -hz);
    const p100 = xform(+hx, -hy, -hz);
    const p110 = xform(+hx, +hy, -hz);
    const p010 = xform(-hx, +hy, -hz);
    const p001 = xform(-hx, -hy, +hz);
    const p101 = xform(+hx, -hy, +hz);
    const p111 = xform(+hx, +hy, +hz);
    const p011 = xform(-hx, +hy, +hz);

    // Top (+Y)
    this.pushQuad(
      ...p011,
      ...p111,
      ...p110,
      ...p010,
      clampU8(r * 1.06),
      clampU8(g * 1.06),
      clampU8(b * 1.05),
      0,
      1,
      0,
    );
    // Front (+Z)
    this.pushQuad(
      ...p001,
      ...p101,
      ...p111,
      ...p011,
      clampU8(r * 0.98),
      clampU8(g * 0.98),
      clampU8(b * 0.96),
      s,
      0,
      c,
    );
    // East (+X)
    this.pushQuad(
      ...p101,
      ...p100,
      ...p110,
      ...p111,
      clampU8(r * 0.88),
      clampU8(g * 0.88),
      clampU8(b * 0.90),
      c,
      0,
      -s,
    );
    // West (-X)
    this.pushQuad(
      ...p000,
      ...p001,
      ...p011,
      ...p010,
      clampU8(r * 0.76),
      clampU8(g * 0.78),
      clampU8(b * 0.82),
      -c,
      0,
      s,
    );
    // Back (-Z)
    this.pushQuad(
      ...p100,
      ...p000,
      ...p010,
      ...p110,
      clampU8(r * 0.68),
      clampU8(g * 0.70),
      clampU8(b * 0.75),
      -s,
      0,
      -c,
    );
  }

  pushCylinderY(
    cx: number,
    yBot: number,
    cz: number,
    rTop: number,
    rBot: number,
    height: number,
    sides: number,
    r: number,
    g: number,
    b: number,
  ): void {
    const yTop = yBot + height;
    for (let i = 0; i < sides; i++) {
      const a0 = (i / sides) * Math.PI * 2;
      const a1 = ((i + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);
      const shade = 0.82 + 0.18 * (0.5 * (c0 + s0) + 0.5);
      const cr = clampU8(r * shade);
      const cg = clampU8(g * shade);
      const cb = clampU8(b * shade);
      this.pushQuad(
        cx + c0 * rBot,
        yBot,
        cz + s0 * rBot,
        cx + c1 * rBot,
        yBot,
        cz + s1 * rBot,
        cx + c1 * rTop,
        yTop,
        cz + s1 * rTop,
        cx + c0 * rTop,
        yTop,
        cz + s0 * rTop,
        cr,
        cg,
        cb,
        c0,
        0,
        s0,
      );
      if (rTop > 0.01) {
        this.pushTri(
          cx,
          yTop,
          cz,
          cx + c0 * rTop,
          yTop,
          cz + s0 * rTop,
          cx + c1 * rTop,
          yTop,
          cz + s1 * rTop,
          r,
          g,
          b,
          0,
          1,
          0,
        );
      }
    }
  }

  toGeometry(uvScale = 0.12): THREE.BufferGeometry | null {
    if (this.pos.length === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geom.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geom.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));

    const vCount = this.pos.length / 3;
    const uvs = new Float32Array(vCount * 2);
    for (let i = 0; i < vCount; i++) {
      const pi = i * 3;
      const x = this.pos[pi];
      const y = this.pos[pi + 1];
      const z = this.pos[pi + 2];
      const nx = Math.abs(this.norm[pi]);
      const ny = Math.abs(this.norm[pi + 1]);
      const nz = Math.abs(this.norm[pi + 2]);
      if (ny > 0.6) {
        uvs[i * 2] = x * uvScale;
        uvs[i * 2 + 1] = z * uvScale;
      } else if (nx > nz) {
        uvs[i * 2] = z * uvScale;
        uvs[i * 2 + 1] = y * uvScale;
      } else {
        uvs[i * 2] = x * uvScale;
        uvs[i * 2 + 1] = y * uvScale;
      }
    }
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.computeBoundingSphere();
    return geom;
  }
}

function clampU8(v: number): number {
  if (v < 0) return 0;
  if (v > 255) return 255;
  return Math.round(v);
}

interface DynamicPropHandles {
  lampBulbsMat: THREE.MeshStandardMaterial;
  lampPoolsMesh: THREE.Mesh | null;
  nightWindowsMat: THREE.MeshStandardMaterial;
  parkedHazardsMat: THREE.MeshStandardMaterial;
  waterMesh: THREE.Mesh | null;
  ferryGroup: THREE.Group | null;
  ferrySpanZ: number;
  flagStrips: Array<{ mesh: THREE.Mesh; baseZ: number; idx: number }>;
  skyBeacons: Array<{ mesh: THREE.Mesh; style: number }>;
}

export class WorldSceneManager {
  readonly group = new THREE.Group();
  private readonly fog: THREE.FogExp2;
  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private readonly roadMat: THREE.MeshStandardMaterial;
  private readonly buildingMat: THREE.MeshStandardMaterial;
  private readonly propMat: THREE.MeshStandardMaterial;
  private readonly valleyPlane: THREE.Mesh;
  private readonly skyMesh: THREE.Mesh;
  private readonly skyGeo: THREE.BufferGeometry;
  private readonly sunMesh: THREE.Mesh;
  private readonly sunHaloMesh: THREE.Mesh;
  private readonly moonMesh: THREE.Mesh;
  private readonly starsGroup: THREE.Group;
  private readonly dyn: DynamicPropHandles;

  constructor(scene: THREE.Scene, world: StaticWorldBuffers) {
    this.fog = new THREE.FogExp2(0xa8c6e2, 0.0024);
    scene.fog = this.fog;
    scene.background = new THREE.Color(0xa4caec);

    this.hemiLight = new THREE.HemisphereLight(0xb8d8ff, 0x564c40, 0.82);
    this.sunLight = new THREE.DirectionalLight(0xfff1d6, 2.2);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.left = -75;
    this.sunLight.shadow.camera.right = 75;
    this.sunLight.shadow.camera.top = 75;
    this.sunLight.shadow.camera.bottom = -75;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 260;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.06;
    this.group.add(this.hemiLight, this.sunLight, this.sunLight.target);

    const textures = getProceduralTextures();
    this.terrainMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.groundMap,
      roughness: 0.94,
      metalness: 0.0,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.roadMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.asphaltMap,
      bumpMap: textures.asphaltBumpMap,
      bumpScale: 0.06,
      roughness: 0.84,
      metalness: 0.04,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.buildingMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.facadeMap,
      bumpMap: textures.facadeBumpMap,
      bumpScale: 0.05,
      roughness: 0.86,
      metalness: 0.04,
      side: THREE.DoubleSide,
      fog: true,
    });
    this.propMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.78,
      metalness: 0.08,
      fog: true,
    });

    // Distant valley base plane following bus
    this.valleyPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(1800, 1800),
      new THREE.MeshStandardMaterial({ color: 0x48663e, roughness: 0.96, metalness: 0.0, fog: true }),
    );
    this.valleyPlane.rotation.x = -Math.PI / 2;
    this.valleyPlane.position.y = world.terrain.length > 0 ? -35 : -18;
    this.valleyPlane.receiveShadow = true;
    this.group.add(this.valleyPlane);

    // Sky dome (no fog)
    this.skyGeo = createSkyDomeGeometry();
    this.skyMesh = new THREE.Mesh(
      this.skyGeo,
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        depthWrite: false,
        fog: false,
      }),
    );
    this.group.add(this.skyMesh);

    this.sunHaloMesh = new THREE.Mesh(
      new THREE.SphereGeometry(34, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xffe096, transparent: true, opacity: 0.37, fog: false, depthWrite: false }),
    );
    this.sunMesh = new THREE.Mesh(
      new THREE.SphereGeometry(16, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xfff6d2, fog: false, depthWrite: false }),
    );
    this.group.add(this.sunHaloMesh, this.sunMesh);

    this.moonMesh = new THREE.Mesh(
      new THREE.SphereGeometry(14, 8, 6),
      new THREE.MeshBasicMaterial({ color: 0xebf0fa, transparent: true, opacity: 0, fog: false, depthWrite: false }),
    );
    this.group.add(this.moonMesh);

    this.starsGroup = new THREE.Group();
    const starGeo = new THREE.BoxGeometry(2.6, 2.6, 2.6);
    const starMat = new THREE.MeshBasicMaterial({ color: 0xebf2ff, fog: false, depthWrite: false });
    for (let i = 0; i < 42; i++) {
      const ang = i * 2.39996;
      const elev = 0.22 + ((i * 19) % 68) / 100.0;
      const dist = 640.0;
      const hr = Math.cos(elev) * dist;
      const star = new THREE.Mesh(starGeo, starMat);
      star.position.set(Math.cos(ang) * hr, Math.sin(elev) * dist, Math.sin(ang) * hr);
      this.starsGroup.add(star);
    }
    this.group.add(this.starsGroup);

    // Static world geometries
    this.addMesh(buildTerrainGeometry(world.terrain), this.terrainMat, false, true);
    this.addMesh(buildParkGeometry(world.parkTris), this.terrainMat, false, true);

    const waterGeo = buildWaterGeometry(world.waterTris);
    const waterMesh = waterGeo
      ? new THREE.Mesh(
          waterGeo,
          new THREE.MeshStandardMaterial({
            color: 0x1a5c7e,
            roughness: 0.16,
            metalness: 0.35,
            side: THREE.DoubleSide,
            fog: true,
          }),
        )
      : null;
    if (waterMesh) {
      waterMesh.receiveShadow = true;
      this.group.add(waterMesh);
    }

    this.addMesh(buildMainRoadGeometry(world.route), this.roadMat, false, true);
    this.addMesh(buildSideRoadsGeometry(world.sideRoads), this.roadMat, false, true);

    const nightWinGeo = new GeometryBuilder();
    const bldGeo =
      world.polyBuildings.length > 0
        ? buildPolyBuildingsGeometry(world, nightWinGeo)
        : buildBoxBuildingsGeometry(world.boxBuildings);
    this.addMesh(bldGeo, this.buildingMat, true, true);

    // Props & landmarks
    const lampBulbsGeo = new GeometryBuilder();
    const lampPoolsGeo = new GeometryBuilder();
    const parkedHazardsGeo = new GeometryBuilder();
    const skyBeacons: Array<{ mesh: THREE.Mesh; style: number }> = [];
    const flagStrips: Array<{ mesh: THREE.Mesh; baseZ: number; idx: number }> = [];
    let ferryGroup: THREE.Group | null = null;
    let ferrySpanZ = 180;

    this.addMesh(buildStopsGeometry(world.stops, world.route), this.propMat, true, true);
    this.addMesh(buildLampsGeometry(world.lamps, lampBulbsGeo, lampPoolsGeo), this.propMat, true, true);
    this.addMesh(buildTreesGeometry(world.trees), this.propMat, true, true);
    this.addMesh(buildCrosswalksGeometry(world.crosswalks, world.tlights), this.roadMat, false, true);
    this.addMesh(buildHistoricWallsGeometry(world.osmWalls, world.lmWalls), this.propMat, true, true);
    this.addMesh(buildParkedCarsGeometry(world.parkedCars, parkedHazardsGeo), this.propMat, true, true);
    this.addMesh(buildSkyscrapersGeometry(world.lmSkyscrapers, nightWinGeo), this.buildingMat, true, true);
    this.addMesh(buildGantriesGeometry(world.lmGantries), this.propMat, true, true);

    // Animated landmark extras (aviation beacons, flags, Halic ferry)
    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0xff2a2a,
      emissive: 0xff2a2a,
      emissiveIntensity: 2.5,
      roughness: 0.3,
      fog: true,
    });
    for (let i = 0; i < world.lmSkyscrapers.length; i += 7) {
      const x = world.lmSkyscrapers[i];
      const y = world.lmSkyscrapers[i + 1];
      const z = world.lmSkyscrapers[i + 2];
      const h = world.lmSkyscrapers[i + 4];
      const style = Math.round(world.lmSkyscrapers[i + 6]);
      const beacon = new THREE.Mesh(
        new THREE.SphereGeometry(0.85, 6, 4),
        beaconMat,
      );
      beacon.position.set(x, y + h + 12.2, z);
      this.group.add(beacon);
      skyBeacons.push({ mesh: beacon, style });
    }

    const flagPoleGeo = new GeometryBuilder();
    const stripGeo = new THREE.BoxGeometry(0.60, 2.2, 0.06);
    const redFlagMat = new THREE.MeshStandardMaterial({ color: 0xdc161e, roughness: 0.8, fog: true });
    const whiteFlagMat = new THREE.MeshStandardMaterial({ color: 0xf8f8fa, roughness: 0.8, fog: true });
    for (let i = 0; i < world.lmFlags.length; i += 4) {
      const x = world.lmFlags[i];
      const y = world.lmFlags[i + 1];
      const z = world.lmFlags[i + 2];
      const h = world.lmFlags[i + 3];
      flagPoleGeo.pushCylinderY(x, y, z, 0.08, 0.14, h, 8, 222, 226, 232);
      const fy = y + h - 1.2;
      for (let k = 0; k < 6; k++) {
        const ox = 0.35 + k * 0.58;
        const m = new THREE.Mesh(stripGeo, redFlagMat);
        m.castShadow = true;
        m.position.set(x + ox, fy, z);
        if (k === 1) {
          const crescent = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.68, 0.08), whiteFlagMat);
          m.add(crescent);
        } else if (k === 2) {
          const star = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.08), whiteFlagMat);
          star.position.set(-0.1, 0.05, 0);
          m.add(star);
        }
        this.group.add(m);
        flagStrips.push({ mesh: m, baseZ: z, idx: k });
      }
    }
    this.addMesh(flagPoleGeo.toGeometry(), this.propMat, true, true);

    // Halic ferry + water zone
    if (world.lmWaters.length >= 6) {
      const wx = world.lmWaters[0];
      const wy = world.lmWaters[1];
      const wz = world.lmWaters[2];
      const wyaw = (world.lmWaters[3] * Math.PI) / 180;
      const spanX = world.lmWaters[4];
      const spanZ = world.lmWaters[5];
      ferrySpanZ = spanZ;

      const hzGroup = new THREE.Group();
      hzGroup.position.set(wx, wy, wz);
      hzGroup.rotation.y = wyaw;

      const surface = new THREE.Mesh(
        new THREE.PlaneGeometry(spanX, spanZ),
        new THREE.MeshStandardMaterial({ color: 0x1c5676, roughness: 0.16, metalness: 0.35, fog: true }),
      );
      surface.rotation.x = -Math.PI / 2;
      surface.receiveShadow = true;
      hzGroup.add(surface);

      const ferry = buildFerryMesh();
      hzGroup.add(ferry);
      this.group.add(hzGroup);
      ferryGroup = ferry;
    }

    const nightWindowsMat = new THREE.MeshStandardMaterial({
      color: 0xecc676,
      emissive: 0xffcf78,
      emissiveIntensity: 0,
      roughness: 0.35,
      side: THREE.DoubleSide,
      fog: true,
    });
    const nightWinBuilt = nightWinGeo.toGeometry();
    if (nightWinBuilt) {
      const m = new THREE.Mesh(nightWinBuilt, nightWindowsMat);
      this.group.add(m);
    }

    const lampBulbsMat = new THREE.MeshStandardMaterial({
      color: 0xffe498,
      emissive: 0xffb85c,
      emissiveIntensity: 0,
      roughness: 0.3,
      fog: true,
    });
    const bulbsBuilt = lampBulbsGeo.toGeometry();
    if (bulbsBuilt) {
      this.group.add(new THREE.Mesh(bulbsBuilt, lampBulbsMat));
    }

    const poolsBuilt = lampPoolsGeo.toGeometry();
    const lampPoolsMesh = poolsBuilt
      ? new THREE.Mesh(
          poolsBuilt,
          new THREE.MeshBasicMaterial({
            color: 0xffb55a,
            transparent: true,
            opacity: 0.24,
            blending: THREE.AdditiveBlending,
            fog: true,
            depthWrite: false,
          }),
        )
      : null;
    if (lampPoolsMesh) this.group.add(lampPoolsMesh);

    const parkedHazardsMat = new THREE.MeshStandardMaterial({
      color: 0xff9600,
      emissive: 0xff9218,
      emissiveIntensity: 0,
      roughness: 0.3,
      fog: true,
    });
    const hazardsBuilt = parkedHazardsGeo.toGeometry();
    if (hazardsBuilt) {
      this.group.add(new THREE.Mesh(hazardsBuilt, parkedHazardsMat));
    }

    this.dyn = {
      lampBulbsMat,
      lampPoolsMesh,
      nightWindowsMat,
      parkedHazardsMat,
      waterMesh,
      ferryGroup,
      ferrySpanZ,
      flagStrips,
      skyBeacons,
    };

    scene.add(this.group);
  }

  private addMesh(
    geo: THREE.BufferGeometry | null,
    mat: THREE.Material,
    castShadow = false,
    receiveShadow = true,
  ): void {
    if (geo) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      this.group.add(mesh);
    }
  }

  dispose(scene: THREE.Scene): void {
    const geos = new Set<THREE.BufferGeometry>();
    const mats = new Set<THREE.Material>();
    this.group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        geos.add(obj.geometry);
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) mats.add(m);
        } else {
          mats.add(obj.material);
        }
      }
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    scene.remove(this.group);
  }

  update(state: FrameState, scene: THREE.Scene): void {
    const fogColor = new THREE.Color(state.fogR / 255, state.fogG / 255, state.fogB / 255);
    if (state.warmth > 0.02) {
      fogColor.lerp(new THREE.Color(0xf2b872), Math.min(0.24, state.warmth * 0.24));
    }
    if (state.isWet) {
      fogColor.lerp(new THREE.Color(0x6e839a), 0.22);
    }
    this.fog.color.copy(fogColor);
    const fogDist = state.isWet ? 265.0 : 420.0;
    this.fog.density = 1.0 / fogDist;
    scene.background = fogColor;

    // Update road wetness response (dry matte asphalt vs. glossy rain reflections)
    if (state.isWet) {
      this.roadMat.roughness = 0.24;
      this.roadMat.metalness = 0.22;
      this.roadMat.color.setHex(0xdfe6ee);
    } else {
      this.roadMat.roughness = 0.84;
      this.roadMat.metalness = 0.04;
      this.roadMat.color.setHex(0xffffff);
    }

    // Update DirectionalLight (Sun or Moon) following the bus on snapped texel grid
    const snap = 0.5;
    const tx = Math.round(state.busX / snap) * snap;
    const ty = Math.round(state.busY / snap) * snap;
    const tz = Math.round(state.busZ / snap) * snap;
    this.sunLight.target.position.set(tx, ty, tz);
    this.sunLight.target.updateMatrixWorld();

    if (state.nightFactor > 0.55) {
      const dir = new THREE.Vector3(-0.52, 0.62, -0.45).normalize();
      this.sunLight.position.set(tx + dir.x * 110, ty + dir.y * 110, tz + dir.z * 110);
      this.sunLight.color.setHex(0x88aae8);
      this.sunLight.intensity = 0.36;
      this.hemiLight.color.setHex(0x3a4d74);
      this.hemiLight.groundColor.setHex(0x362a1d);
      this.hemiLight.intensity = 0.45;
    } else {
      const elev = Math.max(0.22, Math.sin(Math.max(-0.2, Math.min(1.4, state.sunElev))));
      const horiz = Math.cos(Math.asin(Math.min(0.95, elev)));
      const lx = Math.cos(state.sunAzim) * horiz;
      const lz = Math.sin(state.sunAzim) * horiz;
      this.sunLight.position.set(tx + lx * 110, ty + elev * 110, tz + lz * 110);
      const wetScale = state.isWet ? 0.58 : 1.0;
      const warmMix = Math.max(0, Math.min(1, state.warmth));
      this.sunLight.color.setRGB(
        1.0,
        0.95 - warmMix * 0.28,
        0.86 - warmMix * 0.48,
      );
      this.sunLight.intensity = (2.25 - state.nightFactor * 1.45) * wetScale;
      this.hemiLight.color.setHex(state.isWet ? 0x8fa5bd : 0xb8d9ff);
      this.hemiLight.groundColor.setHex(state.isWet ? 0x3e464d : 0x5c5042);
      this.hemiLight.intensity = (0.82 - state.nightFactor * 0.35) * (state.isWet ? 0.9 : 1.0);
    }

    const vMat = this.valleyPlane.material as THREE.MeshStandardMaterial;
    vMat.color.setRGB(
      (state.isWet ? 54 : 72) / 255,
      (state.isWet ? 74 : 102) / 255,
      (state.isWet ? 50 : 62) / 255,
    );
    this.valleyPlane.position.x = state.busX;
    this.valleyPlane.position.z = state.busZ;

    // Sky dome + sun + moon + stars centered on camera
    this.skyMesh.position.set(state.camPx, state.camPy, state.camPz);
    updateSkyDomeColors(this.skyGeo, state);

    if (state.sunElev > -0.15) {
      this.sunMesh.visible = true;
      this.sunHaloMesh.visible = true;
      const srDist = 620.0;
      const horizR = Math.cos(Math.asin(Math.max(-0.9, Math.min(0.95, state.sunElev)))) * srDist;
      const sx = state.camPx + Math.cos(state.sunAzim) * horizR;
      const sy = state.camPy + Math.max(-0.08, state.sunElev) * srDist;
      const sz = state.camPz + Math.sin(state.sunAzim) * horizR;
      this.sunMesh.position.set(sx, sy, sz);
      this.sunHaloMesh.position.set(sx, sy, sz);
    } else {
      this.sunMesh.visible = false;
      this.sunHaloMesh.visible = false;
    }

    if (state.nightFactor > 0.25) {
      this.moonMesh.visible = true;
      this.starsGroup.visible = true;
      this.moonMesh.position.set(state.camPx - 320, state.camPy + 360, state.camPz - 280);
      (this.moonMesh.material as THREE.MeshBasicMaterial).opacity = state.nightFactor * 0.86;
      this.starsGroup.position.set(state.camPx, state.camPy, state.camPz);
    } else {
      this.moonMesh.visible = false;
      this.starsGroup.visible = false;
    }

    // Night lit windows & street lamps (HDR emissive intensities drive soft nostalgic bloom)
    const nightLit = state.nightFactor > 0.30;
    if (nightLit) {
      this.dyn.nightWindowsMat.color.setHex(0xffd98a);
      this.dyn.nightWindowsMat.emissiveIntensity = 1.65;
    } else {
      this.dyn.nightWindowsMat.color.setRGB(0.19, 0.24, 0.30);
      this.dyn.nightWindowsMat.emissiveIntensity = 0;
    }

    const lampsLit = state.isWet || state.headlightsOn || state.nightFactor > 0.25;
    if (lampsLit) {
      this.dyn.lampBulbsMat.color.setHex(0xffdf9a);
      this.dyn.lampBulbsMat.emissiveIntensity = 2.25;
    } else {
      this.dyn.lampBulbsMat.color.setRGB(0.50, 0.52, 0.56);
      this.dyn.lampBulbsMat.emissiveIntensity = 0;
    }
    if (this.dyn.lampPoolsMesh) {
      this.dyn.lampPoolsMesh.visible = lampsLit && state.nightFactor > 0.20;
      (this.dyn.lampPoolsMesh.material as THREE.MeshBasicMaterial).opacity =
        state.nightFactor * (state.isWet ? 0.38 : 0.25);
    }

    // Hazard blinkers on parked cars
    const hazardOn = Math.sin(state.simTime * 6.5) > 0.0;
    this.dyn.parkedHazardsMat.color.setHex(hazardOn ? 0xff981a : 0x553308);
    this.dyn.parkedHazardsMat.emissiveIntensity = hazardOn ? 2.0 : 0;

    // Water subtle shimmer
    if (this.dyn.waterMesh) {
      const shimmer = 0.92 + 0.08 * Math.sin(state.simTime * 1.6);
      (this.dyn.waterMesh.material as THREE.MeshStandardMaterial).color.setRGB(
        (26 / 255) * shimmer,
        (92 / 255) * shimmer,
        (126 / 255) * shimmer,
      );
    }

    // Halic ferry cruise
    if (this.dyn.ferryGroup) {
      const span = this.dyn.ferrySpanZ;
      const fz = ((state.simTime * 5.5) % (span * 0.72)) - span * 0.36;
      this.dyn.ferryGroup.position.z = fz;
    }

    // Turkish flag wave
    for (const s of this.dyn.flagStrips) {
      s.mesh.position.z = s.baseZ + Math.sin(state.simTime * 4.5 - s.idx * 0.7) * 0.14;
    }

    // Aviation beacons
    for (const b of this.dyn.skyBeacons) {
      b.mesh.visible = Math.sin(state.simTime * 3.2 + b.style) > 0.15;
    }
  }
}

function createSkyDomeGeometry(): THREE.BufferGeometry {
  const R = 750.0;
  const segs = 24;
  const ringY = [-0.25 * R, 0.02 * R, 0.42 * R, 0.98 * R];
  const ringR = [R, R, R * 0.86, 0.08 * R];
  const pos: number[] = [];
  const col: number[] = [];
  for (let band = 0; band < 3; band++) {
    for (let i = 0; i < segs; i++) {
      const a0 = (i * 2 * Math.PI) / segs;
      const a1 = ((i + 1) * 2 * Math.PI) / segs;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);

      const x00 = c0 * ringR[band];
      const y00 = ringY[band];
      const z00 = s0 * ringR[band];
      const x10 = c1 * ringR[band];
      const y10 = ringY[band];
      const z10 = s1 * ringR[band];
      const x11 = c1 * ringR[band + 1];
      const y11 = ringY[band + 1];
      const z11 = s1 * ringR[band + 1];
      const x01 = c0 * ringR[band + 1];
      const y01 = ringY[band + 1];
      const z01 = s0 * ringR[band + 1];

      pos.push(x00, y00, z00, x10, y10, z10, x11, y11, z11);
      pos.push(x00, y00, z00, x11, y11, z11, x01, y01, z01);
      for (let k = 0; k < 18; k++) col.push(0.5);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return geo;
}

function updateSkyDomeColors(geo: THREE.BufferGeometry, state: FrameState): void {
  const attr = geo.getAttribute('color') as THREE.BufferAttribute;
  const arr = attr.array as Float32Array;
  const warm = Math.max(0, Math.min(1, state.warmth));
  const night = Math.max(0, Math.min(1, state.nightFactor));
  const hr = Math.min(1, state.horizonR / 255 + warm * 0.14);
  const hg = Math.min(1, state.horizonG / 255 + warm * 0.05);
  const hb = Math.max(0, state.horizonB / 255 - warm * 0.05);
  const zr = Math.max(0, state.zenithR / 255 - night * 0.04);
  const zg = Math.max(0, state.zenithG / 255 - night * 0.02);
  const zb = Math.min(1, state.zenithB / 255 + night * 0.05);
  const mr = hr * 0.55 + zr * 0.45;
  const mg = hg * 0.55 + zg * 0.45;
  const mb = hb * 0.55 + zb * 0.45;

  const rr = [hr, hr, mr, zr];
  const rg = [hg, hg, mg, zg];
  const rb = [hb, hb, mb, zb];

  const segs = 24;
  let off = 0;
  for (let band = 0; band < 3; band++) {
    const r0 = rr[band];
    const g0 = rg[band];
    const b0 = rb[band];
    const r1 = rr[band + 1];
    const g1 = rg[band + 1];
    const b1 = rb[band + 1];
    for (let i = 0; i < segs; i++) {
      // tri 1: b0, b0, b1
      arr[off++] = r0;
      arr[off++] = g0;
      arr[off++] = b0;
      arr[off++] = r0;
      arr[off++] = g0;
      arr[off++] = b0;
      arr[off++] = r1;
      arr[off++] = g1;
      arr[off++] = b1;
      // tri 2: b0, b1, b1
      arr[off++] = r0;
      arr[off++] = g0;
      arr[off++] = b0;
      arr[off++] = r1;
      arr[off++] = g1;
      arr[off++] = b1;
      arr[off++] = r1;
      arr[off++] = g1;
      arr[off++] = b1;
    }
  }
  attr.needsUpdate = true;
}

function buildTerrainGeometry(terrain: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < terrain.length; i += 9) {
    const x0 = terrain[i];
    const z0 = terrain[i + 1];
    const x1 = terrain[i + 2];
    const z1 = terrain[i + 3];
    const y00 = terrain[i + 4];
    const y10 = terrain[i + 5];
    const y11 = terrain[i + 6];
    const y01 = terrain[i + 7];
    const landType = Math.round(terrain[i + 8]);

    let br = 94;
    let bg = 104;
    let bb = 86;
    if (landType === 2) {
      br = 26;
      bg = 74;
      bb = 104;
    } else if (landType === 1) {
      br = 68;
      bg = 114;
      bb = 60;
    }

    const dx = x1 - x0;
    const dz = z1 - z0;
    let nx = dx > 0.01 ? ((y00 - y10 + (y01 - y11)) * 0.5) / dx : 0;
    let nz = dz > 0.01 ? ((y00 - y01 + (y10 - y11)) * 0.5) / dz : 0;
    let ny = 1.0;
    const nlen = Math.hypot(nx, ny, nz);
    if (nlen > 0.001) {
      nx /= nlen;
      ny /= nlen;
      nz /= nlen;
    }
    const sunDot = nx * 0.48 + ny * 0.78 + nz * 0.40;
    const shade = 0.74 + 0.34 * Math.max(-0.35, Math.min(1.0, sunDot));

    const r = clampU8(br * shade);
    const g = clampU8(bg * shade);
    const b = clampU8(bb * shade);
    gb.pushTri(x0, y00, z0, x0, y01, z1, x1, y11, z1, r, g, b, nx, ny, nz);
    gb.pushTri(x0, y00, z0, x1, y11, z1, x1, y10, z0, r, g, b, nx, ny, nz);
  }
  return gb.toGeometry();
}

function buildParkGeometry(parks: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < parks.length; i += 10) {
    const kind = Math.round(parks[i + 9]);
    const pr = kind === 1 ? 46 : kind === 2 ? 74 : 66;
    const pg = kind === 1 ? 88 : kind === 2 ? 104 : 120;
    const pb = kind === 1 ? 44 : kind === 2 ? 66 : 58;
    gb.pushTri(
      parks[i],
      parks[i + 1],
      parks[i + 2],
      parks[i + 3],
      parks[i + 4],
      parks[i + 5],
      parks[i + 6],
      parks[i + 7],
      parks[i + 8],
      pr,
      pg,
      pb,
    );
  }
  return gb.toGeometry();
}

function buildWaterGeometry(water: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < water.length; i += 7) {
    const wy = water[i + 6] + 0.15;
    gb.pushTri(water[i], wy, water[i + 1], water[i + 2], wy, water[i + 3], water[i + 4], wy, water[i + 5], 255, 255, 255);
  }
  return gb.toGeometry();
}

function buildMainRoadGeometry(route: Float32Array): THREE.BufferGeometry | null {
  const n = route.length / ROUTE_STRIDE;
  if (n < 2) return null;
  const gb = new GeometryBuilder();

  const pushStrip = (
    x1: number,
    y1: number,
    z1: number,
    rx1: number,
    rz1: number,
    x2: number,
    y2: number,
    z2: number,
    rx2: number,
    rz2: number,
    offA: number,
    offB: number,
    dyA: number,
    dyB: number,
    r: number,
    g: number,
    b: number,
  ): void => {
    gb.pushQuad(
      x1 + rx1 * offA,
      y1 + dyA,
      z1 + rz1 * offA,
      x1 + rx1 * offB,
      y1 + dyB,
      z1 + rz1 * offB,
      x2 + rx2 * offB,
      y2 + dyB,
      z2 + rz2 * offB,
      x2 + rx2 * offA,
      y2 + dyA,
      z2 + rz2 * offA,
      r,
      g,
      b,
    );
  };

  const ay = 0.02;

  for (let i = 0; i < n - 1; i++) {
    const a = i * ROUTE_STRIDE;
    const b = (i + 1) * ROUTE_STRIDE;
    const x1 = route[a];
    const y1 = route[a + 1];
    const z1 = route[a + 2];
    const cum1 = route[a + 3];
    const rx1 = route[a + 4];
    const rz1 = route[a + 5];
    const br1 = route[a + 6] > 0.5;
    const hw1 = route[a + 7] > 0.5 ? route[a + 7] : 7.2;

    const x2 = route[b];
    const y2 = route[b + 1];
    const z2 = route[b + 2];
    const rx2 = route[b + 4];
    const rz2 = route[b + 5];
    const br2 = route[b + 6] > 0.5;
    const hw2 = route[b + 7] > 0.5 ? route[b + 7] : 7.2;
    const hw = 0.5 * (hw1 + hw2);
    const laneMid = hw * 0.5;
    const dLo = laneMid - 0.11;
    const dHi = laneMid + 0.11;

    const drawDash = Math.floor(cum1 / 8.0) % 2 === 0;
    const ar = 56;
    const ag = 59;
    const ab = 65;
    const wr = drawDash ? 222 : ar;
    const wg = drawDash ? 225 : ag;
    const wb = drawDash ? 228 : ab;

    if (br1 || br2) {
      const swOuter = hw + 2.4;
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -swOuter - 0.45, -swOuter, 1.05, 1.05, 178, 180, 184);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -swOuter, -hw - 0.3, 0.16, 0.16, 148, 150, 153);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -hw - 0.3, -hw, 0.16, ay, 118, 120, 126);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -hw, -dHi, ay, ay, ar, ag, ab);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -dHi, -dLo, ay, ay, wr, wg, wb);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -dLo, -0.22, ay, ay, ar, ag, ab);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.22, -0.07, ay, ay, 216, 172, 34);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.07, 0.07, ay, ay, ar, ag, ab);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, 0.07, 0.22, ay, ay, 216, 172, 34);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, 0.22, dLo, ay, ay, ar, ag, ab);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, dLo, dHi, ay, ay, wr, wg, wb);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, dHi, hw, ay, ay, ar, ag, ab);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, hw, hw + 0.3, ay, 0.16, 118, 120, 126);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, hw + 0.3, swOuter, 0.16, 0.16, 148, 150, 153);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, swOuter, swOuter + 0.45, 1.05, 1.05, 178, 180, 184);

      const my = 0.5 * (y1 + y2);
      const edgeOff = swOuter + 0.45;
      gb.pushQuad(
        x1 - rx1 * edgeOff,
        my - 2.2,
        z1 - rz1 * edgeOff,
        x1 - rx1 * edgeOff,
        my + 1.05,
        z1 - rz1 * edgeOff,
        x2 - rx2 * edgeOff,
        my + 1.05,
        z2 - rz2 * edgeOff,
        x2 - rx2 * edgeOff,
        my - 2.2,
        z2 - rz2 * edgeOff,
        152,
        154,
        160,
      );
      gb.pushQuad(
        x2 + rx2 * edgeOff,
        my - 2.2,
        z2 + rz2 * edgeOff,
        x2 + rx2 * edgeOff,
        my + 1.05,
        z2 + rz2 * edgeOff,
        x1 + rx1 * edgeOff,
        my + 1.05,
        z1 + rz1 * edgeOff,
        x1 + rx1 * edgeOff,
        my - 2.2,
        z1 + rz1 * edgeOff,
        152,
        154,
        160,
      );

      if (i % 5 === 0 && y1 > 4.0) {
        const pierH = y1 - 0.5;
        gb.pushBox(x1 - rx1 * 4.5, pierH * 0.5, z1 - rz1 * 4.5, 2.2, pierH, 2.2, 145, 148, 154);
        gb.pushBox(x1 + rx1 * 4.5, pierH * 0.5, z1 + rz1 * 4.5, 2.2, pierH, 2.2, 145, 148, 154);
      }
    } else {
      const swOuter = hw + 3.4;
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -swOuter - 4.5, -swOuter, -2.5, 0.16, 90, 100, 82);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -swOuter, -hw - 0.3, 0.16, 0.16, 148, 150, 153);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -hw - 0.3, -hw, 0.16, ay, 118, 120, 126);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -hw, -dHi, ay, ay, ar, ag, ab);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -dHi, -dLo, ay, ay, wr, wg, wb);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -dLo, -0.22, ay, ay, ar, ag, ab);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.22, -0.07, ay, ay, 216, 172, 34);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, -0.07, 0.07, ay, ay, ar, ag, ab);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, 0.07, 0.22, ay, ay, 216, 172, 34);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, 0.22, dLo, ay, ay, ar, ag, ab);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, dLo, dHi, ay, ay, wr, wg, wb);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, dHi, hw, ay, ay, ar, ag, ab);

      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, hw, hw + 0.3, ay, 0.16, 118, 120, 126);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, hw + 0.3, swOuter, 0.16, 0.16, 148, 150, 153);
      pushStrip(x1, y1, z1, rx1, rz1, x2, y2, z2, rx2, rz2, swOuter, swOuter + 4.5, 0.16, -2.5, 90, 100, 82);
    }
  }

  return gb.toGeometry();
}

function buildSideRoadsGeometry(roads: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < roads.length; i += 9) {
    const x1 = roads[i];
    const y1 = roads[i + 1];
    const z1 = roads[i + 2];
    const x2 = roads[i + 3];
    const y2 = roads[i + 4];
    const z2 = roads[i + 5];
    const hw = roads[i + 6];
    const roadClass = Math.round(roads[i + 7]);
    const isBridge = roads[i + 8] > 0.5;

    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.1) continue;
    const rx = -dz / len;
    const rz = dx / len;
    const baseA = roadClass <= 1 ? 58 : 66;
    const ay = 0.05;

    gb.pushQuad(
      x1 - rx * hw,
      y1 + ay,
      z1 - rz * hw,
      x1 + rx * hw,
      y1 + ay,
      z1 + rz * hw,
      x2 + rx * hw,
      y2 + ay,
      z2 + rz * hw,
      x2 - rx * hw,
      y2 + ay,
      z2 - rz * hw,
      baseA,
      baseA + 3,
      baseA + 8,
    );

    if (roadClass <= 1) {
      gb.pushQuad(
        x1 - rx * 0.1,
        y1 + ay + 0.02,
        z1 - rz * 0.1,
        x1 + rx * 0.1,
        y1 + ay + 0.02,
        z1 + rz * 0.1,
        x2 + rx * 0.1,
        y2 + ay + 0.02,
        z2 + rz * 0.1,
        x2 - rx * 0.1,
        y2 + ay + 0.02,
        z2 - rz * 0.1,
        212,
        186,
        62,
      );
    }

    if (isBridge) {
      const my = 0.5 * (y1 + y2);
      gb.pushQuad(
        x1 - rx * (hw + 0.3),
        y1 + 0.48,
        z1 - rz * (hw + 0.3),
        x1 - rx * hw,
        y1 + 0.48,
        z1 - rz * hw,
        x2 - rx * hw,
        y2 + 0.48,
        z2 - rz * hw,
        x2 - rx * (hw + 0.3),
        y2 + 0.48,
        z2 - rz * (hw + 0.3),
        168,
        170,
        176,
      );
      gb.pushQuad(
        x1 + rx * hw,
        y1 + 0.48,
        z1 + rz * hw,
        x1 + rx * (hw + 0.3),
        y1 + 0.48,
        z1 + rz * (hw + 0.3),
        x2 + rx * (hw + 0.3),
        y2 + 0.48,
        z2 + rz * (hw + 0.3),
        x2 + rx * hw,
        y2 + 0.48,
        z2 + rz * hw,
        168,
        170,
        176,
      );
      gb.pushQuad(
        x1 - rx * (hw + 0.3),
        my - 1.3,
        z1 - rz * (hw + 0.3),
        x1 - rx * (hw + 0.3),
        my + 0.48,
        z1 - rz * (hw + 0.3),
        x2 - rx * (hw + 0.3),
        my + 0.48,
        z2 - rz * (hw + 0.3),
        x2 - rx * (hw + 0.3),
        my - 1.3,
        z2 - rz * (hw + 0.3),
        142,
        144,
        150,
      );
      gb.pushQuad(
        x2 + rx * (hw + 0.3),
        my - 1.3,
        z2 + rz * (hw + 0.3),
        x2 + rx * (hw + 0.3),
        my + 0.48,
        z2 + rz * (hw + 0.3),
        x1 + rx * (hw + 0.3),
        my + 0.48,
        z1 + rz * (hw + 0.3),
        x1 + rx * (hw + 0.3),
        my - 1.3,
        z1 + rz * (hw + 0.3),
        142,
        144,
        150,
      );
    }
  }
  return gb.toGeometry();
}

function buildPolyBuildingsGeometry(
  world: StaticWorldBuffers,
  nightWinGeo: GeometryBuilder,
): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  const pb = world.polyBuildings;
  const verts = world.bldVerts;
  const tris = world.bldTris;

  const pushWallBand = (
    target: GeometryBuilder,
    x1: number,
    z1: number,
    x2: number,
    z2: number,
    y0: number,
    y1: number,
    nx: number,
    nz: number,
    r: number,
    g: number,
    b: number,
    aoBot = 1.0,
    aoTop = 1.0,
  ): void => {
    if (aoBot >= 0.999 && aoTop >= 0.999) {
      target.pushQuad(x1, y0, z1, x1, y1, z1, x2, y1, z2, x2, y0, z2, r, g, b, nx, 0, nz);
    } else {
      const rb = (r * aoBot) / 255;
      const gbCol = (g * aoBot) / 255;
      const bb = (b * aoBot) / 255;
      const rt = (r * aoTop) / 255;
      const gt = (g * aoTop) / 255;
      const bt = (b * aoTop) / 255;
      target.pushQuadVertCols(
        x1, y0, z1, rb, gbCol, bb,
        x1, y1, z1, rt, gt, bt,
        x2, y1, z2, rt, gt, bt,
        x2, y0, z2, rb, gbCol, bb,
        nx, 0, nz,
      );
    }
  };

  for (let idx = 0; idx < pb.length; idx += 11) {
    const cx = pb[idx];
    const baseY = pb[idx + 1];
    const cz = pb[idx + 2];
    const radius = pb[idx + 3];
    const height = pb[idx + 4];
    const kind = Math.round(pb[idx + 5]);
    const colorIdx = Math.round(pb[idx + 6]);
    const vStart = Math.round(pb[idx + 7]);
    const vCount = Math.round(pb[idx + 8]);
    const tStart = Math.round(pb[idx + 9]);
    const tCount = Math.round(pb[idx + 10]);
    const seed = Math.floor(idx / 11);

    const yBot = baseY - 4.0;
    const yTop = baseY + height;

    for (let v = 0; v < vCount; v++) {
      const v0 = (vStart + v) * 2;
      const v1 = (vStart + ((v + 1) % vCount)) * 2;
      const x1 = verts[v0];
      const z1 = verts[v0 + 1];
      const x2 = verts[v1];
      const z2 = verts[v1 + 1];
      const dx = x2 - x1;
      const dz = z2 - z1;
      const elen = Math.hypot(dx, dz);
      if (elen < 0.05) continue;
      const nx = dz / elen;
      const nz = -dx / elen;
      const shade = 0.86 + 0.14 * Math.max(-0.45, nx * 0.52 + nz * 0.68);

      if (kind === 2) {
        const gr = colorIdx === 0 ? 58 : colorIdx === 1 ? 70 : 48;
        const gg = colorIdx === 0 ? 84 : colorIdx === 1 ? 94 : 72;
        const gbl = colorIdx === 0 ? 116 : colorIdx === 1 ? 112 : 98;
        const bandH = 4.2;
        let cur = yBot;
        let floorI = 0;
        while (cur < yTop - 0.1) {
          const nxt = Math.min(yTop, cur + bandH);
          const isMullion = cur >= baseY && floorI % 2 === 1 && nxt - cur > 1.2;
          const lit = isMullion && ((seed + floorI + colorIdx) % 2 === 0);
          if (lit) {
            pushWallBand(nightWinGeo, x1, z1, x2, z2, cur, nxt, nx, nz, 255, 255, 255);
          } else if (isMullion) {
            pushWallBand(
              gb,
              x1,
              z1,
              x2,
              z2,
              cur,
              nxt,
              nx,
              nz,
              clampU8((gr + 34) * shade),
              clampU8((gg + 34) * shade),
              clampU8((gbl + 32) * shade),
            );
          } else {
            pushWallBand(
              gb,
              x1,
              z1,
              x2,
              z2,
              cur,
              nxt,
              nx,
              nz,
              clampU8(gr * shade),
              clampU8(gg * shade),
              clampU8(gbl * shade),
            );
          }
          cur = nxt;
          floorI++;
        }
      } else if (kind === 1) {
        const midLo = baseY + height * 0.4;
        const midHi = baseY + height * 0.62;
        pushWallBand(gb, x1, z1, x2, z2, yBot, midLo, nx, nz, clampU8(232 * shade), clampU8(222 * shade), clampU8(202 * shade));
        pushWallBand(gb, x1, z1, x2, z2, midLo, midHi, nx, nz, clampU8(62 * shade), clampU8(74 * shade), clampU8(88 * shade));
        pushWallBand(gb, x1, z1, x2, z2, midHi, yTop, nx, nz, clampU8(232 * shade), clampU8(222 * shade), clampU8(202 * shade));
      } else {
        let fr = 236;
        let fg = 226;
        let fb = 204;
        if (kind === 3) {
          fr = 186;
          fg = 194;
          fb = 204;
        } else if (kind === 4) {
          fr = 206;
          fg = 184;
          fb = 154;
        } else {
          const m = ((colorIdx % 4) + 4) % 4;
          if (m === 0) {
            fr = 238;
            fg = 228;
            fb = 206;
          } else if (m === 1) {
            fr = 240;
            fg = 222;
            fb = 172;
          } else if (m === 2) {
            fr = 226;
            fg = 176;
            fb = 154;
          } else {
            fr = 202;
            fg = 206;
            fb = 212;
          }
        }
        const gfTop = baseY + Math.min(3.4, height * 0.3);
        pushWallBand(gb, x1, z1, x2, z2, yBot, gfTop, nx, nz, clampU8(68 * shade), clampU8(74 * shade), clampU8(84 * shade), 0.72, 1.0);

        let cur = gfTop;
        let fl = 0;
        while (cur < yTop - 0.1 && fl < 10) {
          const winLo = Math.min(yTop, cur + 1.0);
          const winHi = Math.min(yTop, winLo + 1.15);
          const slabHi = Math.min(yTop, cur + 3.15);
          if (winLo > cur + 0.05) {
            pushWallBand(gb, x1, z1, x2, z2, cur, winLo, nx, nz, clampU8(fr * shade), clampU8(fg * shade), clampU8(fb * shade));
          }
          if (winHi > winLo + 0.05) {
            const warmLit = (seed + fl * 5) % 2 === 0;
            if (warmLit) {
              pushWallBand(nightWinGeo, x1, z1, x2, z2, winLo, winHi, nx, nz, 255, 255, 255);
            } else {
              pushWallBand(gb, x1, z1, x2, z2, winLo, winHi, nx, nz, clampU8(48 * shade), clampU8(60 * shade), clampU8(76 * shade));
            }
          }
          if (slabHi > winHi + 0.05) {
            pushWallBand(gb, x1, z1, x2, z2, winHi, slabHi, nx, nz, clampU8(fr * shade), clampU8(fg * shade), clampU8(fb * shade));
          }
          cur = slabHi;
          fl++;
        }
        if (cur < yTop - 0.05) {
          pushWallBand(gb, x1, z1, x2, z2, cur, yTop, nx, nz, clampU8(fr * shade), clampU8(fg * shade), clampU8(fb * shade));
        }
      }
    }

    // Roof triangles
    const ry = baseY + height;
    const rr = kind === 2 ? 54 : kind === 1 ? 216 : kind === 3 ? 156 : colorIdx % 2 === 0 ? 166 : 174;
    const rg = kind === 2 ? 68 : kind === 1 ? 206 : kind === 3 ? 160 : colorIdx % 2 === 0 ? 76 : 172;
    const rb = kind === 2 ? 82 : kind === 1 ? 186 : kind === 3 ? 166 : colorIdx % 2 === 0 ? 52 : 166;
    for (let t = 0; t < tCount; t++) {
      const ti = (tStart + t) * 3;
      const ia = Math.round(tris[ti]) * 2;
      const ib = Math.round(tris[ti + 1]) * 2;
      const ic = Math.round(tris[ti + 2]) * 2;
      gb.pushTri(verts[ia], ry, verts[ia + 1], verts[ib], ry, verts[ib + 1], verts[ic], ry, verts[ic + 1], rr, rg, rb);
    }

    // Mosque dome & minaret
    if (kind === 1) {
      const domeR = Math.max(3.5, Math.min(9.0, radius * 0.45));
      gb.pushCylinderY(cx, ry, cz, domeR * 0.4, domeR, domeR * 0.75, 8, 94, 108, 122);
      const mx = cx + domeR * 0.95;
      const mz = cz + domeR * 0.95;
      gb.pushCylinderY(mx, baseY, mz, 0.75, 1.0, height + 9.0, 8, 232, 224, 206);
      gb.pushCylinderY(mx, baseY + height + 9.0, mz, 0.02, 0.85, 4.2, 8, 74, 86, 100);
    }
  }
  return gb.toGeometry();
}

function buildBoxBuildingsGeometry(blds: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < blds.length; i += 8) {
    const isMosque = blds[i] > 0.5;
    const x = blds[i + 1];
    const y = blds[i + 2];
    const z = blds[i + 3];
    const w = blds[i + 4];
    const h = blds[i + 5];
    const d = blds[i + 6];
    const cidx = Math.round(blds[i + 7]);
    if (isMosque) {
      gb.pushBox(x, y + h * 0.31, z, w, h * 0.62, d, 234, 224, 204);
      const domeR = Math.min(w, d) * 0.36;
      gb.pushCylinderY(x, y + h * 0.62, z, domeR * 0.45, domeR, domeR * 0.8, 8, 94, 108, 122);
      gb.pushCylinderY(x + w * 0.45, y, z + d * 0.45, 0.82, 1.08, h * 1.22, 8, 232, 224, 206);
    } else {
      const r = cidx === 0 ? 240 : cidx === 1 ? 242 : cidx === 2 ? 230 : 202;
      const g = cidx === 0 ? 230 : cidx === 1 ? 226 : cidx === 2 ? 176 : 206;
      const b = cidx === 0 ? 208 : cidx === 1 ? 174 : cidx === 2 ? 154 : 210;
      gb.pushBox(x, y + h * 0.5, z, w, h, d, r, g, b);
      gb.pushBox(x, y + h + 0.55, z, w + 0.25, 0.85, d + 0.25, 176, 78, 52);
    }
  }
  return gb.toGeometry();
}

function buildStopsGeometry(stops: Float32Array, route: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  const nPts = route.length / ROUTE_STRIDE;
  for (let i = 0; i < stops.length; i += 5) {
    const sx = stops[i];
    const sy = stops[i + 1];
    const sz = stops[i + 2];
    const isMajor = stops[i + 3] > 0.5;
    const rdist = stops[i + 4];

    // Find route yaw near rdist
    let yaw = 0;
    for (let j = 0; j < nPts - 1; j++) {
      const d0 = route[j * ROUTE_STRIDE + 3];
      const d1 = route[(j + 1) * ROUTE_STRIDE + 3];
      if (rdist <= d1 || j === nPts - 2) {
        const dx = route[(j + 1) * ROUTE_STRIDE] - route[j * ROUTE_STRIDE];
        const dz = route[(j + 1) * ROUTE_STRIDE + 2] - route[j * ROUTE_STRIDE + 2];
        yaw = Math.atan2(dx, dz);
        break;
      }
      void d0;
    }

    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const wx = (lx: number, lz: number): number => sx + lx * c + lz * s;
    const wz = (lx: number, lz: number): number => sz - lx * s + lz * c;

    // Platform pad + IETT pole + yellow sign + shelter roof/frame
    gb.pushBox(sx, sy + 0.12, sz, 2.2, 0.24, 4.6, 158, 162, 168, yaw);
    gb.pushCylinderY(wx(0.65, 1.95), sy + 0.24, wz(0.65, 1.95), 0.07, 0.07, 3.25, 6, 18, 86, 175);
    gb.pushBox(wx(0.65, 1.95), sy + 3.15, wz(0.65, 1.95), 0.16, 0.64, 0.92, 245, 198, 28, yaw);
    gb.pushBox(wx(-0.65, -1.65), sy + 1.35, wz(-0.65, -1.65), 0.10, 2.4, 0.10, 42, 46, 52, yaw);
    gb.pushBox(wx(-0.65, 1.25), sy + 1.35, wz(-0.65, 1.25), 0.10, 2.4, 0.10, 42, 46, 52, yaw);
    gb.pushBox(wx(-0.65, -0.20), sy + 1.40, wz(-0.65, -0.20), 0.05, 2.15, 2.80, 120, 155, 180, yaw);
    gb.pushBox(wx(-0.35, -0.20), sy + 0.62, wz(-0.35, -0.20), 0.45, 0.10, 2.40, 176, 120, 64, yaw);
    gb.pushBox(wx(0, -0.20), sy + 2.58, wz(0, -0.20), 1.65, 0.12, 3.25, 48, 52, 58, yaw);

    if (isMajor) {
      // Simitci cart
      gb.pushBox(wx(-0.25, -3.45), sy + 0.72, wz(-0.25, -3.45), 0.90, 0.65, 1.40, 205, 36, 36, yaw);
      gb.pushBox(wx(-0.25, -3.45), sy + 1.32, wz(-0.25, -3.45), 0.82, 0.55, 1.32, 240, 242, 245, yaw);
      gb.pushBox(wx(-0.25, -3.83), sy + 2.15, wz(-0.25, -3.83), 1.15, 0.12, 0.76, 210, 38, 38, yaw);
      gb.pushBox(wx(-0.25, -3.07), sy + 2.15, wz(-0.25, -3.07), 1.15, 0.12, 0.76, 246, 246, 246, yaw);
    }
  }
  return gb.toGeometry();
}

function buildLampsGeometry(
  lamps: Float32Array,
  bulbsGeo: GeometryBuilder,
  poolsGeo: GeometryBuilder,
): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < lamps.length; i += 4) {
    const x = lamps[i];
    const y = lamps[i + 1];
    const z = lamps[i + 2];
    const yaw = (lamps[i + 3] * Math.PI) / 180;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const wx = (lx: number, lz: number): number => x + lx * c + lz * s;
    const wz = (lx: number, lz: number): number => z - lx * s + lz * c;

    gb.pushCylinderY(x, y, z, 0.09, 0.14, 6.8, 6, 128, 134, 142);
    gb.pushBox(wx(0, 0.8), y + 6.9, wz(0, 0.8), 0.10, 0.10, 1.6, 128, 134, 142, yaw);
    bulbsGeo.pushBox(wx(0, 1.65), y + 7.06, wz(0, 1.65), 0.36, 0.12, 0.55, 255, 255, 255, yaw);
    poolsGeo.pushCylinderY(wx(0, 2.2), y + 0.04, wz(0, 2.2), 3.4, 3.4, 0.02, 8, 255, 255, 255);
  }
  return gb.toGeometry();
}

function buildTreesGeometry(trees: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < trees.length; i += 5) {
    const x = trees[i];
    const y = trees[i + 1];
    const z = trees[i + 2];
    const h = trees[i + 3];
    const variant = Math.round(trees[i + 4]);
    const trunkH = h * 0.38;
    gb.pushCylinderY(x, y, z, 0.18, 0.28, trunkH, 6, 94, 68, 46);
    if (variant === 2) {
      gb.pushCylinderY(x, y + trunkH * 0.85, z, 0.22, 1.15, h * 0.72, 7, 44, 86, 48);
    } else {
      const cr = h * 0.3;
      const g1 = variant === 0 ? 106 : 92;
      const g2 = variant === 0 ? 124 : 112;
      gb.pushBox(x, y + trunkH + cr * 0.55, z, cr * 1.7, cr * 1.5, cr * 1.7, 52, g1, 46);
      gb.pushBox(x + cr * 0.35, y + trunkH + cr * 0.9, z - cr * 0.25, cr * 1.2, cr * 1.1, cr * 1.2, 64, g2, 52);
    }
  }
  return gb.toGeometry();
}

function buildCrosswalksGeometry(cw: Float32Array, tlights: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  const src = cw.length > 0 ? cw : tlights;
  const stride = cw.length > 0 ? 4 : 6;
  for (let i = 0; i < src.length; i += stride) {
    const x = src[i];
    const y = src[i + 1];
    const z = src[i + 2];
    const yaw = (src[i + 3] * Math.PI) / 180;
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    for (let k = -3; k <= 2; k++) {
      const lx = k * 2.1 + 1.05;
      const lz = -2.5;
      gb.pushBox(x + lx * c + lz * s, y + 0.04, z - lx * s + lz * c, 0.85, 0.03, 2.8, 224, 226, 230, yaw);
    }
  }
  return gb.toGeometry();
}

function buildHistoricWallsGeometry(osmWalls: Float32Array, lmWalls: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < osmWalls.length; i += 7) {
    const x1 = osmWalls[i];
    const y1 = osmWalls[i + 1];
    const z1 = osmWalls[i + 2];
    const x2 = osmWalls[i + 3];
    const y2 = osmWalls[i + 4];
    const z2 = osmWalls[i + 5];
    const h = osmWalls[i + 6];
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    if (len < 0.2) continue;
    const yaw = Math.atan2(dx, dz);
    const mx = 0.5 * (x1 + x2);
    const my = 0.5 * (y1 + y2);
    const mz = 0.5 * (z1 + z2);
    gb.pushBox(mx, my + h * 0.5, mz, 3.2, h, len, 188, 174, 148, yaw);
    gb.pushBox(mx, my + h * 0.4, mz, 3.35, h * 0.14, len, 154, 88, 66, yaw);
  }
  for (let i = 0; i < lmWalls.length; i += 5) {
    const x = lmWalls[i];
    const y = lmWalls[i + 1];
    const z = lmWalls[i + 2];
    const yaw = (lmWalls[i + 3] * Math.PI) / 180;
    const len = lmWalls[i + 4];
    gb.pushBox(x, y + 5.2, z, 3.8, 10.4, len, 188, 174, 148, yaw);
    gb.pushBox(x, y + 3.6, z, 3.92, 0.9, len, 154, 88, 66, yaw);
    gb.pushBox(x, y + 7.2, z, 3.92, 0.9, len, 154, 88, 66, yaw);
  }
  return gb.toGeometry();
}

function buildParkedCarsGeometry(cars: Float32Array, hazardsGeo: GeometryBuilder): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < cars.length; i += 6) {
    const cx = cars[i];
    const cy = cars[i + 1];
    const cz = cars[i + 2];
    const yaw = (cars[i + 3] * Math.PI) / 180;
    const cidx = Math.round(cars[i + 5]);
    const r = cidx === 0 ? 232 : cidx === 1 ? 176 : cidx === 2 ? 44 : 185;
    const g = cidx === 0 ? 234 : cidx === 1 ? 182 : cidx === 2 ? 72 : 52;
    const b = cidx === 0 ? 238 : cidx === 1 ? 190 : cidx === 2 ? 118 : 52;

    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const wx = (lx: number, lz: number): number => cx + lx * c + lz * s;
    const wz = (lx: number, lz: number): number => cz - lx * s + lz * c;

    gb.pushBox(wx(-0.85, 1.3), cy + 0.32, wz(-0.85, 1.3), 0.24, 0.64, 0.64, 25, 25, 28, yaw);
    gb.pushBox(wx(0.85, 1.3), cy + 0.32, wz(0.85, 1.3), 0.24, 0.64, 0.64, 25, 25, 28, yaw);
    gb.pushBox(wx(-0.85, -1.3), cy + 0.32, wz(-0.85, -1.3), 0.24, 0.64, 0.64, 25, 25, 28, yaw);
    gb.pushBox(wx(0.85, -1.3), cy + 0.32, wz(0.85, -1.3), 0.24, 0.64, 0.64, 25, 25, 28, yaw);

    gb.pushBox(cx, cy + 0.68, cz, 1.82, 0.72, 4.1, r, g, b, yaw);
    gb.pushBox(wx(0, -0.25), cy + 1.24, wz(0, -0.25), 1.56, 0.56, 2.2, 34, 40, 48, yaw);

    hazardsGeo.pushBox(wx(-0.78, 2.07), cy + 0.72, wz(-0.78, 2.07), 0.24, 0.16, 0.08, 255, 255, 255, yaw);
    hazardsGeo.pushBox(wx(0.78, 2.07), cy + 0.72, wz(0.78, 2.07), 0.24, 0.16, 0.08, 255, 255, 255, yaw);
    hazardsGeo.pushBox(wx(-0.78, -2.07), cy + 0.72, wz(-0.78, -2.07), 0.24, 0.16, 0.08, 255, 255, 255, yaw);
    hazardsGeo.pushBox(wx(0.78, -2.07), cy + 0.72, wz(0.78, -2.07), 0.24, 0.16, 0.08, 255, 255, 255, yaw);
  }
  return gb.toGeometry();
}

function buildSkyscrapersGeometry(
  skyscrapers: Float32Array,
  nightWinGeo: GeometryBuilder,
): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < skyscrapers.length; i += 7) {
    const x = skyscrapers[i];
    const y = skyscrapers[i + 1];
    const z = skyscrapers[i + 2];
    const w = skyscrapers[i + 3];
    const h = skyscrapers[i + 4];
    const d = skyscrapers[i + 5];
    const style = Math.round(skyscrapers[i + 6]);
    const gr = style === 0 ? 58 : style === 1 ? 70 : 48;
    const gg = style === 0 ? 84 : style === 1 ? 92 : 68;
    const gbl = style === 0 ? 112 : style === 1 ? 108 : 96;
    const h1 = h * 0.62;
    const h2 = h * 0.38;
    gb.pushBox(x, y + h1 * 0.5, z, w, h1, d, gr, gg, gbl);
    gb.pushBox(x, y + h1 + h2 * 0.5, z, w * 0.78, h2, d * 0.78, gr + 10, gg + 12, gbl + 14);

    const bands = Math.min(12, Math.floor(h / 9.0));
    for (let b = 1; b < bands; b++) {
      const by = y + b * 8.5;
      const bw = by < y + h1 ? w : w * 0.78;
      const bd = by < y + h1 ? d : d * 0.78;
      if ((b + style) % 2 === 0) {
        nightWinGeo.pushBox(x, by, z, bw + 0.18, 1.4, bd + 0.18, 255, 255, 255);
      } else {
        gb.pushBox(x, by, z, bw + 0.16, 0.7, bd + 0.16, 145, 162, 178);
      }
    }
    gb.pushCylinderY(x, y + h, z, 0.22, 0.45, 12.0, 6, 170, 176, 184);
  }
  return gb.toGeometry();
}

function buildGantriesGeometry(gantries: Float32Array): THREE.BufferGeometry | null {
  const gb = new GeometryBuilder();
  for (let i = 0; i < gantries.length; i += 5) {
    const x = gantries[i];
    const y = gantries[i + 1];
    const z = gantries[i + 2];
    const yaw = (gantries[i + 3] * Math.PI) / 180;
    const variant = Math.round(gantries[i + 4]);
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const wx = (lx: number, lz: number): number => x + lx * c + lz * s;
    const wz = (lx: number, lz: number): number => z - lx * s + lz * c;

    gb.pushCylinderY(wx(-8.2, 0), y, wz(-8.2, 0), 0.22, 0.26, 6.4, 6, 142, 148, 156);
    gb.pushCylinderY(wx(8.2, 0), y, wz(8.2, 0), 0.22, 0.26, 6.4, 6, 142, 148, 156);
    gb.pushBox(x, y + 6.2, z, 17.0, 0.42, 0.42, 148, 154, 162, yaw);

    const sr = variant === 0 ? 24 : 20;
    const sg = variant === 0 ? 112 : 82;
    const sb = variant === 0 ? 62 : 168;
    gb.pushBox(wx(3.2, -0.3), y + 5.9, wz(3.2, -0.3), 5.2, 1.65, 0.14, sr, sg, sb, yaw);
    gb.pushBox(wx(-3.2, -0.3), y + 5.9, wz(-3.2, -0.3), 4.4, 1.65, 0.14, 20, 82, 168, yaw);
    gb.pushBox(wx(3.2, -0.38), y + 6.18, wz(3.2, -0.38), 3.8, 0.22, 0.03, 240, 242, 245, yaw);
    gb.pushBox(wx(3.2, -0.38), y + 5.66, wz(3.2, -0.38), 2.6, 0.2, 0.03, 240, 242, 245, yaw);
    gb.pushBox(wx(-3.2, -0.38), y + 5.95, wz(-3.2, -0.38), 2.8, 0.24, 0.03, 240, 242, 245, yaw);
  }
  return gb.toGeometry();
}

function buildFerryMesh(): THREE.Group {
  const g = new THREE.Group();
  g.position.x = -18.0;
  const gb = new GeometryBuilder();
  gb.pushBox(0, 0.45, 0, 8.2, 1.1, 34.0, 165, 42, 42);
  gb.pushBox(0, 2.1, 0, 8.4, 2.4, 33.0, 238, 240, 244);
  gb.pushBox(0, 4.3, -1.0, 6.8, 2.2, 24.0, 234, 236, 240);
  gb.pushBox(0, 4.4, -1.0, 6.95, 0.9, 20.5, 240, 210, 135);
  gb.pushCylinderY(0, 5.4, 2.0, 0.95, 1.15, 3.8, 8, 238, 186, 32);
  gb.pushCylinderY(0, 9.0, 2.0, 1.0, 1.0, 0.6, 8, 34, 36, 40);
  const geo = gb.toGeometry();
  if (geo) {
    const hull = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.12, fog: true }),
    );
    hull.castShadow = true;
    hull.receiveShadow = true;
    g.add(hull);
  }
  const wake = new THREE.Mesh(
    new THREE.PlaneGeometry(5.2, 24.0),
    new THREE.MeshBasicMaterial({ color: 0xb9d4e0, transparent: true, opacity: 0.51, fog: true }),
  );
  wake.rotation.x = -Math.PI / 2;
  wake.position.set(0, 0.04, -22.0);
  g.add(wake);
  return g;
}
