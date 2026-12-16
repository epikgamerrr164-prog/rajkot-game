import type { Mission, PoiData } from '../types/world';
import type { MissionState } from '../missions/MissionSystem';
import type { GraphicsExtraOptions, GraphicsQuality, SimulationDensity } from '../graphics/GraphicsConfig';
import type { NavTarget } from './MinimapAndNav';
import type { CameraMode, PlayerStance } from '../player/PlayerController';
import type { CityShop, ShopItem } from '../world/ShopSystem';
import type { AudioVolumes } from '../audio/SoundEngine';
import type { NpcInteractPrompt } from '../simulation/PedestrianManager';

export interface HudCallbacks {
  onStartMission: (id: string) => void;
  onCancelMission: () => void;
  onSelectNavTarget: (target: NavTarget) => void;
  onClearNav: () => void;
  onCycleTime: () => void;
  onCycleWeather: () => void;
  onToggleExpandWorld: () => void;
  onChangeQuality: (q: GraphicsQuality) => void;
  onChangeExtraGraphics: (opts: GraphicsExtraOptions) => void;
  onChangeSensitivity: (s: number) => void;
  onChangeDensity: (d: SimulationDensity) => void;
  onChangeAudioVolumes: (v: AudioVolumes) => void;
  onTalkNpc: () => void;
  onMapOpened: () => void;
  onToggleCamera: () => void;
  onToggleMute: () => void;
  onBuyShopItem: (shop: CityShop, item: ShopItem) => boolean;
  onSaveGame: () => void;
  onLoadGame: () => void;
  onClearSave: () => void;
}

export class HUD {
  private readonly streetEl: HTMLElement;
  private readonly districtEl: HTMLElement;
  private readonly timeEl: HTMLElement;
  private readonly fpsEl: HTMLElement;
  private readonly walletEl: HTMLElement;
  private readonly weatherBtn: HTMLButtonElement;
  private readonly speedEl: HTMLElement;
  private readonly vehicleLabelEl: HTMLElement;
  private readonly gearEl: HTMLElement;
  private readonly rpmBarEl: HTMLElement;
  private readonly camModeEl: HTMLElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly missionBodyEl: HTMLElement;
  private readonly controlsEl: HTMLElement;
  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapDistEl: HTMLElement;
  private readonly navModalEl: HTMLElement;
  private readonly navListEl: HTMLElement;
  private readonly interactiveMapCanvas: HTMLCanvasElement;
  private readonly mapHoverEl: HTMLElement;
  private readonly settingsModalEl: HTMLElement;
  private readonly shopPromptEl: HTMLElement;
  private readonly npcPromptEl: HTMLElement;
  private readonly shopModalEl: HTMLElement;
  private readonly shopTitleEl: HTMLElement;
  private readonly shopItemsEl: HTMLElement;
  private readonly saveStatusEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly expandBtn: HTMLButtonElement;
  private readonly sensLabelEl: HTMLElement;
  private readonly qualityButtons = new Map<GraphicsQuality, HTMLButtonElement>();

  private toastTimer = 0;
  private callbacks: HudCallbacks;
  private pois: PoiData[] = [];
  private shops: CityShop[] = [];
  private nearbyShop: CityShop | null = null;
  private activeShop: CityShop | null = null;
  private currentRupees = 500;
  private ownedItems = new Set<string>();
  private navOpen = false;
  private navFullscreen = false;
  private settingsOpen = false;
  private shopOpen = false;
  private controlsVisible = true;

