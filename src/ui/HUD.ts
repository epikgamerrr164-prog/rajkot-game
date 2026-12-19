import type { GraphicsQuality } from '../graphics/GraphicsConfig';
import type { WeatherType } from '../environment/WeatherSystem';
import type { PoiData } from '../types/world';
import {
  OUT_OF_BOUNDS_LANDMARKS,
  RAJKOT_LANDMARKS,
  type RajkotLandmarkDef,
} from '../world/LandmarkCatalog';
import { GANDHIGRAM_HOME } from '../world/GandhigramHome';
import type { CityShop, ShopItem } from '../world/ShopSystem';
import type { VehicleTelemetry } from '../vehicles/VehicleManager';
import type { MapLayerFilters } from './InteractiveMap';
import {
  ACTION_LABELS,
  DEFAULT_KEY_BINDINGS,
  formatKeyCode,
  getDefaultMobileSettings,
  type BindableAction,
  type DensityOption,
  type GameLanguage,
  type PersistedGameSettings,
  type ShadowQualityOption,
  type TextureQualityOption,
} from '../state/GameSettings';
import type { SaveSlotId, SaveSlotSummary } from '../state/SaveSystem';
import {
  DEFAULT_OUTFIT,
  OUTFIT_PRESETS,
  OUTFIT_SLOT_DEFS,
  normalizeOutfit,
  outfitEquals,
  type OutfitColors,
  type OutfitSlot,
} from '../player/OutfitConfig';
import { CharacterPreview } from './CharacterPreview';

export type UIMode = 'loading' | 'menu' | 'playing' | 'paused';
export type PauseSection = 'none' | 'pause' | 'map' | 'missions' | 'character' | 'settings' | 'saves' | 'credits' | 'shop' | 'phone';

export interface HUDMissionEntry {
  id: string;
  title: string;
  description: string;
  rewardRupees: number;
  waypointsCount: number;
  currentStage: number;
  completed: boolean;
  active: boolean;
}

export interface HUDCallbacks {
  onNewGame: () => void;
  onContinueGame: () => void;
  onFreeRoam: () => void;
  onResumeGame: () => void;
  onReturnToMainMenu: () => void;
  onRequestPause: () => void;

  onSettingsChanged: (settings: PersistedGameSettings) => void;
  onPresetSelected: (preset: GraphicsQuality) => void;
  onToggleFullscreen: () => void;
  onSetWeather: (weather: WeatherType | 'auto') => void;
  onSetTimeHours: (hours: number) => void;

  onExpandMap: () => void;
  onFocusLandmark: (poi: PoiData) => void;
  onClearWaypoint: () => void;
  onMapFiltersChanged: (filters: MapLayerFilters) => void;
  onMapZoom: (factor: number) => void;
  onMapCenterPlayer: () => void;
  onNavigateHome?: () => void;
  onFastTravelHome?: () => void;
  onRecoverVehicles?: () => void;

  onStartMission: (id: string) => void;
  onCancelMission: () => void;

  onOutfitChange: (outfit: OutfitColors) => void;
  onOutfitSave: (outfit: OutfitColors) => void;

  onSaveSlot: (slotId: SaveSlotId) => void;
  onLoadSlot: (slotId: SaveSlotId) => void;
  onDeleteSlot: (slotId: SaveSlotId) => void;

  onBuyShopItem: (shop: CityShop, item: ShopItem) => boolean;
  onModalStateChanged: (isModalOpen: boolean) => void;
  onCustomizeMobileHud?: () => void;
  onOpenPhone?: () => void;
  onPhoneVisibility?: (open: boolean) => void;
}

export interface HUDUpdatePayload {
  mode: UIMode;
  fps: number;
  frameMs: number;
  renderScale: number;
  drawCalls: number;
  triangles: number;
  preset: GraphicsQuality;
  timeStr: string;
  weatherLabel: string;
  streetName: string;
  locationLabel: string;
  rupees: number;
  health: number;
  stamina: number;
  objectiveTitle: string;
  objectiveDetail: string;
  hasActiveObjective: boolean;
  interactionPrompt: string;
  coords: { x: number; y: number; z: number };
  builtChunks: number;
  totalChunks: number;
  trafficCount: number;
  pedestrianCount: number;
  vehicleLabel: string | null;
  telemetry: VehicleTelemetry;
  muted: boolean;
  headlightsOn: boolean;
  sirenOn: boolean;
  hasEmergencySiren: boolean;
}

const LOADING_TIPS = [
  'Use W A S D to move or drive, Shift to sprint, and Space for Jump / Handbrake.',
  'Press [F] near any parked Maruti, Thar, Activa, Royal Enfield, or Auto-Rickshaw to drive.',
  'Press [ESC] anytime for the Pause Menu, Full City Map, 3D Character Studio, and Save Slots.',
  'Click anywhere on the Full City Map [M] to drop an amber GPS waypoint synced with your minimap.',
  'Start at Shanti Nivas in Gandhigram; press [Q] to greet citizens across Rajkot.',
  'Press [F3] during gameplay to toggle the live Developer Performance Overlay.',
];

export class HUD {
  private readonly root: HTMLElement;
  private readonly cb: HUDCallbacks;

  private settings: PersistedGameSettings;
  private outfit: OutfitColors;
  private saveSlots: SaveSlotSummary[] = [];
  private pois: PoiData[] = [];
  private discoveredLandmarkIds = new Set<string>();
  private expandedMapDone = false;
  private missions: HUDMissionEntry[] = [];
  private mapFilters: MapLayerFilters = {
    roads: true,
    streetNames: true,
    landmarks: true,
    shops: true,
    vehicles: true,
    buildings: true,
  };

  private uiMode: UIMode = 'loading';
  private activeSection: PauseSection = 'none';
  private settingsTab: 'graphics' | 'audio' | 'controls' = 'graphics';
  private savesMode: 'save' | 'load' = 'load';
  private returnToPauseOnClose = true;
  private debugVisible = false;
  private listeningAction: BindableAction | null = null;
  private tipIndex = 0;
  private tipTimer = 0;

  // DOM refs
  private loadingScreen!: HTMLElement;
  private loadingFill!: HTMLElement;
  private loadingPct!: HTMLElement;
  private loadingStage!: HTMLElement;
  private loadingTip!: HTMLElement;

  private mainMenuScreen!: HTMLElement;
  private continueBtn!: HTMLButtonElement;
  private continueMeta!: HTMLElement;
  private menuLangBtn!: HTMLButtonElement;
  private menuMuteBtn!: HTMLButtonElement;

  private gameplayHud!: HTMLElement;
  private cityTitleGu!: HTMLElement;
  private sublineEl!: HTMLElement;
  private walletEl!: HTMLElement;
  private objectiveBox!: HTMLElement;
  private objectiveKicker!: HTMLElement;
  private objectiveText!: HTMLElement;
  private hpFill!: HTMLElement;
  private staminaFill!: HTMLElement;
  private promptEl!: HTMLElement;
  private toastEl!: HTMLElement;
  private discoveryEl!: HTMLElement;
  private dialogueEl!: HTMLElement;
  private discoveryTimer = 0;
  private debugOverlay!: HTMLElement;

  private vehicleCard!: HTMLElement;
  private vehSpeedEl!: HTMLElement;
  private vehGearEl!: HTMLElement;
  private vehNameEl!: HTMLElement;
  private vehFlagsEl!: HTMLElement;
  private vehRpmFill!: HTMLElement;
  private vehEngineState!: HTMLElement;
  private vehIndicators!: HTMLElement;
  private vehCondition!: HTMLElement;
  private vehSurface!: HTMLElement;

  private minimapCanvas!: HTMLCanvasElement;
  private gpsCanvas!: HTMLCanvasElement;
  private gpsHoverEl!: HTMLElement;

  private pauseScreen!: HTMLElement;
  private mapScreen!: HTMLElement;
  private mapSearchInput!: HTMLInputElement;
  private mapSelect!: HTMLSelectElement;
  private mapExpandBtn!: HTMLButtonElement;
  private mapFilterBar!: HTMLElement;
  private mapLandmarkList!: HTMLElement;
  private mapDiscoveredBadge!: HTMLElement;

  private missionsScreen!: HTMLElement;
  private missionsList!: HTMLElement;

  private charScreen!: HTMLElement;
  private charPreview: CharacterPreview | null = null;
  private charControlsEl!: HTMLElement;

  private settingsScreen!: HTMLElement;
  private settingsBody!: HTMLElement;

  private savesScreen!: HTMLElement;
  private savesTitle!: HTMLElement;
  private savesList!: HTMLElement;

  private creditsScreen!: HTMLElement;
  private shopScreen!: HTMLElement;
  private shopTitle!: HTMLElement;
  private shopList!: HTMLElement;

  private confirmScreen!: HTMLElement;
  private confirmMessage!: HTMLElement;
  private confirmAction: (() => void) | null = null;

  private toastTimer = 0;
  private dialogueTimer = 0;

  constructor(
    container: HTMLElement,
    initialSettings: PersistedGameSettings,
    initialOutfit: OutfitColors,
    callbacks: HUDCallbacks
  ) {
    this.root = container;
    this.settings = JSON.parse(JSON.stringify(initialSettings)) as PersistedGameSettings;
    this.outfit = normalizeOutfit(initialOutfit);
    this.cb = callbacks;
    this.buildDom();
    this.bindGlobalKeyCapture();
    this.setLoadingProgress(0.02, 'Initializing 3D engine & shaders...');
    this.setMode('loading');
  }

  private isDualLang(): boolean {
    return this.settings.language === 'en_gu';
  }

