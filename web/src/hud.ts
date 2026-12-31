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

const FONT_ARCADE = '"Courier New", "JetBrains Mono", ui-monospace, monospace';

function drawBevelPanel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  accentColor = '#f5c61c',
  fillColor = 'rgba(18, 22, 34, 0.90)',
): void {
  // Hard 3px arcade pixel drop shadow
  ctx.fillStyle = 'rgba(4, 6, 12, 0.72)';
  ctx.fillRect(x + 3, y + 3, w, h);

  // Deep navy-charcoal body
  ctx.fillStyle = fillColor;
  ctx.fillRect(x, y, w, h);

  // 2px 16-bit bevel: bright top/left, dark bottom/right
  ctx.fillStyle = '#526282';
  ctx.fillRect(x, y, w, 2);
  ctx.fillRect(x, y, 2, h);

  ctx.fillStyle = '#0b0e16';
  ctx.fillRect(x, y + h - 2, w, 2);
  ctx.fillRect(x + w - 2, y, 2, h);

  // Crisp top accent bar
  if (accentColor) {
    ctx.fillStyle = accentColor;
    ctx.fillRect(x + 2, y + 2, w - 4, 2);
  }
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
    this.ctx.imageSmoothingEnabled = false;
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
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, HUD_W, HUD_H);
    if (!state.showHud) return;

    this.renderGpsMinimap(state, world, traffic);
    if (aiDebug) {
      this.renderAiDebugOverlay(state, traffic, camera);
    }

    // Top-left: 16-bit beveled route & next-stop bar
    drawBevelPanel(ctx, 18, 16, 540, 36, '#f5c61c');

    // IETT 41AT pixel badge chip
    ctx.fillStyle = '#f5c61c';
    ctx.fillRect(26, 23, 50, 22);
    ctx.fillStyle = '#0b0e16';
    ctx.fillRect(26, 43, 50, 2);
    ctx.fillStyle = '#12151c';
    ctx.font = `bold 13px ${FONT_ARCADE}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText('41AT', 51, 34);

    ctx.textAlign = 'left';
    ctx.font = `bold 14px ${FONT_ARCADE}`;
    const dirInfo = ROUTE_DIRECTIONS[world.direction];
    const totalStops = world.stopNames.length;
    if (state.tripFinished || state.nextStopIdx >= totalStops) {
      ctx.fillStyle = '#eef1f6';
      ctx.fillText(`${dirInfo.destination}  |  Sefer Tamamlandı`, 88, 35);
    } else {
      const stopName = world.stopNames[state.nextStopIdx] ?? 'Durak';
      if (state.boarding && state.boardingReadyToClose) {
        ctx.fillStyle = '#5ce88a';
        ctx.fillText(`${stopName}  |  Hazır - [F] Kapıları Kapat`, 88, 35);
      } else if (state.boarding) {
        ctx.fillStyle = '#ffd058';
        ctx.fillText(
          `${stopName}  |  Biniş ${state.stopBoarded}/${state.stopBoardingTotal}  İniş ${state.stopAlighted}/${state.stopAlightingTotal}`,
          88,
          35,
        );
      } else if (state.canOpenDoors) {
        ctx.fillStyle = '#5ce88a';
        ctx.fillText(`${stopName}  |  [F] Kapıları Aç`, 88, 35);
      } else {
        ctx.fillStyle = '#eef1f6';
        ctx.fillText(`${stopName}`, 88, 35);
        ctx.fillStyle = '#f5c61c';
        ctx.textAlign = 'right';
        ctx.fillText(fmtDistance(state.distToStop), 544, 35);
        ctx.textAlign = 'left';
      }
    }

    // Chunky pixel boarding progress bar while doors are open
    if (state.boarding) {
      const totalOps = state.stopBoardingTotal + state.stopAlightingTotal;
      const pct =
        totalOps > 0 ? Math.max(0, Math.min(1, (state.stopBoarded + state.stopAlighted) / totalOps)) : 1;
      ctx.fillStyle = '#0b0e16';
      ctx.fillRect(18, 54, 540, 5);
      ctx.fillStyle = state.boardingReadyToClose ? '#4de080' : '#f5c61c';
      ctx.fillRect(20, 55, Math.round(pct * 536), 3);
    }

    if (state.noticeTimer > 0 && state.noticeKind !== 0) {
      const noticeTxt = state.noticeKind === 1 ? 'Durak geçildi' : 'Kapılar erken kapatıldı';
      const ny = state.boarding ? 64 : 58;
      drawBevelPanel(ctx, 18, ny, 244, 28, '#ff9f2e');
      ctx.fillStyle = '#ffd058';
      ctx.font = `bold 13px ${FONT_ARCADE}`;
      ctx.fillText(noticeTxt, 28, ny + 15);
    }

    // Top-right: 16-bit environment readout
    const clk = formatClockHm(state.timeHours);
    const tempS = state.tempC.toFixed(1);
    const slopeSign = state.slopePct >= 0.05 ? '+' : '';
    const slopeS = state.slopePct.toFixed(1);
    const envTxt = state.isWet
      ? `${clk} | ${tempS}C | ${slopeSign}${slopeS}% | ISLAK`
      : `${clk} | ${tempS}C | ${slopeSign}${slopeS}%`;
    drawBevelPanel(ctx, 944, 16, 318, 32, state.isWet ? '#5ec2f0' : '#6f82a8');
    ctx.fillStyle = state.isWet ? '#8fd0f8' : '#dde3ee';
    ctx.font = `bold 13px ${FONT_ARCADE}`;
    ctx.textAlign = 'center';
    ctx.fillText(envTxt, 1103, 33);
    ctx.textAlign = 'left';

    if (retroMode) {
      drawBevelPanel(ctx, 1166, 54, 96, 24, '#ff9f2e', 'rgba(26, 18, 12, 0.92)');
      ctx.fillStyle = '#ff9f2e';
      ctx.font = `bold 12px ${FONT_ARCADE}`;
      ctx.textAlign = 'center';
      ctx.fillText('8-BIT', 1214, 67);
      ctx.textAlign = 'left';
    }

    // Bottom-right: 2D cluster (only in 3rd-person view)
    if (!state.firstPerson) {
      drawBevelPanel(ctx, 1020, 586, 242, 116, '#f5c61c');

      const kmh = Math.round(Math.abs(state.busSpeed) * 3.6);
      ctx.fillStyle = '#f4f6fa';
      ctx.font = `bold 36px ${FONT_ARCADE}`;
      ctx.fillText(`${kmh}`, 1036, 620);

      ctx.fillStyle = '#8e97a8';
      ctx.font = `bold 13px ${FONT_ARCADE}`;
      ctx.fillText('km/h', 1106, 626);

      const gTxt = state.gear < 0 ? 'R' : state.gear === 0 ? 'N' : `D${state.gear}`;
      ctx.fillStyle = state.gear < 0 ? '#ff6458' : '#f5c61c';
      ctx.font = `bold 24px ${FONT_ARCADE}`;
      ctx.textAlign = 'right';
      ctx.fillText(gTxt, 1246, 620);
      ctx.textAlign = 'left';

      if (state.harshGTimer > 0.05) {
        ctx.fillStyle = '#ff9b38';
        ctx.font = `bold 15px ${FONT_ARCADE}`;
        ctx.fillText('G', 1192, 620);
      }

      // 16 discrete chunky 16-bit LED RPM segments
      const rpmFrac = Math.max(0, Math.min(1, (state.rpm - 650) / 1600));
      const segments = 16;
      const litCount = Math.round(rpmFrac * segments);
      const segW = 11;
      const segGap = 2;
      for (let s = 0; s < segments; s++) {
        const sx = 1036 + s * (segW + segGap);
        if (s < litCount) {
          ctx.fillStyle = s >= 12 ? '#ff5244' : s >= 8 ? '#f5c61c' : '#4de080';
        } else {
          ctx.fillStyle = '#252c3e';
        }
        ctx.fillRect(sx, 645, segW, 6);
      }

      ctx.fillStyle = '#a4adbd';
      ctx.font = `bold 12px ${FONT_ARCADE}`;
      ctx.fillText(`${state.airBar.toFixed(1)} bar | ${state.passengersOnboard} yolcu`, 1036, 667);

      const blink = Math.sin(state.simTime * 7.5) > 0;
      if (state.leftSignal && blink) {
        ctx.fillStyle = '#4de080';
        ctx.font = `bold 15px ${FONT_ARCADE}`;
        ctx.fillText('<', 1194, 667);
      }
      if (state.rightSignal && blink) {
        ctx.fillStyle = '#4de080';
        ctx.font = `bold 15px ${FONT_ARCADE}`;
        ctx.fillText('>', 1208, 667);
      }
      if (state.doorsOpen) {
        ctx.fillStyle = '#ffaa38';
        ctx.font = `bold 12px ${FONT_ARCADE}`;
        ctx.fillText('KAPI', 1222, 667);
      } else if (state.handbrake) {
        ctx.fillStyle = '#ff5a50';
        ctx.font = `bold 12px ${FONT_ARCADE}`;
        ctx.fillText('(P)', 1226, 667);
      }

      ctx.fillStyle = '#f5c61c';
      ctx.font = `bold 13px ${FONT_ARCADE}`;
      ctx.fillText(`${state.totalFareTl} TL  |  Skor ${state.tripScore}`, 1036, 688);
    }

    // Trip summary card on finish
    if (state.tripFinished) {
      drawBevelPanel(ctx, 425, 205, 430, 236, '#f5c61c', 'rgba(14, 18, 28, 0.94)');

      ctx.fillStyle = '#f5c61c';
      ctx.font = `bold 20px ${FONT_ARCADE}`;
      ctx.fillText('41AT SEFER ÖZETİ', 452, 236);

      ctx.fillStyle = '#b4bccb';
      ctx.font = `bold 14px ${FONT_ARCADE}`;
      ctx.fillText(dirInfo.shortLabel, 452, 262);

      ctx.fillStyle = '#526282';
      ctx.fillRect(452, 278, 376, 2);

      ctx.fillStyle = '#e8ecf4';
      ctx.font = `bold 14px ${FONT_ARCADE}`;
      ctx.fillText(`Duraklar: ${state.stopsCompleted} tamamlandı, ${state.stopsMissed} geçildi`, 452, 306);
      ctx.fillText(`Yolcu: ${state.totalBoarded} bindi, ${state.totalAlighted} indi`, 452, 338);
      ctx.fillStyle = '#5ce88a';
      ctx.fillText(`Akbil Geliri: ${state.totalFareTl} TL`, 452, 370);
      ctx.fillStyle = '#ffd058';
      ctx.fillText(`Konfor: ${Math.round(state.comfortScore)}% | Skor: ${state.tripScore}`, 452, 402);
    }

    // Optional key hint bar toggled via F2 or ?
    if (state.showHelp) {
      drawBevelPanel(ctx, 90, 672, 1100, 30, '#6f82a8');
      ctx.fillStyle = '#c8d0de';
      ctx.font = `bold 12px ${FONT_ARCADE}`;
      ctx.textAlign = 'center';
      ctx.fillText(
        'W/S: Gaz-Fren | A/D: Yön | SPACE: Fren | F: Kapı | C: Kamera | T: Saat | R: Yağmur | Q/E: Sinyal | G/F4: 16-Bit / 8-Bit | F1: HUD | F3: AI',
        640,
        688,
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
            ctx.font = `bold 11px ${FONT_ARCADE}`;
            const tw = Math.ceil(ctx.measureText(label).width) + 8;
            ctx.fillStyle = 'rgba(10, 12, 18, 0.88)';
            ctx.fillRect(sx - Math.round(tw / 2), sy - 16, tw, 15);
            ctx.fillStyle =
              mode === 6 || mode === 2
                ? '#ff9d3b'
                : mode === 1 || mode === 3 || mode === 4 || mode === 5
                  ? '#5ce4e6'
                  : '#9bf29b';
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, sx - Math.round(tw / 2) + 4, sy - 8);
          }
        }
      }
    }

    const barY = state.noticeTimer > 0 && state.noticeKind !== 0 ? 96 : 62;
    drawBevelPanel(ctx, 18, barY, 580, 26, '#5ce4e6');
    ctx.fillStyle = '#6fe6f2';
    ctx.font = `bold 12px ${FONT_ARCADE}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `AI DEBUG | Aktif:${nCars} | CRUISE:${cCruise} LANE:${cLane} STOP:${cStop} JUNC:${cJunc} INC:${cInc}`,
      28,
      barY + 14,
    );
  }

  private renderGpsMinimap(state: FrameState, world: StaticWorldBuffers, traffic: Float32Array): void {
    const ctx = this.ctx;
    drawBevelPanel(ctx, 18, 562, 140, 140, '#f5c61c');

    // Subtle 16-bit radar grid lines
    ctx.fillStyle = 'rgba(82, 98, 130, 0.22)';
    for (let gx = 46; gx <= 130; gx += 28) {
      ctx.fillRect(gx, 566, 1, 132);
    }
    for (let gy = 590; gy <= 674; gy += 28) {
      ctx.fillRect(22, gy, 132, 1);
    }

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
      return [Math.round(cxCenter + right * scale), Math.round(cyCenter - fwd * scale)];
    };
    const inBox = (x: number, y: number): boolean => x >= 22 && x <= 154 && y >= 566 && y <= 698;

    const nPts = world.route.length / ROUTE_STRIDE;
    if (nPts > 1) {
      const nSegs = nPts - 1;
      const lo = Math.max(0, state.segIdx - 14);
      const hi = Math.min(nSegs, state.segIdx + 42);
      ctx.strokeStyle = '#92a2be';
      ctx.lineWidth = 3;
      ctx.beginPath();
      for (let i = lo; i < hi; i++) {
        const [x1, y1] = proj(world.route[i * ROUTE_STRIDE], world.route[i * ROUTE_STRIDE + 2]);
        const [x2, y2] = proj(world.route[(i + 1) * ROUTE_STRIDE], world.route[(i + 1) * ROUTE_STRIDE + 2]);
        if (inBox(x1, y1) && inBox(x2, y2)) {
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
      }
      ctx.stroke();
    }

    ctx.fillStyle = '#b4c0d4';
    for (let i = 0; i < traffic.length; i += TRAFFIC_STRIDE) {
      const [tx, ty] = proj(traffic[i], traffic[i + 2]);
      if (inBox(tx, ty)) {
        ctx.fillRect(tx - 1, ty - 1, 3, 3);
      }
    }

    const totalStops = world.stops.length / 5;
    if (!state.tripFinished && state.nextStopIdx >= 0 && state.nextStopIdx < totalStops) {
      const si = state.nextStopIdx * 5;
      const [sx, sy] = proj(world.stops[si], world.stops[si + 2]);
      const cx = Math.max(26, Math.min(150, sx));
      const cy = Math.max(570, Math.min(694, sy));
      ctx.fillStyle = 'rgba(245, 198, 28, 0.35)';
      ctx.fillRect(cx - 5, cy - 5, 10, 10);
      ctx.fillStyle = '#f5c61c';
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    }

    // Crisp pixel player bus marker
    ctx.fillStyle = '#f5c61c';
    ctx.fillRect(cxCenter - 4, cyCenter - 3, 8, 9);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(cxCenter - 3, cyCenter - 4, 6, 9);
    ctx.fillRect(cxCenter - 1, cyCenter - 7, 2, 3);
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
