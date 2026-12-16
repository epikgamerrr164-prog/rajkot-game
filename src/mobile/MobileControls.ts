import { resetTouchInput, touchInput } from './MobileInput';
import type { MobileSettings } from '../state/GameSettings';

export class MobileControls {
  private root = document.createElement('div');
  private stick!: HTMLElement;
  private knob!: HTMLElement;
  private pointers = new Map<number, { role: string; x: number; y: number }>();
  private enabled = false;
  private driving = false;
  private settings: MobileSettings;

  constructor(settings: MobileSettings, private action: (name: string) => void,
    private look: (dx: number, dy: number) => void) {
    this.settings = settings;
    this.root.id = 'mobile-controls';
    this.root.innerHTML = `
      <div class="touch-look" data-touch="look" aria-label="Drag to look"></div>
      <div class="touch-top">
        <button data-action="map">GPS</button><button data-action="camera">Camera</button>
        <button data-action="pause">Pause</button>
      </div>
      <div id="touch-stick" data-touch="stick" aria-label="Movement joystick"><span></span></div>
      <div class="touch-steering driving-only">
        <button data-touch="left" aria-label="Steer left">◀</button><button data-touch="right" aria-label="Steer right">▶</button>
      </div>
      <div class="touch-actions">
        <button data-action="interact" id="touch-enter">Enter vehicle</button>
        <button data-action="talk" class="walking-only">Talk</button>
        <button data-action="shop" class="walking-only">Shop</button>
        <button data-touch="sprint" class="walking-only">Sprint</button>
        <button data-action="jump" class="walking-only">Jump</button>
        <button data-action="crouch" class="walking-only">Crouch</button>
        <button data-action="horn" class="driving-only">Horn</button>
        <button data-touch="handbrake" class="driving-only">Handbrake</button>
        <button data-touch="reverse" class="driving-only">Reverse</button>
        <button data-touch="brake" class="driving-only">Brake</button>
        <button data-touch="gas" class="driving-only">Accelerate</button>
      </div>`;
    document.body.appendChild(this.root);
    this.stick = this.root.querySelector('#touch-stick')!;
    this.knob = this.stick.querySelector('span')!;
    this.root.addEventListener('contextmenu', e => e.preventDefault());
    this.root.addEventListener('pointerdown', e => {
      if (!this.enabled) return;
      const target = (e.target as HTMLElement).closest<HTMLElement>('[data-touch], [data-action]');
      if (!target) return;
      e.preventDefault();
      const role = target.dataset.touch;
      if (!role) { this.action(target.dataset.action!); return; }
      if ((role === 'stick' || role === 'look') && [...this.pointers.values()].some(p => p.role === role)) return;
      target.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { role, x: e.clientX, y: e.clientY });
      target.classList.add('pressed');
      this.move(e);
      this.syncHeld();
    });
    this.root.addEventListener('pointermove', e => this.move(e));
    const release = (e: PointerEvent) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      if (p.role === 'stick') {
        touchInput.x = touchInput.y = 0;
        this.knob.style.transform = '';
      }
      (e.target as HTMLElement).classList.remove('pressed');
      this.syncHeld();
    };
    for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      this.root.addEventListener(name, e => release(e as PointerEvent));
    }
    window.addEventListener('blur', () => this.reset());
    document.addEventListener('visibilitychange', () => this.reset());
    window.addEventListener('resize', () => this.reset());
    this.configure(settings);
    this.setState(false, false);
  }

  private move(e: PointerEvent): void {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    e.preventDefault();
    if (p.role === 'look') {
      this.look((e.clientX - p.x) * this.settings.touchSensitivity, (e.clientY - p.y) * this.settings.touchSensitivity);
    } else if (p.role === 'stick') {
      const r = this.stick.getBoundingClientRect();
      const radius = r.width * 0.36;
      const dx = e.clientX - (r.left + r.width / 2);
      const dy = e.clientY - (r.top + r.height / 2);
      const length = Math.hypot(dx, dy);
      const scale = Math.min(1, radius / Math.max(1, length));
      touchInput.x = length < radius * 0.12 ? 0 : dx * scale / radius;
      touchInput.y = length < radius * 0.12 ? 0 : -dy * scale / radius;
      this.knob.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
    }
    p.x = e.clientX; p.y = e.clientY;
  }

  private syncHeld(): void {
    const held = new Set([...this.pointers.values()].map(p => p.role));
    touchInput.sprint = held.has('sprint');
    touchInput.steer = Number(held.has('left')) - Number(held.has('right'));
    touchInput.throttle = Number(held.has('gas')) - Number(held.has('reverse'));
    touchInput.brake = held.has('brake');
    touchInput.handbrake = held.has('handbrake');
  }

  public reset(): void {
    this.pointers.clear();
    resetTouchInput();
    this.knob.style.transform = '';
    this.root.querySelectorAll('.pressed').forEach(e => e.classList.remove('pressed'));
  }

  public configure(settings: MobileSettings): void {
    this.settings = settings;
    this.root.style.setProperty('--stick-size', `${settings.joystickSize}px`);
    this.root.style.setProperty('--touch-opacity', `${settings.joystickOpacity}`);
  }

  public setState(enabled: boolean, driving: boolean): void {
    if (enabled !== this.enabled || driving !== this.driving) this.reset();
    this.enabled = enabled;
    this.driving = driving;
    this.root.hidden = !enabled;
    this.root.classList.toggle('driving', driving);
    this.root.querySelector('#touch-enter')!.textContent = driving ? 'Exit vehicle' : 'Enter vehicle';
  }
}
