import * as THREE from 'three';
import {
  type FrameState,
  ROUTE_DIRECTIONS,
  ROUTE_STRIDE,
  type StaticWorldBuffers,
  TRAFFIC_STRIDE,
} from './wasm/bridge.ts';

const HUD_W = 1280;
const HUD_H = 720;
const VTYPE_LABELS = ['TAXI', 'SEDAN', 'MINIBUS', 'BUS', 'TRUCK'];
const MODE_LABELS = ['CRUISE', 'LANE', 'STOP', 'CROSS', 'MERGE', 'TURN', 'INC'];

const FONT_UI = '"Inter", "SF Pro Display", system-ui, -apple-system, sans-serif';
const FONT_MONO = '"JetBrains Mono", "SF Mono", ui-monospace, monospace';

function drawGlassPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius = 10,
  borderColor = 'rgba(255, 224, 150, 0.22)',
  fillColor = 'rgba(12, 15, 22, 0.74)',
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.42)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = fillColor;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.stroke();
}

export class RetroHudRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly projVec = new THREE.Vector3();

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = HUD_W;
    this.canvas.height = HUD_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D context unavailable for HUD');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = true;
  }

  render(
    state: FrameState,
    world: StaticWorldBuffers,
    traffic: Float32Array,
    camera?: THREE.Camera,
    aiDebug = false,
    retroMode = false,
  ): void {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = !retroMode;
    ctx.clearRect(0, 0, HUD_W, HUD_H);
    if (!state.showHud) return;

    this.renderGpsMinimap(state, world, traffic);
    if (aiDebug) {
      this.renderAiDebugOverlay(state, traffic, camera);
    }

    // Top-left: smoked-glass route & next-stop bar
    drawGlassPanel(ctx, 18, 16, 540, 36, 10);

    // IETT 41AT saffron badge chip
    ctx.fillStyle = '#f5c61c';
    ctx.beginPath();
    ctx.roundRect(26, 23, 52, 22, 6);
    ctx.fill();
    ctx.fillStyle = '#12151c';
    ctx.font = `800 12px ${FONT_MONO}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText('41AT', 52, 34);

    ctx.textAlign = 'left';
    ctx.font = `600 14px ${FONT_UI}`;
    const dirInfo = ROUTE_DIRECTIONS[world.direction];
    const totalStops = world.stopNames.length;
    if (state.tripFinished || state.nextStopIdx >= totalStops) {
      ctx.fillStyle = '#eef1f6';
      ctx.fillText(`${dirInfo.destination}  •  Sefer Tamamlandı`, 90, 34);
    } else {
      const stopName = world.stopNames[state.nextStopIdx] ?? 'Durak';
      if (state.boarding && state.boardingReadyToClose) {
        ctx.fillStyle = '#5ce88a';
        ctx.fillText(`${stopName}  •  Hazır — [F] Kapıları Kapat`, 90, 34);
      } else if (state.boarding) {
        ctx.fillStyle = '#ffd058';
        ctx.fillText(
          `${stopName}  •  Biniş ${state.stopBoarded}/${state.stopBoardingTotal}   İniş ${state.stopAlighted}/${state.stopAlightingTotal}`,
          90,
          34,
        );
      } else if (state.canOpenDoors) {
        ctx.fillStyle = '#5ce88a';
        ctx.fillText(`${stopName}  •  [F] Kapıları Aç`, 90, 34);
      } else {
        ctx.fillStyle = '#eef1f6';
        ctx.fillText(`${stopName}`, 90, 34);
        ctx.fillStyle = '#f5c61c';
        ctx.font = `700 13px ${FONT_MONO}`;
        ctx.textAlign = 'right';
        ctx.fillText(fmtDistance(state.distToStop), 544, 34);
        ctx.textAlign = 'left';
      }
    }

    // Sleek boarding progress bar while doors are open
    if (state.boarding) {
      const totalOps = state.stopBoardingTotal + state.stopAlightingTotal;
      const pct =
        totalOps > 0 ? Math.max(0, Math.min(1, (state.stopBoarded + state.stopAlighted) / totalOps)) : 1;
      ctx.fillStyle = 'rgba(28, 34, 46, 0.85)';
      ctx.beginPath();
      ctx.roundRect(26, 55, 524, 4, 2);
      ctx.fill();
      if (pct > 0) {
        ctx.fillStyle = state.boardingReadyToClose ? '#4de080' : '#f5c61c';
        ctx.beginPath();
        ctx.roundRect(26, 55, Math.max(6, Math.round(pct * 524)), 4, 2);
        ctx.fill();
      }
    }

    if (state.noticeTimer > 0 && state.noticeKind !== 0) {
      const noticeTxt = state.noticeKind === 1 ? 'Durak geçildi' : 'Kapılar erken kapatıldı';
      const ny = state.boarding ? 64 : 58;
      drawGlassPanel(ctx, 18, ny, 232, 28, 8, 'rgba(245, 198, 28, 0.45)');
      ctx.fillStyle = '#ffd058';
      ctx.font = `600 13px ${FONT_UI}`;
      ctx.fillText(noticeTxt, 30, ny + 14);
    }

    // Top-right: environment readout pill
    const clk = formatClockHm(state.timeHours);
    const tempS = state.tempC.toFixed(1);
    const slopeSign = state.slopePct >= 0.05 ? '+' : '';
    const slopeS = state.slopePct.toFixed(1);
    const envTxt = state.isWet
      ? `${clk}   •   ${tempS}°C   •   ${slopeSign}${slopeS}%   •   ISLAK`
      : `${clk}   •   ${tempS}°C   •   ${slopeSign}${slopeS}%`;
    drawGlassPanel(ctx, 944, 16, 318, 32, 10);
    ctx.fillStyle = state.isWet ? '#8fd0f8' : '#dde3ee';
    ctx.font = `600 13px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.fillText(envTxt, 1103, 32);
    ctx.textAlign = 'left';

    if (retroMode) {
      drawGlassPanel(ctx, 1138, 54, 124, 24, 7, 'rgba(255, 159, 46, 0.55)', 'rgba(24, 18, 12, 0.82)');
      ctx.fillStyle = '#ff9f2e';
      ctx.font = `700 11px ${FONT_MONO}`;
      ctx.textAlign = 'center';
      ctx.fillText('8-BIT RETRO', 1200, 66);
      ctx.textAlign = 'left';
    }

    // Bottom-right: 2D cluster (only in 3rd-person view)
    if (!state.firstPerson) {
      drawGlassPanel(ctx, 1020, 586, 242, 116, 12);

      const kmh = Math.round(Math.abs(state.busSpeed) * 3.6);
      ctx.fillStyle = '#f4f6fa';
      ctx.font = `700 36px ${FONT_MONO}`;
      ctx.fillText(`${kmh}`, 1036, 618);

      ctx.fillStyle = '#8e97a8';
      ctx.font = `600 12px ${FONT_UI}`;
      ctx.fillText('km/h', 1106, 625);

      const gTxt = state.gear < 0 ? 'R' : state.gear === 0 ? 'N' : `D${state.gear}`;
      ctx.fillStyle = state.gear < 0 ? '#ff6458' : '#f5c61c';
      ctx.font = `700 22px ${FONT_MONO}`;
      ctx.textAlign = 'right';
      ctx.fillText(gTxt, 1244, 618);
      ctx.textAlign = 'left';

      if (state.harshGTimer > 0.05) {
        ctx.fillStyle = '#ff9b38';
        ctx.font = `700 14px ${FONT_MONO}`;
        ctx.fillText('G', 1196, 618);
      }

      const rpmFrac = Math.max(0, Math.min(1, (state.rpm - 650) / 1600));
      const rpmW = Math.round(rpmFrac * 208);
      ctx.fillStyle = 'rgba(42, 48, 62, 0.9)';
      ctx.beginPath();
      ctx.roundRect(1036, 644, 208, 5, 2.5);
      ctx.fill();
      if (rpmW > 0) {
        ctx.fillStyle = state.rpm > 1950 ? '#ff5d47' : '#cfd7e3';
        ctx.beginPath();
        ctx.roundRect(1036, 644, Math.max(5, rpmW), 5, 2.5);
        ctx.fill();
      }

      ctx.fillStyle = '#a4adbd';
      ctx.font = `600 12px ${FONT_MONO}`;
      ctx.fillText(`${state.airBar.toFixed(1)} bar  •  ${state.passengersOnboard} yolcu`, 1036, 665);

      const blink = Math.sin(state.simTime * 7.5) > 0;
      if (state.leftSignal && blink) {
        ctx.fillStyle = '#4de080';
        ctx.font = `700 15px ${FONT_MONO}`;
        ctx.fillText('<', 1192, 665);
      }
      if (state.rightSignal && blink) {
        ctx.fillStyle = '#4de080';
        ctx.font = `700 15px ${FONT_MONO}`;
        ctx.fillText('>', 1206, 665);
      }
      if (state.doorsOpen) {
        ctx.fillStyle = '#ffaa38';
        ctx.font = `700 11px ${FONT_UI}`;
        ctx.fillText('KAPI', 1222, 665);
      } else if (state.handbrake) {
        ctx.fillStyle = '#ff5a50';
        ctx.font = `700 12px ${FONT_MONO}`;
        ctx.fillText('(P)', 1226, 665);
      }

      ctx.fillStyle = '#f5c61c';
      ctx.font = `600 13px ${FONT_MONO}`;
      ctx.fillText(`${state.totalFareTl} TL  •  Skor ${state.tripScore}`, 1036, 687);
    }

    // Trip summary card on finish
    if (state.tripFinished) {
      drawGlassPanel(ctx, 425, 205, 430, 236, 14, 'rgba(245, 198, 28, 0.55)', 'rgba(12, 15, 22, 0.90)');

      ctx.fillStyle = '#f5c61c';
      ctx.font = `700 20px ${FONT_UI}`;
      ctx.fillText('41AT SEFER ÖZETİ', 454, 236);

      ctx.fillStyle = '#b4bccb';
      ctx.font = `600 14px ${FONT_UI}`;
      ctx.fillText(dirInfo.shortLabel, 454, 262);

      ctx.strokeStyle = 'rgba(255, 224, 150, 0.16)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(454, 278);
      ctx.lineTo(826, 278);
      ctx.stroke();

      ctx.fillStyle = '#e8ecf4';
      ctx.font = `600 15px ${FONT_UI}`;
      ctx.fillText(`Duraklar: ${state.stopsCompleted} tamamlandı, ${state.stopsMissed} geçildi`, 454, 304);
      ctx.fillText(`Yolcu: ${state.totalBoarded} bindi, ${state.totalAlighted} indi`, 454, 336);
      ctx.fillStyle = '#5ce88a';
      ctx.fillText(`Akbil Geliri: ${state.totalFareTl} TL`, 454, 368);
      ctx.fillStyle = '#ffd058';
      ctx.fillText(`Konfor: ${Math.round(state.comfortScore)}%  •  Sefer Skoru: ${state.tripScore}`, 454, 400);
    }

    // Optional key hint bar toggled via F2 or ?
    if (state.showHelp) {
      drawGlassPanel(ctx, 96, 672, 1088, 30, 9);
      ctx.fillStyle = '#c4ccd8';
      ctx.font = `600 12px ${FONT_UI}`;
      ctx.textAlign = 'center';
      ctx.fillText(
        'W/S: Gaz-Fren  •  A/D: Yön  •  SPACE: Fren  •  F: Kapı  •  C: Kamera  •  T: Saat  •  R: Yağmur  •  Q/E: Sinyal  •  G/F4: Retro  •  F1: HUD  •  F3: AI',
        640,
        687,
      );
      ctx.textAlign = 'left';
    }
  }

  private renderAiDebugOverlay(state: FrameState, traffic: Float32Array, camera?: THREE.Camera): void {
    const ctx = this.ctx;
    const nCars = Math.floor(traffic.length / TRAFFIC_STRIDE);
    let cCruise = 0;
    let cLane = 0;
    let cStop = 0;
    let cJunc = 0;
    let cInc = 0;

    for (let i = 0; i < nCars; i++) {
      const o = i * TRAFFIC_STRIDE;
      const mode = Math.round(traffic[o + 10]);
      if (mode === 0) cCruise++;
      else if (mode === 1) cLane++;
      else if (mode === 2) cStop++;
      else if (mode === 3 || mode === 4 || mode === 5) cJunc++;
      else cInc++;

      if (camera) {
        const wx = traffic[o];
        const wy = traffic[o + 1];
        const wz = traffic[o + 2];
        const dx = wx - state.busX;
        const dz = wz - state.busZ;
        if (dx * dx + dz * dz <= 85 * 85) {
          this.projVec.set(wx, wy + 2.4, wz).project(camera);
          if (
            this.projVec.z >= -1 &&
            this.projVec.z <= 1 &&
            this.projVec.x >= -0.95 &&
            this.projVec.x <= 0.95 &&
            this.projVec.y >= -0.95 &&
            this.projVec.y <= 0.95
          ) {
            const sx = Math.round((this.projVec.x * 0.5 + 0.5) * HUD_W);
            const sy = Math.round((-this.projVec.y * 0.5 + 0.5) * HUD_H);
            const vtype = Math.max(0, Math.min(4, Math.round(traffic[o + 5])));
            const lightBits = Math.round(traffic[o + 7]);
            const spd = Math.round(traffic[o + 9] * 3.6);
            const tgt = Math.round(traffic[o + 11] * 3.6);
            let ind = '';
            if (lightBits & 8) ind += ' !!';
            else {
              if (lightBits & 2) ind += ' <';
              if (lightBits & 4) ind += ' >';
            }
            if (lightBits & 16) ind += ' *';
            const modeLbl = MODE_LABELS[mode] ?? 'UNK';
            const label = `${VTYPE_LABELS[vtype]} [${modeLbl}] ${spd}/${tgt}${ind}`;
            ctx.font = `700 11px ${FONT_MONO}`;
            const tw = Math.ceil(ctx.measureText(label).width) + 10;
            ctx.fillStyle = 'rgba(10, 12, 16, 0.84)';
            ctx.beginPath();
            ctx.roundRect(sx - Math.round(tw / 2), sy - 16, tw, 16, 4);
            ctx.fill();
            ctx.fillStyle =
              mode === 6 || mode === 2
                ? '#ff9d3b'
                : mode === 1 || mode === 3 || mode === 4 || mode === 5
                  ? '#5ce4e6'
                  : '#9bf29b';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, sx - Math.round(tw / 2) + 5, sy - 8);
          }
        }
      }
    }

    const barY = state.noticeTimer > 0 && state.noticeKind !== 0 ? 96 : 62;
    drawGlassPanel(ctx, 18, barY, 580, 26, 8, 'rgba(92, 228, 230, 0.35)');
    ctx.fillStyle = '#6fe6f2';
    ctx.font = `600 12px ${FONT_MONO}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `AI DEBUG | Aktif:${nCars} | CRUISE:${cCruise} LANE:${cLane} STOP:${cStop} JUNC:${cJunc} INC:${cInc}`,
      28,
      barY + 13,
    );
  }

  private renderGpsMinimap(state: FrameState, world: StaticWorldBuffers, traffic: Float32Array): void {
    const ctx = this.ctx;
    drawGlassPanel(ctx, 18, 562, 140, 140, 12);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(21, 565, 134, 134, 10);
    ctx.clip();

    const cxCenter = 88;
    const cyCenter = 632;
    const fx = Math.sin(state.busYaw);
    const fz = Math.cos(state.busYaw);
    const rx = -fz;
    const rz = fx;
    const scale = 0.34;
    const proj = (wx: number, wz: number): [number, number] => {
      const dx = wx - state.busX;
      const dz = wz - state.busZ;
      const fwd = dx * fx + dz * fz;
      const right = dx * rx + dz * rz;
      return [cxCenter + right * scale, cyCenter - fwd * scale];
    };

    const nPts = world.route.length / ROUTE_STRIDE;
    if (nPts > 1) {
      const nSegs = nPts - 1;
      const lo = Math.max(0, state.segIdx - 14);
      const hi = Math.min(nSegs, state.segIdx + 42);
      ctx.strokeStyle = 'rgba(170, 184, 206, 0.72)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      for (let i = lo; i < hi; i++) {
        const [x1, y1] = proj(world.route[i * ROUTE_STRIDE], world.route[i * ROUTE_STRIDE + 2]);
        const [x2, y2] = proj(world.route[(i + 1) * ROUTE_STRIDE], world.route[(i + 1) * ROUTE_STRIDE + 2]);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();
    }

    ctx.fillStyle = '#aeb9ca';
    for (let i = 0; i < traffic.length; i += TRAFFIC_STRIDE) {
      const [tx, ty] = proj(traffic[i], traffic[i + 2]);
      ctx.beginPath();
      ctx.arc(tx, ty, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }

    const totalStops = world.stops.length / 5;
    if (!state.tripFinished && state.nextStopIdx >= 0 && state.nextStopIdx < totalStops) {
      const si = state.nextStopIdx * 5;
      const [sx, sy] = proj(world.stops[si], world.stops[si + 2]);
      const cx = Math.max(28, Math.min(148, sx));
      const cy = Math.max(572, Math.min(692, sy));
      ctx.fillStyle = 'rgba(245, 198, 28, 0.32)';
      ctx.beginPath();
      ctx.arc(cx, cy, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f5c61c';
      ctx.beginPath();
      ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player bus chevron
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(cxCenter, cyCenter - 6);
    ctx.lineTo(cxCenter + 4.5, cyCenter + 5);
    ctx.lineTo(cxCenter, cyCenter + 2.5);
    ctx.lineTo(cxCenter - 4.5, cyCenter + 5);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
  }
}

function fmtDistance(meters: number): string {
  if (meters >= 1000) {
    return `${(meters / 1000).toFixed(1)} km`;
  }
  return `${Math.round(meters)} m`;
}

function formatClockHm(timeHours: number): string {
  const totalMin = Math.round((timeHours % 24) * 60);
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  return `${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}`;
}
