import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../physics/PhysicsWorld';
import type { SoundEngine } from '../audio/SoundEngine';

export type CameraMode = 'third' | 'first';
export type PlayerStance = 'Standing' | 'Sprinting' | 'Crouching' | 'Airborne';

export class PlayerController {
  public readonly mesh: THREE.Group;
  public readonly body: CANNON.Body;
  public active = true;

  private readonly physics: PhysicsWorld;
  private readonly domElement: HTMLElement;
  private readonly sound: SoundEngine;

  // Articulated multi-joint human rig
  private readonly hipsGroup: THREE.Group;
  private readonly torsoGroup: THREE.Group;
  private readonly headGroup: THREE.Group;
  private readonly leftUpperArm: THREE.Group;
  private readonly leftForearm: THREE.Group;
  private readonly rightUpperArm: THREE.Group;
  private readonly rightForearm: THREE.Group;
  private readonly leftThigh: THREE.Group;
  private readonly leftShin: THREE.Group;
  private readonly rightThigh: THREE.Group;
  private readonly rightShin: THREE.Group;
  private readonly upperSphereShape: CANNON.Sphere;

  private readonly keys = new Set<string>();
  private yaw = 0;
  private pitch = 0.24;
  private camDistance = 6.2;
  private currentCamDist = 6.2;
  private sensitivity = 1.0;
  private cameraMode: CameraMode = 'third';

  private charYaw = 0;
  private walkCycle = 0;
  private prevSinSign = 1;
  private idleTime = 0;

  private isGrounded = false;
  private wasGrounded = true;
  private isCrouching = false;
  private crouchBlend = 0;
  private lastGroundTime = 0;
  private jumpBufferTime = -1000;
  private jumpCooldown = 0;
  private isDragging = false;

  private readonly camPosSmoothed = new THREE.Vector3();
  private readonly camTargetSmoothed = new THREE.Vector3();
  private camInitialized = false;

