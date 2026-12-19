import * as THREE from 'three';
import { touchInput, isMobileDevice } from '../mobile/MobileInput';
import * as CANNON from 'cannon-es';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../physics/PhysicsWorld';
import type { SoundEngine } from '../audio/SoundEngine';
import { CharacterRig, type CharacterDebugInfo, type FootstepKind } from './CharacterRig';
import { DEFAULT_OUTFIT, type OutfitColors } from './OutfitConfig';
import { DEFAULT_KEY_BINDINGS, type KeyBindings } from '../state/GameSettings';

/** 'near', 'far' and 'hood' are vehicle-only modes cycled by VehicleManager. */
export type CameraMode = 'third' | 'first' | 'near' | 'far' | 'hood';
export type PlayerStance = 'Standing' | 'Sprinting' | 'Crouching' | 'Airborne';

/** Minimal vehicle contract needed to seat the character (keeps modules decoupled). */
export interface VehicleSeatTarget {
  seatMount: THREE.Object3D;
  hideDriver?: boolean;
}

export interface PlayerDebugState extends CharacterDebugInfo {
  speed: number;
  grounded: boolean;
  crouching: boolean;
  charYaw: number;
  cameraYaw: number;
  cameraMode: CameraMode;
  camDistance: number;
  inVehicle: boolean;
  meshParent: string | null;
  meshVisible: boolean;
  meshWorldPos: [number, number, number];
  bodyPos: [number, number, number];
}

export class PlayerController {
  public readonly mesh: THREE.Group;
  public readonly body: CANNON.Body;
  public active = true;

  private readonly physics: PhysicsWorld;
  private readonly domElement: HTMLElement;
  private readonly sound: SoundEngine;
  private readonly scene: THREE.Scene;
  private readonly rig: CharacterRig;

  private readonly blob: THREE.Mesh;
  private readonly blobMat: THREE.MeshBasicMaterial;

  private readonly keys = new Set<string>();
  private yaw = 0;
  private pitch = 0.24;
  private camDistance = 5.8;
  private currentCamDist = 5.8;
  private sensitivity = 1.0;
  private invertMouseY = false;
  private controllerEnabled = true;
  private inputEnabled = true;
  private bindings: KeyBindings = { ...DEFAULT_KEY_BINDINGS };
  private cameraMode: CameraMode = 'third';

  private health = 100;
  private stamina = 100;
  private sprintExhausted = false;
  private prevPadJump = false;
  private prevPadCrouch = false;

  private charYaw = 0;
  private turnRate = 0;

  private isGrounded = false;
  private wasGrounded = true;
  private isCrouching = false;
  private crouchBlend = 0;
  private lastGroundTime = 0;
  private jumpBufferTime = -1000;
  private jumpCooldown = 0;
  private airDuration = 0;
  private fallSpeed = 0;
  private lastGroundY = 0;
  private isDragging = false;

  private inVehicle = false;
  private hideDriverInVehicle = false;
  private seatMount: THREE.Object3D | null = null;
  private readonly transitionPos = new THREE.Vector3();
  private readonly transitionQuat = new THREE.Quaternion();
  private readonly neutralRotation = new THREE.Quaternion();
  private transfer = 0;
  private readonly floorNormal = new CANNON.Vec3(0, 1, 0);

  // Camera smoothing / transition state
  private readonly camPosSmoothed = new THREE.Vector3();
  private readonly camTargetSmoothed = new THREE.Vector3();
  private camInitialized = false;
  private readonly lastCameraPos = new THREE.Vector3();
  private readonly lastCameraQuat = new THREE.Quaternion();
  private fpBlend = 1;
  private readonly fpFromPos = new THREE.Vector3();
  private readonly fpFromQuat = new THREE.Quaternion();
  private readonly _eyePos = new THREE.Vector3();
  private readonly _lookTarget = new THREE.Vector3();
  private readonly _fpQuat = new THREE.Quaternion();
  private readonly _lookMat = new THREE.Matrix4();
  private readonly _desiredPos = new THREE.Vector3();
  private readonly _desiredTarget = new THREE.Vector3();

  // Reusable physics probes
  private readonly groundRay = new CANNON.RaycastResult();
  private readonly wallRay = new CANNON.RaycastResult();
  private readonly camRay = new CANNON.RaycastResult();

  // Movement tuning
  private readonly walkSpeed = 1.35;
  private readonly runSpeed = 5.6;
  private readonly sprintSpeed = 8.6;
  private readonly crouchSpeed = 0.94;
  private readonly jumpVelocity = 8.4;
  private readonly groundAccel = 26;
  private readonly groundDecel = 30;
  private readonly airAccel = 7.5;
  private readonly maxTurnRate = 13;
  private sprintMultiplier = 1.0;

