export interface FrameState {
  camPx: number;
  camPy: number;
  camPz: number;
  camTx: number;
  camTy: number;
  camTz: number;
  camRoll: number;
  firstPerson: boolean;

  busX: number;
  busY: number;
  busZ: number;
  busYaw: number;
  busPitch: number;
  busRoll: number;
  busSpeed: number;
  slopePct: number;
  segIdx: number;
  routeDist: number;
  gear: number;
  rpm: number;
  airBar: number;
  steerWheelDeg: number;
  frontWheelRad: number;
  doorsOpen: boolean;
  leftSignal: boolean;
  rightSignal: boolean;
  wipersOn: boolean;
  wiperPhase: number;
  headlightsOn: boolean;
  braking: boolean;
  passengersOnboard: number;
  doorAnim: number;
  akbilFlash: number;
  comfortScore: number;
  harshGTimer: number;

  nextStopIdx: number;
  stopsCompleted: number;
  stopsMissed: number;
  boarding: boolean;
  inStopBay: boolean;
  canOpenDoors: boolean;
  boardingReadyToClose: boolean;
  stopBoardingTotal: number;
  stopBoarded: number;
  stopAlightingTotal: number;
  stopAlighted: number;
  totalBoarded: number;
  totalAlighted: number;
  totalFareTl: number;
  tripFinished: boolean;
  distToStop: number;
  noticeKind: number;
  noticeTimer: number;
  tripScore: number;

  sunFactor: number;
  nightFactor: number;
  sunElev: number;
  sunAzim: number;
  warmth: number;
  zenithR: number;
  zenithG: number;
  zenithB: number;
  horizonR: number;
  horizonG: number;
  horizonB: number;
  fogR: number;
  fogG: number;
  fogB: number;

  timeHours: number;
  simTime: number;
  isWet: boolean;
  handbrake: boolean;
  showHud: boolean;
  showHelp: boolean;
  rainOverride: boolean;
  audioEvents: number;
  tempC: number;
  windKmh: number;
  engPitch: number;
  engVol: number;
}

export type RouteDirection = 'ayazaga-to-ytu' | 'ytu-to-ayazaga';

export interface RouteDirectionInfo {
  id: RouteDirection;
  label: string;
  shortLabel: string;
  origin: string;
  destination: string;
  routeFile: string;
  stopsFile: string;
}

export const ROUTE_DIRECTIONS: Record<RouteDirection, RouteDirectionInfo> = {
  'ayazaga-to-ytu': {
    id: 'ayazaga-to-ytu',
    label: 'AYAZAĞA → DAVUTPAŞA YTÜ',
    shortLabel: 'Ayazağa → Davutpaşa YTÜ',
    origin: 'Ayazağa',
    destination: 'Davutpaşa YTÜ',
    routeFile: 'route3d.dat',
    stopsFile: 'stops3d.dat',
  },
  'ytu-to-ayazaga': {
    id: 'ytu-to-ayazaga',
    label: 'DAVUTPAŞA YTÜ → AYAZAĞA',
    shortLabel: 'Davutpaşa YTÜ → Ayazağa',
    origin: 'Davutpaşa YTÜ',
    destination: 'Ayazağa',
    routeFile: 'route3d_ytu_ayazaga.dat',
    stopsFile: 'stops3d_ytu_ayazaga.dat',
  },
};

export interface StaticWorldBuffers {
  direction: RouteDirection;
  route: Float32Array;
  stops: Float32Array;
  terrain: Float32Array;
  polyBuildings: Float32Array;
  bldVerts: Float32Array;
  bldTris: Float32Array;
  boxBuildings: Float32Array;
  sideRoads: Float32Array;
  waterTris: Float32Array;
  parkTris: Float32Array;
  lamps: Float32Array;
  trees: Float32Array;
  tlights: Float32Array;
  crosswalks: Float32Array;
  osmWalls: Float32Array;
  parkedCars: Float32Array;
  lmSkyscrapers: Float32Array;
  lmWaters: Float32Array;
  lmGantries: Float32Array;
  lmFlags: Float32Array;
  lmWalls: Float32Array;
  stopNames: string[];
  weatherLabel: string;
}

export const ROUTE_STRIDE = 8;
export const TRAFFIC_STRIDE = 12;