  private buildDom(): void {
    this.root.innerHTML = `
      <!-- 1. LOADING SCREEN -->
      <div id="screen-loading" class="screen-overlay loading-screen">
        <svg class="loading-skyline" viewBox="0 0 1200 220" preserveAspectRatio="none">
          <path d="M0,220 L0,165 L60,165 L60,120 L115,120 L115,155 L160,155 L160,92 L225,92 L225,148 L290,148 L290,104 L355,104 L355,160 L430,160 L430,72 L495,72 L495,138 L575,138 L575,112 L645,112 L645,158 L710,158 L710,82 L790,82 L790,145 L865,145 L865,118 L945,118 L945,152 L1020,152 L1020,96 L1095,96 L1095,155 L1200,155 L1200,220 Z" fill="#e7af5d"/>
        </svg>
        <div class="loading-inner">
          <div class="brand-lockup">
            ${this.svgLogo(56)}
            <div>
              <div class="brand-title">RAJKOT</div>
              <div class="brand-sub">OPEN WORLD · GUJARAT · રાજકોટ</div>
            </div>
          </div>
          <div>
            <div class="loading-stage-row">
              <span id="loading-stage">Preparing city assets...</span>
              <span id="loading-pct" class="loading-pct">0%</span>
            </div>
            <div class="progress-track" style="margin-top:8px;">
              <div id="loading-fill" class="progress-fill"></div>
            </div>
          </div>
          <div id="loading-tip" class="loading-tip">${LOADING_TIPS[0]}</div>
        </div>
      </div>

      <!-- 2. MAIN MENU -->
      <div id="screen-main-menu" class="screen-overlay main-menu hidden">
        <div class="menu-left-col">
          <div>
            <div class="brand-lockup">
              ${this.svgLogo(48)}
              <div>
                <div class="brand-title" style="font-size:38px;">RAJKOT</div>
                <div class="brand-sub">રાજકોટ · LIVE 3D CITY</div>
              </div>
            </div>

            <nav class="menu-nav-list" aria-label="Main Menu">
              <button id="btn-menu-continue" class="menu-nav-btn primary">
                <span>Continue Game <small style="display:block;font-size:11px;color:#cbd5e1;font-weight:400;" id="menu-continue-meta">No saved slot yet</small></span>
                <span class="menu-btn-meta">RESUME</span>
              </button>
              <button id="btn-menu-new" class="menu-nav-btn">
                <span>New Game</span>
                <span class="menu-btn-meta">PLAYER HOME</span>
              </button>
              <button id="btn-menu-freeroam" class="menu-nav-btn">
                <span>Free Roam</span>
                <span class="menu-btn-meta">PLAYER HOME</span>
              </button>
              <button id="btn-menu-load" class="menu-nav-btn">
                <span>Load Game</span>
                <span class="menu-btn-meta">SLOTS</span>
              </button>
              <button id="btn-menu-settings" class="menu-nav-btn">
                <span>Settings</span>
                <span class="menu-btn-meta">GRAPHICS · AUDIO · INPUT</span>
              </button>
              <button id="btn-menu-credits" class="menu-nav-btn">
                <span>Credits</span>
                <span class="menu-btn-meta">ATTRIBUTIONS</span>
              </button>
            </nav>
          </div>

          <div class="menu-footer-row">
            <button id="btn-menu-lang" class="ui-btn">Language: EN + ગુજરાતી</button>
            <button id="btn-menu-mute" class="ui-btn">Audio: On</button>
          </div>
        </div>

        <div class="menu-right-badge">
          <strong>Live 3D Rajkot Background</strong>
          <span>Start: Shanti Nivas · Gandhigram · OSM 2×2 to 10×10 km</span>
        </div>
      </div>

      <!-- 3. MINIMAL GAMEPLAY HUD -->
      <div id="hud-gameplay" class="hud-layer hidden">
        <div class="hud-top-left">
          <div class="hud-city-title">
            RAJKOT <span id="hud-city-gu" class="hud-city-gu">રાજકોટ</span>
          </div>
          <div id="hud-subline" class="hud-subline">Shanti Nivas · Gandhigram · 10:30 AM · Clear</div>
          <div style="display:flex;align-items:center;gap:8px;">
            <div id="hud-wallet" class="hud-wallet">₹5,000</div>
            <button id="hud-phone-btn" class="hud-phone-btn" data-action="phone" title="Smartphone [P]" aria-label="Open smartphone">▣</button>
          </div>
        </div>

        <div id="hud-objective" class="hud-top-right">
          <div class="hud-objective-card">
            <div id="hud-obj-kicker" class="hud-objective-kicker">CURRENT OBJECTIVE</div>
            <div id="hud-obj-text" class="hud-objective-text">Explore Rajkot · [M] Map</div>
          </div>
        </div>

        <div class="hud-bottom-left">
          <div class="minimap-circle-frame" role="button" tabindex="0" data-action="map" title="Open Full City Map [M]" aria-label="Open Full City Map">
            <canvas id="minimap-canvas" width="168" height="168"></canvas>
          </div>
          <div class="vitals-stack" title="Health (teal) & Stamina (amber)">
            <div class="vital-track"><div id="hp-fill" class="vital-fill-hp"></div></div>
            <div class="vital-track"><div id="stamina-fill" class="vital-fill-stamina"></div></div>
          </div>
        </div>

        <div class="hud-bottom-right">
          <div id="hud-vehicle-card" class="hud-vehicle-card hidden">
            <div class="veh-top-row">
              <div><span id="veh-speed" class="veh-speed-val">0</span><span class="veh-speed-unit">KM/H</span></div>
              <div id="veh-gear" class="veh-gear-badge">N</div>
            </div>
            <div class="veh-meta-row">
              <span id="veh-name">Maruti Swift</span>
              <span id="veh-flags">Lights Off</span>
            </div>
            <div class="veh-rpm-row">
              <span>RPM</span>
              <div class="veh-rpm-track"><div id="veh-rpm-fill" class="veh-rpm-fill" style="width:14%;"></div></div>
            </div>
            <div class="veh-meta-row">
              <span id="veh-engine-state">Engine On</span>
              <span id="veh-indicators">—</span>
            </div>
            <div class="veh-meta-row">
              <span id="veh-condition">Engine 100% · Tyres 100%</span>
              <span id="veh-surface">Asphalt</span>
            </div>
          </div>
        </div>

        <div id="hud-prompt" class="hud-prompt-pill hidden"></div>
        <div id="hud-toast" class="hud-toast hidden"></div>
        <div id="hud-discovery" class="hud-discovery-banner hidden"></div>
        <div id="hud-dialogue" class="hud-toast hidden" style="top:auto;bottom:145px;border-color:rgba(102,168,140,0.65);"></div>
      </div>

      <!-- 4. DEVELOPER DEBUG OVERLAY (F3) -->
      <div id="hud-debug" class="debug-overlay hidden"></div>

      <!-- 5. PAUSE MENU (ESC) -->
      <div id="screen-pause" class="pause-overlay hidden">
        <div class="pause-shell">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <div>
              <div style="font-size:22px;font-weight:800;letter-spacing:0.12em;">PAUSED</div>
              <div style="font-size:12px;color:var(--amber);">રમત થોભાવી છે · Rajkot</div>
            </div>
            <button id="btn-pause-close" class="ui-btn">ESC</button>
          </div>
          <button data-pause="resume" class="menu-nav-btn primary"><span>Resume Game</span><span class="menu-btn-meta">PLAY</span></button>
          <button data-pause="map" class="menu-nav-btn"><span>Full City Map</span><span class="menu-btn-meta">M</span></button>
          <button data-pause="missions" class="menu-nav-btn"><span>Missions</span><span class="menu-btn-meta">J</span></button>
          <button data-pause="phone" class="menu-nav-btn"><span>Smartphone · Jobs & Wallet</span><span class="menu-btn-meta">P</span></button>
          <button data-pause="character" class="menu-nav-btn"><span>Character & Outfit</span><span class="menu-btn-meta">K</span></button>
          <button data-pause="settings" class="menu-nav-btn"><span>Settings</span><span class="menu-btn-meta">OPTIONS</span></button>
          <button data-pause="save" class="menu-nav-btn"><span>Save Game</span><span class="menu-btn-meta">SLOTS</span></button>
          <button data-pause="load" class="menu-nav-btn"><span>Load Game</span><span class="menu-btn-meta">SLOTS</span></button>
          <button data-pause="mainmenu" class="menu-nav-btn" style="border-color:rgba(224,93,93,0.35);"><span>Return to Main Menu</span><span class="menu-btn-meta" style="color:#fca5a5;">EXIT</span></button>
        </div>
      </div>

      <!-- 6. FULL-SCREEN CITY MAP -->
      <div id="screen-map" class="modal-overlay hidden">
        <div class="modal-card map-modal-card">
          <div class="modal-header">
            <div class="modal-title">RAJKOT CITY GPS MAP <span>રાજકોટ નકશો</span></div>
            <div style="display:flex;gap:8px;align-items:center;">
              <button id="btn-map-expand" class="ui-btn amber">Expand 10×10 km</button>
              <button id="btn-map-close" class="ui-btn">Close [M / ESC]</button>
            </div>
          </div>
          <div class="map-toolbar">
            <input id="map-search" class="ui-input" placeholder="Search Rajkot street or landmark..." style="width:240px;" />
            <select id="map-poi-select" class="ui-select" style="max-width:240px;"></select>
            <button id="btn-map-center" class="ui-btn">Center Player</button>
            <button id="btn-map-nav-home" class="ui-btn amber">Navigate Home</button>
            <button id="btn-map-tp-home" class="ui-btn">Fast Travel Home</button>
            <button id="btn-map-recover-veh" class="ui-btn">Recover Vehicles</button>
            <button id="btn-map-clear-wp" class="ui-btn">Clear Waypoint</button>
            <button id="btn-map-zoom-in" class="ui-btn">+</button>
            <button id="btn-map-zoom-out" class="ui-btn">−</button>
            <div id="map-filter-bar" style="display:flex;gap:6px;flex-wrap:wrap;margin-left:auto;"></div>
          </div>
          <div class="map-body-split">
            <div class="map-stage">
              <canvas id="gps-canvas"></canvas>
              <div id="map-hover-pill" class="map-hover-pill">Hover landmarks or roads · Click to set GPS waypoint</div>
              <div class="map-legend">
                <div class="legend-item"><span class="legend-dot" style="background:#f59e0b;"></span>Highways & Discovered</div>
                <div class="legend-item"><span class="legend-dot" style="background:#66a88c;"></span>Parks & Shops</div>
                <div class="legend-item"><span class="legend-dot" style="background:#22c55e;"></span>Player</div>
                <div class="legend-item"><span class="legend-dot" style="background:#e2e8f0;"></span>Cars</div>
                <div class="legend-item"><span class="legend-dot" style="background:#fb7185;"></span>Two-Wheelers</div>
              </div>
            </div>
            <aside class="map-sidebar" aria-label="Rajkot Landmarks">
              <div class="map-sidebar-head">
                <span>RAJKOT LANDMARKS</span>
                <span id="map-discovered-badge">0 / ${RAJKOT_LANDMARKS.length}</span>
              </div>
              <div id="map-landmark-list" class="map-landmark-list"></div>
            </aside>
          </div>
        </div>
      </div>

      <!-- 7. MISSIONS MODAL -->
      <div id="screen-missions" class="modal-overlay hidden">
        <div class="modal-card">
          <div class="modal-header">
            <div class="modal-title">RAJKOT MISSIONS <span>મિશન</span></div>
            <button id="btn-missions-close" class="ui-btn">Close [ESC]</button>
          </div>
          <div id="missions-list" class="modal-body missions-grid"></div>
        </div>
      </div>

      <!-- 8. CHARACTER 3D STUDIO MODAL -->
      <div id="screen-character" class="modal-overlay hidden">
        <div class="modal-card">
          <div class="modal-header">
            <div class="modal-title">CHARACTER & WARDROBE <span>પાત્ર અને પોશાક</span></div>
            <div style="display:flex;gap:8px;">
              <button id="btn-char-reset" class="ui-btn">Reset Default</button>
              <button id="btn-char-save" class="ui-btn amber">Save Outfit</button>
              <button id="btn-char-close" class="ui-btn">Close [ESC]</button>
            </div>
          </div>
          <div class="modal-body">
            <div class="char-layout">
              <div id="char-preview-mount" class="char-stage-panel">
                <div class="char-stage-hint">
                  <span>Drag to rotate · Scroll to zoom</span>
                  <button id="btn-char-angle" class="ui-btn" style="padding:4px 10px;font-size:11px;">Reset Angle</button>
                </div>
              </div>
              <div id="char-controls" style="display:flex;flex-direction:column;gap:14px;"></div>
            </div>
          </div>
        </div>
      </div>

      <!-- 9. SETTINGS MODAL -->
      <div id="screen-settings" class="modal-overlay hidden">
        <div class="modal-card">
          <div class="modal-header">
            <div class="modal-title">SETTINGS <span>સેટિંગ્સ</span></div>
            <button id="btn-settings-close" class="ui-btn">Close [ESC]</button>
          </div>
          <div class="tab-strip">
            <button class="tab-btn active" data-stab="graphics">Graphics & World</button>
            <button class="tab-btn" data-stab="audio">Audio</button>
            <button class="tab-btn" data-stab="controls">Controls & Language</button>
          </div>
          <div id="settings-body" class="modal-body"></div>
        </div>
      </div>

      <!-- 10. SAVE / LOAD SLOTS MODAL -->
      <div id="screen-saves" class="modal-overlay hidden">
        <div class="modal-card">
          <div class="modal-header">
            <div id="saves-title" class="modal-title">SAVE / LOAD GAME <span>સેવ સ્લોટ</span></div>
            <button id="btn-saves-close" class="ui-btn">Close [ESC]</button>
          </div>
          <div id="saves-list" class="modal-body slots-grid"></div>
        </div>
      </div>

      <!-- 11. CREDITS MODAL -->
      <div id="screen-credits" class="modal-overlay hidden">
        <div class="modal-card compact">
          <div class="modal-header">
            <div class="modal-title">CREDITS & DATA LICENSING <span>શ્રેય</span></div>
            <button id="btn-credits-close" class="ui-btn">Close</button>
          </div>
          <div class="modal-body" style="display:flex;flex-direction:column;gap:12px;font-size:13px;line-height:1.65;color:#d6e1e6;">
            <p><strong style="color:var(--amber);">RAJKOT 3D OPEN WORLD</strong> — Built with Three.js, TypeScript, WebGL & cannon-es physics.</p>
            <p><strong>Map & Building Footprints:</strong> OpenStreetMap contributors (ODbL 1.0) & Overture Maps Foundation (CDLA-Permissive 2.0).</p>
            <p><strong>3D Assets & Audio:</strong> Local CC0 / Apache-2.0 / MIT GLB rigs and vehicles paired with procedural Web Audio synthesis.</p>
            <p style="color:var(--text-muted);">You start at Shanti Nivas (Gandhigram). Source-verified places include Race Course, Watson Museum, Kaba Gandhi No Delo, GSRTC Bus Station, Galaxy Cinema, KKV Hall, Nanavati & Ramapir Chowks, Rajkot Junction and the Old Airport. Their 3D reconstructions are procedural, not surveyed geometry.</p>
          </div>
        </div>
      </div>

      <!-- 12. INTERACTIVE SHOP MODAL -->
      <div id="screen-shop" class="modal-overlay hidden">
        <div class="modal-card compact">
          <div class="modal-header">
            <div id="shop-title" class="modal-title">RAJKOT MARKET</div>
            <button id="btn-shop-close" class="ui-btn">Close [ESC]</button>
          </div>
          <div id="shop-list" class="modal-body" style="display:flex;flex-direction:column;gap:10px;"></div>
        </div>
      </div>

      <!-- 13. IN-GAME SMARTPHONE (mounted by Smartphone.ts) -->
      <div id="phone-mount"></div>

      <!-- 14. CONFIRMATION DIALOG -->
      <div id="screen-confirm" class="modal-overlay hidden" style="z-index:50;">
        <div class="modal-card confirm-box">
          <div class="modal-title" style="font-size:16px;">Confirm Action</div>
          <div id="confirm-message" style="font-size:13px;color:#dbe2e5;line-height:1.5;">Are you sure?</div>
          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:6px;">
            <button id="btn-confirm-cancel" class="ui-btn">Cancel</button>
            <button id="btn-confirm-ok" class="ui-btn amber">Confirm</button>
          </div>
        </div>
      </div>
    `;

    this.loadingScreen = this.q('#screen-loading');
    this.loadingFill = this.q('#loading-fill');
    this.loadingPct = this.q('#loading-pct');
    this.loadingStage = this.q('#loading-stage');
    this.loadingTip = this.q('#loading-tip');

    this.mainMenuScreen = this.q('#screen-main-menu');
    this.continueBtn = this.q('#btn-menu-continue') as HTMLButtonElement;
    this.continueMeta = this.q('#menu-continue-meta');
    this.menuLangBtn = this.q('#btn-menu-lang') as HTMLButtonElement;
    this.menuMuteBtn = this.q('#btn-menu-mute') as HTMLButtonElement;

    this.gameplayHud = this.q('#hud-gameplay');
    this.cityTitleGu = this.q('#hud-city-gu');
    this.sublineEl = this.q('#hud-subline');
    this.walletEl = this.q('#hud-wallet');
    this.objectiveBox = this.q('#hud-objective');
    this.objectiveKicker = this.q('#hud-obj-kicker');
    this.objectiveText = this.q('#hud-obj-text');
    this.hpFill = this.q('#hp-fill');
    this.staminaFill = this.q('#stamina-fill');
    this.promptEl = this.q('#hud-prompt');
    this.toastEl = this.q('#hud-toast');
    this.discoveryEl = this.q('#hud-discovery');
    this.dialogueEl = this.q('#hud-dialogue');
    this.debugOverlay = this.q('#hud-debug');

    this.vehicleCard = this.q('#hud-vehicle-card');
    this.vehSpeedEl = this.q('#veh-speed');
    this.vehGearEl = this.q('#veh-gear');
    this.vehNameEl = this.q('#veh-name');
    this.vehFlagsEl = this.q('#veh-flags');
    this.vehRpmFill = this.q('#veh-rpm-fill');
    this.vehEngineState = this.q('#veh-engine-state');
    this.vehIndicators = this.q('#veh-indicators');
    this.vehCondition = this.q('#veh-condition');
    this.vehSurface = this.q('#veh-surface');

    this.minimapCanvas = this.q('#minimap-canvas') as HTMLCanvasElement;
    this.gpsCanvas = this.q('#gps-canvas') as HTMLCanvasElement;
    this.gpsHoverEl = this.q('#map-hover-pill');

    this.pauseScreen = this.q('#screen-pause');
    this.mapScreen = this.q('#screen-map');
    this.mapSearchInput = this.q('#map-search') as HTMLInputElement;
    this.mapSelect = this.q('#map-poi-select') as HTMLSelectElement;
    this.mapExpandBtn = this.q('#btn-map-expand') as HTMLButtonElement;
    this.mapFilterBar = this.q('#map-filter-bar');
    this.mapLandmarkList = this.q('#map-landmark-list');
    this.mapDiscoveredBadge = this.q('#map-discovered-badge');

    this.missionsScreen = this.q('#screen-missions');
    this.missionsList = this.q('#missions-list');

    this.charScreen = this.q('#screen-character');
    this.charControlsEl = this.q('#char-controls');

    this.settingsScreen = this.q('#screen-settings');
    this.settingsBody = this.q('#settings-body');

    this.savesScreen = this.q('#screen-saves');
    this.savesTitle = this.q('#saves-title');
    this.savesList = this.q('#saves-list');

    this.creditsScreen = this.q('#screen-credits');
    this.shopScreen = this.q('#screen-shop');
    this.shopTitle = this.q('#shop-title');
    this.shopList = this.q('#shop-list');

    this.confirmScreen = this.q('#screen-confirm');
    this.confirmMessage = this.q('#confirm-message');

    this.wireEvents();
    this.renderMapFilterBar();
  }

