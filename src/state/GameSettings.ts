import type { GraphicsQuality } from '../graphics/GraphicsConfig';
import { QUALITY_PRESETS } from '../graphics/GraphicsConfig';
import { isMobileDevice } from '../mobile/MobileInput';

export type ShadowQualityOption = 'off' | 'low' | 'medium' | 'high';
export type TextureQualityOption = 'low' | 'medium' | 'high' | 'ultra';
export type DensityOption = 'low' | 'medium' | 'high';
export type GameLanguage = 'en' | 'en_gu';

export type BindableAction =
  | 'forward'
  | 'backward'
  | 'left'
  | 'right'
  | 'sprint'
  | 'crouch'
  | 'jump'
  | 'interact'
  | 'shop'
  | 'talk'
  | 'horn'
  | 'camera'
  | 'engine'
  | 'headlights'
  | 'hazard'
  | 'map'
  | 'missions'
  | 'wardrobe'
  | 'phone'
  | 'service'
  | 'debug';

export type KeyBindings = Record<BindableAction, string>;

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  forward: 'KeyW',
  backward: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  sprint: 'ShiftLeft',
  crouch: 'KeyX',
  jump: 'Space',
  interact: 'KeyF',
  shop: 'KeyB',
  talk: 'KeyQ',
  horn: 'KeyH',
  camera: 'KeyV',
  engine: 'KeyI',
  headlights: 'KeyL',
  hazard: 'KeyZ',
  map: 'KeyM',
  missions: 'KeyJ',
  wardrobe: 'KeyK',
  phone: 'KeyP',
  service: 'KeyE',
  debug: 'F3',
};

export const ACTION_LABELS: Record<BindableAction, { en: string; gu: string }> = {
  forward: { en: 'Move / Accelerate', gu: 'આગળ / એક્સિલરેટ' },
  backward: { en: 'Back / Brake / Reverse', gu: 'પાછળ / બ્રેક / રિવર્સ' },
  left: { en: 'Steer / Strafe Left', gu: 'ડાબી બાજુ' },
  right: { en: 'Steer / Strafe Right', gu: 'જમણી બાજુ' },
  sprint: { en: 'Sprint', gu: 'દોડવું' },
  crouch: { en: 'Crouch', gu: 'બેસવું (ક્રાઉચ)' },
  jump: { en: 'Jump / Handbrake', gu: 'કૂદવું / હેન્ડબ્રેક' },
  interact: { en: 'Enter / Exit Vehicle', gu: 'વાહનમાં બેસો / ઉતરો' },
  shop: { en: 'Open Shop / Stalls', gu: 'દુકાન ખોલો' },
  talk: { en: 'Greet / Talk NPC', gu: 'વાતચીત કરો' },
  horn: { en: 'Vehicle Horn', gu: 'હોર્ન વગાડો' },
  camera: { en: 'Switch Camera (1st/3rd)', gu: 'કેમેરા બદલો' },
  engine: { en: 'Start / Stop Engine', gu: 'એન્જિન ચાલુ / બંધ' },
  headlights: { en: 'Toggle Headlights', gu: 'હેડલાઇટ ચાલુ / બંધ' },
  hazard: { en: 'Hazard Indicators', gu: 'હેઝાર્ડ લાઇટ' },
  map: { en: 'Full City Map', gu: 'શહેરનો નકશો' },
  missions: { en: 'Missions Journal', gu: 'મિશન યાદી' },
  wardrobe: { en: 'Character & Outfit', gu: 'પાત્ર અને પોશાક' },
  phone: { en: 'Smartphone · Jobs & Wallet', gu: 'સ્માર્ટફોન · કામ અને વોલેટ' },
  service: { en: 'Repair / Wash', gu: 'સમારકામ / ધોવા' },
  debug: { en: 'Developer Debug HUD', gu: 'ડેવલપર માહિતી' },
};

export interface GraphicsSettingsState {
  preset: GraphicsQuality;
  renderScale: number;
  adaptiveRes: boolean;
  shadowQuality: ShadowQualityOption;
  textureQuality: TextureQualityOption;
  antiAliasing: boolean;
  renderDistance: number;
  reflections: boolean;
  ambientOcclusion: boolean;
  trafficDensity: DensityOption;
  pedestrianDensity: DensityOption;
}