export const AUDIO_BIT = {
  HORN: 1 << 0,
  AKBIL: 1 << 1,
  DOOR: 1 << 2,
  AIR_BRAKE: 1 << 3,
  BLINKER: 1 << 4,
  THUD: 1 << 5,
  ANONS_ONCE: 1 << 6,
  NPC_HORN: 1 << 7,
} as const;

interface BloodWasmExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;
  blood_alloc: (size: number, align: number) => number;
  blood_free: (ptr: number, size: number) => void;
  sim_builder_new: () => bigint;
  sim_builder_load_file: (handle: bigint, kind: number, ptr: number, len: number) => number;
  sim_builder_finalize: (handle: bigint) => bigint;
  sim_destroy: (handle: bigint) => void;
  sim_teleport_to_route_dist: (handle: bigint, routeDist: number) => number;
  sim_step: (
    handle: bigint,
    dt: number,
    inputBits: number,
    edgeBits: number,
    mouseDx: number,
    mouseDy: number,
    outPtr: number,
    outLen: number,
  ) => number;
  sim_get_f32_len: (handle: bigint, section: number) => number;
  sim_copy_f32: (handle: bigint, section: number, outPtr: number, outLen: number) => number;
  sim_get_u8_len: (handle: bigint, section: number) => number;
  sim_copy_u8: (handle: bigint, section: number, outPtr: number, outLen: number) => number;
}

const SHARED_DATA_FILES: Array<{ kind: number; file: string; label: string }> = [
  { kind: 2, file: 'buildings3d.dat', label: 'Yedek binalar' },
  { kind: 3, file: 'weather.dat', label: 'Hava durumu' },
  { kind: 4, file: 'terrain_grid.dat', label: 'COP30 arazi gridi' },
  { kind: 5, file: 'buildings_poly.dat', label: 'OSM 3B binalar' },
  { kind: 6, file: 'roads3d.dat', label: 'Yan yollar ve köprüler' },
  { kind: 7, file: 'water_poly.dat', label: 'Haliç ve su yüzeyleri' },
  { kind: 8, file: 'parks_poly.dat', label: 'Parklar ve yeşil alanlar' },
  { kind: 9, file: 'osm_props.dat', label: 'Trafik ışıkları ve surlar' },
];

const FRAME_OUT_LEN = 76;

let cachedWasmModulePromise: Promise<WebAssembly.Module> | null = null;
const cachedDataBytes = new Map<string, Uint8Array>();

async function loadWasmModule(): Promise<WebAssembly.Module> {
  if (!cachedWasmModulePromise) {
    cachedWasmModulePromise = (async () => {
      const wasmResp = await fetch('./at_sim.wasm');
      if (!wasmResp.ok) {
        throw new Error(`at_sim.wasm indirilemedi: HTTP ${wasmResp.status}`);
      }
      if (typeof WebAssembly.compileStreaming === 'function') {
        try {
          return await WebAssembly.compileStreaming(wasmResp.clone());
        } catch {
          // Fall back to ArrayBuffer compilation when MIME type is not application/wasm
        }
      }
      const buf = await wasmResp.arrayBuffer();
      return await WebAssembly.compile(buf);
    })().catch((err) => {
      cachedWasmModulePromise = null;
      throw err;
    });
  }
  return cachedWasmModulePromise;
}

export class WasmSimBridge {
  readonly direction: RouteDirection;
  private readonly exports: BloodWasmExports;
  private readonly appHandle: bigint;
  private readonly framePtr: number;
  private readonly frameByteLen: number;
  private dynScratchPtr = 0;
  private dynScratchBytes = 0;

  private constructor(exports: BloodWasmExports, appHandle: bigint, direction: RouteDirection) {
    this.exports = exports;
    this.appHandle = appHandle;
    this.direction = direction;
    this.frameByteLen = FRAME_OUT_LEN * 4;
    this.framePtr = this.alloc(this.frameByteLen, 16);
  }

