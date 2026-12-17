import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { COLLISION_GROUPS, PhysicsWorld } from '../physics/PhysicsWorld';

export const GANDHIGRAM_HOME = {
  id: 'gandhigram-home',
  name: 'Shanti Nivas · Player Home',
  gujaratiName: 'શાંતિ નિવાસ (ગાંધીગ્રામ · ગાંધીનગર)',
  x: -2060,
  z: -1061,
  roadEntryX: -2072,
  roadEntryZ: -1079,
  /** Facing NNW (-Z_local) parallel to corner street 372938131 near Gandhinagar */
  yaw: 0.28,
  chunkKey: 'c_-3_-2',
} as const;

export type HomeInteractionKind =
  | 'bed'
  | 'wardrobe'
  | 'save'
  | 'gate'
  | 'main_door'
  | 'balcony_door'
  | 'lights'
  | 'tv'
  | 'pc';

export interface HomeInteractionPrompt {
  kind: HomeInteractionKind;
  label: string;
  keyHint: string;
  distance: number;
}

export interface HomePersistedState {
  lightsOn: boolean;
  mainDoorOpen: boolean;
  balconyDoorOpen: boolean;
  gateOpen: boolean;
  tvOn: boolean;
  pcOn: boolean;
}

export interface VehicleParkingPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

interface DoorHingeAnim {
  pivot: THREE.Group;
  closedAngle: number;
  openAngle: number;
  angle: number;
  open: boolean;
  collider: {
    body: CANNON.Body | null;
    lx: number;
    ly: number;
    lz: number;
    hx: number;
    hy: number;
    hz: number;
  };
}

interface StaticBoxSpec {
  lx: number;
  ly: number;
  lz: number;
  hx: number;
  hy: number;
  hz: number;
  rx?: number;
  ry?: number;
  rz?: number;
  group: number;
}

const SLAB_GROUND_TOP = 0.20;
const SLAB_FIRST_TOP = 3.72;
const SLAB_ROOF_TOP = 7.22;

export class GandhigramHome {
  private readonly root = new THREE.Group();
  private readonly interiorGroup = new THREE.Group();
  private readonly staticSpecs: StaticBoxSpec[] = [];
  private activeBodies: CANNON.Body[] = [];
  private physicsAttached = false;

  private readonly gateLeaves: [DoorHingeAnim, DoorHingeAnim];
  private mainDoor!: DoorHingeAnim;
  private balconyDoor!: DoorHingeAnim;

  private interiorLights: THREE.PointLight[] = [];
  private interiorLightFixtures: THREE.MeshStandardMaterial[] = [];
  private exteriorSconces: THREE.MeshStandardMaterial[] = [];
  private exteriorPointLights: THREE.PointLight[] = [];

  private tvScreenMat!: THREE.MeshStandardMaterial;
  private tvTexture!: THREE.CanvasTexture;
  private tvCanvas!: HTMLCanvasElement;
  private tvCtx!: CanvasRenderingContext2D;
  private tvAnimTimer = 0;

  private pcScreenMat!: THREE.MeshStandardMaterial;
  private pcTexture!: THREE.CanvasTexture;
  private pcCanvas!: HTMLCanvasElement;
  private pcCtx!: CanvasRenderingContext2D;
  private pcTowerMat!: THREE.MeshStandardMaterial;

  private state: HomePersistedState = {
    lightsOn: true,
    mainDoorOpen: false,
    balconyDoorOpen: false,
    gateOpen: false,
    tvOn: true,
    pcOn: true,
  };

