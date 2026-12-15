import type { AnimationAction, AnimationClip, AnimationMixer } from 'three';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { OutfitColors, OutfitSlot } from './OutfitConfig';

export type CharacterState =
  | 'idle'
  | 'idleFolded'
  | 'walk'
  | 'jog'
  | 'sprint'
  | 'crouchIdle'
  | 'crouchWalk'
  | 'turnLeft'
  | 'turnRight'
  | 'jumpStart'
  | 'airborne'
  | 'land'
  | 'sitEnter'
  | 'sitIdle'
  | 'sitExit'
  | 'drive'
  | 'roll';

export type FootstepKind = 'walk' | 'jog' | 'sprint' | 'crouch';

export interface LocomotionInput {
  /** Horizontal speed in m/s. */
  speed: number;
  grounded: boolean;
  crouching: boolean;
  /** Signed character yaw rate in rad/s (positive = turning left). */
  turnRate: number;
}

export interface CharacterDebugInfo {
  loaded: boolean;
  loadError: string | null;
  state: CharacterState;
  clip: string | null;
  clipTime: number;
  timeScale: number;
  weight: number;
  locked: boolean;
  lod: number;
  clips: string[];
  materials: string[];
  outfit: OutfitColors | null;
}

/** Clip for each high-level animation state. */
const STATE_CLIPS: Record<CharacterState, string> = {
  idle: 'Idle_Loop',
  idleFolded: 'Idle_FoldArms_Loop',
  walk: 'Walk_Loop',
  jog: 'Jog_Fwd_Loop',
  sprint: 'Sprint_Loop',
  crouchIdle: 'Crouch_Idle_Loop',
  crouchWalk: 'Crouch_Fwd_Loop',
  turnLeft: 'Turn_Left',
  turnRight: 'Turn_Right',
  jumpStart: 'Jump_Start',
  airborne: 'Jump_Loop',
  land: 'Jump_Land',
  sitEnter: 'Sitting_Enter',
  sitIdle: 'Sitting_Idle_Loop',
  sitExit: 'Sitting_Exit',
  drive: 'Driving_Loop',
  roll: 'Roll',
};

const SLOT_MATERIALS: Record<OutfitSlot, string> = {
  tshirt: 'MAT_TShirt',
  jeans: 'MAT_Jeans',
  shoes: 'MAT_Shoes',
  soles: 'MAT_Soles',
  hair: 'MI_Hair_1',
};

/** Disable shadow casting for the character beyond this camera distance (LOD 1). */
const SHADOW_LOD_DISTANCE = 10;

interface PlayOptions {
  loop: boolean;
  timeScale?: number;
  /** Portion (0..1) of the clip to skip at the start (non-looping one-shots). */
  startPhase?: number;
}

// Alternating pivot steps on the idle pose. Preserve local bind rotations;
// swapping arbitrary left/right bone tracks would twist the shoulders.
function pivotClip(idle: AnimationClip, left: boolean) {
  const clip = idle.clone();
  clip.name = left ? 'Turn_Left' : 'Turn_Right';
  clip.duration = 0.64;
  for (const track of clip.tracks) {
    track.scale(clip.duration / idle.duration);
    const leg = /^(thigh|calf)_(l|r)\.quaternion$/.exec(track.name);
    if (!leg) continue;
    const rest = new THREE.Quaternion().fromArray(track.values);
    const first = (leg[2] === 'l') === left;
    const values: number[] = [];
    for (let i = 0; i <= 16; i++) {
      const lift = Math.max(0, Math.sin(i * Math.PI / 8) * (first ? 1 : -1));
      const bend = leg[1] === 'thigh' ? -0.26 : 0.46;
      const twist = leg[1] === 'thigh' ? (left ? 0.24 : -0.24) : 0;
      const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(bend * lift, twist * lift, 0));
      values.push(...rest.clone().multiply(delta).toArray());
    }
    track.times = Float32Array.from({ length: 17 }, (_, i) => i * clip.duration / 16);
    track.values = Float32Array.from(values);
  }
  return clip;
}

export class CharacterRig {
  private static readonly DEFAULT_URL = '/models/character/human_male.glb';