  static async create(
    direction: RouteDirection = 'ayazaga-to-ytu',
    onProgress?: (pct: number, msg: string) => void,
  ): Promise<WasmSimBridge> {
    const dirInfo = ROUTE_DIRECTIONS[direction];
    onProgress?.(0.05, 'WebAssembly modülü hazırlanıyor...');
    const wasmModule = await loadWasmModule();
    const instance = await WebAssembly.instantiate(wasmModule, {});

    const exports = instance.exports as unknown as BloodWasmExports;
    exports.__wasm_call_ctors?.();

    const builderHandle = exports.sim_builder_new();
    if (builderHandle === 0n) {
      throw new Error('sim_builder_new başarısız oldu');
    }

    const dataFiles: Array<{ kind: number; file: string; label: string }> = [
      { kind: 0, file: dirInfo.routeFile, label: `41AT güzergahı (${dirInfo.shortLabel})` },
      { kind: 1, file: dirInfo.stopsFile, label: `İETT durakları (${dirInfo.shortLabel})` },
      ...SHARED_DATA_FILES,
    ];

    let completed = 0;
    const total = dataFiles.length;
    onProgress?.(0.12, 'İstanbul harita verileri paralel indiriliyor...');

    const payloads = await Promise.all(
      dataFiles.map(async (entry) => {
        let bytes = cachedDataBytes.get(entry.file);
        if (!bytes) {
          const resp = await fetch(`./data/${entry.file}`);
          if (!resp.ok) {
            throw new Error(`${entry.file} indirilemedi: HTTP ${resp.status}`);
          }
          bytes = new Uint8Array(await resp.arrayBuffer());
          cachedDataBytes.set(entry.file, bytes);
        }
        completed++;
        const frac = 0.12 + (completed / total) * 0.48;
        onProgress?.(frac, `Hazırlandı: ${entry.label} (${completed}/${total})`);
        return { entry, bytes };
      }),
    );

    // Load route first (kind 0) so osm_props.dat (kind 9) projects traffic lights onto active direction.
    payloads.sort((a, b) => a.entry.kind - b.entry.kind);

    for (let i = 0; i < payloads.length; i++) {
      const { entry, bytes } = payloads[i];
      onProgress?.(0.62 + (i / total) * 0.30, `WASM ayrıştırıyor: ${entry.label}...`);
      const ptr = allocAndCopyBytes(exports, bytes);
      try {
        const code = exports.sim_builder_load_file(builderHandle, entry.kind, ptr, bytes.length);
        if (code !== 0) {
          throw new Error(`${entry.file} ayrıştırma hatası (kod ${code})`);
        }
      } finally {
        exports.blood_free(ptr, bytes.length);
      }
    }

    onProgress?.(0.94, 'Simülasyon dünyası başlatılıyor...');
    const appHandle = exports.sim_builder_finalize(builderHandle);
    if (appHandle === 0n) {
      throw new Error('sim_builder_finalize başarısız oldu');
    }

    onProgress?.(1.0, 'Hazır!');
    return new WasmSimBridge(exports, appHandle, direction);
  }

  static async createFromBuffers(
    direction: RouteDirection,
    files: Map<number, Uint8Array>,
    onProgress?: (pct: number, msg: string) => void,
  ): Promise<WasmSimBridge> {
    onProgress?.(0.1, 'WebAssembly modülü hazırlanıyor...');
    const wasmModule = await loadWasmModule();
    const instance = await WebAssembly.instantiate(wasmModule, {});
    const exports = instance.exports as unknown as BloodWasmExports;
    exports.__wasm_call_ctors?.();

    const builderHandle = exports.sim_builder_new();
    if (builderHandle === 0n) {
      throw new Error('sim_builder_new başarısız oldu');
    }

    const sortedKinds = Array.from(files.keys()).sort((a, b) => a - b);
    for (let i = 0; i < sortedKinds.length; i++) {
      const kind = sortedKinds[i];
      const bytes = files.get(kind);
      if (!bytes) continue;
      onProgress?.(0.2 + (i / Math.max(1, sortedKinds.length)) * 0.65, `WASM ayrıştırıyor (katman ${kind})...`);
      const ptr = allocAndCopyBytes(exports, bytes);
      try {
        const code = exports.sim_builder_load_file(builderHandle, kind, ptr, bytes.length);
        if (code !== 0) {
          throw new Error(`Tampon ayrıştırma hatası (kind ${kind}, kod ${code})`);
        }
      } finally {
        exports.blood_free(ptr, bytes.length);
      }
    }

    onProgress?.(0.92, 'Simülasyon dünyası başlatılıyor...');
    const appHandle = exports.sim_builder_finalize(builderHandle);
    if (appHandle === 0n) {
      throw new Error('sim_builder_finalize başarısız oldu');
    }
    onProgress?.(1.0, 'Hazır!');
    return new WasmSimBridge(exports, appHandle, direction);
  }

