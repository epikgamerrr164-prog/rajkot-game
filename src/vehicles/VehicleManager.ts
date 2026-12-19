import * as THREE from 'three';
import { touchInput } from '../mobile/MobileInput';
import * as CANNON from 'cannon-es';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../physics/PhysicsWorld';
import type { VehicleKind } from '../types/world';
import type { SoundEngine, EngineAudioProfile } from '../audio/SoundEngine';
import type { CameraMode } from '../player/PlayerController';
import { Transmission } from './Transmission';
import type { VehicleAssets, VehicleAssetInstance } from './VehicleAssets';
import { DEFAULT_KEY_BINDINGS, type KeyBindings } from '../state/GameSettings';
import type { VehicleServices } from '../economy/VehicleServices';
import type { DrivingSurface, SurfaceSample, SurfaceSampler } from './VehicleSurfaces';

const DAMAGE_COLOR = new THREE.Color(0x3d3733);

export interface VehicleTelemetry {
  speedKmh: number;
  rpmNorm: number;
  gearLabel: string;
  isBraking: boolean;
  isReversing: boolean;
  /** New driving-state fields; optional so older HUD consumers still compile. */
  engineOn?: boolean;
  headlightsOn?: boolean;
  indicator?: number;
  hazardOn?: boolean;
  handbrake?: boolean;
  condition?: number;
  engineCondition?: number;
  tireCondition?: number;
  surface?: DrivingSurface;
  surfaceGrip?: number;
  skidding?: boolean;
}

export interface FleetVehicleSpec {
  id: string;
  label: string;
  assetKey: string;
  kind: VehicleKind;
  audioProfile: EngineAudioProfile;
  x: number;
  z: number;
  yaw?: number;
  mass: number;
  halfExtents: [number, number, number];
  chassisOffsetY?: number;
  wheelRadius: number;
  suspensionStiffness: number;
  suspensionRestLength: number;
  maxSuspensionTravel: number;
  gripFront: number;
  gripRear: number;
  maxSteer: number;
  engineForce: number;
  brakeForce: number;
  topSpeedKmh: number;
  chaseDistance?: number;
  isEmergency?: boolean;
  playerDrivable?: boolean;
  wheels: [number, number, number][];
}

export interface DrivableVehicle {
  id: string;
  label: string;
  kind: VehicleKind;
  playerDrivable: boolean;
  chassisBody: CANNON.Body;
  vehicle: CANNON.RaycastVehicle;
  meshGroup: THREE.Group;
  bodyMesh: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  headLightMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
  headSpot?: THREE.SpotLight;
  steeringWheel?: THREE.Object3D;
  /** Local mount (child of bodyMesh) where the character root is parented while seated. */
  seatMount: THREE.Object3D;
  cockpitEyeLocal: THREE.Vector3;
  maxSteer: number;
  engineForce: number;
  brakeForce: number;
  topSpeedKmh: number;
  steerState: number;
  throttleState: number;
  asset?: VehicleAssetInstance;
  assetKey?: string;
  audioProfile?: EngineAudioProfile;
  isEmergency?: boolean;
  sirenOn?: boolean;
  sirenLight?: THREE.PointLight;
  chaseDistance?: number;
  hideDriver?: boolean;
  indicator?: number;
  manualIndicator?: number;
  indicatorMats?: [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial];
  /** Runtime driving state, independent of cosmetic/economy state. */
  engineOn: boolean;
  /** null = automatic (night), true/false = manual override. */
  headlightsOn: boolean | null;
  hazardOn: boolean;
  /** Last applied surface sample, refreshed at a low frequency. */
  surface: SurfaceSample | null;
  /** Cloned body materials for visual wear (player vehicles only). */
  visualMaterials?: { mat: THREE.MeshStandardMaterial; base: THREE.Color; opacity: number }[];
}

export class VehicleManager {
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly domElement: HTMLElement;
  private readonly sound: SoundEngine;
  private readonly vehicles: DrivableVehicle[] = [];
  private activeVehicle: DrivableVehicle | null = null;
  private readonly keys = new Set<string>();
  private cameraMode: CameraMode = 'third';

  private lastBraking = false;
  private lastReversing = false;
  private lastThrottle = 0;
  private lastHandbrake = false;
  private lastSkidding = false;

  // Smooth chase + free-orbit camera state
  private camOrbitYaw = 0;
  private camPitch = 0.24;
  private camDistance = 7.4;
  private currentCamDist = 7.4;
  private sensitivity = 1.0;
  private invertMouseY = false;
  private controllerEnabled = true;
  private inputEnabled = true;
  private bindings: KeyBindings = { ...DEFAULT_KEY_BINDINGS };
  private lastMouseMoveTime = 0;
  private isDragging = false;
  private readonly camPosSmoothed = new THREE.Vector3();
  private readonly camTargetSmoothed = new THREE.Vector3();
  private camInitialized = false;
  private modeBlend = 1;
  private readonly previousEye = new THREE.Vector3();
  private readonly previousView = new THREE.Quaternion();
  private readonly gearboxes = new WeakMap<DrivableVehicle, Transmission>();
  private readonly grip = new WeakMap<DrivableVehicle, number[]>();
  private elapsed = 0;
  private previousSpeed = 0;
  private cameraSurge = 0;
  // Single shared headlamp SpotLight & emergency siren PointLight (avoids compiling/evaluating 19 lights per pixel)
  private readonly activeHeadSpot: THREE.SpotLight;
  private readonly activeHeadTarget: THREE.Object3D;
  private readonly activeSirenLight: THREE.PointLight;

  // Persistent services and licensed surface data are injected by main.ts so
  // VehicleManager does not depend on map/weather construction order.
  private services: VehicleServices | null = null;
  private surfaceSampler: SurfaceSampler | null = null;
  private readonly impactCooldown = new WeakMap<DrivableVehicle, number>();
  private readonly bumpCooldown = new WeakMap<DrivableVehicle, number>();
  private surfaceTimer = 0;
  private readonly neutralSurface: SurfaceSample = {
    kind: 'asphalt', grip: 1, drag: 0.004,
  };
  private cameraShake = 0.35;
  private speedBasedFov = true;
  private steeringSensitivity = 1;
  private cameraTrauma = 0;
  private readonly dustPoints: THREE.Points;
  private readonly smokePoints: THREE.Points;
  private readonly particleScratch = new THREE.Vector3();
  private readonly particleFwd = new THREE.Vector3();
  private readonly physicsUp = new CANNON.Vec3(0, 1, 0);
  private readonly physicsScratchA = new CANNON.Vec3();
  private readonly physicsScratchB = new CANNON.Vec3();