  private q(selector: string): HTMLElement {
    const el = this.root.querySelector<HTMLElement>(selector);
    if (!el) throw new Error(`Missing UI element: ${selector}`);
    return el;
  }

  private svgLogo(size: number): string {
    return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="60" height="60" rx="14" fill="#101518" stroke="#e7af5d" stroke-width="2.5"/>
      <circle cx="32" cy="24" r="9" fill="#e7af5d" fill-opacity="0.22" stroke="#e7af5d" stroke-width="2"/>
      <path d="M14 48 L22 31 L29 39 L35 28 L43 38 L50 48 Z" fill="#e7af5d"/>
      <path d="M12 52 H52" stroke="#66a88c" stroke-width="2.5" stroke-linecap="round"/>
    </svg>`;
  }

  private wireEvents(): void {
    // Main Menu buttons
    this.continueBtn.addEventListener('click', () => this.cb.onContinueGame());
    this.q('#btn-menu-new').addEventListener('click', () => this.cb.onNewGame());
    this.q('#btn-menu-freeroam').addEventListener('click', () => this.cb.onFreeRoam());
    this.q('#btn-menu-load').addEventListener('click', () => this.openSavesModal('load', false));
    this.q('#btn-menu-settings').addEventListener('click', () => this.openSettingsModal(false));
    this.q('#btn-menu-credits').addEventListener('click', () => this.openSection('credits', false));

    this.menuLangBtn.addEventListener('click', () => {
      this.settings.language = this.settings.language === 'en_gu' ? 'en' : 'en_gu';
      this.refreshLangLabels();
      this.cb.onSettingsChanged(this.settings);
    });
    this.menuMuteBtn.addEventListener('click', () => {
      const next = this.settings.audio.master > 0.01 ? 0 : 0.72;
      this.settings.audio.master = next;
      this.menuMuteBtn.textContent = next > 0 ? 'Audio: On' : 'Audio: Muted';
      this.cb.onSettingsChanged(this.settings);
    });

    // Pause buttons
    this.q('#btn-pause-close').addEventListener('click', () => this.cb.onResumeGame());
    this.pauseScreen.querySelectorAll<HTMLButtonElement>('[data-pause]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.pause;
        if (action === 'resume') this.cb.onResumeGame();
        else if (action === 'map') this.openSection('map', true);
        else if (action === 'missions') this.openSection('missions', true);
        else if (action === 'phone') this.cb.onOpenPhone?.();
        else if (action === 'character') this.openSection('character', true);
        else if (action === 'settings') this.openSettingsModal(true);
        else if (action === 'save') this.openSavesModal('save', true);
        else if (action === 'load') this.openSavesModal('load', true);
        else if (action === 'mainmenu') {
          this.askConfirm(
            'Return to the Main Menu? Autosave will preserve your current progress.',
            () => {
              this.closeAllModals();
              this.cb.onReturnToMainMenu();
            }
          );
        }
      });
    });

    // Map toolbar & close
    this.q('#btn-map-close').addEventListener('click', () => this.closeSubModal());
    this.q('#btn-map-expand').addEventListener('click', () => this.cb.onExpandMap());
    this.q('#btn-map-center').addEventListener('click', () => this.cb.onMapCenterPlayer());
    this.q('#btn-map-nav-home').addEventListener('click', () => this.cb.onNavigateHome?.());
    this.q('#btn-map-tp-home').addEventListener('click', () => this.cb.onFastTravelHome?.());
    this.q('#btn-map-recover-veh').addEventListener('click', () => this.cb.onRecoverVehicles?.());
    this.q('#btn-map-clear-wp').addEventListener('click', () => this.cb.onClearWaypoint());
    this.q('#btn-map-zoom-in').addEventListener('click', () => this.cb.onMapZoom(1.3));
    this.q('#btn-map-zoom-out').addEventListener('click', () => this.cb.onMapZoom(1 / 1.3));
    this.mapSearchInput.addEventListener('input', () => this.filterPoiDropdown());
    this.mapSelect.addEventListener('change', () => {
      const id = this.mapSelect.value;
      if (id === GANDHIGRAM_HOME.id) {
        this.cb.onNavigateHome?.();
        return;
      }
      const lm = RAJKOT_LANDMARKS.find((l) => l.id === id);
      if (lm) {
        this.cb.onFocusLandmark({ id: lm.id, name: lm.name, category: lm.category, x: lm.x, z: lm.z });
        return;
      }
      const poi = this.pois.find((p) => p.id === id);
      if (poi) this.cb.onFocusLandmark(poi);
    });

    // Missions close
    this.q('#btn-missions-close').addEventListener('click', () => this.closeSubModal());

    // Character Studio controls
    this.q('#btn-char-close').addEventListener('click', () => this.closeSubModal());
    this.q('#btn-char-angle').addEventListener('click', () => this.charPreview?.resetView());
    this.q('#btn-char-reset').addEventListener('click', () => {
      this.outfit = { ...DEFAULT_OUTFIT };
      this.charPreview?.setOutfit(this.outfit);
      this.cb.onOutfitChange(this.outfit);
      this.renderCharacterControls();
      this.showToast('Reset character outfit to default');
    });
    this.q('#btn-char-save').addEventListener('click', () => {
      this.cb.onOutfitSave(this.outfit);
      this.showToast('Character outfit saved');
    });

    // Settings tabs & close
    this.q('#btn-settings-close').addEventListener('click', () => this.closeSubModal());
    this.settingsScreen.querySelectorAll<HTMLButtonElement>('[data-stab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.settingsTab = (btn.dataset.stab as 'graphics' | 'audio' | 'controls') ?? 'graphics';
        this.settingsScreen.querySelectorAll('[data-stab]').forEach((b) =>
          b.classList.toggle('active', b === btn)
        );
        this.renderSettingsBody();
      });
    });

    // Saves, Credits, Shop, Confirm
    this.q('#btn-saves-close').addEventListener('click', () => this.closeSubModal());
    this.q('#btn-credits-close').addEventListener('click', () => this.closeSubModal());
    this.q('#btn-shop-close').addEventListener('click', () => this.closeSubModal());
    this.q('#btn-confirm-cancel').addEventListener('click', () => this.closeConfirm());
    this.q('#btn-confirm-ok').addEventListener('click', () => {
      const fn = this.confirmAction;
      this.closeConfirm();
      fn?.();
    });

    const minimapFrame = this.q('.minimap-circle-frame');
    const openMapFromMinimap = (e: Event) => {
      if (this.uiMode === 'playing' && this.activeSection === 'none') {
        e.preventDefault();
        this.openSection('map', false);
      }
    };
    minimapFrame.addEventListener('click', openMapFromMinimap);
    minimapFrame.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') openMapFromMinimap(e);
    });

    const phoneBtn = this.q('#hud-phone-btn');
    phoneBtn.addEventListener('click', () => this.cb.onOpenPhone?.());
  }

  public getPhoneMount(): HTMLElement {
    return this.q('#phone-mount');
  }

  private bindGlobalKeyCapture(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.listeningAction) return;
      e.preventDefault();
      e.stopPropagation();
      const action = this.listeningAction;
      this.listeningAction = null;
      if (e.code !== 'Escape') {
        this.settings.controls.bindings[action] = e.code;
        this.cb.onSettingsChanged(this.settings);
        this.showToast(`Bound ${ACTION_LABELS[action].en} → ${formatKeyCode(e.code)}`);
      }
      this.renderSettingsBody();
    }, true);
  }

  public getMinimapCanvas(): HTMLCanvasElement {
    return this.minimapCanvas;
  }

  public getMapCanvas(): HTMLCanvasElement {
    return this.gpsCanvas;
  }

  public getMapHoverEl(): HTMLElement {
    return this.gpsHoverEl;
  }

  public getActiveSection(): PauseSection {
    return this.activeSection;
  }

  public getMode(): UIMode {
    return this.uiMode;
  }

  public isGameplayPausedByUI(): boolean {
    return this.uiMode !== 'playing' || this.activeSection !== 'none';
  }

  public isDebugVisible(): boolean {
    return this.debugVisible;
  }

  public toggleDebugOverlay(): boolean {
    this.debugVisible = !this.debugVisible;
    this.debugOverlay.classList.toggle('hidden', !this.debugVisible);
    return this.debugVisible;
  }

  public setLoadingProgress(fraction: number, stage: string): void {
    const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    this.loadingFill.style.width = `${pct}%`;
    this.loadingPct.textContent = `${pct}%`;
    this.loadingStage.textContent = stage;
  }

  public setMode(mode: UIMode): void {
    this.uiMode = mode;
    this.loadingScreen.classList.toggle('hidden', mode !== 'loading');
    this.mainMenuScreen.classList.toggle('hidden', mode !== 'menu');
    this.gameplayHud.classList.toggle('hidden', mode !== 'playing' && mode !== 'paused');

    if (mode !== 'paused') {
      this.pauseScreen.classList.add('hidden');
    }
    if (mode === 'playing') {
      this.closeAllModals(false);
    } else if (mode === 'paused' && this.activeSection === 'none') {
      this.openSection('pause', true);
    }
    this.refreshLangLabels();
    this.cb.onModalStateChanged(mode !== 'playing' || this.activeSection !== 'none');
  }

  public openSection(section: PauseSection, fromPause = true): void {
    this.returnToPauseOnClose = fromPause;
    this.activeSection = section;

    this.pauseScreen.classList.toggle('hidden', section !== 'pause');
    this.mapScreen.classList.toggle('hidden', section !== 'map');
    this.missionsScreen.classList.toggle('hidden', section !== 'missions');
    this.charScreen.classList.toggle('hidden', section !== 'character');
    this.settingsScreen.classList.toggle('hidden', section !== 'settings');
    this.savesScreen.classList.toggle('hidden', section !== 'saves');
    this.creditsScreen.classList.toggle('hidden', section !== 'credits');
    this.shopScreen.classList.toggle('hidden', section !== 'shop');

    if (section === 'character') {
      if (!this.charPreview) {
        const mount = this.q('#char-preview-mount');
        this.charPreview = new CharacterPreview(mount, this.outfit);
      }
      this.charPreview.setOutfit(this.outfit);
      this.charPreview.setActive(true);
      this.renderCharacterControls();
    } else {
      this.charPreview?.setActive(false);
    }

    if (section === 'settings') this.renderSettingsBody();
    if (section === 'missions') this.renderMissionsList();
    if (section === 'saves') this.renderSavesList();
    if (section === 'map') this.renderMapLandmarksSidebar();

    this.cb.onPhoneVisibility?.(section === 'phone');
    this.cb.onModalStateChanged(this.uiMode !== 'playing' || section !== 'none');
  }

  public openSettingsModal(fromPause: boolean): void {
    this.openSection('settings', fromPause);
  }

  public openSavesModal(mode: 'save' | 'load', fromPause: boolean): void {
    this.savesMode = mode;
    this.savesTitle.innerHTML =
      mode === 'save'
        ? 'SAVE GAME <span>રમત સેવ કરો</span>'
        : 'LOAD GAME <span>રમત લોડ કરો</span>';
    this.openSection('saves', fromPause);
  }

  public closeSubModal(): void {
    this.listeningAction = null;
    if (this.uiMode === 'paused' || this.returnToPauseOnClose) {
      if (this.uiMode === 'paused') {
        this.openSection('pause', true);
        return;
      }
    }
    this.closeAllModals(true);
  }

  public closeAllModals(notify = true): void {
    this.listeningAction = null;
    this.activeSection = 'none';
    this.charPreview?.setActive(false);
    this.pauseScreen.classList.add('hidden');
    this.mapScreen.classList.add('hidden');
    this.missionsScreen.classList.add('hidden');
    this.charScreen.classList.add('hidden');
    this.settingsScreen.classList.add('hidden');
    this.savesScreen.classList.add('hidden');
    this.creditsScreen.classList.add('hidden');
    this.shopScreen.classList.add('hidden');
    this.confirmScreen.classList.add('hidden');
    this.cb.onPhoneVisibility?.(false);
    if (notify) {
      this.cb.onModalStateChanged(this.uiMode !== 'playing');
    }
  }

  public handleEscape(): void {
    if (!this.confirmScreen.classList.contains('hidden')) {
      this.closeConfirm();
      return;
    }
    if (this.listeningAction) {
      this.listeningAction = null;
      this.renderSettingsBody();
      return;
    }
    if (this.uiMode === 'menu') {
      if (this.activeSection !== 'none') this.closeAllModals(true);
      return;
    }
    if (this.uiMode === 'playing') {
      if (this.activeSection !== 'none') {
        // A gameplay modal (map, missions, character, shop…) is open on top of live play:
        // ESC dismisses the modal and returns straight to play instead of pausing.
        this.closeAllModals(true);
        return;
      }
      this.cb.onRequestPause();
      return;
    }
    if (this.uiMode === 'paused') {
      if (this.activeSection !== 'pause' && this.activeSection !== 'none') {
        this.openSection('pause', true);
      } else {
        this.cb.onResumeGame();
      }
    }
  }

  public setSaveSlots(slots: SaveSlotSummary[]): void {
    this.saveSlots = slots;
    const latest = slots
      .filter((s) => s.data !== null)
      .sort((a, b) => Date.parse(b.data!.savedAt) - Date.parse(a.data!.savedAt))[0];

    if (latest && latest.data) {
      this.continueBtn.disabled = false;
      const dt = new Date(latest.data.savedAt);
      const timeTxt = Number.isNaN(dt.getTime()) ? '' : dt.toLocaleString();
      this.continueMeta.textContent = `${latest.label} · ${latest.data.locationName || 'Rajkot'} · ₹${latest.data.rupees} · ${timeTxt}`;
    } else {
      this.continueBtn.disabled = true;
      this.continueMeta.textContent = 'No save data found yet';
    }
    if (this.activeSection === 'saves') {
      this.renderSavesList();
    }
  }

  public setPois(pois: PoiData[]): void {
    this.pois = [...pois];
    this.filterPoiDropdown();
  }

  public setDiscoveredLandmarks(ids: string[]): void {
    this.discoveredLandmarkIds = new Set(ids);
    this.mapDiscoveredBadge.textContent = `${this.discoveredLandmarkIds.size} / ${RAJKOT_LANDMARKS.length}`;
    if (this.activeSection === 'map') {
      this.renderMapLandmarksSidebar();
    }
  }

  public showDiscoveryBanner(lm: RajkotLandmarkDef, discoveredCount: number, totalCount: number): void {
    this.discoveryEl.innerHTML = `
      <div style="font-size:10px;font-weight:800;letter-spacing:0.14em;color:var(--amber);">LANDMARK DISCOVERED · સ્થળ શોધાયું (${discoveredCount}/${totalCount})</div>
      <div style="font-size:15px;font-weight:700;color:#ffffff;margin-top:2px;">${lm.name} <span style="color:var(--teal);font-weight:600;margin-left:6px;">${lm.gujaratiName}</span></div>
    `;
    this.discoveryEl.classList.remove('hidden');
    this.discoveryTimer = 3.6;
  }

  public isMapExpanded(): boolean {
    return this.expandedMapDone;
  }

  public setMapExpanded(expanded: boolean): void {
    this.expandedMapDone = expanded;
    this.mapExpandBtn.textContent = expanded ? '10×10 km Map Active' : 'Expand 10×10 km';
    this.mapExpandBtn.disabled = expanded;
  }

  public setMissions(list: HUDMissionEntry[]): void {
    this.missions = list;
    if (this.activeSection === 'missions') {
      this.renderMissionsList();
    }
  }

  public setOutfit(outfit: OutfitColors): void {
    this.outfit = normalizeOutfit(outfit);
    this.charPreview?.setOutfit(this.outfit);
    if (this.activeSection === 'character') {
      this.renderCharacterControls();
    }
  }

  public setSettings(settings: PersistedGameSettings): void {
    this.settings = JSON.parse(JSON.stringify(settings)) as PersistedGameSettings;
    this.refreshLangLabels();
    if (this.activeSection === 'settings') {
      this.renderSettingsBody();
    }
  }

  public openShopModal(shop: CityShop): void {
    this.shopTitle.innerHTML = `${shop.name.toUpperCase()} <span>${shop.gujaratiName}</span>`;
    this.shopList.innerHTML = '';
    for (const item of shop.items) {
      const row = document.createElement('div');
      row.className = 'setting-row';
      row.innerHTML = `
        <div>
          <label>${item.name}</label>
          <small>${item.description}</small>
        </div>
        <div class="setting-control">
          <span style="color:var(--amber);font-weight:700;font-family:var(--font-mono);">₹${item.price}</span>
          <button class="ui-btn amber">Buy</button>
        </div>
      `;
      row.querySelector('button')!.addEventListener('click', () => {
        this.cb.onBuyShopItem(shop, item);
      });
      this.shopList.appendChild(row);
    }
    this.openSection('shop', false);
  }

  public showToast(msg: string, duration = 2.8): void {
    this.toastEl.textContent = msg;
    this.toastEl.classList.remove('hidden');
    this.toastTimer = duration;
  }

  public showDialogue(speaker: string, line: string, duration = 3.8): void {
    this.dialogueEl.innerHTML = `<strong style="color:var(--teal);">${speaker}:</strong> ${line}`;
    this.dialogueEl.classList.remove('hidden');
    this.dialogueTimer = duration;
  }

  /** Job/payment notification. Text is set through DOM properties, never as markup. */
  public showNotification(title: string, body: string, duration = 4.2): void {
    this.toastEl.textContent = '';
    const heading = document.createElement('strong');
    heading.style.cssText = 'display:block;color:var(--amber);';
    heading.textContent = title;
    const detail = document.createElement('span');
    detail.textContent = body;
    this.toastEl.append(heading, detail);
    this.toastEl.classList.remove('hidden');
    this.toastTimer = duration;
  }

  public update(dt: number, p: HUDUpdatePayload): void {
    if (this.uiMode === 'loading') {
      this.tipTimer += dt;
      if (this.tipTimer > 4.2) {
        this.tipTimer = 0;
        this.tipIndex = (this.tipIndex + 1) % LOADING_TIPS.length;
        this.loadingTip.textContent = LOADING_TIPS[this.tipIndex];
      }
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toastEl.classList.add('hidden');
    }
    if (this.discoveryTimer > 0) {
      this.discoveryTimer -= dt;
      if (this.discoveryTimer <= 0) this.discoveryEl.classList.add('hidden');
    }
    if (this.dialogueTimer > 0) {
      this.dialogueTimer -= dt;
      if (this.dialogueTimer <= 0) this.dialogueEl.classList.add('hidden');
    }

    // Minimal HUD updates
    this.cityTitleGu.classList.toggle('hidden', !this.isDualLang());
    this.sublineEl.textContent = `${p.streetName || p.locationLabel} · ${p.timeStr} · ${p.weatherLabel}`;
    this.walletEl.textContent = `₹${p.rupees.toLocaleString('en-IN')}`;

    this.objectiveBox.classList.toggle('hidden', !p.hasActiveObjective);
    if (p.hasActiveObjective) {
      this.objectiveKicker.textContent = p.objectiveTitle || (this.isDualLang() ? 'CURRENT OBJECTIVE · વર્તમાન લક્ષ્ય' : 'CURRENT OBJECTIVE');
      this.objectiveText.textContent = p.objectiveDetail;
    }

    this.hpFill.style.width = `${Math.max(0, Math.min(100, p.health))}%`;
    this.staminaFill.style.width = `${Math.max(0, Math.min(100, p.stamina))}%`;

    if (p.interactionPrompt) {
      this.promptEl.textContent = p.interactionPrompt;
      this.promptEl.classList.remove('hidden');
    } else {
      this.promptEl.classList.add('hidden');
    }

    if (p.vehicleLabel) {
      this.vehicleCard.classList.remove('hidden');
      this.vehSpeedEl.textContent = String(Math.round(p.telemetry.speedKmh));
      this.vehGearEl.textContent = p.telemetry.gearLabel;
      this.vehNameEl.textContent = p.vehicleLabel;
      const sirenTxt = p.hasEmergencySiren ? (p.sirenOn ? ' · Siren ON' : ' · Siren [U]') : '';
      const tele = p.telemetry;
      this.vehFlagsEl.textContent = `${p.headlightsOn ? 'Lights ON' : 'Lights Off'}${sirenTxt}`;
      this.vehRpmFill.style.width = `${Math.round(Math.max(0, Math.min(1, tele.rpmNorm ?? 0)) * 100)}%`;
      const engineLabel = tele.engineOn === false ? 'Engine OFF · [I]' : 'Engine On';
      this.vehEngineState.textContent = tele.handbrake ? `${engineLabel} · HANDBRAKE` : engineLabel;
      const indicator = tele.indicator ?? 0;
      this.vehIndicators.textContent = tele.hazardOn ? '⚠ HAZARD'
        : indicator === 2 ? '⚠ HAZARD'
          : indicator === -1 ? '◀ LEFT'
            : indicator === 1 ? 'RIGHT ▶'
              : '—';
      this.vehCondition.textContent = `Engine ${Math.round(tele.engineCondition ?? 100)}% · Tyres ${Math.round(tele.tireCondition ?? 100)}%`;
      this.vehSurface.textContent = (tele.surface ?? 'asphalt').replace('-', ' ');
    } else {
      this.vehicleCard.classList.add('hidden');
    }

    if (this.debugVisible) {
      this.debugOverlay.innerHTML =
        `<strong>DEBUG [F3]</strong> | ${p.fps.toFixed(0)} FPS (${p.frameMs.toFixed(1)} ms) | ` +
        `Scale ${Math.round(p.renderScale * 100)}% | Preset ${p.preset} | ` +
        `Calls ${p.drawCalls} | Tris ${(p.triangles / 1000).toFixed(1)}k<br>` +
        `Pos (${p.coords.x.toFixed(1)}, ${p.coords.y.toFixed(1)}, ${p.coords.z.toFixed(1)}) | ` +
        `Sectors ${p.builtChunks}/${p.totalChunks} | Traffic ${p.trafficCount} | NPCs ${p.pedestrianCount}<br>` +
        `<span style="color:#f59e0b;">Dev GIS Comparison & GeoJSON Editor: Press [F4]</span>`;
    }
  }

  private refreshLangLabels(): void {
    this.menuLangBtn.textContent =
      this.settings.language === 'en_gu' ? 'Language: EN + ગુજરાતી' : 'Language: English';
    this.menuMuteBtn.textContent = this.settings.audio.master > 0.01 ? 'Audio: On' : 'Audio: Muted';
  }

  private filterPoiDropdown(): void {
    const q = this.mapSearchInput.value.trim().toLowerCase();
    const landmarksAsPois: PoiData[] = [
      {
        id: GANDHIGRAM_HOME.id,
        name: `🏠 ${GANDHIGRAM_HOME.name} (Gandhigram)`,
        category: 'home',
        x: GANDHIGRAM_HOME.roadEntryX,
        z: GANDHIGRAM_HOME.roadEntryZ,
      },
      ...RAJKOT_LANDMARKS.map((l) => ({
        id: l.id,
        name: `★ ${l.name}`,
        category: l.category,
        x: l.x,
        z: l.z,
      })),
    ];
    const combined = [...landmarksAsPois, ...this.pois];
    const list = combined.filter((p) => !q || p.name.toLowerCase().includes(q));
    this.mapSelect.innerHTML = '<option value="">Jump to Landmark...</option>';
    for (const poi of list.slice(0, 90)) {
      const opt = document.createElement('option');
      opt.value = poi.id;
      opt.textContent = poi.name;
      this.mapSelect.appendChild(opt);
    }
    if (this.activeSection === 'map') {
      this.renderMapLandmarksSidebar();
    }
  }

  private renderMapLandmarksSidebar(): void {
    const q = this.mapSearchInput.value.trim().toLowerCase();
    const el = this.mapLandmarkList;
    el.innerHTML = '';

    if (
      !q ||
      'home'.includes(q) ||
      'gandhigram'.includes(q) ||
      'shanti nivas'.includes(q)
    ) {
      const homeCard = document.createElement('button');
      homeCard.className = 'landmark-card discovered';
      homeCard.style.borderColor = 'rgba(102, 168, 140, 0.7)';
      homeCard.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:12px;color:#a7f3d0;">🏠 ${GANDHIGRAM_HOME.name}</strong>
          <span style="font-size:10px;font-weight:700;color:#66a88c;">GPS Home →</span>
        </div>
        <div style="font-size:11px;color:var(--amber);margin-top:2px;">${GANDHIGRAM_HOME.gujaratiName}</div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px;line-height:1.35;">Your permanent two-storey Gujarati bungalow & personal garage in Gandhigram.</div>
      `;
      homeCard.addEventListener('click', () => {
        this.cb.onNavigateHome?.();
      });
      el.appendChild(homeCard);
    }

