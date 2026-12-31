import { ROUTE_DIRECTIONS, type RouteDirection } from '../wasm/bridge.ts';
import type { StudioCameraController } from './cameraController.ts';
import { recomputeRouteMetrics } from './datCodec.ts';
import { reprojectStopsToRoute } from './geometryOps.ts';
import type { EditCommand, HistoryManager } from './history.ts';
import { chunkKeyForXZ, type StudioSceneManager } from './studioScene.ts';
import type { StudioToolManager } from './tools.ts';
import type {
  CameraMode,
  GizmoMode,
  LayerName,
  PropTag,
  SelectionRef,
  StudioWorldDoc,
  ToolMode,
} from './types.ts';

const LAYER_LABELS: Array<{ key: LayerName; label: string }> = [
  { key: 'route', label: 'Güzergâh (route3d)' },
  { key: 'stops', label: 'Duraklar (stops3d)' },
  { key: 'buildings', label: 'Binalar (buildings)' },
  { key: 'props', label: 'Objeler & Landmark' },
  { key: 'roads', label: 'Yan Yollar (roads3d)' },
  { key: 'parks', label: 'Parklar (parks_poly)' },
  { key: 'water', label: 'Su (water_poly)' },
  { key: 'terrain', label: 'Arazi (terrain_grid)' },
];

const TOOL_BUTTONS: Array<{ id: ToolMode; label: string }> = [
  { id: 'select', label: 'Seç' },
  { id: 'route', label: 'Rota' },
  { id: 'stop', label: 'Durak' },
  { id: 'building', label: 'Bina' },
  { id: 'prop', label: 'Obje' },
  { id: 'road', label: 'Yol' },
  { id: 'park', label: 'Park' },
  { id: 'water', label: 'Su' },
  { id: 'terrain', label: 'Arazi' },
];

export interface StudioUiCallbacks {
  onDirectionChange: (dir: RouteDirection) => void;
  onSave: () => void;
  onPlaytest: () => void;
  onSnapStops: () => void;
  onConformTerrain: () => void;
  onToggleRetro: () => void;
}

export class StudioUI {
  private readonly topbar: HTMLElement;
  private readonly leftPanel: HTMLElement;
  private readonly rightPanel: HTMLElement;
  private readonly statusBar: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly sceneMgr: StudioSceneManager;
  private readonly camCtrl: StudioCameraController;
  private readonly tools: StudioToolManager;
  private readonly history: HistoryManager;
  private readonly cb: StudioUiCallbacks;

  private doc: StudioWorldDoc | null = null;
  private stopFilter = '';
  private cursorText = 'X: 0.0  Y: 0.0  Z: 0.0';
  private toastText = '';
  private toastTimer = 0;
  private fps = 60;

  constructor(
    topbar: HTMLElement,
    leftPanel: HTMLElement,
    rightPanel: HTMLElement,
    statusBar: HTMLElement,
    overlay: HTMLElement,
    sceneMgr: StudioSceneManager,
    camCtrl: StudioCameraController,
    tools: StudioToolManager,
    history: HistoryManager,
    cb: StudioUiCallbacks,
  ) {
    this.topbar = topbar;
    this.leftPanel = leftPanel;
    this.rightPanel = rightPanel;
    this.statusBar = statusBar;
    this.overlay = overlay;
    this.sceneMgr = sceneMgr;
    this.camCtrl = camCtrl;
    this.tools = tools;
    this.history = history;
    this.cb = cb;
  }

  setDoc(doc: StudioWorldDoc): void {
    this.doc = doc;
    this.renderAll();
  }

  setCursorInfo(x: number, y: number, z: number, routeDist: number | null): void {
    const rd = routeDist !== null ? `  |  Rota: ${routeDist.toFixed(1)}m` : '';
    this.cursorText = `X: ${x.toFixed(1)}  Y: ${y.toFixed(1)}  Z: ${z.toFixed(1)}${rd}`;
    this.renderStatusBar();
  }

  setFps(fps: number): void {
    this.fps = Math.round(fps);
    this.renderStatusBar();
  }

