import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../physics/PhysicsWorld';
import type { VehicleKind } from '../types/world';
import type { SoundEngine } from '../audio/SoundEngine';
import type { CameraMode } from '../player/PlayerController';

export interface VehicleTelemetry {
  speedKmh: number;
  rpmNorm: number;
  gearLabel: string;
  isBraking: boolean;
  isReversing: boolean;
}

export interface DrivableVehicle {
  id: string;
  label: string;
  kind: VehicleKind;
  chassisBody: CANNON.Body;
  vehicle: CANNON.RaycastVehicle;
  meshGroup: THREE.Group;
  bodyMesh: THREE.Group;
  wheelMeshes: THREE.Object3D[];
  headLightMat: THREE.MeshStandardMaterial;
  tailLightMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
  headSpot?: THREE.SpotLight;
  riderMesh?: THREE.Group;
  steeringWheel?: THREE.Object3D;
  cockpitEyeLocal: THREE.Vector3;
  maxSteer: number;
  engineForce: number;
  brakeForce: number;
  topSpeedKmh: number;
  steerState: number;
  throttleState: number;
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

  // Smooth chase + free-orbit camera state
  private camOrbitYaw = 0;
  private camPitch = 0.24;
  private camDistance = 7.4;
  private currentCamDist = 7.4;
  private sensitivity = 1.0;
  private lastMouseMoveTime = 0;
  private isDragging = false;
  private readonly camPosSmoothed = new THREE.Vector3();
  private readonly camTargetSmoothed = new THREE.Vector3();
  private camInitialized = false;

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

