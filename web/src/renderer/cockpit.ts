import * as THREE from 'three';
import type { FrameState } from '../wasm/bridge.ts';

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
): void {
  ctx.fillStyle = '#12161e';
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#545e70';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#282e3a';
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
    const rInner = major ? radius - 26 : radius - 17;
    ctx.strokeStyle = isRed ? '#f2523e' : major ? '#ebf0f8' : '#7e8a9c';
    ctx.lineWidth = major ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + ca * rInner, cy + sa * rInner);
    ctx.lineTo(cx + ca * rOuter, cy + sa * rOuter);
    ctx.stroke();

    if (major) {
      const li = Math.floor(i / labelStep);
      if (li < labels.length) {
        const rTxt = radius - 42;
        ctx.fillStyle = isRed ? '#f56e5c' : '#d2dae6';
        ctx.font = 'bold 16px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(labels[li], cx + ca * rTxt, cy + sa * rTxt);
      }
    }
  }

  ctx.fillStyle = '#8894a8';
  ctx.font = 'bold 14px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(caption, cx, cy + radius * 0.48);

  const clamped = Math.max(0, Math.min(1, frac));
  const needleAng = ((135 + clamped * 270) * Math.PI) / 180;
  const nx = Math.cos(needleAng);
  const ny = Math.sin(needleAng);

  ctx.strokeStyle = '#ff6a28';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(cx - nx * 14, cy - ny * 14);
  ctx.lineTo(cx + nx * (radius - 20), cy + ny * (radius - 20));
  ctx.stroke();

  ctx.fillStyle = '#dce2ec';
  ctx.beginPath();
  ctx.arc(cx, cy, 10, 0, Math.PI * 2);
  ctx.fill();
}

export class BusRigRenderer {
  readonly cockpitGroup = new THREE.Group();
  readonly exteriorGroup = new THREE.Group();
  readonly beamGroup = new THREE.Group();

  private readonly clusterCanvas: HTMLCanvasElement;
  private readonly clusterCtx: CanvasRenderingContext2D;
  private readonly clusterTex: THREE.CanvasTexture;

  private readonly steerWheelGroup = new THREE.Group();
  private readonly leftWiperGroup = new THREE.Group();
  private readonly rightWiperGroup = new THREE.Group();
  private readonly doorLeafFront = new THREE.Group();
  private readonly doorLeafRear = new THREE.Group();
  private readonly handbrakeLever = new THREE.Group();
  private readonly handbrakeTipMat: THREE.MeshBasicMaterial;
  private readonly akbilLedMat: THREE.MeshBasicMaterial;
  private readonly rainStreaksGroup = new THREE.Group();
  private readonly btnDMat: THREE.MeshBasicMaterial;
  private readonly btnNMat: THREE.MeshBasicMaterial;
  private readonly btnRMat: THREE.MeshBasicMaterial;
  private readonly btnDoorMat: THREE.MeshBasicMaterial;
  private readonly btnHeadMat: THREE.MeshBasicMaterial;
  private readonly btnWiperMat: THREE.MeshBasicMaterial;
  private readonly extBrakeMat: THREE.MeshBasicMaterial;
  private readonly extHeadMat: THREE.MeshBasicMaterial;
  private readonly beamMat: THREE.MeshBasicMaterial;
  private lastClusterRedraw = -1;

