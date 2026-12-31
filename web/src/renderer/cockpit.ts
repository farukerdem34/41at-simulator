import * as THREE from 'three';
import type { FrameState } from '../wasm/bridge.ts';
import { computeBeamIntensity, createHeadlightRig, type HeadlightRig } from './lightEffects.ts';
import { PlayerBusModel } from './playerBus.ts';

function applyDirectionalShading(geo: THREE.BufferGeometry, srgbHex: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const base = new THREE.Color().setHex(srgbHex, THREE.SRGBColorSpace);
  const colors = new Float32Array(pos.count * 3);

  for (let i = 0; i < pos.count; i++) {
    const nx = norm.getX(i);
    const ny = norm.getY(i);
    const nz = norm.getZ(i);

    let shade = 0.94;
    if (ny > 0.5) {
      shade = 1.06;
    } else if (ny < -0.5) {
      shade = 0.86;
    } else if (nz < -0.5) {
      // Faces driver (-Z): well-lit cabin side
      shade = 1.02;
    } else if (nz > 0.5) {
      shade = 0.90;
    } else if (Math.abs(nx) > 0.5) {
      shade = 0.94;
    }

    colors[i * 3 + 0] = Math.min(1, base.r * shade);
    colors[i * 3 + 1] = Math.min(1, base.g * shade);
    colors[i * 3 + 2] = Math.min(1, base.b * shade);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function drawClusterDial(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  frac: number,
  tickCount: number,
  redFromTick: number,
  labels: string[],
  labelStep: number,
  caption: string,
  backlit: number,
): void {
  // Subtle dial face gradient with warm 90s IETT amber-emerald backlight
  const faceGrad = ctx.createRadialGradient(cx, cy, 8, cx, cy, radius);
  faceGrad.addColorStop(0, backlit > 0.2 ? '#1e2a2c' : '#181e28');
  faceGrad.addColorStop(0.78, backlit > 0.2 ? '#152022' : '#131822');
  faceGrad.addColorStop(1, '#0e121a');
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  // Outer brushed bezel & inner accent ring
  ctx.strokeStyle = '#6f7c94';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = backlit > 0.2 ? 'rgba(245, 198, 28, 0.28)' : '#323c4e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, radius - 4, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i <= tickCount; i++) {
    const t = i / tickCount;
    const ang = ((135 + t * 270) * Math.PI) / 180;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const major = i % labelStep === 0;
    const isRed = redFromTick >= 0 && i >= redFromTick;
    const rOuter = radius - 8;
    const rInner = major ? radius - 25 : radius - 16;
    ctx.strokeStyle = isRed
      ? '#ff604a'
      : major
        ? backlit > 0.2
          ? '#ffe4a8'
          : '#eef2f8'
        : backlit > 0.2
          ? '#7fa89a'
          : '#8492a8';
    ctx.lineWidth = major ? 3.5 : 1.8;
    ctx.beginPath();
    ctx.moveTo(cx + ca * rInner, cy + sa * rInner);
    ctx.lineTo(cx + ca * rOuter, cy + sa * rOuter);
    ctx.stroke();

    if (major) {
      const li = Math.floor(i / labelStep);
      if (li < labels.length) {
        const rTxt = radius - 40;
        ctx.fillStyle = isRed ? '#ff7c6a' : backlit > 0.2 ? '#ffd98a' : '#e4eaf4';
        ctx.font = 'bold 15px "JetBrains Mono", "SF Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labels[li], cx + ca * rTxt, cy + sa * rTxt);
      }
    }
  }

  ctx.fillStyle = backlit > 0.2 ? '#8ec8b4' : '#96a4bc';
  ctx.font = 'bold 13px "Inter", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(caption, cx, cy + radius * 0.48);

  const clamped = Math.max(0, Math.min(1, frac));
  const needleAng = ((135 + clamped * 270) * Math.PI) / 180;
  const nx = Math.cos(needleAng);
  const ny = Math.sin(needleAng);

  // Subtle shadow under needle
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx - nx * 12 + 1.5, cy - ny * 12 + 2);
  ctx.lineTo(cx + nx * (radius - 20) + 1.5, cy + ny * (radius - 20) + 2);
  ctx.stroke();

  ctx.strokeStyle = '#ff6b2c';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(cx - nx * 13, cy - ny * 13);
  ctx.lineTo(cx + nx * (radius - 20), cy + ny * (radius - 20));
  ctx.stroke();

  ctx.fillStyle = '#303846';
  ctx.beginPath();
  ctx.arc(cx, cy, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#dfe6f2';
  ctx.beginPath();
  ctx.arc(cx, cy, 6, 0, Math.PI * 2);
  ctx.fill();
}

export class BusRigRenderer {
  readonly cockpitGroup = new THREE.Group();
  readonly exteriorGroup: THREE.Group;
  private readonly playerBus: PlayerBusModel;
  private readonly fpHeadlights: HeadlightRig = createHeadlightRig({
    singlePool: true,
    poolStart: 6.2,
    poolLength: 36,
    poolWidth: 7.6,
    poolY: 0.1,
    coneLength: 27,
    coneRadius: 3.0,
    lightY: 0.85,
    lensGlow: false,
  });

  private readonly clusterCanvas: HTMLCanvasElement;
  private readonly clusterCtx: CanvasRenderingContext2D;
  private readonly clusterTex: THREE.CanvasTexture;

  private readonly steerWheelGroup = new THREE.Group();
  private readonly leftWiperGroup = new THREE.Group();
  private readonly rightWiperGroup = new THREE.Group();
  private readonly doorLeafFront = new THREE.Group();
  private readonly doorLeafRear = new THREE.Group();
  private readonly handbrakeLever = new THREE.Group();
  private readonly cabinLight: THREE.PointLight;
  private readonly handbrakeTipMat: THREE.MeshStandardMaterial;
  private readonly akbilLedMat: THREE.MeshStandardMaterial;
  private readonly rainStreaksGroup = new THREE.Group();
  private readonly btnDMat: THREE.MeshStandardMaterial;
  private readonly btnNMat: THREE.MeshStandardMaterial;
  private readonly btnRMat: THREE.MeshStandardMaterial;
  private readonly btnDoorMat: THREE.MeshStandardMaterial;
  private readonly btnHeadMat: THREE.MeshStandardMaterial;
  private readonly btnWiperMat: THREE.MeshStandardMaterial;
  private lastClusterRedraw = -1;

  constructor(scene: THREE.Scene) {
    this.cockpitGroup.rotation.order = 'YXZ';
    this.fpHeadlights.group.rotation.order = 'YXZ';
    this.playerBus = new PlayerBusModel();
    this.exteriorGroup = this.playerBus.group;

    // Warm interior cabin fill light so dash & wheel read naturally at dusk/night
    this.cabinLight = new THREE.PointLight(0xffe2b8, 0.25, 4.2, 1.4);
    this.cabinLight.position.set(0.25, 2.78, 4.95);
    this.cockpitGroup.add(this.cabinLight);

    // Cluster CanvasTexture (512x192, crisp 16-bit nearest-pixel gauges)
    this.clusterCanvas = document.createElement('canvas');
    this.clusterCanvas.width = 512;
    this.clusterCanvas.height = 192;
    const ctx = this.clusterCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for cockpit cluster');
    this.clusterCtx = ctx;
    this.clusterCtx.imageSmoothingEnabled = false;
    this.clusterTex = new THREE.CanvasTexture(this.clusterCanvas);
    this.clusterTex.colorSpace = THREE.SRGBColorSpace;
    this.clusterTex.minFilter = THREE.NearestFilter;
    this.clusterTex.magFilter = THREE.NearestFilter;
    this.clusterTex.generateMipmaps = false;

    const shadedBox = (
      w: number,
      h: number,
      d: number,
      colorHex: number,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = this.cockpitGroup,
      roughness = 0.72,
      metalness = 0.08,
    ): THREE.Mesh => {
      const geo = applyDirectionalShading(new THREE.BoxGeometry(w, h, d), colorHex);
      const m = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({
          vertexColors: true,
          roughness,
          metalness,
          fog: false,
        }),
      );
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };

    const flatBox = (
      w: number,
      h: number,
      d: number,
      colorHex: number,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = this.cockpitGroup,
      roughness = 0.45,
      metalness = 0.25,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshStandardMaterial({
          color: colorHex,
          roughness,
          metalness,
          fog: false,
        }),
      );
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };

    // Main dash & sloped upper cowl (readable IETT charcoal-slate palette)
    shadedBox(2.44, 0.44, 0.62, 0x363c46, 0, 1.54, 5.26);
    shadedBox(2.40, 0.08, 0.48, 0x464e5c, 0, 1.78, 5.34);

    // Recessed instrument binnacle framing the cluster screen (never occludes screen)
    shadedBox(0.72, 0.26, 0.08, 0x2a303a, 0.76, 1.89, 5.33); // backing plate behind screen
    shadedBox(0.76, 0.04, 0.28, 0x3d4452, 0.76, 2.02, 5.21); // overhanging sun hood
    shadedBox(0.05, 0.24, 0.24, 0x343a44, 0.76 + 0.34, 1.90, 5.22); // left cheek
    shadedBox(0.05, 0.24, 0.24, 0x343a44, 0.76 - 0.34, 1.90, 5.22); // right cheek
    shadedBox(0.72, 0.03, 0.12, 0x343a44, 0.76, 1.77, 5.23); // lower bezel lip

    // Cluster screen plane facing -Z toward driver, tilted up toward driver's eyes
    const screenMat = new THREE.MeshStandardMaterial({
      map: this.clusterTex,
      emissiveMap: this.clusterTex,
      emissive: 0xffffff,
      emissiveIntensity: 0.92,
      roughness: 0.35,
      metalness: 0.05,
      side: THREE.DoubleSide,
      fog: false,
    });
    const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.60, 0.22), screenMat);
    screenMesh.position.set(0.76, 1.88, 5.24);
    screenMesh.rotation.order = 'YXZ';
    screenMesh.rotation.y = Math.PI;
    screenMesh.rotation.x = (-12 * Math.PI) / 180;
    this.cockpitGroup.add(screenMesh);

    // Center switch console
    const consoleGrp = new THREE.Group();
    consoleGrp.position.set(0.24, 1.745, 5.24);
    consoleGrp.rotation.x = (20 * Math.PI) / 180;
    shadedBox(0.46, 0.055, 0.20, 0x323842, 0, 0, 0, consoleGrp);

    const makeBtnMat = (color: number, emissive: number): THREE.MeshStandardMaterial =>
      new THREE.MeshStandardMaterial({
        color,
        emissive,
        emissiveIntensity: 0,
        roughness: 0.4,
        metalness: 0.1,
        fog: false,
      });

    this.btnDMat = makeBtnMat(0x3acd66, 0x3acd66);
    this.btnNMat = makeBtnMat(0xecb22e, 0xecb22e);
    this.btnRMat = makeBtnMat(0xe4423a, 0xe4423a);
    this.btnDoorMat = makeBtnMat(0x525a68, 0xee802c);
    this.btnHeadMat = makeBtnMat(0x48505e, 0x40caba);
    this.btnWiperMat = makeBtnMat(0x48505e, 0x5eace8);

    const mkBtn = (mat: THREE.MeshStandardMaterial, x: number, w = 0.048): void => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.016, 0.06), mat);
      m.position.set(x, 0.032, -0.02);
      consoleGrp.add(m);
    };
    mkBtn(this.btnDMat, 0.16);
    mkBtn(this.btnNMat, 0.095);
    mkBtn(this.btnRMat, 0.03);
    mkBtn(this.btnDoorMat, -0.055, 0.054);
    mkBtn(this.btnHeadMat, -0.13, 0.042);
    mkBtn(this.btnWiperMat, -0.19, 0.042);
    this.cockpitGroup.add(consoleGrp);

    // Handbrake lever
    shadedBox(0.14, 0.12, 0.32, 0x323842, 1.12, 1.62, 5.04);
    this.handbrakeLever.position.set(1.12, 1.68, 5.04);
    shadedBox(0.028, 0.14, 0.028, 0x444b58, 0, 0.07, 0, this.handbrakeLever, 0.4, 0.4);
    this.handbrakeTipMat = new THREE.MeshStandardMaterial({
      color: 0x545c6a,
      emissive: 0xe4423a,
      emissiveIntensity: 0,
      roughness: 0.45,
      fog: false,
    });
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.045, 0.042), this.handbrakeTipMat);
    tip.position.set(0, 0.15, 0);
    this.handbrakeLever.add(tip);
    this.cockpitGroup.add(this.handbrakeLever);

    // A-pillars, header, visor, ceiling, sills
    shadedBox(0.11, 1.68, 0.14, 0x343a44, 1.24, 2.25, 5.45);
    shadedBox(0.11, 1.68, 0.14, 0x343a44, -1.24, 2.25, 5.45);
    shadedBox(2.58, 0.24, 0.24, 0x383f4a, 0, 3.06, 5.42);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.14, 0.03),
      new THREE.MeshStandardMaterial({ color: 0x202630, roughness: 0.3, transparent: true, opacity: 0.82, fog: false }),
    );
    visor.position.set(0.72, 2.86, 5.30);
    this.cockpitGroup.add(visor);
    shadedBox(2.50, 0.08, 4.20, 0xd2d6dc, 0, 3.16, 3.40, this.cockpitGroup, 0.88, 0.02);
    shadedBox(0.08, 0.55, 2.40, 0x48505c, 1.26, 1.38, 4.20);
    shadedBox(0.08, 0.55, 1.20, 0x48505c, -1.26, 1.38, 3.60);

    // Wing mirrors
    shadedBox(0.04, 0.04, 0.22, 0x323740, 1.38, 2.38, 5.48, this.cockpitGroup, 0.4, 0.45);
    shadedBox(0.10, 0.42, 0.20, 0x2c313a, 1.50, 2.18, 5.54);
    flatBox(0.08, 0.36, 0.02, 0x91a5b6, 1.50, 2.18, 5.43, this.cockpitGroup, 0.12, 0.85);

    shadedBox(0.04, 0.04, 0.32, 0x323740, -1.40, 2.42, 5.58, this.cockpitGroup, 0.4, 0.45);
    shadedBox(0.10, 0.42, 0.20, 0x2c313a, -1.54, 2.20, 5.74);
    flatBox(0.08, 0.36, 0.02, 0x91a5b6, -1.54, 2.20, 5.63, this.cockpitGroup, 0.12, 0.85);

    // Folding 2-leaf front passenger door (-X side)
    const doorGlassMat = new THREE.MeshStandardMaterial({
      color: 0x6e91aa,
      roughness: 0.18,
      metalness: 0.1,
      transparent: true,
      opacity: 0.58,
      fog: false,
    });
    this.doorLeafFront.position.set(-1.24, 1.95, 5.18);
    shadedBox(0.05, 1.95, 0.42, 0xeec01c, 0, 0, -0.22, this.doorLeafFront, 0.38, 0.15);
    const gf = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 0.32), doorGlassMat);
    gf.position.set(0, 0.22, -0.22);
    this.doorLeafFront.add(gf);
    this.cockpitGroup.add(this.doorLeafFront);

    this.doorLeafRear.position.set(-1.24, 1.95, 4.30);
    shadedBox(0.05, 1.95, 0.42, 0xeec01c, 0, 0, 0.22, this.doorLeafRear, 0.38, 0.15);
    const gr = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 0.32), doorGlassMat);
    gr.position.set(0, 0.22, 0.22);
    this.doorLeafRear.add(gr);
    this.cockpitGroup.add(this.doorLeafRear);

    // Yellow handrail & Akbil validator
    shadedBox(0.05, 1.95, 0.05, 0xf0c018, -0.68, 1.98, 4.82, this.cockpitGroup, 0.35, 0.45);
    shadedBox(0.16, 0.24, 0.14, 0xf2be16, -0.76, 1.62, 4.82, this.cockpitGroup, 0.48, 0.1);
    this.akbilLedMat = new THREE.MeshStandardMaterial({
      color: 0x3cc3e1,
      emissive: 0x3cc3e1,
      emissiveIntensity: 0.9,
      roughness: 0.3,
      fog: false,
    });
    const akLed = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, 0.02), this.akbilLedMat);
    akLed.position.set(-0.76, 1.66, 4.74);
    this.cockpitGroup.add(akLed);

    // Steering column + shaded torus steering wheel
    const colGrp = new THREE.Group();
    colGrp.position.set(0.76, 1.70, 4.90);
    colGrp.rotation.x = (48 * Math.PI) / 180;
    const shaftGeo = applyDirectionalShading(new THREE.CylinderGeometry(0.042, 0.056, 0.38, 10), 0x3c424d);
    const shaft = new THREE.Mesh(
      shaftGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.3, fog: false }),
    );
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = 0.21;
    colGrp.add(shaft);

    const hubGeo = applyDirectionalShading(new THREE.CylinderGeometry(0.082, 0.084, 0.046, 12), 0x3c424d);
    const hub = new THREE.Mesh(
      hubGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.15, fog: false }),
    );
    hub.rotation.x = Math.PI / 2;
    this.steerWheelGroup.add(hub);

    const ringPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.01, 12),
      new THREE.MeshStandardMaterial({ color: 0xf0c01e, roughness: 0.38, metalness: 0.2, fog: false }),
    );
    ringPad.rotation.x = Math.PI / 2;
    ringPad.position.z = -0.022;
    this.steerWheelGroup.add(ringPad);

    shadedBox(0.205, 0.032, 0.022, 0x5a6270, -0.12, 0, 0, this.steerWheelGroup, 0.42, 0.35);
    shadedBox(0.205, 0.032, 0.022, 0x5a6270, 0.12, 0, 0, this.steerWheelGroup, 0.42, 0.35);
    shadedBox(0.034, 0.205, 0.022, 0x5a6270, 0, -0.12, 0, this.steerWheelGroup, 0.42, 0.35);

    const rimGeo = applyDirectionalShading(new THREE.TorusGeometry(0.23, 0.02, 8, 28), 0x2e333c);
    const rim = new THREE.Mesh(
      rimGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.1, fog: false }),
    );
    this.steerWheelGroup.add(rim);
    // Top center yellow stripe on wheel
    flatBox(0.04, 0.045, 0.045, 0xf5c61c, 0, 0.23, 0, this.steerWheelGroup, 0.45, 0.1);

    colGrp.add(this.steerWheelGroup);
    this.cockpitGroup.add(colGrp);

    // Animated windshield wipers
    const mkWiper = (pivotX: number, grp: THREE.Group): void => {
      grp.position.set(pivotX, 1.76, 5.56);
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(0.026, 0.88, 0.022),
        new THREE.MeshStandardMaterial({ color: 0x20242c, roughness: 0.45, metalness: 0.4, fog: false }),
      );
      blade.position.y = 0.44;
      grp.add(blade);
      this.cockpitGroup.add(grp);
    };
    mkWiper(0.85, this.leftWiperGroup);
    mkWiper(-0.25, this.rightWiperGroup);

    // Windshield rain streaks
    const streakMat = new THREE.LineBasicMaterial({ color: 0xc8dcf0, transparent: true, opacity: 0.45, fog: false });
    const streakGeo = new THREE.BufferGeometry();
    const sPos = new Float32Array(18 * 6);
    for (let i = 0; i < 18; i++) {
      const rx = -1.05 + ((i * 37) % 210) / 100;
      const ry = 1.82 + ((i * 23) % 100) / 100;
      sPos[i * 6 + 0] = rx;
      sPos[i * 6 + 1] = ry;
      sPos[i * 6 + 2] = 5.53;
      sPos[i * 6 + 3] = rx - 0.02;
      sPos[i * 6 + 4] = ry - 0.07;
      sPos[i * 6 + 5] = 5.53;
    }
    streakGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    this.rainStreaksGroup.add(new THREE.LineSegments(streakGeo, streakMat));
    this.cockpitGroup.add(this.rainStreaksGroup);

    scene.add(this.cockpitGroup, this.exteriorGroup, this.fpHeadlights.group);
  }

  update(state: FrameState): void {
    const posX = state.busX;
    const posY = state.busY;
    const posZ = state.busZ;

    this.cockpitGroup.visible = state.firstPerson;
    this.exteriorGroup.visible = !state.firstPerson;
    const beamInt = computeBeamIntensity(state.headlightsOn, state.nightFactor, state.isWet);

    if (state.firstPerson) {
      this.fpHeadlights.group.position.set(posX, posY, posZ);
      this.fpHeadlights.group.rotation.set(-state.busPitch, state.busYaw, -state.busRoll);
      this.fpHeadlights.setIntensity(beamInt, state.isWet);
      this.cockpitGroup.position.set(posX, posY, posZ);
      this.cockpitGroup.rotation.set(-state.busPitch, state.busYaw, -state.busRoll);

      this.steerWheelGroup.rotation.z = (-state.steerWheelDeg * Math.PI) / 180;
      const sweep = 0.5 - 0.5 * Math.cos(state.wiperPhase);
      const wAng = -0.25 + sweep * 1.45;
      this.leftWiperGroup.rotation.z = wAng;
      this.rightWiperGroup.rotation.z = wAng;

      const leafAng = (state.doorAnim * 82 * Math.PI) / 180;
      this.doorLeafFront.rotation.y = -leafAng;
      this.doorLeafRear.rotation.y = leafAng;

      this.cabinLight.intensity = 0.22 + state.nightFactor * 0.48 + (state.headlightsOn ? 0.14 : 0);

      const akbilActive = state.akbilFlash > 0.05;
      this.akbilLedMat.color.setHex(akbilActive ? 0x2dff6e : 0x3cc3e1);
      this.akbilLedMat.emissive.setHex(akbilActive ? 0x2dff6e : 0x3cc3e1);
      this.akbilLedMat.emissiveIntensity = akbilActive ? 1.8 : 0.75;
      this.rainStreaksGroup.visible = state.isWet;

      this.handbrakeLever.rotation.x = state.handbrake ? (-32 * Math.PI) / 180 : (12 * Math.PI) / 180;
      this.handbrakeTipMat.color.setHex(state.handbrake ? 0xe4423a : 0x545c6a);
      this.handbrakeTipMat.emissiveIntensity = state.handbrake ? 1.1 : 0;

      this.btnDMat.color.setHex(state.gear > 0 ? 0x3acd66 : 0x525a68);
      this.btnDMat.emissiveIntensity = state.gear > 0 ? 0.85 : 0;
      this.btnNMat.color.setHex(state.gear === 0 ? 0xecb22e : 0x525a68);
      this.btnNMat.emissiveIntensity = state.gear === 0 ? 0.85 : 0;
      this.btnRMat.color.setHex(state.gear < 0 ? 0xe4423a : 0x525a68);
      this.btnRMat.emissiveIntensity = state.gear < 0 ? 0.9 : 0;
      this.btnDoorMat.color.setHex(state.doorsOpen ? 0xee802c : 0x525a68);
      this.btnDoorMat.emissiveIntensity = state.doorsOpen ? 0.9 : 0;
      this.btnHeadMat.color.setHex(state.headlightsOn ? 0x40caba : 0x48505e);
      this.btnHeadMat.emissiveIntensity = state.headlightsOn ? 0.9 : 0;
      this.btnWiperMat.color.setHex(state.isWet ? 0x5eace8 : 0x48505e);
      this.btnWiperMat.emissiveIntensity = state.isWet ? 0.8 : 0;

      // Update cluster texture ~20 Hz for crisp retro feel & zero overhead
      if (this.lastClusterRedraw < 0 || Math.abs(state.simTime - this.lastClusterRedraw) >= 0.05) {
        this.lastClusterRedraw = state.simTime;
        this.redrawCluster(state);
      }
    } else {
      this.fpHeadlights.setIntensity(0);
      this.exteriorGroup.position.set(posX, posY, posZ);
      this.exteriorGroup.rotation.set(-state.busPitch, state.busYaw, -state.busRoll);
      this.playerBus.update(state, beamInt);
    }
  }

  private redrawCluster(state: FrameState): void {
    const ctx = this.clusterCtx;
    ctx.imageSmoothingEnabled = false;
    const backlit = Math.max(state.nightFactor, state.headlightsOn ? 0.85 : 0);

    ctx.fillStyle = '#0e121a';
    ctx.fillRect(0, 0, 512, 192);
    ctx.strokeStyle = backlit > 0.2 ? '#606d84' : '#4a556a';
    ctx.lineWidth = 3;
    ctx.strokeRect(3, 3, 506, 186);

    const kmh = Math.abs(state.busSpeed) * 3.6;
    drawClusterDial(
      ctx,
      100,
      96,
      78,
      kmh / 100,
      10,
      8,
      ['0', '20', '40', '60', '80', '100'],
      2,
      'km/h',
      backlit,
    );
    drawClusterDial(
      ctx,
      412,
      96,
      78,
      (state.rpm - 500) / 2000,
      10,
      8,
      ['0.5', '1.0', '1.5', '2.0', '2.5'],
      2,
      'x1000',
      backlit,
    );

    // Center MFD (smoked 90s amber-green IETT display)
    ctx.fillStyle = backlit > 0.2 ? '#121b1e' : '#141a26';
    ctx.beginPath();
    ctx.roundRect(190, 16, 132, 160, 8);
    ctx.fill();
    ctx.strokeStyle = backlit > 0.2 ? 'rgba(245, 198, 28, 0.35)' : '#445066';
    ctx.lineWidth = 2;
    ctx.stroke();

    const gearTxt =
      state.gear < 0 ? 'R' : state.gear === 0 ? 'N' : `D${state.gear}`;
    ctx.fillStyle = state.gear < 0 ? '#ff685c' : '#f5c61c';
    ctx.font = 'bold 28px "JetBrains Mono", "SF Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(gearTxt, 256, 24);

    ctx.fillStyle = '#f6f8fc';
    ctx.font = 'bold 25px "JetBrains Mono", "SF Mono", monospace';
    ctx.fillText(`${Math.round(kmh)}`, 256, 59);

    ctx.fillStyle = backlit > 0.2 ? '#98ccb6' : '#aab6cc';
    ctx.font = 'bold 12px "JetBrains Mono", "SF Mono", monospace';
    ctx.fillText(`HAVA ${state.airBar.toFixed(1)} BAR`, 256, 97);
    ctx.fillText(`YOLCU ${state.passengersOnboard}`, 256, 117);

    const blink = Math.sin(state.simTime * 7.5) > 0;
    ctx.font = 'bold 16px monospace';
    ctx.fillStyle = state.leftSignal && blink ? '#41e16e' : '#2c3442';
    ctx.fillText('<', 210, 144);
    ctx.fillStyle = state.rightSignal && blink ? '#41e16e' : '#2c3442';
    ctx.fillText('>', 302, 144);

    if (state.doorsOpen) {
      ctx.fillStyle = '#ffaa38';
      ctx.font = 'bold 13px "Inter", system-ui, sans-serif';
      ctx.fillText('KAPI', 256, 146);
    } else if (state.handbrake) {
      ctx.fillStyle = '#ff5c52';
      ctx.font = 'bold 13px "Inter", system-ui, sans-serif';
      ctx.fillText('(P)', 256, 146);
    } else if (state.headlightsOn) {
      ctx.fillStyle = '#4ee0ce';
      ctx.font = 'bold 13px "Inter", system-ui, sans-serif';
      ctx.fillText('FAR', 256, 146);
    }

    this.clusterTex.needsUpdate = true;
  }
}