    window.addEventListener('keydown', (e) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      this.keys.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));

    domElement.addEventListener('mousedown', (e) => {
      if (e.button === 0 || e.button === 2) this.isDragging = true;
    });
    window.addEventListener('mouseup', () => {
      this.isDragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this.activeVehicle) return;
      if (document.pointerLockElement === this.domElement || this.isDragging) {
        const scale = 0.0026 * this.sensitivity;
        this.camOrbitYaw -= e.movementX * scale;
        this.camPitch = THREE.MathUtils.clamp(this.camPitch + e.movementY * scale * 0.8, 0.04, 1.05);
        this.lastMouseMoveTime = performance.now();
      }
    });
    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.activeVehicle) return;
        this.camDistance = THREE.MathUtils.clamp(this.camDistance + e.deltaY * 0.006, 4.2, 16.0);
      },
      { passive: true }
    );

    // Run motorcycle & 3-wheeler stabilization on every physics substep
    this.physics.world.addEventListener('preStep', () => {
      let steer = 0;
      if (this.activeVehicle) {
        if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer += 1;
        if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer -= 1;
      }
      for (const v of this.vehicles) {
        if (v.kind === 'motorcycle') {
          this.stabilizeMotorcycle(v, v === this.activeVehicle ? steer : 0);
        } else if (v.kind === 'autorickshaw') {
          this.stabilizeThreeWheeler(v, v === this.activeVehicle ? steer : 0);
        }
      }
    });
  }

  public setSensitivity(sens: number): void {
    this.sensitivity = THREE.MathUtils.clamp(sens, 0.25, 3.0);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.camOrbitYaw = 0;
    this.camPitch = mode === 'first' ? 0.04 : 0.24;
    this.camInitialized = false;
  }

  public getTelemetry(): VehicleTelemetry {
    const active = this.activeVehicle;
    if (!active) {
      return { speedKmh: 0, rpmNorm: 0, gearLabel: 'N', isBraking: false, isReversing: false };
    }
    const speedKmh = this.getSpeedKmh();
    if (this.lastReversing) {
      return {
        speedKmh,
        rpmNorm: Math.min(1, 0.25 + speedKmh / 45),
        gearLabel: 'R',
        isBraking: this.lastBraking,
        isReversing: true,
      };
    }
    const gearSpan = active.kind === 'car' ? 32 : 26;
    const gear = speedKmh < 2 && Math.abs(this.lastThrottle) < 0.1 ? 0 : Math.min(5, Math.floor(speedKmh / gearSpan) + 1);
    const rpmNorm =
      gear === 0
        ? 0.15
        : Math.min(1, 0.22 + ((speedKmh % gearSpan) / gearSpan) * 0.62 + Math.abs(this.lastThrottle) * 0.16);
    return {
      speedKmh,
      rpmNorm,
      gearLabel: gear === 0 ? 'N' : String(gear),
      isBraking: this.lastBraking,
      isReversing: false,
    };
  }

  public getVehicles(): DrivableVehicle[] {
    return this.vehicles;
  }

  public getActiveVehicle(): DrivableVehicle | null {
    return this.activeVehicle;
  }

  public getSpeedKmh(): number {
    if (!this.activeVehicle) return 0;
    const v = this.activeVehicle.chassisBody.velocity;
    return Math.round(Math.hypot(v.x, v.z) * 3.6);
  }

  public spawnCar(
    id: string,
    label: string,
    x: number,
    z: number,
    yaw = 0,
    colorHex = 0xf8fafc,
    isCab = false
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
      color: 0x0b1320,
      roughness: 0.06,
      metalness: 0.2,
      clearcoat: 1.0,
      reflectivity: 0.95,
    });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.72, metalness: 0.25 });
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

    // Side-profile sculpted car silhouette extruded symmetrically across width
    const profile = new THREE.Shape();
    profile.moveTo(-2.0, 0.0);
    profile.lineTo(2.0, 0.0);
    profile.lineTo(2.04, 0.28);
    profile.lineTo(1.94, 0.44);
    profile.lineTo(0.98, 0.54);
    profile.lineTo(0.36, 1.0);
    profile.lineTo(-0.88, 1.0);
    profile.lineTo(-1.54, 0.58);
    profile.lineTo(-1.98, 0.5);
    profile.lineTo(-2.02, 0.18);
    profile.closePath();

    const chassisGeo = new THREE.ExtrudeGeometry(profile, {
      depth: 1.62,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.06,
      bevelSegments: 3,
    });
    chassisGeo.translate(0, 0, -0.81);
    chassisGeo.rotateY(-Math.PI / 2);

    const sculptedBody = new THREE.Mesh(chassisGeo, paintMat);
    sculptedBody.castShadow = true;
    sculptedBody.receiveShadow = true;

    // Greenhouse tinted glass wrap (slightly proud of chassis bevel so front/rear/side glass is clearly visible)
    const glassProfile = new THREE.Shape();
    glassProfile.moveTo(0.95, 0.55);
    glassProfile.lineTo(0.4, 0.99);
    glassProfile.lineTo(-0.88, 0.99);
    glassProfile.lineTo(-1.5, 0.58);
    glassProfile.closePath();
    const glassGeo = new THREE.ExtrudeGeometry(glassProfile, {
      depth: 1.66,
      bevelEnabled: true,
      bevelThickness: 0.092,
      bevelSize: 0.068,
      bevelSegments: 2,
    });
    glassGeo.translate(0, 0, -0.83);
    glassGeo.rotateY(-Math.PI / 2);
    const glassMesh = new THREE.Mesh(glassGeo, glassMat);

    // Explicit sloped rear & front windshield glass panels so bevel never hides them
    const frontGlassPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.46, 0.72), glassMat);
    frontGlassPanel.position.set(0, 0.8, 0.69);
    frontGlassPanel.rotation.x = -0.74;

    const rearGlassPanel = new THREE.Mesh(new THREE.PlaneGeometry(1.46, 0.72), glassMat);
    rearGlassPanel.position.set(0, 0.81, -1.24);
    rearGlassPanel.rotation.x = Math.PI + 0.88;

    for (const sx of [-0.905, 0.905]) {
      const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 0.36), glassMat);
      sideGlass.position.set(sx, 0.76, -0.25);
      sideGlass.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2;
      bodyMesh.add(sideGlass);
    }
    bodyMesh.add(frontGlassPanel, rearGlassPanel);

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

    const grille = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.22, 0.08), chromeMat);
    grille.position.set(0, 0.25, 2.07);

    const bumperF = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 0.14), trimMat);
    bumperF.position.set(0, 0.04, 2.04);
    const bumperR = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.14, 0.14), trimMat);
    bumperR.position.set(0, 0.04, -2.04);

    // Rajkot GJ-03 number plate
    const plateCanvas = document.createElement('canvas');
    plateCanvas.width = 128;
    plateCanvas.height = 36;
    const pctx = plateCanvas.getContext('2d')!;
    pctx.fillStyle = isCab ? '#facc15' : '#f8fafc';
    pctx.fillRect(0, 0, 128, 36);
    pctx.fillStyle = '#0f172a';
    pctx.font = 'bold 20px monospace';
    pctx.textAlign = 'center';
    pctx.fillText('GJ-03-RJ', 64, 25);
    const plateTex = new THREE.CanvasTexture(plateCanvas);
    plateTex.colorSpace = THREE.SRGBColorSpace;
    const plateMat = new THREE.MeshStandardMaterial({ map: plateTex, roughness: 0.4 });
    const plateF = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.12), plateMat);
    plateF.position.set(0, 0.14, 2.12);
    const plateR = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.12), plateMat);
    plateR.rotation.y = Math.PI;
    plateR.position.set(0, 0.26, -2.11);

    for (const sx of [-0.94, 0.94]) {
      const mirror = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.1, 4, 6), paintMat);
      mirror.rotation.z = Math.PI / 2;
      mirror.position.set(sx, 0.62, 0.68);
      bodyMesh.add(mirror);
    }

    for (const sx of [-0.62, 0.62]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.08), headLightMat);
      hl.position.set(sx, 0.34, 2.04);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.08), tailLightMat);
      tl.position.set(sx, 0.38, -2.04);
      const rl = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 0.08), reverseLightMat);
      rl.position.set(sx * 0.65, 0.38, -2.04);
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
      cabSign.position.set(0, 1.12, -0.15);
      bodyMesh.add(cabSign);
    }

    const headSpot = new THREE.SpotLight(0xfff1cc, 0, 65, Math.PI / 4.4, 0.42, 1.2);
    headSpot.position.set(0, 0.58, 2.05);
    const spotTarget = new THREE.Object3D();
    spotTarget.position.set(0, -0.55, 22);
    bodyMesh.add(headSpot, spotTarget);
    headSpot.target = spotTarget;

    // Interior dashboard & steering wheel (visible in First-Person driving mode)
    const dash = new THREE.Mesh(
      new THREE.BoxGeometry(1.42, 0.24, 0.34),
      new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.75 })
    );
    dash.position.set(0, 0.56, 0.54);
    const steeringWheel = new THREE.Group();
    steeringWheel.position.set(-0.35, 0.68, 0.35);
    steeringWheel.rotation.x = -0.35;
    const swRing = new THREE.Mesh(
      new THREE.TorusGeometry(0.16, 0.02, 8, 16),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 })
    );
    const swSpoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.3, 0.03, 0.02),
      new THREE.MeshStandardMaterial({ color: 0x475569 })
    );
    steeringWheel.add(swRing, swSpoke);
    bodyMesh.add(dash, steeringWheel);

    bodyMesh.add(sculptedBody, glassMesh, grille, bumperF, bumperR, plateF, plateR);
    this.scene.add(meshGroup);

    chassisBody.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (this.activeVehicle?.chassisBody === chassisBody) {
        this.sound.playCollision(impact);
      }
    });

    const wheelMeshes = vehicle.wheelInfos.map((wi) => this.createWheelMesh(wi.radius, 0.25));

    const record: DrivableVehicle = {
      id,
      label,
      kind: 'car',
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
      cockpitEyeLocal: new THREE.Vector3(-0.35, 1.08, 0.32),
      maxSteer: 0.56,
      engineForce: 9200,
      brakeForce: 145,
      topSpeedKmh: 165,
      steerState: 0,
      throttleState: 0,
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
    colorHex = 0xdc2626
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
    handlebar.position.set(0, 0.74, 0.52);

    const hl = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.1, 0.12, 10), headLightMat);
    hl.rotation.x = Math.PI / 2;
    hl.position.set(0, 0.58, 0.76);
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.06), tailLightMat);
    tl.position.set(0, 0.38, -0.82);

    const headSpot = new THREE.SpotLight(0xfff1cc, 0, 56, Math.PI / 4.8, 0.45, 1.2);
    headSpot.position.set(0, 0.62, 0.8);
    const spotTarget = new THREE.Object3D();
    spotTarget.position.set(0, -0.45, 18);
    bodyMesh.add(headSpot, spotTarget);
    headSpot.target = spotTarget;

    const riderMesh = new THREE.Group();
    const jacketMat = new THREE.MeshStandardMaterial({ color: 0x0284c7, roughness: 0.6 });
    const helmetMat = new THREE.MeshPhysicalMaterial({ color: 0xfacc15, roughness: 0.2, clearcoat: 0.9 });
    const visorMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.1, metalness: 0.8 });
    const rTorso = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 0.36, 4, 8), jacketMat);
    rTorso.position.set(0, 0.78, -0.15);
    rTorso.rotation.x = 0.3;
    const rHead = new THREE.Mesh(new THREE.SphereGeometry(0.19, 12, 10), helmetMat);
    rHead.position.set(0, 1.18, -0.02);
    const rVisor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.1, 0.1), visorMat);
    rVisor.position.set(0, 1.18, 0.14);
    riderMesh.add(rTorso, rHead, rVisor);
    riderMesh.visible = false;

    bodyMesh.add(frame, tank, seat, exhaustL, exhaustR, fork, handlebar, hl, tl, riderMesh);
    this.scene.add(meshGroup);

    chassisBody.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (this.activeVehicle?.chassisBody === chassisBody) {
        this.sound.playCollision(impact);
      }
    });

    const wheelMeshes = vehicle.wheelInfos.map((wi) => this.createWheelMesh(wi.radius, 0.15));

    const record: DrivableVehicle = {
      id,
      label,
      kind: 'motorcycle',
      chassisBody,
      vehicle,
      meshGroup,
      bodyMesh,
      wheelMeshes,
      headLightMat,
      tailLightMat,
      reverseLightMat,
      headSpot,
      riderMesh,
      cockpitEyeLocal: new THREE.Vector3(0, 1.15, 0.08),
      maxSteer: 0.5,
      engineForce: 3200,
      brakeForce: 58,
      topSpeedKmh: 150,
      steerState: 0,
      throttleState: 0,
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

    const canopyProfile = new THREE.Shape();
    canopyProfile.moveTo(-1.14, 0.34);
    canopyProfile.lineTo(0.68, 1.44);
    canopyProfile.lineTo(-1.08, 1.44);
    canopyProfile.closePath();
    const canopyGeo = new THREE.ExtrudeGeometry(canopyProfile, { depth: 1.22, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.03, bevelSegments: 2 });
    canopyGeo.translate(0, 0, -0.61);
    canopyGeo.rotateY(-Math.PI / 2);
    const canopy = new THREE.Mesh(canopyGeo, canopyMat);
    canopy.castShadow = true;

    const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.5, 0.05), glassMat);
    windshield.position.set(0, 1.08, 0.78);
    windshield.rotation.x = -0.34;

    const handlebar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 0.68, 8), trimMat);
    handlebar.rotation.z = Math.PI / 2;
    handlebar.position.set(0, 0.78, 0.62);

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

    const headSpot = new THREE.SpotLight(0xfff1cc, 0, 52, Math.PI / 4.4, 0.45, 1.2);
    headSpot.position.set(0, 0.5, 1.22);
    const spotTarget = new THREE.Object3D();
    spotTarget.position.set(0, -0.5, 18);
    bodyMesh.add(headSpot, spotTarget);
    headSpot.target = spotTarget;

    const riderMesh = new THREE.Group();
    const rTorso = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.18, 0.32, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.7 })
    );
    rTorso.position.set(0, 0.74, 0.22);
    const rHead = new THREE.Mesh(
      new THREE.SphereGeometry(0.15, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0xc98a5b, roughness: 0.7 })
    );
    rHead.position.set(0, 1.12, 0.24);
    riderMesh.add(rTorso, rHead);
    riderMesh.visible = false;

    bodyMesh.add(lowerBody, canopy, windshield, handlebar, passengerBench, hl, riderMesh);
    this.scene.add(meshGroup);

    chassisBody.addEventListener('collide', (ev: { contact: CANNON.ContactEquation }) => {
      const impact = Math.abs(ev.contact.getImpactVelocityAlongNormal());
      if (this.activeVehicle?.chassisBody === chassisBody) {
        this.sound.playCollision(impact);
      }
    });

    const wheelMeshes = vehicle.wheelInfos.map((wi) => this.createWheelMesh(wi.radius, 0.16));

    const record: DrivableVehicle = {
      id,
      label,
      kind: 'autorickshaw',
      chassisBody,
      vehicle,
      meshGroup,
      bodyMesh,
      wheelMeshes,
      headLightMat,
      tailLightMat,
      reverseLightMat,
      headSpot,
      riderMesh,
      steeringWheel: handlebar,
      cockpitEyeLocal: new THREE.Vector3(0, 1.06, 0.28),
      maxSteer: 0.58,
      engineForce: 2900,
      brakeForce: 62,
      topSpeedKmh: 85,
      steerState: 0,
      throttleState: 0,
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
      if (v.riderMesh) v.riderMesh.visible = false;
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
          exitPos = testPos;
          break;
        }
      }
      return { action: 'exited', vehicle: v, exitPos };
    }

    let nearest: DrivableVehicle | null = null;
    let bestD = 5.2;
    for (const v of this.vehicles) {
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
    this.activeVehicle = v;
    this.camOrbitYaw = 0;
    this.camPitch = v.kind === 'motorcycle' ? 0.22 : 0.25;
    this.camDistance = v.kind === 'motorcycle' ? 5.4 : 7.6;
    this.camInitialized = false;
    if (v.riderMesh) v.riderMesh.visible = true;
  }

  public enterVehicleById(id: string, x?: number, y?: number, z?: number, yaw?: number): DrivableVehicle | null {
    const v = this.vehicles.find((item) => item.id === id);
    if (!v) return null;
    if (x !== undefined && y !== undefined && z !== undefined) {
      v.chassisBody.position.set(x, y, z);
      v.chassisBody.velocity.set(0, 0, 0);
      v.chassisBody.angularVelocity.set(0, 0, 0);
      if (yaw !== undefined) {
        v.chassisBody.quaternion.setFromEuler(0, yaw, 0);
      }
    }
    this.activateVehicle(v);
    return v;
  }

  public honkActive(): boolean {
    if (!this.activeVehicle) return false;
    this.sound.playHorn(this.activeVehicle.kind, 1.0);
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
    const active = this.activeVehicle;
    let rawThrottle = 0;
    let steerInput = 0;
    let handbrake = false;

    if (active) {
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) rawThrottle += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) rawThrottle -= 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steerInput += 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steerInput -= 1;
      handbrake = this.keys.has('Space');

      // Snappy throttle & responsive speed-mapped steering
      active.throttleState += (rawThrottle - active.throttleState) * (1 - Math.exp(-15 * dt));

      const speedKmh = this.getSpeedKmh();
      const speedSteerScale = THREE.MathUtils.clamp(1.0 - speedKmh / 185, 0.38, 1.0);
      const targetSteer = steerInput * active.maxSteer * speedSteerScale;
      const steerRate = Math.abs(steerInput) > 0.01 ? 12 : 15;
      active.steerState += (targetSteer - active.steerState) * (1 - Math.exp(-steerRate * dt));

      const fwd = new CANNON.Vec3(0, 0, 1);
      active.chassisBody.quaternion.vmult(fwd, fwd);
      const forwardSpeed = active.chassisBody.velocity.dot(fwd);

      const isBraking =
        handbrake ||
        (rawThrottle < 0 && forwardSpeed > 0.9) ||
        (rawThrottle > 0 && forwardSpeed < -0.9);
      const isReversing = !isBraking && rawThrottle < -0.05 && forwardSpeed <= 0.9;

      const maxReached =
        (speedKmh >= active.topSpeedKmh && rawThrottle > 0) ||
        (isReversing && Math.abs(forwardSpeed) * 3.6 >= 48);

      let force = 0;
      if (!isBraking && !maxReached) {
        force = active.throttleState * active.engineForce * (isReversing ? 0.72 : 1.0);
      }

      // In cannon-es (indexForwardAxis=2, axleLocal=(-1,0,0)), negative engineForce drives forward (+Z)
      const driveForce = -force;
      if (active.kind === 'car') {
        active.vehicle.setSteeringValue(active.steerState, 0);
        active.vehicle.setSteeringValue(active.steerState, 1);
        active.vehicle.applyEngineForce(driveForce * 0.4, 0);
        active.vehicle.applyEngineForce(driveForce * 0.4, 1);
        active.vehicle.applyEngineForce(driveForce * 0.6, 2);
        active.vehicle.applyEngineForce(driveForce * 0.6, 3);
      } else {
        active.vehicle.setSteeringValue(active.steerState, 0);
        active.vehicle.applyEngineForce(driveForce * 0.45, 0);
        active.vehicle.applyEngineForce(driveForce * 0.55, 1);
      }

      const bForce = handbrake
        ? active.brakeForce * 1.35
        : isBraking
          ? active.brakeForce
          : Math.abs(rawThrottle) < 0.05
            ? 2.8
            : 0;

      for (let i = 0; i < active.vehicle.wheelInfos.length; i++) {
        active.vehicle.setBrake(bForce, i);
      }

      this.lastBraking = isBraking;
      this.lastReversing = isReversing;
      this.lastThrottle = rawThrottle;

      if (active.steeringWheel) {
        if (active.kind === 'car') {
          active.steeringWheel.rotation.z = active.steerState * 2.2;
        } else {
          active.steeringWheel.rotation.y = active.steerState * 0.7;
        }
      }

      active.tailLightMat.emissiveIntensity = isBraking ? 3.2 : 0.35 + nightFactor * 0.9;
      active.reverseLightMat.emissiveIntensity = isReversing ? 2.4 : 0.0;
    } else {
      this.lastBraking = false;
      this.lastReversing = false;
      this.lastThrottle = 0;
    }

    this.sound.updateEngine(active?.kind ?? null, this.getSpeedKmh(), rawThrottle);

    // Sync all vehicles (motorcycle stabilization runs in physics preStep)
    for (const v of this.vehicles) {
      v.headLightMat.emissiveIntensity = 0.25 + nightFactor * 2.4;
      if (v.headSpot) {
        v.headSpot.intensity = v === active ? nightFactor * 54 : 0;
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

    // Camera update (1st-person cockpit or 3rd-person chase with anti-clipping)
    if (active) {
      const pos = active.meshGroup.position;
      const vehFwd = new THREE.Vector3(0, 0, 1).applyQuaternion(active.meshGroup.quaternion);
      const vehYaw = Math.atan2(vehFwd.x, vehFwd.z);
      const speedKmh = this.getSpeedKmh();

      if (this.cameraMode === 'first') {
        if (active.riderMesh) active.riderMesh.visible = false;
        const eyeWorld = active.cockpitEyeLocal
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
        if (active.riderMesh) active.riderMesh.visible = true;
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
        const safeDist = res.hasHit ? Math.max(2.1, res.distance - 0.5) : this.camDistance;
        const distRate = safeDist < this.currentCamDist ? 22 : 8;
        this.currentCamDist += (safeDist - this.currentCamDist) * (1 - Math.exp(-distRate * dt));

        const finalHoriz = Math.cos(this.camPitch) * this.currentCamDist;
        const finalPos = new THREE.Vector3(
          pos.x - Math.sin(camAngle) * finalHoriz,
          Math.max(0.8, pivotY + Math.sin(this.camPitch) * this.currentCamDist),
          pos.z - Math.cos(camAngle) * finalHoriz
        );
        const finalTarget = new THREE.Vector3(
          pos.x + vehFwd.x * 2.2,
          pivotY - 0.15,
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

      const targetFov = THREE.MathUtils.clamp(60 + speedKmh * 0.08, 60, 72);
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-5 * dt));
        camera.updateProjectionMatrix();
      }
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
    v.chassisBody.torque.x += correction.x * 4800 - v.chassisBody.angularVelocity.x * 260;
    v.chassisBody.torque.z += correction.z * 4800 - v.chassisBody.angularVelocity.z * 260;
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