  constructor(
    scene: THREE.Scene,
    physics: PhysicsWorld,
    domElement: HTMLElement,
    sound: SoundEngine
  ) {
    this.scene = scene;
    this.physics = physics;
    this.domElement = domElement;
    this.sound = sound;

    this.activeHeadSpot = new THREE.SpotLight(0xfff1cc, 0, 62, Math.PI / 4.2, 0.45, 1.2);
    this.activeHeadTarget = new THREE.Object3D();
    this.activeHeadSpot.target = this.activeHeadTarget;
    this.activeSirenLight = new THREE.PointLight(0xff2222, 0, 18, 1.6);
    this.scene.add(this.activeHeadSpot, this.activeHeadTarget, this.activeSirenLight);

    // Two shared, fixed-size particle systems: dust on loose surfaces and
    // smoke from a damaged engine. No per-frame geometry allocations.
    this.dustPoints = this.createParticleSystem(0xc9a978, 48, 0.42);
    this.smokePoints = this.createParticleSystem(0x40464c, 28, 0.55);
    this.scene.add(this.dustPoints, this.smokePoints);

    window.addEventListener('keydown', (e) => {
      if (
        !this.inputEnabled ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      this.keys.add(e.code);
      if (this.activeVehicle && !e.repeat) {
        const direction = e.code === 'Comma' ? -1 : e.code === 'Period' ? 1 : e.code === 'Slash' ? 2 : undefined;
        if (direction !== undefined) {
          e.preventDefault();
          const next = this.activeVehicle.manualIndicator === direction ? 0 : direction;
          this.activeVehicle.manualIndicator = next;
          this.activeVehicle.indicator = next;
          this.activeVehicle.hazardOn = next === 2;
        }
        if (e.code === 'KeyU' && this.activeVehicle.isEmergency) {
          e.preventDefault();
          this.activeVehicle.sirenOn = !this.activeVehicle.sirenOn;
        }
        if (e.code === this.bindings.engine) {
          e.preventDefault();
          this.activeVehicle.engineOn = !this.activeVehicle.engineOn;
          if (this.activeVehicle.engineOn) this.sound.playEngineStart(this.activeVehicle.audioProfile ?? this.activeVehicle.kind);
          else this.sound.playEngineStop();
        }
        if (e.code === this.bindings.headlights) {
          e.preventDefault();
          this.activeVehicle.headlightsOn = this.activeVehicle.headlightsOn === null
            ? true
            : !this.activeVehicle.headlightsOn;
        }
        if (e.code === this.bindings.hazard) {
          e.preventDefault();
          const active = this.activeVehicle;
          active.hazardOn = !active.hazardOn;
          active.manualIndicator = active.hazardOn ? 2 : 0;
          active.indicator = active.manualIndicator;
        }
      }
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => { this.keys.clear(); this.isDragging = false; });

    domElement.addEventListener('mousedown', (e) => {
      if (!this.inputEnabled) return;
      if (e.button === 0 || e.button === 2) this.isDragging = true;
    });
    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.activeVehicle || !this.inputEnabled) return;
      if (document.pointerLockElement === this.domElement || this.isDragging) {
        this.orbitBy(e.movementX, e.movementY);
      }
    });
    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.activeVehicle || !this.inputEnabled) return;
        this.camDistance = THREE.MathUtils.clamp(this.camDistance + e.deltaY * 0.006, 4.2, 16.0);
      },
      { passive: true }
    );

    // Run motorcycle & 3-wheeler stabilization on every physics substep
    this.physics.world.addEventListener('preStep', () => {
      for (const v of this.vehicles) {
        const steer = v === this.activeVehicle ? v.steerState : 0;
        if (v.kind === 'motorcycle') {
          this.stabilizeMotorcycle(v, v === this.activeVehicle ? steer : 0);
        } else if (v.kind === 'autorickshaw') {
          this.stabilizeThreeWheeler(v, v === this.activeVehicle ? steer : 0);
        } else {
          this.preventUnrealisticFlip(v);
        }
      }
    });
  }

  /** Collision audio, damage and camera trauma, shared by every chassis. */
  private handleImpact(v: DrivableVehicle, impact: number): void {
    if (v !== this.activeVehicle || impact < 2.2) return;
    this.sound.playCollision(impact);
    this.cameraTrauma = Math.min(1, this.cameraTrauma + Math.min(0.45, impact * 0.022));
    const last = this.impactCooldown.get(v) ?? -Infinity;
    if (impact >= 4 && this.elapsed - last > 0.35) {
      this.impactCooldown.set(v, this.elapsed);
      const loss = this.services?.applyImpact(v.id, impact, v.kind === 'car') ?? 0;
      if (loss > 0 && impact >= 9) {
        this.sound.playSuspension(1);
      }
    }
  }

  /** Fixed-size, reusable particle buffers for dust and engine smoke. */
  private createParticleSystem(color: number, count: number, size: number): THREE.Points {
    const positions = new Float32Array(count * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color, size, transparent: true, opacity: 0, depthWrite: false,
      sizeAttenuation: true,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    pts.visible = false;
    return pts;
  }

  public setServices(services: VehicleServices): void {
    this.services = services;
  }

  public setSurfaceSampler(sampler: SurfaceSampler): void {
    this.surfaceSampler = sampler;
  }

  public setCameraShake(amount: number): void {
    this.cameraShake = THREE.MathUtils.clamp(amount, 0, 1);
  }

  public setDrivingPreferences(speedBasedFov: boolean, steeringSensitivity: number): void {
    this.speedBasedFov = speedBasedFov;
    this.steeringSensitivity = steeringSensitivity;
  }

  public applyVehicleRuntimeState(
    id: string,
    state: { engineOn?: boolean; headlightsOn?: boolean | null } | null | undefined
  ): void {
    const v = this.vehicles.find(vehicle => vehicle.id === id);
    if (!v || !state) return;
    if (typeof state.engineOn === 'boolean') v.engineOn = state.engineOn;
    if (state.headlightsOn === null || typeof state.headlightsOn === 'boolean') v.headlightsOn = state.headlightsOn;
  }

  public getVehicleRuntimeState(id = this.activeVehicle?.id): {
    engineOn: boolean; headlightsOn: boolean | null; hazardOn: boolean;
    condition: number; engineCondition: number; tireCondition: number;
    headlightsBroken: boolean; windowsBroken: boolean;
    surface: DrivingSurface; surfaceGrip: number;
  } | null {
    const v = this.vehicles.find(vehicle => vehicle.id === id);
    if (!v) return null;
    const s = this.services?.get(v.id);
    const surface = v.surface ?? this.neutralSurface;
    return {
      engineOn: v.engineOn,
      headlightsOn: v.headlightsOn,
      hazardOn: v.hazardOn,
      condition: s?.condition ?? 100,
      engineCondition: s?.engine ?? 100,
      tireCondition: s?.tires ?? 100,
      headlightsBroken: s?.headlightsBroken ?? false,
      windowsBroken: s?.windowsBroken ?? false,
      surface: surface.kind,
      surfaceGrip: surface.grip,
    };
  }

  /** Cycles vehicle-specific camera modes; on-foot code keeps third/first. */
  public cycleCameraMode(): CameraMode {
    const bike = this.activeVehicle?.kind === 'motorcycle';
    const order: CameraMode[] = bike
      ? ['third', 'near', 'far', 'first']
      : ['third', 'near', 'far', 'first', 'hood'];
    const idx = order.indexOf(this.cameraMode);
    const next = order[(idx + 1) % order.length];
    this.setCameraMode(next);
    return next;
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public setSensitivity(sens: number): void {
    this.sensitivity = THREE.MathUtils.clamp(sens, 0.25, 3.0);
  }

  public setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.isDragging = false;
    }
  }

  public setInvertMouseY(invert: boolean): void {
    this.invertMouseY = invert;
  }

  public setControllerEnabled(enabled: boolean): void {
    this.controllerEnabled = enabled;
  }

  public setKeyBindings(bindings: KeyBindings): void {
    this.bindings = { ...bindings };
  }

  public orbitBy(dx: number, dy: number): void {
    const scale = 0.0026 * this.sensitivity;
    const ySign = this.invertMouseY ? -1 : 1;
    this.camOrbitYaw -= dx * scale;
    this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * ySign * scale * 0.8, 0.04, 1.05);
    this.lastMouseMoveTime = performance.now();
  }

  public setCameraMode(mode: CameraMode): void {
    if (this.activeVehicle && mode !== this.cameraMode) this.modeBlend = 0;
    this.cameraMode = mode;
    this.camOrbitYaw = 0;
    this.camPitch = mode === 'first' || mode === 'hood' ? 0.04 : mode === 'far' ? 0.33 : 0.22;
    if (mode === 'near') this.camDistance = 4.3;
    else if (mode === 'far') this.camDistance = 13.5;
    else if (mode === 'third') this.camDistance = this.activeVehicle?.kind === 'motorcycle' ? 5.4 : 7.6;
    this.camInitialized = false;
  }

  public getTelemetry(): VehicleTelemetry {
    const active = this.activeVehicle;
    const extra = this.telemetryExtras(active);
    if (!active) {
      return { speedKmh: 0, rpmNorm: 0, gearLabel: 'N', isBraking: false, isReversing: false, ...extra };
    }
    const speedKmh = this.getSpeedKmh();
    if (this.lastReversing) {
      return {
        speedKmh,
        rpmNorm: active.engineOn ? Math.min(1, 0.25 + speedKmh / 45) : 0,
        gearLabel: 'R',
        isBraking: this.lastBraking,
        isReversing: true,
        ...extra,
      };
    }
    const box = this.gearboxes.get(active);
    const gear = !active.engineOn || (speedKmh < 2 && Math.abs(this.lastThrottle) < 0.1) ? 0 : box?.gear ?? 1;
    const rpmNorm = active.engineOn ? box?.rpm ?? 0.15 : 0;
    return {
      speedKmh,
      rpmNorm,
      gearLabel: gear === 0 ? 'N' : String(gear),
      isBraking: this.lastBraking,
      isReversing: false,
      ...extra,
    };
  }

  private telemetryExtras(active: DrivableVehicle | null): Partial<VehicleTelemetry> {
    if (!active) {
      return {
        engineOn: false, headlightsOn: false, indicator: 0, hazardOn: false,
        handbrake: false, condition: 100, engineCondition: 100, tireCondition: 100,
        surface: 'asphalt', surfaceGrip: 1, skidding: false,
      };
    }
    const s = this.services?.get(active.id);
    const surface = active.surface ?? this.neutralSurface;
    return {
      engineOn: active.engineOn,
      headlightsOn: this.activeHeadSpot.intensity > 0,
      indicator: active.indicator ?? 0,
      hazardOn: active.hazardOn,
      handbrake: this.lastHandbrake,
      condition: s?.condition ?? 100,
      engineCondition: s?.engine ?? 100,
      tireCondition: s?.tires ?? 100,
      surface: surface.kind,
      surfaceGrip: Number(surface.grip.toFixed(2)),
      skidding: this.lastSkidding,
    };
  }

  public getVehicles(): DrivableVehicle[] {
    return this.vehicles;
  }

  public getDrivableVehicles(): DrivableVehicle[] {
    return this.vehicles.filter((v) => v.playerDrivable);
  }

  public spawnFleetVehicle(spec: FleetVehicleSpec): DrivableVehicle {
    const [hx, hy, hz] = spec.halfExtents;
    const chassisBody = new CANNON.Body({
      mass: spec.mass,
      material: this.physics.chassisMaterial,
      linearDamping: 0.03,
      angularDamping: spec.kind === 'motorcycle' ? 0.35 : 0.25,
      collisionFilterGroup: COLLISION_GROUPS.VEHICLE,
      collisionFilterMask: -1,
    });
    chassisBody.addShape(new CANNON.Box(new CANNON.Vec3(hx, hy, hz)), new CANNON.Vec3(0, spec.chassisOffsetY ?? hy * 0.65, 0));
    chassisBody.position.set(spec.x, hy + spec.wheelRadius + 0.14, spec.z);
    chassisBody.quaternion.setFromEuler(0, spec.yaw ?? 0, 0);
    chassisBody.allowSleep = false;

    const vehicle = new CANNON.RaycastVehicle({
      chassisBody,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });
    for (const [i, [wx, wy, wz]] of spec.wheels.entries()) {
      const isFront = spec.kind === 'car' ? i < 2 : i === 0;
      vehicle.addWheel({
        radius: spec.wheelRadius,
        directionLocal: new CANNON.Vec3(0, -1, 0),
        suspensionStiffness: spec.suspensionStiffness,
        suspensionRestLength: spec.suspensionRestLength,
        frictionSlip: isFront ? spec.gripFront : spec.gripRear,
        dampingRelaxation: 3.4,
        dampingCompression: 4.6,
        maxSuspensionForce: Math.max(90000, spec.mass * 95),
        rollInfluence: spec.kind === 'motorcycle' ? 0.01 : 0.04,
        axleLocal: new CANNON.Vec3(-1, 0, 0),
        chassisConnectionPointLocal: new CANNON.Vec3(wx, wy, wz),
        maxSuspensionTravel: spec.maxSuspensionTravel,
        customSlidingRotationalSpeed: -30,
        useCustomSlidingRotationalSpeed: true,
      });
    }
    vehicle.addToWorld(this.physics.world);

    const meshGroup = new THREE.Group();
    const bodyMesh = new THREE.Group();
    meshGroup.add(bodyMesh);
    this.scene.add(meshGroup);
    chassisBody.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      const hit = this.vehicles.find(item => item.chassisBody === chassisBody);
      if (hit) this.handleImpact(hit, impact);
    });

    const wheelMeshes = spec.wheels.map(() => {
      const pivot = new THREE.Group();
      this.scene.add(pivot);
      return pivot;
    });

    const dummyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x000000, emissiveIntensity: 0 });
    const record: DrivableVehicle = {
      id: spec.id,
      label: spec.label,
      kind: spec.kind,
      playerDrivable: Boolean(spec.playerDrivable),
      assetKey: spec.assetKey,
      audioProfile: spec.audioProfile,
      isEmergency: Boolean(spec.isEmergency),
      sirenOn: false,
      chaseDistance: spec.chaseDistance,
      chassisBody,
      vehicle,
      meshGroup,
      bodyMesh,
      wheelMeshes,
      headLightMat: dummyMat,
      tailLightMat: dummyMat,
      reverseLightMat: dummyMat,
      seatMount: this.createSeatMount(bodyMesh, new THREE.Vector3(0, 0.45, 0)),
      cockpitEyeLocal: new THREE.Vector3(0, hy + 0.5, hz * 0.25),
      maxSteer: spec.maxSteer,
      engineForce: spec.engineForce,
      brakeForce: spec.brakeForce,
      topSpeedKmh: spec.topSpeedKmh,
      steerState: 0,
      throttleState: 0,
      ...this.baseRuntimeState(),
    };
    this.vehicles.push(record);
    return record;
  }

  private baseRuntimeState(): Pick<DrivableVehicle, 'engineOn' | 'headlightsOn' | 'hazardOn' | 'surface'> {
    return { engineOn: true, headlightsOn: null, hazardOn: false, surface: null };
  }

  private attachAsset(v: DrivableVehicle, asset: VehicleAssetInstance): void {
    for (const child of v.bodyMesh.children) {
      if (child !== v.seatMount && child !== v.headSpot && child !== v.headSpot?.target && child !== v.sirenLight) {
        child.visible = false;
      }
    }
    v.bodyMesh.add(asset.root);
    // Player vehicles get private material clones so wear/damage tinting never
    // affects an NPC sharing the same GLB template.
    if (v.playerDrivable) {
      const visuals: NonNullable<DrivableVehicle['visualMaterials']> = [];
      const lights = new Set(Object.values(asset.lights).flat());
      asset.root.traverse((node) => {
        const mesh = node as THREE.Mesh;
        const mat = mesh.material;
        if (!mesh.isMesh || !(mat instanceof THREE.MeshStandardMaterial)) return;
        if (lights.has(mat)) return;
        const clone = mat.clone();
        mesh.material = clone;
        visuals.push({ mat: clone, base: clone.color.clone(), opacity: clone.opacity });
      });
      v.visualMaterials = visuals;
    }
    const wheelCount = Math.max(1, v.vehicle.wheelInfos.length);
    asset.wheels.forEach((wheel, i) => {
      if (i >= v.vehicle.wheelInfos.length) return;
      this.scene.remove(v.wheelMeshes[i]);
      asset.root.remove(wheel);
      const pivot = new THREE.Group();
      wheel.position.set(0, 0, 0);
      pivot.add(wheel);
      this.scene.add(pivot);
      v.wheelMeshes[i] = pivot;
      const wp = asset.wheelPositions[i];
      const info = v.vehicle.wheelInfos[i];
      if (wp && info) {
        info.radius = asset.wheelRadii[i] ?? info.radius;
        const restSag = Math.min(info.suspensionRestLength * 0.72, 19.6 / (info.suspensionStiffness * wheelCount));
        info.chassisConnectionPointLocal.set(wp.x, wp.y + (info.suspensionRestLength - restSag), wp.z);
      }
    });
    v.hideDriver = !asset.openCabin;
    v.seatMount.position.copy(asset.seat).sub(new THREE.Vector3(0.003, 0.539, -0.31));
    v.cockpitEyeLocal.copy(asset.eye);
    if (asset.steering) v.steeringWheel = asset.steering;
    v.asset = asset;
    if (v.headSpot) {
      const box = new THREE.Box3().setFromObject(asset.root);
      v.headSpot.position.set(0, Math.max(0.1, box.min.y + 0.75), box.max.z - 0.12);
      if (v.headSpot.target) v.headSpot.target.position.set(0, box.min.y + 0.15, box.max.z + 24);
    }
  }

  public async loadHatchback(assets: VehicleAssets): Promise<void> {
    await this.loadFleetAssets(assets);
  }

  public async loadFleetAssets(assets: VehicleAssets): Promise<void> {
    const legacyKeyMap: Record<string, string> = {
      'car-hatch': 'hatchback',
      'car-cab': 'sedan_classic',
      'bike-sport': 'bike_naked',
      'bike-commuter': 'bike_cruiser',
      'auto-racecourse': 'autorickshaw',
      'auto-yagnik': 'autorickshaw',
    };
    await Promise.all(
      this.vehicles.map(async (v) => {
        if (v.asset) return;
        const key = v.assetKey ?? legacyKeyMap[v.id];
        if (!key) return;
        const asset = await assets.createVehicle(key);
        if (!asset) return;
        this.attachAsset(v, asset);
        if (v.id === 'car-hatch') v.label = 'Rajkot Compact (Hatch)';
        else if (v.id === 'car-cab') v.label = 'Classic Rajkot Sedan';
        else if (v.id === 'bike-sport') v.label = 'Street Naked 390';
        else if (v.id === 'bike-commuter') v.label = 'Classic Cruiser 350';
      })
    );
  }

  public getActiveVehicle(): DrivableVehicle | null {
    return this.activeVehicle;
  }

  public getSpeedKmh(): number {
    if (!this.activeVehicle) return 0;
    const v = this.activeVehicle.chassisBody.velocity;
    return Math.round(Math.hypot(v.x, v.z) * 3.6);
  }

  private extrudeSideProfile(points: [number, number][], width: number, bevel: number) {
    const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
    return new THREE.ExtrudeGeometry(shape, {
      depth: width - 2 * bevel, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2,
    }).translate(0, 0, bevel - width / 2).rotateY(-Math.PI / 2);
  }

  private addBeam(parent: THREE.Group, a: THREE.Vector3, b: THREE.Vector3, size: number, mat: THREE.Material) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(size, size, a.distanceTo(b)), mat);
    beam.position.lerpVectors(a, b, 0.5);
    beam.lookAt(b);
    parent.add(beam);
  }

  private createSeatMount(parent: THREE.Group, cushion: THREE.Vector3) {
    const mount = new THREE.Object3D();
    mount.name = 'DriverSeat';
    // Driving_Loop pelvis is (0.003, 0.539, -0.310), 10 cm above the cushion.
    mount.position.copy(cushion).sub(new THREE.Vector3(0.003, 0.439, -0.31));
    parent.add(mount);
    return mount;
  }

  public spawnCar(
    id: string,
    label: string,
    x: number,
    z: number,
    yaw = 0,
    colorHex = 0xf8fafc,
    isCab = false,
    playerDrivable = true
  ): DrivableVehicle {
    const chassisShape = new CANNON.Box(new CANNON.Vec3(0.92, 0.42, 2.08));
    const chassisBody = new CANNON.Body({
      mass: 1220,
      material: this.physics.chassisMaterial,
      linearDamping: 0.03,
      angularDamping: 0.22,
      collisionFilterGroup: COLLISION_GROUPS.VEHICLE,
      collisionFilterMask: -1,
    });
    chassisBody.addShape(chassisShape, new CANNON.Vec3(0, 0.26, 0));
    chassisBody.position.set(x, 0.82, z);
    chassisBody.quaternion.setFromEuler(0, yaw, 0);
    chassisBody.allowSleep = false;

    const vehicle = new CANNON.RaycastVehicle({
      chassisBody,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });

    const baseOpts = {
      radius: 0.36,
      directionLocal: new CANNON.Vec3(0, -1, 0),
      suspensionStiffness: 46,
      suspensionRestLength: 0.32,
      frictionSlip: 3.4,
      dampingRelaxation: 3.6,
      dampingCompression: 4.8,
      maxSuspensionForce: 110000,
      rollInfluence: 0.05,
      axleLocal: new CANNON.Vec3(-1, 0, 0),
      chassisConnectionPointLocal: new CANNON.Vec3(),
      maxSuspensionTravel: 0.26,
      customSlidingRotationalSpeed: -30,
      useCustomSlidingRotationalSpeed: true,
    };

    const wheelCoords: [number, number, number, number][] = [
      [-0.86, -0.02, 1.34, 3.5],  // FL
      [0.86, -0.02, 1.34, 3.5],   // FR
      [-0.86, -0.02, -1.34, 3.1], // RL
      [0.86, -0.02, -1.34, 3.1],  // RR
    ];
    for (const [wx, wy, wz, grip] of wheelCoords) {
      baseOpts.chassisConnectionPointLocal.set(wx, wy, wz);
      vehicle.addWheel({ ...baseOpts, frictionSlip: grip });
    }
    vehicle.addToWorld(this.physics.world);

    // Sculpted beveled PBR car body (GJ-03 Rajkot City Car)
    const meshGroup = new THREE.Group();
    const bodyMesh = new THREE.Group();
    meshGroup.add(bodyMesh);

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: colorHex,
      roughness: 0.18,
      metalness: 0.45,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x8eb6cc,
      roughness: 0.05,
      metalness: 0.0,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.72, metalness: 0.25 });
    const interiorMat = new THREE.MeshStandardMaterial({ color: 0x1c1f26, roughness: 0.92 });
    const seatFabricMat = new THREE.MeshStandardMaterial({ color: 0x2c313b, roughness: 0.88 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.15, metalness: 0.95 });
    const headLightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff1c2),
      emissiveIntensity: 0.35,
    });
    const tailLightMat = new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 0.25,
    });
    const reverseLightMat = new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.0,
    });

    // ---- Open-cockpit hatchback body: painted lower tub, roof + pillars, tinted glass, visible interior ----
    // Front hood / engine bay block (profile is in [z, y], extruded across the car width)
    const hoodProfile: [number, number][] = [
      [0.86, 0.03],
      [1.96, 0.03],
      [2.0, 0.27],
      [1.9, 0.45],
      [1.03, 0.54],
      [0.86, 0.6],
    ];
    const hoodMesh = new THREE.Mesh(this.extrudeSideProfile(hoodProfile, 1.78, 0.05), paintMat);
    hoodMesh.castShadow = true;
    hoodMesh.receiveShadow = true;
    bodyMesh.add(hoodMesh);

    // Rear quarter / trunk block
    const trunkProfile: [number, number][] = [
      [-1.34, 0.03],
      [-1.34, 0.62],
      [-1.68, 0.57],
      [-1.97, 0.51],
      [-2.0, 0.2],
      [-1.95, 0.03],
    ];
    const trunkMesh = new THREE.Mesh(this.extrudeSideProfile(trunkProfile, 1.78, 0.05), paintMat);
    trunkMesh.castShadow = true;
    trunkMesh.receiveShadow = true;
    bodyMesh.add(trunkMesh);

    // Door / sill panels along both sides
    for (const sx of [-1, 1]) {
      const door = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.58, 2.28), paintMat);
      door.position.set(sx * 0.79, 0.33, -0.23);
      door.castShadow = true;
      door.receiveShadow = true;
      bodyMesh.add(door);
      const sillTrim = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.09, 2.1), trimMat);
      sillTrim.position.set(sx * 0.9, 0.14, -0.23);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.14), chromeMat);
      handle.position.set(sx * 0.9, 0.5, -0.42);
      bodyMesh.add(sillTrim, handle);
    }

    // Cabin floor (dark, keeps the interior grounded)
    const floor = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.08, 2.28), interiorMat);
    floor.position.set(0, 0.1, -0.23);
    floor.receiveShadow = true;
    bodyMesh.add(floor);

    // Roof slab + pillars
    const roofProfile: [number, number][] = [
      [0.44, 1.335],
      [0.3, 1.42],
      [-0.8, 1.42],
      [-0.99, 1.33],
      [-0.99, 1.275],
      [0.44, 1.275],
    ];
    const roofMesh = new THREE.Mesh(this.extrudeSideProfile(roofProfile, 1.76, 0.05), paintMat);
    roofMesh.castShadow = true;
    roofMesh.receiveShadow = true;
    bodyMesh.add(roofMesh);

    for (const sx of [-1, 1]) {
      // A-pillar, C-pillar (painted) and B-pillar (black trim)
      this.addBeam(bodyMesh, new THREE.Vector3(sx * 0.8, 0.6, 0.88), new THREE.Vector3(sx * 0.745, 1.365, 0.38), 0.085, paintMat);
      this.addBeam(bodyMesh, new THREE.Vector3(sx * 0.82, 0.61, -1.33), new THREE.Vector3(sx * 0.76, 1.34, -0.9), 0.1, paintMat);
      this.addBeam(bodyMesh, new THREE.Vector3(sx * 0.835, 0.6, -0.2), new THREE.Vector3(sx * 0.835, 1.34, -0.2), 0.08, trimMat);
    }

    // Tinted transparent windows (the seated character stays visible inside)
    const windshield = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.865), glassMat);
    windshield.position.set(0, 0.98, 0.64);
    windshield.rotation.x = -0.588;
    const rearWindow = new THREE.Mesh(new THREE.PlaneGeometry(1.44, 0.79), glassMat);
    rearWindow.position.set(0, 0.97, -1.14);
    rearWindow.rotation.x = 0.588;
    bodyMesh.add(windshield, rearWindow);

    const sideWinShape = new THREE.Shape();
    sideWinShape.moveTo(-0.86, 0.63);
    sideWinShape.lineTo(-0.43, 1.31);
    sideWinShape.lineTo(0.9, 1.31);
    sideWinShape.lineTo(1.32, 0.64);
    sideWinShape.closePath();
    const sideWinGeo = new THREE.ShapeGeometry(sideWinShape);
    sideWinGeo.rotateY(Math.PI / 2);
    for (const sx of [-0.838, 0.838]) {
      const sideWin = new THREE.Mesh(sideWinGeo, glassMat);
      sideWin.position.x = sx;
      bodyMesh.add(sideWin);
    }

    // Wheel arch flares
    for (const wx of [-0.84, 0.84]) {
      for (const wz of [1.34, -1.34]) {
        const arch = new THREE.Mesh(
          new THREE.TorusGeometry(0.41, 0.06, 6, 12, Math.PI),
          trimMat
        );
        arch.rotation.y = Math.PI / 2;
        arch.position.set(wx, 0.06, wz);
        bodyMesh.add(arch);
      }
    }

    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.2, 0.08), chromeMat);
    grille.position.set(0, 0.27, 2.04);

    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 0.14), trimMat);
    bumperF.position.set(0, 0.04, 2.02);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 0.14), trimMat);
    bumperR.position.set(0, 0.04, -2.03);

    // Rajkot GJ-03 number plate
    const plateCanvas = document.createElement('canvas');
    plateCanvas.width = 256;
    plateCanvas.height = 64;
    const pctx = plateCanvas.getContext('2d')!;
    pctx.fillStyle = isCab ? '#facc15' : '#f8fafc';
    pctx.fillRect(0, 0, 256, 64);
    pctx.fillStyle = '#0f172a';
    pctx.font = 'bold 26px monospace';
    pctx.textAlign = 'center';
    const serial = [...id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 10000, 0);
    pctx.fillText(`GJ 03 RK ${String(serial).padStart(4, '0')}`, 128, 40);
    pctx.font = '9px sans-serif';
    pctx.fillText('FICTIONAL', 128, 57);
    const plateTex = new THREE.CanvasTexture(plateCanvas);
    plateTex.colorSpace = THREE.SRGBColorSpace;
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 });
    const plateF = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.12), plateMat);
    plateF.position.set(0, 0.14, 2.105);
    const plateR = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.12), plateMat);
    plateR.rotation.y = Math.PI;
    plateR.position.set(0, 0.26, -2.095);

    for (const sx of [-0.94, 0.94]) {
      const mirror = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.1, 4, 6), paintMat);
      mirror.rotation.z = Math.PI / 2;
      mirror.position.set(sx, 0.64, 0.76);
      const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.03), trimMat);
      mirrorArm.position.set(sx * 0.93, 0.61, 0.74);
      bodyMesh.add(mirror, mirrorArm);
    }

    for (const sx of [-0.62, 0.62]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.08), headLightMat);
      hl.position.set(sx, 0.35, 2.03);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.08), tailLightMat);
      tl.position.set(sx, 0.38, -2.03);
      const rl = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.08), reverseLightMat);
      rl.position.set(sx * 0.65, 0.38, -2.03);
      bodyMesh.add(hl, tl, rl);
    }

    if (isCab) {
      const cabSign = new THREE.Mesh(
        new THREE.BoxGeometry(0.52, 0.14, 0.22),
        new THREE.MeshStandardMaterial({
          color: 0x18181b,
          emissive: new THREE.Color(0xfacc15),
          emissiveIntensity: 0.85,
        })
      );
      cabSign.position.set(0, 1.53, -0.25);
      bodyMesh.add(cabSign);
    }

    const headSpot: THREE.SpotLight | undefined = undefined;

    // ---- Interior: seats, dashboard & steering wheel (visible through windows and in first-person) ----
    const addBox = (
      w: number,
      h: number,
      d: number,
      x: number,
      y: number,
      z: number,
      mat: THREE.Material,
      rx = 0,
      cast = false
    ): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.rotation.x = rx;
      m.castShadow = cast;
      m.receiveShadow = true;
      bodyMesh.add(m);
      return m;
    };
    // Driver seat (cushion top at y = 0.37, matches the character seat anchor)
    addBox(0.46, 0.12, 0.5, -0.35, 0.31, -0.27, seatFabricMat);
    addBox(0.46, 0.56, 0.1, -0.35, 0.65, -0.53, seatFabricMat, -0.08);
    addBox(0.26, 0.16, 0.09, -0.35, 1.04, -0.59, seatFabricMat, -0.08);
    addBox(0.46, 0.1, 0.46, -0.35, 0.15, -0.27, interiorMat);
    // Passenger seat
    addBox(0.46, 0.12, 0.5, 0.35, 0.31, -0.27, seatFabricMat);
    addBox(0.46, 0.56, 0.1, 0.35, 0.65, -0.53, seatFabricMat, -0.08);
    addBox(0.26, 0.16, 0.09, 0.35, 1.04, -0.59, seatFabricMat, -0.08);
    addBox(0.46, 0.1, 0.46, 0.35, 0.15, -0.27, interiorMat);
    // Rear bench
    addBox(1.3, 0.12, 0.46, 0, 0.34, -1.0, seatFabricMat);
    addBox(1.3, 0.54, 0.1, 0, 0.68, -1.24, seatFabricMat, -0.1);

    // Dashboard & steering wheel (hands of the Driving_Loop pose rest near the wheel sides)
    addBox(1.42, 0.22, 0.36, 0, 0.73, 0.58, trimMat, 0, true);
    const steeringWheel = new THREE.Group();
    steeringWheel.position.set(-0.35, 0.8, 0.16);
    steeringWheel.rotation.x = -0.45;
    const swRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.18, 0.022, 8, 18),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 })
    );
    const swSpoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.035, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x475569 })
    );
    const swHub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.055, 0.055, 0.04, 10),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5 })
    );
    swHub.rotation.x = Math.PI / 2;
    steeringWheel.add(swRing, swSpoke, swHub);
    bodyMesh.add(steeringWheel);
    this.addBeam(bodyMesh, new THREE.Vector3(-0.35, 0.77, 0.2), new THREE.Vector3(-0.35, 0.74, 0.56), 0.05, trimMat);

    bodyMesh.add(grille, bumperF, bumperR, plateF, plateR);
    const indicatorMats = [-1, 1].map(() => new THREE.MeshStandardMaterial({
      color: 0xffa51f, emissive: 0xff8100, emissiveIntensity: 0, roughness: 0.35,
    })) as [THREE.MeshStandardMaterial, THREE.MeshStandardMaterial];
    for (const [index, side] of [-1, 1].entries()) {
      for (const end of [-1, 1]) {
        const lamp = new THREE.Mesh(new THREE.PlaneGeometry(0.12, 0.07), indicatorMats[index]);
        lamp.position.set(side * 0.78, 0.35, end * 2.085);
        if (end < 0) lamp.rotation.y = Math.PI;
        bodyMesh.add(lamp);
      }
    }
    this.scene.add(meshGroup);

    chassisBody.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      const hit = this.vehicles.find(item => item.chassisBody === chassisBody);
      if (hit) this.handleImpact(hit, impact);
    });

    const wheelMeshes = vehicle.wheelInfos.map((wi) => this.createWheelMesh(wi.radius, 0.25));

    const record: DrivableVehicle = {
      id,
      label,
      kind: 'car',
      playerDrivable,
      chassisBody,
      vehicle,
      meshGroup,
      bodyMesh,
      wheelMeshes,
      headLightMat,
      tailLightMat,
      reverseLightMat,
      headSpot,
      steeringWheel,
      seatMount: this.createSeatMount(bodyMesh, new THREE.Vector3(-0.35, 0.37, -0.26)),
      cockpitEyeLocal: new THREE.Vector3(-0.35, 1.1, -0.19),
      maxSteer: 0.56,
      indicatorMats,
      engineForce: 3600,
      brakeForce: 145,
      topSpeedKmh: 165,
      steerState: 0,
      throttleState: 0,
      ...this.baseRuntimeState(),
    };
    this.vehicles.push(record);
    return record;
  }

  public spawnMotorcycle(
    id: string,
    label: string,
    x: number,
    z: number,
    yaw = 0,
    colorHex = 0xdc2626,
    playerDrivable = true
  ): DrivableVehicle {
    const chassisBody = new CANNON.Body({
      mass: 260,
      material: this.physics.chassisMaterial,
      linearDamping: 0.02,
      angularDamping: 0.45,
      collisionFilterGroup: COLLISION_GROUPS.VEHICLE,
      collisionFilterMask: -1,
    });
    chassisBody.addShape(new CANNON.Box(new CANNON.Vec3(0.28, 0.28, 0.78)), new CANNON.Vec3(0, 0.38, 0));
    chassisBody.position.set(x, 0.72, z);
    chassisBody.quaternion.setFromEuler(0, yaw, 0);
    chassisBody.allowSleep = false;

    const vehicle = new CANNON.RaycastVehicle({
      chassisBody,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });

    const wheelOpts = {
      radius: 0.32,
      directionLocal: new CANNON.Vec3(0, -1, 0),
      suspensionStiffness: 56,
      suspensionRestLength: 0.27,
      frictionSlip: 3.8,
      dampingRelaxation: 4.2,
      dampingCompression: 5.4,
      maxSuspensionForce: 45000,
      rollInfluence: 0.02,
      axleLocal: new CANNON.Vec3(-1, 0, 0),
      chassisConnectionPointLocal: new CANNON.Vec3(),
      maxSuspensionTravel: 0.22,
      customSlidingRotationalSpeed: -30,
      useCustomSlidingRotationalSpeed: true,
    };

    wheelOpts.chassisConnectionPointLocal.set(0, -0.05, 0.74);
    vehicle.addWheel({ ...wheelOpts });
    wheelOpts.chassisConnectionPointLocal.set(0, -0.05, -0.74);
    vehicle.addWheel({ ...wheelOpts });
    vehicle.addToWorld(this.physics.world);

    const meshGroup = new THREE.Group();
    const bodyMesh = new THREE.Group();
    meshGroup.add(bodyMesh);

    const paintMat = new THREE.MeshPhysicalMaterial({
      color: colorHex,
      roughness: 0.24,
      metalness: 0.45,
      clearcoat: 0.85,
    });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.48, metalness: 0.7 });
    const chromeMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.2, metalness: 0.92 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.88 });
    const headLightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff1c2),
      emissiveIntensity: 0.35,
    });
    const tailLightMat = new THREE.MeshStandardMaterial({
      color: 0x991b1b,
      emissive: new THREE.Color(0xef4444),
      emissiveIntensity: 0.25,
    });
    const reverseLightMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9 });

    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.32, 1.35), frameMat);
    frame.position.set(0, 0.16, 0);
    frame.castShadow = true;

    const tank = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.32, 4, 8), paintMat);
    tank.rotation.x = Math.PI / 2;
    tank.position.set(0, 0.44, 0.22);
    tank.castShadow = true;

    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.14, 0.72), seatMat);
    seat.position.set(0, 0.38, -0.32);

    const exhaustL = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.85, 8), chromeMat);
    exhaustL.rotation.x = Math.PI / 2;
    exhaustL.position.set(-0.2, 0.1, -0.45);
    const exhaustR = exhaustL.clone();
    exhaustR.position.x = 0.2;

    const fork = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.78, 8), chromeMat);
    fork.position.set(0, 0.38, 0.64);
    fork.rotation.x = -0.3;

    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.78, 8), frameMat);
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 0.92, 0.26);

    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.12, 10), headLightMat);
    hl.rotation.x = Math.PI / 2;
    hl.position.set(0, 0.58, 0.76);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.06), tailLightMat);
    tl.position.set(0, 0.38, -0.82);

    const headSpot: THREE.SpotLight | undefined = undefined;

    bodyMesh.add(frame, tank, seat, exhaustL, exhaustR, fork, handlebar, hl, tl);
    this.scene.add(meshGroup);

    chassisBody.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      const hit = this.vehicles.find(item => item.chassisBody === chassisBody);
      if (hit) this.handleImpact(hit, impact);
    });

    const wheelMeshes = vehicle.wheelInfos.map((wi) => this.createWheelMesh(wi.radius, 0.15));

    const record: DrivableVehicle = {
      id,
      label,
      kind: 'motorcycle',
      playerDrivable,
      chassisBody,
      vehicle,
      meshGroup,
      bodyMesh,
      wheelMeshes,
      headLightMat,
      tailLightMat,
      reverseLightMat,
      headSpot,
      seatMount: this.createSeatMount(bodyMesh, new THREE.Vector3(0, 0.45, -0.15)),
      cockpitEyeLocal: new THREE.Vector3(0, 1.15, 0.08),
      maxSteer: 0.5,
      engineForce: 1550,
      brakeForce: 58,
      topSpeedKmh: 150,
      steerState: 0,
      throttleState: 0,
      ...this.baseRuntimeState(),
    };
    this.vehicles.push(record);
    return record;
  }

  public spawnAutoRickshaw(
    id: string,
    label: string,
    x: number,
    z: number,
    yaw = 0
  ): DrivableVehicle {
    const chassisBody = new CANNON.Body({
      mass: 430,
      material: this.physics.chassisMaterial,
      linearDamping: 0.03,
      angularDamping: 0.3,
      collisionFilterGroup: COLLISION_GROUPS.VEHICLE,
      collisionFilterMask: -1,
    });
    chassisBody.addShape(new CANNON.Box(new CANNON.Vec3(0.66, 0.45, 1.16)), new CANNON.Vec3(0, 0.35, 0));
    chassisBody.position.set(x, 0.72, z);
    chassisBody.quaternion.setFromEuler(0, yaw, 0);
    chassisBody.allowSleep = false;

    const vehicle = new CANNON.RaycastVehicle({
      chassisBody,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });

    const wheelOpts = {
      radius: 0.27,
      directionLocal: new CANNON.Vec3(0, -1, 0),
      suspensionStiffness: 50,
      suspensionRestLength: 0.25,
      frictionSlip: 3.4,
      dampingRelaxation: 3.8,
      dampingCompression: 5.0,
      maxSuspensionForce: 45000,
      rollInfluence: 0.04,
      axleLocal: new CANNON.Vec3(-1, 0, 0),
      chassisConnectionPointLocal: new CANNON.Vec3(),
      maxSuspensionTravel: 0.2,
      customSlidingRotationalSpeed: -30,
      useCustomSlidingRotationalSpeed: true,
    };

    // 3-wheel layout: front center + rear left + rear right
    const coords: [number, number, number][] = [
      [0, -0.04, 0.94],
      [-0.62, -0.04, -0.82],
      [0.62, -0.04, -0.82],
    ];
    for (const [wx, wy, wz] of coords) {
      wheelOpts.chassisConnectionPointLocal.set(wx, wy, wz);
      vehicle.addWheel({ ...wheelOpts });
    }
    vehicle.addToWorld(this.physics.world);

    const meshGroup = new THREE.Group();
    const bodyMesh = new THREE.Group();
    meshGroup.add(bodyMesh);

    const yellowMat = new THREE.MeshPhysicalMaterial({ color: 0xfacc15, roughness: 0.28, clearcoat: 0.65 });
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.86 });
    const glassMat = new THREE.MeshPhysicalMaterial({ color: 0x0f172a, roughness: 0.08, clearcoat: 1.0, transparent: true, opacity: 0.6 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.78 });
    const seatMat = new THREE.MeshStandardMaterial({ color: 0x451a03, roughness: 0.85 });
    const headLightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: new THREE.Color(0xfff1c2), emissiveIntensity: 0.35 });
    const tailLightMat = new THREE.MeshStandardMaterial({ color: 0x991b1b, emissive: new THREE.Color(0xef4444), emissiveIntensity: 0.25 });
    const reverseLightMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, emissive: new THREE.Color(0xffffff), emissiveIntensity: 0.0 });

    const bodyProfile = new THREE.Shape();
    bodyProfile.moveTo(-1.12, -0.04);
    bodyProfile.lineTo(1.1, -0.04);
    bodyProfile.lineTo(1.22, 0.44);
    bodyProfile.lineTo(0.86, 0.74);
    bodyProfile.lineTo(0.66, 0.74);
    bodyProfile.lineTo(0.66, 0.34);
    bodyProfile.lineTo(-1.14, 0.34);
    bodyProfile.closePath();
    const bodyGeo = new THREE.ExtrudeGeometry(bodyProfile, { depth: 1.24, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2 });
    bodyGeo.translate(0, 0, -0.62);
    bodyGeo.rotateY(-Math.PI / 2);
    const lowerBody = new THREE.Mesh(bodyGeo, yellowMat);
    lowerBody.castShadow = true;

    const canopy = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.09, 1.92), canopyMat);
    canopy.position.set(0, 1.49, -0.22);
    const back = new THREE.Mesh(new THREE.BoxGeometry(1.28, 1.12, 0.08), canopyMat);
    back.position.set(0, 0.9, -1.12);
    const saddle = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.4), seatMat);
    saddle.position.set(0, 0.42, 0.08);
    bodyMesh.add(back, saddle);
    for (const x of [-0.56, 0.56]) {
      this.addBeam(bodyMesh, new THREE.Vector3(x, 0.7, 0.92), new THREE.Vector3(x, 1.46, 0.68), 0.05, trimMat);
    }
    canopy.castShadow = true;

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.5, 0.05), glassMat);
    windshield.position.set(0, 1.08, 0.78);
    windshield.rotation.x = -0.34;

    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.68, 8), trimMat);
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 0.94, 0.49);

    const passengerBench = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.22, 0.44), seatMat);
    passengerBench.position.set(0, 0.44, -0.58);

    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.1, 10), headLightMat);
    hl.rotation.x = Math.PI / 2;
    hl.position.set(0, 0.44, 1.24);

    for (const sx of [-0.46, 0.46]) {
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.06), tailLightMat);
      tl.position.set(sx, 0.34, -1.18);
      const rl = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.06), reverseLightMat);
      rl.position.set(sx * 0.6, 0.34, -1.18);
      bodyMesh.add(tl, rl);
    }

    const headSpot: THREE.SpotLight | undefined = undefined;

    bodyMesh.add(lowerBody, canopy, windshield, handlebar, passengerBench, hl);
    this.scene.add(meshGroup);

    chassisBody.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      const hit = this.vehicles.find(item => item.chassisBody === chassisBody);
      if (hit) this.handleImpact(hit, impact);
    });

    const wheelMeshes = vehicle.wheelInfos.map((wi) => this.createWheelMesh(wi.radius, 0.16));

    const record: DrivableVehicle = {
      id,
      label,
      kind: 'autorickshaw',
      playerDrivable: false,
      chassisBody,
      vehicle,
      meshGroup,
      bodyMesh,
      wheelMeshes,
      headLightMat,
      tailLightMat,
      reverseLightMat,
      headSpot,
      seatMount: this.createSeatMount(bodyMesh, new THREE.Vector3(0, 0.47, 0.08)),
      steeringWheel: handlebar,
      cockpitEyeLocal: new THREE.Vector3(0, 1.06, 0.28),
      maxSteer: 0.58,
      engineForce: 2900,
      brakeForce: 62,
      topSpeedKmh: 85,
      steerState: 0,
      throttleState: 0,
      ...this.baseRuntimeState(),
    };
    this.vehicles.push(record);
    return record;
  }

  public tryToggleVehicle(playerPos: THREE.Vector3): {
    action: 'entered' | 'exited' | 'none';
    vehicle?: DrivableVehicle;
    exitPos?: THREE.Vector3;
  } {
    if (this.activeVehicle) {
      const v = this.activeVehicle;
      for (let i = 0; i < v.vehicle.wheelInfos.length; i++) {
        v.vehicle.applyEngineForce(0, i);
        v.vehicle.setBrake(v.brakeForce * 0.5, i);
      }
      v.engineOn = false;
      v.hazardOn = false;
      v.manualIndicator = 0;
      this.sound.playEngineStop();
      this.activeVehicle = null;
      this.camInitialized = false;

      // Safe exit side check against buildings
      const candidates = [new THREE.Vector3(-2.1, 0.4, 0), new THREE.Vector3(2.1, 0.4, 0)];
      let exitPos = v.meshGroup.position.clone().add(new THREE.Vector3(0, 0.8, 0));
      for (const offset of candidates) {
        const worldOff = offset.clone().applyQuaternion(v.meshGroup.quaternion);
        const testPos = v.meshGroup.position.clone().add(worldOff);
        const res = new CANNON.RaycastResult();
        this.physics.world.raycastClosest(
          new CANNON.Vec3(v.meshGroup.position.x, v.meshGroup.position.y + 0.8, v.meshGroup.position.z),
          new CANNON.Vec3(testPos.x, v.meshGroup.position.y + 0.8, testPos.z),
          { collisionFilterMask: COLLISION_GROUPS.BUILDING, skipBackfaces: true },
          res
        );
        if (!res.hasHit) {
          this.physics.world.raycastClosest(
            new CANNON.Vec3(testPos.x, testPos.y + 0.5, testPos.z),
            new CANNON.Vec3(testPos.x, testPos.y - 2, testPos.z),
            { collisionFilterMask: COLLISION_GROUPS.GROUND | COLLISION_GROUPS.BRIDGE },
            res
          );
          if (res.hasHit) testPos.y = res.hitPointWorld.y + 0.01;
          exitPos = testPos;
          break;
        }
      }
      return { action: 'exited', vehicle: v, exitPos };
    }

    let nearest: DrivableVehicle | null = null;
    let bestD = 5.2;
    for (const v of this.vehicles) {
      if (!v.playerDrivable) continue;
      const p = v.chassisBody.position;
      const d = Math.hypot(p.x - playerPos.x, p.y - playerPos.y, p.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        nearest = v;
      }
    }
    if (!nearest) return { action: 'none' };

    this.activateVehicle(nearest);
    return { action: 'entered', vehicle: nearest };
  }

  private activateVehicle(v: DrivableVehicle): void {
    const previous = this.activeVehicle;
    if (previous && previous !== v) {
      previous.engineOn = false;
      previous.indicator = 0;
      previous.hazardOn = false;
      previous.manualIndicator = 0;
      for (let i = 0; i < previous.vehicle.wheelInfos.length; i++) {
        previous.vehicle.applyEngineForce(0, i);
        previous.vehicle.setBrake(previous.brakeForce * 0.5, i);
      }
    }
    this.modeBlend = 0;
    this.previousSpeed = 0;
    this.cameraSurge = 0;
    this.activeVehicle = v;
    this.setCameraMode('third');
    this.currentCamDist = this.camDistance;
    this.surfaceTimer = 0.12;
    this.camOrbitYaw = 0;
    this.camPitch = v.kind === 'motorcycle' ? 0.22 : 0.25;
    this.camDistance = v.chaseDistance ?? (v.kind === 'motorcycle' ? 5.4 : 7.6);
    this.camInitialized = false;
    // Entering starts the engine; it can then be stopped with the engine key.
    v.engineOn = true;
    this.sound.playEngineStart(v.audioProfile ?? v.kind);
  }

  public enterVehicleById(id: string, x?: number, y?: number, z?: number, yaw?: number): DrivableVehicle | null {
    const v = this.vehicles.find((item) => item.id === id);
    if (!v || !v.playerDrivable) return null;
    if (x !== undefined && y !== undefined && z !== undefined) {
      this.repositionVehicle(id, x, y, z, yaw);
    }
    this.activateVehicle(v);
    return v;
  }

  public repositionVehicle(
    id: string,
    x: number,
    y: number,
    z: number,
    yaw?: number
  ): DrivableVehicle | null {
    const v = this.vehicles.find((item) => item.id === id && item.playerDrivable);
    if (!v) return null;
    v.chassisBody.position.set(x, y, z);
    v.chassisBody.velocity.set(0, 0, 0);
    v.chassisBody.angularVelocity.set(0, 0, 0);
    if (yaw !== undefined) {
      v.chassisBody.quaternion.setFromEuler(0, yaw, 0);
    }
    v.chassisBody.aabbNeedsUpdate = true;
    v.throttleState = 0;
    v.steerState = 0;
    for (let wi = 0; wi < v.vehicle.wheelInfos.length; wi++) {
      v.vehicle.applyEngineForce(0, wi);
      v.vehicle.setBrake(v.brakeForce * 0.4, wi);
    }
    v.meshGroup.position.set(x, y, z);
    v.meshGroup.quaternion.set(
      v.chassisBody.quaternion.x,
      v.chassisBody.quaternion.y,
      v.chassisBody.quaternion.z,
      v.chassisBody.quaternion.w
    );
    return v;
  }

  public getPlayerVehiclePoses(): Record<string, { x: number; y: number; z: number; yaw: number }> {
    const out: Record<string, { x: number; y: number; z: number; yaw: number }> = {};
    for (const v of this.getDrivableVehicles()) {
      const euler = new THREE.Euler().setFromQuaternion(
        new THREE.Quaternion(
          v.chassisBody.quaternion.x,
          v.chassisBody.quaternion.y,
          v.chassisBody.quaternion.z,
          v.chassisBody.quaternion.w
        ),
        'YXZ'
      );
      out[v.id] = {
        x: v.chassisBody.position.x,
        y: v.chassisBody.position.y,
        z: v.chassisBody.position.z,
        yaw: euler.y,
      };
    }
    return out;
  }

  public honkActive(): boolean {
    if (!this.activeVehicle) return false;
    this.sound.playHorn(this.activeVehicle.audioProfile ?? this.activeVehicle.kind, 1.0);
    return true;
  }

  public tuneActiveVehicle(): string | null {
    const v = this.activeVehicle;
    if (!v) return null;
    v.engineForce = Math.round(v.engineForce * 1.18);
    v.topSpeedKmh = Math.min(220, v.topSpeedKmh + 20);
    v.chassisBody.velocity.set(0, 0, 0);
    return v.label;
  }

  public flipActiveVehicle(): void {
    const v = this.activeVehicle;
    if (!v) return;
    const euler = new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion(
        v.chassisBody.quaternion.x,
        v.chassisBody.quaternion.y,
        v.chassisBody.quaternion.z,
        v.chassisBody.quaternion.w
      ),
      'YXZ'
    );
    v.chassisBody.position.y += 1.3;
    v.chassisBody.quaternion.setFromEuler(0, euler.y, 0);
    v.chassisBody.angularVelocity.set(0, 0, 0);
  }

  public update(dt: number, camera: THREE.PerspectiveCamera, nightFactor: number): void {
    this.elapsed += dt;
    const active = this.activeVehicle;
    this.surfaceTimer += dt;
    if (active && this.surfaceSampler && this.surfaceTimer >= 0.12) {
      this.surfaceTimer = 0;
      active.surface = this.surfaceSampler(active.meshGroup.position.x, active.meshGroup.position.z);
    }
    const surface = active?.surface ?? this.neutralSurface;
    const perf = active ? this.services?.getPerformance(active.id) : null;
    let rawThrottle = 0;
    let steerInput = 0;
    let handbrake = false;

    if (active && this.inputEnabled) {
      if (this.keys.has(this.bindings.forward) || this.keys.has('ArrowUp')) rawThrottle += 1;
      if (this.keys.has(this.bindings.backward) || this.keys.has('ArrowDown')) rawThrottle -= 1;
      if (this.keys.has(this.bindings.left) || this.keys.has('ArrowLeft')) steerInput += 1;
      if (this.keys.has(this.bindings.right) || this.keys.has('ArrowRight')) steerInput -= 1;
      rawThrottle = THREE.MathUtils.clamp(rawThrottle + touchInput.throttle, -1, 1);
      steerInput = THREE.MathUtils.clamp(steerInput + touchInput.steer * this.steeringSensitivity, -1, 1);
      handbrake = touchInput.handbrake || this.keys.has(this.bindings.jump) || this.keys.has('Space');
      if (this.controllerEnabled && navigator.getGamepads) {
        const pads = navigator.getGamepads();
        const pad = pads?.[0];
        if (pad) {
          const sx = Math.abs(pad.axes[0] ?? 0) > 0.14 ? (pad.axes[0] ?? 0) : 0;
          const rt = pad.buttons[7]?.value ?? 0;
          const lt = pad.buttons[6]?.value ?? 0;
          if (Math.abs(sx) > 0) steerInput = THREE.MathUtils.clamp(steerInput - sx, -1, 1);
          if (rt > 0.08 || lt > 0.08) rawThrottle = THREE.MathUtils.clamp(rawThrottle + rt - lt, -1, 1);
          if (pad.buttons[0]?.pressed || pad.buttons[1]?.pressed) handbrake = true;
          const rx = Math.abs(pad.axes[2] ?? 0) > 0.16 ? (pad.axes[2] ?? 0) : 0;
          const ry = Math.abs(pad.axes[3] ?? 0) > 0.16 ? (pad.axes[3] ?? 0) : 0;
          if (rx !== 0 || ry !== 0) this.orbitBy(rx * 18, ry * 14);
        }
      }

      // Snappy throttle & responsive speed-mapped steering
      active.throttleState += (rawThrottle - active.throttleState) * (1 - Math.exp(-6 * dt));

      const speedKmh = this.getSpeedKmh();
      const speedSteerScale = THREE.MathUtils.clamp(1 / (1 + (speedKmh / 55) ** 2), 0.18, 1);
      const targetSteer = steerInput * active.maxSteer * speedSteerScale;
      const steerRate = Math.abs(steerInput) > 0.01 ? 12 : 15;
      active.steerState += (targetSteer - active.steerState) * (1 - Math.exp(-steerRate * dt));

      const fwd = new CANNON.Vec3(0, 0, 1);
      active.chassisBody.quaternion.vmult(fwd, fwd);
      const forwardSpeed = active.chassisBody.velocity.dot(fwd);

      const isBraking =
        touchInput.brake ||
        handbrake ||
        (rawThrottle < 0 && forwardSpeed > 0.25) ||
        (rawThrottle > 0 && forwardSpeed < -0.25);
      const isReversing = active.engineOn && !isBraking && rawThrottle < -0.05;
      let gearbox = this.gearboxes.get(active);
      if (!gearbox) { gearbox = new Transmission(); this.gearboxes.set(active, gearbox); }
      if (gearbox.update(dt, speedKmh, rawThrottle, isReversing)) this.sound.playGearShift();
      const acceleration = dt > 0 ? (forwardSpeed - this.previousSpeed) / dt : 0;
      this.previousSpeed = forwardSpeed;
      this.cameraSurge = THREE.MathUtils.damp(this.cameraSurge,
        THREE.MathUtils.clamp(acceleration * 0.012, -0.10, 0.10), 4, dt);

      const maxReached =
        (speedKmh >= active.topSpeedKmh && rawThrottle > 0) ||
        (isReversing && Math.abs(forwardSpeed) * 3.6 >= 25);

      let force = 0;
      if (active.engineOn && !isBraking && !maxReached && rawThrottle * active.throttleState > 0) {
        force = active.throttleState * active.engineForce
          * (isReversing ? (active.kind === 'motorcycle' ? 0.28 : 0.5) : gearbox.torqueScale)
          * (perf?.engine ?? 1);
      }

      // In cannon-es (indexForwardAxis=2, axleLocal=(-1,0,0)), negative engineForce drives forward (+Z)
      const driveForce = -force;
      if (active.kind === 'car') {
        active.vehicle.setSteeringValue(active.steerState, 0);
        active.vehicle.setSteeringValue(active.steerState, 1);
        active.vehicle.applyEngineForce(driveForce * 0.5, 0);
        active.vehicle.applyEngineForce(driveForce * 0.5, 1);
        active.vehicle.applyEngineForce(0, 2);
        active.vehicle.applyEngineForce(0, 3);
      } else if (active.kind === 'autorickshaw') {
        active.vehicle.setSteeringValue(active.steerState, 0);
        active.vehicle.applyEngineForce(0, 0);
        active.vehicle.applyEngineForce(driveForce * 0.5, 1);
        active.vehicle.applyEngineForce(driveForce * 0.5, 2);
      } else {
        active.vehicle.setSteeringValue(active.steerState, 0);
        active.vehicle.applyEngineForce(0, 0);
        active.vehicle.applyEngineForce(driveForce, 1);
      }

      const brakingScale = perf?.braking ?? 1;
      const bForce = handbrake
        ? active.brakeForce * 1.35 * brakingScale
        : isBraking
          ? active.brakeForce * brakingScale
          : Math.abs(rawThrottle) < 0.05
            ? 2.8
            : 0;

      if (!this.grip.has(active)) this.grip.set(active, active.vehicle.wheelInfos.map(w => w.frictionSlip));
      const baseGrip = this.grip.get(active)!;
      for (let i = 0; i < active.vehicle.wheelInfos.length; i++) {
        const rear = active.kind === 'car' ? i >= 2 : i >= 1;
        const wheel = active.vehicle.wheelInfos[i];
        const brakeBias = active.kind === 'motorcycle' ? (rear ? 0.6 : 1.4) : (rear ? 0.8 : 1.2);
        active.vehicle.setBrake(handbrake ? (rear ? bForce : 0) : bForce * brakeBias * surface.grip, i);
        const handbrakeGrip = handbrake && rear && speedKmh > 8 ? 0.42 : 1;
        const surfaceGrip = surface.grip * (perf?.grip ?? 1);
        const targetGrip = baseGrip[i] * handbrakeGrip * surfaceGrip;
        wheel.frictionSlip = THREE.MathUtils.damp(wheel.frictionSlip, targetGrip, 10, dt);
      }
      const skid = active.vehicle.wheelInfos.some(w => w.raycastResult.hasHit && w.skidInfo < 0.75);
      this.lastSkidding = skid;
      if (speedKmh > 12 && skid) this.sound.playSkid(Math.min(1, speedKmh / 60));

      // Loose surfaces and water add rolling resistance; breakers and curbs
      // add suspension travel and a spring/damper sound at the crossing.
      if (surface.drag > 0 && Math.abs(forwardSpeed) > 0.2) {
        active.chassisBody.velocity.scale(-surface.drag * active.chassisBody.mass, this.physicsScratchA);
        active.chassisBody.force.vadd(this.physicsScratchA, active.chassisBody.force);
      }
      const lastBump = this.bumpCooldown.get(active) ?? 0;
      if (this.elapsed - lastBump > 0.25 && speedKmh > 5 &&
          active.vehicle.wheelInfos.some(w => w.raycastResult.hasHit && w.suspensionRelativeVelocity < -1.4)) {
        this.bumpCooldown.set(active, this.elapsed);
        this.sound.playSuspension(0.6);
        this.cameraTrauma = Math.min(1, this.cameraTrauma + 0.15);
      }

      this.lastBraking = isBraking;
      this.lastReversing = isReversing;
      this.lastThrottle = rawThrottle;
      this.lastHandbrake = handbrake;

      if (active.steeringWheel) {
        if (active.kind === 'car') {
          active.steeringWheel.rotation.z = active.steerState * 2.2;
        } else {
          active.steeringWheel.rotation.y = active.steerState * 0.7;
        }
      }

      active.tailLightMat.emissiveIntensity = isBraking ? 3.2 : 0.35 + nightFactor * 0.9;
      active.reverseLightMat.emissiveIntensity = isReversing ? 2.4 : 0.0;
      if (!active.manualIndicator) {
        active.indicator = Math.abs(steerInput) > 0.25 ? (steerInput > 0 ? -1 : 1) : 0;
      } else {
        active.indicator = active.manualIndicator;
      }
    } else {
      this.lastBraking = false;
      this.lastReversing = false;
      this.lastThrottle = 0;
      this.lastHandbrake = false;
      this.lastSkidding = false;
    }

    this.sound.updateEngine(
      active && active.engineOn ? (active.audioProfile ?? active.kind) : null,
      this.getSpeedKmh(), active && active.engineOn ? rawThrottle : 0,
      active ? this.gearboxes.get(active)?.rpm : undefined
    );
    if (active?.isEmergency && active.sirenOn) {
      this.sound.playSirenPulse(active.assetKey === 'ambulance');
    }

    // Sync all vehicles (motorcycle stabilization runs in physics preStep)
    for (const v of this.vehicles) {
      const distance = camera.position.distanceTo(v.meshGroup.position);
      const sirenActive = Boolean(v.isEmergency && v.sirenOn);
      v.asset?.update(distance, nightFactor, v === active && this.lastBraking,
        v === active && this.lastReversing, v.indicator ?? 0, this.elapsed, sirenActive);
      v.indicatorMats?.forEach((mat, i) => {
        mat.emissiveIntensity = Math.floor(this.elapsed / 0.42) % 2 === 0 &&
          (v.indicator === 2 || v.indicator === (i === 0 ? -1 : 1)) ? 3 : 0;
      });
      if (v !== active) {
        v.tailLightMat.emissiveIntensity = 0.2 + nightFactor * 0.8;
        v.reverseLightMat.emissiveIntensity = 0;
      }
      const state = v.playerDrivable ? this.services?.get(v.id) : undefined;
      const lightsOn = v === active ? (v.headlightsOn ?? nightFactor > 0.35) : nightFactor > 0.35;
      v.headLightMat.emissiveIntensity = state?.headlightsBroken
        ? (Math.sin(this.elapsed * 31 + v.id.length) > 0.93 ? 0.32 : 0.02)
        : lightsOn ? 0.5 + nightFactor * 2.4 : 0.05;
      for (const lamp of v.asset?.lights.Headlamp ?? []) {
        lamp.emissiveIntensity = v.headLightMat.emissiveIntensity;
      }
      if (v.playerDrivable && v.visualMaterials) {
        const wear = THREE.MathUtils.clamp(1 - (state?.condition ?? 100) / 100, 0, 1) * 0.34;
        for (const visual of v.visualMaterials) {
          visual.mat.color.copy(visual.base).lerp(DAMAGE_COLOR, wear);
          if (visual.mat.transparent) {
            visual.mat.opacity = state?.windowsBroken ? visual.opacity * 0.72 : visual.opacity;
          }
        }
      }

      v.meshGroup.position.set(
        v.chassisBody.position.x,
        v.chassisBody.position.y,
        v.chassisBody.position.z
      );
      v.meshGroup.quaternion.set(
        v.chassisBody.quaternion.x,
        v.chassisBody.quaternion.y,
        v.chassisBody.quaternion.z,
        v.chassisBody.quaternion.w
      );

      for (let i = 0; i < v.vehicle.wheelInfos.length; i++) {
        v.vehicle.updateWheelTransform(i);
        const t = v.vehicle.wheelInfos[i].worldTransform;
        v.wheelMeshes[i].position.set(t.position.x, t.position.y, t.position.z);
        v.wheelMeshes[i].quaternion.set(
          t.quaternion.x,
          t.quaternion.y,
          t.quaternion.z,
          t.quaternion.w
        );
      }
    }

    // Position the single shared headlamp SpotLight & siren PointLight on the active vehicle
    if (active) {
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(active.meshGroup.quaternion);
      const frontDist = active.kind === 'motorcycle' ? 1.0 : active.assetKey === 'bus' ? 3.5 : active.assetKey === 'truck' ? 3.0 : 2.0;
      this.activeHeadSpot.position.copy(active.meshGroup.position).addScaledVector(fwd, frontDist).add(new THREE.Vector3(0, 0.45, 0));
      this.activeHeadTarget.position.copy(active.meshGroup.position).addScaledVector(fwd, frontDist + 24.0).add(new THREE.Vector3(0, -0.35, 0));
      const broken = this.services?.get(active.id).headlightsBroken ?? false;
      const lightsOn = active.headlightsOn ?? nightFactor > 0.35;
      this.activeHeadSpot.intensity = lightsOn && !broken && active.engineOn
        ? (0.55 + nightFactor * 0.45) * 58
        : 0;
      if (active.isEmergency && active.sirenOn) {
        const redPhase = (this.elapsed % 0.48) < 0.22;
        this.activeSirenLight.position.copy(active.meshGroup.position).add(new THREE.Vector3(0, 2.35, 0));
        this.activeSirenLight.color.setHex(redPhase ? 0xff2222 : 0x2277ff);
        this.activeSirenLight.intensity = 18;
      } else {
        this.activeSirenLight.intensity = 0;
      }
    } else {
      this.activeHeadSpot.intensity = 0;
      this.activeSirenLight.intensity = 0;
    }

    this.updateDrivingParticles(active, surface);

    // Camera update (1st-person cockpit or 3rd-person chase with anti-clipping)
    if (active) {
      const pos = active.meshGroup.position;
      if (this.modeBlend === 0) {
        this.previousEye.copy(camera.position).sub(pos);
        this.previousView.copy(camera.quaternion);
      }
      const vehFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(active.meshGroup.quaternion);
      const vehYaw = Math.atan2(vehFwd.x, vehFwd.z);
      const speedKmh = this.getSpeedKmh();

      if (this.cameraMode === 'first' || this.cameraMode === 'hood') {
        const eyeLocal = this.cameraMode === 'hood' && active.kind === 'car'
          ? new THREE.Vector3(0, active.cockpitEyeLocal.y + 0.14, active.cockpitEyeLocal.z + 1.55)
          : active.cockpitEyeLocal;
        const eyeWorld = eyeLocal
          .clone()
          .applyQuaternion(active.meshGroup.quaternion)
          .add(pos);
        const lookYaw = vehYaw + this.camOrbitYaw;
        const lookHoriz = Math.cos(this.camPitch) * 12;
        const lookTarget = new THREE.Vector3(
          eyeWorld.x + Math.sin(lookYaw) * lookHoriz,
          eyeWorld.y - Math.sin(this.camPitch) * 12,
          eyeWorld.z + Math.cos(lookYaw) * lookHoriz
        );
        camera.position.copy(eyeWorld);
        camera.lookAt(lookTarget);
      } else {
        if (performance.now() - this.lastMouseMoveTime > 1300 && speedKmh > 6) {
          this.camOrbitYaw *= 1 - (1 - Math.exp(-3.2 * dt));
        }

        const camAngle = vehYaw + this.camOrbitYaw;
        const pivotY = pos.y + (active.kind === 'motorcycle' ? 1.15 : 1.35);
        const horiz = Math.cos(this.camPitch) * this.camDistance;
        const rawCamX = pos.x - Math.sin(camAngle) * horiz;
        const rawCamY = Math.max(0.8, pivotY + Math.sin(this.camPitch) * this.camDistance);
        const rawCamZ = pos.z - Math.cos(camAngle) * horiz;

        const res = new CANNON.RaycastResult();
        this.physics.world.raycastClosest(
          new CANNON.Vec3(pos.x, pivotY, pos.z),
          new CANNON.Vec3(rawCamX, rawCamY, rawCamZ),
          {
            collisionFilterMask:
              COLLISION_GROUPS.BUILDING | COLLISION_GROUPS.BRIDGE | COLLISION_GROUPS.GROUND,
            skipBackfaces: true,
          },
          res
        );
        const safeDist = res.hasHit ? Math.max(0.1, res.distance - 0.5) : this.camDistance;
        this.currentCamDist = Math.min(safeDist, THREE.MathUtils.damp(this.currentCamDist, safeDist, 8, dt));

        const finalHoriz = Math.cos(this.camPitch) * this.currentCamDist;
        const finalPos = new THREE.Vector3(
          pos.x - Math.sin(camAngle) * finalHoriz,
          Math.max(0.8, pivotY + Math.sin(this.camPitch) * this.currentCamDist),
          pos.z - Math.cos(camAngle) * finalHoriz
        );
        const finalTarget = new THREE.Vector3(
          pos.x + vehFwd.x * 2.2,
          pivotY - 0.15 + this.cameraSurge,
          pos.z + vehFwd.z * 2.2
        );

        if (!this.camInitialized) {
          this.camPosSmoothed.copy(finalPos);
          this.camTargetSmoothed.copy(finalTarget);
          this.camInitialized = true;
        } else {
          this.camPosSmoothed.lerp(finalPos, 1 - Math.exp(-11 * dt));
          this.camTargetSmoothed.lerp(finalTarget, 1 - Math.exp(-15 * dt));
        }

        camera.position.copy(this.camPosSmoothed);
        camera.lookAt(this.camTargetSmoothed);
      }

      if (this.modeBlend < 1) {
        this.modeBlend = Math.min(1, this.modeBlend + dt / 0.24);
        const k = 1 - THREE.MathUtils.smoothstep(this.modeBlend, 0, 1);
        camera.position.sub(pos).lerp(this.previousEye, k).add(pos);
        camera.quaternion.slerp(this.previousView, k);
      }
      if (this.cameraMode !== 'first' && this.cameraMode !== 'hood') {
        // Recheck the actual interpolated camera, including entry transitions.
        const origin = new CANNON.Vec3(pos.x, pos.y + 1.35, pos.z);
        const hit = new CANNON.RaycastResult();
        this.physics.world.raycastClosest(origin, new CANNON.Vec3(camera.position.x, camera.position.y, camera.position.z),
          { collisionFilterMask: COLLISION_GROUPS.BUILDING | COLLISION_GROUPS.BRIDGE | COLLISION_GROUPS.GROUND }, hit);
        if (hit.hasHit) {
          const pivot = new THREE.Vector3(origin.x, origin.y, origin.z);
          const length = camera.position.distanceTo(pivot);
          camera.position.lerp(pivot, 1 - Math.max(0, hit.distance - 0.45) / Math.max(0.001, length));
          this.camPosSmoothed.copy(camera.position);
        }
      }
      const targetFov = this.speedBasedFov ? Math.min(72, 60 + speedKmh * 0.08) : 60;
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5 * dt));
        camera.updateProjectionMatrix();
      }

      // Adjustable, bounded camera shake from collisions and rough surfaces.
      this.cameraTrauma = Math.max(0, this.cameraTrauma - dt * 0.9);
      if (this.cameraShake > 0 && this.cameraTrauma > 0) {
        const amp = this.cameraShake * this.cameraTrauma * 0.075;
        camera.position.x += Math.sin(this.elapsed * 47.3) * amp;
        camera.position.y += Math.sin(this.elapsed * 61.7 + 1.7) * amp * 0.7;
        camera.position.z += Math.cos(this.elapsed * 53.1) * amp * 0.6;
      }
    }
  }

  /** Dust and smoke are shared fixed-size buffers, never allocated per frame. */
  private updateDrivingParticles(v: DrivableVehicle | null, surface: SurfaceSample): void {
    const speed = v ? Math.abs(v.chassisBody.velocity.x) + Math.abs(v.chassisBody.velocity.z) : 0;
    const dusty = Boolean(v && (surface.kind === 'dirt' || surface.kind === 'grass') && speed > 5
      && Math.abs(v.throttleState) > 0.15);
    const smoke = Boolean(v && v.engineOn && (this.services?.get(v.id).condition ?? 100) < 55);

    const update = (points: THREE.Points, enabled: boolean, rearward: boolean): void => {
      points.visible = enabled;
      if (!enabled || !v) return;
      const attr = points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const pos = v.meshGroup.position;
      const fwd = this.particleFwd.set(0, 0, 1).applyQuaternion(v.meshGroup.quaternion);
      for (let i = 0; i < arr.length; i += 3) {
        const spread = rearward ? 1.1 : 0.4;
        const phase = (this.elapsed * (rearward ? 1.4 : 0.55) + i * 0.31) % 1;
        const side = ((i * 37) % 11) / 11 - 0.5;
        const back = rearward ? -1.5 - phase * 2.5 : 1.3 + phase * 0.5;
        this.particleScratch.set(
          pos.x + fwd.x * back + side * spread + Math.sin(i) * 0.2,
          pos.y + (rearward ? 0.25 + phase * 0.8 : 0.85 + phase * 1.8),
          pos.z + fwd.z * back + side * spread + Math.cos(i) * 0.2
        );
        arr[i] = this.particleScratch.x;
        arr[i + 1] = this.particleScratch.y;
        arr[i + 2] = this.particleScratch.z;
      }
      attr.needsUpdate = true;
      (points.material as THREE.PointsMaterial).opacity = rearward
        ? Math.min(0.4, 0.08 + speed * 0.012)
        : Math.min(0.42, (55 - (this.services?.get(v.id).condition ?? 100)) / 90);
    };
    update(this.dustPoints, dusty, true);
    update(this.smokePoints, smoke, false);
  }

  /** Gentle self-righting for cars and failed bikes; prevents endless flips. */
  private preventUnrealisticFlip(v: DrivableVehicle): void {
    const body = v.chassisBody;
    body.quaternion.vmult(this.physicsUp, this.physicsScratchA);
    const alignment = this.physicsScratchA.dot(this.physicsUp);
    if (alignment > 0.82) return;
    this.physicsScratchA.cross(this.physicsUp, this.physicsScratchB);
    const strength = (0.82 - alignment) * body.mass * 9;
    if (this.physicsScratchB.lengthSquared() > 0.0001) {
      this.physicsScratchB.normalize();
      this.physicsScratchB.scale(strength, this.physicsScratchB);
      body.torque.vadd(this.physicsScratchB, body.torque);
    }
    if (alignment < 0.2 && body.angularVelocity.lengthSquared() > 2) {
      body.angularVelocity.scale(0.94, body.angularVelocity);
    }
  }

  private stabilizeThreeWheeler(v: DrivableVehicle, steerInput: number): void {
    const up = new CANNON.Vec3(0, 1, 0);
    const localUp = new CANNON.Vec3();
    v.chassisBody.quaternion.vmult(up, localUp);

    const speed = Math.hypot(v.chassisBody.velocity.x, v.chassisBody.velocity.z);
    const targetLean = steerInput * Math.min(0.14, speed * 0.01);
    const right = new CANNON.Vec3(1, 0, 0);
    v.chassisBody.quaternion.vmult(right, right);

    const desiredUp = new CANNON.Vec3(
      right.x * Math.sin(targetLean),
      Math.cos(targetLean),
      right.z * Math.sin(targetLean)
    );
    desiredUp.normalize();

    const correction = localUp.cross(desiredUp);
    v.chassisBody.torque.x += correction.x * 3800 - v.chassisBody.angularVelocity.x * 220;
    v.chassisBody.torque.z += correction.z * 3800 - v.chassisBody.angularVelocity.z * 220;
  }

  private stabilizeMotorcycle(v: DrivableVehicle, steerInput: number): void {
    const up = new CANNON.Vec3(0, 1, 0);
    const localUp = new CANNON.Vec3();
    v.chassisBody.quaternion.vmult(up, localUp);

    const speed = Math.hypot(v.chassisBody.velocity.x, v.chassisBody.velocity.z);
    // A slow, badly upright bike is treated as a fall: it cannot steer away
    // until recovered, and a damaged bike may not self-right at all.
    const fallen = localUp.y < 0.45 && speed < 2.2;
    const state = this.services?.get(v.id);
    const canSelfRight = !fallen || (state?.condition ?? 100) > 25;
    if (!canSelfRight) return;
    if (fallen) {
      const axis = localUp.cross(up);
      v.chassisBody.torque.x += axis.x * 1200;
      v.chassisBody.torque.z += axis.z * 1200;
      return;
    }
    const targetLean = steerInput * Math.min(0.32, speed * 0.024);

    const right = new CANNON.Vec3(1, 0, 0);
    v.chassisBody.quaternion.vmult(right, right);

    const desiredUp = new CANNON.Vec3(
      right.x * Math.sin(targetLean),
      Math.cos(targetLean),
      right.z * Math.sin(targetLean)
    );
    desiredUp.normalize();

    const correction = localUp.cross(desiredUp);
    const scale = THREE.MathUtils.clamp(v.chassisBody.mass / 190, 0.55, 1.5);
    v.chassisBody.torque.x += (correction.x * 4800 - v.chassisBody.angularVelocity.x * 260) * scale;
    v.chassisBody.torque.z += (correction.z * 4800 - v.chassisBody.angularVelocity.z * 260) * scale;
  }

  private createWheelMesh(radius: number, width: number): THREE.Object3D {
    const group = new THREE.Group();
    const tireGeo = new THREE.CylinderGeometry(radius, radius, width, 22);
    tireGeo.rotateZ(Math.PI / 2);
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181d, roughness: 0.86 });
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;

    const rimBarrelGeo = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width * 0.88, 16, 1, true);
    rimBarrelGeo.rotateZ(Math.PI / 2);
    const alloyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.88, roughness: 0.18, side: THREE.DoubleSide });
    const barrel = new THREE.Mesh(rimBarrelGeo, alloyMat);

    const discGeo = new THREE.CylinderGeometry(radius * 0.45, radius * 0.45, width * 0.4, 14);
    discGeo.rotateZ(Math.PI / 2);
    const disc = new THREE.Mesh(discGeo, new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.75, roughness: 0.4 }));

    for (let s = 0; s < 5; s++) {
      const spoke = new THREE.Mesh(
        new THREE.BoxGeometry(width + 0.015, radius * 1.15, 0.045),
        alloyMat
      );
      spoke.rotation.x = (s * Math.PI) / 5;
      group.add(spoke);
    }

    const hubGeo = new THREE.CylinderGeometry(radius * 0.18, radius * 0.18, width + 0.03, 10);
    hubGeo.rotateZ(Math.PI / 2);
    const hub = new THREE.Mesh(hubGeo, alloyMat);

    group.add(tire, barrel, disc, hub);
    this.scene.add(group);
    return group;
  }
}