    for (const lm of RAJKOT_LANDMARKS) {
      if (
        q &&
        !lm.name.toLowerCase().includes(q) &&
        !lm.gujaratiName.toLowerCase().includes(q) &&
        !lm.category.toLowerCase().includes(q)
      ) {
        continue;
      }
      const discovered = this.discoveredLandmarkIds.has(lm.id);
      const card = document.createElement('button');
      card.className = `landmark-card ${discovered ? 'discovered' : ''}`;
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <strong style="font-size:12px;color:#ffffff;">${lm.name}</strong>
          <span style="font-size:10px;font-weight:700;color:${discovered ? 'var(--teal)' : 'var(--text-muted)'};">
            ${discovered ? '✓ Found' : 'GPS →'}
          </span>
        </div>
        <div style="font-size:11px;color:var(--amber);margin-top:2px;">${lm.gujaratiName}</div>
        <div style="font-size:11px;color:var(--text-muted);margin-top:4px;line-height:1.35;">${lm.description}</div>
      `;
      card.addEventListener('click', () => {
        this.cb.onFocusLandmark({ id: lm.id, name: lm.name, category: lm.category, x: lm.x, z: lm.z });
      });
      el.appendChild(card);
    }

    const expBox = document.createElement('div');
    expBox.style.cssText = 'margin-top:6px;padding:10px;border-radius:7px;background:rgba(15,21,24,0.8);border:1px dashed rgba(231,175,93,0.3);font-size:11px;color:var(--text-muted);line-height:1.45;';
    expBox.innerHTML = `<strong style="color:var(--amber);display:block;margin-bottom:4px;">Future Expansion (Outside 10×10 km)</strong>` +
      OUT_OF_BOUNDS_LANDMARKS.map((o) => `<div>• <strong>${o.name}</strong> (${o.gujaratiName}): ${o.reason}</div>`).join('');
    el.appendChild(expBox);
  }

  private renderMapFilterBar(): void {
    const items: { key: keyof MapLayerFilters; label: string }[] = [
      { key: 'roads', label: 'Roads' },
      { key: 'streetNames', label: 'Street Names' },
      { key: 'landmarks', label: 'Landmarks' },
      { key: 'shops', label: 'Shops' },
      { key: 'vehicles', label: 'Vehicles' },
      { key: 'buildings', label: 'Buildings' },
    ];
    this.mapFilterBar.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.className = `map-filter-chip ${this.mapFilters[item.key] ? 'active' : ''}`;
      btn.textContent = item.label;
      btn.addEventListener('click', () => {
        this.mapFilters[item.key] = !this.mapFilters[item.key];
        btn.classList.toggle('active', this.mapFilters[item.key]);
        this.cb.onMapFiltersChanged({ ...this.mapFilters });
      });
      this.mapFilterBar.appendChild(btn);
    }
  }

  private renderMissionsList(): void {
    this.missionsList.innerHTML = '';
    for (const m of this.missions) {
      const card = document.createElement('div');
      card.className = `mission-card ${m.active ? 'filled' : ''}`;
      const statusText = m.completed
        ? 'Completed'
        : m.active
          ? `In Progress (${m.currentStage + 1}/${m.waypointsCount})`
          : 'Available';
      card.innerHTML = `
        <div>
          <div class="slot-head">
            <div class="slot-name">${m.title}</div>
            <div class="slot-tag">₹${m.rewardRupees}</div>
          </div>
          <div class="slot-meta" style="margin-top:6px;">${m.description}</div>
          <div class="slot-meta" style="margin-top:6px;color:${m.completed ? 'var(--teal)' : 'var(--amber)'};">
            Status: ${statusText} · ${m.waypointsCount} Stops
          </div>
        </div>
        <div class="slot-actions">
          ${m.active
            ? '<button class="ui-btn danger">Cancel Mission</button>'
            : `<button class="ui-btn amber">${m.completed ? 'Replay Mission' : 'Start Mission'}</button>`
          }
        </div>
      `;
      card.querySelector('button')!.addEventListener('click', () => {
        if (m.active) {
          this.cb.onCancelMission();
        } else {
          this.cb.onStartMission(m.id);
          this.closeAllModals(true);
        }
      });
      this.missionsList.appendChild(card);
    }
  }

  private renderCharacterControls(): void {
    const el = this.charControlsEl;
    el.innerHTML = '';

    // Presets
    const presetCard = document.createElement('div');
    presetCard.className = 'setting-row';
    presetCard.style.flexDirection = 'column';
    presetCard.style.alignItems = 'flex-start';
    presetCard.innerHTML = '<label>Style Presets</label><div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;"></div>';
    const pWrap = presetCard.querySelector('div')!;
    for (const preset of OUTFIT_PRESETS) {
      const b = document.createElement('button');
      b.className = `ui-btn ${outfitEquals(this.outfit, preset.colors) ? 'amber' : ''}`;
      b.style.padding = '5px 10px';
      b.style.fontSize = '12px';
      b.textContent = preset.name;
      b.addEventListener('click', () => {
        this.outfit = { ...preset.colors };
        this.charPreview?.setOutfit(this.outfit);
        this.cb.onOutfitChange(this.outfit);
        this.renderCharacterControls();
      });
      pWrap.appendChild(b);
    }
    el.appendChild(presetCard);

    // Garment toggles
    const toggleCard = document.createElement('div');
    toggleCard.className = 'setting-row';
    toggleCard.style.flexWrap = 'wrap';
    toggleCard.innerHTML = '<label>Garment Accents</label><div style="display:flex;gap:14px;flex-wrap:wrap;font-size:12px;"></div>';
    const tWrap = toggleCard.querySelector('div')!;
    const toggles: { key: 'contrastSleeves' | 'washedDenim' | 'contrastToes'; label: string }[] = [
      { key: 'contrastSleeves', label: 'Contrast Sleeves' },
      { key: 'washedDenim', label: 'Washed Denim' },
      { key: 'contrastToes', label: 'Contrast Toe Cap' },
    ];
    for (const tg of toggles) {
      const lbl = document.createElement('label');
      lbl.style.display = 'flex';
      lbl.style.alignItems = 'center';
      lbl.style.gap = '6px';
      lbl.style.cursor = 'pointer';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = this.outfit[tg.key];
      cb.addEventListener('change', () => {
        this.outfit = { ...this.outfit, [tg.key]: cb.checked };
        this.charPreview?.setOutfit(this.outfit);
        this.cb.onOutfitChange(this.outfit);
      });
      lbl.append(cb, document.createTextNode(tg.label));
      tWrap.appendChild(lbl);
    }
    el.appendChild(toggleCard);

    // 5 Swatch rows
    for (const slotDef of OUTFIT_SLOT_DEFS) {
      const card = document.createElement('div');
      card.className = 'setting-row';
      card.style.flexDirection = 'column';
      card.style.alignItems = 'flex-start';
      card.innerHTML = `<label>${slotDef.label} <small style="display:inline;margin-left:6px;">${slotDef.hint}</small></label><div class="swatch-row"></div>`;
      const row = card.querySelector('.swatch-row')!;
      for (const sw of slotDef.swatches) {
        const dot = document.createElement('button');
        dot.className = `swatch-dot ${this.outfit[slotDef.id] === sw.hex ? 'selected' : ''}`;
        dot.style.background = sw.hex;
        dot.title = sw.name;
        dot.addEventListener('click', () => {
          this.outfit = { ...this.outfit, [slotDef.id as OutfitSlot]: sw.hex };
          this.charPreview?.setOutfit(this.outfit);
          this.cb.onOutfitChange(this.outfit);
          this.renderCharacterControls();
        });
        row.appendChild(dot);
      }
      el.appendChild(card);
    }
  }

  private renderSettingsBody(): void {
    const body = this.settingsBody;
    body.innerHTML = '';

    if (this.settingsTab === 'graphics') {
      const g = this.settings.graphics;
      const grid = document.createElement('div');
      grid.className = 'settings-grid';

      // Preset pills
      const presetRow = this.makeSettingRow('Graphics Preset', 'Desktop and mobile device budgets');
      const sel = document.createElement('select');
      sel.className = 'ui-select';
      (['MOBILE_LOW', 'MOBILE_MEDIUM', 'MOBILE_HIGH', 'LOW', 'MEDIUM', 'HIGH', 'ULTRA'] as GraphicsQuality[]).forEach((q) => {
        const opt = document.createElement('option');
        opt.value = q;
        opt.textContent = q.replace('_', ' ');
        opt.selected = g.preset === q;
        sel.appendChild(opt);
      });
      sel.addEventListener('change', () => this.cb.onPresetSelected(sel.value as GraphicsQuality));
      presetRow.querySelector('.setting-control')!.appendChild(sel);
      grid.appendChild(presetRow);

      // Render scale
      grid.appendChild(this.makeSliderRow(
        'Resolution & Render Scale',
        `${Math.round(g.renderScale * 100)}% native pixel resolution`,
        0.65,
        1.25,
        0.05,
        g.renderScale,
        `${Math.round(g.renderScale * 100)}%`,
        (val) => {
          g.renderScale = val;
          g.adaptiveRes = false;
          this.cb.onSettingsChanged(this.settings);
        }
      ));

      // Fullscreen toggle
      const fsRow = this.makeSettingRow('Display Mode', document.fullscreenElement ? 'Fullscreen Active' : 'Windowed Mode');
      const fsBtn = document.createElement('button');
      fsBtn.className = 'ui-btn amber';
      fsBtn.textContent = document.fullscreenElement ? 'Exit Fullscreen' : 'Enter Fullscreen';
      fsBtn.addEventListener('click', () => {
        this.cb.onToggleFullscreen();
        setTimeout(() => this.renderSettingsBody(), 120);
      });
      fsRow.querySelector('.setting-control')!.appendChild(fsBtn);
      grid.appendChild(fsRow);

      // Shadow quality
      grid.appendChild(this.makeSelectRow(
        'Shadow Quality',
        'Sun & dynamic shadow map resolution',
        [
          { v: 'off', l: 'Off' },
          { v: 'low', l: 'Low (1024)' },
          { v: 'medium', l: 'Medium (2048)' },
          { v: 'high', l: 'High (3072)' },
        ],
        g.shadowQuality,
        (v) => { g.shadowQuality = v as ShadowQualityOption; this.cb.onSettingsChanged(this.settings); }
      ));

      // Texture quality
      grid.appendChild(this.makeSelectRow(
        'Texture Quality',
        'Filtering detail; mobile terrain uses 256/512px variants (reload after preset change)',
        [
          { v: 'low', l: 'Low (1x)' },
          { v: 'medium', l: 'Medium (2x)' },
          { v: 'high', l: 'High (4x)' },
          { v: 'ultra', l: 'Ultra (8x)' },
        ],
        g.textureQuality,
        (v) => { g.textureQuality = v as TextureQualityOption; this.cb.onSettingsChanged(this.settings); }
      ));

      // Anti-aliasing & Reflections & AO & Adaptive
      grid.appendChild(this.makeToggleRow('Anti-Aliasing (MSAA)', 'Smooth jagged building & vehicle edges', g.antiAliasing, (c) => {
        g.antiAliasing = c;
        this.cb.onSettingsChanged(this.settings);
      }));
      grid.appendChild(this.makeToggleRow('Reflections', 'Sky/wet-road IBL environment intensity', g.reflections, (c) => {
        g.reflections = c;
        this.cb.onSettingsChanged(this.settings);
      }));
      grid.appendChild(this.makeToggleRow('Ambient Occlusion (GTAO)', 'Contact darkening (heavier GPU load)', g.ambientOcclusion, (c) => {
        g.ambientOcclusion = c;
        this.cb.onSettingsChanged(this.settings);
      }));
      grid.appendChild(this.makeToggleRow('Adaptive Resolution', 'Auto-balance resolution toward the device FPS target', g.adaptiveRes, (c) => {
        g.adaptiveRes = c;
        this.cb.onSettingsChanged(this.settings);
      }));

      // Render Distance
      grid.appendChild(this.makeSliderRow(
        'Render Distance',
        '3D building & fog horizon distance',
        180,
        1600,
        20,
        g.renderDistance,
        `${Math.round(g.renderDistance)} m`,
        (val) => { g.renderDistance = val; this.cb.onSettingsChanged(this.settings); }
      ));

      // Traffic & Ped Density
      grid.appendChild(this.makeSelectRow(
        'Traffic Density',
        'Active AI cars, autos & buses around you',
        [{ v: 'low', l: 'Low' }, { v: 'medium', l: 'Medium' }, { v: 'high', l: 'High' }],
        g.trafficDensity,
        (v) => { g.trafficDensity = v as DensityOption; this.cb.onSettingsChanged(this.settings); }
      ));
      grid.appendChild(this.makeSelectRow(
        'Pedestrian Density',
        'Active rigged citizens walking on footpaths',
        [{ v: 'low', l: 'Low' }, { v: 'medium', l: 'Medium' }, { v: 'high', l: 'High' }],
        g.pedestrianDensity,
        (v) => { g.pedestrianDensity = v as DensityOption; this.cb.onSettingsChanged(this.settings); }
      ));

      // Environment Quick Controls (keeps gameplay HUD clutter-free)
      grid.appendChild(this.makeSelectRow(
        'Dynamic Weather',
        'Live Rajkot weather state',
        [{ v: 'auto', l: 'Dynamic Cycle' }, { v: 'clear', l: 'Clear Sun' }, { v: 'cloudy', l: 'Overcast' }, { v: 'rain', l: 'Monsoon Rain' }, { v: 'storm', l: 'Thunderstorm' }],
        'auto',
        (v) => this.cb.onSetWeather(v as WeatherType | 'auto')
      ));
      grid.appendChild(this.makeSliderRow(
        'Time of Day',
        'Preview morning, noon, sunset or night',
        0,
        23.5,
        0.5,
        10.5,
        'Cycle',
        (val) => this.cb.onSetTimeHours(val)
      ));

      body.appendChild(grid);
      return;
    }

    if (this.settingsTab === 'audio') {
      const a = this.settings.audio;
      const grid = document.createElement('div');
      grid.className = 'settings-grid';
      const channels: { key: keyof typeof a; title: string; sub: string }[] = [
        { key: 'master', title: 'Master Volume', sub: 'Overall Web Audio mix level' },
        { key: 'music', title: 'Music Volume', sub: 'Main menu ambient score' },
        { key: 'engines', title: 'Vehicle Sounds', sub: 'Engines, horns, tires & gears' },
        { key: 'crowd', title: 'Environmental & City', sub: 'Market chatter, footsteps, birds' },
        { key: 'weather', title: 'Weather & Thunder', sub: 'Monsoon rain & wind ambience' },
      ];
      for (const ch of channels) {
        grid.appendChild(this.makeSliderRow(
          ch.title,
          ch.sub,
          0,
          1,
          0.02,
          a[ch.key],
          `${Math.round(a[ch.key] * 100)}%`,
          (v) => {
            a[ch.key] = v;
            this.cb.onSettingsChanged(this.settings);
          }
        ));
      }
      body.appendChild(grid);
      return;
    }

    // Controls & Language Tab
    const c = this.settings.controls;
    const grid = document.createElement('div');
    grid.className = 'settings-grid';
    const m = this.settings.mobile;
    const customRow = this.makeSettingRow('Customize Mobile HUD', 'Drag buttons, resize icons, and test walking/driving layout');
    const customBtn = document.createElement('button');
    customBtn.id = 'btn-customize-hud';
    customBtn.className = 'ui-btn amber';
    customBtn.textContent = 'Customize Controls';
    customBtn.addEventListener('click', () => this.cb.onCustomizeMobileHud?.());
    customRow.querySelector('.setting-control')!.appendChild(customBtn);
    grid.appendChild(customRow);

    grid.appendChild(this.makeSliderRow('Touch Sensitivity', 'Drag camera rotation speed', 0.3, 3, 0.1,
      m.touchSensitivity, `${m.touchSensitivity.toFixed(1)}x`,
      v => { m.touchSensitivity = v; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeSliderRow('Joystick Sensitivity', 'Analog stick deflection multiplier', 0.5, 2, 0.05,
      m.joystickSensitivity, `${m.joystickSensitivity.toFixed(2)}x`,
      v => { m.joystickSensitivity = v; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeSliderRow('Joystick Size', 'Touch movement pad diameter', 96, 180, 4,
      m.joystickSize, `${m.joystickSize}px`,
      v => { m.joystickSize = v; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeSliderRow('Control Opacity', 'Touch button and stick visibility', 0.25, 1, 0.05,
      m.joystickOpacity, `${Math.round(m.joystickOpacity * 100)}%`,
      v => { m.joystickOpacity = v; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeSelectRow('Joystick Mode', 'Fixed anchor or follow touch thumb',
      [{ v: 'fixed', l: 'Fixed' }, { v: 'floating', l: 'Floating' }], m.joystickMode,
      v => { m.joystickMode = v === 'floating' ? 'floating' : 'fixed'; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeSelectRow('Steering Mode', 'Left/right arrows or interactive wheel',
      [{ v: 'buttons', l: 'Steer Buttons' }, { v: 'wheel', l: 'Steering Wheel' }], m.steeringMode,
      v => { m.steeringMode = v === 'wheel' ? 'wheel' : 'buttons'; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeSelectRow('Control Layout', 'Right-handed standard or Left-handed mirrored',
      [{ v: 'right', l: 'Right-Handed' }, { v: 'left', l: 'Left-Handed' }], m.handedness,
      v => { m.handedness = v === 'left' ? 'left' : 'right'; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeSelectRow('Mobile FPS Limit', '30 FPS reduces battery and heat load',
      [{ v: '30', l: '30 FPS' }, { v: '60', l: '60 FPS' }], String(m.fpsLimit),
      v => { m.fpsLimit = v === '60' ? 60 : 30; this.cb.onSettingsChanged(this.settings); }));
    grid.appendChild(this.makeToggleRow('Battery Saver', 'Mobile Low budget and 30 FPS cap on touch devices',
      m.batterySaver, v => { m.batterySaver = v; this.cb.onSettingsChanged(this.settings); }));

    const resetLayoutRow = this.makeSettingRow('Reset Mobile Layout', 'Restore default touch button positions and sizes');
    const resetLayoutBtn = document.createElement('button');
    resetLayoutBtn.className = 'ui-btn';
    resetLayoutBtn.textContent = 'Restore Default Layout';
    resetLayoutBtn.addEventListener('click', () => {
      this.settings.mobile = getDefaultMobileSettings();
      this.cb.onSettingsChanged(this.settings);
      this.renderSettingsBody();
      this.showToast('Mobile HUD layout restored to defaults');
    });
    resetLayoutRow.querySelector('.setting-control')!.appendChild(resetLayoutBtn);
    grid.appendChild(resetLayoutRow);

    grid.appendChild(this.makeSelectRow(
      'Interface Language',
      'English or bilingual English + ગુજરાતી labels',
      [{ v: 'en_gu', l: 'English + ગુજરાતી' }, { v: 'en', l: 'English Only' }],
      this.settings.language,
      (v) => {
        this.settings.language = v as GameLanguage;
        this.cb.onSettingsChanged(this.settings);
      }
    ));

    grid.appendChild(this.makeSliderRow(
      'Mouse / Look Sensitivity',
      'On-foot look rotation speed',
      0.3,
      2.5,
      0.1,
      c.mouseSensitivity,
      `${c.mouseSensitivity.toFixed(1)}x`,
      (v) => { c.mouseSensitivity = v; this.cb.onSettingsChanged(this.settings); }
    ));

    grid.appendChild(this.makeSliderRow(
      'Vehicle Camera Sensitivity',
      'Driving orbit & cockpit camera speed',
      0.3,
      2.5,
      0.1,
      c.cameraSensitivity,
      `${c.cameraSensitivity.toFixed(1)}x`,
      (v) => { c.cameraSensitivity = v; this.cb.onSettingsChanged(this.settings); }
    ));

    grid.appendChild(this.makeSliderRow(
      'Camera Shake',
      'Collision and rough-road camera movement while driving',
      0,
      1,
      0.1,
      c.cameraShake ?? 0.5,
      `${Math.round((c.cameraShake ?? 0.5) * 100)}%`,
      (v) => { c.cameraShake = v; this.cb.onSettingsChanged(this.settings); }
    ));

    grid.appendChild(this.makeToggleRow('Speed-Based Driving FOV', 'Widen the driving view at speed', c.speedBasedFov, (chk) => {
      c.speedBasedFov = chk;
      this.cb.onSettingsChanged(this.settings);
    }));
    grid.appendChild(this.makeSliderRow(
      'Touch Steering Sensitivity', 'Response of steering pads and the touch wheel',
      0.5, 1.5, 0.1, c.steeringSensitivity, `${c.steeringSensitivity.toFixed(1)}x`,
      (v) => { c.steeringSensitivity = v; this.cb.onSettingsChanged(this.settings); }
    ));
    grid.appendChild(this.makeToggleRow('Invert Mouse Y-Axis', 'Flip vertical camera pitch', c.invertMouseY, (chk) => {
      c.invertMouseY = chk;
      this.cb.onSettingsChanged(this.settings);
    }));

    const pads = typeof navigator.getGamepads === 'function'
      ? Array.from(navigator.getGamepads() ?? []).filter(Boolean)
      : [];
    const padStatus = pads.length > 0 && pads[0]
      ? `Connected: ${pads[0].id.slice(0, 34)}`
      : 'No controller detected (plug in Xbox/PS pad)';
    grid.appendChild(this.makeToggleRow('Controller / Gamepad Support', padStatus, c.controllerEnabled, (chk) => {
      c.controllerEnabled = chk;
      this.cb.onSettingsChanged(this.settings);
    }));

    body.appendChild(grid);

    // Key Bindings table
    const kbHead = document.createElement('div');
    kbHead.style.cssText = 'display:flex;justify-content:space-between;align-items:center;margin:18px 0 10px;';
    kbHead.innerHTML = `<strong style="font-size:14px;">Key Bindings <span style="color:var(--text-muted);font-weight:400;font-size:12px;">Click any key to rebind · ESC cancels</span></strong>`;
    const resetKb = document.createElement('button');
    resetKb.className = 'ui-btn';
    resetKb.textContent = 'Reset Default Keys';
    resetKb.addEventListener('click', () => {
      this.settings.controls.bindings = { ...DEFAULT_KEY_BINDINGS };
      this.cb.onSettingsChanged(this.settings);
      this.renderSettingsBody();
    });
    kbHead.appendChild(resetKb);
    body.appendChild(kbHead);

    const kbGrid = document.createElement('div');
    kbGrid.className = 'settings-grid';
    (Object.keys(DEFAULT_KEY_BINDINGS) as BindableAction[]).forEach((action) => {
      const lbl = ACTION_LABELS[action];
      const row = this.makeSettingRow(lbl.en, this.isDualLang() ? lbl.gu : action);
      const btn = document.createElement('button');
      const isListening = this.listeningAction === action;
      btn.className = `keybind-btn ${isListening ? 'listening' : ''}`;
      btn.textContent = isListening ? 'PRESS KEY...' : formatKeyCode(c.bindings[action]);
      btn.addEventListener('click', () => {
        this.listeningAction = action;
        this.renderSettingsBody();
      });
      row.querySelector('.setting-control')!.appendChild(btn);
      kbGrid.appendChild(row);
    });
    body.appendChild(kbGrid);
  }

  private renderSavesList(): void {
    const list = this.savesList;
    list.innerHTML = '';

    for (const slot of this.saveSlots) {
      const card = document.createElement('div');
      card.className = `slot-card ${slot.data ? 'filled' : ''}`;
      const d = slot.data;
      const metaHtml = d
        ? `<div><strong>Location:</strong> ${d.locationName || 'Rajkot City'}</div>
           <div><strong>Saved:</strong> ${new Date(d.savedAt).toLocaleString()}</div>
           <div><strong>Cash:</strong> ₹${d.rupees} · <strong>Missions:</strong> ${d.completedMissions.length} done</div>`
        : '<div>Empty save slot</div>';

      card.innerHTML = `
        <div>
          <div class="slot-head">
            <div class="slot-name">${slot.label}</div>
            <div class="slot-tag">${slot.isAutosave ? 'AUTO' : d ? 'SAVED' : 'EMPTY'}</div>
          </div>
          <div class="slot-meta" style="margin-top:8px;">${metaHtml}</div>
        </div>
        <div class="slot-actions"></div>
      `;
      const actions = card.querySelector('.slot-actions')!;

      if (this.savesMode === 'save') {
        if (!slot.isAutosave) {
          const saveBtn = document.createElement('button');
          saveBtn.className = 'ui-btn amber';
          saveBtn.textContent = d ? 'Overwrite' : 'Save Here';
          saveBtn.addEventListener('click', () => {
            if (d) {
              this.askConfirm(`Overwrite ${slot.label} (${d.locationName || 'Rajkot'})?`, () => this.cb.onSaveSlot(slot.slotId));
            } else {
              this.cb.onSaveSlot(slot.slotId);
            }
          });
          actions.appendChild(saveBtn);
        } else {
          const autoNote = document.createElement('span');
          autoNote.style.cssText = 'font-size:11px;color:var(--text-muted);align-self:center;';
          autoNote.textContent = 'Updated automatically every 30s';
          actions.appendChild(autoNote);
        }
      } else {
        const loadBtn = document.createElement('button');
        loadBtn.className = 'ui-btn amber';
        loadBtn.textContent = 'Load Slot';
        loadBtn.disabled = !d;
        loadBtn.addEventListener('click', () => this.cb.onLoadSlot(slot.slotId));
        actions.appendChild(loadBtn);
      }

      if (d) {
        const delBtn = document.createElement('button');
        delBtn.className = 'ui-btn danger';
        delBtn.textContent = 'Delete';
        delBtn.addEventListener('click', () => {
          this.askConfirm(`Permanently delete ${slot.label}?`, () => this.cb.onDeleteSlot(slot.slotId));
        });
        actions.appendChild(delBtn);
      }
      list.appendChild(card);
    }
  }

  private askConfirm(msg: string, onOk: () => void): void {
    this.confirmMessage.textContent = msg;
    this.confirmAction = onOk;
    this.confirmScreen.classList.remove('hidden');
  }

  private closeConfirm(): void {
    this.confirmAction = null;
    this.confirmScreen.classList.add('hidden');
  }

  private makeSettingRow(label: string, sub: string): HTMLElement {
    const row = document.createElement('div');
    row.className = 'setting-row';
    row.innerHTML = `<div><label>${label}</label><small>${sub}</small></div><div class="setting-control"></div>`;
    return row;
  }

  private makeToggleRow(label: string, sub: string, checked: boolean, onChange: (v: boolean) => void): HTMLElement {
    const row = this.makeSettingRow(label, sub);
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = checked;
    cb.style.width = '18px';
    cb.style.height = '18px';
    cb.style.accentColor = '#e7af5d';
    cb.addEventListener('change', () => onChange(cb.checked));
    row.querySelector('.setting-control')!.appendChild(cb);
    return row;
  }

  private makeSelectRow(
    label: string,
    sub: string,
    options: { v: string; l: string }[],
    value: string,
    onChange: (v: string) => void
  ): HTMLElement {
    const row = this.makeSettingRow(label, sub);
    const sel = document.createElement('select');
    sel.className = 'ui-select';
    for (const o of options) {
      const opt = document.createElement('option');
      opt.value = o.v;
      opt.textContent = o.l;
      opt.selected = o.v === value;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => onChange(sel.value));
    row.querySelector('.setting-control')!.appendChild(sel);
    return row;
  }

  private makeSliderRow(
    label: string,
    sub: string,
    min: number,
    max: number,
    step: number,
    value: number,
    displayText: string,
    onChange: (v: number) => void
  ): HTMLElement {
    const row = this.makeSettingRow(label, sub);
    const ctrl = row.querySelector('.setting-control')!;
    const input = document.createElement('input');
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    const badge = document.createElement('span');
    badge.style.cssText = 'min-width:44px;text-align:right;font-family:var(--font-mono);font-size:12px;color:var(--amber);';
    badge.textContent = displayText;
    input.addEventListener('input', () => {
      const n = Number(input.value);
      onChange(n);
      if (displayText.endsWith('%')) badge.textContent = `${Math.round((max <= 1.5 && min >= 0 ? n : n) * (max <= 1.25 ? 100 : 1))}%`;
      else if (displayText.endsWith('m')) badge.textContent = `${Math.round(n)} m`;
      else if (displayText.endsWith('x')) badge.textContent = `${n.toFixed(1)}x`;
      else badge.textContent = `${Math.floor(n).toString().padStart(2, '0')}:${n % 1 >= 0.5 ? '30' : '00'}`;
    });
    ctrl.append(input, badge);
    return row;
  }
}
