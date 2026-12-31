/// <reference types="vite/client" />

import type { RouteDirection } from '../wasm/bridge.ts';
import { fetchStudioStatus, fetchStudioWorld, saveStudioWorld } from './api.ts';
import { StudioCameraController } from './cameraController.ts';
import { parseWorldDocFromFiles, serializeDocFiles } from './datCodec.ts';
import { conformTerrainToRoute, projectPointToRoute, snapStopsToRoute } from './geometryOps.ts';
import { HistoryManager } from './history.ts';
import { computeStudioOverrides } from './overrides.ts';
import { PlaytestController } from './playtest.ts';
import { chunkKeyForXZ, StudioSceneManager } from './studioScene.ts';
import { StudioToolManager } from './tools.ts';
import type { StudioOverridesFile, StudioWorldDoc } from './types.ts';
import { StudioUI } from './ui.ts';

if (!import.meta.env.DEV) {
  throw new Error('41AT Developer Map Studio is strictly available in Vite dev mode.');
}

async function bootstrapStudio(): Promise<void> {
  const topbar = document.getElementById('studio-topbar') as HTMLElement;
  const leftPanel = document.getElementById('studio-left') as HTMLElement;
  const rightPanel = document.getElementById('studio-right') as HTMLElement;
  const statusBar = document.getElementById('studio-statusbar') as HTMLElement;
  const overlay = document.getElementById('viewport-overlay') as HTMLElement;
  const viewportEl = document.getElementById('studio-viewport') as HTMLElement;
  const glCanvas = document.getElementById('studio-gl') as HTMLCanvasElement;
  const hudCanvas = document.getElementById('playtest-hud') as HTMLCanvasElement;
  const playtestBanner = document.getElementById('playtest-banner') as HTMLElement;
  const exitPlaytestBtn = document.getElementById('exit-playtest-btn') as HTMLButtonElement;
  const loadingMask = document.getElementById('loading-mask') as HTMLElement;
  const loadingText = document.getElementById('loading-text') as HTMLElement;

  const sceneMgr = new StudioSceneManager(glCanvas);
  const camCtrl = new StudioCameraController(sceneMgr.camera, glCanvas);
  const history = new HistoryManager();
  const tools = new StudioToolManager(sceneMgr, camCtrl, history, glCanvas);
  const playtest = new PlaytestController(sceneMgr, glCanvas, hudCanvas, playtestBanner);

  let currentDoc: StudioWorldDoc | null = null;
  let currentOverrides: StudioOverridesFile | null = null;
  let saving = false;

  const syncViewportSize = (): void => {
    if (playtest.isActive) return;
    const rect = viewportEl.getBoundingClientRect();
    sceneMgr.resize(rect.width, rect.height);
  };
  new ResizeObserver(syncViewportSize).observe(viewportEl);

  const loadDirection = async (dir: RouteDirection): Promise<void> => {
    if (history.isDirty) {
      const ok = window.confirm('Kaydedilmemiş değişiklikler var. Yön değiştirirseniz kaybolacak. Devam edilsin mi?');
      if (!ok) {
        ui.renderAll();
        return;
      }
    }
    loadingMask.classList.remove('hidden');
    loadingText.textContent = `Harita verileri okunuyor (${dir})...`;

    const [status, world] = await Promise.all([fetchStudioStatus(), fetchStudioWorld(dir)]);
    loadingText.textContent = `3B sahne inşa ediliyor (${status.files.length} dosya)...`;

    const doc = parseWorldDocFromFiles(dir, world.files, world.overrides);
    currentDoc = doc;
    currentOverrides = world.overrides;
    history.clear();
    sceneMgr.loadDoc(doc);
    tools.setDoc(doc);
    ui.setDoc(doc);

    if (doc.route.length > 0) {
      const p0 = doc.route[0];
      camCtrl.flyTo(p0.x, p0.y, p0.z, 95);
    }
    loadingMask.classList.add('hidden');
    ui.showToast(`Yüklendi: ${doc.buildings.length} bina, ${doc.terrain.length} arazi hücresi`);
  };

  const handleSave = async (): Promise<void> => {
    if (!currentDoc || saving) return;
    saving = true;
    try {
      ui.showToast('Diske yazılıyor...');
      const files = serializeDocFiles(currentDoc);
      const nextOverrides = computeStudioOverrides(currentDoc, currentOverrides);
      const res = await saveStudioWorld(currentDoc.direction, files, nextOverrides);
      currentOverrides = nextOverrides;
      history.markSaved();
      ui.renderAll();
      ui.showToast(`Kaydedildi (${res.written.length} dosya + studio_overrides.json)`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ui.showToast(`Kaydetme hatası: ${msg}`);
    } finally {
      saving = false;
    }
  };

  const handlePlaytest = async (): Promise<void> => {
    if (!currentDoc || playtest.isActive) return;
    let spawnDist = 0;
    if (tools.selection.length > 0) {
      const first = tools.selection[0];
      if (first.layer === 'stops') {
        const st = currentDoc.stops.find((s) => s.id === first.id);
        if (st) spawnDist = Math.max(0, st.routeDist - 22);
      } else {
        const center = sceneMgr.getRecordCenter(first);
        if (center) {
          const proj = projectPointToRoute(center.x, center.z, currentDoc.route);
          if (proj) spawnDist = proj.routeDist;
        }
      }
    } else {
      const proj = projectPointToRoute(sceneMgr.camera.position.x, sceneMgr.camera.position.z, currentDoc.route);
      if (proj) spawnDist = proj.routeDist;
    }

    loadingMask.classList.remove('hidden');
    loadingText.textContent = `WASM sürüş testi başlatılıyor (${Math.round(spawnDist)}m)...`;
    try {
      topbar.classList.add('hidden');
      leftPanel.classList.add('hidden');
      rightPanel.classList.add('hidden');
      statusBar.classList.add('hidden');
      overlay.classList.add('hidden');
      tools.transformControls.detach();
      await playtest.start(currentDoc, spawnDist);
      loadingMask.classList.add('hidden');
    } catch (err) {
      loadingMask.classList.add('hidden');
      exitPlaytest();
      ui.showToast(`Playtest hatası: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const exitPlaytest = (): void => {
    const rect = viewportEl.getBoundingClientRect();
    playtest.stop(rect.width, rect.height);
    topbar.classList.remove('hidden');
    leftPanel.classList.remove('hidden');
    rightPanel.classList.remove('hidden');
    statusBar.classList.remove('hidden');
    overlay.classList.remove('hidden');
    tools.syncGizmo();
    syncViewportSize();
  };

  exitPlaytestBtn.addEventListener('click', exitPlaytest);

  const handleSnapStops = (): void => {
    if (!currentDoc) return;
    const doc = currentDoc;
    const before = doc.stops.map((s) => ({ x: s.x, y: s.y, z: s.z, routeDist: s.routeDist, dirty: s.dirtyFromBaseline }));
    const changed = snapStopsToRoute(doc.stops, doc.route, 1.3);
    if (changed === 0) {
      ui.showToast('Tüm duraklar zaten rotaya hizalı.');
      return;
    }
    const after = doc.stops.map((s) => ({ x: s.x, y: s.y, z: s.z, routeDist: s.routeDist, dirty: s.dirtyFromBaseline }));
    history.pushExecuted({
      label: `Durakları yapıştır (${changed})`,
      dirtyLayers: ['stops'],
      execute: () => {
        doc.stops.forEach((s, i) => Object.assign(s, after[i], { dirtyFromBaseline: after[i].dirty }));
        sceneMgr.rebuildLayer('stops');
        tools.syncGizmo();
        ui.renderAll();
      },
      revert: () => {
        doc.stops.forEach((s, i) => Object.assign(s, before[i], { dirtyFromBaseline: before[i].dirty }));
        sceneMgr.rebuildLayer('stops');
        tools.syncGizmo();
        ui.renderAll();
      },
    });
    sceneMgr.rebuildLayer('stops');
    tools.syncGizmo();
    ui.renderAll();
    ui.showToast(`${changed} durak rotaya yapıştırıldı.`);
  };

  const handleConformTerrain = (): void => {
    if (!currentDoc) return;
    const doc = currentDoc;
    const before = doc.terrain.map((c) => ({ y00: c.y00, y10: c.y10, y11: c.y11, y01: c.y01, dirty: c.dirtyFromBaseline }));
    const modifiedIdx = conformTerrainToRoute(doc.terrain, doc.route);
    if (modifiedIdx.length === 0) {
      ui.showToast('Arazi zaten yol kotuna uyumlu.');
      return;
    }
    const dirtyChunks = new Set<string>();
    const afterMap = new Map<number, { y00: number; y10: number; y11: number; y01: number; dirty: boolean }>();
    for (const idx of modifiedIdx) {
      const c = doc.terrain[idx];
      afterMap.set(idx, { y00: c.y00, y10: c.y10, y11: c.y11, y01: c.y01, dirty: c.dirtyFromBaseline });
      dirtyChunks.add(chunkKeyForXZ((c.x0 + c.x1) * 0.5, (c.z0 + c.z1) * 0.5));
    }
    history.pushExecuted({
      label: `Araziyi yola uydur (${modifiedIdx.length})`,
      dirtyLayers: ['terrain'],
      dirtyChunks,
      execute: () => {
        for (const [idx, v] of afterMap.entries()) {
          const c = doc.terrain[idx];
          c.y00 = v.y00;
          c.y10 = v.y10;
          c.y11 = v.y11;
          c.y01 = v.y01;
          c.dirtyFromBaseline = v.dirty;
        }
        sceneMgr.rebuildLayer('terrain', dirtyChunks);
        ui.renderAll();
      },
      revert: () => {
        for (const idx of modifiedIdx) {
          const c = doc.terrain[idx];
          const b = before[idx];
          c.y00 = b.y00;
          c.y10 = b.y10;
          c.y11 = b.y11;
          c.y01 = b.y01;
          c.dirtyFromBaseline = b.dirty;
        }
        sceneMgr.rebuildLayer('terrain', dirtyChunks);
        ui.renderAll();
      },
    });
    sceneMgr.rebuildLayer('terrain', dirtyChunks);
    ui.renderAll();
    ui.showToast(`${modifiedIdx.length} arazi hücresi yola uyduruldu.`);
  };

  const ui = new StudioUI(
    topbar,
    leftPanel,
    rightPanel,
    statusBar,
    overlay,
    sceneMgr,
    camCtrl,
    tools,
    history,
    {
      onDirectionChange: (dir) => {
        void loadDirection(dir);
      },
      onSave: () => {
        void handleSave();
      },
      onPlaytest: () => {
        void handlePlaytest();
      },
      onSnapStops: handleSnapStops,
      onConformTerrain: handleConformTerrain,
      onToggleRetro: () => {
        const rect = viewportEl.getBoundingClientRect();
        sceneMgr.setRetroPreview(!sceneMgr.retroPreview, rect.width, rect.height);
        ui.renderAll();
      },
    },
  );

  tools.onStateChange = () => ui.renderAll();
  tools.onCursorMove = (pos, rdist) => ui.setCursorInfo(pos.x, pos.y, pos.z, rdist);
  tools.onToast = (msg) => ui.showToast(msg);

  window.addEventListener('keydown', (e) => {
    if (playtest.isActive) {
      if (e.code === 'Escape') {
        e.preventDefault();
        exitPlaytest();
      }
      return;
    }

    const activeEl = document.activeElement;
    const typing =
      activeEl instanceof HTMLInputElement ||
      activeEl instanceof HTMLTextAreaElement ||
      activeEl instanceof HTMLSelectElement;

    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyS') {
      e.preventDefault();
      void handleSave();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
      e.preventDefault();
      const cmd = e.shiftKey ? history.redo() : history.undo();
      if (cmd) {
        ui.showToast(`${e.shiftKey ? 'Yinelendi' : 'Geri alındı'}: ${cmd.label}`);
        ui.renderAll();
      }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyY') {
      e.preventDefault();
      const cmd = history.redo();
      if (cmd) {
        ui.showToast(`Yinelendi: ${cmd.label}`);
        ui.renderAll();
      }
      return;
    }

    if (typing) return;

    const gizmoHotkeyAllowed = camCtrl.mode !== 'freefly' || e.altKey;
    if (e.code === 'KeyQ' && gizmoHotkeyAllowed) tools.setTool('select');
    else if (e.code === 'KeyW' && gizmoHotkeyAllowed) tools.setGizmoMode('translate');
    else if (e.code === 'KeyE' && gizmoHotkeyAllowed) tools.setGizmoMode('rotate');
    else if (e.code === 'KeyR') tools.setGizmoMode('scale');
    else if (e.code === 'Digit1') {
      camCtrl.setMode('freefly');
      ui.renderAll();
    } else if (e.code === 'Digit2') {
      camCtrl.setMode('orbit');
      ui.renderAll();
    } else if (e.code === 'Digit3') {
      camCtrl.setMode('topdown');
      ui.renderAll();
    } else if (e.code === 'KeyF' && tools.selection.length > 0) {
      const pos = sceneMgr.getRecordCenter(tools.selection[0]);
      if (pos) camCtrl.flyTo(pos.x, pos.y, pos.z, 65);
    } else if (e.code === 'KeyP') {
      void handlePlaytest();
    } else if (e.code === 'Enter') {
      tools.finishDraft();
    } else if (e.code === 'Escape') {
      tools.cancelDraft();
      tools.clearSelection();
    } else if (e.code === 'Delete' || e.code === 'Backspace') {
      e.preventDefault();
      tools.deleteSelection();
    }
  });

  window.addEventListener('beforeunload', (e) => {
    if (history.isDirty) {
      e.preventDefault();
    }
  });

  syncViewportSize();
  await loadDirection('ayazaga-to-ytu');

  let lastTs = performance.now();
  let frames = 0;
  let fpsTimer = 0;

  const loop = (now: number): void => {
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;
    if (!playtest.isActive) {
      camCtrl.update(dt);
      sceneMgr.render();
      frames++;
      fpsTimer += dt;
      if (fpsTimer >= 0.5) {
        ui.setFps(frames / fpsTimer);
        frames = 0;
        fpsTimer = 0;
      }
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}

void bootstrapStudio();
