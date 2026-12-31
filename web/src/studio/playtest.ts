import * as THREE from 'three';
import { RetroAudioEngine } from '../audio.ts';
import { RetroHudRenderer } from '../hud.ts';
import { InputController } from '../input.ts';
import { BusRigRenderer } from '../renderer/cockpit.ts';
import { DynamicEntitiesManager } from '../renderer/dynamicEntities.ts';
import { RETRO_HEIGHT, RETRO_WIDTH, RetroPostPipeline } from '../renderer/retroPost.ts';
import { WorldSceneManager } from '../renderer/worldBuilder.ts';
import { WasmSimBridge } from '../wasm/bridge.ts';
import { serializeAllToBuffers } from './datCodec.ts';
import type { StudioSceneManager } from './studioScene.ts';
import type { StudioWorldDoc } from './types.ts';

export class PlaytestController {
  private readonly studioScene: StudioSceneManager;
  private readonly glCanvas: HTMLCanvasElement;
  private readonly hudCanvas: HTMLCanvasElement;
  private readonly banner: HTMLElement;
  private readonly input: InputController;
  private readonly hud: RetroHudRenderer;
  private readonly audio: RetroAudioEngine;
  private readonly post: RetroPostPipeline;

  private active = false;
  private rafId = 0;
  private bridge: WasmSimBridge | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private worldMgr: WorldSceneManager | null = null;
  private dynMgr: DynamicEntitiesManager | null = null;
  private busRig: BusRigRenderer | null = null;

  onExit?: () => void;

  constructor(
    studioScene: StudioSceneManager,
    glCanvas: HTMLCanvasElement,
    hudCanvas: HTMLCanvasElement,
    banner: HTMLElement,
  ) {
    this.studioScene = studioScene;
    this.glCanvas = glCanvas;
    this.hudCanvas = hudCanvas;
    this.banner = banner;
    this.input = new InputController(glCanvas);
    this.hud = new RetroHudRenderer(hudCanvas);
    this.audio = new RetroAudioEngine();
    this.post = new RetroPostPipeline();
  }

  get isActive(): boolean {
    return this.active;
  }

  async start(doc: StudioWorldDoc, spawnRouteDist: number): Promise<void> {
    if (this.active) return;
    this.active = true;

    const buffers = serializeAllToBuffers(doc);
    const bridge = await WasmSimBridge.createFromBuffers(doc.direction, buffers);
    bridge.teleportToRouteDist(spawnRouteDist);

    const staticWorld = bridge.extractStaticWorld();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(72, RETRO_WIDTH / RETRO_HEIGHT, 0.15, 1600);
    const worldMgr = new WorldSceneManager(scene, staticWorld);
    const dynMgr = new DynamicEntitiesManager(scene, staticWorld);
    const busRig = new BusRigRenderer(scene);

    this.bridge = bridge;
    this.scene = scene;
    this.camera = camera;
    this.worldMgr = worldMgr;
    this.dynMgr = dynMgr;
    this.busRig = busRig;

    this.glCanvas.classList.add('retro-pixel');
    this.hudCanvas.classList.remove('hidden');
    this.banner.classList.remove('hidden');
    this.studioScene.renderer.setPixelRatio(1);
    this.studioScene.renderer.setSize(RETRO_WIDTH, RETRO_HEIGHT, false);

    this.input.setEnabled(true);
    await this.audio.initAndUnlock();

    let lastTs = performance.now();
    const tick = (now: number): void => {
      if (!this.active || !this.bridge || !this.scene || !this.camera || !this.worldMgr || !this.dynMgr || !this.busRig) {
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;
      const inp = this.input.consumeFrameInput();
      const state = this.bridge.step(dt, inp.inputBits, inp.edgeBits, inp.mouseDx, inp.mouseDy);

      this.audio.update(state.audioEvents, state.engPitch, state.engVol);

      const fovy = state.firstPerson ? 72 : 55;
      if (this.camera.fov !== fovy) {
        this.camera.fov = fovy;
        this.camera.updateProjectionMatrix();
      }
      const rx = -Math.cos(state.busYaw);
      const rz = Math.sin(state.busYaw);
      const sinR = Math.sin(state.camRoll);
      const cosR = Math.cos(state.camRoll);
      this.camera.up.set(-rx * sinR, cosR, -rz * sinR);
      this.camera.position.set(state.camPx, state.camPy, state.camPz);
      this.camera.lookAt(state.camTx, state.camTy, state.camTz);

      const traffic = this.bridge.readTraffic();
      const peds = this.bridge.readPedestrians();
      const rain = this.bridge.readRainDrops();
      const tlightPhases = this.bridge.readTrafficLightPhases();

      this.worldMgr.update(state, this.scene);
      this.busRig.update(state);
      this.dynMgr.update(this.scene, state, traffic, peds, rain, tlightPhases);

      this.post.render(this.studioScene.renderer, this.scene, this.camera);
      this.hud.render(state, staticWorld, traffic, this.camera, this.input.isAiDebugEnabled());

      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  stop(viewportWidth: number, viewportHeight: number): void {
    if (!this.active) return;
    this.active = false;
    cancelAnimationFrame(this.rafId);
    this.input.setEnabled(false);
    this.audio.update(0, 0.7, 0);

    if (this.scene) {
      this.worldMgr?.dispose(this.scene);
      this.dynMgr?.dispose(this.scene);
    }
    this.bridge?.destroy();
    this.bridge = null;
    this.scene = null;
    this.camera = null;
    this.worldMgr = null;
    this.dynMgr = null;
    this.busRig = null;

    this.glCanvas.classList.remove('retro-pixel');
    this.hudCanvas.classList.add('hidden');
    this.banner.classList.add('hidden');
    this.studioScene.resize(viewportWidth, viewportHeight);
    this.onExit?.();
  }

  dispose(): void {
    this.post.dispose();
  }
}
