import * as THREE from 'three';
import { RetroAudioEngine } from './audio.ts';
import { RetroHudRenderer } from './hud.ts';
import { InputController } from './input.ts';
import { BusRigRenderer } from './renderer/cockpit.ts';
import { DynamicEntitiesManager } from './renderer/dynamicEntities.ts';
import { RETRO_HEIGHT, RETRO_WIDTH, RetroPostPipeline } from './renderer/retroPost.ts';
import { WorldSceneManager } from './renderer/worldBuilder.ts';
import { WasmSimBridge } from './wasm/bridge.ts';

async function bootstrap(): Promise<void> {
  const glCanvas = document.getElementById('gl-canvas') as HTMLCanvasElement;
  const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
  const overlay = document.getElementById('start-overlay') as HTMLDivElement;
  const loadBar = document.getElementById('load-bar') as HTMLDivElement;
  const loadStatus = document.getElementById('load-status') as HTMLDivElement;
  const startBtn = document.getElementById('start-btn') as HTMLButtonElement;

  const renderer = new THREE.WebGLRenderer({
    canvas: glCanvas,
    antialias: false,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(RETRO_WIDTH, RETRO_HEIGHT, false);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(72, RETRO_WIDTH / RETRO_HEIGHT, 0.15, 1600);
  const post = new RetroPostPipeline();

  const hud = new RetroHudRenderer(hudCanvas);
  const input = new InputController(glCanvas);
  const audio = new RetroAudioEngine();

  let bridge: WasmSimBridge;
  try {
    bridge = await WasmSimBridge.create((pct, msg) => {
      loadBar.style.width = `${Math.round(pct * 100)}%`;
      loadStatus.textContent = msg;
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    loadStatus.textContent = `Hata: ${msg}`;
    loadStatus.style.color = '#ff6c60';
    startBtn.textContent = 'BAŞLATILAMADI';
    throw err;
  }

  loadStatus.textContent = '3B İstanbul sahnesi GPU tamponlarına yükleniyor...';
  const staticWorld = bridge.extractStaticWorld();
  const worldMgr = new WorldSceneManager(scene, staticWorld);
  const busRig = new BusRigRenderer(scene);
  const dynMgr = new DynamicEntitiesManager(scene, staticWorld);

  // Initial 0-dt step so start screen already shows frame 0 behind overlay
  const initialState = bridge.step(0, 0, 0, 0, 0);
  applyCameraAndRender(initialState, camera, worldMgr, busRig, dynMgr, bridge, scene, renderer, post, hud, staticWorld);

  loadBar.style.width = '100%';
  loadStatus.textContent = `Hazır! ${staticWorld.stopNames.length} durak, ${Math.round(staticWorld.polyBuildings.length / 11)} bina yüklendi.`;
  startBtn.disabled = false;
  startBtn.textContent = 'SÜRÜŞE BAŞLA [ENTER / TIKLA]';

  let started = false;
  const startGame = async (): Promise<void> => {
    if (started) return;
    started = true;
    overlay.classList.add('hidden');
    input.setEnabled(true);
    await audio.initAndUnlock();
    let lastTs = performance.now();

    const tick = (now: number): void => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const inp = input.consumeFrameInput();
      const state = bridge.step(dt, inp.inputBits, inp.edgeBits, inp.mouseDx, inp.mouseDy);

      audio.update(state.audioEvents, state.engPitch, state.engVol);
      applyCameraAndRender(state, camera, worldMgr, busRig, dynMgr, bridge, scene, renderer, post, hud, staticWorld);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  startBtn.addEventListener('click', () => {
    void startGame();
  });
  window.addEventListener('keydown', (e) => {
    if (!started && (e.code === 'Enter' || e.code === 'Space')) {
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

  worldMgr.update(state, scene);
  busRig.update(state);
  dynMgr.update(scene, state, traffic, peds, rain);

  post.render(renderer, scene, camera);
  hud.render(state, staticWorld, traffic);
}

void bootstrap();