  private readonly walkSpeed = 5.6;
  private readonly sprintSpeed = 11.8;
  private readonly crouchSpeed = 3.1;
  private readonly jumpVelocity = 8.4;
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
    spawnZ: number
  ) {
    this.physics = physics;
    this.domElement = domElement;
    this.sound = sound;

    // 1. Physics dual-sphere collider (adjusts upper sphere when crouching)
    this.body = new CANNON.Body({
      mass: 72,
      material: physics.playerMaterial,
      fixedRotation: true,
      linearDamping: 0.02,
      collisionFilterGroup: COLLISION_GROUPS.PLAYER,
      collisionFilterMask: -1,
    });
    this.body.addShape(new CANNON.Sphere(0.42), new CANNON.Vec3(0, 0.42, 0));
    this.upperSphereShape = new CANNON.Sphere(0.38);
    this.body.addShape(this.upperSphereShape, new CANNON.Vec3(0, 1.24, 0));
    this.body.position.set(spawnX, 0.15, spawnZ);
    this.body.allowSleep = false;
    physics.world.addBody(this.body);

    // 2. Detailed Articulated Human Character Rig
    this.mesh = new THREE.Group();
    const skinMat = new THREE.MeshStandardMaterial({ color: 0xc98a5b, roughness: 0.65 });
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0x0f4c81, roughness: 0.58, metalness: 0.08 });
    const shirtMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.72 });
    const pantsMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.84 });
    const shoeMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.5 });
    const soleMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.9 });
    const hairMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.86 });
    const packMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.72 });

    // Ground contact shadow
    const blobGeo = new THREE.CircleGeometry(0.46, 18);
    blobGeo.rotateX(-Math.PI / 2);
    const blob = new THREE.Mesh(
      blobGeo,
      new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false })
    );
    blob.position.y = 0.04;
    this.mesh.add(blob);

    // Pelvis / Hips root (drops smoothly during crouch)
    this.hipsGroup = new THREE.Group();
    this.hipsGroup.position.y = 0.86;
    this.mesh.add(this.hipsGroup);

    const pelvis = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.12, 4, 10), pantsMat);
    pelvis.rotation.z = Math.PI / 2;
    pelvis.scale.set(1, 1.1, 0.78);
    pelvis.castShadow = true;
    this.hipsGroup.add(pelvis);

    // Torso & Chest
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.y = 0.06;
    this.hipsGroup.add(this.torsoGroup);

    const waist = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.165, 0.24, 12), jacketMat);
    waist.scale.set(1.15, 1, 0.72);
    waist.position.y = 0.14;
    waist.castShadow = true;

    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.21, 0.18, 6, 12), jacketMat);
    chest.scale.set(1.18, 1.0, 0.72);
    chest.position.y = 0.34;
    chest.castShadow = true;

    const innerShirt = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.36, 0.26), shirtMat);
    innerShirt.position.set(0, 0.32, 0.06);

    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.03, 6, 12), jacketMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.set(0, 0.52, 0);

    const pack = new THREE.Mesh(new THREE.CapsuleGeometry(0.14, 0.2, 4, 8), packMat);
    pack.scale.set(1.15, 1.0, 0.55);
    pack.position.set(0, 0.32, -0.2);
    pack.castShadow = true;

    // Neck & Sculpted Head
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.12, 8), skinMat);
    neck.position.y = 0.56;

    this.headGroup = new THREE.Group();
    this.headGroup.position.y = 0.69;

    const cranium = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 12), skinMat);
    cranium.scale.set(0.92, 1.08, 0.98);
    cranium.castShadow = true;

    const jaw = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.08, 0.1, 10), skinMat);
    jaw.position.set(0, -0.07, 0.03);

    const nose = new THREE.Mesh(new THREE.ConeGeometry(0.025, 0.06, 6), skinMat);
    nose.rotation.x = Math.PI * 0.42;
    nose.position.set(0, -0.01, 0.155);

    const hair = new THREE.Mesh(
      new THREE.SphereGeometry(0.162, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat
    );
    hair.scale.set(0.94, 1.06, 1.0);
    hair.position.set(0, 0.02, -0.01);

    const shades = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.16, 4, 6), hairMat);
    shades.rotation.z = Math.PI / 2;
    shades.position.set(0, 0.02, 0.145);

    this.headGroup.add(cranium, jaw, nose, hair, shades);
    this.torsoGroup.add(waist, chest, innerShirt, collar, pack, neck, this.headGroup);

    // Articulated 2-segment Arms (Shoulder -> UpperArm -> Elbow -> Forearm -> Hand)
    const buildArm = (side: -1 | 1) => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.28, 0.46, 0);

      const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.062, 0.2, 4, 8), jacketMat);
      upper.position.y = -0.13;
      upper.castShadow = true;

      const elbow = new THREE.Group();
      elbow.position.y = -0.26;

      const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.18, 4, 8), skinMat);
      forearm.position.y = -0.12;
      forearm.castShadow = true;

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), skinMat);
      hand.scale.set(0.85, 1.1, 0.7);
      hand.position.y = -0.26;

      elbow.add(forearm, hand);
      shoulder.add(upper, elbow);
      this.torsoGroup.add(shoulder);
      return { shoulder, elbow };
    };

    const lArm = buildArm(-1);
    const rArm = buildArm(1);
    this.leftUpperArm = lArm.shoulder;
    this.leftForearm = lArm.elbow;
    this.rightUpperArm = rArm.shoulder;
    this.rightForearm = rArm.elbow;

    // Articulated 2-segment Legs (Hip -> Thigh -> Knee -> Shin -> Sneaker)
    const buildLeg = (side: -1 | 1) => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.12, -0.02, 0);

      const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.084, 0.28, 4, 10), pantsMat);
      thigh.position.y = -0.19;
      thigh.castShadow = true;

      const knee = new THREE.Group();
      knee.position.y = -0.4;

      const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.28, 4, 10), pantsMat);
      shin.position.y = -0.19;
      shin.castShadow = true;

      const shoe = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.13, 4, 8), shoeMat);
      shoe.rotation.x = Math.PI / 2;
      shoe.position.set(0, -0.4, 0.055);
      shoe.castShadow = true;

      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.03, 0.25), soleMat);
      sole.position.set(0, -0.445, 0.055);

      knee.add(shin, shoe, sole);
      hip.add(thigh, knee);
      this.hipsGroup.add(hip);
      return { hip, knee };
    };

    const lLeg = buildLeg(-1);
    const rLeg = buildLeg(1);
    this.leftThigh = lLeg.hip;
    this.leftShin = lLeg.knee;
    this.rightThigh = rLeg.hip;
    this.rightShin = rLeg.knee;

    scene.add(this.mesh);
    this.bindInputs();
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
    this.camInitialized = false;
    this.headGroup.visible = this.cameraMode === 'third';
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
    this.active = enabled;
    this.mesh.visible = enabled;
    this.headGroup.visible = enabled && this.cameraMode === 'third';
    if (enabled) {
      this.body.collisionResponse = true;
      this.body.type = CANNON.Body.DYNAMIC;
      this.body.mass = 72;
      this.body.updateMassProperties();
      if (x !== undefined && y !== undefined && z !== undefined) {
        this.body.position.set(x, Math.max(0.15, y), z);
      }
      this.body.velocity.set(0, 0, 0);
      this.camInitialized = false;
    } else {
      this.body.type = CANNON.Body.KINEMATIC;
      this.body.collisionResponse = false;
      this.body.position.set(0, -120, 0);
      this.body.velocity.set(0, 0, 0);
    }
  }

  public update(dt: number, camera: THREE.PerspectiveCamera): void {
    if (!this.active) return;

    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    this.idleTime += dt;
    this.wasGrounded = this.isGrounded;
    this.checkGround();

    // Play landing footstep thud when returning to ground
    if (!this.wasGrounded && this.isGrounded) {
      this.sound.playFootstep(1.25, this.isCrouching);
    }

    // Smooth crouch blend & dynamic collider height
    const targetCrouch = this.isCrouching ? 1 : 0;
    this.crouchBlend += (targetCrouch - this.crouchBlend) * (1 - Math.exp(-12 * dt));
    this.body.shapeOffsets[1].y = THREE.MathUtils.lerp(1.24, 0.84, this.crouchBlend);

    let moveF = 0;
    let moveR = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) moveF += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) moveF -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) moveR += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) moveR -= 1;

    const isSprinting =
      !this.isCrouching && (this.keys.has('ShiftLeft') || this.keys.has('ShiftRight'));
    const targetSpeed = this.isCrouching
      ? this.crouchSpeed
      : isSprinting
        ? this.sprintSpeed * this.sprintMultiplier
        : this.walkSpeed;

    const forwardX = -Math.sin(this.yaw);
    const forwardZ = -Math.cos(this.yaw);
    const rightX = Math.cos(this.yaw);
    const rightZ = -Math.sin(this.yaw);

    let dirX = forwardX * moveF + rightX * moveR;
    let dirZ = forwardZ * moveF + rightZ * moveR;
    const len = Math.hypot(dirX, dirZ);

    if (len > 0.01) {
      dirX /= len;
      dirZ /= len;

      const wall = this.probeWall(dirX, dirZ);
      let desiredVx = dirX * targetSpeed;
      let desiredVz = dirZ * targetSpeed;
      if (wall) {
        const intoWall = desiredVx * wall.nx + desiredVz * wall.nz;
        if (intoWall < 0) {
          desiredVx -= wall.nx * intoWall;
          desiredVz -= wall.nz * intoWall;
        }
      }

      const accel = this.isGrounded ? 22 : 9;
      const blend = 1 - Math.exp(-accel * dt);
      this.body.velocity.x += (desiredVx - this.body.velocity.x) * blend;
      this.body.velocity.z += (desiredVz - this.body.velocity.z) * blend;

      if (this.cameraMode === 'third') {
        const targetYaw = Math.atan2(dirX, dirZ);
        let diff = targetYaw - this.charYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        this.charYaw += diff * (1 - Math.exp(-15 * dt));
      }
    } else if (this.isGrounded) {
      const stopBlend = 1 - Math.exp(-20 * dt);
      this.body.velocity.x *= 1 - stopBlend;
      this.body.velocity.z *= 1 - stopBlend;
    }

    if (this.cameraMode === 'first') {
      // Face camera heading in 1st person
      this.charYaw = this.yaw + Math.PI;
    }

    // Jump (automatically uncrouches if clear overhead)
    const now = performance.now();
    const hasBufferedJump = now - this.jumpBufferTime < 130;
    const canJump = this.isGrounded || now - this.lastGroundTime < 140;
    if ((this.keys.has('Space') || hasBufferedJump) && canJump && this.jumpCooldown <= 0) {
      if (this.isCrouching) this.isCrouching = false;
      this.body.velocity.y = this.jumpVelocity;
      this.isGrounded = false;
      this.jumpCooldown = 0.25;
      this.jumpBufferTime = -1000;
      this.sound.playJump();
    }

    if (!this.isGrounded && this.body.velocity.y < 0) {
      this.body.velocity.y -= 8.5 * dt;
    }

    // Sync mesh & animate multi-joint rig
    this.mesh.position.set(this.body.position.x, this.body.position.y, this.body.position.z);
    this.mesh.rotation.y = this.charYaw;

    const horizSpeed = Math.hypot(this.body.velocity.x, this.body.velocity.z);
    const animBlend = 1 - Math.exp(-14 * dt);

    const baseHipsY = THREE.MathUtils.lerp(0.86, 0.52, this.crouchBlend);
    this.hipsGroup.position.y = baseHipsY;

    if (!this.isGrounded) {
      this.leftUpperArm.rotation.x += (-0.6 - this.leftUpperArm.rotation.x) * animBlend;
      this.rightUpperArm.rotation.x += (0.45 - this.rightUpperArm.rotation.x) * animBlend;
      this.leftForearm.rotation.x += (-0.4 - this.leftForearm.rotation.x) * animBlend;
      this.rightForearm.rotation.x += (-0.5 - this.rightForearm.rotation.x) * animBlend;
      this.leftThigh.rotation.x += (-0.55 - this.leftThigh.rotation.x) * animBlend;
      this.leftShin.rotation.x += (0.95 - this.leftShin.rotation.x) * animBlend;
      this.rightThigh.rotation.x += (0.25 - this.rightThigh.rotation.x) * animBlend;
      this.rightShin.rotation.x += (0.45 - this.rightShin.rotation.x) * animBlend;
      this.torsoGroup.rotation.x += (0.12 - this.torsoGroup.rotation.x) * animBlend;
    } else if (horizSpeed > 0.35) {
      this.walkCycle += dt * horizSpeed * 1.48;
      const s = Math.sin(this.walkCycle);
      const sign = s >= 0 ? 1 : -1;
      if (sign !== this.prevSinSign) {
        this.prevSinSign = sign;
        this.sound.playFootstep(isSprinting ? 1.15 : 0.85, this.isCrouching);
      }

      const amp = Math.min(0.88, horizSpeed / 8.5);
      const thighBias = -0.68 * this.crouchBlend;
      const kneeBase = THREE.MathUtils.lerp(0.18, 1.38, this.crouchBlend);

      const swing = s * amp;
      this.leftThigh.rotation.x = thighBias - swing;
      this.rightThigh.rotation.x = thighBias + swing;

      // Knees bend naturally on backswing
      this.leftShin.rotation.x = kneeBase + Math.max(0, swing) * 0.85;
      this.rightShin.rotation.x = kneeBase + Math.max(0, -swing) * 0.85;

      this.leftUpperArm.rotation.x = swing * 0.85;
      this.rightUpperArm.rotation.x = -swing * 0.85;
      this.leftForearm.rotation.x = -0.35 - Math.max(0, -swing) * 0.55;
      this.rightForearm.rotation.x = -0.35 - Math.max(0, swing) * 0.55;

      // Subtle vertical stride bob
      this.hipsGroup.position.y = baseHipsY + Math.abs(Math.cos(this.walkCycle)) * 0.045;
      const targetLean = (isSprinting && horizSpeed > 7 ? 0.16 : 0.04) + this.crouchBlend * 0.28;
      this.torsoGroup.rotation.x += (targetLean - this.torsoGroup.rotation.x) * animBlend;
    } else {
      const thighIdle = -0.78 * this.crouchBlend;
      const kneeIdle = 1.48 * this.crouchBlend;
      this.leftThigh.rotation.x += (thighIdle - this.leftThigh.rotation.x) * animBlend;
      this.rightThigh.rotation.x += (thighIdle - this.rightThigh.rotation.x) * animBlend;
      this.leftShin.rotation.x += (kneeIdle - this.leftShin.rotation.x) * animBlend;
      this.rightShin.rotation.x += (kneeIdle - this.rightShin.rotation.x) * animBlend;

      this.leftUpperArm.rotation.x *= 1 - animBlend;
      this.rightUpperArm.rotation.x *= 1 - animBlend;
      this.leftForearm.rotation.x += (-0.15 - this.leftForearm.rotation.x) * animBlend;
      this.rightForearm.rotation.x += (-0.15 - this.rightForearm.rotation.x) * animBlend;
      this.torsoGroup.rotation.x +=
        (this.crouchBlend * 0.26 - this.torsoGroup.rotation.x) * animBlend;
      this.hipsGroup.position.y = baseHipsY + Math.sin(this.idleTime * 2.1) * 0.012;
    }

    // Dynamic FOV when sprinting
    const targetFov = isSprinting && horizSpeed > 7.5 ? 65 : 60;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-8 * dt));
      camera.updateProjectionMatrix();
    }

    if (this.cameraMode === 'first') {
      const eyeY = this.body.position.y + THREE.MathUtils.lerp(1.62, 1.06, this.crouchBlend);
      const lookX = this.body.position.x - Math.sin(this.yaw) * Math.cos(this.pitch) * 10;
      const lookY = eyeY - Math.sin(this.pitch) * 10;
      const lookZ = this.body.position.z - Math.cos(this.yaw) * Math.cos(this.pitch) * 10;
      camera.position.set(this.body.position.x, eyeY, this.body.position.z);
      camera.lookAt(lookX, lookY, lookZ);
    } else {
      const shoulderX = Math.cos(this.yaw) * 0.46;
      const shoulderZ = -Math.sin(this.yaw) * 0.46;
      const pivotY = this.body.position.y + THREE.MathUtils.lerp(1.56, 1.04, this.crouchBlend);
      this.updateOrbitCamera(
        camera,
        dt,
        this.body.position.x + shoulderX,
        pivotY,
        this.body.position.z + shoulderZ
      );
    }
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

    const pullRate = safeDist < this.currentCamDist ? 24 : 9;
    this.currentCamDist += (safeDist - this.currentCamDist) * (1 - Math.exp(-pullRate * dt));

    const finalHoriz = Math.cos(this.pitch) * this.currentCamDist;
    const finalX = targetX + Math.sin(this.yaw) * finalHoriz;
    const finalY = Math.max(0.55, targetY + Math.sin(this.pitch) * this.currentCamDist);
    const finalZ = targetZ + Math.cos(this.yaw) * finalHoriz;

    const desiredPos = new THREE.Vector3(finalX, finalY, finalZ);
    const desiredTarget = new THREE.Vector3(targetX, targetY, targetZ);

    if (!this.camInitialized) {
      this.camPosSmoothed.copy(desiredPos);
      this.camTargetSmoothed.copy(desiredTarget);
      this.camInitialized = true;
    } else {
      const posBlend = 1 - Math.exp(-16 * dt);
      const tgtBlend = 1 - Math.exp(-22 * dt);
      this.camPosSmoothed.lerp(desiredPos, posBlend);
      this.camTargetSmoothed.lerp(desiredTarget, tgtBlend);
    }

    camera.position.copy(this.camPosSmoothed);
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
    const res = new CANNON.RaycastResult();
    this.physics.world.raycastClosest(
      from,
      to,
      {
        collisionFilterMask:
          COLLISION_GROUPS.BUILDING | COLLISION_GROUPS.BRIDGE | COLLISION_GROUPS.GROUND,
        skipBackfaces: true,
      },
      res
    );
    if (res.hasHit) {
      return Math.max(1.15, res.distance - 0.42);
    }
    return desiredDist;
  }

  public orbitBy(dx: number, dy: number): void {
    const scale = 0.0026 * this.sensitivity;
    this.yaw -= dx * scale;
    const minPitch = this.cameraMode === 'first' ? -1.1 : -0.18;
    const maxPitch = this.cameraMode === 'first' ? 1.1 : 1.22;
    this.pitch = THREE.MathUtils.clamp(this.pitch + dy * scale * 0.85, minPitch, maxPitch);
  }

  public snapBehind(yawRad: number): void {
    this.yaw = yawRad;
  }

  public restorePose(x: number, y: number, z: number, yaw: number): void {
    this.body.position.set(x, y, z);
    this.body.velocity.set(0, 0, 0);
    this.yaw = yaw;
    this.camInitialized = false;
  }

  private probeWall(dirX: number, dirZ: number): { nx: number; nz: number } | null {
    const pos = this.body.position;
    const heights = this.isCrouching ? [0.42, 0.78] : [0.45, 1.08];
    for (const h of heights) {
      const from = new CANNON.Vec3(pos.x, pos.y + h, pos.z);
      const to = new CANNON.Vec3(pos.x + dirX * 0.62, pos.y + h, pos.z + dirZ * 0.62);
      const res = new CANNON.RaycastResult();
      this.physics.world.raycastClosest(
        from,
        to,
        {
          collisionFilterMask: COLLISION_GROUPS.BUILDING | COLLISION_GROUPS.BRIDGE,
          skipBackfaces: true,
        },
        res
      );
      if (res.hasHit && Math.abs(res.hitNormalWorld.y) < 0.55) {
        return { nx: res.hitNormalWorld.x, nz: res.hitNormalWorld.z };
      }
    }
    return null;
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
    const res = new CANNON.RaycastResult();
    for (const [ox, oz] of offsets) {
      const from = new CANNON.Vec3(pos.x + ox, pos.y + 0.4, pos.z + oz);
      const to = new CANNON.Vec3(pos.x + ox, pos.y - 0.16, pos.z + oz);
      res.reset();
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
        res
      );
      if (res.hasHit) {
        hitGround = true;
        break;
      }
    }
    this.isGrounded = hitGround && this.body.velocity.y <= 1.5;
    if (this.isGrounded) {
      this.lastGroundTime = performance.now();
    }
  }

  private bindInputs(): void {
    window.addEventListener('keydown', (e) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (
        e.code === 'Space' ||
        e.code === 'ArrowUp' ||
        e.code === 'ArrowDown' ||
        e.code === 'ArrowLeft' ||
        e.code === 'ArrowRight'
      ) {
        e.preventDefault();
      }
      this.keys.add(e.code);
      if (e.code === 'Space') {
        this.jumpBufferTime = performance.now();
      }
      if (e.code === 'ControlLeft' || e.code === 'KeyX') {
        if (!e.repeat) this.isCrouching = !this.isCrouching;
      }
      if (e.code === 'KeyC') {
        this.yaw = this.charYaw + Math.PI;
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    this.domElement.addEventListener('click', () => {
      if (document.pointerLockElement !== this.domElement) {
        try {
          this.domElement.requestPointerLock();
        } catch {
          // ignore
        }
      }
    });

    this.domElement.addEventListener('mousedown', (e) => {
      if (e.button === 0 || e.button === 2) this.isDragging = true;
    });
    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement === this.domElement || this.isDragging) {
        this.orbitBy(e.movementX, e.movementY);
      }
    });
    window.addEventListener(
      'wheel',
      (e) => {
        if (this.cameraMode === 'third') {
          this.camDistance = Math.max(3.0, Math.min(15.0, this.camDistance + e.deltaY * 0.006));
        }
      },
      { passive: true }
    );
  }
}