  teleportToRouteDist(routeDist: number): void {
    const code = this.exports.sim_teleport_to_route_dist(this.appHandle, routeDist);
    if (code !== 0) {
      throw new Error(`sim_teleport_to_route_dist başarısız oldu (kod ${code})`);
    }
  }

  private alloc(byteLen: number, align = 16): number {
    const size = Math.max(1, byteLen);
    const ptr = this.exports.blood_alloc(size, align) >>> 0;
    if (ptr === 0) {
      throw new Error(`WASM bellek ayırma hatası (${size} bayt)`);
    }
    return ptr;
  }

  private free(ptr: number, byteLen: number): void {
    if (ptr !== 0) {
      this.exports.blood_free(ptr, Math.max(1, byteLen));
    }
  }

  private ensureDynScratch(byteLen: number): number {
    if (byteLen > this.dynScratchBytes) {
      if (this.dynScratchPtr !== 0) {
        this.free(this.dynScratchPtr, this.dynScratchBytes);
      }
      this.dynScratchBytes = Math.max(byteLen, 4096);
      this.dynScratchPtr = this.alloc(this.dynScratchBytes, 16);
    }
    return this.dynScratchPtr;
  }

  readSectionF32(section: number): Float32Array {
    const count = this.exports.sim_get_f32_len(this.appHandle, section) >>> 0;
    if (count === 0) {
      return new Float32Array(0);
    }
    const byteLen = count * 4;
    const isDynamic = section >= 100;
    const ptr = isDynamic ? this.ensureDynScratch(byteLen) : this.alloc(byteLen, 16);
    try {
      const copied = this.exports.sim_copy_f32(this.appHandle, section, ptr, count) >>> 0;
      const view = new Float32Array(this.exports.memory.buffer, ptr, copied);
      return view.slice();
    } finally {
      if (!isDynamic) {
        this.free(ptr, byteLen);
      }
    }
  }

  readSectionU8Text(section: number): string {
    const count = this.exports.sim_get_u8_len(this.appHandle, section) >>> 0;
    if (count === 0) {
      return '';
    }
    const ptr = this.alloc(count, 16);
    try {
      const copied = this.exports.sim_copy_u8(this.appHandle, section, ptr, count) >>> 0;
      const view = new Uint8Array(this.exports.memory.buffer, ptr, copied);
      return new TextDecoder().decode(view.slice());
    } finally {
      this.free(ptr, count);
    }
  }

  extractStaticWorld(): StaticWorldBuffers {
    const stopsRaw = this.readSectionU8Text(0);
    const stopNames = stopsRaw.length > 0 ? stopsRaw.split('\n') : [];
    const weatherLabel = this.readSectionU8Text(1) || 'Az Bulutlu';
    return {
      direction: this.direction,
      route: this.readSectionF32(0),
      stops: this.readSectionF32(1),
      terrain: this.readSectionF32(2),
      polyBuildings: this.readSectionF32(3),
      bldVerts: this.readSectionF32(4),
      bldTris: this.readSectionF32(5),
      boxBuildings: this.readSectionF32(6),
      sideRoads: this.readSectionF32(7),
      waterTris: this.readSectionF32(8),
      parkTris: this.readSectionF32(9),
      lamps: this.readSectionF32(10),
      trees: this.readSectionF32(11),
      tlights: this.readSectionF32(12),
      crosswalks: this.readSectionF32(13),
      osmWalls: this.readSectionF32(14),
      parkedCars: this.readSectionF32(15),
      lmSkyscrapers: this.readSectionF32(16),
      lmWaters: this.readSectionF32(17),
      lmGantries: this.readSectionF32(18),
      lmFlags: this.readSectionF32(19),
      lmWalls: this.readSectionF32(20),
      stopNames,
      weatherLabel,
    };
  }