  private readonly root: THREE.Group;
  private readonly clips = new Map<string, AnimationClip>();
  private readonly actions = new Map<CharacterState, AnimationAction>();
  private readonly materials: Partial<Record<OutfitSlot, THREE.MeshStandardMaterial>> = {};
  private readonly skinnedMeshes: THREE.SkinnedMesh[] = [];
  private readonly onFootstep?: (kind: FootstepKind) => void;

  private model: THREE.Object3D | null = null;
  private mixer: AnimationMixer | null = null;
  private currentAction: AnimationAction | null = null;
  private currentState: CharacterState = 'idle';
  private loaded = false;
  private loadError: string | null = null;

  private outfit: OutfitColors | null = null;
  private locked = false;
  private pendingSeat: 'drive' | 'enter' | null = null;
  private pendingDriveAfterEnter = false;

  private airTime = 0;
  private jumpTimer = 0;
  private landTimer = 0;
  private exitTimer = 0;
  private seatTimer = 0;
  private idleTime = 0;
  private lastPhase = 0;
  private lastStepEvent = 0;
  private lodLevel = 0;
  private readonly worldPos = new THREE.Vector3();

  constructor(
    root: THREE.Group,
    outfit: OutfitColors | null,
    onFootstep?: (kind: FootstepKind) => void
  ) {
    this.root = root;
    this.outfit = outfit ? { ...outfit } : null;
    this.onFootstep = onFootstep;
  }

  public async load(url: string = CharacterRig.DEFAULT_URL): Promise<void> {
    try {
      const loader = new GLTFLoader();
      const gltf = await loader.loadAsync(url);
      this.setupModel(gltf);
    } catch (err) {
      this.loadError = err instanceof Error ? err.message : String(err);
      throw err;
    }
  }

  private setupModel(gltf: { scene: THREE.Group; animations: AnimationClip[] }): void {
    const model = gltf.scene;
    this.model = model;
    model.name = 'PlayerCharacterModel';

    const materialByName = new Map<string, THREE.Material>();
    model.traverse((obj) => {
      const mesh = obj as THREE.SkinnedMesh;
      if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      // Skinned bounds are computed from the bind pose; disable culling so animated limbs never pop out.
      mesh.frustumCulled = false;
      if ((mesh as unknown as { isSkinnedMesh?: boolean }).isSkinnedMesh) {
        this.skinnedMeshes.push(mesh);
      }
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of mats) {
        if (!mat) continue;
        if (mat.name && !materialByName.has(mat.name)) materialByName.set(mat.name, mat);
      }
    });

    for (const slot of Object.keys(SLOT_MATERIALS) as OutfitSlot[]) {
      const mat = materialByName.get(SLOT_MATERIALS[slot]);
      if (mat && (mat as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        this.materials[slot] = mat as THREE.MeshStandardMaterial;
      }
    }

    // Index clips by name and derive turn clips from Idle_Loop.
    for (const clip of gltf.animations) {
      this.clips.set(clip.name, clip);
    }
    const idle = this.clips.get('Idle_Loop')!;
    this.clips.set('Turn_Left', pivotClip(idle, true));
    this.clips.set('Turn_Right', pivotClip(idle, false));

    this.mixer = new THREE.AnimationMixer(model);
    for (const state of Object.keys(STATE_CLIPS) as CharacterState[]) {
      const clip = this.clips.get(STATE_CLIPS[state]);
      if (!clip) continue;
      const action = this.mixer.clipAction(clip);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = false;
      action.enabled = true;
      this.actions.set(state, action);
    }

    this.root.add(model);
    this.loaded = true;

    if (this.outfit) this.applyOutfit(this.outfit);

    // Start in idle immediately (no fade from bind pose).
    this.currentState = 'idle';
    this.currentAction = null;
    this.play('idle', 0, { loop: true, timeScale: 1 });

    this.mixer.update(0);
    // Apply any seat request that arrived before the GLB finished loading.
    if (this.locked && this.pendingSeat) {
      const pending = this.pendingSeat;
      this.pendingSeat = null;
      this.startSeatAnimation(pending === 'enter');
    }
  }

  public isLoaded(): boolean {
    return this.loaded;
  }

  public getLoadError(): string | null {
    return this.loadError;
  }