  public setSprintBoost(boosted: boolean): void {
    this.sprintMultiplier = boosted ? 1.22 : 1.0;
  }

  public isSprintBoosted(): boolean {
    return this.sprintMultiplier > 1.05;
  }

  constructor(
    scene: THREE.Scene,
    physics: PhysicsWorld,
    domElement: HTMLElement,
    sound: SoundEngine,
    spawnX: number,
    spawnZ: number,
    initialOutfit: OutfitColors = DEFAULT_OUTFIT
  ) {
    this.physics = physics;
    this.domElement = domElement;
    this.sound = sound;
    this.scene = scene;

    // 1. Physics dual-sphere collider (upper sphere lowers when crouching)
    this.body = new CANNON.Body({
      mass: 72,
      material: physics.playerMaterial,
      fixedRotation: true,
      linearDamping: 0.02,
      collisionFilterGroup: COLLISION_GROUPS.PLAYER,
      collisionFilterMask: -1,
    });
    this.body.addShape(new CANNON.Sphere(0.42), new CANNON.Vec3(0, 0.42, 0));
    this.body.addShape(new CANNON.Sphere(0.38), new CANNON.Vec3(0, 1.24, 0));
    this.body.position.set(spawnX, 0.15, spawnZ);
    this.body.allowSleep = false;
    physics.world.addBody(this.body);

    // 2. Rigged, animated GLB character (no primitive placeholder rig is ever created)
    this.mesh = new THREE.Group();
    this.mesh.name = 'PlayerCharacter';
    scene.add(this.mesh);
    this.rig = new CharacterRig(this.mesh, initialOutfit, (kind) => this.handleFootstep(kind));
    void this.rig.load().catch((err) => {
      console.error('Failed to load player character GLB:', err);
    });

    // 3. Soft contact blob shadow (separate from the mesh so it stays on the ground while jumping)
    const blobGeo = new THREE.PlaneGeometry(1.5, 1.5);
    blobGeo.rotateX(-Math.PI / 2);
    const shadow = document.createElement('canvas');
    shadow.width = shadow.height = 64;
    const ctx = shadow.getContext('2d')!;
    const gradient = ctx.createRadialGradient(32, 32, 5, 32, 32, 32);
    gradient.addColorStop(0, '#000');
    gradient.addColorStop(1, 'transparent');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    this.blobMat = new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadow),
      color: 0x000000,
      transparent: true,
      opacity: 0.26,
      depthWrite: false,
    });
    this.blob = new THREE.Mesh(blobGeo, this.blobMat);
    this.blob.name = 'PlayerBlobShadow';
    this.blob.renderOrder = 1;
    this.blob.visible = false;
    scene.add(this.blob);
    this.updateMeshVisibility();

    this.bindInputs();
  }

  public isCharacterLoaded(): boolean {
    return this.rig.isLoaded();
  }

  public getCharacterDebugInfo(): PlayerDebugState {
    const rigInfo = this.rig.getDebugInfo();
    this.mesh.updateWorldMatrix(true, false);
    const mw = new THREE.Vector3().setFromMatrixPosition(this.mesh.matrixWorld);
    const speed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    return {
      ...rigInfo,
      speed: Number(speed.toFixed(2)),
      grounded: this.isGrounded,
      crouching: this.isCrouching,
      charYaw: Number(this.charYaw.toFixed(3)),
      cameraYaw: Number(this.yaw.toFixed(3)),
      cameraMode: this.cameraMode,
      camDistance: Number(this.camDistance.toFixed(2)),
      inVehicle: this.inVehicle,
      meshParent: this.mesh.parent ? this.mesh.parent.name || this.mesh.parent.type : null,
      meshVisible: this.mesh.visible,
      meshWorldPos: [Number(mw.x.toFixed(3)), Number(mw.y.toFixed(3)), Number(mw.z.toFixed(3))],
      bodyPos: [Number(this.body.position.x.toFixed(3)), Number(this.body.position.y.toFixed(3)), Number(this.body.position.z.toFixed(3))],
    };
  }

  public applyOutfit(colors: OutfitColors): void {
    this.rig.applyOutfit(colors);
  }

  public getOutfit(): OutfitColors | null {
    return this.rig.getDebugInfo().outfit;
  }

  public setSensitivity(sens: number): void {
    this.sensitivity = THREE.MathUtils.clamp(sens, 0.25, 3.0);
  }

  public getCameraYaw(): number {
    return this.yaw;
  }

  public getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  public toggleCameraMode(): CameraMode {
    this.cameraMode = this.cameraMode === 'third' ? 'first' : 'third';
    if (this.cameraMode === 'first') {
      // Blend from the current camera pose to the eye position.
      this.fpBlend = 0;
      this.fpFromPos.copy(this.lastCameraPos);
      this.fpFromQuat.copy(this.lastCameraQuat);
    } else {
      // Ease the orbit camera out from the eye position.
      this.camPosSmoothed.copy(this.lastCameraPos);
      this.camTargetSmoothed.set(
        this.body.position.x,
        this.body.position.y + 1.5,
        this.body.position.z
      );
      this.camInitialized = true;
      this.currentCamDist = Math.min(this.currentCamDist, 2.6);
    }
    this.updateMeshVisibility();
    return this.cameraMode;
  }

  public isCrouched(): boolean {
    return this.isCrouching;
  }

  public getStance(): PlayerStance {
    if (!this.isGrounded) return 'Airborne';
    if (this.isCrouching) return 'Crouching';
    const spd = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    if (spd > 7.5) return 'Sprinting';
    return 'Standing';
  }

  public getPosition(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.body.position.x, this.body.position.y, this.body.position.z);
  }

  public setActive(enabled: boolean, x?: number, y?: number, z?: number): void {
    this.transfer = 0;
    const wasInVehicle = this.inVehicle;
    this.active = enabled;
    if (enabled) {
      if (this.inVehicle) {
        // Detach from the vehicle seat back into the world.
        if (this.mesh.parent !== this.scene) this.scene.add(this.mesh);
        this.mesh.position.set(
          x ?? this.body.position.x,
          Math.max(0.15, y ?? this.body.position.y),
          z ?? this.body.position.z
        );
        this.mesh.quaternion.identity();
        this.inVehicle = false;
        this.hideDriverInVehicle = false;
        this.seatMount = null;
        this.camInitialized = false;
      }
      this.body.collisionResponse = true;
      this.body.type = CANNON.Body.DYNAMIC;
      this.body.mass = 72;
      this.body.updateMassProperties();
      if (x !== undefined && y !== undefined && z !== undefined) {
        this.body.position.set(x, Math.max(0.01, y), z);
      }
      this.body.velocity.set(0, 0, 0);
      this.body.angularVelocity.set(0, 0, 0);
      this.body.wakeUp();
      this.isGrounded = false;
      this.wasGrounded = true;
      this.airDuration = 0;
      this.fallSpeed = 0;
      this.lastGroundY = Math.max(0, this.body.position.y);
      this.turnRate = 0;
      if (wasInVehicle) {
        // Play the seated stand-up recovery, then blend into normal locomotion.
        this.rig.exitSeat();
      }
      this.camInitialized = false;
    } else {
      this.body.type = CANNON.Body.KINEMATIC;
      this.body.collisionResponse = false;
      this.body.position.set(0, -120, 0);
      this.body.velocity.set(0, 0, 0);
    }
    this.updateMeshVisibility();
  }

  /** Attach the character to a vehicle seat mount and play the seat-in transition. */
  public enterVehicleSeat(vehicle: VehicleSeatTarget, instant = false): void {
    const mount = vehicle.seatMount;
    if (!mount) return;
    this.inVehicle = true;
    this.hideDriverInVehicle = Boolean(vehicle.hideDriver);
    this.seatMount = mount;
    mount.attach(this.mesh);
    this.transitionPos.copy(this.mesh.position);
    this.transitionQuat.copy(this.mesh.quaternion);
    this.transfer = instant ? 0 : 1;
    this.isCrouching = false;
    this.mesh.position.set(0, 0, 0);
    this.mesh.quaternion.identity();
    this.updateMeshVisibility();
    this.rig.enterSeat(instant);
  }

  /** Advance the seated character animation while a vehicle is being driven. */
  public updateInVehicle(dt: number, firstPerson = false): void {
    if (!this.inVehicle) return;
    this.mesh.visible = !firstPerson && !this.hideDriverInVehicle;
    if (this.transfer > 0) {
      this.transfer = Math.max(0, this.transfer - dt / 0.52);
      const t = THREE.MathUtils.smoothstep(this.transfer, 0, 1);
      this.mesh.position.copy(this.transitionPos).multiplyScalar(t);
      this.mesh.quaternion.slerpQuaternions(this.neutralRotation, this.transitionQuat, t);
    }
    this.rig.updateSeat(dt);
  }

  /** Exit a vehicle at the given world position, facing along the camera yaw. */
  public exitVehicleTo(x: number, y: number, z: number, cameraYaw: number): void {
    this.mesh.getWorldPosition(this.transitionPos);
    this.mesh.getWorldQuaternion(this.transitionQuat);
    this.setActive(true, x, y, z);
    this.transfer = 1;
    this.yaw = cameraYaw;
    this.charYaw = cameraYaw + Math.PI;
    this.mesh.rotation.set(0, this.charYaw, 0);
    this.camInitialized = false;
  }

  public getSeatMount(): THREE.Object3D | null {
    return this.seatMount;
  }

  private updateMeshVisibility(): void {
    const third = this.cameraMode === 'third';
    if (this.inVehicle) {
      this.mesh.visible = third && !this.hideDriverInVehicle;
      this.blob.visible = false;
      return;
    }
    this.mesh.visible = this.active && third;
    this.blob.visible = this.active && third;
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (!this.active) return;

    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    this.wasGrounded = this.isGrounded;
    this.checkGround();

    // Landing detection & fall impact health
    if (!this.wasGrounded && this.isGrounded) {
      const horiz = Math.hypot(this.body.velocity.x, this.body.velocity.z);
      if (this.airDuration > 0.16 || this.fallSpeed > 3.0) {
        this.sound.playFootstep(this.isCrouching ? 0.8 : 1.25, this.isCrouching);
        this.rig.notifyLand(this.fallSpeed, horiz);
        if (this.fallSpeed > 13.5) {
          this.applyDamage((this.fallSpeed - 13.5) * 6.5);
        }
      }
      this.airDuration = 0;
      this.fallSpeed = 0;
    } else if (this.isGrounded && this.health < 100) {
      this.health = Math.min(100, this.health + 1.4 * dt);
    }
    if (!this.isGrounded) {
      this.airDuration += dt;
      if (this.body.velocity.y < 0) {
        this.fallSpeed = Math.max(this.fallSpeed, -this.body.velocity.y);
      }
    }

    // Smooth crouch blend & dynamic collider height
    const targetCrouch = this.isCrouching ? 1 : 0;
    this.crouchBlend += (targetCrouch - this.crouchBlend) * (1 - Math.exp(-12 * dt));
    this.body.shapeOffsets[1].y = THREE.MathUtils.lerp(1.24, 0.84, this.crouchBlend);

    let moveF = 0;
    let moveR = 0;
    let wantSprint = false;
    if (this.inputEnabled) {
      if (this.keys.has(this.bindings.forward) || this.keys.has('ArrowUp')) moveF += 1;
      if (this.keys.has(this.bindings.backward) || this.keys.has('ArrowDown')) moveF -= 1;
      if (this.keys.has(this.bindings.right) || this.keys.has('ArrowRight')) moveR += 1;
      if (this.keys.has(this.bindings.left) || this.keys.has('ArrowLeft')) moveR -= 1;
      moveF = THREE.MathUtils.clamp(moveF + touchInput.y, -1, 1);
      moveR = THREE.MathUtils.clamp(moveR + touchInput.x, -1, 1);
      wantSprint = touchInput.sprint || this.keys.has(this.bindings.sprint) || this.keys.has('ShiftRight');

      if (this.controllerEnabled && navigator.getGamepads) {
        const pad = navigator.getGamepads()?.[0];
        if (pad) {
          const lx = Math.abs(pad.axes[0] ?? 0) > 0.16 ? (pad.axes[0] ?? 0) : 0;
          const ly = Math.abs(pad.axes[1] ?? 0) > 0.16 ? (pad.axes[1] ?? 0) : 0;
          if (Math.abs(ly) > 0) moveF = THREE.MathUtils.clamp(moveF - ly, -1, 1);
          if (Math.abs(lx) > 0) moveR = THREE.MathUtils.clamp(moveR + lx, -1, 1);
          if (pad.buttons[10]?.pressed || pad.buttons[7]?.value > 0.4) wantSprint = true;
          const jumpBtn = Boolean(pad.buttons[0]?.pressed);
          if (jumpBtn && !this.prevPadJump) this.jumpBufferTime = performance.now();
          this.prevPadJump = jumpBtn;
          const crouchBtn = Boolean(pad.buttons[1]?.pressed);
          if (crouchBtn && !this.prevPadCrouch) this.isCrouching = !this.isCrouching;
          this.prevPadCrouch = crouchBtn;
          const rx = Math.abs(pad.axes[2] ?? 0) > 0.16 ? (pad.axes[2] ?? 0) : 0;
          const ry = Math.abs(pad.axes[3] ?? 0) > 0.16 ? (pad.axes[3] ?? 0) : 0;
          if (rx !== 0 || ry !== 0) this.orbitBy(rx * 18, ry * 14);
        }
      }
    }

    const movingInput = Math.hypot(moveF, moveR) > 0.05;
    if (this.stamina <= 0.5) this.sprintExhausted = true;
    else if (this.stamina >= 18) this.sprintExhausted = false;

    const isSprinting =
      !this.isCrouching && wantSprint && movingInput && !this.sprintExhausted && this.stamina > 0;
    if (isSprinting) {
      this.stamina = Math.max(0, this.stamina - 14 * dt);
    } else {
      const regen = movingInput ? 18 : 26;
      this.stamina = Math.min(100, this.stamina + regen * dt);
    }

    const targetSpeed = this.isCrouching
      ? this.crouchSpeed
      : isSprinting
        ? this.sprintSpeed * this.sprintMultiplier
        : this.keys.has('AltLeft') ? this.walkSpeed : this.runSpeed;

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let dirX = forwardX * moveF + rightX * moveR;
    let dirZ = forwardZ * moveF + rightZ * moveR;
    const len = Math.hypot(dirX, dirZ);
    let yawDelta = 0;

    if (len > 0.01) {
      dirX /= len;
      dirZ /= len;

      const wall = this.probeWall(dirX, dirZ);
      if (!wall && this.isGrounded) this.stepUp(dirX, dirZ);
      let desiredVx = dirX * targetSpeed;
      let desiredVz = dirZ * targetSpeed;
      if (wall) {
        const intoWall = desiredVx * wall.nx + desiredVz * wall.nz;
        if (intoWall < 0) {
          desiredVx -= wall.nx * intoWall;
          desiredVz -= wall.nz * intoWall;
        }
      }

      const accel = this.isGrounded ? this.groundAccel : this.airAccel;
      this.accelerateToward(desiredVx, desiredVz, accel, dt);
      if (this.isGrounded && this.floorNormal.y < 0.999) {
        const n = this.floorNormal;
        const v = this.body.velocity;
        v.y = -(n.x * v.x + n.z * v.z) / n.y;
      }

      if (this.cameraMode === 'third') {
        const targetYaw = Math.atan2(dirX, dirZ);
        let diff = targetYaw - this.charYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        yawDelta = diff * (1 - Math.exp(-13 * dt));
        const maxStep = this.maxTurnRate * dt;
        if (yawDelta > maxStep) yawDelta = maxStep;
        else if (yawDelta < -maxStep) yawDelta = -maxStep;
        this.charYaw += yawDelta;
      }
    } else if (this.isGrounded) {
      this.decelerateTowardZero(this.groundDecel, dt);
    } else {
      // Preserve most air momentum when there is no steering input.
      this.decelerateTowardZero(0.8, dt);
    }

    if (this.cameraMode === 'first') {
      // Face camera heading in 1st person
      this.charYaw = this.yaw + Math.PI;
      yawDelta = 0;
    }
    const rawTurnRate = dt > 0.0001 ? yawDelta / dt : 0;
    this.turnRate += (rawTurnRate - this.turnRate) * (1 - Math.exp(-18 * dt));

    // Jump (automatically uncrouches if clear overhead)
    const now = performance.now();
    const hasBufferedJump = now - this.jumpBufferTime < 130;
    const canJump = this.isGrounded || now - this.lastGroundTime < 140;
    if (
      this.inputEnabled &&
      (this.keys.has(this.bindings.jump) || hasBufferedJump) &&
      canJump &&
      this.jumpCooldown <= 0
    ) {
      if (this.isCrouching) this.isCrouching = false;
      this.body.velocity.y = this.jumpVelocity;
      this.isGrounded = false;
      this.jumpCooldown = 0.25;
      this.jumpBufferTime = -1000;
      this.fallSpeed = 0;
      this.airDuration = 0;
      this.sound.playJump();
      this.rig.notifyJump();
    }

    if (!this.isGrounded && this.body.velocity.y < 0) {
      this.body.velocity.y -= 8.5 * dt;
    }

    // Sync character mesh with physics body
    const px = this.body.position.x;
    const py = this.body.position.y;
    const pz = this.body.position.z;
    // The road surface is rendered 4 cm above Cannon's infinite plane.
    const roadOffset = Math.abs(this.lastGroundY) < 0.005 ? 0.04 : 0;
    this.mesh.position.set(px, py + roadOffset, pz);
    this.mesh.rotation.set(0, this.charYaw, 0);
    if (this.transfer > 0) {
      this.transfer = Math.max(0, this.transfer - dt / 0.45);
      const t = THREE.MathUtils.smoothstep(this.transfer, 0, 1);
      this.mesh.position.lerp(this.transitionPos, t);
      this.mesh.quaternion.slerp(this.transitionQuat, t);
    }

    if (this.isGrounded) this.lastGroundY = this.groundRay.hitPointWorld.y;

    // Ground blob shadow follows the ground below the player (not the airborne body)
    const airHeight = Math.max(0, py - this.lastGroundY);
    this.blob.position.set(px, this.lastGroundY + roadOffset + 0.02, pz);
    const blobScale = 1 + Math.min(airHeight, 3) * 0.22;
    this.blob.scale.set(blobScale, 1, blobScale);
    this.blobMat.opacity = THREE.MathUtils.clamp(0.54 - airHeight * 0.22, 0.07, 0.54);

    // Drive skeletal animation state machine
    const horizSpeed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    this.rig.update(
      dt,
      {
        speed: horizSpeed,
        grounded: this.isGrounded,
        crouching: this.isCrouching,
        turnRate: this.turnRate,
      },
      camera
    );

    // Dynamic FOV when sprinting
    const targetFov = isSprinting && horizSpeed > 7.5 ? 65 : 60;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-8 * dt));
      camera.updateProjectionMatrix();
    } else if (camera.fov !== targetFov) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }

    if (this.cameraMode === 'first') {
      this.updateFirstPersonCamera(camera, dt, px, py, pz);
    } else {
      const shoulder = 0.46 * (1 - 0.25 * this.crouchBlend);
      const shoulderX = Math.cos(this.yaw) * shoulder;
      const shoulderZ = -Math.sin(this.yaw) * shoulder;
      const pivotY = py + THREE.MathUtils.lerp(1.56, 1.04, this.crouchBlend);
      this.updateOrbitCamera(camera, dt, px + shoulderX, pivotY, pz + shoulderZ);
    }

    this.lastCameraPos.copy(camera.position);
    this.lastCameraQuat.copy(camera.quaternion);
  }

  private updateFirstPersonCamera(
    camera: THREE.PerspectiveCamera,
    dt: number,
    px: number,
    py: number,
    pz: number
  ): void {
    const eyeY = py + THREE.MathUtils.lerp(1.62, 1.08, this.crouchBlend);
    this._eyePos.set(px, eyeY, pz);
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    this._lookTarget.set(
      px - Math.sin(this.yaw) * cp * 10,
      eyeY - sp * 10,
      pz - Math.cos(this.yaw) * cp * 10
    );
    this._lookMat.lookAt(this._eyePos, this._lookTarget, camera.up);
    this._fpQuat.setFromRotationMatrix(this._lookMat);

    if (this.fpBlend < 1) {
      this.fpBlend = Math.min(1, this.fpBlend + dt / 0.22);
      const k = this.fpBlend * this.fpBlend * (3 - 2 * this.fpBlend);
      camera.position.lerpVectors(this.fpFromPos, this._eyePos, k);
      camera.quaternion.copy(this.fpFromQuat).slerp(this._fpQuat, k);
    } else {
      camera.position.copy(this._eyePos);
      camera.quaternion.copy(this._fpQuat);
    }
  }

  private accelerateToward(desiredVx: number, desiredVz: number, accel: number, dt: number): void {
    const vx = this.body.velocity.x;
    const vz = this.body.velocity.z;
    const dvx = desiredVx - vx;
    const dvz = desiredVz - vz;
    const dist = Math.hypot(dvx, dvz);
    const maxStep = accel * dt;
    if (dist <= maxStep || dist < 1e-5) {
      this.body.velocity.x = desiredVx;
      this.body.velocity.z = desiredVz;
      return;
    }
    const k = maxStep / dist;
    this.body.velocity.x = vx + dvx * k;
    this.body.velocity.z = vz + dvz * k;
  }

  private decelerateTowardZero(decel: number, dt: number): void {
    const vx = this.body.velocity.x;
    const vz = this.body.velocity.z;
    const sp = Math.hypot(vx, vz);
    if (sp < 1e-4) {
      this.body.velocity.x = 0;
      this.body.velocity.z = 0;
      return;
    }
    const newSp = Math.max(0, sp - decel * dt);
    const k = newSp / sp;
    this.body.velocity.x = vx * k;
    this.body.velocity.z = vz * k;
  }

  private handleFootstep(kind: FootstepKind): void {
    if (!this.active) return;
    const intensity =
      kind === 'sprint' ? 1.2 : kind === 'jog' ? 1.0 : kind === 'walk' ? 0.82 : 0.62;
    this.sound.playFootstep(intensity, kind === 'crouch' || this.isCrouching);
  }

  public updateOrbitCamera(
    camera: THREE.PerspectiveCamera,
    dt: number,
    targetX: number,
    targetY: number,
    targetZ: number,
    distOverride?: number
  ): void {
    const desiredDist = distOverride ?? this.camDistance;
    const horiz = Math.cos(this.pitch) * desiredDist;
    const rawCamX = targetX + Math.sin(this.yaw) * horiz;
    const rawCamY = Math.max(0.55, targetY + Math.sin(this.pitch) * desiredDist);
    const rawCamZ = targetZ + Math.cos(this.yaw) * horiz;

    const safeDist = this.resolveCameraCollision(
      targetX,
      targetY,
      targetZ,
      rawCamX,
      rawCamY,
      rawCamZ,
      desiredDist
    );

    this.currentCamDist = Math.min(safeDist, THREE.MathUtils.damp(this.currentCamDist, safeDist, 9, dt));

    const finalHoriz = Math.cos(this.pitch) * this.currentCamDist;
    const finalX = targetX + Math.sin(this.yaw) * finalHoriz;
    const finalY = Math.max(0.55, targetY + Math.sin(this.pitch) * this.currentCamDist);
    const finalZ = targetZ + Math.cos(this.yaw) * finalHoriz;

    this._desiredPos.set(finalX, finalY, finalZ);
    this._desiredTarget.set(targetX, targetY, targetZ);

    if (!this.camInitialized) {
      this.camPosSmoothed.copy(this._desiredPos);
      this.camTargetSmoothed.copy(this._desiredTarget);
      this.camInitialized = true;
    } else {
      const posBlend = 1 - Math.exp(-14 * dt);
      const tgtBlend = 1 - Math.exp(-20 * dt);
      this.camPosSmoothed.lerp(this._desiredPos, posBlend);
      this.camTargetSmoothed.lerp(this._desiredTarget, tgtBlend);
    }

    // Smoothing can cut a corner even if the requested orbit ray was clear.
    const p = this.body.position;
    const c = this.camPosSmoothed;
    const d = Math.hypot(c.x - p.x, c.y - targetY, c.z - p.z);
    const safe = this.resolveCameraCollision(p.x, targetY, p.z, c.x, c.y, c.z, d);
    if (safe < d) c.lerp(this._desiredTarget.set(p.x, targetY, p.z), 1 - safe / d);
    camera.position.copy(c);
    camera.lookAt(this.camTargetSmoothed);
  }

  public resolveCameraCollision(
    ox: number,
    oy: number,
    oz: number,
    cx: number,
    cy: number,
    cz: number,
    desiredDist: number
  ): number {
    const from = new CANNON.Vec3(ox, oy, oz);
    const to = new CANNON.Vec3(cx, cy, cz);
    this.camRay.reset();
    this.physics.world.raycastClosest(
      from,
      to,
      {
        collisionFilterMask:
          COLLISION_GROUPS.BUILDING | COLLISION_GROUPS.BRIDGE | COLLISION_GROUPS.GROUND,
        skipBackfaces: true,
      },
      this.camRay
    );
    if (this.camRay.hasHit) {
      return Math.max(0.05, this.camRay.distance - 0.42);
    }
    return desiredDist;
  }

  public orbitBy(dx: number, dy: number): void {
    const scale = 0.0026 * this.sensitivity;
    this.yaw -= dx * scale;
    const minPitch = this.cameraMode === 'first' ? -1.1 : -0.18;
    const maxPitch = this.cameraMode === 'first' ? 1.1 : 1.22;
    const ySign = this.invertMouseY ? -1 : 1;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * ySign * scale * 0.85, minPitch, maxPitch);
  }

  public setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled;
    if (!enabled) {
      this.keys.clear();
      this.isDragging = false;
      if (document.pointerLockElement === this.domElement) {
        try {
          document.exitPointerLock();
        } catch {
          // ignore
        }
      }
    }
  }

  public isInputEnabled(): boolean {
    return this.inputEnabled;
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

  public getHealth(): number {
    return Math.round(this.health);
  }

  public getStamina(): number {
    return Math.round(this.stamina);
  }

  public setVitals(health: number, stamina: number): void {
    this.health = THREE.MathUtils.clamp(health, 1, 100);
    this.stamina = THREE.MathUtils.clamp(stamina, 0, 100);
  }

  public applyDamage(amount: number): void {
    this.health = THREE.MathUtils.clamp(this.health - Math.max(0, amount), 5, 100);
  }

  public snapBehind(yawRad: number): void {
    this.yaw = yawRad;
    this.charYaw = yawRad + Math.PI;
    if (this.mesh) this.mesh.rotation.y = this.charYaw;
  }

  public restorePose(x: number, y: number, z: number, yaw: number): void {
    this.body.position.set(x, y, z);
    this.body.velocity.set(0, 0, 0);
    this.body.angularVelocity.set(0, 0, 0);
    this.yaw = yaw;
    this.charYaw = yaw + Math.PI;
    this.mesh.position.set(x, y, z);
    this.mesh.rotation.set(0, this.charYaw, 0);
    this.camInitialized = false;
    this.lastGroundY = Math.max(0, y);
    this.isGrounded = false;
    this.wasGrounded = true;
    this.airDuration = 0;
    this.fallSpeed = 0;
  }

  private probeWall(dirX: number, dirZ: number): { nx: number; nz: number } | null {
    const pos = this.body.position;
    const heights = this.isCrouching ? [0.35, 0.7] : [0.42, 0.9, 1.32];
    for (const h of heights) {
      const from = new CANNON.Vec3(pos.x, pos.y + h, pos.z);
      const to = new CANNON.Vec3(pos.x + dirX * 0.62, pos.y + h, pos.z + dirZ * 0.62);
      this.wallRay.reset();
      this.physics.world.raycastClosest(
        from,
        to,
        {
          collisionFilterMask: COLLISION_GROUPS.BUILDING | COLLISION_GROUPS.BRIDGE,
          skipBackfaces: true,
        },
        this.wallRay
      );
      if (this.wallRay.hasHit && Math.abs(this.wallRay.hitNormalWorld.y) < 0.55) {
        return { nx: this.wallRay.hitNormalWorld.x, nz: this.wallRay.hitNormalWorld.z };
      }
    }
    return null;
  }

  private stepUp(dx: number, dz: number): void {
    const p = this.body.position;
    const x = p.x + dx * 0.44;
    const z = p.z + dz * 0.44;
    const mask = COLLISION_GROUPS.BUILDING | COLLISION_GROUPS.BRIDGE;
    const hit = this.wallRay;
    hit.reset();
    this.physics.world.raycastClosest(new CANNON.Vec3(x, p.y + 0.31, z),
      new CANNON.Vec3(x, p.y + 0.025, z), { collisionFilterMask: mask }, hit);
    if (!hit.hasHit || hit.hitNormalWorld.y < 0.995) return;
    const top = hit.hitPointWorld.y;
    hit.reset();
    this.physics.world.raycastClosest(new CANNON.Vec3(x, top + 0.02, z),
      new CANNON.Vec3(x, top + this.body.shapeOffsets[1].y + 0.38, z),
      { collisionFilterMask: mask }, hit);
    if (!hit.hasHit) {
      p.y = top;
      this.body.aabbNeedsUpdate = true;
    }
  }

  private checkGround(): void {
    const pos = this.body.position;
    const offsets: [number, number][] = [
      [0, 0],
      [0.24, 0],
      [-0.24, 0],
      [0, 0.24],
      [0, -0.24],
    ];
    let hitGround = false;
    for (const [ox, oz] of offsets) {
      const from = new CANNON.Vec3(pos.x + ox, pos.y + 0.4, pos.z + oz);
      const to = new CANNON.Vec3(pos.x + ox, pos.y - 0.16, pos.z + oz);
      this.groundRay.reset();
      this.physics.world.raycastClosest(
        from,
        to,
        {
          collisionFilterMask:
            COLLISION_GROUPS.GROUND |
            COLLISION_GROUPS.BRIDGE |
            COLLISION_GROUPS.BUILDING |
            COLLISION_GROUPS.VEHICLE,
          skipBackfaces: true,
        },
        this.groundRay
      );
      if (this.groundRay.hasHit && this.groundRay.hitNormalWorld.y >= 0.67) {
        this.floorNormal.copy(this.groundRay.hitNormalWorld);
        hitGround = true;
        break;
      }
    }
    this.isGrounded = hitGround && this.body.velocity.dot(this.floorNormal) <= 1.5;
    if (this.isGrounded) {
      this.lastGroundTime = performance.now();
    }
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (!this.inputEnabled) return;
      if (
        e.code === this.bindings.jump ||
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      if (e.code === this.bindings.jump) {
        this.jumpBufferTime = performance.now();
      }
      if (e.code === this.bindings.crouch || e.code === 'ControlLeft') {
        if (this.active && !e.repeat) this.isCrouching = !this.isCrouching;
      }
      if (e.code === 'KeyC') {
        this.yaw = this.charYaw + Math.PI;
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.isDragging = false;
    });

    this.domElement.addEventListener('click', () => {
      if (isMobileDevice()) return;
      if (!this.inputEnabled) return;
      if (document.pointerLockElement !== this.domElement) {
        try {
          this.domElement.requestPointerLock();
        } catch {
          // ignore
        }
      }
    });

    this.domElement.addEventListener('mousedown', (e) => {
      if (!this.inputEnabled) return;
      if (e.button === 0 || e.button === 2) this.isDragging = true;
    });
    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.inputEnabled) return;
      if (document.pointerLockElement === this.domElement || this.isDragging) {
        this.orbitBy(e.movementX, e.movementY);
      }
    });
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.inputEnabled && this.cameraMode === 'third' && this.active) {
          this.camDistance = Math.max(3.0, Math.min(15.0, this.camDistance + e.deltaY * 0.006));
        }
      },
      { passive: true }
    );
  }
}