  showToast(msg: string): void {
    this.toastText = msg;
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastText = '';
      this.renderStatusBar();
    }, 3200);
    this.renderStatusBar();
  }

  renderAll(): void {
    this.renderTopbar();
    this.renderLeftPanel();
    this.renderRightPanel();
    this.renderStatusBar();
    this.renderOverlay();
  }

  private renderTopbar(): void {
    this.topbar.innerHTML = '';
    const doc = this.doc;

    // Direction
    const gDir = el('div', 'tb-group');
    const sel = document.createElement('select');
    sel.className = 'select';
    sel.style.width = '180px';
    for (const dirKey of ['ayazaga-to-ytu', 'ytu-to-ayazaga'] as RouteDirection[]) {
      const opt = document.createElement('option');
      opt.value = dirKey;
      opt.textContent = ROUTE_DIRECTIONS[dirKey].shortLabel;
      opt.selected = doc?.direction === dirKey;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => {
      this.cb.onDirectionChange(sel.value as RouteDirection);
    });
    gDir.appendChild(sel);
    this.topbar.appendChild(gDir);

    // Tools
    const gTools = el('div', 'tb-group');
    for (const t of TOOL_BUTTONS) {
      const b = btn(t.label, this.tools.activeTool === t.id ? 'btn active' : 'btn', () => {
        this.tools.setTool(t.id);
      });
      gTools.appendChild(b);
    }
    this.topbar.appendChild(gTools);

    // Gizmo
    const gGiz = el('div', 'tb-group');
    const gizModes: Array<{ id: GizmoMode; label: string }> = [
      { id: 'translate', label: 'Taşı[W]' },
      { id: 'rotate', label: 'Döndür[E]' },
      { id: 'scale', label: 'Ölçek[R]' },
    ];
    for (const gm of gizModes) {
      gGiz.appendChild(
        btn(gm.label, this.tools.gizmoMode === gm.id ? 'btn active' : 'btn', () => {
          this.tools.setGizmoMode(gm.id);
        }),
      );
    }
    this.topbar.appendChild(gGiz);

    // Camera
    const gCam = el('div', 'tb-group');
    const camModes: Array<{ id: CameraMode; label: string }> = [
      { id: 'freefly', label: 'Free[1]' },
      { id: 'orbit', label: 'Orbit[2]' },
      { id: 'topdown', label: 'Tepe[3]' },
    ];
    for (const cm of camModes) {
      gCam.appendChild(
        btn(cm.label, this.camCtrl.mode === cm.id ? 'btn active' : 'btn', () => {
          this.camCtrl.setMode(cm.id);
          this.renderTopbar();
          this.renderOverlay();
        }),
      );
    }
    gCam.appendChild(
      btn('8-Bit', this.sceneMgr.retroPreview ? 'btn active' : 'btn', () => {
        this.cb.onToggleRetro();
      }),
    );
    this.topbar.appendChild(gCam);

    // Undo / Redo & Quick ops
    const gOps = el('div', 'tb-group');
    const uBtn = btn('↶ Geri', 'btn', () => {
      const cmd = this.history.undo();
      if (cmd) {
        this.showToast(`Geri alındı: ${cmd.label}`);
        this.renderAll();
      }
    });
    uBtn.disabled = !this.history.canUndo;
    const rBtn = btn('↷ İleri', 'btn', () => {
      const cmd = this.history.redo();
      if (cmd) {
        this.showToast(`Yinelendi: ${cmd.label}`);
        this.renderAll();
      }
    });
    rBtn.disabled = !this.history.canRedo;
    gOps.appendChild(uBtn);
    gOps.appendChild(rBtn);
    gOps.appendChild(btn('Durak Yapıştır', 'btn', () => this.cb.onSnapStops()));
    gOps.appendChild(btn('Araziyi Uydur', 'btn', () => this.cb.onConformTerrain()));
    this.topbar.appendChild(gOps);

    this.topbar.appendChild(el('div', 'tb-spacer'));

    // Playtest & Save
    const gAct = el('div', 'tb-group');
    gAct.appendChild(btn('▶ Buradan Sür [P]', 'btn primary', () => this.cb.onPlaytest()));
    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = this.history.isDirty ? 'btn warn' : 'btn';
    if (this.history.isDirty) {
      const dot = el('span', 'dirty-dot');
      saveBtn.appendChild(dot);
    }
    saveBtn.appendChild(document.createTextNode('Kaydet [Ctrl+S]'));
    saveBtn.addEventListener('click', () => this.cb.onSave());
    gAct.appendChild(saveBtn);
    this.topbar.appendChild(gAct);
  }

  private renderLeftPanel(): void {
    this.leftPanel.innerHTML = '';
    const doc = this.doc;

    const layersSec = el('div', 'panel-section');
    layersSec.appendChild(titleRow('Katmanlar'));
    const counts: Record<LayerName, number> = {
      route: doc?.route.length ?? 0,
      stops: doc?.stops.length ?? 0,
      buildings: doc?.buildings.length ?? 0,
      props: doc?.props.length ?? 0,
      roads: doc?.roads.length ?? 0,
      parks: doc?.parks.length ?? 0,
      water: doc?.water.length ?? 0,
      terrain: doc?.terrain.length ?? 0,
    };

    for (const item of LAYER_LABELS) {
      const st = this.sceneMgr.layerStates[item.key];
      const row = el('div', 'layer-row');
      const eye = btn(st.visible ? '👁' : '—', st.visible ? 'icon-btn' : 'icon-btn off', () => {
        this.sceneMgr.setLayerVisible(item.key, !st.visible);
        this.renderLeftPanel();
      });
      eye.title = 'Görünürlük';
      const lock = btn(st.locked ? '🔒' : '🔓', st.locked ? 'icon-btn locked' : 'icon-btn', () => {
        this.sceneMgr.setLayerLocked(item.key, !st.locked);
        this.renderLeftPanel();
      });
      lock.title = 'Kilitle';

      const name = el('span', 'layer-name');
      name.textContent = item.label;
      const cnt = el('span', 'layer-count');
      cnt.textContent = String(counts[item.key]);

      row.append(eye, lock, name, cnt);
      layersSec.appendChild(row);
    }
    this.leftPanel.appendChild(layersSec);

    // Jump-to-Stop
    const stopsBox = el('div', 'stops-box');
    stopsBox.appendChild(titleRow(`Duraklara Git (${doc?.stops.length ?? 0})`));
    const search = document.createElement('input');
    search.className = 'input';
    search.placeholder = 'Durak ara...';
    search.value = this.stopFilter;
    search.addEventListener('input', () => {
      this.stopFilter = search.value;
      this.renderStopsList(listEl);
    });
    stopsBox.appendChild(search);

    const listEl = el('div', 'stops-list');
    this.renderStopsList(listEl);
    stopsBox.appendChild(listEl);
    this.leftPanel.appendChild(stopsBox);
  }

  private renderStopsList(listEl: HTMLElement): void {
    listEl.innerHTML = '';
    if (!this.doc) return;
    const q = this.stopFilter.trim().toLowerCase();
    for (const st of this.doc.stops) {
      if (q && !st.name.toLowerCase().includes(q)) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = st.isMajor ? 'stop-item major' : 'stop-item';
      const nm = el('span', 'name');
      nm.textContent = st.name;
      const dist = el('span', 'dist');
      dist.textContent = `${Math.round(st.routeDist)}m`;
      b.append(nm, dist);
      b.addEventListener('click', () => {
        this.tools.selection = [{ layer: 'stops', id: st.id }];
        this.tools.syncGizmo();
        this.camCtrl.flyTo(st.x, st.y, st.z, 65);
        this.renderRightPanel();
      });
      listEl.appendChild(b);
    }
  }

  private renderRightPanel(): void {
    this.rightPanel.innerHTML = '';
    if (!this.doc) return;

    // Active tool settings
    const toolSec = el('div', 'panel-section');
    toolSec.appendChild(titleRow(`Araç: ${this.tools.activeTool.toUpperCase()}`));
    this.renderToolSettings(toolSec);
    this.rightPanel.appendChild(toolSec);

    // Selection inspector
    const selSec = el('div', 'panel-section');
    const selCount = this.tools.selection.length;
    selSec.appendChild(titleRow(`Seçim (${selCount})`));
    if (selCount === 0) {
      const p = document.createElement('div');
      p.className = 'prop-label';
      p.textContent = 'Sahnede bir nesne seçin veya aktif araçla oluşturun.';
      selSec.appendChild(p);
    } else if (selCount > 1) {
      const p = document.createElement('div');
      p.className = 'prop-label';
      p.textContent = `${selCount} nesne seçili (Shift+Tık ile ekle/çıkar).`;
      selSec.appendChild(p);
      selSec.appendChild(this.makeSelectionActions());
    } else {
      this.renderSingleSelectionInspector(selSec, this.tools.selection[0]);
      selSec.appendChild(this.makeSelectionActions());
    }
    this.rightPanel.appendChild(selSec);
  }

  private makeSelectionActions(): HTMLElement {
    const row = el('div', 'row-actions');
    row.appendChild(
      btn('Odaklan [F]', 'btn', () => {
        const first = this.tools.selection[0];
        if (!first) return;
        const pos = this.sceneMgr.getRecordCenter(first);
        if (pos) this.camCtrl.flyTo(pos.x, pos.y, pos.z, 65);
      }),
    );
    row.appendChild(
      btn('Sil [Del]', 'btn danger', () => {
        this.tools.deleteSelection();
      }),
    );
    return row;
  }

  private renderToolSettings(container: HTMLElement): void {
    const o = this.tools.options;
    const tool = this.tools.activeTool;
    const grid = el('div', 'prop-grid');

    if (tool === 'select') {
      const msg = document.createElement('div');
      msg.className = 'prop-label';
      msg.textContent = 'Tık: Seç · Shift+Tık: Çoklu seçim · W/E/R: Gizmo';
      container.appendChild(msg);
      return;
    }
    if (tool === 'route') {
      const msg = document.createElement('div');
      msg.className = 'prop-label';
      msg.textContent = 'Sarı noktayı seç veya yola tıklayıp yeni nokta ekle.';
      container.appendChild(msg);
      return;
    }
    if (tool === 'stop') {
      const msg = document.createElement('div');
      msg.className = 'prop-label';
      msg.textContent = 'Haritaya tıkla: en yakın rota kenarına yeni durak ekler.';
      container.appendChild(msg);
      return;
    }
    if (tool === 'building') {
      grid.append(
        lbl('Çizim Modu'),
        selectEl(
          [
            ['box', '2-Tık Kutu'],
            ['polygon', 'Serbest Poligon'],
          ],
          o.buildingDrawMode,
          (v) => {
            o.buildingDrawMode = v as 'box' | 'polygon';
            this.tools.cancelDraft();
            this.renderRightPanel();
          },
        ),
        lbl('Yükseklik (m)'),
        numInput(o.buildingHeight, 1, (v) => {
          o.buildingHeight = Math.max(2, v);
        }),
        lbl('Tip (kind)'),
        selectEl(
          [
            ['0', 'Apartman (0)'],
            ['1', 'Cami (1)'],
            ['2', 'Gökdelen (2)'],
            ['3', 'Ticari/Kamu (3)'],
            ['4', 'Tarihi (4)'],
          ],
          String(o.buildingKind),
          (v) => {
            o.buildingKind = Number(v);
          },
        ),
        lbl('Renk (0-3)'),
        numInput(o.buildingColorIdx, 1, (v) => {
          o.buildingColorIdx = Math.max(0, Math.min(3, Math.round(v)));
        }),
      );
      container.appendChild(grid);
      if (o.buildingDrawMode === 'polygon') {
        const actions = el('div', 'row-actions');
        actions.appendChild(btn('Poligonu Bitir [Enter]', 'btn primary', () => this.tools.finishDraft()));
        actions.appendChild(btn('İptal [Esc]', 'btn', () => this.tools.cancelDraft()));
        container.appendChild(actions);
      }
      return;
    }
    if (tool === 'prop') {
      grid.append(
        lbl('Obje Tipi'),
        selectEl(
          [
            ['TR', 'Ağaç (TR)'],
            ['TL', 'Trafik Işığı (TL)'],
            ['CW', 'Yaya Geçidi (CW)'],
            ['WL', 'Tarihi Sur (WL - 2 tık)'],
            ['GN', 'Otoyol Tabelası (GN)'],
            ['FL', 'Bayrak Direği (FL)'],
          ],
          o.propTag,
          (v) => {
            o.propTag = v as PropTag;
            this.tools.cancelDraft();
          },
        ),
        lbl('Yükseklik'),
        numInput(o.propHeight, 0.5, (v) => {
          o.propHeight = Math.max(1, v);
        }),
        lbl('Varyant'),
        numInput(o.propVariant, 1, (v) => {
          o.propVariant = Math.max(0, Math.round(v));
        }),
      );
      container.appendChild(grid);
      return;
    }
    if (tool === 'road') {
      grid.append(
        lbl('Yarı Genişlik'),
        numInput(o.roadHalfWidth, 0.5, (v) => {
          o.roadHalfWidth = Math.max(1.5, v);
        }),
        lbl('Sınıf (0-3)'),
        numInput(o.roadClass, 1, (v) => {
          o.roadClass = Math.max(0, Math.min(3, Math.round(v)));
        }),
        lbl('Köprü'),
        chkInput(o.roadIsBridge, (v) => {
          o.roadIsBridge = v;
        }),
      );
      container.appendChild(grid);
      return;
    }
    if (tool === 'park') {
      grid.append(
        lbl('Mod'),
        selectEl(
          [
            ['polygon', 'Poligon Çiz'],
            ['erase', 'Fırça Sil'],
            ['retype', 'Fırça Tip Değiştir'],
          ],
          o.parkSubMode,
          (v) => {
            o.parkSubMode = v as 'polygon' | 'erase' | 'retype';
            this.tools.cancelDraft();
            this.renderRightPanel();
          },
        ),
        lbl('Park Tipi'),
        selectEl(
          [
            ['0', 'Çim/Park (0)'],
            ['1', 'Orman (1)'],
            ['2', 'Kampüs/Bahçe (2)'],
          ],
          String(o.parkKind),
          (v) => {
            o.parkKind = Number(v);
          },
        ),
        lbl('Fırça Yarıçap'),
        numInput(o.polyBrushRadius, 2, (v) => {
          o.polyBrushRadius = Math.max(3, v);
        }),
      );
      container.appendChild(grid);
      if (o.parkSubMode === 'polygon') {
        const actions = el('div', 'row-actions');
        actions.appendChild(btn('Poligonu Bitir [Enter]', 'btn primary', () => this.tools.finishDraft()));
        container.appendChild(actions);
      }
      return;
    }
    if (tool === 'water') {
      grid.append(
        lbl('Mod'),
        selectEl(
          [
            ['polygon', 'Poligon Çiz'],
            ['erase', 'Fırça Sil'],
            ['setY', 'Fırça Kot Ayarla'],
          ],
          o.waterSubMode,
          (v) => {
            o.waterSubMode = v as 'polygon' | 'erase' | 'setY';
            this.tools.cancelDraft();
            this.renderRightPanel();
          },
        ),
        lbl('Su Kotu Y'),
        numInput(o.waterY, 0.25, (v) => {
          o.waterY = v;
        }),
        lbl('Fırça Yarıçap'),
        numInput(o.polyBrushRadius, 2, (v) => {
          o.polyBrushRadius = Math.max(3, v);
        }),
      );
      container.appendChild(grid);
      if (o.waterSubMode === 'polygon') {
        const actions = el('div', 'row-actions');
        actions.appendChild(btn('Poligonu Bitir [Enter]', 'btn primary', () => this.tools.finishDraft()));
        container.appendChild(actions);
      }
      return;
    }
    if (tool === 'terrain') {
      grid.append(
        lbl('Fırça Modu'),
        selectEl(
          [
            ['raise', 'Yükselt'],
            ['lower', 'Alçalt'],
            ['flatten', 'Düzleştir'],
            ['conform', 'Yola Uydur'],
            ['paint', 'Arazi Tipi Boya'],
          ],
          o.terrainBrushMode,
          (v) => {
            o.terrainBrushMode = v as typeof o.terrainBrushMode;
          },
        ),
        lbl('Yarıçap (m)'),
        numInput(o.terrainBrushRadius, 2, (v) => {
          o.terrainBrushRadius = Math.max(5, Math.min(200, v));
        }),
        lbl('Güç'),
        numInput(o.terrainBrushStrength, 0.25, (v) => {
          o.terrainBrushStrength = Math.max(0.2, Math.min(15, v));
        }),
        lbl('Zemin Tipi'),
        selectEl(
          [
            ['0', 'Şehir/Toprak (0)'],
            ['1', 'Yeşil/Park (1)'],
            ['2', 'Su Tabanı (2)'],
          ],
          String(o.terrainLandType),
          (v) => {
            o.terrainLandType = Number(v);
          },
        ),
      );
      container.appendChild(grid);
    }
  }

  private renderSingleSelectionInspector(container: HTMLElement, sel: SelectionRef): void {
    if (!this.doc) return;
    const doc = this.doc;
    const grid = el('div', 'prop-grid');

    const pushEdit = (
      label: string,
      layer: LayerName,
      apply: () => void,
      revert: () => void,
      chunkKey?: string,
    ): void => {
      const dirtyChunks = chunkKey ? new Set([chunkKey]) : undefined;
      const cmd: EditCommand = {
        label,
        dirtyLayers: [layer],
        dirtyChunks,
        execute: () => {
          apply();
          this.sceneMgr.rebuildLayer(layer, dirtyChunks);
          this.tools.syncGizmo();
          this.renderAll();
        },
        revert: () => {
          revert();
          this.sceneMgr.rebuildLayer(layer, dirtyChunks);
          this.tools.syncGizmo();
          this.renderAll();
        },
      };
      this.history.executeAndPush(cmd);
    };

    if (sel.layer === 'route') {
      const r = doc.route.find((x) => x.id === sel.id);
      if (!r) return;
      const editField = (label: string, fn: () => void) => {
        const snap = { x: r.x, y: r.y, z: r.z, isBridge: r.isBridge, halfWidth: r.halfWidth, mod: doc.routeModified };
        pushEdit(
          label,
          'route',
          () => {
            fn();
            doc.routeModified = true;
            recomputeRouteMetrics(doc.route);
            reprojectStopsToRoute(doc.stops, doc.route);
          },
          () => {
            r.x = snap.x;
            r.y = snap.y;
            r.z = snap.z;
            r.isBridge = snap.isBridge;
            r.halfWidth = snap.halfWidth;
            doc.routeModified = snap.mod;
            recomputeRouteMetrics(doc.route);
            reprojectStopsToRoute(doc.stops, doc.route);
          },
        );
      };
      grid.append(
        lbl('X'), numInput(r.x, 0.5, (v) => editField('Rota X', () => { r.x = v; })),
        lbl('Y'), numInput(r.y, 0.25, (v) => editField('Rota Y', () => { r.y = v; })),
        lbl('Z'), numInput(r.z, 0.5, (v) => editField('Rota Z', () => { r.z = v; })),
        lbl('Yarı Genişlik'), numInput(r.halfWidth, 0.25, (v) => editField('Rota Genişlik', () => { r.halfWidth = Math.max(2, Math.min(20, v)); })),
        lbl('Köprü'), chkInput(r.isBridge, (v) => editField('Rota Köprü', () => { r.isBridge = v; })),
      );
    } else if (sel.layer === 'stops') {
      const s = doc.stops.find((x) => x.id === sel.id);
      if (!s) return;
      const editStop = (label: string, fn: () => void) => {
        const snap = { ...s };
        pushEdit(label, 'stops', () => { fn(); s.dirtyFromBaseline = true; reprojectStopsToRoute(doc.stops, doc.route); }, () => { Object.assign(s, snap); });
      };
      grid.append(
        lbl('Durak Adı'), txtInput(s.name, (v) => editStop('Durak Adı', () => { s.name = v; })),
        lbl('Ana Durak'), chkInput(s.isMajor, (v) => editStop('Durak Tipi', () => { s.isMajor = v; })),
        lbl('X'), numInput(s.x, 0.5, (v) => editStop('Durak X', () => { s.x = v; })),
        lbl('Y'), numInput(s.y, 0.25, (v) => editStop('Durak Y', () => { s.y = v; })),
        lbl('Z'), numInput(s.z, 0.5, (v) => editStop('Durak Z', () => { s.z = v; })),
      );
    } else if (sel.layer === 'buildings') {
      const b = doc.buildings.find((x) => x.id === sel.id);
      if (!b) return;
      const ck = chunkKeyForXZ(b.cx, b.cz);
      const editBld = (label: string, fn: () => void) => {
        const snap = { baseY: b.baseY, height: b.height, kind: b.kind, colorIdx: b.colorIdx, dirty: b.dirtyFromBaseline };
        pushEdit(
          label,
          'buildings',
          () => { fn(); b.dirtyFromBaseline = true; },
          () => { b.baseY = snap.baseY; b.height = snap.height; b.kind = snap.kind; b.colorIdx = snap.colorIdx; b.dirtyFromBaseline = snap.dirty; },
          ck,
        );
      };
      grid.append(
        lbl('Taban Y'), numInput(b.baseY, 0.5, (v) => editBld('Bina Y', () => { b.baseY = v; })),
        lbl('Yükseklik'), numInput(b.height, 0.5, (v) => editBld('Bina Yükseklik', () => { b.height = Math.max(2, v); })),
        lbl('Tip (kind)'), numInput(b.kind, 1, (v) => editBld('Bina Tipi', () => { b.kind = Math.max(0, Math.min(4, Math.round(v))); })),
        lbl('Renk (0-3)'), numInput(b.colorIdx, 1, (v) => editBld('Bina Rengi', () => { b.colorIdx = Math.max(0, Math.min(3, Math.round(v))); })),
      );
    } else if (sel.layer === 'props') {
      const p = doc.props.find((x) => x.id === sel.id);
      if (!p) return;
      const snap = JSON.stringify(p);
      const editProp = (label: string, fn: () => void) => {
        pushEdit(label, 'props', () => { fn(); p.dirtyFromBaseline = true; }, () => Object.assign(p, JSON.parse(snap)));
      };
      grid.append(lbl('Etiket'), txtInput(p.tag, () => {}, true));
      if (p.tag === 'WL') {
        grid.append(lbl('Yükseklik'), numInput(p.h, 0.5, (v) => editProp('Sur Yükseklik', () => { p.h = Math.max(1, v); })));
      } else {
        grid.append(
          lbl('X'), numInput(p.x, 0.5, (v) => editProp('Obje X', () => { p.x = v; })),
          lbl('Y'), numInput(p.y, 0.25, (v) => editProp('Obje Y', () => { p.y = v; })),
          lbl('Z'), numInput(p.z, 0.5, (v) => editProp('Obje Z', () => { p.z = v; })),
        );
        if ('yawDeg' in p) {
          grid.append(lbl('Yaw (°)'), numInput(p.yawDeg, 5, (v) => editProp('Obje Açı', () => { p.yawDeg = v; })));
        }
        if ('h' in p) {
          grid.append(lbl('Yükseklik'), numInput(p.h, 0.5, (v) => editProp('Obje Yükseklik', () => { p.h = Math.max(1, v); })));
        }
      }
    } else if (sel.layer === 'roads') {
      const r = doc.roads.find((x) => x.id === sel.id);
      if (!r) return;
      const ck = chunkKeyForXZ((r.x1 + r.x2) * 0.5, (r.z1 + r.z2) * 0.5);
      const snap = { ...r };
      const editRoad = (label: string, fn: () => void) => {
        pushEdit(label, 'roads', () => { fn(); r.dirtyFromBaseline = true; }, () => Object.assign(r, snap), ck);
      };
      grid.append(
        lbl('Yarı Genişlik'), numInput(r.halfWidth, 0.25, (v) => editRoad('Yol Genişlik', () => { r.halfWidth = Math.max(1.5, v); })),
        lbl('Sınıf'), numInput(r.roadClass, 1, (v) => editRoad('Yol Sınıf', () => { r.roadClass = Math.max(0, Math.min(3, Math.round(v))); })),
        lbl('Köprü'), chkInput(r.isBridge, (v) => editRoad('Yol Köprü', () => { r.isBridge = v; })),
      );
    } else if (sel.layer === 'parks') {
      const pk = doc.parks.find((x) => x.id === sel.id);
      if (!pk) return;
      const ck = chunkKeyForXZ((pk.x1 + pk.x2 + pk.x3) / 3, (pk.z1 + pk.z2 + pk.z3) / 3);
      const prevKind = pk.kind;
      const prevDirty = pk.dirtyFromBaseline;
      grid.append(
        lbl('Park Tipi'),
        numInput(pk.kind, 1, (v) => {
          pushEdit('Park Tipi', 'parks', () => { pk.kind = Math.max(0, Math.min(2, Math.round(v))); pk.dirtyFromBaseline = true; }, () => { pk.kind = prevKind; pk.dirtyFromBaseline = prevDirty; }, ck);
        }),
      );
    } else if (sel.layer === 'water') {
      const w = doc.water.find((x) => x.id === sel.id);
      if (!w) return;
      const prevY = w.waterY;
      const prevDirty = w.dirtyFromBaseline;
      grid.append(
        lbl('Su Kotu Y'),
        numInput(w.waterY, 0.25, (v) => {
          pushEdit('Su Kotu', 'water', () => { w.waterY = v; w.dirtyFromBaseline = true; }, () => { w.waterY = prevY; w.dirtyFromBaseline = prevDirty; });
        }),
      );
    }
    container.appendChild(grid);
  }

  private renderStatusBar(): void {
    const dirTxt = this.doc ? ROUTE_DIRECTIONS[this.doc.direction].shortLabel : '—';
    const selTxt = this.tools.selection.length > 0 ? `Seçili: ${this.tools.selection.length}` : 'Seçim yok';
    const msg = this.toastText ? `  |  ${this.toastText}` : '';
    this.statusBar.innerHTML = '';
    const left = document.createElement('span');
    left.textContent = `${this.cursorText}  |  ${selTxt}${msg}`;
    const right = document.createElement('span');
    right.textContent = `${dirTxt}  |  ${this.fps} FPS`;
    this.statusBar.append(left, right);
  }

  private renderOverlay(): void {
    const hint =
      this.camCtrl.mode === 'freefly'
        ? 'Free-fly: WASD+QE · Sağ Tık Bakış · Shift 4x · Tekerlek'
        : this.camCtrl.mode === 'orbit'
          ? 'Orbit: Orta Tık Döndür · Sağ Tık Kaydır · Tekerlek Yakınlaştır'
          : 'Kuşbakışı: Sağ Tık / WASD Kaydır · Tekerlek Yükseklik';
    this.overlay.textContent = `${hint} | ${this.sceneMgr.retroPreview ? '8-Bit Önizleme' : 'Tam Çözünürlük'}`;
  }
}

