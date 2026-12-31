import * as THREE from 'three';
import { type FrameState, ROUTE_DIRECTIONS, ROUTE_STRIDE, type StaticWorldBuffers, TRAFFIC_STRIDE } from './wasm/bridge.ts';

const HUD_W = 1280;
const HUD_H = 720;
const VTYPE_LABELS = ['TAXI', 'SEDAN', 'MINIBUS', 'BUS', 'TRUCK'];
const MODE_LABELS = ['CRUISE', 'LANE', 'STOP', 'CROSS', 'MERGE', 'TURN', 'INC'];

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
  ): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, HUD_W, HUD_H);
    if (!state.showHud) return;

    this.renderGpsMinimap(state, world, traffic);
    if (aiDebug) {
      this.renderAiDebugOverlay(state, traffic, camera);
    }

    // Top-left: single clean smoked route/stop strip with 8-bit pixel border
    ctx.fillStyle = 'rgba(14, 16, 20, 0.82)';
    ctx.fillRect(18, 16, 520, 32);
    ctx.strokeStyle = '#444a54';
    ctx.lineWidth = 2;
    ctx.strokeRect(18, 16, 520, 32);

    ctx.font = 'bold 15px monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    const dirInfo = ROUTE_DIRECTIONS[world.direction];
    const totalStops = world.stopNames.length;
    if (state.tripFinished || state.nextStopIdx >= totalStops) {
      ctx.fillStyle = '#e2e6eb';
      ctx.fillText(`41AT  |  ${dirInfo.destination}  |  Sefer Tamamlandı`, 28, 32);
    } else {
      const stopName = world.stopNames[state.nextStopIdx] ?? 'Durak';
      if (state.boarding && state.boardingReadyToClose) {
        ctx.fillStyle = '#5ce486';
        ctx.fillText(`41AT  |  ${stopName}  |  Hazır - [F] Kapıları Kapat`, 28, 32);
      } else if (state.boarding) {
        ctx.fillStyle = '#ecc052';
        ctx.fillText(
          `41AT  |  ${stopName}  |  Biniş ${state.stopBoarded}/${state.stopBoardingTotal}  İniş ${state.stopAlighted}/${state.stopAlightingTotal}`,
          28,
          32,
        );
      } else if (state.canOpenDoors) {
        ctx.fillStyle = '#5ce486';
        ctx.fillText(`41AT  |  ${stopName}  |  [F] Kapıları Aç`, 28, 32);
      } else {
        ctx.fillStyle = '#e8ebf0';
        ctx.fillText(`41AT  |  ${stopName}  |  ${fmtDistance(state.distToStop)}`, 28, 32);
      }
    }

    // Hairline 2px boarding progress bar while doors are open
    if (state.boarding) {
      const totalOps = state.stopBoardingTotal + state.stopAlightingTotal;
      const pct =
        totalOps > 0 ? Math.max(0, Math.min(1, (state.stopBoarded + state.stopAlighted) / totalOps)) : 1;
      const barW = Math.round(pct * 520);
      ctx.fillStyle = 'rgba(32, 36, 42, 0.85)';
      ctx.fillRect(18, 48, 520, 3);
      ctx.fillStyle = state.boardingReadyToClose ? '#4ada78' : '#e0ae2e';
      ctx.fillRect(18, 48, barW, 3);
    }

    if (state.noticeTimer > 0 && state.noticeKind !== 0) {
      const noticeTxt = state.noticeKind === 1 ? 'Durak geçildi' : 'Kapılar erken kapatıldı';
      ctx.fillStyle = 'rgba(14, 16, 20, 0.85)';
      ctx.fillRect(18, 54, 240, 24);
      ctx.strokeStyle = '#605028';
      ctx.lineWidth = 1;
      ctx.strokeRect(18, 54, 240, 24);
      ctx.fillStyle = '#ecb22e';
      ctx.font = 'bold 13px monospace';
      ctx.fillText(noticeTxt, 28, 66);
    }

    // Top-right: quiet environment readout
    const clk = formatClockHm(state.timeHours);
    const tempS = state.tempC.toFixed(1);
    const slopeSign = state.slopePct >= 0.05 ? '+' : '';
    const slopeS = state.slopePct.toFixed(1);
    const envTxt = state.isWet
      ? `${clk}  |  ${tempS} C  |  ${slopeSign}${slopeS}%  |  ISLAK`
      : `${clk}  |  ${tempS} C  |  ${slopeSign}${slopeS}%`;
    ctx.fillStyle = 'rgba(14, 16, 20, 0.82)';
    ctx.fillRect(964, 16, 298, 28);
    ctx.strokeStyle = '#444a54';
    ctx.lineWidth = 2;
    ctx.strokeRect(964, 16, 298, 28);
    ctx.fillStyle = state.isWet ? '#a0ccec' : '#cdd2d8';
    ctx.font = 'bold 14px monospace';
    ctx.fillText(envTxt, 976, 30);

    // Bottom-right: 2D cluster (only in 3rd-person view)
    if (!state.firstPerson) {
      ctx.fillStyle = 'rgba(12, 14, 18, 0.88)';
      ctx.fillRect(1026, 590, 236, 112);
      ctx.strokeStyle = '#444a54';
      ctx.lineWidth = 2;
      ctx.strokeRect(1026, 590, 236, 112);

      const kmh = Math.round(Math.abs(state.busSpeed) * 3.6);
      ctx.fillStyle = '#f2f4f7';
      ctx.font = 'bold 36px monospace';
      ctx.fillText(`${kmh}`, 1042, 620);

      ctx.fillStyle = '#8a909a';
      ctx.font = 'bold 13px monospace';
      ctx.fillText('km/h', 1112, 626);

      const gTxt = state.gear < 0 ? 'R' : state.gear === 0 ? 'N' : `D${state.gear}`;
      ctx.fillStyle = '#e2b234';
      ctx.font = 'bold 24px monospace';
      ctx.fillText(gTxt, 1206, 618);

      if (state.harshGTimer > 0.05) {
        ctx.fillStyle = '#e88e30';
        ctx.font = 'bold 15px monospace';
        ctx.fillText('G', 1184, 618);
      }

      const rpmFrac = Math.max(0, Math.min(1, (state.rpm - 650) / 1600));
      const rpmW = Math.round(rpmFrac * 204);
      ctx.fillStyle = '#262a30';
      ctx.fillRect(1042, 646, 204, 4);
      ctx.fillStyle = state.rpm > 1950 ? '#dc5f41' : '#bcc4ce';
      ctx.fillRect(1042, 646, rpmW, 4);

      ctx.fillStyle = '#9ea4ae';
      ctx.font = 'bold 13px monospace';
      ctx.fillText(`${state.airBar.toFixed(1)} bar  |  ${state.passengersOnboard} yolcu`, 1042, 666);

      const blink = Math.sin(state.simTime * 7.5) > 0;
      if (state.leftSignal && blink) {
        ctx.fillStyle = '#41e16e';
        ctx.font = 'bold 15px monospace';
        ctx.fillText('<', 1184, 666);
      }
      if (state.rightSignal && blink) {
        ctx.fillStyle = '#41e16e';
        ctx.font = 'bold 15px monospace';
        ctx.fillText('>', 1200, 666);
      }
      if (state.doorsOpen) {
        ctx.fillStyle = '#e8a53a';
        ctx.font = 'bold 12px monospace';
        ctx.fillText('KAPI', 1216, 666);
      } else if (state.handbrake) {
        ctx.fillStyle = '#e4483e';
        ctx.font = 'bold 13px monospace';
        ctx.fillText('(P)', 1226, 666);
      }

      ctx.fillStyle = '#e0b848';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(`${state.totalFareTl} TL  |  Skor ${state.tripScore}`, 1042, 688);
    }

    // Trip summary card on finish
    if (state.tripFinished) {
      ctx.fillStyle = 'rgba(12, 14, 18, 0.92)';
      ctx.fillRect(430, 210, 420, 230);
      ctx.strokeStyle = '#f5c61c';
      ctx.lineWidth = 3;
      ctx.strokeRect(430, 210, 420, 230);

      ctx.fillStyle = '#ecc052';
      ctx.font = 'bold 20px monospace';
      ctx.fillText('41AT SEFER ÖZETİ', 456, 236);

      ctx.fillStyle = '#b4bccb';
      ctx.font = 'bold 14px monospace';
      ctx.fillText(dirInfo.shortLabel, 456, 260);

      ctx.fillStyle = '#e0e4ea';
      ctx.font = 'bold 15px monospace';
      ctx.fillText(`Duraklar: ${state.stopsCompleted} tamamlandı, ${state.stopsMissed} geçildi`, 456, 294);
      ctx.fillText(`Yolcu: ${state.totalBoarded} bindi, ${state.totalAlighted} indi`, 456, 326);
      ctx.fillStyle = '#5ce486';
      ctx.fillText(`Akbil Geliri: ${state.totalFareTl} TL`, 456, 358);
      ctx.fillStyle = '#ecc052';
      ctx.fillText(`Konfor: ${Math.round(state.comfortScore)}%  |  Sefer Skoru: ${state.tripScore}`, 456, 390);
    }

    // Optional key hint bar toggled via F2 or ?
    if (state.showHelp) {
      ctx.fillStyle = 'rgba(12, 14, 18, 0.88)';
      ctx.fillRect(118, 676, 1044, 26);
      ctx.strokeStyle = '#444a54';
      ctx.lineWidth = 1;
      ctx.strokeRect(118, 676, 1044, 26);
      ctx.fillStyle = '#afb6c0';
      ctx.font = 'bold 12px monospace';
      ctx.fillText(
        'W/S: Gaz-Fren | A/D: Yön | SPACE: Fren | F: Kapı | C: Kamera | T: Saat | Q/E: Sinyal | H: Korna | N: Durak | F1: HUD | F3: AI Debug',
        128,
        689,
      );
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
            ctx.font = 'bold 11px monospace';
            const tw = Math.ceil(ctx.measureText(label).width) + 8;
            ctx.fillStyle = 'rgba(10, 12, 16, 0.82)';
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

    const barY = state.noticeTimer > 0 && state.noticeKind !== 0 ? 84 : 56;
    ctx.fillStyle = 'rgba(12, 15, 20, 0.86)';
    ctx.fillRect(18, barY, 560, 24);
    ctx.strokeStyle = '#3c8894';
    ctx.lineWidth = 1;
    ctx.strokeRect(18, barY, 560, 24);
    ctx.fillStyle = '#6fe6f2';
    ctx.font = 'bold 12px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `AI DEBUG | Aktif:${nCars} | CRUISE:${cCruise} LANE:${cLane} STOP:${cStop} JUNC:${cJunc} INC:${cInc}`,
      26,
      barY + 12,
    );
  }

  private renderGpsMinimap(state: FrameState, world: StaticWorldBuffers, traffic: Float32Array): void {
    const ctx = this.ctx;
    ctx.fillStyle = 'rgba(12, 14, 18, 0.84)';
    ctx.fillRect(18, 566, 136, 136);
    ctx.strokeStyle = '#444a54';
    ctx.lineWidth = 2;
    ctx.strokeRect(18, 566, 136, 136);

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
      return [Math.round(86 + right * scale), Math.round(634 - fwd * scale)];
    };
    const inBox = (x: number, y: number): boolean => x >= 22 && x <= 150 && y >= 570 && y <= 698;

    const nPts = world.route.length / ROUTE_STRIDE;
    if (nPts > 1) {
      const nSegs = nPts - 1;
      const lo = Math.max(0, state.segIdx - 14);
      const hi = Math.min(nSegs, state.segIdx + 42);
      ctx.strokeStyle = '#88909e';
      ctx.lineWidth = 2;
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

    ctx.fillStyle = '#a5afbe';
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
      const cx = Math.max(24, Math.min(148, sx));
      const cy = Math.max(572, Math.min(696, sy));
      ctx.fillStyle = '#e8b030';
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    }

    ctx.fillStyle = '#f4f6fa';
    ctx.fillRect(83, 630, 6, 9);
    ctx.fillRect(85, 627, 2, 3);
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