export interface AudioSettingsState {
  master: number;
  music: number;
  engines: number;
  crowd: number;
  weather: number;
}

export interface ControlsSettingsState {
  bindings: KeyBindings;
  mouseSensitivity: number;
  cameraSensitivity: number;
  cameraShake: number;
  speedBasedFov: boolean;
  steeringSensitivity: number;
  invertMouseY: boolean;
  controllerEnabled: boolean;
}

export interface PersistedGameSettings {
  version: 2;
  language: GameLanguage;
  graphics: GraphicsSettingsState;
  audio: AudioSettingsState;
  controls: ControlsSettingsState;
  mobile: MobileSettings;
}

export type JoystickMode = 'fixed' | 'floating';
export type SteeringMode = 'buttons' | 'wheel';
export type HandednessMode = 'right' | 'left';

export interface MobileControlTransform {
  dx: number;
  dy: number;
  scale: number;
}

export interface MobileSettings {
  touchSensitivity: number;
  joystickSensitivity: number;
  joystickSize: number;
  joystickOpacity: number;
  joystickMode: JoystickMode;
  steeringMode: SteeringMode;
  handedness: HandednessMode;
  fpsLimit: 30 | 60;
  batterySaver: boolean;
  customLayout: Record<string, MobileControlTransform>;
}

export function getDefaultMobileSettings(): MobileSettings {
  return {
    touchSensitivity: 1.2,
    joystickSensitivity: 1.15,
    joystickSize: 128,
    joystickOpacity: 0.72,
    joystickMode: 'fixed',
    steeringMode: 'buttons',
    handedness: 'right',
    fpsLimit: 30,
    batterySaver: false,
    customLayout: {},
  };
}

const SETTINGS_KEY = 'rajkot_game_settings_v2';

export function presetToGraphicsDefaults(preset: GraphicsQuality): GraphicsSettingsState {
  if (preset.startsWith('MOBILE_')) {
    const high = preset === 'MOBILE_HIGH';
    return {
      preset, renderScale: 1, adaptiveRes: true, shadowQuality: high ? 'low' : 'off',
      textureQuality: high ? 'medium' : 'low', antiAliasing: false,
      renderDistance: QUALITY_PRESETS[preset].districtViewDistance,
      reflections: false, ambientOcclusion: false, trafficDensity: 'low', pedestrianDensity: 'low',
    };
  }
  switch (preset) {
    case 'LOW':
      return {
        preset: 'LOW',
        renderScale: 0.8,
        adaptiveRes: true,
        shadowQuality: 'off',
        textureQuality: 'low',
        antiAliasing: false,
        renderDistance: 200,
        reflections: false,
        ambientOcclusion: false,
        trafficDensity: 'low',
        pedestrianDensity: 'low',
      };
    case 'MEDIUM':
      return {
        preset: 'MEDIUM',
        renderScale: 1.0,
        adaptiveRes: true,
        shadowQuality: 'low',
        textureQuality: 'medium',
        antiAliasing: false,
        renderDistance: 270,
        reflections: true,
        ambientOcclusion: false,
        trafficDensity: 'medium',
        pedestrianDensity: 'medium',
      };
    case 'ULTRA':
      return {
        preset: 'ULTRA',
        renderScale: 1.15,
        adaptiveRes: false,
        shadowQuality: 'high',
        textureQuality: 'ultra',
        antiAliasing: true,
        renderDistance: 440,
        reflections: true,
        ambientOcclusion: true,
        trafficDensity: 'high',
        pedestrianDensity: 'high',
      };
    case 'HIGH':
    default:
      return {
        preset: 'HIGH',
        renderScale: 1.0,
        adaptiveRes: true,
        shadowQuality: 'medium',
        textureQuality: 'high',
        antiAliasing: true,
        renderDistance: 340,
        reflections: true,
        ambientOcclusion: false,
        trafficDensity: 'high',
        pedestrianDensity: 'high',
      };
  }
}