function el(tag: string, cls?: string): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  return e;
}

function btn(text: string, cls: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.addEventListener('click', onClick);
  return b;
}

function titleRow(text: string): HTMLElement {
  const d = el('div', 'panel-title');
  d.textContent = text;
  return d;
}

function lbl(text: string): HTMLElement {
  const d = el('span', 'prop-label');
  d.textContent = text;
  return d;
}

function numInput(val: number, step: number, onChange: (v: number) => void): HTMLInputElement {
  const i = document.createElement('input');
  i.type = 'number';
  i.className = 'input';
  i.step = String(step);
  i.value = Number.isFinite(val) ? String(Number(val.toFixed(2))) : '0';
  i.addEventListener('change', () => {
    const n = Number(i.value);
    if (Number.isFinite(n)) onChange(n);
  });
  return i;
}

function txtInput(val: string, onChange: (v: string) => void, disabled = false): HTMLInputElement {
  const i = document.createElement('input');
  i.type = 'text';
  i.className = 'input';
  i.value = val;
  i.disabled = disabled;
  i.addEventListener('change', () => onChange(i.value));
  return i;
}

function chkInput(checked: boolean, onChange: (v: boolean) => void): HTMLInputElement {
  const i = document.createElement('input');
  i.type = 'checkbox';
  i.checked = checked;
  i.addEventListener('change', () => onChange(i.checked));
  return i;
}

function selectEl(options: Array<[string, string]>, value: string, onChange: (v: string) => void): HTMLSelectElement {
  const s = document.createElement('select');
  s.className = 'select';
  for (const [val, label] of options) {
    const opt = document.createElement('option');
    opt.value = val;
    opt.textContent = label;
    opt.selected = val === value;
    s.appendChild(opt);
  }
  s.addEventListener('change', () => onChange(s.value));
  return s;
}
