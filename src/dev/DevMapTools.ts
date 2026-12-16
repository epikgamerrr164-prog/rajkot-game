import type { MapLoader } from '../world/MapLoader';
import type { CityBuilder } from '../world/CityBuilder';
import type { ChunkStreamer } from '../world/ChunkStreamer';
import type { BuildingData, OsmChunk, RoadData } from '../types/world';
import type { ManualBuildingPatch, ManualRoadPatch } from '../world/ManualCorrections';

interface CoverageRow {
  chunk: string;
  before: number;
  after: number;
  sourceOutcomes?: Record<string, number>;
}

interface CoverageReport {
  release?: string;
  sourceRecords?: number;
  before?: number;
  after?: number;
  counts?: Record<string, number>;
  chunks?: CoverageRow[];
}

interface StructurePin {
  id: number;
  tags: Record<string, string>;
  points: [number, number][];
}

export interface DevMapToolsDeps {
  mapLoader: MapLoader;
  cityBuilder: CityBuilder;
  streamer: ChunkStreamer;
  getPlayerPose: () => { x: number; y: number; z: number; yaw: number };
  teleportPlayer: (x: number, z: number, yaw?: number) => void;
  onVisibilityChange?: (open: boolean) => void;
  onReloadComplete?: (rebuiltChunks: number) => void;
}

type ToolMode = 'select' | 'addBuilding' | 'addWall' | 'addLandmark';

export class DevMapTools {
  private readonly deps: DevMapToolsDeps;
  private root: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private open = false;
  private activeTab: 'compare' | 'editor' = 'compare';
  private toolMode: ToolMode = 'select';

  private coverage: CoverageReport | null = null;
  private structurePins: StructurePin[] = [];
  private coverageByChunk = new Map<string, CoverageRow>();

  // Viewport transform (world coords -> canvas)
  private camX = 0;
  private camZ = 0;
  private pxPerM = 0.25;
  private dragging = false;
  private dragMoved = false;
  private lastMouseX = 0;
  private lastMouseY = 0;

  // Comparison view layer toggles
  private layers = {
    chunks: true,
    rawBuildings: true,
    importedBuildings: true,
    renderedHighlight: true,
    holesAndSmall: true,
    roadsByLevel: true,
    structures: true,
  };

  // Selection & drawing state
  private selectedBuilding: { chunkKey: string; b: BuildingData } | null = null;
  private selectedRoad: RoadData | null = null;
  private wallDraftStart: [number, number] | null = null;
  private statusEl: HTMLElement | null = null;

  constructor(deps: DevMapToolsDeps) {
    this.deps = deps;
    if (typeof window !== 'undefined' && window.location.search.includes('dev=1')) {
      setTimeout(() => this.show('compare'), 400);
    }
  }

  public isOpen(): boolean {
    return this.open;
  }

  public toggle(tab?: 'compare' | 'editor'): void {
    if (this.open && (!tab || tab === this.activeTab)) {
      this.hide();
    } else {
      this.show(tab ?? this.activeTab);
    }
  }

  public show(tab: 'compare' | 'editor' = 'compare'): void {
    this.activeTab = tab;
    this.ensureDom();
    if (!this.root) return;
    this.root.classList.remove('hidden');
    this.open = true;
    const p = this.deps.getPlayerPose();
    if (Math.abs(this.camX) < 1 && Math.abs(this.camZ) < 1 && (Math.abs(p.x) > 50 || Math.abs(p.z) > 50)) {
      this.camX = p.x;
      this.camZ = p.z;
    }
    this.deps.onVisibilityChange?.(true);
    void this.loadAuditMetadata();
    this.renderAll();
  }

  public hide(): void {
    if (!this.root) return;
    this.root.classList.add('hidden');
    this.open = false;
    this.deps.onVisibilityChange?.(false);
  }

  private async loadAuditMetadata(): Promise<void> {
    if (!this.coverage) {
      try {
        const res = await fetch('/data/geography/coverage.json');
        if (res.ok) {
          this.coverage = (await res.json()) as CoverageReport;
          for (const row of this.coverage.chunks ?? []) {
            this.coverageByChunk.set(row.chunk, row);
          }
          this.updateStatsAndTable();
        }
      } catch {
        // Optional static file
      }
    }
    if (this.structurePins.length === 0) {
      for (const r of this.deps.mapLoader.getRoads()) {
        if (r.bridge || r.layer !== 0 || (r.tunnel && r.tunnel !== 'no') || (r.covered && r.covered !== 'no')) {
          this.structurePins.push({
            id: r.id,
            tags: {
              name: r.name,
              highway: r.highway,
              bridge: String(r.bridge),
              tunnel: String(r.tunnel ?? 'no'),
              covered: String(r.covered ?? 'no'),
              layer: String(r.layer),
            },
            points: r.points,
          });
        }
      }
    }
    this.drawCanvas();
  }