  step(dt: number, inputBits: number, edgeBits: number, mouseDx: number, mouseDy: number): FrameState {
    const n =
      this.exports.sim_step(
        this.appHandle,
        dt,
        inputBits >>> 0,
        edgeBits >>> 0,
        mouseDx,
        mouseDy,
        this.framePtr,
        FRAME_OUT_LEN,
      ) >>> 0;
    if (n < FRAME_OUT_LEN) {
      throw new Error(`sim_step başarısız döndü (${n})`);
    }
    const f = new Float32Array(this.exports.memory.buffer, this.framePtr, FRAME_OUT_LEN);
    const flags = Math.round(f[70]);
    const audioEvents = Math.round(f[71]);
    return {
      camPx: f[0],
      camPy: f[1],
      camPz: f[2],
      camTx: f[3],
      camTy: f[4],
      camTz: f[5],
      camRoll: f[6],
      firstPerson: f[7] > 0.5,

      busX: f[8],
      busY: f[9],
      busZ: f[10],
      busYaw: f[11],
      busPitch: f[12],
      busRoll: f[13],
      busSpeed: f[14],
      slopePct: f[15],
      segIdx: Math.round(f[16]),
      routeDist: f[17],
      gear: Math.round(f[18]),
      rpm: f[19],
      airBar: f[20],
      steerWheelDeg: f[21],
      frontWheelRad: f[22],
      doorsOpen: f[23] > 0.5,
      leftSignal: f[24] > 0.5,
      rightSignal: f[25] > 0.5,
      wipersOn: f[26] > 0.5,
      wiperPhase: f[27],
      headlightsOn: f[28] > 0.5,
      braking: f[29] > 0.5,
      passengersOnboard: Math.round(f[30]),
      doorAnim: f[31],
      akbilFlash: f[32],
      comfortScore: f[33],
      harshGTimer: f[34],

      nextStopIdx: Math.round(f[35]),
      stopsCompleted: Math.round(f[36]),
      stopsMissed: Math.round(f[37]),
      boarding: f[38] > 0.5,
      inStopBay: f[39] > 0.5,
      canOpenDoors: f[40] > 0.5,
      boardingReadyToClose: f[41] > 0.5,
      stopBoardingTotal: Math.round(f[42]),
      stopBoarded: Math.round(f[43]),
      stopAlightingTotal: Math.round(f[44]),
      stopAlighted: Math.round(f[45]),
      totalBoarded: Math.round(f[46]),
      totalAlighted: Math.round(f[47]),
      totalFareTl: Math.round(f[48]),
      tripFinished: f[49] > 0.5,
      distToStop: f[50],
      noticeKind: Math.round(f[51]),
      noticeTimer: f[52],
      tripScore: Math.round(f[53]),

      sunFactor: f[54],
      nightFactor: f[55],
      sunElev: f[56],
      sunAzim: f[57],
      warmth: f[58],
      zenithR: f[59],
      zenithG: f[60],
      zenithB: f[61],
      horizonR: f[62],
      horizonG: f[63],
      horizonB: f[64],
      fogR: f[65],
      fogG: f[66],
      fogB: f[67],

      timeHours: f[68],
      simTime: f[69],
      isWet: (flags & 1) !== 0,
      handbrake: (flags & 2) !== 0,
      showHud: (flags & 4) !== 0,
      showHelp: (flags & 8) !== 0,
      rainOverride: (flags & 16) !== 0,
      audioEvents,
      tempC: f[72],
      windKmh: f[73],
      engPitch: f[74],
      engVol: f[75],
    };
  }

  readTraffic(): Float32Array {
    return this.readSectionF32(100);
  }

  readPedestrians(): Float32Array {
    return this.readSectionF32(101);
  }

  readRainDrops(): Float32Array {
    return this.readSectionF32(102);
  }

  readTrafficLightPhases(): Float32Array {
    return this.readSectionF32(103);
  }

  destroy(): void {
    this.free(this.framePtr, this.frameByteLen);
    if (this.dynScratchPtr !== 0) {
      this.free(this.dynScratchPtr, this.dynScratchBytes);
      this.dynScratchPtr = 0;
    }
    this.exports.sim_destroy(this.appHandle);
  }
}

function allocAndCopyBytes(exports: BloodWasmExports, bytes: Uint8Array): number {
  const size = Math.max(1, bytes.length);
  const ptr = exports.blood_alloc(size, 16) >>> 0;
  if (ptr === 0) {
    throw new Error(`WASM alloc failed for ${size} bytes`);
  }
  if (bytes.length > 0) {
    new Uint8Array(exports.memory.buffer, ptr, bytes.length).set(bytes);
  }
  return ptr;
}