export function getDefaultGameSettings(): PersistedGameSettings {
  return {
    version: 2,
    language: 'en_gu',
    graphics: presetToGraphicsDefaults(isMobileDevice() ? 'MOBILE_LOW' : 'HIGH'),
    mobile: getDefaultMobileSettings(),
    audio: {
      master: 0.72,
      music: 0.52,
      engines: 0.85,
      crowd: 0.75,
      weather: 0.8,
    },
    controls: {
      bindings: { ...DEFAULT_KEY_BINDINGS },
      mouseSensitivity: 1.0,
      cameraSensitivity: 1.0,
      cameraShake: 0.5,
      speedBasedFov: true,
      steeringSensitivity: 1,
      invertMouseY: false,
      controllerEnabled: true,
    },
  };
}

export function loadGameSettings(): PersistedGameSettings {
  const def = getDefaultGameSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return def;
    const parsed = JSON.parse(raw) as Partial<PersistedGameSettings>;
    // Existing phone installations predate touch settings and saved the desktop HIGH default.
    // Migrate graphics once, leaving saves, audio and remapped controls untouched.
    const graphics = !parsed.mobile && isMobileDevice()
      ? def.graphics
      : { ...def.graphics, ...(parsed.graphics ?? {}),
        preset: parsed.graphics?.preset && parsed.graphics.preset in QUALITY_PRESETS ? parsed.graphics.preset : def.graphics.preset };
    return {
      version: 2,
      language: parsed.language === 'en' ? 'en' : 'en_gu',
      graphics,
      mobile: {
        touchSensitivity: Math.max(0.3, Math.min(3, Number(parsed.mobile?.touchSensitivity) || def.mobile.touchSensitivity)),
        joystickSensitivity: Math.max(0.5, Math.min(2, Number(parsed.mobile?.joystickSensitivity) || def.mobile.joystickSensitivity)),
        joystickSize: Math.max(96, Math.min(180, Number(parsed.mobile?.joystickSize) || def.mobile.joystickSize)),
        joystickOpacity: Math.max(0.25, Math.min(1, Number(parsed.mobile?.joystickOpacity) || def.mobile.joystickOpacity)),
        joystickMode: parsed.mobile?.joystickMode === 'floating' ? 'floating' : 'fixed',
        steeringMode: parsed.mobile?.steeringMode === 'wheel' ? 'wheel' : 'buttons',
        handedness: parsed.mobile?.handedness === 'left' ? 'left' : 'right',
        fpsLimit: parsed.mobile?.fpsLimit === 60 ? 60 : 30,
        batterySaver: parsed.mobile?.batterySaver === true,
        customLayout: sanitizeCustomLayout(parsed.mobile?.customLayout),
      },
      audio: { ...def.audio, ...(parsed.audio ?? {}) },
      controls: {
        ...def.controls,
        ...(parsed.controls ?? {}),
        cameraShake: Number.isFinite(parsed.controls?.cameraShake)
          ? Math.max(0, Math.min(1, Number(parsed.controls?.cameraShake))) : def.controls.cameraShake,
        steeringSensitivity: Number.isFinite(parsed.controls?.steeringSensitivity)
          ? Math.max(0.5, Math.min(1.5, Number(parsed.controls?.steeringSensitivity))) : 1,
        speedBasedFov: parsed.controls?.speedBasedFov !== false,
        bindings: {
          ...def.controls.bindings,
          ...(parsed.controls?.bindings ?? {}),
        },
      },
    };
  } catch {
    return def;
  }
}

function sanitizeCustomLayout(raw: unknown): Record<string, MobileControlTransform> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, MobileControlTransform> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!val || typeof val !== 'object') continue;
    const rec = val as Partial<MobileControlTransform>;
    const dx = Number.isFinite(rec.dx) ? Math.max(-420, Math.min(420, Number(rec.dx))) : 0;
    const dy = Number.isFinite(rec.dy) ? Math.max(-280, Math.min(280, Number(rec.dy))) : 0;
    const scale = Number.isFinite(rec.scale) ? Math.max(0.65, Math.min(1.6, Number(rec.scale))) : 1;
    out[key] = { dx, dy, scale };
  }
  return out;
}

export function saveGameSettings(settings: PersistedGameSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function formatKeyCode(code: string): string {
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
  if (code === 'Space') return 'SPACE';
  if (code === 'ArrowUp') return 'UP';
  if (code === 'ArrowDown') return 'DOWN';
  if (code === 'ArrowLeft') return 'LEFT';
  if (code === 'ArrowRight') return 'RIGHT';
  return code.toUpperCase();
}
