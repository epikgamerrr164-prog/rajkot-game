import * as THREE from 'three';
import { CharacterRig } from '../player/CharacterRig';
import { DEFAULT_OUTFIT, type OutfitColors } from '../player/OutfitConfig';

export class CharacterPreview {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rigRoot = new THREE.Group();
  private readonly rig: CharacterRig;

  private active = false;
  private rafId = 0;
  private lastTime = 0;
  private yaw = 0.25;
  private pitch = 0.14;
  private distance = 2.65;
  private dragging = false;
  private lastX = 0;
  private lastY = 0;
  private loaded = false;

  constructor(container: HTMLElement, initialOutfit: OutfitColors = DEFAULT_OUTFIT) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.domElement.className = 'char-preview-canvas';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 0.78, 0.1, 30);

    // Three-point warm Rajkot studio lighting
    const hemi = new THREE.HemisphereLight(0xcbe2ff, 0x26201a, 1.05);
    const key = new THREE.DirectionalLight(0xffebd0, 2.1);
    key.position.set(2.4, 3.8, 2.8);
    key.castShadow = true;
    key.shadow.mapSize.set(512, 512);
    const rim = new THREE.DirectionalLight(0xf59e0b, 1.15);
    rim.position.set(-2.5, 2.4, -2.6);
    this.scene.add(hemi, key, rim);

    // Subtle circular plinth
    const plinth = new THREE.Mesh(
      new THREE.CylinderGeometry(0.72, 0.82, 0.08, 36),
      new THREE.MeshStandardMaterial({ color: 0x171e23, roughness: 0.55, metalness: 0.35 })
    );
    plinth.position.y = -0.04;
    plinth.receiveShadow = true;
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(0.69, 0.73, 40),
      new THREE.MeshBasicMaterial({ color: 0xe5b46a, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.004;
    this.scene.add(plinth, ring, this.rigRoot);

    this.rig = new CharacterRig(this.rigRoot, initialOutfit);
    void this.rig.load().then(() => {
      this.loaded = true;
      this.rigRoot.rotation.y = this.yaw;
      if (this.active) this.renderOnce(0.016);
    }).catch(() => {
      this.loaded = false;
    });

    this.bindPointer();
    this.resize();
  }

  private bindPointer(): void {
    const el = this.renderer.domElement;
    el.addEventListener('pointerdown', (e) => {
      this.dragging = true;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', (e) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.lastX;
      const dy = e.clientY - this.lastY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      this.yaw += dx * 0.012;
      this.pitch = THREE.MathUtils.clamp(this.pitch + dy * 0.005, -0.15, 0.55);
    });
    el.addEventListener('pointerup', (e) => {
      this.dragging = false;
      try {
        el.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    });
    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.distance = THREE.MathUtils.clamp(this.distance + e.deltaY * 0.0018, 1.65, 3.6);
      },
      { passive: false }
    );
  }

  public setOutfit(outfit: OutfitColors): void {
    this.rig.applyOutfit(outfit);
    if (this.active) this.renderOnce(0.016);
  }

  public resetView(): void {
    this.yaw = 0.25;
    this.pitch = 0.14;
    this.distance = 2.65;
  }

  public resize(): void {
    const w = Math.max(260, this.container.clientWidth || 340);
    const h = Math.max(320, this.container.clientHeight || 440);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  public setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (active) {
      this.resize();
      this.lastTime = performance.now();
      const tick = (now: number) => {
        if (!this.active) return;
        const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
        this.lastTime = now;
        this.renderOnce(dt);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    } else if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private renderOnce(dt: number): void {
    if (this.loaded) {
      this.rig.update(dt, { speed: 0, grounded: true, crouching: false, turnRate: 0 }, this.camera);
    }
    this.rigRoot.rotation.y = this.yaw;
    const camY = 1.02 + Math.sin(this.pitch) * this.distance * 0.45;
    const camZ = Math.cos(this.pitch) * this.distance;
    this.camera.position.set(0, camY, camZ);
    this.camera.lookAt(0, 0.94, 0);
    this.renderer.render(this.scene, this.camera);
  }

  public dispose(): void {
    this.setActive(false);
    this.renderer.dispose();
  }
}
