import * as THREE from 'three';
import { RetroAudioEngine } from './audio.ts';
import { RetroHudRenderer } from './hud.ts';
import { InputController } from './input.ts';
import { BusRigRenderer } from './renderer/cockpit.ts';
import { DynamicEntitiesManager } from './renderer/dynamicEntities.ts';
import { RETRO_HEIGHT, RETRO_WIDTH, RetroPostPipeline } from './renderer/retroPost.ts';
import { WorldSceneManager } from './renderer/worldBuilder.ts';
import {
  ROUTE_DIRECTIONS,
  type RouteDirection,
  type StaticWorldBuffers,
  WasmSimBridge,
} from './wasm/bridge.ts';

async function bootstrap(): Promise<void> {
  const glCanvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
  const overlay = document.getElementById('start-overlay') as HTMLDivElement;
  const loadBar = document.getElementById('load-bar') as HTMLDivElement;
  const loadStatus = document.getElementById('load-status') as HTMLDivElement;
  const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
  const routeTitle = document.getElementById('route-title') as HTMLHeadingElement;
  const dirButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('#direction-selector .dir-btn'));

  const renderer = new THREE.WebGLRenderer({
    canvas: glCanvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    72,
    Math.max(1, window.innerWidth) / Math.max(1, window.innerHeight),
    0.15,
    1600,
  );
  const initialDpr = Math.min(window.devicePixelRatio || 1, 2);
  const post = new RetroPostPipeline(
    Math.max(1, Math.floor(window.innerWidth * initialDpr)),
    Math.max(1, Math.floor(window.innerHeight * initialDpr)),
  );

  let lastAppliedRetro: boolean | null = null;
  const syncViewport = (retro: boolean): void => {
    glCanvas.classList.toggle('retro-pixelated', retro);
    hudCanvas.classList.toggle('retro-pixelated', retro);
    if (retro) {
      renderer.setPixelRatio(1);
      renderer.setSize(RETRO_WIDTH, RETRO_HEIGHT, false);
      camera.aspect = RETRO_WIDTH / RETRO_HEIGHT;
      camera.updateProjectionMatrix();
    } else {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      renderer.setPixelRatio(dpr);
      renderer.setSize(vw, vh, false);
      post.resize(Math.floor(vw * dpr), Math.floor(vh * dpr));
      camera.aspect = vw / vh;
      camera.updateProjectionMatrix();
    }
    lastAppliedRetro = retro;
  };
  syncViewport(false);
  window.addEventListener('resize', () => {
    syncViewport(input.isRetroMode());
  });

  const hud = new RetroHudRenderer(hudCanvas);
  const input = new InputController(glCanvas);
  const audio = new RetroAudioEngine();
  const busRig = new BusRigRenderer(scene);

  let currentDirection: RouteDirection = 'ayazaga-to-ytu';
  let started = false;
  let loading = false;
  let bridge: WasmSimBridge | null = null;
  let staticWorld: StaticWorldBuffers | null = null;
  let worldMgr: WorldSceneManager | null = null;
  let dynMgr: DynamicEntitiesManager | null = null;

  const updateDirButtons = (dir: RouteDirection, busy: boolean): void => {
    routeTitle.textContent = ROUTE_DIRECTIONS[dir].label;
    for (const btn of dirButtons) {
      const btnDir = btn.dataset.dir as RouteDirection | undefined;
      btn.classList.toggle('active', btnDir === dir);
      btn.disabled = busy || started;
    }
  };

  const loadDirection = async (dir: RouteDirection): Promise<void> => {
    if (started || loading) return;
    loading = true;
    currentDirection = dir;
    updateDirButtons(dir, true);
    startBtn.disabled = true;
    startBtn.textContent = 'YÜKLENİYOR...';
    loadBar.style.width = '4%';
    loadStatus.style.color = '#cfd6e4';

    try {
      if (worldMgr) {
        worldMgr.dispose(scene);
        worldMgr = null;
      }
      if (dynMgr) {
        dynMgr.dispose(scene);
        dynMgr = null;
      }
      if (bridge) {
        bridge.destroy();
        bridge = null;
      }
      staticWorld = null;

      const nextBridge = await WasmSimBridge.create(dir, (pct, msg) => {
        loadBar.style.width = `${Math.round(pct * 100)}%`;
        loadStatus.textContent = msg;
      });
      loadStatus.textContent = '3B İstanbul sahnesi GPU tamponlarına yükleniyor...';
      const nextStatic = nextBridge.extractStaticWorld();
      const nextWorldMgr = new WorldSceneManager(scene, nextStatic);
      const nextDynMgr = new DynamicEntitiesManager(scene, nextStatic);

      bridge = nextBridge;
      staticWorld = nextStatic;
      worldMgr = nextWorldMgr;
      dynMgr = nextDynMgr;

      // Initial 0-dt step so start screen already shows frame 0 behind overlay
      const initialState = bridge.step(0, 0, 0, 0, 0);
      applyCameraAndRender(
        initialState,
        camera,
        worldMgr,
        busRig,
        dynMgr,
        bridge,
        scene,
        renderer,
        post,
        hud,
        staticWorld,
        false,
        input.isRetroMode(),
      );

      const dirInfo = ROUTE_DIRECTIONS[dir];
      loadBar.style.width = '100%';
      loadStatus.textContent = `${dirInfo.shortLabel} — ${staticWorld.stopNames.length} durak, ${Math.round(staticWorld.polyBuildings.length / 11)} bina hazır.`;
      startBtn.disabled = false;
      startBtn.textContent = 'SÜRÜŞE BAŞLA [ENTER / TIKLA]';
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      loadStatus.textContent = `Hata: ${msg}`;
      loadStatus.style.color = '#ff6c60';
      startBtn.textContent = 'BAŞLATILAMADI';
      throw err;
    } finally {
      loading = false;
      updateDirButtons(currentDirection, false);
    }
  };

  for (const btn of dirButtons) {
    btn.addEventListener('click', () => {
      const dir = btn.dataset.dir as RouteDirection | undefined;
      if (dir && dir !== currentDirection) {
        void loadDirection(dir);
      }
    });
  }

  await loadDirection(currentDirection);

  const startGame = async (): Promise<void> => {
    if (started || loading || !bridge || !staticWorld || !worldMgr || !dynMgr) return;
    started = true;
    updateDirButtons(currentDirection, true);
    overlay.classList.add('hidden');
    input.setEnabled(true);
    await audio.initAndUnlock();
    let lastTs = performance.now();

    const activeBridge = bridge;
    const activeWorld = staticWorld;
    const activeWorldMgr = worldMgr;
    const activeDynMgr = dynMgr;

    const tick = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const inp = input.consumeFrameInput();
      const retro = input.isRetroMode();
      if (retro !== lastAppliedRetro) {
        post.setRetroMode(retro);
        audio.setRetroMode(retro);
        syncViewport(retro);
      }
      const state = activeBridge.step(dt, inp.inputBits, inp.edgeBits, inp.mouseDx, inp.mouseDy);

      audio.update(state.audioEvents, state.engPitch, state.engVol);
      applyCameraAndRender(
        state,
        camera,
        activeWorldMgr,
        busRig,
        activeDynMgr,
        activeBridge,
        scene,
        renderer,
        post,
        hud,
        activeWorld,
        input.isAiDebugEnabled(),
        retro,
      );
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  startBtn.addEventListener('click', () => {
    void startGame();
  });
  window.addEventListener('keydown', (e) => {
    if (started) return;
    if (e.code === 'Digit1' && currentDirection !== 'ayazaga-to-ytu') {
      e.preventDefault();
      void loadDirection('ayazaga-to-ytu');
    } else if (e.code === 'Digit2' && currentDirection !== 'ytu-to-ayazaga') {
      e.preventDefault();
      void loadDirection('ytu-to-ayazaga');
    } else if (e.code === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      void startGame();
    }
  });
}

function applyCameraAndRender(
  state: ReturnType<WasmSimBridge['step']>,
  camera: THREE.PerspectiveCamera,
  worldMgr: WorldSceneManager,
  busRig: BusRigRenderer,
  dynMgr: DynamicEntitiesManager,
  bridge: WasmSimBridge,
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  post: RetroPostPipeline,
  hud: RetroHudRenderer,
  staticWorld: ReturnType<WasmSimBridge['extractStaticWorld']>,
  aiDebug = false,
  retroMode = false,
): void {
  const fovy = state.firstPerson ? 72 : 55;
  if (camera.fov !== fovy) {
    camera.fov = fovy;
    camera.updateProjectionMatrix();
  }

  const rx = -Math.cos(state.busYaw);
  const rz = Math.sin(state.busYaw);
  const sinR = Math.sin(state.camRoll);
  const cosR = Math.cos(state.camRoll);
  camera.up.set(-rx * sinR, cosR, -rz * sinR);
  camera.position.set(state.camPx, state.camPy, state.camPz);
  camera.lookAt(state.camTx, state.camTy, state.camTz);

  const traffic = bridge.readTraffic();
  const peds = bridge.readPedestrians();
  const rain = bridge.readRainDrops();
  const tlightPhases = bridge.readTrafficLightPhases();

  worldMgr.update(state, scene);
  busRig.update(state);
  dynMgr.update(scene, state, traffic, peds, rain, tlightPhases);

  post.setAtmosphereParams(state.nightFactor, state.isWet ? 1 : 0, state.warmth);
  post.render(renderer, scene, camera);
  hud.render(state, staticWorld, traffic, camera, aiDebug, retroMode);
}

void bootstrap();