  private ensureDom(): void {
    if (this.root) return;
    const host = document.createElement('div');
    host.id = 'dev-gis-studio';
    host.className = 'dev-gis-overlay hidden';
    host.innerHTML = `
      <div class="dev-gis-shell">
        <div class="dev-gis-header">
          <div>
            <strong>DEV GIS ACCURACY & MAP EDITOR</strong>
            <span class="dev-gis-badge">DEV ONLY · SEPARATE OVERRIDES</span>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <button id="dev-tab-compare" class="ui-btn amber">Map Accuracy Comparison</button>
            <button id="dev-tab-editor" class="ui-btn">Manual GeoJSON Editor</button>
            <button id="dev-gis-center" class="ui-btn">Center Player</button>
            <button id="dev-gis-close" class="ui-btn">Close [F4]</button>
          </div>
        </div>
        <div class="dev-gis-body">
          <div class="dev-gis-canvas-wrap">
            <canvas id="dev-gis-canvas" width="960" height="720"></canvas>
            <div class="dev-gis-legend">
              <span><i style="background:#38bdf8"></i>Overture / Imported</span>
              <span><i style="background:#22c55e"></i>OSM Height/Tag Enriched</span>
              <span><i style="background:#a855f7"></i>Courtyard Hole / Small</span>
              <span><i style="background:#f59e0b"></i>Manual Dev Override</span>
              <span><i style="background:#06b6d4"></i>L-1 Underpass</span>
              <span><i style="background:#fb923c"></i>L+1 Flyover</span>
              <span><i style="background:#ec4899"></i>L+2 Stacked</span>
            </div>
          </div>
          <div class="dev-gis-sidebar">
            <div id="dev-panel-compare">
              <div class="dev-gis-section-title">1. Comparison Layers</div>
              <div id="dev-layer-toggles" class="dev-layer-grid"></div>
              <div class="dev-gis-section-title">2. City-Wide Data Provenance</div>
              <div id="dev-city-summary" class="dev-summary-box">Loading coverage.json...</div>
              <div class="dev-gis-section-title">3. Per-Chunk Coverage Statistics (100 Chunks)</div>
              <input id="dev-chunk-filter" class="ui-input" placeholder="Filter chunk (e.g. c_2_2, c_-1_0)..." style="width:100%;margin-bottom:6px;" />
              <div class="dev-table-wrap">
                <table class="dev-chunk-table">
                  <thead><tr><th>Chunk</th><th>Before</th><th>After</th><th>Loaded 3D</th><th>Outcome</th></tr></thead>
                  <tbody id="dev-chunk-tbody"></tbody>
                </table>
              </div>
            </div>
            <div id="dev-panel-editor" class="hidden">
              <div class="dev-gis-section-title">Tool Mode (Click Map)</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-bottom:8px;">
                <button data-dev-tool="select" class="ui-btn amber">Select Feature</button>
                <button data-dev-tool="addBuilding" class="ui-btn">+ Add Building</button>
                <button data-dev-tool="addWall" class="ui-btn">+ Add Wall/Divider</button>
                <button data-dev-tool="addLandmark" class="ui-btn">+ Add Landmark</button>
              </div>
              <button id="dev-pick-player" class="ui-btn" style="width:100%;margin-bottom:8px;">Select Nearest At Player Pose</button>
              <div id="dev-tool-options" class="dev-summary-box" style="margin-bottom:8px;"></div>
              <div class="dev-gis-section-title">Selected Feature Inspector</div>
              <div id="dev-inspector" class="dev-summary-box" style="max-height:250px;overflow:auto;">Click a building or road on the map canvas.</div>
              <div class="dev-gis-section-title">Persistence & Reload</div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;">
                <button id="dev-save-reload" class="ui-btn amber">Save & Reload Live</button>
                <button id="dev-reload-only" class="ui-btn">Reload From File</button>
                <button id="dev-export-json" class="ui-btn">Export JSON</button>
                <button id="dev-export-geojson" class="ui-btn">Export GeoJSON</button>
                <button id="dev-import-json" class="ui-btn">Import JSON</button>
                <button id="dev-clear-draft" class="ui-btn">Clear Local Draft</button>
              </div>
              <input id="dev-import-file" type="file" accept=".json,.geojson" class="hidden" />
              <div id="dev-editor-status" style="font-size:11px;color:#fcd34d;margin-top:6px;"></div>
            </div>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(host);
    this.root = host;
    this.canvas = host.querySelector('#dev-gis-canvas');
    this.ctx = this.canvas?.getContext('2d') ?? null;
    this.statusEl = host.querySelector('#dev-editor-status');

    this.bindEvents();
  }

  private bindEvents(): void {
    const host = this.root!;
    host.querySelector('#dev-gis-close')?.addEventListener('click', () => this.hide());
    host.querySelector('#dev-gis-center')?.addEventListener('click', () => {
      const p = this.deps.getPlayerPose();
      this.camX = p.x;
      this.camZ = p.z;
      this.pxPerM = Math.max(this.pxPerM, 1.4);
      this.drawCanvas();
    });
    host.querySelector('#dev-tab-compare')?.addEventListener('click', () => {
      this.activeTab = 'compare';
      this.renderAll();
    });
    host.querySelector('#dev-tab-editor')?.addEventListener('click', () => {
      this.activeTab = 'editor';
      this.renderAll();
    });

    const toggleBox = host.querySelector('#dev-layer-toggles')!;
    const layerDefs: [keyof typeof this.layers, string][] = [
      ['chunks', 'Chunk Grid'],
      ['rawBuildings', 'Raw Unpatched Buildings'],
      ['importedBuildings', 'Imported Buildings'],
      ['renderedHighlight', '3D Loaded Highlight'],
      ['holesAndSmall', 'Holes & Small (<9m²)'],
      ['roadsByLevel', 'Roads by Layer (-1..+2)'],
      ['structures', 'Bridges/Underpasses'],
    ];
    for (const [k, label] of layerDefs) {
      const btn = document.createElement('label');
      btn.className = 'dev-layer-check';
      btn.innerHTML = `<input type="checkbox" ${this.layers[k] ? 'checked' : ''} /> <span>${label}</span>`;
      btn.querySelector('input')?.addEventListener('change', (e) => {
        this.layers[k] = (e.target as HTMLInputElement).checked;
        this.drawCanvas();
      });
      toggleBox.appendChild(btn);
    }

    host.querySelector('#dev-chunk-filter')?.addEventListener('input', () => this.updateStatsAndTable());
    host.querySelectorAll('[data-dev-tool]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.toolMode = (btn as HTMLElement).dataset.devTool as ToolMode;
        this.wallDraftStart = null;
        this.renderToolOptions();
      });
    });
    host.querySelector('#dev-pick-player')?.addEventListener('click', () => {
      const p = this.deps.getPlayerPose();
      this.pickFeatureAt(p.x, p.z);
    });

    host.querySelector('#dev-save-reload')?.addEventListener('click', () => void this.saveAndReload());
    host.querySelector('#dev-reload-only')?.addEventListener('click', () => void this.reloadFromDisk());
    host.querySelector('#dev-export-json')?.addEventListener('click', () =>
      this.downloadFile('manual-corrections.json', JSON.stringify(this.deps.mapLoader.corrections.getDoc(), null, 2))
    );
    host.querySelector('#dev-export-geojson')?.addEventListener('click', () =>
      this.downloadFile('manual-corrections.geojson', JSON.stringify(this.deps.mapLoader.corrections.toGeoJSON(), null, 2))
    );
    const fileInput = host.querySelector('#dev-import-file') as HTMLInputElement;
    host.querySelector('#dev-import-json')?.addEventListener('click', () => fileInput.click());
    fileInput?.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (!file) return;
      void file.text().then(async (txt) => {
        const parsed = JSON.parse(txt);
        if (parsed.type === 'FeatureCollection') {
          this.setStatus('GeoJSON loaded — convert polygon features via manual-corrections.json schema or inspect.');
        } else {
          this.deps.mapLoader.corrections.setDoc(parsed);
          await this.reloadFromDisk(false);
          this.setStatus('Imported JSON overrides and rebuilt loaded chunks.');
        }
      });
    });
    host.querySelector('#dev-clear-draft')?.addEventListener('click', async () => {
      this.deps.mapLoader.corrections.clearLocalDraft();
      await this.reloadFromDisk(true);
      this.setStatus('Cleared local draft and reloaded clean disk overrides.');
    });

    const cv = this.canvas!;
    cv.addEventListener('mousedown', (e) => {
      this.dragging = true;
      this.dragMoved = false;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.dragging || !this.open) return;
      const dx = e.clientX - this.lastMouseX;
      const dy = e.clientY - this.lastMouseY;
      if (Math.hypot(dx, dy) > 3) this.dragMoved = true;
      this.camX -= dx / this.pxPerM;
      this.camZ -= dy / this.pxPerM;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
      this.drawCanvas();
    });
    window.addEventListener('mouseup', (e) => {
      if (!this.dragging) return;
      this.dragging = false;
      if (!this.dragMoved && this.open && e.target === cv) {
        this.handleCanvasClick(e);
      }
    });
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.2 : 0.84;
      this.pxPerM = Math.max(0.05, Math.min(8.0, this.pxPerM * factor));
      this.drawCanvas();
    }, { passive: false });
  }

  private screenToWorld(clientX: number, clientY: number): [number, number] {
    const rect = this.canvas!.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * this.canvas!.width;
    const sy = ((clientY - rect.top) / rect.height) * this.canvas!.height;
    const wx = this.camX + (sx - this.canvas!.width * 0.5) / this.pxPerM;
    const wz = this.camZ + (sy - this.canvas!.height * 0.5) / this.pxPerM;
    return [wx, wz];
  }

  private handleCanvasClick(e: MouseEvent): void {
    const [wx, wz] = this.screenToWorld(e.clientX, e.clientY);
    const chunkKey = `c_${Math.floor(wx / 1000)}_${Math.floor(wz / 1000)}`;

    if (this.activeTab === 'editor') {
      if (this.toolMode === 'addBuilding') {
        const w = Number((document.getElementById('dev-new-w') as HTMLInputElement | null)?.value || 12);
        const d = Number((document.getElementById('dev-new-d') as HTMLInputElement | null)?.value || 9);
        const h = Number((document.getElementById('dev-new-h') as HTMLInputElement | null)?.value || 7.2);
        const roofShape = (document.getElementById('dev-new-roof') as HTMLSelectElement | null)?.value || 'flat';
        const kind = (document.getElementById('dev-new-kind') as HTMLInputElement | null)?.value || 'residential';
        const id = -Date.now();
        const patch: ManualBuildingPatch = {
          id,
          action: 'add',
          chunkKey,
          name: 'Manual Added Building',
          kind,
          height: h,
          minHeight: 0,
          floors: Math.max(1, Math.round(h / 3.3)),
          roofShape,
          ring: [
            [Number((wx - w * 0.5).toFixed(2)), Number((wz - d * 0.5).toFixed(2))],
            [Number((wx + w * 0.5).toFixed(2)), Number((wz - d * 0.5).toFixed(2))],
            [Number((wx + w * 0.5).toFixed(2)), Number((wz + d * 0.5).toFixed(2))],
            [Number((wx - w * 0.5).toFixed(2)), Number((wz + d * 0.5).toFixed(2))],
          ],
        };
        this.deps.mapLoader.corrections.upsertBuildingPatch(patch);
        this.setStatus(`Added manual building (${w}×${d}m, h=${h}m) in ${chunkKey}. Click "Save & Reload Live".`);
        void this.reloadFromDisk(false);
        return;
      }

      if (this.toolMode === 'addWall') {
        if (!this.wallDraftStart) {
          this.wallDraftStart = [Number(wx.toFixed(2)), Number(wz.toFixed(2))];
          this.setStatus(`Wall start pinned at (${this.wallDraftStart[0]}, ${this.wallDraftStart[1]}). Click end point.`);
        } else {
          const kind = ((document.getElementById('dev-new-wall-kind') as HTMLSelectElement | null)?.value || 'boundary') as 'boundary' | 'divider' | 'retaining';
          const h = Number((document.getElementById('dev-new-wall-h') as HTMLInputElement | null)?.value || 1.6);
          this.deps.mapLoader.corrections.addWall({
            id: `wall_${Date.now()}`,
            chunkKey,
            kind,
            x1: this.wallDraftStart[0],
            z1: this.wallDraftStart[1],
            x2: Number(wx.toFixed(2)),
            z2: Number(wz.toFixed(2)),
            height: h,
          });
          this.wallDraftStart = null;
          this.setStatus(`Added ${kind} wall in ${chunkKey}. Rebuilding active chunks...`);
          void this.reloadFromDisk(false);
        }
        return;
      }

      if (this.toolMode === 'addLandmark') {
        const name = (document.getElementById('dev-new-lm-en') as HTMLInputElement | null)?.value || 'Custom Public Landmark';
        const gu = (document.getElementById('dev-new-lm-gu') as HTMLInputElement | null)?.value || 'કસ્ટમ જાહેર સ્થળ';
        const category = (document.getElementById('dev-new-lm-cat') as HTMLSelectElement | null)?.value || 'park';
        this.deps.mapLoader.corrections.addLandmark({
          id: `manual-lm-${Date.now()}`,
          chunkKey,
          name,
          gujaratiName: gu,
          category,
          x: Number(wx.toFixed(1)),
          z: Number(wz.toFixed(1)),
        });
        this.setStatus(`Added manual landmark "${name}" in ${chunkKey}.`);
        void this.reloadFromDisk(false);
        return;
      }
    }

    this.pickFeatureAt(wx, wz);
  }

  private pickFeatureAt(wx: number, wz: number): void {
    let bestB: { chunkKey: string; b: BuildingData; d: number } | null = null;
    for (const ch of this.deps.mapLoader.getLoadedChunks()) {
      for (const b of ch.buildings) {
        if (b.ring.length < 3) continue;
        let sx = 0;
        let sz = 0;
        for (const [x, z] of b.ring) { sx += x; sz += z; }
        const cx = sx / b.ring.length;
        const cz = sz / b.ring.length;
        const d = Math.hypot(cx - wx, cz - wz);
        if (d < 40 && (!bestB || d < bestB.d)) {
          bestB = { chunkKey: ch.meta.district, b, d };
        }
      }
    }

    let bestR: { r: RoadData; d: number } | null = null;
    for (const r of this.deps.mapLoader.getRoadsInBounds(wx - 45, wx + 45, wz - 45, wz + 45)) {
      for (const [x, z] of r.points) {
        const d = Math.hypot(x - wx, z - wz);
        if (d < 28 && (!bestR || d < bestR.d)) {
          bestR = { r, d };
        }
      }
    }

    if (bestB && (!bestR || bestB.d <= bestR.d + 4)) {
      this.selectedBuilding = { chunkKey: bestB.chunkKey, b: bestB.b };
      this.selectedRoad = null;
    } else if (bestR) {
      this.selectedRoad = bestR.r;
      this.selectedBuilding = null;
    }
    this.renderInspector();
    this.drawCanvas();
  }

  private renderAll(): void {
    if (!this.root) return;
    const isCompare = this.activeTab === 'compare';
    this.root.querySelector('#dev-panel-compare')?.classList.toggle('hidden', !isCompare);
    this.root.querySelector('#dev-panel-editor')?.classList.toggle('hidden', isCompare);
    this.root.querySelector('#dev-tab-compare')?.classList.toggle('amber', isCompare);
    this.root.querySelector('#dev-tab-editor')?.classList.toggle('amber', !isCompare);
    this.updateStatsAndTable();
    this.renderToolOptions();
    this.renderInspector();
    this.drawCanvas();
  }

  private updateStatsAndTable(): void {
    if (!this.root) return;
    const summaryEl = this.root.querySelector('#dev-city-summary');
    const tbody = this.root.querySelector('#dev-chunk-tbody');
    if (!summaryEl || !tbody) return;

    const loadedMap = new Map(this.deps.cityBuilder.getChunkBuildSummary().map((s) => [s.key, s]));
    const loadedCount = Array.from(loadedMap.values()).reduce((s, r) => s + r.renderedBuildings, 0);

    if (this.coverage) {
      const c = this.coverage.counts ?? {};
      summaryEl.innerHTML = `
        <div><strong>Release:</strong> Overture ${this.coverage.release ?? 'N/A'} + OSM Current</div>
        <div><strong>Before -> After Imported:</strong> ${this.coverage.before ?? '?'} -> ${this.coverage.after ?? '?'}</div>
        <div><strong>Active 3D Chunks Rendered:</strong> ${loadedCount} across ${loadedMap.size} chunks</div>
        <div><strong>Provenance:</strong> Source=${c['source-reported'] ?? 0} | Floors=${c['estimated-from-floors'] ?? 0} | Est=${c['estimated-from-footprint-and-class'] ?? c['estimated-default'] ?? 0}</div>
        <div><strong>Geometry Preserved:</strong> Holes=${c.holes ?? 0} | Small(&lt;9m²)=${c.smallBelow9m2 ?? 0} | OSM+= ${c.osmSupplemented ?? 0}</div>
      `;
    }

    const filter = ((this.root.querySelector('#dev-chunk-filter') as HTMLInputElement | null)?.value || '').trim().toLowerCase();
    const rows = (this.coverage?.chunks ?? []).filter((r) => !filter || r.chunk.toLowerCase().includes(filter));
    tbody.innerHTML = '';
    for (const row of rows) {
      const tr = document.createElement('tr');
      const live = loadedMap.get(row.chunk);
      const outcome = live ? `3D ${live.renderedBuildings}` : `${row.sourceOutcomes?.imported ?? row.after} staged`;
      tr.innerHTML = `<td>${row.chunk}</td><td>${row.before}</td><td>${row.after}</td><td>${live ? live.renderedBuildings : '-'}</td><td>${outcome}</td>`;
      tr.addEventListener('click', () => {
        const m = /^c_(-?\d+)_(-?\d+)$/.exec(row.chunk);
        if (m) {
          this.camX = Number(m[1]) * 1000 + 500;
          this.camZ = Number(m[2]) * 1000 + 500;
          this.pxPerM = 0.65;
          this.drawCanvas();
        }
      });
      tbody.appendChild(tr);
    }
  }

  private renderToolOptions(): void {
    const box = this.root?.querySelector('#dev-tool-options');
    if (!box) return;
    this.root?.querySelectorAll('[data-dev-tool]').forEach((b) => {
      b.classList.toggle('amber', (b as HTMLElement).dataset.devTool === this.toolMode);
    });
    if (this.toolMode === 'addBuilding') {
      box.innerHTML = `
        <div style="font-size:11px;margin-bottom:4px;">Click map to stamp building:</div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px;">
          <label>W <input id="dev-new-w" class="ui-input" type="number" value="14" style="width:100%" /></label>
          <label>D <input id="dev-new-d" class="ui-input" type="number" value="10" style="width:100%" /></label>
          <label>H <input id="dev-new-h" class="ui-input" type="number" value="7.5" style="width:100%" /></label>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:4px;">
          <input id="dev-new-kind" class="ui-input" value="residential" />
          <select id="dev-new-roof" class="ui-select"><option value="flat">flat</option><option value="gabled">gabled</option><option value="hipped">hipped</option><option value="pyramidal">pyramidal</option></select>
        </div>
      `;
    } else if (this.toolMode === 'addWall') {
      box.innerHTML = `
        <div style="font-size:11px;margin-bottom:4px;">Click start & end points on map:</div>
        <div style="display:grid;grid-template-columns:2fr 1fr;gap:4px;">
          <select id="dev-new-wall-kind" class="ui-select"><option value="boundary">Boundary Wall</option><option value="divider">Road Divider</option><option value="retaining">Retaining Wall</option></select>
          <input id="dev-new-wall-h" class="ui-input" type="number" value="1.6" />
        </div>
      `;
    } else if (this.toolMode === 'addLandmark') {
      box.innerHTML = `
        <div style="font-size:11px;margin-bottom:4px;">Click map to place landmark:</div>
        <input id="dev-new-lm-en" class="ui-input" placeholder="English Name" value="Community Park" style="width:100%;margin-bottom:4px;" />
        <input id="dev-new-lm-gu" class="ui-input" placeholder="Gujarati Name" value="જાહેર બાગ" style="width:100%;margin-bottom:4px;" />
        <select id="dev-new-lm-cat" class="ui-select" style="width:100%;"><option value="park">park</option><option value="school">school</option><option value="temple">temple</option><option value="junction">junction</option></select>
      `;
    } else {
      box.innerHTML = `<div style="font-size:11px;">Click any loaded building footprint or road centerline to inspect & edit.</div>`;
    }
  }

  private renderInspector(): void {
    const el = this.root?.querySelector('#dev-inspector');
    if (!el) return;
    if (this.selectedBuilding) {
      const { chunkKey, b } = this.selectedBuilding;
      el.innerHTML = `
        <div><strong>Building ID:</strong> ${b.id} (${chunkKey})</div>
        <div style="font-size:10px;color:#94a3b8;margin-bottom:6px;">Provenance: ${b.provenance?.height ?? 'legacy'} | Geo: ${b.provenance?.geometry ?? 'osm'}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
          <label>Name <input id="dev-b-name" class="ui-input" value="${b.name || ''}" style="width:100%" /></label>
          <label>Kind <input id="dev-b-kind" class="ui-input" value="${b.kind || 'yes'}" style="width:100%" /></label>
          <label>Height <input id="dev-b-h" class="ui-input" type="number" step="0.5" value="${b.height}" style="width:100%" /></label>
          <label>MinH <input id="dev-b-mh" class="ui-input" type="number" step="0.5" value="${b.minHeight}" style="width:100%" /></label>
          <label>Floors <input id="dev-b-fl" class="ui-input" type="number" value="${b.floors ?? 2}" style="width:100%" /></label>
          <label>Roof <select id="dev-b-roof" class="ui-select" style="width:100%">
            <option value="flat" ${b.roof?.shape === 'flat' ? 'selected' : ''}>flat</option>
            <option value="gabled" ${b.roof?.shape === 'gabled' ? 'selected' : ''}>gabled</option>
            <option value="hipped" ${b.roof?.shape === 'hipped' ? 'selected' : ''}>hipped</option>
            <option value="pyramidal" ${b.roof?.shape === 'pyramidal' ? 'selected' : ''}>pyramidal</option>
          </select></label>
        </div>
        <label style="display:block;margin-top:4px;">Footprint Ring JSON <textarea id="dev-b-ring" class="ui-input" style="width:100%;height:46px;font-size:10px;">${JSON.stringify(b.ring)}</textarea></label>
        <div style="display:flex;gap:6px;margin-top:6px;">
          <button id="dev-b-apply" class="ui-btn amber">Apply Patch</button>
          <button id="dev-b-delete" class="ui-btn">Delete Feature</button>
        </div>
      `;
      el.querySelector('#dev-b-apply')?.addEventListener('click', () => {
        try {
          const ring = JSON.parse((el.querySelector('#dev-b-ring') as HTMLTextAreaElement).value) as [number, number][];
          this.deps.mapLoader.corrections.upsertBuildingPatch({
            id: b.id,
            action: b.provenance?.release === 'manual-corrections' ? 'add' : 'update',
            chunkKey,
            name: (el.querySelector('#dev-b-name') as HTMLInputElement).value,
            kind: (el.querySelector('#dev-b-kind') as HTMLInputElement).value,
            height: Number((el.querySelector('#dev-b-h') as HTMLInputElement).value),
            minHeight: Number((el.querySelector('#dev-b-mh') as HTMLInputElement).value),
            floors: Number((el.querySelector('#dev-b-fl') as HTMLInputElement).value),
            roofShape: (el.querySelector('#dev-b-roof') as HTMLSelectElement).value,
            ring,
          });
          this.setStatus(`Updated building ${b.id}. Rebuilding chunks...`);
          void this.reloadFromDisk(false);
        } catch (err) {
          this.setStatus(`Invalid footprint JSON: ${String(err)}`);
        }
      });
      el.querySelector('#dev-b-delete')?.addEventListener('click', () => {
        this.deps.mapLoader.corrections.upsertBuildingPatch({ id: b.id, action: 'delete', chunkKey });
        this.selectedBuilding = null;
        this.setStatus(`Marked building ${b.id} deleted in manual-corrections.`);
        void this.reloadFromDisk(false);
      });
      return;
    }

    if (this.selectedRoad) {
      const r = this.selectedRoad;
      el.innerHTML = `
        <div><strong>Road ID:</strong> ${r.id} (${r.name || r.highway})</div>
        <div style="font-size:10px;color:#94a3b8;margin-bottom:6px;">Basis: ${r.elevationBasis ?? 'flat ground'}</div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px;">
          <label>Width (m) <input id="dev-r-w" class="ui-input" type="number" step="0.5" value="${r.width}" style="width:100%" /></label>
          <label>Layer (-1..2) <input id="dev-r-l" class="ui-input" type="number" min="-1" max="2" value="${r.layer}" style="width:100%" /></label>
          <label><input id="dev-r-br" type="checkbox" ${r.bridge ? 'checked' : ''} /> Bridge/Flyover</label>
          <label><input id="dev-r-div" type="checkbox" ${r.dividedMedian ? 'checked' : ''} /> Force Divided Median</label>
        </div>
        <label style="display:block;margin-top:4px;">Underpass Cut Depth m (0=none, e.g. 5.5) <input id="dev-r-up" class="ui-input" type="number" step="0.5" value="${r.tunnel === 'yes' ? 5.5 : 0}" style="width:100%" /></label>
        <div style="display:flex;gap:6px;margin-top:6px;">
          <button id="dev-r-apply" class="ui-btn amber">Apply Road Patch</button>
          <button id="dev-r-tp" class="ui-btn">Teleport</button>
        </div>
      `;
      el.querySelector('#dev-r-apply')?.addEventListener('click', () => {
        const upDepth = Number((el.querySelector('#dev-r-up') as HTMLInputElement).value);
        const patch: ManualRoadPatch = {
          id: r.id,
          width: Number((el.querySelector('#dev-r-w') as HTMLInputElement).value),
          layer: Number((el.querySelector('#dev-r-l') as HTMLInputElement).value),
          bridge: (el.querySelector('#dev-r-br') as HTMLInputElement).checked,
          dividedMedian: (el.querySelector('#dev-r-div') as HTMLInputElement).checked,
          underpassDepthM: upDepth > 0 ? upDepth : undefined,
        };
        this.deps.mapLoader.corrections.upsertRoadPatch(patch);
        this.setStatus(`Updated road ${r.id}. Rebuilding loaded chunks...`);
        void this.reloadFromDisk(false);
      });
      el.querySelector('#dev-r-tp')?.addEventListener('click', () => {
        const mid = r.points[Math.floor(r.points.length * 0.5)];
        if (mid) this.deps.teleportPlayer(mid[0], mid[1], 0);
      });
      return;
    }

    el.textContent = 'Click a loaded building footprint or road centerline on the map canvas.';
  }

  private async saveAndReload(): Promise<void> {
    const res = await this.deps.mapLoader.corrections.persistToDevServer();
    await this.reloadFromDisk(false);
    this.setStatus(res.message);
  }

  public async reloadFromDisk(forceRemote = false): Promise<number> {
    await this.deps.mapLoader.reloadManualCorrections(forceRemote);
    const p = this.deps.getPlayerPose();
    const count = this.deps.streamer.rebuildLoadedChunks(p.x, p.z);
    this.deps.onReloadComplete?.(count);
    this.updateStatsAndTable();
    this.drawCanvas();
    this.renderInspector();
    return count;
  }

  private setStatus(msg: string): void {
    if (this.statusEl) this.statusEl.textContent = msg;
  }

  private downloadFile(filename: string, contents: string): void {
    const blob = new Blob([contents], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    this.setStatus(`Exported ${filename}.`);
  }

  private drawCanvas(): void {
    if (!this.canvas || !this.ctx || !this.open) return;
    const ctx = this.ctx;
    const w = this.canvas.width;
    const h = this.canvas.height;
    ctx.fillStyle = '#090e13';
    ctx.fillRect(0, 0, w, h);

    const toSx = (wx: number) => w * 0.5 + (wx - this.camX) * this.pxPerM;
    const toSy = (wz: number) => h * 0.5 + (wz - this.camZ) * this.pxPerM;

    // 1. Chunk grid (c_-5_-5 .. c_4_4)
    if (this.layers.chunks) {
      ctx.strokeStyle = 'rgba(148,163,184,0.22)';
      ctx.lineWidth = 1;
      ctx.font = '10px monospace';
      ctx.fillStyle = 'rgba(203,213,225,0.65)';
      for (let cx = -5; cx <= 4; cx++) {
        for (let cz = -5; cz <= 4; cz++) {
          const sx = toSx(cx * 1000);
          const sy = toSy(cz * 1000);
          const sz = 1000 * this.pxPerM;
          if (sx + sz < 0 || sx > w || sy + sz < 0 || sy > h) continue;
          ctx.strokeRect(sx, sy, sz, sz);
          const key = `c_${cx}_${cz}`;
          const row = this.coverageByChunk.get(key);
          if (sz > 38) {
            ctx.fillText(row ? `${key} (${row.after})` : key, sx + 4, sy + 12);
          }
        }
      }
    }

    // 2. Loaded chunks (raw vs imported + rendered highlight)
    const loaded: OsmChunk[] = this.deps.mapLoader.getLoadedChunks();
    if (this.layers.renderedHighlight) {
      ctx.fillStyle = 'rgba(16, 185, 129, 0.05)';
      for (const ch of loaded) {
        const b = ch.meta.bounds;
        ctx.fillRect(toSx(b.minX), toSy(b.minZ), (b.maxX - b.minX) * this.pxPerM, (b.maxZ - b.minZ) * this.pxPerM);
      }
    }

    if (this.layers.rawBuildings) {
      ctx.strokeStyle = 'rgba(148,163,184,0.35)';
      ctx.lineWidth = 1;
      for (const ch of loaded) {
        const raw = this.deps.mapLoader.getRawChunk(ch.meta.district);
        if (!raw) continue;
        for (const b of raw.buildings) {
          if (b.ring.length < 3) continue;
          const sx0 = toSx(b.ring[0][0]);
          const sy0 = toSy(b.ring[0][1]);
          if (sx0 < -80 || sx0 > w + 80 || sy0 < -80 || sy0 > h + 80) continue;
          ctx.beginPath();
          ctx.moveTo(sx0, sy0);
          for (let i = 1; i < b.ring.length; i++) ctx.lineTo(toSx(b.ring[i][0]), toSy(b.ring[i][1]));
          ctx.closePath();
          ctx.stroke();
        }
      }
    }

    if (this.layers.importedBuildings) {
      for (const ch of loaded) {
        for (const b of ch.buildings) {
          if (b.ring.length < 3) continue;
          const sx0 = toSx(b.ring[0][0]);
          const sy0 = toSy(b.ring[0][1]);
          if (sx0 < -80 || sx0 > w + 80 || sy0 < -80 || sy0 > h + 80) continue;
          const isManual = b.provenance?.release === 'manual-corrections';
          const isOsmTagged = Boolean(b.provenance?.osmMatch) || b.provenance?.height === 'estimated-from-floors' || b.provenance?.height === 'source-reported';
          const hasHoles = Boolean(b.holes && b.holes.length > 0);
          ctx.fillStyle = isManual
            ? 'rgba(245, 158, 11, 0.72)'
            : hasHoles
              ? 'rgba(168, 85, 247, 0.55)'
              : isOsmTagged
                ? 'rgba(34, 197, 94, 0.45)'
                : 'rgba(56, 189, 248, 0.36)';
          ctx.beginPath();
          ctx.moveTo(sx0, sy0);
          for (let i = 1; i < b.ring.length; i++) ctx.lineTo(toSx(b.ring[i][0]), toSy(b.ring[i][1]));
          ctx.closePath();
          if (this.layers.holesAndSmall && b.holes) {
            for (const hole of b.holes) {
              if (hole.length < 3) continue;
              ctx.moveTo(toSx(hole[0][0]), toSy(hole[0][1]));
              for (let i = 1; i < hole.length; i++) ctx.lineTo(toSx(hole[i][0]), toSy(hole[i][1]));
              ctx.closePath();
            }
          }
          ctx.fill('evenodd');
        }
      }
    }

    // 3. Roads color-coded by layer / elevation
    if (this.layers.roadsByLevel) {
      const minWx = this.camX - (w * 0.5) / this.pxPerM;
      const maxWx = this.camX + (w * 0.5) / this.pxPerM;
      const minWz = this.camZ - (h * 0.5) / this.pxPerM;
      const maxWz = this.camZ + (h * 0.5) / this.pxPerM;
      for (const r of this.deps.mapLoader.getRoadsInBounds(minWx, maxWx, minWz, maxWz)) {
        if (r.points.length < 2) continue;
        const isL2 = r.layer >= 2;
        const isL1 = r.bridge || r.layer === 1;
        const isUnder = r.tunnel === 'yes' || r.layer < 0;
        ctx.strokeStyle = isL2 ? '#ec4899' : isL1 ? '#fb923c' : isUnder ? '#06b6d4' : 'rgba(148,163,184,0.45)';
        ctx.lineWidth = isL2 || isL1 || isUnder ? 2.6 : 1.0;
        ctx.beginPath();
        r.points.forEach(([x, z], i) => {
          if (i === 0) ctx.moveTo(toSx(x), toSy(z));
          else ctx.lineTo(toSx(x), toSy(z));
        });
        ctx.stroke();
      }
    }

    // 4. Bridges / Underpasses markers & manual walls
    if (this.layers.structures) {
      for (const s of this.structurePins) {
        const pt = s.points[Math.floor(s.points.length * 0.5)];
        if (!pt) continue;
        const sx = toSx(pt[0]);
        const sy = toSy(pt[1]);
        if (sx < -20 || sx > w + 20 || sy < -20 || sy > h + 20) continue;
        ctx.fillStyle = s.tags.tunnel === 'yes' || Number(s.tags.layer) < 0 ? '#06b6d4' : Number(s.tags.layer) >= 2 ? '#ec4899' : '#f59e0b';
        ctx.beginPath();
        ctx.arc(sx, sy, 3.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Selected feature highlight & manual walls
    for (const mw of this.deps.mapLoader.corrections.getDoc().walls) {
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(toSx(mw.x1), toSy(mw.z1));
      ctx.lineTo(toSx(mw.x2), toSy(mw.z2));
      ctx.stroke();
    }

    if (this.selectedBuilding) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      this.selectedBuilding.b.ring.forEach(([x, z], i) => {
        if (i === 0) ctx.moveTo(toSx(x), toSy(z));
        else ctx.lineTo(toSx(x), toSy(z));
      });
      ctx.closePath();
      ctx.stroke();
    }
    if (this.selectedRoad) {
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      this.selectedRoad.points.forEach(([x, z], i) => {
        if (i === 0) ctx.moveTo(toSx(x), toSy(z));
        else ctx.lineTo(toSx(x), toSy(z));
      });
      ctx.stroke();
    }

    // Player marker
    const p = this.deps.getPlayerPose();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(toSx(p.x), toSy(p.z), 5, 0, Math.PI * 2);
    ctx.fill();
  }
}