  constructor(
    root: HTMLElement,
    callbacks: HudCallbacks,
    initialQuality: GraphicsQuality,
    initialSensitivity: number,
    initialExtras: GraphicsExtraOptions,
    initialDensity: SimulationDensity,
    initialAudio: AudioVolumes
  ) {
    this.callbacks = callbacks;

    const container = document.createElement('div');
    container.className = 'hud-root';
    container.innerHTML = `
      <div class="hud-card hud-top-left">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;">
          <div class="hud-title">RAJKOT 3D OPEN WORLD</div>
          <div id="hud-wallet" style="font-size:13px;font-weight:700;color:#4ade80;background:rgba(34,197,94,0.14);border:1px solid rgba(34,197,94,0.38);padding:1px 8px;border-radius:6px;">₹500</div>
        </div>
        <div class="hud-sub" id="hud-street">Loading Central Rajkot...</div>
        <div class="hud-sub" id="hud-district" style="color:#94a3b8;font-size:11px;">District: Central Rajkot</div>
      </div>

      <div class="hud-card hud-top-right">
        <div style="font-size:14px;font-weight:700;color:#ffe8a3;" id="hud-time">09:30 · Day · Clear Sky</div>
        <div style="font-size:11px;color:#94a3b8;" id="hud-fps">60 FPS · ${initialQuality}</div>
        <div style="pointer-events:auto;margin-top:2px;">
          <button class="mission-btn" id="btn-cam">Cam: 3rd (V)</button>
          <button class="mission-btn" id="btn-mute">Sound (N)</button>
          <button class="mission-btn" id="btn-time">Time (T)</button>
          <button class="mission-btn" id="btn-weather">Weather (O)</button>
          <button class="mission-btn" id="btn-nav">Map (M)</button>
          <button class="mission-btn" id="btn-settings">Menu (G)</button>
          <button class="mission-btn" id="btn-expand">Expand 10×10 km</button>
        </div>
      </div>

      <div class="hud-bottom-left">
        <div class="hud-card mission-panel">
          <div style="font-size:12px;font-weight:700;color:#ffd166;margin-bottom:4px;">MISSIONS & EXPLORATION</div>
          <div id="hud-mission-body" style="font-size:11.5px;color:#e2e8f0;"></div>
        </div>
        <div class="hud-card" id="hud-controls-card">
          <div class="hud-controls">
            <b>Click View</b> Look (<b>ESC</b> Release) · <b>WASD</b> Move/Drive · <b>Alt</b> Walk · <b>Shift</b> Sprint · <b>Ctrl/X</b> Crouch · <b>Space</b> Jump/Brake<br/>
            <b>F</b> Vehicle · <b>E</b> Horn · <b>Q</b> Talk NPC · <b>B</b> Shop · <b>V</b> Cam · <b>O</b> Weather · <b>M</b> Map · <b>F5/F9</b> Save/Load · <b>N</b> Mute · <b>H</b> Help
          </div>
          <div class="osm-credit" style="margin-top:4px;">Map Data © OpenStreetMap contributors (ODbL 1.0)</div>
        </div>
      </div>

      <div class="hud-bottom-right">
        <div class="hud-card speedometer" style="min-width:190px;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:11px;color:#94a3b8;" id="hud-veh-label">On Foot</span>
            <span style="font-size:11px;font-weight:700;color:#ffd166;background:rgba(255,209,102,0.14);padding:1px 7px;border-radius:4px;" id="hud-gear">Standing</span>
          </div>
          <div style="display:flex;align-items:baseline;justify-content:flex-end;gap:6px;margin-top:4px;">
            <div class="speed-val" id="hud-speed">0</div>
            <div class="speed-unit">KM/H</div>
          </div>
          <div style="height:5px;background:rgba(255,255,255,0.1);border-radius:999px;overflow:hidden;margin-top:6px;">
            <div id="hud-rpm-bar" style="height:100%;width:12%;background:linear-gradient(90deg,#38bdf8,#f59e0b,#ef4444);transition:width 0.1s linear;"></div>
          </div>
        </div>
        <div class="minimap-wrap" id="minimap-wrap" title="Click to open GPS Landmarks (M)">
          <canvas id="minimap-canvas" width="210" height="210"></canvas>
          <div class="minimap-label">
            <span>N ↑ Heading</span>
            <span id="minimap-dist">Free Roam</span>
          </div>
        </div>
      </div>

      <div class="nav-modal" id="nav-modal" style="display:none;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <div>
            <h3 style="margin:0;">Rajkot Interactive Map & GPS</h3>
            <div style="font-size:11px;color:#94a3b8;">Click anywhere on the map or pick a landmark to set GPS · Drag to pan · Scroll to zoom</div>
          </div>
          <div>
            <button class="mission-btn" id="btn-map-fullscreen">Full Screen</button>
            <button class="mission-btn" id="btn-clear-nav">Clear Route</button>
            <button class="mission-btn" id="btn-close-nav">Close (M)</button>
          </div>
        </div>
        <div class="map-layout">
          <div class="map-canvas-pane">
            <canvas id="interactive-map-canvas"></canvas>
            <div class="map-overlay-bar">
              <div class="map-hover-pill" id="map-hover-pill">Click anywhere on the map to set GPS destination</div>
              <div class="map-zoom-btns">
                <button class="mission-btn" id="btn-map-center" style="margin:0;">Center</button>
                <button class="mission-btn" id="btn-map-zoom-in" style="margin:0;">+</button>
                <button class="mission-btn" id="btn-map-zoom-out" style="margin:0;">−</button>
              </div>
            </div>
          </div>
          <div class="map-sidebar">
            <input id="nav-search" type="text" placeholder="Search landmarks..." style="width:100%;padding:7px 10px;border-radius:6px;border:1px solid rgba(255,255,255,0.2);background:rgba(0,0,0,0.4);color:#fff;margin-bottom:8px;font-size:12px;" />
            <div class="nav-list" id="nav-list"></div>
          </div>
        </div>
      </div>

      <div class="nav-modal" id="settings-modal" style="display:none;width:min(430px,92vw);height:auto;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <h3 style="margin:0;">Graphics, Camera & Save</h3>
          <button class="mission-btn" id="btn-close-settings">Close</button>
        </div>
        <div style="font-size:12px;color:#cbd5e1;margin-bottom:6px;">Graphics Preset (Shadows, AO, MSAA, Reflections)</div>
        <div style="display:flex;gap:6px;margin-bottom:10px;" id="quality-btn-row"></div>
        <div style="display:flex;flex-wrap:wrap;gap:10px;font-size:11.5px;color:#cbd5e1;margin-bottom:12px;">
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
            <input type="checkbox" id="opt-adaptive" ${initialExtras.adaptiveRes ? 'checked' : ''}/> Adaptive Res
          </label>
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
            <input type="checkbox" id="opt-mblur" ${initialExtras.motionBlur ? 'checked' : ''}/> Motion Blur
          </label>
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
            <input type="checkbox" id="opt-dof" ${initialExtras.depthOfField ? 'checked' : ''}/> Depth of Field
          </label>
        </div>
        <div style="font-size:12px;color:#cbd5e1;display:flex;justify-content:space-between;margin-bottom:4px;">
          <span>Mouse Camera Sensitivity</span>
          <b id="sens-val">${initialSensitivity.toFixed(2)}x</b>
        </div>
        <input id="sens-slider" type="range" min="0.25" max="2.5" step="0.05" value="${initialSensitivity}" style="width:100%;cursor:pointer;margin-bottom:10px;" />
        <div style="border-top:1px solid rgba(255,255,255,0.12);padding-top:8px;margin-bottom:10px;">
          <div style="font-size:11.5px;color:#ffd166;font-weight:700;margin-bottom:4px;">City Crowd & Traffic Density</div>
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#cbd5e1;"><span>Pedestrians</span><b id="ped-dens-val">${Math.round(initialDensity.pedestrian * 100)}%</b></div>
          <input id="ped-dens-slider" type="range" min="0.25" max="1.5" step="0.05" value="${initialDensity.pedestrian}" style="width:100%;cursor:pointer;margin-bottom:6px;" />
          <div style="display:flex;justify-content:space-between;font-size:11px;color:#cbd5e1;"><span>Traffic</span><b id="traf-dens-val">${Math.round(initialDensity.traffic * 100)}%</b></div>
          <input id="traf-dens-slider" type="range" min="0.25" max="1.5" step="0.05" value="${initialDensity.traffic}" style="width:100%;cursor:pointer;" />
        </div>
        <div style="border-top:1px solid rgba(255,255,255,0.12);padding-top:8px;margin-bottom:10px;">
          <div style="font-size:11.5px;color:#ffd166;font-weight:700;margin-bottom:4px;">Audio Volume Mixers</div>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px 12px;font-size:11px;color:#cbd5e1;">
            <label>Master <input id="vol-master" type="range" min="0" max="1" step="0.05" value="${initialAudio.master}" style="width:100%;"/></label>
            <label>Engines/Horns <input id="vol-engines" type="range" min="0" max="1" step="0.05" value="${initialAudio.engines}" style="width:100%;"/></label>
            <label>Crowd/City <input id="vol-crowd" type="range" min="0" max="1" step="0.05" value="${initialAudio.crowd}" style="width:100%;"/></label>
            <label>Rain/Weather <input id="vol-weather" type="range" min="0" max="1" step="0.05" value="${initialAudio.weather}" style="width:100%;"/></label>
          </div>
        </div>
        <div style="border-top:1px solid rgba(255,255,255,0.12);padding-top:10px;">
          <div style="font-size:12px;color:#cbd5e1;display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span>City Progress (Save & Load)</span>
            <small id="save-status" style="color:#94a3b8;">Ready</small>
          </div>
          <div style="display:flex;gap:6px;">
            <button class="mission-btn" id="btn-save-game" style="flex:1;">Save (F5)</button>
            <button class="mission-btn" id="btn-load-game" style="flex:1;">Load (F9)</button>
            <button class="mission-btn" id="btn-clear-save">Reset Save</button>
          </div>
        </div>
      </div>

      <div class="shop-prompt" id="npc-prompt" style="display:none;bottom:174px;border-color:#38bdf8;"></div>
      <div class="shop-prompt" id="shop-prompt" style="display:none;"></div>

      <div class="nav-modal" id="shop-modal" style="display:none;width:min(460px,92vw);height:auto;">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <div>
            <h3 style="margin:0;" id="shop-title">Rajkot Shop</h3>
            <div style="font-size:11px;color:#4ade80;" id="shop-wallet-line">Wallet: ₹500</div>
          </div>
          <button class="mission-btn" id="btn-close-shop">Close (B)</button>
        </div>
        <div class="nav-list" id="shop-items" style="max-height:320px;"></div>
      </div>

      <div class="toast" id="hud-toast" style="opacity:0;"></div>
    `;

    root.appendChild(container);

    this.streetEl = document.getElementById('hud-street')!;
    this.districtEl = document.getElementById('hud-district')!;
    this.timeEl = document.getElementById('hud-time')!;
    this.fpsEl = document.getElementById('hud-fps')!;
    this.walletEl = document.getElementById('hud-wallet')!;
    this.weatherBtn = document.getElementById('btn-weather') as HTMLButtonElement;
    this.speedEl = document.getElementById('hud-speed')!;
    this.vehicleLabelEl = document.getElementById('hud-veh-label')!;
    this.gearEl = document.getElementById('hud-gear')!;
    this.rpmBarEl = document.getElementById('hud-rpm-bar')!;
    this.camModeEl = document.getElementById('btn-cam')!;
    this.muteBtn = document.getElementById('btn-mute') as HTMLButtonElement;
    this.missionBodyEl = document.getElementById('hud-mission-body')!;
    this.controlsEl = document.getElementById('hud-controls-card')!;
    this.minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
    this.minimapDistEl = document.getElementById('minimap-dist')!;
    this.navModalEl = document.getElementById('nav-modal')!;
    this.navListEl = document.getElementById('nav-list')!;
    this.interactiveMapCanvas = document.getElementById('interactive-map-canvas') as HTMLCanvasElement;
    this.mapHoverEl = document.getElementById('map-hover-pill')!;
    this.settingsModalEl = document.getElementById('settings-modal')!;
    this.shopPromptEl = document.getElementById('shop-prompt')!;
    this.npcPromptEl = document.getElementById('npc-prompt')!;
    this.shopModalEl = document.getElementById('shop-modal')!;
    this.shopTitleEl = document.getElementById('shop-title')!;
    this.shopItemsEl = document.getElementById('shop-items')!;
    this.saveStatusEl = document.getElementById('save-status')!;
    this.toastEl = document.getElementById('hud-toast')!;
    this.expandBtn = document.getElementById('btn-expand') as HTMLButtonElement;
    this.sensLabelEl = document.getElementById('sens-val')!;

    const qRow = document.getElementById('quality-btn-row')!;
    for (const q of ['LOW', 'MEDIUM', 'HIGH', 'ULTRA'] as GraphicsQuality[]) {
      const b = document.createElement('button');
      b.className = 'mission-btn';
      b.style.flex = '1';
      b.textContent = q;
      b.addEventListener('click', () => {
        this.highlightQuality(q);
        this.callbacks.onChangeQuality(q);
      });
      qRow.appendChild(b);
      this.qualityButtons.set(q, b);
    }
    this.highlightQuality(initialQuality);

    const optAdaptive = document.getElementById('opt-adaptive') as HTMLInputElement;
    const optMblur = document.getElementById('opt-mblur') as HTMLInputElement;
    const optDof = document.getElementById('opt-dof') as HTMLInputElement;
    const pushExtras = () =>
      this.callbacks.onChangeExtraGraphics({
        adaptiveRes: optAdaptive.checked,
        motionBlur: optMblur.checked,
        depthOfField: optDof.checked,
      });
    optAdaptive.addEventListener('change', pushExtras);
    optMblur.addEventListener('change', pushExtras);
    optDof.addEventListener('change', pushExtras);

    const sensSlider = document.getElementById('sens-slider') as HTMLInputElement;
    sensSlider.addEventListener('input', () => {
      const val = parseFloat(sensSlider.value);
      this.sensLabelEl.textContent = `${val.toFixed(2)}x`;
      this.callbacks.onChangeSensitivity(val);
    });
    const pedSlider = document.getElementById('ped-dens-slider') as HTMLInputElement;
    const trafSlider = document.getElementById('traf-dens-slider') as HTMLInputElement;
    const pushDensity = () => {
      const d = { pedestrian: parseFloat(pedSlider.value), traffic: parseFloat(trafSlider.value) };
      document.getElementById('ped-dens-val')!.textContent = `${Math.round(d.pedestrian * 100)}%`;
      document.getElementById('traf-dens-val')!.textContent = `${Math.round(d.traffic * 100)}%`;
      this.callbacks.onChangeDensity(d);
    };
    pedSlider.addEventListener('input', pushDensity);
    trafSlider.addEventListener('input', pushDensity);

    const vm = document.getElementById('vol-master') as HTMLInputElement;
    const ve = document.getElementById('vol-engines') as HTMLInputElement;
    const vc = document.getElementById('vol-crowd') as HTMLInputElement;
    const vw = document.getElementById('vol-weather') as HTMLInputElement;
    const pushVol = () => this.callbacks.onChangeAudioVolumes({
      master: parseFloat(vm.value), engines: parseFloat(ve.value),
      crowd: parseFloat(vc.value), weather: parseFloat(vw.value),
    });
    for (const s of [vm, ve, vc, vw]) s.addEventListener('input', pushVol);
    this.npcPromptEl.addEventListener('click', () => this.callbacks.onTalkNpc());

    document.getElementById('btn-cam')!.addEventListener('click', () => this.callbacks.onToggleCamera());
    this.muteBtn.addEventListener('click', () => this.callbacks.onToggleMute());
    document.getElementById('btn-time')!.addEventListener('click', () => this.callbacks.onCycleTime());
    this.weatherBtn.addEventListener('click', () => this.callbacks.onCycleWeather());
    document.getElementById('btn-nav')!.addEventListener('click', () => this.toggleNavModal());
    document.getElementById('btn-settings')!.addEventListener('click', () => this.toggleSettingsModal());
    document.getElementById('btn-close-settings')!.addEventListener('click', () => this.toggleSettingsModal(false));
    document.getElementById('btn-save-game')!.addEventListener('click', () => this.callbacks.onSaveGame());
    document.getElementById('btn-load-game')!.addEventListener('click', () => this.callbacks.onLoadGame());
    document.getElementById('btn-clear-save')!.addEventListener('click', () => this.callbacks.onClearSave());
    document.getElementById('minimap-wrap')!.addEventListener('click', () => this.toggleNavModal());
    document.getElementById('btn-close-nav')!.addEventListener('click', () => this.toggleNavModal(false));
    document.getElementById('btn-map-fullscreen')!.addEventListener('click', () => {
      this.navFullscreen = !this.navFullscreen;
      this.navModalEl.classList.toggle('fullscreen', this.navFullscreen);
      document.getElementById('btn-map-fullscreen')!.textContent = this.navFullscreen ? 'Compact' : 'Full Screen';
      this.callbacks.onMapOpened();
    });
    document.getElementById('btn-clear-nav')!.addEventListener('click', () => {
      this.callbacks.onClearNav();
      this.toggleNavModal(false);
    });
    document.getElementById('btn-close-shop')!.addEventListener('click', () => this.toggleShopModal(false));
    this.shopPromptEl.addEventListener('click', () => {
      if (this.nearbyShop) this.openShop(this.nearbyShop);
    });
    this.expandBtn.addEventListener('click', () => this.callbacks.onToggleExpandWorld());

    const searchInput = document.getElementById('nav-search') as HTMLInputElement;
    searchInput.addEventListener('input', () => this.renderNavList(searchInput.value));

    window.addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return;
      if (e.code === 'KeyM') this.toggleNavModal();
      if (e.code === 'KeyG') this.toggleSettingsModal();
      if (e.code === 'KeyB') {
        if (this.shopOpen) {
          this.toggleShopModal(false);
        } else if (this.nearbyShop) {
          if (this.nearbyShop.isOpenNow === false) {
            this.showToast(`${this.nearbyShop.name} is closed right now (Hours: ${this.nearbyShop.openHour}:00–${Math.floor(this.nearbyShop.closeHour)}:${this.nearbyShop.closeHour % 1 ? '30' : '00'})`);
          } else {
            this.openShop(this.nearbyShop);
          }
        } else {
          this.showToast('Walk near a green Rajkot Shop marker to shop (check minimap)');
        }
      }
      if (e.code === 'KeyQ' && !e.repeat) {
        this.callbacks.onTalkNpc();
      }
      if (e.code === 'KeyH') {
        this.controlsVisible = !this.controlsVisible;
        this.controlsEl.style.display = this.controlsVisible ? 'block' : 'none';
      }
    });
  }

  private highlightQuality(active: GraphicsQuality): void {
    for (const [q, btn] of this.qualityButtons.entries()) {
      btn.style.background =
        q === active ? 'rgba(56, 189, 248, 0.35)' : 'rgba(255, 209, 102, 0.14)';
      btn.style.borderColor =
        q === active ? 'rgba(56, 189, 248, 0.9)' : 'rgba(255, 209, 102, 0.45)';
    }
  }

  public getMinimapCanvas(): HTMLCanvasElement {
    return this.minimapCanvas;
  }

  public getInteractiveMapCanvas(): HTMLCanvasElement {
    return this.interactiveMapCanvas;
  }

  public getMapHoverEl(): HTMLElement {
    return this.mapHoverEl;
  }

  public isMapOpen(): boolean {
    return this.navOpen;
  }

  public setPois(pois: PoiData[]): void {
    this.pois = pois;
    if (this.navOpen) {
      const searchInput = document.getElementById('nav-search') as HTMLInputElement;
      this.renderNavList(searchInput?.value || '');
    }
  }

  public setShops(shops: CityShop[]): void {
    this.shops = shops;
  }

  public setWalletAndInventory(rupees: number, owned: string[]): void {
    this.currentRupees = rupees;
    this.ownedItems = new Set(owned);
    this.walletEl.textContent = `₹${rupees}`;
    const line = document.getElementById('shop-wallet-line');
    if (line) line.textContent = `Wallet: ₹${rupees}`;
    if (this.shopOpen && this.activeShop) {
      this.renderShopItems(this.activeShop);
    }
  }

  public setSaveStatus(status: string): void {
    this.saveStatusEl.textContent = status;
  }

  public setNearbyShop(shop: CityShop | null): void {
    this.nearbyShop = shop;
    if (shop && !this.shopOpen) {
      this.shopPromptEl.textContent =
        shop.isOpenNow === false
          ? `${shop.name} — Closed right now`
          : `${shop.name} — Press B or Click to Shop`;
      this.shopPromptEl.style.display = 'block';
    } else {
      this.shopPromptEl.style.display = 'none';
    }
  }

  public setNearbyNpc(npc: NpcInteractPrompt | null): void {
    if (npc && !this.shopOpen && !this.navOpen && !this.settingsOpen) {
      this.npcPromptEl.textContent = `${npc.name} (${npc.roleLabel}) — Press Q to Talk`;
      this.npcPromptEl.style.display = 'block';
    } else {
      this.npcPromptEl.style.display = 'none';
    }
  }

  public openShop(shop: CityShop): void {
    this.activeShop = shop;
    this.shopTitleEl.textContent = `${shop.name} (${shop.gujaratiName})`;
    this.renderShopItems(shop);
    this.toggleShopModal(true);
  }

  public toggleShopModal(force?: boolean): void {
    this.shopOpen = force ?? !this.shopOpen;
    this.shopModalEl.style.display = this.shopOpen ? 'flex' : 'none';
    if (this.shopOpen) {
      this.shopPromptEl.style.display = 'none';
      if (document.pointerLockElement) document.exitPointerLock();
    }
  }

  public isShopOpen(): boolean {
    return this.shopOpen;
  }

  private renderShopItems(shop: CityShop): void {
    document.getElementById('shop-wallet-line')!.textContent = `Wallet: ₹${this.currentRupees}`;
    this.shopItemsEl.innerHTML = '';
    for (const item of shop.items) {
      const owned = item.effect !== 'sprint_boost' && item.effect !== 'vehicle_tune' && this.ownedItems.has(item.id);
      const canAfford = this.currentRupees >= item.price;
      const row = document.createElement('div');
      row.className = 'nav-item';
      row.style.cursor = 'default';
      row.innerHTML = `
        <div style="padding-right:8px;">
          <div><b>${item.name}</b> <span style="color:#4ade80;font-weight:700;">₹${item.price}</span></div>
          <div style="font-size:11px;color:#94a3b8;margin-top:2px;">${item.description}</div>
        </div>
        <button class="mission-btn" style="margin:0;white-space:nowrap;${
          owned || !canAfford ? 'opacity:0.55;cursor:not-allowed;' : ''
        }">${owned ? 'Owned' : `Buy ₹${item.price}`}</button>
      `;
      const btn = row.querySelector('button')!;
      btn.addEventListener('click', () => {
        if (!owned) {
          this.callbacks.onBuyShopItem(shop, item);
        }
      });
      this.shopItemsEl.appendChild(row);
    }
  }

  public setExpandButtonState(label: string, disabled = false): void {
    this.expandBtn.textContent = label;
    this.expandBtn.disabled = disabled;
    if (disabled) this.expandBtn.style.opacity = '0.6';
  }

  public showToast(msg: string): void {
    this.toastEl.textContent = msg;
    this.toastEl.style.opacity = '1';
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.style.opacity = '0';
    }, 3400);
  }

  public toggleSettingsModal(force?: boolean): void {
    this.settingsOpen = force ?? !this.settingsOpen;
    this.settingsModalEl.style.display = this.settingsOpen ? 'block' : 'none';
    if (this.settingsOpen && document.pointerLockElement) {
      document.exitPointerLock();
    }
  }

  public toggleNavModal(force?: boolean): void {
    this.navOpen = force ?? !this.navOpen;
    this.navModalEl.style.display = this.navOpen ? 'flex' : 'none';
    if (this.navOpen) {
      if (document.pointerLockElement) document.exitPointerLock();
      const searchInput = document.getElementById('nav-search') as HTMLInputElement;
      searchInput.value = '';
      this.renderNavList('');
      this.callbacks.onMapOpened();
    }
  }

  private renderNavList(filter: string): void {
    const q = filter.trim().toLowerCase();
    this.navListEl.innerHTML = '';

    for (const shop of this.shops) {
      if (q && !shop.name.toLowerCase().includes(q) && !shop.category.toLowerCase().includes(q)) {
        continue;
      }
      const row = document.createElement('div');
      row.className = 'nav-item';
      row.style.borderColor = 'rgba(34, 197, 94, 0.35)';
      row.innerHTML = `
        <span><b style="color:#86efac;">★ ${shop.name}</b> <small style="color:#94a3b8;">(Shop)</small></span>
        <span style="color:#4ade80;font-size:11px;">GPS →</span>
      `;
      row.addEventListener('click', () => {
        this.callbacks.onSelectNavTarget({ name: shop.name, x: shop.x, z: shop.z });
      });
      this.navListEl.appendChild(row);
    }

    const sorted = this.pois
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
      .slice(0, 40);

    for (const poi of sorted) {
      const row = document.createElement('div');
      row.className = 'nav-item';
      row.innerHTML = `
        <span><b>${poi.name}</b> <small style="color:#94a3b8;">(${poi.category})</small></span>
        <span style="color:#38bdf8;font-size:11px;">Set GPS →</span>
      `;
      row.addEventListener('click', () => {
        this.callbacks.onSelectNavTarget({ name: poi.name, x: poi.x, z: poi.z });
      });
      this.navListEl.appendChild(row);
    }
  }

  public updateMissions(missions: Mission[], state: MissionState): void {
    if (state.active) {
      const wp = state.active.waypoints[state.waypointIndex];
      const timer = state.active.timeLimitSec
        ? ` · <b style="color:#fb7185;">${Math.ceil(state.timeRemaining)}s</b>`
        : '';
      this.missionBodyEl.innerHTML = `
        <div><b>${state.active.title}</b> (${state.waypointIndex + 1}/${state.active.waypoints.length})${timer}</div>
        <div style="color:#cbd5e1;margin-top:2px;">Target: ${wp.name}</div>
        <button class="mission-btn" id="btn-abort-mission">Abort Mission</button>
      `;
      document
        .getElementById('btn-abort-mission')!
        .addEventListener('click', () => this.callbacks.onCancelMission());
      return;
    }

    this.missionBodyEl.innerHTML = `<div style="color:#cbd5e1;margin-bottom:4px;">Select an activity (${state.completedIds.size}/${missions.length} done):</div>`;
    for (const m of missions) {
      const done = state.completedIds.has(m.id);
      const btn = document.createElement('button');
      btn.className = 'mission-btn';
      btn.textContent = `${done ? '✓ ' : ''}${m.title}`;
      btn.title = m.description;
      btn.addEventListener('click', () => this.callbacks.onStartMission(m.id));
      this.missionBodyEl.appendChild(btn);
    }
  }

  public updateFrame(params: {
    street: string;
    district: string;
    timeStr: string;
    weatherLabel: string;
    nightFactor: number;
    fps: number;
    quality: GraphicsQuality;
    speedKmh: number;
    vehicleLabel: string;
    gearOrStance: string | PlayerStance;
    rpmNorm: number;
    isBraking: boolean;
    cameraMode: CameraMode;
    muted: boolean;
    navDistMeters: number | null;
    navName: string | null;
  }): void {
    this.streetEl.textContent = params.street;
    this.districtEl.textContent = params.district;
    const phase =
      params.nightFactor > 0.65 ? 'Night' : params.nightFactor > 0.2 ? 'Sunset' : 'Day';
    this.timeEl.textContent = `${params.timeStr} · ${phase} · ${params.weatherLabel}`;
    this.weatherBtn.textContent = `${params.weatherLabel.split(' ')[0]} (O)`;
    this.fpsEl.textContent = `${params.fps} FPS · ${params.quality}`;
    this.speedEl.textContent = String(params.speedKmh);
    this.speedEl.style.color = params.isBraking ? '#fb7185' : '#38bdf8';
    this.vehicleLabelEl.textContent = params.vehicleLabel;
    this.gearEl.textContent = params.gearOrStance;
    this.rpmBarEl.style.width = `${Math.round(Math.max(0.08, params.rpmNorm) * 100)}%`;
    this.camModeEl.textContent = params.cameraMode === 'first' ? 'Cam: 1st (V)' : 'Cam: 3rd (V)';
    this.muteBtn.textContent = params.muted ? 'Muted (N)' : 'Sound (N)';
    this.minimapDistEl.textContent =
      params.navDistMeters !== null && params.navName
        ? `${Math.round(params.navDistMeters)}m → ${params.navName.slice(0, 14)}`
        : 'Free Roam';
  }
}
