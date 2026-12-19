import { resetTouchInput, touchInput } from './MobileInput';
import { getDefaultMobileSettings, type MobileControlTransform, type MobileSettings } from '../state/GameSettings';

export interface MobileContextState {
  nearVehicle: boolean;
  nearShop: boolean;
  nearNpc: boolean;
  nearHome?: boolean;
  hasSiren: boolean;
  sirenOn: boolean;
  crouched: boolean;
  sprinting: boolean;
  speedKmh?: number;
  gear?: string;
}

interface ActivePointer {
  role: string;
  el: HTMLElement;
  x: number;
  y: number;
  startX: number;
  startY: number;
  wheelAngle: number;
}

const ICONS = {
  pause: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1.4"/><rect x="14" y="5" width="4" height="14" rx="1.4"/></svg>`,
  phone: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2.8" width="10" height="18.4" rx="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M10.5 5.2h3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="18.4" r="1" fill="currentColor"/></svg>`,
  camera: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h2.2l1.3-1.8a1.5 1.5 0 0 1 1.2-.6h1.6a1.5 1.5 0 0 1 1.2.6L15.3 6h2.2A2.5 2.5 0 0 1 20 8.5v8A2.5 2.5 0 0 1 17.5 19h-11A2.5 2.5 0 0 1 4 16.5v-8Z" fill="none" stroke="currentColor" stroke-width="1.9"/><circle cx="12" cy="12.5" r="3.4" fill="none" stroke="currentColor" stroke-width="1.9"/></svg>`,
  jump: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5 6.5 10.5h3.5V16h4v-5.5h3.5L12 4.5Z"/><path d="M5.5 19.5c3.8-1.4 9.2-1.4 13 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`,
  sprint: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 3.5 6 13.5h5.2L9.8 20.5l8.2-10.5h-5.3l.8-6.5Z"/></svg>`,
  crouch: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="13" cy="6.2" r="2.2"/><path d="M7.5 19h4.2l1.8-4.5 3.8 1.5v3h2.2v-4.2l-4.4-2 1.2-3.1-3.8-1.4-3.3 4.5-2.6 1.5V19Z"/></svg>`,
  enterCar: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 13.5 6.3 8.4A2.2 2.2 0 0 1 8.4 7h7.2a2.2 2.2 0 0 1 2.1 1.4l1.8 5.1v4a1 1 0 0 1-1 1h-1.2a1 1 0 0 1-1-1V16H7.7v1.5a1 1 0 0 1-1 1H5.5a1 1 0 0 1-1-1v-4Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="7.8" cy="13.2" r="1.2"/><circle cx="16.2" cy="13.2" r="1.2"/></svg>`,
  exitCar: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5H5.8A1.8 1.8 0 0 0 4 6.8v10.4A1.8 1.8 0 0 0 5.8 19H9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M13 8.5 18 12l-5 3.5v-2.3H8.5v-2.4H13V8.5Z"/></svg>`,
  shop: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 9.5 6 5h12l1.5 4.5a2.3 2.3 0 0 1-2.2 2.5 2.3 2.3 0 0 1-2.3-2 2.3 2.3 0 0 1-2.3 2 2.3 2.3 0 0 1-2.3-2 2.3 2.3 0 0 1-2.3 2A2.3 2.3 0 0 1 4.5 9.5Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M6.2 12v7h11.6v-7" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`,
  talk: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6A2.5 2.5 0 0 1 16.5 15H11l-4 3.5V15H7.5A2.5 2.5 0 0 1 5 12.5v-6Z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><circle cx="9.2" cy="9.5" r="1"/><circle cx="12" cy="9.5" r="1"/><circle cx="14.8" cy="9.5" r="1"/></svg>`,
  steerLeft: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.8 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  steerRight: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9.2 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  wheel: `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="24" fill="none" stroke="currentColor" stroke-width="6"/><circle cx="32" cy="32" r="6" fill="none" stroke="currentColor" stroke-width="3.5"/><path d="M10 30h16m12 0h16M32 38v18" stroke="currentColor" stroke-width="5" stroke-linecap="round"/></svg>`,
  gas: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 18.5 9.2 5.8a1.5 1.5 0 0 1 1.5-1.3h2.6a1.5 1.5 0 0 1 1.5 1.3l1.7 12.7a1.2 1.2 0 0 1-1.2 1.4H8.7a1.2 1.2 0 0 1-1.2-1.4Z" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M9.5 10h5m-5.4 3.5h5.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`,
  brake: `<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M9.5 12h5" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  reverse: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 8H5.5v3.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M6 10.5A6.5 6.5 0 1 1 7.6 17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><text x="12" y="14.5" text-anchor="middle" font-size="7.2" font-weight="800" fill="currentColor">R</text></svg>`,
  handbrake: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M4.2 7.8A9.8 9.8 0 0 0 4.2 16.2M19.8 7.8a9.8 9.8 0 0 1 0 8.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><text x="12" y="14.8" text-anchor="middle" font-size="8" font-weight="800" fill="currentColor">P</text></svg>`,
  horn: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10.5h3.5l5.5-4v11l-5.5-4H5v-3Z" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"/><path d="M16.5 9.2a4 4 0 0 1 0 5.6m2.2-7.8a7 7 0 0 1 0 10" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`,
  siren: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 15.5v-3.8a4 4 0 0 1 8 0v3.8H8Z" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M6.2 18h11.6M12 3.5v2M5.5 6.8l1.5 1.4M18.5 6.8 17 8.2" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`,
  drag: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16M9 7l3-3 3 3M9 17l3 3 3-3M7 9l-3 3 3 3M17 9l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
};

const WIDGET_LABELS: Record<string, string> = {
  stick: 'Joystick',
  wheel: 'Steering Wheel',
  steer: 'Steering Pads',
  jump: 'Jump',
  sprint: 'Sprint',
  crouch: 'Crouch',
  enter: 'Vehicle Enter/Exit',
  world: 'Interact',
  camera: 'Camera',
  pause: 'Pause',
  phone: 'Smartphone',
  gas: 'Accelerator',
  brake: 'Brake',
  reverse: 'Reverse',
  handbrake: 'Handbrake',
  horn: 'Horn',
  siren: 'Siren',
  engine: 'Engine Start/Stop',
  headlights: 'Headlights',
  hazard: 'Hazard Lights',
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function cloneSettings(s: MobileSettings): MobileSettings {
  const copyLayout: Record<string, MobileControlTransform> = {};
  for (const [k, v] of Object.entries(s.customLayout || {})) {
    copyLayout[k] = { dx: v.dx, dy: v.dy, scale: v.scale };
  }
  return { ...s, customLayout: copyLayout };
}

export class MobileControls {
  private root = document.createElement('div');
  private stick!: HTMLElement;
  private knob!: HTMLElement;
  private wheelEl!: HTMLElement;
  private enterBtn!: HTMLButtonElement;
  private worldBtn!: HTMLButtonElement;
  private crouchBtn!: HTMLButtonElement;
  private sprintBtn!: HTMLButtonElement;
  private sirenBtn!: HTMLButtonElement;
  private editorBar!: HTMLElement;
  private editorSelectedLabel!: HTMLElement;
  private editorScaleInput!: HTMLInputElement;
  private editorScaleValue!: HTMLElement;
  private editorOpacityInput!: HTMLInputElement;
  private editorSensInput!: HTMLInputElement;
  private editorPanelExpanded = true;
  private editorControlsPanel!: HTMLElement;

  private pointers = new Map<number, ActivePointer>();
  private actionPointers = new Map<number, HTMLElement>();
  private enabled = false;
  private driving = false;
  private customizing = false;
  private editorPreviewDriving = false;
  private selectedWidget = 'stick';
  private dragState: { pointerId: number; key: string; startX: number; startY: number; origDx: number; origDy: number } | null = null;
  private draftSettings: MobileSettings | null = null;

  private ctx: MobileContextState = {
    nearVehicle: false,
    nearShop: false,
    nearNpc: false,
    hasSiren: false,
    sirenOn: false,
    crouched: false,
    sprinting: false,
  };

  private settings: MobileSettings;
  private wheelSteerAngle = 0;

  constructor(
    settings: MobileSettings,
    private action: (name: string) => void,
    private look: (dx: number, dy: number) => void,
    private onSaveSettings?: (next: MobileSettings) => void,
    private onCustomizerVisibility?: (open: boolean) => void
  ) {
    this.settings = cloneSettings(settings);
    this.root.id = 'mobile-controls';
    this.root.innerHTML = `
      <div class="touch-look" data-touch="look" aria-label="Drag to look"></div>

      <div class="mc-top-right">
        <button type="button" class="mc-btn mc-btn-sm" data-action="camera" data-widget="camera" aria-label="Switch camera">${ICONS.camera}</button>
        <button type="button" class="mc-btn mc-btn-sm" data-action="phone" data-widget="phone" aria-label="Smartphone">${ICONS.phone}</button>
        <button type="button" class="mc-btn mc-btn-sm" data-action="pause" data-widget="pause" aria-label="Pause">${ICONS.pause}</button>
      </div>

      <div class="mc-stick-zone walking-only" data-touch="stick-zone">
        <div id="touch-stick" data-touch="stick" data-widget="stick" aria-label="Movement joystick">
          <span class="mc-stick-knob"></span>
        </div>
      </div>

      <div class="mc-steer-cluster driving-only steering-buttons-only" data-widget="steer">
        <button type="button" class="mc-btn mc-btn-lg mc-steer-btn" data-touch="left" aria-label="Steer left">${ICONS.steerLeft}</button>
        <button type="button" class="mc-btn mc-btn-lg mc-steer-btn" data-touch="right" aria-label="Steer right">${ICONS.steerRight}</button>
      </div>

      <div class="mc-wheel-wrap driving-only steering-wheel-only" data-touch="wheel" data-widget="wheel" aria-label="Steering wheel">
        <div class="mc-wheel-disc">${ICONS.wheel}</div>
      </div>

      <div class="mc-right-center">
        <button type="button" class="mc-btn mc-btn-md mc-context-btn walking-only mc-context-hidden" data-action="interact-world" data-widget="world" aria-label="Interact">
          <span class="mc-icon-slot">${ICONS.talk}</span>
        </button>
        <button type="button" id="touch-enter" class="mc-btn mc-btn-md mc-context-btn mc-accent-btn mc-context-hidden" data-action="interact" data-widget="enter" aria-label="Enter or exit vehicle">
          <span class="mc-icon-slot">${ICONS.enterCar}</span>
        </button>
        <button type="button" class="mc-btn mc-btn-md driving-only" data-action="horn" data-widget="horn" aria-label="Horn">${ICONS.horn}</button>
        <button type="button" class="mc-btn mc-btn-sm mc-btn-text driving-only" data-action="engine" data-widget="engine" aria-label="Start or stop engine">IGN</button>
        <button type="button" class="mc-btn mc-btn-sm mc-btn-text driving-only" data-action="headlights" data-widget="headlights" aria-label="Toggle headlights">LGT</button>
        <button type="button" class="mc-btn mc-btn-sm mc-btn-text driving-only" data-action="hazard" data-widget="hazard" aria-label="Toggle hazard indicators">HZD</button>
        <button type="button" class="mc-btn mc-btn-md driving-only mc-context-btn mc-context-hidden" data-action="siren" data-widget="siren" aria-label="Emergency siren">${ICONS.siren}</button>
      </div>

      <div class="mc-bottom-right-walk walking-only">
        <button type="button" class="mc-btn mc-btn-md mc-btn-sprint" data-touch="sprint" data-widget="sprint" aria-label="Sprint">${ICONS.sprint}</button>
        <button type="button" class="mc-btn mc-btn-md mc-btn-crouch" data-action="crouch" data-widget="crouch" aria-label="Crouch">${ICONS.crouch}</button>
        <button type="button" class="mc-btn mc-btn-xl mc-btn-jump" data-action="jump" data-widget="jump" aria-label="Jump">${ICONS.jump}</button>
      </div>

      <div class="mc-bottom-right-drive driving-only">
        <button type="button" class="mc-btn mc-btn-sm mc-btn-handbrake" data-touch="handbrake" data-widget="handbrake" aria-label="Handbrake">${ICONS.handbrake}</button>
        <button type="button" class="mc-btn mc-btn-md mc-btn-reverse" data-touch="reverse" data-widget="reverse" aria-label="Reverse">${ICONS.reverse}</button>
        <button type="button" class="mc-btn mc-pedal mc-pedal-brake" data-touch="brake" data-widget="brake" aria-label="Brake">
          ${ICONS.brake}<span>BRK</span>
        </button>
        <button type="button" class="mc-btn mc-pedal mc-pedal-gas" data-touch="gas" data-widget="gas" aria-label="Accelerate">
          ${ICONS.gas}<span>GAS</span>
        </button>
      </div>

      <div id="mc-hud-editor" class="mc-editor-bar hidden" aria-label="HUD Layout Customizer">
        <div class="mc-editor-head">
          <span class="mc-editor-title">${ICONS.drag}<span>HUD Layout</span></span>
          <div class="mc-editor-mode-pills">
            <button type="button" data-editor="mode-walk" class="active">Walk</button>
            <button type="button" data-editor="mode-drive">Drive</button>
            <button type="button" data-editor="toggle-panel" title="Show/hide sliders">⚙</button>
          </div>
          <div class="mc-editor-actions">
            <button type="button" data-editor="reset">Reset</button>
            <button type="button" data-editor="cancel">Cancel</button>
            <button type="button" data-editor="save" class="mc-editor-save">Save</button>
          </div>
        </div>
        <div class="mc-editor-body">
          <div class="mc-editor-row">
            <span class="mc-editor-selected" id="mc-editor-sel">Joystick</span>
            <input type="range" id="mc-editor-scale" min="0.7" max="1.45" step="0.05" value="1" aria-label="Control size" />
            <span class="mc-editor-val" id="mc-editor-scale-val">100%</span>
          </div>
          <div class="mc-editor-grid">
            <label>Opacity <input type="range" id="mc-editor-opacity" min="0.25" max="1" step="0.05" value="0.72" /></label>
            <label>Stick Sens <input type="range" id="mc-editor-sens" min="0.5" max="2" step="0.05" value="1.15" /></label>
            <label>Stick
              <select id="mc-editor-stick-mode"><option value="fixed">Fixed</option><option value="floating">Floating</option></select>
            </label>
            <label>Steer
              <select id="mc-editor-steer-mode"><option value="buttons">Buttons</option><option value="wheel">Wheel</option></select>
            </label>
            <label>Layout
              <select id="mc-editor-handed"><option value="right">Right-Handed</option><option value="left">Left-Handed</option></select>
            </label>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(this.root);

    this.stick = this.root.querySelector('#touch-stick')!;
    this.knob = this.stick.querySelector('.mc-stick-knob')!;
    this.wheelEl = this.root.querySelector('.mc-wheel-disc')!;
    this.enterBtn = this.root.querySelector('#touch-enter')!;
    this.worldBtn = this.root.querySelector('[data-action="interact-world"]')!;
    this.crouchBtn = this.root.querySelector('[data-action="crouch"]')!;
    this.sprintBtn = this.root.querySelector('[data-touch="sprint"]')!;
    this.sirenBtn = this.root.querySelector('[data-action="siren"]')!;
    this.editorBar = this.root.querySelector('#mc-hud-editor')!;
    this.editorControlsPanel = this.editorBar.querySelector('.mc-editor-body')!;
    this.editorSelectedLabel = this.editorBar.querySelector('#mc-editor-sel')!;
    this.editorScaleInput = this.editorBar.querySelector('#mc-editor-scale')!;
    this.editorScaleValue = this.editorBar.querySelector('#mc-editor-scale-val')!;
    this.editorOpacityInput = this.editorBar.querySelector('#mc-editor-opacity')!;
    this.editorSensInput = this.editorBar.querySelector('#mc-editor-sens')!;

    this.bindPointerEvents();
    this.bindEditorEvents();
    this.configure(settings);
    this.setState(false, false);
  }

  private bindPointerEvents(): void {
    this.root.addEventListener('contextmenu', e => e.preventDefault());

    this.root.addEventListener('pointerdown', e => {
      if (this.customizing) {
        this.onCustomizerPointerDown(e);
        return;
      }
      if (!this.enabled) return;

      const rawTarget = e.target as HTMLElement;
      const widgetTarget = rawTarget.closest<HTMLElement>('[data-touch], [data-action]');
      if (!widgetTarget) return;

      e.preventDefault();
      const actionName = widgetTarget.dataset.action;
      const role = widgetTarget.dataset.touch;

      if (actionName && !role) {
        if (widgetTarget.classList.contains('mc-context-hidden')) return;
        this.actionPointers.set(e.pointerId, widgetTarget);
        widgetTarget.classList.add('pressed');
        try { widgetTarget.setPointerCapture(e.pointerId); } catch {}
        this.action(actionName);
        return;
      }

      if (!role) return;
      const mappedRole = role === 'stick-zone' ? 'stick' : role;
      if ((mappedRole === 'stick' || mappedRole === 'look' || mappedRole === 'wheel') &&
        [...this.pointers.values()].some(p => p.role === mappedRole)) {
        return;
      }

      const captureEl = role === 'stick-zone' ? this.stick : widgetTarget;
      try { captureEl.setPointerCapture(e.pointerId); } catch {}

      let wheelAngle = 0;
      if (mappedRole === 'wheel') {
        const r = widgetTarget.getBoundingClientRect();
        wheelAngle = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
      } else if (role === 'stick-zone' && this.settings.joystickMode === 'floating') {
        this.moveFloatingStickTo(e.clientX, e.clientY);
      }

      this.pointers.set(e.pointerId, {
        role: mappedRole,
        el: captureEl,
        x: e.clientX,
        y: e.clientY,
        startX: e.clientX,
        startY: e.clientY,
        wheelAngle,
      });
      captureEl.classList.add('pressed');
      this.move(e);
      this.syncHeld();
    });

    this.root.addEventListener('pointermove', e => {
      if (this.customizing) {
        this.onCustomizerPointerMove(e);
        return;
      }
      this.move(e);
    });

    const release = (e: PointerEvent) => {
      if (this.customizing) {
        if (this.dragState && this.dragState.pointerId === e.pointerId) {
          this.dragState = null;
        }
        return;
      }
      const actionEl = this.actionPointers.get(e.pointerId);
      if (actionEl) {
        actionEl.classList.remove('pressed');
        this.actionPointers.delete(e.pointerId);
      }
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      p.el.classList.remove('pressed');
      if (p.role === 'stick') {
        touchInput.x = 0;
        touchInput.y = 0;
        this.knob.style.transform = '';
        if (this.settings.joystickMode === 'floating') {
          this.stick.style.removeProperty('--mc-float-dx');
          this.stick.style.removeProperty('--mc-float-dy');
          this.stick.classList.remove('mc-stick-floating-active');
        }
      } else if (p.role === 'wheel') {
        this.wheelSteerAngle = 0;
        this.wheelEl.style.transform = '';
        touchInput.steer = 0;
      }
      this.syncHeld();
    };

    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.root.addEventListener(ev, release);
    }

    window.addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset();
    });
    window.addEventListener('resize', () => this.reset());
    window.addEventListener('orientationchange', () => this.reset());
  }

  private moveFloatingStickTo(clientX: number, clientY: number): void {
    this.stick.classList.add('mc-stick-floating-active');
    this.stick.style.setProperty('--mc-float-dx', '0px');
    this.stick.style.setProperty('--mc-float-dy', '0px');
    const r = this.stick.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dx = clamp(clientX - cx, -130, 140);
    const dy = clamp(clientY - cy, -130, 60);
    this.stick.style.setProperty('--mc-float-dx', `${dx.toFixed(1)}px`);
    this.stick.style.setProperty('--mc-float-dy', `${dy.toFixed(1)}px`);
  }

  private bindEditorEvents(): void {
    const stickModeSelect = this.editorBar.querySelector<HTMLSelectElement>('#mc-editor-stick-mode')!;
    const steerModeSelect = this.editorBar.querySelector<HTMLSelectElement>('#mc-editor-steer-mode')!;
    const handedSelect = this.editorBar.querySelector<HTMLSelectElement>('#mc-editor-handed')!;

    this.editorBar.addEventListener('click', e => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-editor]');
      if (!btn) return;
      const cmd = btn.dataset.editor!;
      if (cmd === 'mode-walk') {
        this.editorPreviewDriving = false;
        this.selectWidget('stick');
        this.syncCustomizerVisuals();
      } else if (cmd === 'mode-drive') {
        this.editorPreviewDriving = true;
        this.selectWidget(this.settings.steeringMode === 'wheel' ? 'wheel' : 'steer');
        this.syncCustomizerVisuals();
      } else if (cmd === 'toggle-panel') {
        this.editorPanelExpanded = !this.editorPanelExpanded;
        this.editorControlsPanel.classList.toggle('hidden', !this.editorPanelExpanded);
      } else if (cmd === 'reset') {
        const defaults = getDefaultMobileSettings();
        this.settings = {
          ...defaults,
          fpsLimit: this.settings.fpsLimit,
          batterySaver: this.settings.batterySaver,
          touchSensitivity: this.settings.touchSensitivity,
        };
        this.applySettingsToDom();
        this.syncEditorControls();
      } else if (cmd === 'cancel') {
        if (this.draftSettings) {
          this.configure(this.draftSettings);
        }
        this.closeCustomizer(false);
      } else if (cmd === 'save') {
        this.closeCustomizer(true);
      }
    });

    this.editorScaleInput.addEventListener('input', () => {
      const val = Number(this.editorScaleInput.value);
      const t = this.getTransform(this.selectedWidget);
      t.scale = val;
      this.settings.customLayout[this.selectedWidget] = t;
      this.editorScaleValue.textContent = `${Math.round(val * 100)}%`;
      this.applyWidgetTransforms();
    });

    this.editorOpacityInput.addEventListener('input', () => {
      this.settings.joystickOpacity = Number(this.editorOpacityInput.value);
      this.applySettingsToDom();
    });

    this.editorSensInput.addEventListener('input', () => {
      this.settings.joystickSensitivity = Number(this.editorSensInput.value);
    });

    stickModeSelect.addEventListener('change', () => {
      this.settings.joystickMode = stickModeSelect.value === 'floating' ? 'floating' : 'fixed';
      this.applySettingsToDom();
    });

    steerModeSelect.addEventListener('change', () => {
      this.settings.steeringMode = steerModeSelect.value === 'wheel' ? 'wheel' : 'buttons';
      this.applySettingsToDom();
      if (this.editorPreviewDriving) {
        this.selectWidget(this.settings.steeringMode === 'wheel' ? 'wheel' : 'steer');
      }
    });

    handedSelect.addEventListener('change', () => {
      this.settings.handedness = handedSelect.value === 'left' ? 'left' : 'right';
      this.applySettingsToDom();
    });
  }

  private getTransform(key: string): MobileControlTransform {
    const existing = this.settings.customLayout[key];
    return existing ? { ...existing } : { dx: 0, dy: 0, scale: 1 };
  }

  private selectWidget(key: string): void {
    this.selectedWidget = key;
    this.root.querySelectorAll<HTMLElement>('[data-widget]').forEach(el => {
      el.classList.toggle('mc-selected', el.dataset.widget === key);
    });
    const t = this.getTransform(key);
    this.editorSelectedLabel.textContent = WIDGET_LABELS[key] ?? key;
    this.editorScaleInput.value = String(t.scale);
    this.editorScaleValue.textContent = `${Math.round(t.scale * 100)}%`;
  }

  private onCustomizerPointerDown(e: PointerEvent): void {
    const target = e.target as HTMLElement;
    if (target.closest('#mc-hud-editor')) return;
    const widget = target.closest<HTMLElement>('[data-widget]');
    if (!widget) return;
    e.preventDefault();
    const key = widget.dataset.widget!;
    this.selectWidget(key);
    const t = this.getTransform(key);
    this.dragState = {
      pointerId: e.pointerId,
      key,
      startX: e.clientX,
      startY: e.clientY,
      origDx: t.dx,
      origDy: t.dy,
    };
    try { widget.setPointerCapture(e.pointerId); } catch {}
  }

  private onCustomizerPointerMove(e: PointerEvent): void {
    if (!this.dragState || this.dragState.pointerId !== e.pointerId) return;
    e.preventDefault();
    const t = this.getTransform(this.dragState.key);
    t.dx = clamp(Math.round(this.dragState.origDx + (e.clientX - this.dragState.startX)), -220, 220);
    t.dy = clamp(Math.round(this.dragState.origDy + (e.clientY - this.dragState.startY)), -220, 220);
    this.settings.customLayout[this.dragState.key] = t;
    this.applyWidgetTransforms();
  }

  private syncEditorControls(): void {
    this.editorOpacityInput.value = String(this.settings.joystickOpacity);
    this.editorSensInput.value = String(this.settings.joystickSensitivity);
    this.editorBar.querySelector<HTMLSelectElement>('#mc-editor-stick-mode')!.value = this.settings.joystickMode;
    this.editorBar.querySelector<HTMLSelectElement>('#mc-editor-steer-mode')!.value = this.settings.steeringMode;
    this.editorBar.querySelector<HTMLSelectElement>('#mc-editor-handed')!.value = this.settings.handedness;
    this.selectWidget(this.selectedWidget);
  }

  private syncCustomizerVisuals(): void {
    this.root.classList.toggle('customizing', this.customizing);
    this.editorBar.classList.toggle('hidden', !this.customizing);
    this.editorBar.querySelector('[data-editor="mode-walk"]')?.classList.toggle('active', !this.editorPreviewDriving);
    this.editorBar.querySelector('[data-editor="mode-drive"]')?.classList.toggle('active', this.editorPreviewDriving);
    if (this.customizing) {
      this.root.classList.add('active');
      this.root.classList.toggle('driving', this.editorPreviewDriving);
    } else {
      this.root.classList.toggle('active', this.enabled);
      this.root.classList.toggle('driving', this.driving);
    }
  }

  openCustomizer(initialDriving = this.driving): void {
    if (this.customizing) return;
    this.reset();
    this.draftSettings = cloneSettings(this.settings);
    this.customizing = true;
    this.editorPreviewDriving = initialDriving;
    this.editorPanelExpanded = true;
    this.editorControlsPanel.classList.remove('hidden');
    this.syncEditorControls();
    this.syncCustomizerVisuals();
    this.onCustomizerVisibility?.(true);
  }

  closeCustomizer(save: boolean): void {
    if (!this.customizing) return;
    this.customizing = false;
    this.dragState = null;
    if (save) {
      this.onSaveSettings?.(cloneSettings(this.settings));
    }
    this.draftSettings = null;
    this.syncCustomizerVisuals();
    this.onCustomizerVisibility?.(false);
  }

  isCustomizing(): boolean {
    return this.customizing;
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    if (p.role === 'look') {
      this.look(
        (e.clientX - p.x) * this.settings.touchSensitivity,
        (e.clientY - p.y) * this.settings.touchSensitivity
      );
    } else if (p.role === 'stick') {
      const r = this.stick.getBoundingClientRect();
      const radius = Math.max(24, r.width * 0.37);
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const length = Math.hypot(dx, dy);
      const visualScale = Math.min(1, radius / Math.max(1, length));
      if (length < radius * 0.12) {
        touchInput.x = 0;
        touchInput.y = 0;
      } else {
        const sens = clamp(this.settings.joystickSensitivity || 1, 0.5, 2);
        const normX = (dx / radius) * sens;
        const normY = (-dy / radius) * sens;
        const mag = Math.hypot(normX, normY);
        const cap = mag > 1 ? 1 / mag : 1;
        touchInput.x = clamp(normX * cap, -1, 1);
        touchInput.y = clamp(normY * cap, -1, 1);
      }
      this.knob.style.transform = `translate(${dx * visualScale}px, ${dy * visualScale}px)`;
    } else if (p.role === 'wheel') {
      const r = p.el.getBoundingClientRect();
      const angle = Math.atan2(e.clientY - (r.top + r.height / 2), e.clientX - (r.left + r.width / 2));
      let delta = angle - p.wheelAngle;
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta < -Math.PI) delta += Math.PI * 2;
      p.wheelAngle = angle;
      // Fallback horizontal drag boost near wheel center
      const horizDelta = (e.clientX - p.x) * 0.015;
      const effectiveDelta = Math.abs(delta) > 0.002 ? delta : horizDelta;
      this.wheelSteerAngle = clamp(this.wheelSteerAngle + effectiveDelta * 1.15, -1.65, 1.65);
      this.wheelEl.style.transform = `rotate(${this.wheelSteerAngle.toFixed(3)}rad)`;
      // Clockwise (+angle) = steer right (negative touchInput.steer); counter-clockwise = steer left (+1)
      touchInput.steer = clamp(-this.wheelSteerAngle / 1.35, -1, 1);
    }
    p.x = e.clientX;
    p.y = e.clientY;
  }

  private syncHeld(): void {
    const held = new Set([...this.pointers.values()].map(p => p.role));
    touchInput.sprint = held.has('sprint');
    if (this.settings.steeringMode !== 'wheel' || !held.has('wheel')) {
      touchInput.steer = Number(held.has('left')) - Number(held.has('right'));
    }
    touchInput.throttle = Number(held.has('gas')) - Number(held.has('reverse'));
    touchInput.brake = held.has('brake');
    touchInput.handbrake = held.has('handbrake');
  }

  configure(settings: MobileSettings): void {
    this.settings = cloneSettings(settings);
    this.applySettingsToDom();
  }

  private applySettingsToDom(): void {
    const s = this.settings;
    this.root.style.setProperty('--mc-stick-size', `${s.joystickSize}px`);
    this.root.style.setProperty('--mc-opacity', `${s.joystickOpacity}`);
    this.root.classList.toggle('mc-handed-left', s.handedness === 'left');
    this.root.classList.toggle('mc-steer-wheel', s.steeringMode === 'wheel');
    this.root.classList.toggle('mc-stick-floating', s.joystickMode === 'floating');
    this.applyWidgetTransforms();
  }

  private applyWidgetTransforms(): void {
    const layout = this.settings.customLayout || {};
    this.root.querySelectorAll<HTMLElement>('[data-widget]').forEach(el => {
      const key = el.dataset.widget!;
      const t = layout[key];
      if (!t || (t.dx === 0 && t.dy === 0 && Math.abs(t.scale - 1) < 0.001)) {
        el.style.removeProperty('--mc-dx');
        el.style.removeProperty('--mc-dy');
        el.style.removeProperty('--mc-scale');
      } else {
        el.style.setProperty('--mc-dx', `${t.dx}px`);
        el.style.setProperty('--mc-dy', `${t.dy}px`);
        el.style.setProperty('--mc-scale', String(t.scale));
      }
    });
  }

  setState(enabled: boolean, driving: boolean): void {
    if (this.enabled === enabled && this.driving === driving) return;
    const modeChanged = this.driving !== driving || this.enabled !== enabled;
    this.enabled = enabled;
    this.driving = driving;
    if (!this.customizing) {
      this.root.classList.toggle('active', enabled);
      this.root.classList.toggle('driving', driving);
    }
    if (!enabled || modeChanged) {
      this.reset();
    }
    this.refreshContextButtons();
  }

  setContext(next: MobileContextState): void {
    const nearChanged =
      next.nearVehicle !== this.ctx.nearVehicle ||
      next.nearShop !== this.ctx.nearShop ||
      next.nearNpc !== this.ctx.nearNpc ||
      Boolean(next.nearHome) !== Boolean(this.ctx.nearHome) ||
      next.hasSiren !== this.ctx.hasSiren ||
      next.sirenOn !== this.ctx.sirenOn ||
      next.crouched !== this.ctx.crouched ||
      next.sprinting !== this.ctx.sprinting;
    if (!nearChanged) return;
    this.ctx = { ...next };
    this.refreshContextButtons();
  }

  private refreshContextButtons(): void {
    this.refreshEnterButtonVisual();

    const showWorld = !this.driving && (this.ctx.nearShop || this.ctx.nearNpc || Boolean(this.ctx.nearHome));
    this.worldBtn.classList.toggle('mc-context-hidden', !showWorld);
    if (showWorld) {
      const kind = this.ctx.nearHome ? 'home' : this.ctx.nearShop ? 'shop' : 'talk';
      if (this.worldBtn.dataset.kind !== kind) {
        this.worldBtn.dataset.kind = kind;
        this.worldBtn.querySelector('.mc-icon-slot')!.innerHTML =
          kind === 'home'
            ? '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3l9 8h-3v9h-5v-6H11v6H6v-9H3l9-8z"/></svg>'
            : kind === 'shop'
              ? ICONS.shop
              : ICONS.talk;
        this.worldBtn.setAttribute(
          'aria-label',
          kind === 'home' ? 'Use Home Feature' : kind === 'shop' ? 'Open Shop' : 'Talk to NPC'
        );
      }
    }

    this.sirenBtn.classList.toggle('mc-context-hidden', !(this.driving && this.ctx.hasSiren));
    this.sirenBtn.classList.toggle('mc-active', Boolean(this.ctx.sirenOn));
    this.crouchBtn.classList.toggle('mc-active', Boolean(this.ctx.crouched));
    this.sprintBtn.classList.toggle('mc-active', Boolean(this.ctx.sprinting || touchInput.sprint));
  }

  private refreshEnterButtonVisual(): void {
    const showEnter = this.driving || this.ctx.nearVehicle;
    this.enterBtn.classList.toggle('mc-context-hidden', !showEnter);
    const mode = this.driving ? 'exit' : 'enter';
    if (this.enterBtn.dataset.mode !== mode) {
      this.enterBtn.dataset.mode = mode;
      this.enterBtn.querySelector('.mc-icon-slot')!.innerHTML = this.driving ? ICONS.exitCar : ICONS.enterCar;
      this.enterBtn.setAttribute('aria-label', this.driving ? 'Exit Vehicle' : 'Enter Vehicle');
    }
  }

  getContext(): MobileContextState {
    return { ...this.ctx };
  }

  reset(): void {
    for (const p of this.pointers.values()) {
      p.el.classList.remove('pressed');
    }
    for (const el of this.actionPointers.values()) {
      el.classList.remove('pressed');
    }
    this.pointers.clear();
    this.actionPointers.clear();
    resetTouchInput();
    this.wheelSteerAngle = 0;
    if (this.knob) this.knob.style.transform = '';
    if (this.wheelEl) this.wheelEl.style.transform = '';
    if (this.stick) {
      this.stick.style.removeProperty('--mc-float-dx');
      this.stick.style.removeProperty('--mc-float-dy');
      this.stick.classList.remove('mc-stick-floating-active');
    }
  }
}