  private readonly cosY = Math.cos(GANDHIGRAM_HOME.yaw);
  private readonly sinY = Math.sin(GANDHIGRAM_HOME.yaw);
  private readonly baseQuat = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, GANDHIGRAM_HOME.yaw, 0, 'YXZ')
  );

  constructor(
    private readonly scene: THREE.Scene,
    private readonly physics: PhysicsWorld
  ) {
    this.root.name = 'GandhigramPlayerHome';
    this.root.position.set(GANDHIGRAM_HOME.x, 0, GANDHIGRAM_HOME.z);
    this.root.rotation.y = GANDHIGRAM_HOME.yaw;
    this.root.add(this.interiorGroup);

    const textures = this.createProceduralTextures();

    this.buildCompoundAndDriveway(textures);
    this.gateLeaves = this.buildMainGate();
    this.buildCarport(textures);
    this.buildGardenAndDetails();
    this.buildBungalowStructure(textures);
    this.buildGroundFloorInterior(textures);
    this.buildFirstFloorInterior(textures);
    this.buildRooftopTerrace(textures);
    this.buildSignageAndLighting(textures.nameplateTex);

    this.scene.add(this.root);
    this.redrawScreens();
    this.applyVisualStatesImmediate();
  }

  public localToWorld(lx: number, ly: number, lz: number): THREE.Vector3 {
    const wx = GANDHIGRAM_HOME.x + lx * this.cosY + lz * this.sinY;
    const wz = GANDHIGRAM_HOME.z - lx * this.sinY + lz * this.cosY;
    return new THREE.Vector3(wx, ly, wz);
  }

  public worldToLocal(wx: number, wy: number, wz: number): THREE.Vector3 {
    const dx = wx - GANDHIGRAM_HOME.x;
    const dz = wz - GANDHIGRAM_HOME.z;
    const lx = dx * this.cosY - dz * this.sinY;
    const lz = dx * this.sinY + dz * this.cosY;
    return new THREE.Vector3(lx, wy, lz);
  }

  public isInsideCompound(wx: number, wz: number, margin = 0.8): boolean {
    const dx = wx - GANDHIGRAM_HOME.x;
    const dz = wz - GANDHIGRAM_HOME.z;
    if (Math.abs(dx) > 22 || Math.abs(dz) > 22) return false;
    const lx = dx * this.cosY - dz * this.sinY;
    const lz = dx * this.sinY + dz * this.cosY;
    return lx >= -13.8 - margin && lx <= 13.8 + margin && lz >= -13.3 - margin && lz <= 11.8 + margin;
  }

  public hasLeftCompoundGate(wx: number, wz: number): boolean {
    const loc = this.worldToLocal(wx, 0, wz);
    return loc.z < -13.6 || !this.isInsideCompound(wx, wz, 0.2);
  }

  public getBedroomSpawnPose(): VehicleParkingPose {
    const p = this.localToWorld(2.2, SLAB_FIRST_TOP + 0.08, -1.2);
    return { x: p.x, y: p.y, z: p.z, yaw: GANDHIGRAM_HOME.yaw };
  }

  public getCarParkingPose(): VehicleParkingPose {
    const p = this.localToWorld(-7.8, 0.65, -4.4);
    return { x: p.x, y: p.y, z: p.z, yaw: GANDHIGRAM_HOME.yaw + Math.PI };
  }

  public getBikeParkingPose(): VehicleParkingPose {
    const p = this.localToWorld(-4.7, 0.55, -4.6);
    return { x: p.x, y: p.y, z: p.z, yaw: GANDHIGRAM_HOME.yaw + Math.PI };
  }

  public getState(): HomePersistedState {
    return { ...this.state };
  }

  public applyState(next?: Partial<HomePersistedState> | null): void {
    if (!next) return;
    if (typeof next.lightsOn === 'boolean') this.state.lightsOn = next.lightsOn;
    if (typeof next.mainDoorOpen === 'boolean') this.state.mainDoorOpen = next.mainDoorOpen;
    if (typeof next.balconyDoorOpen === 'boolean') this.state.balconyDoorOpen = next.balconyDoorOpen;
    if (typeof next.gateOpen === 'boolean') this.state.gateOpen = next.gateOpen;
    if (typeof next.tvOn === 'boolean') this.state.tvOn = next.tvOn;
    if (typeof next.pcOn === 'boolean') this.state.pcOn = next.pcOn;
    this.applyVisualStatesImmediate();
  }

  public resetForNewGame(): void {
    this.state = {
      lightsOn: true,
      mainDoorOpen: false,
      balconyDoorOpen: false,
      gateOpen: false,
      tvOn: true,
      pcOn: true,
    };
    this.applyVisualStatesImmediate();
  }

  private applyVisualStatesImmediate(): void {
    this.gateLeaves[0].open = this.state.gateOpen;
    this.gateLeaves[0].angle = this.state.gateOpen ? this.gateLeaves[0].openAngle : this.gateLeaves[0].closedAngle;
    this.gateLeaves[0].pivot.rotation.y = this.gateLeaves[0].angle;

    this.gateLeaves[1].open = this.state.gateOpen;
    this.gateLeaves[1].angle = this.state.gateOpen ? this.gateLeaves[1].openAngle : this.gateLeaves[1].closedAngle;
    this.gateLeaves[1].pivot.rotation.y = this.gateLeaves[1].angle;

    this.mainDoor.open = this.state.mainDoorOpen;
    this.mainDoor.angle = this.state.mainDoorOpen ? this.mainDoor.openAngle : this.mainDoor.closedAngle;
    this.mainDoor.pivot.rotation.y = this.mainDoor.angle;

    this.balconyDoor.open = this.state.balconyDoorOpen;
    this.balconyDoor.angle = this.state.balconyDoorOpen
      ? this.balconyDoor.openAngle
      : this.balconyDoor.closedAngle;
    this.balconyDoor.pivot.rotation.y = this.balconyDoor.angle;

    this.syncDynamicColliders();
    this.updateLightingMaterials(0.2);
  }

  public getNearbyInteraction(playerWorldPos: THREE.Vector3): HomeInteractionPrompt | null {
    const lp = this.worldToLocal(playerWorldPos.x, playerWorldPos.y, playerWorldPos.z);
    if (Math.abs(lp.x) > 16 || Math.abs(lp.z) > 16 || lp.y < -0.5 || lp.y > 9.5) return null;

    const candidates: {
      kind: HomeInteractionKind;
      label: string;
      lx: number;
      ly: number;
      lz: number;
      maxD: number;
    }[] = [
      { kind: 'gate', label: this.state.gateOpen ? 'Close Main Gate' : 'Open Main Gate', lx: -6.5, ly: 0.9, lz: -13.0, maxD: 4.2 },
      { kind: 'main_door', label: this.state.mainDoorOpen ? 'Close Front Door' : 'Open Front Door', lx: 1.6, ly: 1.1, lz: -3.2, maxD: 2.3 },
      { kind: 'balcony_door', label: this.state.balconyDoorOpen ? 'Close Balcony Door' : 'Open Balcony Door', lx: 1.8, ly: 4.6, lz: -3.2, maxD: 2.3 },
      { kind: 'tv', label: this.state.tvOn ? 'Turn Off TV' : 'Turn On TV', lx: 3.3, ly: 1.2, lz: 0.2, maxD: 2.8 },
      { kind: 'lights', label: this.state.lightsOn ? 'Switch Interior Lights Off' : 'Switch Interior Lights On', lx: 0.4, ly: 1.2, lz: -2.6, maxD: 2.1 },
      { kind: 'lights', label: this.state.lightsOn ? 'Switch Interior Lights Off' : 'Switch Interior Lights On', lx: 1.3, ly: 4.7, lz: 3.1, maxD: 2.1 },
      { kind: 'bed', label: 'Sleep on Bed (+8h & Full Health)', lx: 0.8, ly: 4.3, lz: -1.4, maxD: 2.5 },
      { kind: 'wardrobe', label: 'Open Wardrobe (Change Outfit)', lx: -1.1, ly: 4.5, lz: 1.4, maxD: 2.2 },
      { kind: 'pc', label: this.state.pcOn ? 'Turn Off Gaming PC' : 'Use Gaming PC', lx: 4.8, ly: 4.5, lz: -2.1, maxD: 2.2 },
      { kind: 'save', label: 'Save Progress at Home Desk', lx: 3.4, ly: 4.4, lz: 2.7, maxD: 2.2 },
    ];

    let best: HomeInteractionPrompt | null = null;
    for (const c of candidates) {
      if (Math.abs(lp.y - c.ly) > 1.85) continue;
      const d = Math.hypot(lp.x - c.lx, lp.z - c.lz);
      if (d <= c.maxD && (!best || d < best.distance)) {
        best = {
          kind: c.kind,
          label: c.label,
          keyHint: 'E',
          distance: d,
        };
      }
    }
    return best;
  }

  public interact(kind: HomeInteractionKind): { message: string; state: HomePersistedState } {
    switch (kind) {
      case 'gate':
        this.state.gateOpen = !this.state.gateOpen;
        this.gateLeaves[0].open = this.state.gateOpen;
        this.gateLeaves[1].open = this.state.gateOpen;
        this.syncDynamicColliders();
        return {
          message: this.state.gateOpen ? 'Compound main gate opened' : 'Compound main gate closed',
          state: this.getState(),
        };
      case 'main_door':
        this.state.mainDoorOpen = !this.state.mainDoorOpen;
        this.mainDoor.open = this.state.mainDoorOpen;
        this.syncDynamicColliders();
        return {
          message: this.state.mainDoorOpen ? 'Front door opened' : 'Front door closed',
          state: this.getState(),
        };
      case 'balcony_door':
        this.state.balconyDoorOpen = !this.state.balconyDoorOpen;
        this.balconyDoor.open = this.state.balconyDoorOpen;
        this.syncDynamicColliders();
        return {
          message: this.state.balconyDoorOpen ? 'Balcony door opened' : 'Balcony door closed',
          state: this.getState(),
        };
      case 'lights':
        this.state.lightsOn = !this.state.lightsOn;
        return {
          message: this.state.lightsOn ? 'Home interior lights switched ON' : 'Home interior lights switched OFF',
          state: this.getState(),
        };
      case 'tv':
        this.state.tvOn = !this.state.tvOn;
        return {
          message: this.state.tvOn ? 'Living room TV turned ON' : 'Living room TV turned OFF',
          state: this.getState(),
        };
      case 'pc':
        this.state.pcOn = !this.state.pcOn;
        return {
          message: this.state.pcOn ? 'Gaming PC booted up' : 'Gaming PC put to sleep',
          state: this.getState(),
        };
      case 'bed':
        return {
          message: 'Rested in Shanti Nivas bedroom (+8 hours, Health & Stamina restored)',
          state: this.getState(),
        };
      case 'wardrobe':
        return {
          message: 'Opened Wardrobe & Character Studio',
          state: this.getState(),
        };
      case 'save':
        return {
          message: 'Home Journal ready — select a slot to save',
          state: this.getState(),
        };
    }
  }

  public update(dt: number, focusWorldPos: THREE.Vector3, nightFactor: number): void {
    const dist = Math.hypot(focusWorldPos.x - GANDHIGRAM_HOME.x, focusWorldPos.z - GANDHIGRAM_HOME.z);

    // Distance-based physics attachment & interior culling
    if (dist < 130 && !this.physicsAttached) {
      this.attachPhysics();
    } else if (dist > 155 && this.physicsAttached) {
      this.detachPhysics();
    }

    this.interiorGroup.visible = dist < 72;

    if (dist > 140) return;

    // Smooth hinge animations
    this.stepHinge(this.gateLeaves[0], dt);
    this.stepHinge(this.gateLeaves[1], dt);
    this.stepHinge(this.mainDoor, dt);
    this.stepHinge(this.balconyDoor, dt);

    // Lighting & screens update (lightweight when nearby)
    this.updateLightingMaterials(nightFactor);
    if (this.interiorGroup.visible) {
      this.tvAnimTimer += dt;
      if (this.tvAnimTimer > 0.2) {
        this.tvAnimTimer = 0;
        this.redrawScreens();
      }
    }
  }

  private stepHinge(anim: DoorHingeAnim, dt: number): void {
    const target = anim.open ? anim.openAngle : anim.closedAngle;
    const diff = target - anim.angle;
    if (Math.abs(diff) > 0.002) {
      anim.angle += diff * Math.min(1, dt * 7.5);
      anim.pivot.rotation.y = anim.angle;
    }
  }

  private attachPhysics(): void {
    if (this.physicsAttached) return;
    this.physicsAttached = true;
    for (const s of this.staticSpecs) {
      const b = this.createWorldBody(s);
      this.activeBodies.push(b);
    }
    this.syncDynamicColliders();
  }

  private detachPhysics(): void {
    if (!this.physicsAttached) return;
    this.physicsAttached = false;
    for (const b of this.activeBodies) {
      this.physics.removeBody(b);
    }
    this.activeBodies = [];
    for (const g of [this.gateLeaves[0], this.gateLeaves[1], this.mainDoor, this.balconyDoor]) {
      if (g.collider.body) {
        this.physics.removeBody(g.collider.body);
        g.collider.body = null;
      }
    }
  }

  private syncDynamicColliders(): void {
    if (!this.physicsAttached) return;
    for (const anim of [this.gateLeaves[0], this.gateLeaves[1], this.mainDoor, this.balconyDoor]) {
      const col = anim.collider;
      if (anim.open && col.body) {
        this.physics.removeBody(col.body);
        col.body = null;
      } else if (!anim.open && !col.body) {
        col.body = this.createWorldBody({
          lx: col.lx,
          ly: col.ly,
          lz: col.lz,
          hx: col.hx,
          hy: col.hy,
          hz: col.hz,
          group: COLLISION_GROUPS.BUILDING,
        });
      }
    }
  }

  private createWorldBody(s: StaticBoxSpec): CANNON.Body {
    const pos = this.localToWorld(s.lx, s.ly, s.lz);
    const localQ = new THREE.Quaternion().setFromEuler(
      new THREE.Euler(s.rx ?? 0, s.ry ?? 0, s.rz ?? 0, 'YXZ')
    );
    const worldQ = this.baseQuat.clone().multiply(localQ);

    const body = new CANNON.Body({
      type: CANNON.Body.STATIC,
      material: this.physics.groundMaterial,
      collisionFilterGroup: s.group,
      collisionFilterMask: -1,
    });
    body.addShape(new CANNON.Box(new CANNON.Vec3(s.hx, s.hy, s.hz)));
    body.position.set(pos.x, pos.y, pos.z);
    body.quaternion.set(worldQ.x, worldQ.y, worldQ.z, worldQ.w);
    this.physics.world.addBody(body);
    return body;
  }

  private pushBoxCollider(
    lx: number,
    ly: number,
    lz: number,
    hx: number,
    hy: number,
    hz: number,
    group: number = COLLISION_GROUPS.BUILDING,
    rx = 0,
    ry = 0,
    rz = 0
  ): void {
    this.staticSpecs.push({ lx, ly, lz, hx, hy, hz, rx, ry, rz, group });
  }

  private addWallSegment(
    x0: number,
    z0: number,
    x1: number,
    z1: number,
    yBase: number,
    height: number,
    thickness: number,
    mat: THREE.Material,
    parent: THREE.Object3D = this.root,
    collide = true
  ): THREE.Mesh {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(thickness, height, len), mat);
    mesh.position.set((x0 + x1) * 0.5, yBase + height * 0.5, (z0 + z1) * 0.5);
    mesh.rotation.y = angle;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);

    if (collide) {
      this.pushBoxCollider(
        (x0 + x1) * 0.5,
        yBase + height * 0.5,
        (z0 + z1) * 0.5,
        thickness * 0.5,
        height * 0.5,
        len * 0.5,
        COLLISION_GROUPS.BUILDING,
        0,
        angle,
        0
      );
    }
    return mesh;
  }

  private addBoxMesh(
    lx: number,
    ly: number,
    lz: number,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    parent: THREE.Object3D = this.root,
    collide = true,
    group: number = COLLISION_GROUPS.BUILDING
  ): THREE.Mesh {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(lx, ly, lz);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    if (collide) {
      this.pushBoxCollider(lx, ly, lz, w * 0.5, h * 0.5, d * 0.5, group);
    }
    return mesh;
  }

  private createProceduralTextures() {
    const makeCanvasTex = (
      w: number,
      h: number,
      repX: number,
      repY: number,
      draw: (ctx: CanvasRenderingContext2D, cw: number, ch: number) => void
    ) => {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const ctx = cv.getContext('2d')!;
      draw(ctx, w, h);
      const tex = new THREE.CanvasTexture(cv);
      tex.wrapS = THREE.RepeatWrapping;
      tex.wrapT = THREE.RepeatWrapping;
      tex.repeat.set(repX, repY);
      tex.colorSpace = THREE.SRGBColorSpace;
      return tex;
    };

    const plaster = makeCanvasTex(256, 256, 4, 3, (ctx, w, h) => {
      ctx.fillStyle = '#efe4d0';
      ctx.fillRect(0, 0, w, h);
      for (let i = 0; i < 1600; i++) {
        ctx.fillStyle = i % 2 === 0 ? 'rgba(180,150,115,0.08)' : 'rgba(255,255,255,0.12)';
        ctx.fillRect((i * 73) % w, (i * 137) % h, 3, 2);
      }
    });

    const marbleFloor = makeCanvasTex(256, 256, 6, 6, (ctx, w, h) => {
      ctx.fillStyle = '#dfd9ce';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(130, 122, 110, 0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i <= 4; i++) {
        const p = (i * w) / 4;
        ctx.beginPath();
        ctx.moveTo(p, 0);
        ctx.lineTo(p, h);
        ctx.moveTo(0, p);
        ctx.lineTo(w, p);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(165, 145, 120, 0.14)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 14; i++) {
        ctx.beginPath();
        ctx.moveTo((i * 41) % w, 0);
        ctx.bezierCurveTo(90, 80, 160, 170, ((i * 89) % w), h);
        ctx.stroke();
      }
    });

    const drivewayPaver = makeCanvasTex(256, 256, 4, 5, (ctx, w, h) => {
      ctx.fillStyle = '#736c64';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 32) {
        const offset = (y / 32) % 2 === 0 ? 0 : 24;
        for (let x = -offset; x < w; x += 48) {
          ctx.fillStyle = (x + y) % 96 === 0 ? '#8c5d4c' : '#7b746b';
          ctx.fillRect(x + 2, y + 2, 44, 28);
        }
      }
    });

    const wood = makeCanvasTex(256, 256, 2, 2, (ctx, w, h) => {
      ctx.fillStyle = '#6c4224';
      ctx.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? 'rgba(40,20,8,0.2)' : 'rgba(145,95,55,0.16)';
        ctx.fillRect(0, y, w, 2);
      }
    });

    const rug = makeCanvasTex(256, 256, 1, 1, (ctx, w, h) => {
      ctx.fillStyle = '#7c2d23';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#e7af5d';
      ctx.lineWidth = 10;
      ctx.strokeRect(18, 18, w - 36, h - 36);
      ctx.strokeStyle = '#f3e5c7';
      ctx.lineWidth = 4;
      ctx.strokeRect(32, 32, w - 64, h - 64);
      ctx.fillStyle = '#d9913b';
      ctx.beginPath();
      ctx.arc(w / 2, h / 2, 42, 0, Math.PI * 2);
      ctx.fill();
    });

    const nameplateCv = document.createElement('canvas');
    nameplateCv.width = 512;
    nameplateCv.height = 160;
    const npCtx = nameplateCv.getContext('2d')!;
    npCtx.fillStyle = '#181e22';
    npCtx.fillRect(0, 0, 512, 160);
    npCtx.strokeStyle = '#e7af5d';
    npCtx.lineWidth = 6;
    npCtx.strokeRect(8, 8, 496, 144);
    npCtx.fillStyle = '#f6d594';
    npCtx.font = 'bold 38px "Segoe UI", sans-serif';
    npCtx.textAlign = 'center';
    npCtx.fillText('SHANTI NIVAS', 256, 68);
    npCtx.fillStyle = '#cbd5e1';
    npCtx.font = 'bold 26px "Noto Sans Gujarati", "Segoe UI", sans-serif';
    npCtx.fillText('શાંતિ નિવાસ · GANDHIGRAM', 256, 118);
    const nameplateTex = new THREE.CanvasTexture(nameplateCv);
    nameplateTex.colorSpace = THREE.SRGBColorSpace;

    this.tvCanvas = document.createElement('canvas');
    this.tvCanvas.width = 256;
    this.tvCanvas.height = 144;
    this.tvCtx = this.tvCanvas.getContext('2d')!;
    this.tvTexture = new THREE.CanvasTexture(this.tvCanvas);
    this.tvTexture.colorSpace = THREE.SRGBColorSpace;

    this.pcCanvas = document.createElement('canvas');
    this.pcCanvas.width = 256;
    this.pcCanvas.height = 144;
    this.pcCtx = this.pcCanvas.getContext('2d')!;
    this.pcTexture = new THREE.CanvasTexture(this.pcCanvas);
    this.pcTexture.colorSpace = THREE.SRGBColorSpace;

    return { plaster, marbleFloor, drivewayPaver, wood, rug, nameplateTex };
  }

  private buildCompoundAndDriveway(tex: ReturnType<GandhigramHome['createProceduralTextures']>): void {
    const plotFloorMat = new THREE.MeshStandardMaterial({ map: tex.drivewayPaver, roughness: 0.88, metalness: 0.04 });
    const apronMat = new THREE.MeshStandardMaterial({ color: 0x52565c, roughness: 0.9, metalness: 0.05 });
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xe7d7be, roughness: 0.85, metalness: 0.02 });
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0xb45c3e, roughness: 0.82, metalness: 0.04 });
    const grillMat = new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.45, metalness: 0.65 });

    // Courtyard paved base inside compound
    const yardFloor = new THREE.Mesh(new THREE.BoxGeometry(27.0, 0.08, 24.5), plotFloorMat);
    yardFloor.position.set(0, 0.02, -0.75);
    yardFloor.receiveShadow = true;
    this.root.add(yardFloor);

    // Seamless driveway apron meeting residential/corner street edge without overlapping traffic lanes
    const drivewayApron = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.05, 4.1), apronMat);
    drivewayApron.position.set(-6.5, 0.02, -15.05);
    drivewayApron.receiveShadow = true;
    this.root.add(drivewayApron);

    // Compound perimeter walls (height 1.85m)
    // Back wall (z = +11.5)
    this.addWallSegment(-13.5, 11.5, 13.5, 11.5, 0, 1.95, 0.28, wallMat);
    // West wall (x = -13.5)
    this.addWallSegment(-13.5, -13.0, -13.5, 11.5, 0, 1.95, 0.28, wallMat);
    // East wall (x = +13.5)
    this.addWallSegment(13.5, -13.0, 13.5, 11.5, 0, 1.95, 0.28, wallMat);
    // Front wall left of gate (x = -13.5 .. -8.9, z = -13.0)
    this.addWallSegment(-13.5, -13.0, -8.9, -13.0, 0, 1.85, 0.28, wallMat);
    // Front wall right of gate (x = -4.1 .. +13.5, z = -13.0)
    this.addWallSegment(-4.1, -13.0, 13.5, -13.0, 0, 1.25, 0.28, wallMat);
    // Front decorative steel railing above low front garden wall
    this.addWallSegment(-3.8, -13.0, 13.2, -13.0, 1.25, 0.55, 0.08, grillMat, this.root, false);

    // Corner & gate stone pillars
    const pillarCoords: [number, number][] = [
      [-13.5, -13.0],
      [-8.9, -13.0],
      [-4.1, -13.0],
      [13.5, -13.0],
      [-13.5, 11.5],
      [13.5, 11.5],
    ];
    for (const [px, pz] of pillarCoords) {
      this.addBoxMesh(px, 1.12, pz, 0.55, 2.24, 0.55, pillarMat, this.root, false);
      this.addBoxMesh(px, 2.30, pz, 0.68, 0.14, 0.68, wallMat, this.root, false);
    }
  }

  private buildMainGate(): [DoorHingeAnim, DoorHingeAnim] {
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x1e252a, roughness: 0.4, metalness: 0.75 });
    const woodSlats = new THREE.MeshStandardMaterial({ color: 0x7a4826, roughness: 0.62, metalness: 0.08 });

    const makeLeaf = (hingeX: number, dir: 1 | -1, openAngle: number): DoorHingeAnim => {
      const pivot = new THREE.Group();
      pivot.position.set(hingeX, 0.06, -13.0);
      this.root.add(pivot);

      const leafW = 2.25;
      const cx = dir * leafW * 0.5;
      const panel = new THREE.Mesh(new THREE.BoxGeometry(leafW, 1.75, 0.1), frameMat);
      panel.position.set(cx, 0.92, 0);
      panel.castShadow = true;
      pivot.add(panel);

      for (let i = -2; i <= 2; i++) {
        const slat = new THREE.Mesh(new THREE.BoxGeometry(0.28, 1.45, 0.13), woodSlats);
        slat.position.set(cx + i * 0.4, 0.92, 0);
        pivot.add(slat);
      }

      return {
        pivot,
        closedAngle: 0,
        openAngle,
        angle: 0,
        open: false,
        collider: {
          body: null,
          lx: hingeX + cx,
          ly: 0.95,
          lz: -13.0,
          hx: leafW * 0.5,
          hy: 0.95,
          hz: 0.12,
        },
      };
    };

    const leftLeaf = makeLeaf(-8.8, 1, -Math.PI * 0.48);
    const rightLeaf = makeLeaf(-4.2, -1, Math.PI * 0.48);
    return [leftLeaf, rightLeaf];
  }

  private buildCarport(tex: ReturnType<GandhigramHome['createProceduralTextures']>): void {
    const colMat = new THREE.MeshStandardMaterial({ color: 0xdccbb0, roughness: 0.78 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xa44a32, roughness: 0.68, metalness: 0.06 });
    const lineMat = new THREE.MeshStandardMaterial({ color: 0xf1bd72, roughness: 0.85 });

    // Carport roof & steel/masonry pillars along West side
    this.addBoxMesh(-10.2, 1.75, -8.2, 0.28, 3.5, 0.28, colMat);
    this.addBoxMesh(-10.2, 1.75, -0.5, 0.28, 3.5, 0.28, colMat);
    this.addBoxMesh(-3.0, 1.75, -8.2, 0.28, 3.5, 0.28, colMat);

    // Sloped terracotta-trimmed canopy roof above parking bays (y = 3.55)
    const canopy = new THREE.Mesh(new THREE.BoxGeometry(8.2, 0.22, 8.8), roofMat);
    canopy.position.set(-6.4, 3.6, -4.4);
    canopy.castShadow = true;
    canopy.receiveShadow = true;
    this.root.add(canopy);
    this.pushBoxCollider(-6.4, 3.6, -4.4, 4.1, 0.12, 4.4, COLLISION_GROUPS.BUILDING);

    // Parking floor bay stripes
    const stripeMat = lineMat;
    const drawBay = (bx: number, bz: number, bw: number, bd: number) => {
      const m1 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, bd), stripeMat);
      m1.position.set(bx - bw * 0.5, 0.07, bz);
      const m2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, bd), stripeMat);
      m2.position.set(bx + bw * 0.5, 0.07, bz);
      const m3 = new THREE.Mesh(new THREE.BoxGeometry(bw, 0.02, 0.1), stripeMat);
      m3.position.set(bx, 0.07, bz + bd * 0.5);
      this.root.add(m1, m2, m3);
    };
    drawBay(-7.8, -4.4, 2.5, 4.8); // Car bay
    drawBay(-4.7, -4.6, 1.4, 2.6); // Motorcycle bay

    // Stone walkway tiles from gate to front entrance steps
    const walkMat = new THREE.MeshStandardMaterial({ map: tex.marbleFloor, roughness: 0.6 });
    const walkway = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.04, 8.0), walkMat);
    walkway.position.set(1.6, 0.06, -8.5);
    walkway.receiveShadow = true;
    this.root.add(walkway);
  }

  private buildGardenAndDetails(): void {
    const grassMat = new THREE.MeshStandardMaterial({ color: 0x3b7236, roughness: 0.94 });
    const planterBorder = new THREE.MeshStandardMaterial({ color: 0xb97d56, roughness: 0.8 });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c3e27, roughness: 0.92 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0x2f6a31, roughness: 0.82 });
    const flowerMat = new THREE.MeshStandardMaterial({ color: 0xd94680, roughness: 0.72 });

    // Front East Lawn Bed (clear of walkway x = 3.2..12.8, z = -12.2..-4.2)
    const lawn = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.09, 7.6), grassMat);
    lawn.position.set(8.0, 0.06, -8.2);
    lawn.receiveShadow = true;
    this.root.add(lawn);

    const border = new THREE.Mesh(new THREE.BoxGeometry(9.5, 0.14, 7.9), planterBorder);
    border.position.set(8.0, 0.04, -8.2);
    this.root.add(border);

    // Neem/Ashoka courtyard saplings & bougainvillea shrubs
    const addTree = (tx: number, tz: number, h: number) => {
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.22, h * 0.55, 7), trunkMat);
      trunk.position.set(tx, h * 0.275, tz);
      trunk.castShadow = true;
      const crown = new THREE.Mesh(new THREE.IcosahedronGeometry(h * 0.42, 1), leafMat);
      crown.position.set(tx, h * 0.68, tz);
      crown.castShadow = true;
      this.root.add(trunk, crown);
      this.pushBoxCollider(tx, h * 0.35, tz, 0.24, h * 0.35, 0.24);
    };
    addTree(11.2, -10.8, 4.4);
    addTree(-11.8, 7.2, 4.8);
    addTree(11.8, 9.6, 4.2);

    const shrubCoords: [number, number][] = [
      [4.2, -11.4],
      [6.2, -11.4],
      [8.2, -11.4],
      [10.5, -5.0],
      [-11.8, -11.4],
      [4.2, -5.0],
    ];
    for (const [sx, sz] of shrubCoords) {
      const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 1), leafMat);
      bush.position.set(sx, 0.45, sz);
      const bloom = new THREE.Mesh(new THREE.DodecahedronGeometry(0.28, 0), flowerMat);
      bloom.position.set(sx + 0.16, 0.72, sz - 0.1);
      this.root.add(bush, bloom);
    }

    // Garden wooden bench
    const wood = new THREE.MeshStandardMaterial({ color: 0x7b4a26, roughness: 0.7 });
    this.addBoxMesh(7.6, 0.45, -7.8, 1.8, 0.1, 0.65, wood);
    this.addBoxMesh(7.6, 0.75, -7.5, 1.8, 0.5, 0.1, wood);
  }

  private buildBungalowStructure(tex: ReturnType<GandhigramHome['createProceduralTextures']>): void {
    const extWallMat = new THREE.MeshStandardMaterial({ map: tex.plaster, roughness: 0.82, metalness: 0.02 });
    const intWallMat = new THREE.MeshStandardMaterial({ color: 0xf4eee3, roughness: 0.86, metalness: 0.01 });
    const floorMat = new THREE.MeshStandardMaterial({ map: tex.marbleFloor, roughness: 0.45, metalness: 0.06 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xb15538, roughness: 0.68, metalness: 0.04 });
    const woodMat = new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.62, metalness: 0.06 });
    const glassMat = new THREE.MeshStandardMaterial({
      color: 0x8cc3de,
      roughness: 0.12,
      metalness: 0.2,
      transparent: true,
      opacity: 0.48,
    });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.4, metalness: 0.75 });

    // Ground plinth (x: -2.2..10.2 => w 12.4, z: -3.2..8.2 => d 11.4, top at 0.20)
    this.addBoxMesh(4.0, 0.10, 2.5, 12.4, 0.20, 11.4, floorMat, this.root, true, COLLISION_GROUPS.GROUND);

    // Front Porch & gentle entry ramp (x: 0.2..3.0, z: -4.8..-3.2)
    const porchFloor = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.18, 1.7), floorMat);
    porchFloor.position.set(1.6, 0.09, -4.05);
    porchFloor.receiveShadow = true;
    this.root.add(porchFloor);
    // Smooth entry ramp from ground 0.06 to porch 0.20
    const rampAngle = Math.atan2(0.16, 1.7);
    const ramp = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.08, 1.75), floorMat);
    ramp.position.set(1.6, 0.10, -4.05);
    ramp.rotation.x = -rampAngle;
    this.root.add(ramp);
    this.pushBoxCollider(1.6, 0.10, -4.05, 1.5, 0.06, 0.9, COLLISION_GROUPS.GROUND, -rampAngle, 0, 0);

    // Front porch columns
    this.addBoxMesh(0.25, 1.85, -4.75, 0.3, 3.3, 0.3, trimMat);
    this.addBoxMesh(2.95, 1.85, -4.75, 0.3, 3.3, 0.3, trimMat);

    // ===== GROUND FLOOR EXTERIOR WALLS (y: 0.20 -> 3.50, h = 3.30) =====
    // Front wall with Main Door opening x: 0.9..2.3 & Living window
    this.addWallSegment(-2.2, -3.2, 0.9, -3.2, 0.2, 3.3, 0.22, extWallMat);
    this.addWallSegment(2.3, -3.2, 10.2, -3.2, 0.2, 3.3, 0.22, extWallMat);
    this.addBoxMesh(1.6, 2.95, -3.2, 1.4, 1.1, 0.22, extWallMat); // header above door (opening 0.2..2.4)
    // Exterior decorative windows (glass panes)
    const addExtWindow = (wx: number, wy: number, wz: number, rotY = 0, width = 2.0) => {
      const wg = new THREE.Group();
      wg.position.set(wx, wy, wz);
      wg.rotation.y = rotY;
      const frame = new THREE.Mesh(new THREE.BoxGeometry(width + 0.16, 1.42, 0.28), woodMat);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(width, 1.24, 0.31), glassMat);
      wg.add(frame, pane);
      this.root.add(wg);
    };
    addExtWindow(-0.65, 1.75, -3.2);
    addExtWindow(6.0, 1.75, -3.2, 0, 2.4);

    // Hinged Front Main Door (pivot at x = 0.92, width 1.35)
    const doorPivot = new THREE.Group();
    doorPivot.position.set(0.92, 0.2, -3.2);
    this.root.add(doorPivot);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(1.36, 2.22, 0.08), woodMat);
    doorLeaf.position.set(0.68, 1.11, 0);
    doorLeaf.castShadow = true;
    const handle = new THREE.Mesh(
      new THREE.BoxGeometry(0.06, 0.24, 0.14),
      new THREE.MeshStandardMaterial({ color: 0xe7af5d, metalness: 0.85, roughness: 0.25 })
    );
    handle.position.set(1.22, 1.05, 0);
    doorPivot.add(doorLeaf, handle);
    this.mainDoor = {
      pivot: doorPivot,
      closedAngle: 0,
      openAngle: -Math.PI * 0.48,
      angle: 0,
      open: false,
      collider: { body: null, lx: 1.6, ly: 1.3, lz: -3.2, hx: 0.72, hy: 1.15, hz: 0.14 },
    };

    // East wall, South wall, West wall
    this.addWallSegment(10.2, -3.2, 10.2, 8.2, 0.2, 3.3, 0.22, extWallMat);
    this.addWallSegment(-2.2, 8.2, 10.2, 8.2, 0.2, 3.3, 0.22, extWallMat);
    this.addWallSegment(-2.2, -3.2, -2.2, 8.2, 0.2, 3.3, 0.22, extWallMat);
    addExtWindow(-2.2, 1.75, 0.5, Math.PI / 2, 2.2);
    addExtWindow(10.2, 1.75, 0.2, Math.PI / 2, 2.2);

    // Ground Interior Partition Walls
    // Divider Living / Kitchen (x = 4.4) with wide archway z: -2.0..+0.4
    this.addWallSegment(4.4, 0.4, 4.4, 3.4, 0.2, 3.3, 0.18, intWallMat, this.root);
    // Ground Bathroom walls (x: 6.4..10.1, z: 3.0..5.5) with doorway x = 6.4, z: 3.3..4.5
    this.addWallSegment(6.4, 3.0, 10.1, 3.0, 0.2, 3.3, 0.18, intWallMat);
    this.addWallSegment(6.4, 5.5, 10.1, 5.5, 0.2, 3.3, 0.18, intWallMat);
    this.addWallSegment(6.4, 4.5, 6.4, 5.5, 0.2, 3.3, 0.18, intWallMat);

    // ===== GROUND -> FIRST STAIRCASE (along South hallway: x = +6.0 -> -0.4, z: 5.7..7.9) =====
    // Stairwell slab cutout on First Floor is x: -0.6..6.2, z: 5.6..8.2
    const stepCount = 16;
    const stairX0 = 6.0;
    const stairX1 = -0.6;
    const stairRise = SLAB_FIRST_TOP - SLAB_GROUND_TOP;
    for (let i = 0; i < stepCount; i++) {
      const t = (i + 0.5) / stepCount;
      const sx = THREE.MathUtils.lerp(stairX0, stairX1, t);
      const sy = SLAB_GROUND_TOP + t * stairRise;
      const step = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.22, 2.2), woodMat);
      step.position.set(sx, sy - 0.11, 6.85);
      step.receiveShadow = true;
      this.root.add(step);
    }
    // Smooth ramp collider for Ground -> First staircase
    const gLen = Math.hypot(stairX0 - stairX1, stairRise);
    const gPitch = Math.atan2(stairRise, stairX0 - stairX1);
    this.pushBoxCollider(
      (stairX0 + stairX1) * 0.5,
      SLAB_GROUND_TOP + stairRise * 0.5 - 0.12,
      6.85,
      gLen * 0.5 + 0.25,
      0.14,
      1.08,
      COLLISION_GROUPS.BRIDGE,
      0,
      0,
      -gPitch
    );

    // ===== FIRST FLOOR SLAB (top = 3.72, thickness = 0.22, WITH stairwell cutout x:-0.6..6.2, z:5.6..8.2) =====
    const slabMat = floorMat;
    // Slab Piece A: Main front & mid floor (x: -2.2..10.2, z: -3.2..5.6)
    this.addBoxMesh(4.0, 3.61, 1.2, 12.4, 0.22, 8.8, slabMat, this.root, true, COLLISION_GROUPS.GROUND);
    // Slab Piece B: West stair landing (x: -2.2..-0.6, z: 5.6..8.2)
    this.addBoxMesh(-1.4, 3.61, 6.9, 1.6, 0.22, 2.6, slabMat, this.root, true, COLLISION_GROUPS.GROUND);
    // Slab Piece C: East back room/stair hall (x: 6.2..10.2, z: 5.6..8.2)
    this.addBoxMesh(8.2, 3.61, 6.9, 4.0, 0.22, 2.6, slabMat, this.root, true, COLLISION_GROUPS.GROUND);
    // Exterior Front Balcony Slab (x: -2.2..6.4, z: -5.4..-3.2, top = 3.72)
    this.addBoxMesh(2.1, 3.61, -4.3, 8.6, 0.22, 2.2, slabMat, this.root, true, COLLISION_GROUPS.GROUND);

    // Safety railing guarding Ground->First stairwell opening on First Floor (x: -0.6..6.2, z = 5.52)
    this.addWallSegment(-0.5, 5.52, 6.1, 5.52, SLAB_FIRST_TOP, 1.0, 0.1, railMat);

    // First Floor Front Balcony Railings
    this.addWallSegment(-2.2, -5.35, 6.4, -5.35, SLAB_FIRST_TOP, 1.05, 0.12, railMat);
    this.addWallSegment(-2.2, -5.35, -2.2, -3.2, SLAB_FIRST_TOP, 1.05, 0.12, railMat);
    this.addWallSegment(6.4, -5.35, 6.4, -3.2, SLAB_FIRST_TOP, 1.05, 0.12, railMat);
    // Decorative Gujarati terracotta cornice trim along floor edge
    const corniceFront = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.28, 0.35), trimMat);
    corniceFront.position.set(4.0, 3.62, -3.25);
    this.root.add(corniceFront);

    // ===== FIRST FLOOR WALLS (y: 3.72 -> 7.00, h = 3.28) =====
    // Front wall with Balcony Door opening at x: 1.1..2.5
    this.addWallSegment(-2.2, -3.2, 1.1, -3.2, SLAB_FIRST_TOP, 3.28, 0.22, extWallMat);
    this.addWallSegment(2.5, -3.2, 10.2, -3.2, SLAB_FIRST_TOP, 3.28, 0.22, extWallMat);
    this.addBoxMesh(1.8, SLAB_FIRST_TOP + 2.75, -3.2, 1.4, 1.05, 0.22, extWallMat);
    addExtWindow(-0.6, 5.2, -3.2);
    addExtWindow(5.8, 5.2, -3.2, 0, 2.2);

    // Hinged Balcony Glass Door (pivot at x = 1.12, width 1.36)
    const bPivot = new THREE.Group();
    bPivot.position.set(1.12, SLAB_FIRST_TOP, -3.2);
    this.root.add(bPivot);
    const bFrame = new THREE.Mesh(new THREE.BoxGeometry(1.36, 2.2, 0.08), woodMat);
    bFrame.position.set(0.68, 1.1, 0);
    const bGlass = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.9, 0.1), glassMat);
    bGlass.position.set(0.68, 1.1, 0);
    bPivot.add(bFrame, bGlass);
    this.balconyDoor = {
      pivot: bPivot,
      closedAngle: 0,
      openAngle: -Math.PI * 0.48,
      angle: 0,
      open: false,
      collider: { body: null, lx: 1.8, ly: SLAB_FIRST_TOP + 1.1, lz: -3.2, hx: 0.72, hy: 1.12, hz: 0.14 },
    };

    // East, South, West First Floor Exterior Walls
    this.addWallSegment(10.2, -3.2, 10.2, 8.2, SLAB_FIRST_TOP, 3.28, 0.22, extWallMat);
    this.addWallSegment(-2.2, 8.2, 10.2, 8.2, SLAB_FIRST_TOP, 3.28, 0.22, extWallMat);
    this.addWallSegment(-2.2, -3.2, -2.2, 8.2, SLAB_FIRST_TOP, 3.28, 0.22, extWallMat);

    // First Floor Interior Partitions:
    // Master Bedroom South Wall (z = 3.2) with Hall doorway x: -0.2..+1.3
    this.addWallSegment(-2.2, 3.2, -0.2, 3.2, SLAB_FIRST_TOP, 3.28, 0.18, intWallMat);
    this.addWallSegment(1.3, 3.2, 6.4, 3.2, SLAB_FIRST_TOP, 3.28, 0.18, intWallMat);
    // Divider East Wing (x = 6.4) with First Floor Bath doorway (z: 1.8..3.0) & Rooftop Stair Hall doorway (z: 4.0..5.4)
    this.addWallSegment(6.4, -3.2, 6.4, 1.8, SLAB_FIRST_TOP, 3.28, 0.18, intWallMat);
    this.addWallSegment(6.4, 3.0, 6.4, 4.0, SLAB_FIRST_TOP, 3.28, 0.18, intWallMat);
    this.addWallSegment(6.4, 5.4, 6.4, 8.2, SLAB_FIRST_TOP, 3.28, 0.18, intWallMat);
    // First Floor Bath divider at z = 1.6
    this.addWallSegment(6.4, 1.6, 10.2, 1.6, SLAB_FIRST_TOP, 3.28, 0.18, intWallMat);

    // ===== FIRST -> ROOFTOP STAIRCASE (x: 7.4..9.8, climbing North from z = +7.2 -> z = +1.8) =====
    // Wait: starts after divider at z = +7.2 up to +1.9, clear of z = 1.6 Bath wall!
    const roofSteps = 15;
    const rZ0 = 7.2;
    const rZ1 = 1.8;
    const rRise = SLAB_ROOF_TOP - SLAB_FIRST_TOP;
    for (let i = 0; i < roofSteps; i++) {
      const t = (i + 0.5) / roofSteps;
      const sz = THREE.MathUtils.lerp(rZ0, rZ1, t);
      const sy = SLAB_FIRST_TOP + t * rRise;
      const step = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.22, 0.42), woodMat);
      step.position.set(8.6, sy - 0.11, sz);
      step.receiveShadow = true;
      this.root.add(step);
    }
    const rLen = Math.hypot(rZ0 - rZ1, rRise);
    const rPitch = Math.atan2(rRise, rZ0 - rZ1);
    this.pushBoxCollider(
      8.6,
      SLAB_FIRST_TOP + rRise * 0.5 - 0.12,
      (rZ0 + rZ1) * 0.5,
      1.05,
      0.14,
      rLen * 0.5 + 0.25,
      COLLISION_GROUPS.BRIDGE,
      rPitch,
      0,
      0
    );

    // ===== ROOFTOP TERRACE SLAB (top = 7.22, thickness = 0.22, WITH stair hatch cutout x: 7.4..9.9, z: 1.7..7.5) =====
    // Slab Left Main (x: -2.2..7.4, z: -3.2..8.2)
    this.addBoxMesh(2.6, 7.11, 2.5, 9.6, 0.22, 11.4, slabMat, this.root, true, COLLISION_GROUPS.GROUND);
    // Slab East Front Landing (x: 7.4..10.2, z: -3.2..1.7)
    this.addBoxMesh(8.8, 7.11, -0.75, 2.8, 0.22, 4.9, slabMat, this.root, true, COLLISION_GROUPS.GROUND);
    // Slab East Rear Strip (x: 7.4..10.2, z: 7.5..8.2)
    this.addBoxMesh(8.8, 7.11, 7.85, 2.8, 0.22, 0.7, slabMat, this.root, true, COLLISION_GROUPS.GROUND);

    // Protective Rooftop Stairwell Parapet Walls (3 sides around hatch so North landing stays open!)
    this.addWallSegment(7.35, 1.7, 7.35, 7.6, SLAB_ROOF_TOP, 1.02, 0.16, extWallMat);
    this.addWallSegment(7.35, 7.6, 9.9, 7.6, SLAB_ROOF_TOP, 1.02, 0.16, extWallMat);
    this.addWallSegment(9.9, 1.7, 9.9, 7.6, SLAB_ROOF_TOP, 1.02, 0.16, extWallMat);

    // Full Rooftop Perimeter Protective Parapet Walls
    this.addWallSegment(-2.2, -3.2, 10.2, -3.2, SLAB_ROOF_TOP, 1.08, 0.2, extWallMat);
    this.addWallSegment(-2.2, 8.2, 10.2, 8.2, SLAB_ROOF_TOP, 1.08, 0.2, extWallMat);
    this.addWallSegment(-2.2, -3.2, -2.2, 8.2, SLAB_ROOF_TOP, 1.08, 0.2, extWallMat);
    this.addWallSegment(10.2, -3.2, 10.2, 8.2, SLAB_ROOF_TOP, 1.08, 0.2, extWallMat);

    // Rooftop Gujarati Chhajja Eave Trim
    const eaveFront = new THREE.Mesh(new THREE.BoxGeometry(12.8, 0.25, 0.45), trimMat);
    eaveFront.position.set(4.0, 7.14, -3.35);
    this.root.add(eaveFront);
  }

  private buildGroundFloorInterior(tex: ReturnType<GandhigramHome['createProceduralTextures']>): void {
    const sofaMat = new THREE.MeshStandardMaterial({ color: 0xb08b65, roughness: 0.78 });
    const cushionMat = new THREE.MeshStandardMaterial({ color: 0x8f3a2e, roughness: 0.85 });
    const woodMat = new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.55 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ae, roughness: 0.3, metalness: 0.82 });
    const ceramicMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.22, metalness: 0.08 });
    const graniteMat = new THREE.MeshStandardMaterial({ color: 0x22262b, roughness: 0.25, metalness: 0.15 });
    const rugMat = new THREE.MeshStandardMaterial({ map: tex.rug, roughness: 0.92 });
    const g = this.interiorGroup;

    // Living Room Rug
    const rugMesh = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.02, 2.8), rugMat);
    rugMesh.position.set(0.9, SLAB_GROUND_TOP + 0.015, 0.4);
    g.add(rugMesh);

    // L-Shaped Sofa (x = -0.9, z = 0.5)
    this.addBoxMesh(-0.9, SLAB_GROUND_TOP + 0.24, 0.5, 0.95, 0.48, 2.7, sofaMat, g, true);
    this.addBoxMesh(-1.25, SLAB_GROUND_TOP + 0.58, 0.5, 0.22, 0.45, 2.7, sofaMat, g, false);
    this.addBoxMesh(-0.1, SLAB_GROUND_TOP + 0.24, 1.5, 1.7, 0.48, 0.85, sofaMat, g, true);
    this.addBoxMesh(-0.9, SLAB_GROUND_TOP + 0.54, -0.3, 0.35, 0.28, 0.35, cushionMat, g, false);

    // Coffee Table (x = 1.1, z = 0.4)
    this.addBoxMesh(1.1, SLAB_GROUND_TOP + 0.25, 0.4, 0.85, 0.44, 1.25, woodMat, g, true);

    // TV Cabinet + Flat Screen TV on wall (x = 3.9, z = 1.6)
    this.addBoxMesh(4.0, SLAB_GROUND_TOP + 0.32, 1.85, 0.55, 0.64, 2.2, woodMat, g, true);
    this.addBoxMesh(4.2, SLAB_GROUND_TOP + 1.35, 1.85, 0.08, 1.05, 1.85, graniteMat, g, false);
    this.tvScreenMat = new THREE.MeshStandardMaterial({
      map: this.tvTexture,
      emissiveMap: this.tvTexture,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });
    const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.92), this.tvScreenMat);
    tvScreen.position.set(4.15, SLAB_GROUND_TOP + 1.35, 1.85);
    tvScreen.rotation.y = -Math.PI / 2;
    g.add(tvScreen);

    // Kitchen & Dining (East half x: 4.6..9.9, z: -2.8..2.8)
    // Dining Table + 4 Chairs
    this.addBoxMesh(6.2, SLAB_GROUND_TOP + 0.76, -0.4, 1.5, 0.08, 1.1, woodMat, g, true);
    this.addBoxMesh(6.2, SLAB_GROUND_TOP + 0.38, -0.4, 0.18, 0.74, 0.18, woodMat, g, false);
    for (const [cx, cz] of [
      [5.3, -0.4],
      [7.1, -0.4],
      [6.2, -1.15],
      [6.2, 0.35],
    ]) {
      this.addBoxMesh(cx, SLAB_GROUND_TOP + 0.24, cz, 0.42, 0.48, 0.42, woodMat, g, false);
    }

    // Kitchen L-Countertop + Stove + Fridge
    this.addBoxMesh(9.35, SLAB_GROUND_TOP + 0.45, 0.6, 0.9, 0.9, 3.8, ceramicMat, g, true);
    this.addBoxMesh(9.35, SLAB_GROUND_TOP + 0.92, 0.6, 0.94, 0.06, 3.84, graniteMat, g, false);
    this.addBoxMesh(9.35, SLAB_GROUND_TOP + 0.98, 1.3, 0.55, 0.06, 0.75, steelMat, g, false);
    this.addBoxMesh(9.35, SLAB_GROUND_TOP + 1.0, -2.2, 0.85, 2.0, 0.95, steelMat, g, true);

    // Ground Floor Bathroom (x: 6.7..9.9, z: 3.3..5.2)
    this.addBoxMesh(9.4, SLAB_GROUND_TOP + 0.42, 4.9, 0.65, 0.84, 0.75, ceramicMat, g, true);
    this.addBoxMesh(7.6, SLAB_GROUND_TOP + 0.42, 5.1, 0.8, 0.84, 0.52, ceramicMat, g, true);

    // Light Switch Box near main door (lx = 0.4, lz = -2.95)
    const switchBox = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.26, 0.06), ceramicMat);
    switchBox.position.set(0.4, SLAB_GROUND_TOP + 1.25, -3.06);
    g.add(switchBox);
  }

  private buildFirstFloorInterior(tex: ReturnType<GandhigramHome['createProceduralTextures']>): void {
    const woodMat = new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.58 });
    const bedMat = new THREE.MeshStandardMaterial({ color: 0xf0ebe1, roughness: 0.88 });
    const quiltMat = new THREE.MeshStandardMaterial({ color: 0xc27038, roughness: 0.82 });
    const wardrobeMat = new THREE.MeshStandardMaterial({ color: 0x56321b, roughness: 0.52 });
    const deskMat = new THREE.MeshStandardMaterial({ color: 0x20252b, roughness: 0.4, metalness: 0.35 });
    const ceramicMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.22 });
    const rugMat = new THREE.MeshStandardMaterial({ map: tex.rug, roughness: 0.92 });
    const g = this.interiorGroup;

    // Master Bedroom Rug
    const bedRug = new THREE.Mesh(new THREE.BoxGeometry(3.0, 0.02, 2.5), rugMat);
    bedRug.position.set(0.6, SLAB_FIRST_TOP + 0.015, -1.2);
    g.add(bedRug);

    // King Bed (x = -0.3, z = -1.6)
    this.addBoxMesh(-0.3, SLAB_FIRST_TOP + 0.28, -1.6, 2.1, 0.54, 2.2, woodMat, g, true);
    this.addBoxMesh(-0.3, SLAB_FIRST_TOP + 0.56, -1.6, 1.95, 0.22, 2.05, bedMat, g, false);
    this.addBoxMesh(-0.15, SLAB_FIRST_TOP + 0.68, -1.6, 1.45, 0.06, 2.02, quiltMat, g, false);
    // Headboard & Pillows
    this.addBoxMesh(-1.3, SLAB_FIRST_TOP + 0.85, -1.6, 0.16, 1.2, 2.2, woodMat, g, false);
    this.addBoxMesh(-1.05, SLAB_FIRST_TOP + 0.74, -2.05, 0.4, 0.18, 0.65, bedMat, g, false);
    this.addBoxMesh(-1.05, SLAB_FIRST_TOP + 0.74, -1.15, 0.4, 0.18, 0.65, bedMat, g, false);

    // Interactive Wardrobe (x = -1.65, z = +1.4)
    this.addBoxMesh(-1.72, SLAB_FIRST_TOP + 1.12, 1.4, 0.72, 2.24, 1.85, wardrobeMat, g, true);
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xe7af5d, metalness: 0.85, roughness: 0.25 });
    const h1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.35, 0.04), goldMat);
    h1.position.set(-1.34, SLAB_FIRST_TOP + 1.15, 1.25);
    const h2 = h1.clone();
    h2.position.z = 1.55;
    g.add(h1, h2);

    // Gaming PC & Desk (x = 4.9, z = -2.4)
    this.addBoxMesh(4.9, SLAB_FIRST_TOP + 0.38, -2.5, 2.0, 0.76, 0.85, deskMat, g, true);
    // Ergonomic Gaming Chair (seat + backrest + armrests)
    this.addBoxMesh(4.9, SLAB_FIRST_TOP + 0.44, -1.55, 0.56, 0.12, 0.54, deskMat, g, true);
    this.addBoxMesh(4.9, SLAB_FIRST_TOP + 0.88, -1.30, 0.52, 0.78, 0.1, quiltMat, g, false);
    this.pcScreenMat = new THREE.MeshStandardMaterial({
      map: this.pcTexture,
      emissiveMap: this.pcTexture,
      emissive: 0xffffff,
      emissiveIntensity: 0.95,
      roughness: 0.2,
    });
    const mon1 = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.58, 0.05), deskMat);
    mon1.position.set(4.75, SLAB_FIRST_TOP + 1.08, -2.65);
    const monStand = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.28, 0.12), deskMat);
    monStand.position.set(4.75, SLAB_FIRST_TOP + 0.86, -2.68);
    const scr1 = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.50), this.pcScreenMat);
    scr1.position.set(4.75, SLAB_FIRST_TOP + 1.08, -2.60);
    // Keyboard & Mousepad on desk
    const kbPad = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.02, 0.28), deskMat);
    kbPad.position.set(4.75, SLAB_FIRST_TOP + 0.77, -2.28);
    this.pcTowerMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x38bdf8,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    const towerCase = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.50, 0.48), deskMat);
    towerCase.position.set(5.55, SLAB_FIRST_TOP + 1.01, -2.48);
    const towerStrip = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.42, 0.03), this.pcTowerMat);
    towerStrip.position.set(5.44, SLAB_FIRST_TOP + 1.01, -2.24);
    g.add(mon1, monStand, scr1, kbPad, towerCase, towerStrip);

    // Bedside Nightstand & Warm Lamp (x = 1.15, z = -2.2)
    this.addBoxMesh(-0.3, SLAB_FIRST_TOP + 0.26, -2.95, 0.55, 0.52, 0.48, woodMat, g, true);
    const lampShade = new THREE.Mesh(
      new THREE.CylinderGeometry(0.14, 0.22, 0.24, 10),
      new THREE.MeshStandardMaterial({ color: 0xfdf2d0, emissive: 0xffc966, emissiveIntensity: 0.9 })
    );
    lampShade.position.set(-0.3, SLAB_FIRST_TOP + 0.74, -2.95);
    g.add(lampShade);

    // Home Save Journal Desk (x = 3.6, z = 2.6)
    this.addBoxMesh(3.6, SLAB_FIRST_TOP + 0.38, 2.7, 1.25, 0.76, 0.65, woodMat, g, true);
    const journal = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 0.28), quiltMat);
    journal.position.set(3.6, SLAB_FIRST_TOP + 0.79, 2.7);
    g.add(journal);

    // First Floor Bathroom (x: 6.7..9.9, z: -2.8..1.3)
    this.addBoxMesh(9.4, SLAB_FIRST_TOP + 0.42, -2.3, 0.65, 0.84, 0.75, ceramicMat, g, true);
    this.addBoxMesh(7.6, SLAB_FIRST_TOP + 0.42, -2.45, 0.9, 0.84, 0.55, ceramicMat, g, true);

    // Balcony Chairs & Table (z = -4.4)
    this.addBoxMesh(-0.8, SLAB_FIRST_TOP + 0.35, -4.4, 0.65, 0.7, 0.65, woodMat, g, true);
    this.addBoxMesh(3.6, SLAB_FIRST_TOP + 0.35, -4.4, 0.65, 0.7, 0.65, woodMat, g, true);
  }

  private buildRooftopTerrace(tex: ReturnType<GandhigramHome['createProceduralTextures']>): void {
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0xbfb8ae, roughness: 0.88 });
    const tankMat = new THREE.MeshStandardMaterial({ color: 0x1e2226, roughness: 0.45, metalness: 0.15 });
    const solarMat = new THREE.MeshStandardMaterial({ color: 0x183154, roughness: 0.2, metalness: 0.65 });
    const potMat = new THREE.MeshStandardMaterial({ color: 0xb15538, roughness: 0.82 });
    const plantMat = new THREE.MeshStandardMaterial({ color: 0x357a38, roughness: 0.85 });
    const woodMat = new THREE.MeshStandardMaterial({ map: tex.wood, roughness: 0.6 });

    // Overhead Concrete Tank Platform + Ribbed Water Tank (x = 0.2, z = 5.6)
    this.addBoxMesh(0.2, SLAB_ROOF_TOP + 0.65, 5.6, 2.2, 1.3, 2.0, concreteMat, this.root, true);
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.88, 0.88, 1.55, 16), tankMat);
    tank.position.set(0.2, SLAB_ROOF_TOP + 2.08, 5.6);
    tank.castShadow = true;
    this.root.add(tank);

    // Rooftop Solar Panels (x = 4.2, z = 5.6)
    const panel = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 1.6), solarMat);
    panel.position.set(4.2, SLAB_ROOF_TOP + 0.58, 5.6);
    panel.rotation.x = -0.32;
    this.root.add(panel);
    this.pushBoxCollider(4.2, SLAB_ROOF_TOP + 0.4, 5.6, 1.3, 0.4, 0.8);

    // Terrace seating & potted planters
    this.addBoxMesh(2.0, SLAB_ROOF_TOP + 0.35, -0.8, 1.8, 0.7, 0.7, woodMat, this.root, true);
    for (const [px, pz] of [
      [-1.3, -2.1],
      [6.2, -2.1],
      [-1.3, 2.0],
    ]) {
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.24, 0.45, 10), potMat);
      pot.position.set(px, SLAB_ROOF_TOP + 0.22, pz);
      const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.42, 0), plantMat);
      bush.position.set(px, SLAB_ROOF_TOP + 0.65, pz);
      this.root.add(pot, bush);
    }
  }

  private buildSignageAndLighting(nameplateTex: THREE.CanvasTexture): void {
    // Gate Nameplate Sign on Right Gate Pillar (-4.1, -13.0) facing street
    const npCvMat = new THREE.MeshStandardMaterial({
      map: nameplateTex,
      roughness: 0.4,
      metalness: 0.25,
    });
    const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(1.45, 0.45), npCvMat);
    signBoard.position.set(-4.1, 1.55, -13.31);
    signBoard.rotation.y = Math.PI;
    this.root.add(signBoard);

    // Pooled Interior PointLights (2 total for optimal GPU budget)
    const groundLight = new THREE.PointLight(0xffdfb0, 1.6, 12, 1.5);
    groundLight.position.set(3.2, SLAB_GROUND_TOP + 2.95, 0.4);
    const firstLight = new THREE.PointLight(0xffdfb0, 1.6, 12, 1.5);
    firstLight.position.set(1.8, SLAB_FIRST_TOP + 2.95, -0.2);
    this.interiorGroup.add(groundLight, firstLight);
    this.interiorLights.push(groundLight, firstLight);

    // Ceiling fixture bulbs
    for (const [fx, fy, fz] of [
      [1.2, SLAB_GROUND_TOP + 3.22, 0.2],
      [6.4, SLAB_GROUND_TOP + 3.22, 0.0],
      [1.4, SLAB_FIRST_TOP + 3.22, -0.6],
    ]) {
      const m = new THREE.MeshStandardMaterial({
        color: 0xfff6dc,
        emissive: 0xffd28a,
        emissiveIntensity: 1.5,
      });
      const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.08, 0.45), m);
      bulb.position.set(fx, fy, fz);
      this.interiorGroup.add(bulb);
      this.interiorLightFixtures.push(m);
    }

    // Exterior warm gate/porch lights (automatically brighten at night)
    for (const [lx, ly, lz] of [
      [-8.9, 2.48, -13.0],
      [-4.1, 2.48, -13.0],
      [0.25, 2.75, -4.8],
      [2.95, 2.75, -4.8],
    ]) {
      const m = new THREE.MeshStandardMaterial({
        color: 0xfff2cf,
        emissive: 0xf7b955,
        emissiveIntensity: 0.4,
      });
      const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), m);
      lantern.position.set(lx, ly, lz);
      this.root.add(lantern);
      this.exteriorSconces.push(m);
    }
    const gatePoint = new THREE.PointLight(0xffcb7c, 1.0, 14, 1.6);
    gatePoint.position.set(-6.5, 2.8, -12.6);
    this.root.add(gatePoint);
    this.exteriorPointLights.push(gatePoint);
  }

  private updateLightingMaterials(nightFactor: number): void {
    const intOn = this.state.lightsOn;
    const intBoost = intOn ? (0.85 + nightFactor * 1.15) : 0;
    for (const l of this.interiorLights) {
      l.intensity = intBoost;
    }
    for (const m of this.interiorLightFixtures) {
      m.emissiveIntensity = intOn ? 1.4 : 0.04;
    }

    const extGlow = Math.max(0.15, nightFactor * 1.9);
    for (const m of this.exteriorSconces) {
      m.emissiveIntensity = extGlow;
    }
    for (const l of this.exteriorPointLights) {
      l.intensity = nightFactor * 1.6;
    }

    this.tvScreenMat.emissiveIntensity = this.state.tvOn ? 0.95 : 0.02;
    this.pcScreenMat.emissiveIntensity = this.state.pcOn ? 0.95 : 0.02;
    this.pcTowerMat.emissiveIntensity = this.state.pcOn ? 0.65 : 0.0;
  }

  private redrawScreens(): void {
    const now = performance.now() * 0.002;
    // Living Room TV animated news / Rajkot skyline visual
    const tc = this.tvCtx;
    if (!this.state.tvOn) {
      tc.fillStyle = '#0c0f12';
      tc.fillRect(0, 0, 256, 144);
    } else {
      const grad = tc.createLinearGradient(0, 0, 0, 144);
      grad.addColorStop(0, '#14304a');
      grad.addColorStop(1, '#4a2e1d');
      tc.fillStyle = grad;
      tc.fillRect(0, 0, 256, 144);
      tc.fillStyle = '#e7af5d';
      tc.beginPath();
      tc.arc(128 + Math.sin(now) * 36, 56, 18, 0, Math.PI * 2);
      tc.fill();
      tc.fillStyle = '#0f172a';
      tc.fillRect(0, 114, 256, 30);
      tc.fillStyle = '#f8fafc';
      tc.font = 'bold 13px sans-serif';
      tc.fillText('RAJKOT LIVE · SHANTI NIVAS', 18, 134);
    }
    this.tvTexture.needsUpdate = true;

    // Bedroom Gaming PC animated HUD/dashboard
    const pc = this.pcCtx;
    if (!this.state.pcOn) {
      pc.fillStyle = '#080b0e';
      pc.fillRect(0, 0, 256, 144);
    } else {
      pc.fillStyle = '#0f172a';
      pc.fillRect(0, 0, 256, 144);
      pc.strokeStyle = '#38bdf8';
      pc.lineWidth = 2;
      pc.strokeRect(10, 10, 236, 124);
      pc.fillStyle = '#22c55e';
      for (let i = 0; i < 6; i++) {
        const bw = 35 + Math.abs(Math.sin(now + i)) * 90;
        pc.fillRect(24, 24 + i * 16, bw, 8);
      }
      pc.fillStyle = '#e7af5d';
      pc.font = 'bold 12px monospace';
      pc.fillText('RAJKOT_SIM // ONLINE', 24, 126);
    }
    this.pcTexture.needsUpdate = true;
  }
}