  constructor(scene: THREE.Scene) {
    this.cockpitGroup.rotation.order = 'YXZ';
    this.exteriorGroup.rotation.order = 'YXZ';
    this.beamGroup.rotation.order = 'YXZ';

    // Cluster CanvasTexture (512x192, pixelated nearest filter)
    this.clusterCanvas = document.createElement('canvas');
    this.clusterCanvas.width = 512;
    this.clusterCanvas.height = 192;
    const ctx = this.clusterCanvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for cockpit cluster');
    this.clusterCtx = ctx;
    this.clusterTex = new THREE.CanvasTexture(this.clusterCanvas);
    this.clusterTex.minFilter = THREE.NearestFilter;
    this.clusterTex.magFilter = THREE.NearestFilter;
    this.clusterTex.generateMipmaps = false;

    // Build Cockpit Interior
    const box = (
      w: number,
      h: number,
      d: number,
      color: number,
      x: number,
      y: number,
      z: number,
      parent: THREE.Object3D = this.cockpitGroup,
    ): THREE.Mesh => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshBasicMaterial({ color }),
      );
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };

    // Main dash & hood
    box(2.44, 0.44, 0.62, 0x202328, 0, 1.54, 5.26);
    box(2.40, 0.08, 0.48, 0x2a2e34, 0, 1.78, 5.34);
    box(0.76, 0.28, 0.30, 0x1a1c21, 0.76, 1.90, 5.26);

    // Cluster screen plane facing -Z toward driver
    const screenMat = new THREE.MeshBasicMaterial({ map: this.clusterTex, side: THREE.DoubleSide });
    const screenMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 0.22), screenMat);
    screenMesh.position.set(0.76, 1.875, 5.22);
    screenMesh.rotation.order = 'YXZ';
    screenMesh.rotation.y = Math.PI;
    screenMesh.rotation.x = (-14 * Math.PI) / 180;
    this.cockpitGroup.add(screenMesh);

    // Center switch console
    const consoleGrp = new THREE.Group();
    consoleGrp.position.set(0.24, 1.745, 5.24);
    consoleGrp.rotation.x = (20 * Math.PI) / 180;
    box(0.46, 0.055, 0.20, 0x22262c, 0, 0, 0, consoleGrp);

    this.btnDMat = new THREE.MeshBasicMaterial({ color: 0x3acd66 });
    this.btnNMat = new THREE.MeshBasicMaterial({ color: 0xecb22e });
    this.btnRMat = new THREE.MeshBasicMaterial({ color: 0xe4423a });
    this.btnDoorMat = new THREE.MeshBasicMaterial({ color: 0x444a54 });
    this.btnHeadMat = new THREE.MeshBasicMaterial({ color: 0x3a404a });
    this.btnWiperMat = new THREE.MeshBasicMaterial({ color: 0x3a404a });

    const mkBtn = (mat: THREE.MeshBasicMaterial, x: number, w = 0.048): void => {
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
    box(0.14, 0.12, 0.32, 0x22252a, 1.12, 1.62, 5.04);
    this.handbrakeLever.position.set(1.12, 1.68, 5.04);
    box(0.028, 0.14, 0.028, 0x1c1e23, 0, 0.07, 0, this.handbrakeLever);
    this.handbrakeTipMat = new THREE.MeshBasicMaterial({ color: 0x40444c });
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.045, 0.042), this.handbrakeTipMat);
    tip.position.set(0, 0.15, 0);
    this.handbrakeLever.add(tip);
    this.cockpitGroup.add(this.handbrakeLever);

    // A-pillars, header, visor, ceiling, sills
    box(0.11, 1.68, 0.14, 0x1e2126, 1.24, 2.25, 5.45);
    box(0.11, 1.68, 0.14, 0x1e2126, -1.24, 2.25, 5.45);
    box(2.58, 0.24, 0.24, 0x24282e, 0, 3.06, 5.42);
    const visor = new THREE.Mesh(
      new THREE.BoxGeometry(0.92, 0.14, 0.03),
      new THREE.MeshBasicMaterial({ color: 0x161a20, transparent: true, opacity: 0.86 }),
    );
    visor.position.set(0.72, 2.86, 5.30);
    this.cockpitGroup.add(visor);
    box(2.50, 0.08, 4.20, 0xd2d4d8, 0, 3.16, 3.40);
    box(0.08, 0.55, 2.40, 0x30343a, 1.26, 1.38, 4.20);
    box(0.08, 0.55, 1.20, 0x30343a, -1.26, 1.38, 3.60);

    // Wing mirrors
    box(0.04, 0.04, 0.22, 0x1c1e22, 1.38, 2.38, 5.48);
    box(0.10, 0.42, 0.20, 0x1a1c20, 1.50, 2.18, 5.54);
    box(0.08, 0.36, 0.02, 0x91a5b6, 1.50, 2.18, 5.43);

    box(0.04, 0.04, 0.32, 0x1c1e22, -1.40, 2.42, 5.58);
    box(0.10, 0.42, 0.20, 0x1a1c20, -1.54, 2.20, 5.74);
    box(0.08, 0.36, 0.02, 0x91a5b6, -1.54, 2.20, 5.63);

    // Folding 2-leaf front passenger door (-X side)
    const doorGlassMat = new THREE.MeshBasicMaterial({ color: 0x6e91aa, transparent: true, opacity: 0.58 });
    this.doorLeafFront.position.set(-1.24, 1.95, 5.18);
    box(0.05, 1.95, 0.42, 0xeec01c, 0, 0, -0.22, this.doorLeafFront);
    const gf = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 0.32), doorGlassMat);
    gf.position.set(0, 0.22, -0.22);
    this.doorLeafFront.add(gf);
    this.cockpitGroup.add(this.doorLeafFront);

    this.doorLeafRear.position.set(-1.24, 1.95, 4.30);
    box(0.05, 1.95, 0.42, 0xeec01c, 0, 0, 0.22, this.doorLeafRear);
    const gr = new THREE.Mesh(new THREE.BoxGeometry(0.06, 1.15, 0.32), doorGlassMat);
    gr.position.set(0, 0.22, 0.22);
    this.doorLeafRear.add(gr);
    this.cockpitGroup.add(this.doorLeafRear);

    // Yellow handrail & Akbil validator
    box(0.05, 1.95, 0.05, 0xf0c018, -0.68, 1.98, 4.82);
    box(0.16, 0.24, 0.14, 0xf2be16, -0.76, 1.62, 4.82);
    this.akbilLedMat = new THREE.MeshBasicMaterial({ color: 0x3cc3e1 });
    const akLed = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.08, 0.02), this.akbilLedMat);
    akLed.position.set(-0.76, 1.66, 4.74);
    this.cockpitGroup.add(akLed);

    // Steering column + torus steering wheel
    const colGrp = new THREE.Group();
    colGrp.position.set(0.76, 1.70, 4.90);
    colGrp.rotation.x = (48 * Math.PI) / 180;
    const shaft = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.056, 0.38, 10),
      new THREE.MeshBasicMaterial({ color: 0x1c1f24 }),
    );
    shaft.rotation.x = Math.PI / 2;
    shaft.position.z = 0.21;
    colGrp.add(shaft);

    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.082, 0.084, 0.046, 12),
      new THREE.MeshBasicMaterial({ color: 0x22252b }),
    );
    hub.rotation.x = Math.PI / 2;
    this.steerWheelGroup.add(hub);

    const ringPad = new THREE.Mesh(
      new THREE.CylinderGeometry(0.06, 0.06, 0.01, 12),
      new THREE.MeshBasicMaterial({ color: 0xf0c01e }),
    );
    ringPad.rotation.x = Math.PI / 2;
    ringPad.position.z = -0.022;
    this.steerWheelGroup.add(ringPad);

    box(0.205, 0.032, 0.022, 0x2c3037, -0.12, 0, 0, this.steerWheelGroup);
    box(0.205, 0.032, 0.022, 0x2c3037, 0.12, 0, 0, this.steerWheelGroup);
    box(0.034, 0.205, 0.022, 0x2c3037, 0, -0.12, 0, this.steerWheelGroup);

    const rim = new THREE.Mesh(
      new THREE.TorusGeometry(0.23, 0.02, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0x1e2026 }),
    );
    this.steerWheelGroup.add(rim);
    // Top center yellow stripe on wheel
    box(0.04, 0.045, 0.045, 0xf5c61c, 0, 0.23, 0, this.steerWheelGroup);

    colGrp.add(this.steerWheelGroup);
    this.cockpitGroup.add(colGrp);

    // Animated windshield wipers
    const mkWiper = (pivotX: number, grp: THREE.Group): void => {
      grp.position.set(pivotX, 1.76, 5.56);
      const blade = new THREE.Mesh(
        new THREE.BoxGeometry(0.026, 0.88, 0.022),
        new THREE.MeshBasicMaterial({ color: 0x14161a }),
      );
      blade.position.y = 0.44;
      grp.add(blade);
      this.cockpitGroup.add(grp);
    };
    mkWiper(0.85, this.leftWiperGroup);
    mkWiper(-0.25, this.rightWiperGroup);

    // Windshield rain streaks
    const streakMat = new THREE.LineBasicMaterial({ color: 0xc8dcf0, transparent: true, opacity: 0.45 });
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

    // Build Exterior 3rd-person IETT Bus
    const ebox = (w: number, h: number, d: number, color: number, x: number, y: number, z: number): void => {
      const m = new THREE.Mesh(
        new THREE.BoxGeometry(w, h, d),
        new THREE.MeshBasicMaterial({ color }),
      );
      m.position.set(x, y, z);
      this.exteriorGroup.add(m);
    };
    // Wheels
    ebox(0.35, 0.9, 0.9, 0x19191c, -1.15, 0.45, 3.2);
    ebox(0.35, 0.9, 0.9, 0x19191c, 1.15, 0.45, 3.2);
    ebox(0.35, 0.9, 0.9, 0x19191c, -1.15, 0.45, -3.2);
    ebox(0.35, 0.9, 0.9, 0x19191c, 1.15, 0.45, -3.2);
    // Yellow body + white roof + AC pod
    ebox(2.55, 2.75, 11.4, 0xf5c61c, 0, 1.85, 0);
    ebox(2.45, 0.14, 11.2, 0xf2f4f6, 0, 3.28, 0);
    ebox(1.65, 0.24, 2.8, 0xe4e8ec, 0, 3.45, -0.5);
    // Window strips
    ebox(0.05, 1.15, 9.8, 0x181e26, -1.29, 2.15, -0.1);
    ebox(0.05, 1.15, 9.8, 0x181e26, 1.29, 2.15, -0.1);
    ebox(2.38, 1.45, 0.06, 0x181e26, 0, 2.05, 5.71);
    ebox(2.20, 0.95, 0.06, 0x181e26, 0, 2.15, -5.71);
    // 41AT LED destination boards
    ebox(1.75, 0.42, 0.05, 0x101216, 0, 2.98, 5.72);
    ebox(1.48, 0.30, 0.05, 0xff8600, 0, 2.98, 5.75);
    ebox(0.04, 0.26, 0.95, 0xff8600, 1.30, 2.92, 2.8);

    this.extHeadMat = new THREE.MeshBasicMaterial({ color: 0xfff8cd });
    this.extBrakeMat = new THREE.MeshBasicMaterial({ color: 0xe11c1c });
    for (const sx of [-0.92, 0.92]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.22, 0.06), this.extHeadMat);
      hl.position.set(sx, 0.85, 5.72);
      this.exteriorGroup.add(hl);
      const bl = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.24, 0.06), this.extBrakeMat);
      bl.position.set(sx, 0.90, -5.72);
      this.exteriorGroup.add(bl);
    }

    // Headlight beam carpets projected ahead onto asphalt
    this.beamMat = new THREE.MeshBasicMaterial({
      color: 0xfff4c6,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const beamPos: number[] = [];
    for (const lx of [-0.92, 0.92]) {
      beamPos.push(
        lx - 0.28,
        0.12,
        5.85,
        lx + 0.28,
        0.12,
        5.85,
        lx + 2.8,
        0.08,
        34.0,
        lx - 0.28,
        0.12,
        5.85,
        lx + 2.8,
        0.08,
        34.0,
        lx - 2.8,
        0.08,
        34.0,
      );
    }
    const beamGeo = new THREE.BufferGeometry();
    beamGeo.setAttribute('position', new THREE.Float32BufferAttribute(beamPos, 3));
    this.beamGroup.add(new THREE.Mesh(beamGeo, this.beamMat));

    scene.add(this.cockpitGroup, this.exteriorGroup, this.beamGroup);
  }

  update(state: FrameState): void {
    const posX = state.busX;
    const posY = state.busY;
    const posZ = state.busZ;

    this.cockpitGroup.visible = state.firstPerson;
    this.exteriorGroup.visible = !state.firstPerson;

    if (state.firstPerson) {
      this.cockpitGroup.position.set(posX, posY, posZ);
      this.cockpitGroup.rotation.set(-state.busPitch, state.busYaw, -state.busRoll);

      this.steerWheelGroup.rotation.z = (state.steerWheelDeg * Math.PI) / 180;
      const sweep = 0.5 - 0.5 * Math.cos(state.wiperPhase);
      const wAng = -0.25 + sweep * 1.45;
      this.leftWiperGroup.rotation.z = wAng;
      this.rightWiperGroup.rotation.z = wAng;

      const leafAng = (state.doorAnim * 82 * Math.PI) / 180;
      this.doorLeafFront.rotation.y = -leafAng;
      this.doorLeafRear.rotation.y = leafAng;

      this.akbilLedMat.color.setHex(state.akbilFlash > 0.05 ? 0x2dff6e : 0x3cc3e1);
      this.rainStreaksGroup.visible = state.isWet;

      this.handbrakeLever.rotation.x = state.handbrake ? (-32 * Math.PI) / 180 : (12 * Math.PI) / 180;
      this.handbrakeTipMat.color.setHex(state.handbrake ? 0xdc3834 : 0x40444c);

      this.btnDMat.color.setHex(state.gear > 0 ? 0x3acd66 : 0x40444c);
      this.btnNMat.color.setHex(state.gear === 0 ? 0xecb22e : 0x40444c);
      this.btnRMat.color.setHex(state.gear < 0 ? 0xe4423a : 0x40444c);
      this.btnDoorMat.color.setHex(state.doorsOpen ? 0xee802c : 0x444a54);
      this.btnHeadMat.color.setHex(state.headlightsOn ? 0x40caba : 0x3a404a);
      this.btnWiperMat.color.setHex(state.isWet ? 0x5eace8 : 0x3a404a);

      // Update cluster texture ~20 Hz for crisp retro feel & zero overhead
      if (this.lastClusterRedraw < 0 || Math.abs(state.simTime - this.lastClusterRedraw) >= 0.05) {
        this.lastClusterRedraw = state.simTime;
        this.redrawCluster(state);
      }
    } else {
      this.exteriorGroup.position.set(posX, posY, posZ);
      this.exteriorGroup.rotation.set(-state.busPitch, state.busYaw, -state.busRoll);
      this.extBrakeMat.color.setHex(state.braking ? 0xff2828 : 0x8a1818);
      const beamOn = state.headlightsOn || state.nightFactor > 0.35;
      this.extHeadMat.color.setHex(beamOn ? 0xfff8cd : 0xc0c5cc);
    }

    const beamInt = state.headlightsOn ? 1.0 : state.nightFactor > 0.35 ? state.nightFactor : 0.0;
    this.beamGroup.visible = beamInt > 0.05;
    if (this.beamGroup.visible) {
      this.beamGroup.position.set(posX, posY, posZ);
      this.beamGroup.rotation.set(-state.busPitch, state.busYaw, -state.busRoll);
      this.beamMat.opacity = beamInt * 0.28;
    }
  }

  private redrawCluster(state: FrameState): void {
    const ctx = this.clusterCtx;
    ctx.fillStyle = '#0c0e13';
    ctx.fillRect(0, 0, 512, 192);
    ctx.strokeStyle = '#323846';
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
    );

    // Center MFD
    ctx.fillStyle = '#121620';
    ctx.fillRect(190, 16, 132, 160);
    ctx.strokeStyle = '#384050';
    ctx.lineWidth = 2;
    ctx.strokeRect(190, 16, 132, 160);

    const gearTxt =
      state.gear < 0 ? 'R' : state.gear === 0 ? 'N' : `D${state.gear}`;
    ctx.fillStyle = '#e8b638';
    ctx.font = 'bold 28px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(gearTxt, 256, 26);

    ctx.fillStyle = '#f0f4fa';
    ctx.font = 'bold 24px monospace';
    ctx.fillText(`${Math.round(kmh)}`, 256, 62);

    ctx.fillStyle = '#9aa6b8';
    ctx.font = 'bold 13px monospace';
    ctx.fillText(`AIR ${state.airBar.toFixed(1)} BAR`, 256, 98);
    ctx.fillText(`YOLCU ${state.passengersOnboard}`, 256, 118);

    const blink = Math.sin(state.simTime * 7.5) > 0;
    ctx.font = 'bold 16px monospace';
    ctx.fillStyle = state.leftSignal && blink ? '#41e16e' : '#2a303a';
    ctx.fillText('<', 210, 144);
    ctx.fillStyle = state.rightSignal && blink ? '#41e16e' : '#2a303a';
    ctx.fillText('>', 302, 144);

    if (state.doorsOpen) {
      ctx.fillStyle = '#e8a53a';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('KAPI', 256, 146);
    } else if (state.handbrake) {
      ctx.fillStyle = '#e4483e';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('(P)', 256, 146);
    } else if (state.headlightsOn) {
      ctx.fillStyle = '#40caba';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('FAR', 256, 146);
    }

    this.clusterTex.needsUpdate = true;
  }
}