  public getMaterialNames(): string[] {
    return Object.values(this.materials)
      .filter((m): m is THREE.MeshStandardMaterial => Boolean(m))
      .map((m) => m.name);
  }

  /** Apply clothing / hair colors to the runtime PBR materials. */
  public applyOutfit(colors: OutfitColors): void {
    this.outfit = { ...colors };
    // Vertex tints follow the original skin weights, with no extra draw calls.
    for (const mesh of this.skinnedMeshes) {
      const mat = mesh.material;
      if (Array.isArray(mat) || !(mat instanceof THREE.MeshStandardMaterial)) continue;
      const shirt = mat.name === 'MAT_TShirt';
      const denim = mat.name === 'MAT_Jeans';
      const shoe = mat.name === 'MAT_Shoes';
      if (!shirt && !denim && !shoe) continue;
      const enabled = shirt ? colors.contrastSleeves : denim ? colors.washedDenim : colors.contrastToes;
      if (mat.vertexColors === enabled) continue;
      const geo = mesh.geometry;
      if (enabled && !geo.hasAttribute('color')) {
        const pos = geo.getAttribute('position');
        const tint = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          const value = shirt ? (Math.abs(pos.getX(i)) > 0.24 ? 0.12 : 1)
            : denim ? 1 + 1.8 * Math.exp(-((y - 0.62) ** 2) / 0.045)
            : pos.getZ(i) > 0.075 ? 0.13 : 1;
          tint.setXYZ(i, value, value, value);
        }
        geo.setAttribute('color', tint);
      }
      mat.vertexColors = enabled;
      mat.needsUpdate = true;
    }
    for (const slot of Object.keys(SLOT_MATERIALS) as OutfitSlot[]) {
      const mat = this.materials[slot];
      if (!mat) continue;
      const hex = colors[slot];
      if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) {
        mat.color.set(hex);
        mat.userData.outfitHex = hex;
      }
    }
  }

  private startSeatAnimation(enterWithTransition: boolean): void {
    this.pendingDriveAfterEnter = false;
    this.locked = true;
    this.idleTime = 0;
    this.airTime = 0;
    if (!this.loaded) {
      this.pendingSeat = enterWithTransition ? 'enter' : 'drive';
      return;
    }
    if (!enterWithTransition) {
      this.seatTimer = 0;
      this.play('drive', 0, { loop: true, timeScale: 1 });
      return;
    }
    const enterClip = this.clips.get('Sitting_Enter');
    const timeScale = 1.65;
    const startPhase = 0.3;
    this.play('sitEnter', 0.16, { loop: false, timeScale, startPhase });
    const remaining = (enterClip?.duration ?? 1.3) * (1 - startPhase) / timeScale;
    this.seatTimer = Math.max(0.2, remaining - 0.17);
    this.pendingDriveAfterEnter = true;
  }

  /** Called when the player gets into a vehicle seat. */
  public enterSeat(instant = false): void {
    this.startSeatAnimation(!instant);
  }

  /** Called when the player leaves a vehicle seat and regains control on foot. */
  public exitSeat(): void {
    this.locked = false;
    this.pendingSeat = null;
    this.pendingDriveAfterEnter = false;
    this.seatTimer = 0;
    if (!this.loaded) return;
    const exitClip = this.clips.get('Sitting_Exit');
    const timeScale = 1.9;
    this.play('sitExit', 0.12, { loop: false, timeScale });
    this.exitTimer = ((exitClip?.duration ?? 1.0) / timeScale) * 0.85;
  }

  /** Advance the character while seated in a vehicle (called from the vehicle sync step). */
  public updateSeat(dt: number): void {
    if (!this.loaded || !this.mixer) return;
    this.advance(dt);
    if (this.locked && this.pendingDriveAfterEnter) {
      this.seatTimer -= dt;
      if (this.seatTimer <= 0) {
        this.pendingDriveAfterEnter = false;
        this.play('drive', 0.26, { loop: true, timeScale: 1 });
      }
    }
  }

  /** Notify the rig that a jump was triggered. */
  public notifyJump(): void {
    if (!this.loaded || this.locked) return;
    this.airTime = 0;
    this.idleTime = 0;
    this.jumpTimer = 0.42;
    this.play('jumpStart', 0.08, { loop: false, timeScale: 2.2 });
  }

  /** Notify the rig that the character just touched down. */
  public notifyLand(impactSpeed: number, horizontalSpeed: number): void {
    if (!this.loaded || this.locked) return;
    this.airTime = 0;
    const timeScale = 1.75;
    this.play('land', 0.1, { loop: false, timeScale });
    // Hold the landing recovery briefly; shorter when the player keeps moving.
    const base = horizontalSpeed > 1.5 ? 0.24 : 0.46;
    const impactBonus = THREE.MathUtils.clamp((impactSpeed - 8) * 0.012, 0, 0.12);
    this.landTimer = base + impactBonus;
  }

  /** Main per-frame update while on foot. */
  public update(dt: number, input: LocomotionInput, camera: THREE.Camera | null): void {
    if (!this.loaded || !this.mixer) return;
    this.updateLod(camera);
    this.advance(dt);
    this.detectFootstep();

    if (this.locked) return;

    if (this.currentState === 'jumpStart') {
      this.airTime += dt;
      this.jumpTimer -= dt;
      if (this.jumpTimer <= 0) {
        if (!input.grounded) {
          this.play('airborne', 0.18, { loop: true, timeScale: 1.15 });
        } else {
          this.selectLocomotion(dt, input);
        }
      }
      return;
    }

    if (this.currentState === 'land') {
      this.landTimer -= dt;
      if (this.landTimer > 0) return;
      // Fall through to regular locomotion once the short recovery finishes.
    }

    if (!input.grounded) {
      this.airTime += dt;
      if (this.airTime > 0.09 && this.currentState !== 'airborne') {
        this.play('airborne', 0.2, { loop: true, timeScale: 1.15 });
      }
      return;
    }
    this.airTime = 0;

    if (this.currentState === 'sitExit') {
      this.exitTimer -= dt;
      if (this.exitTimer > 0 && input.speed < 1.2) return;
    }

    this.selectLocomotion(dt, input);
  }

  private selectLocomotion(dt: number, input: LocomotionInput): void {
    let next: CharacterState = 'idle';
    let timeScale = 1;
    let fade = 0.2;

    if (input.crouching) {
      if (input.speed < 0.45) {
        next = 'crouchIdle';
        fade = 0.22;
      } else {
        next = 'crouchWalk';
        timeScale = THREE.MathUtils.clamp(input.speed / 0.43, 0.75, 2.2);
        fade = 0.18;
      }
      this.idleTime = 0;
    } else if (input.speed < 0.35 || Math.abs(input.turnRate) > 5) {
      if (Math.abs(input.turnRate) > 1.3) {
        next = input.turnRate > 0 ? 'turnLeft' : 'turnRight';
        timeScale = THREE.MathUtils.clamp(Math.abs(input.turnRate) / 2.6, 0.85, 2.05);
        fade = 0.14;
        this.idleTime = 0;
      } else {
        this.idleTime += dt;
        next = this.idleTime >= 8 ? 'idleFolded' : 'idle';
        fade = 0.3;
      }
    } else {
      this.idleTime = 0;
      if (input.speed < 2.8) {
        next = 'walk';
        timeScale = THREE.MathUtils.clamp(input.speed / 0.9, 0.7, 2.2);
        fade = 0.2;
      } else if (input.speed <= 7.6) {
        next = 'jog';
        timeScale = THREE.MathUtils.clamp(input.speed / 3.4, 0.85, 1.95);
        fade = 0.22;
      } else {
        next = 'sprint';
        timeScale = THREE.MathUtils.clamp(input.speed / 4.2, 1.05, 2.5);
        fade = 0.18;
      }
    }

    if (next === this.currentState && this.currentAction) {
      this.currentAction.setEffectiveTimeScale(timeScale);
      return;
    }
    this.play(next, fade, { loop: true, timeScale });
  }

  // Blend from the actual weights, including an interrupted fade. Keep the
  // sum at one so rapidly changing gaits cannot expose the bind pose.
  private fadeRemaining = 0;
  private advance(dt: number) {
    if (this.fadeRemaining > 0) {
      const k = Math.min(1, dt / this.fadeRemaining);
      for (const action of this.actions.values()) {
        if (!action.isScheduled()) continue;
        const target = action === this.currentAction ? 1 : 0;
        if (k === 1 && !target) action.stop();
        else action.setEffectiveWeight(THREE.MathUtils.lerp(action.weight, target, k));
      }
      this.fadeRemaining = Math.max(0, this.fadeRemaining - dt);
    }
    this.mixer!.update(dt);
  }

  private play(state: CharacterState, fade: number, opts: PlayOptions): void {
    const next = this.actions.get(state);
    if (!next) return;
    const prev = this.currentAction;
    const timeScale = opts.timeScale ?? 1;
    if (prev === next) {
      next.setEffectiveTimeScale(timeScale);
      this.currentState = state;
      return;
    }

    const weight = next.isScheduled() ? next.weight : 0;
    next.reset();
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.setEffectiveTimeScale(timeScale);
    if (opts.loop) {
      next.setLoop(THREE.LoopRepeat, Infinity);
      next.clampWhenFinished = false;
    } else {
      next.setLoop(THREE.LoopOnce, 1);
      next.clampWhenFinished = true;
    }
    const dur = next.getClip().duration || 1;
    const gait = /^(walk|jog|sprint|crouchWalk)$/;
    const startPhase = prev && gait.test(state) && gait.test(this.currentState)
      ? prev.time / prev.getClip().duration : opts.startPhase ?? 0;
    next.time = startPhase * dur;
    this.fadeRemaining = prev ? fade : 0;
    if (!this.fadeRemaining) this.mixer!.stopAllAction();
    next.setEffectiveWeight(this.fadeRemaining ? weight : 1).play();

    this.currentAction = next;
    this.currentState = state;
    this.lastPhase = startPhase;
  }

  private detectFootstep(): void {
    const action = this.currentAction;
    if (!action) return;
    const state = this.currentState;
    const isStepState =
      state === 'walk' || state === 'jog' || state === 'sprint' || state === 'crouchWalk';
    const clip = action.getClip();
    const dur = clip.duration || 1;
    let phase = (action.time % dur) / dur;
    if (phase < 0) phase += 1;

    if (isStepState && action.isRunning() && this.onFootstep) {
      const wrapped = phase + 0.25 < this.lastPhase;
      const midStep = this.lastPhase < 0.5 && phase >= 0.5;
      if (wrapped || midStep) {
        const now = performance.now();
        if (now - this.lastStepEvent > 110) {
          this.lastStepEvent = now;
          this.onFootstep(state === 'crouchWalk' ? 'crouch' : state);
        }
      }
    }
    this.lastPhase = phase;
  }

  private updateLod(camera: THREE.Camera | null): void {
    if (!camera || !this.model) return;
    this.model.getWorldPosition(this.worldPos);
    const dist = this.worldPos.distanceTo(camera.position);
    const level = dist > SHADOW_LOD_DISTANCE ? 1 : 0;
    if (level !== this.lodLevel) {
      this.lodLevel = level;
      const cast = level === 0;
      for (const mesh of this.skinnedMeshes) {
        if (mesh.name === 'Eyebrows') mesh.visible = cast;
        mesh.castShadow = cast || ['Jeans', 'TShirt', 'SuperHero_Male'].includes(mesh.name);
      }
    }
  }

  public getTimeUntilDrive(): number {
    return this.pendingDriveAfterEnter ? Math.max(0, this.seatTimer) : 0;
  }

  public getDebugInfo(): CharacterDebugInfo {
    const action = this.currentAction;
    return {
      loaded: this.loaded,
      loadError: this.loadError,
      state: this.currentState,
      clip: action ? action.getClip().name : null,
      clipTime: action ? Number(action.time.toFixed(3)) : 0,
      timeScale: action ? Number(action.getEffectiveTimeScale().toFixed(3)) : 0,
      weight: action ? Number(action.getEffectiveWeight().toFixed(3)) : 0,
      locked: this.locked,
      lod: this.lodLevel,
      clips: Array.from(this.clips.keys()),
      materials: this.getMaterialNames(),
      outfit: this.outfit ? { ...this.outfit } : null,
    };
  }
}
