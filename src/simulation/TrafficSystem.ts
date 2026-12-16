import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { MapLoader, RoadNode } from '../world/MapLoader';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../physics/PhysicsWorld';
import type { SoundEngine } from '../audio/SoundEngine';
import type { VehicleAssets, VehicleAssetInstance } from '../vehicles/VehicleAssets';

type TrafficKind = 'auto' | 'car' | 'bus';

interface ParkedVehicle {
  mesh: THREE.Group;
  asset: VehicleAssetInstance;
  x: number;
  z: number;
}
type LightPhase = 'green' | 'amber' | 'red';

interface AiVehicle {
  kind: TrafficKind;
  mesh: THREE.Group;
  body: CANNON.Body;
  headMat: THREE.MeshStandardMaterial;
  tailMat: THREE.MeshStandardMaterial;
  fromNode: RoadNode;
  toNode: RoadNode;
  prevKey: string;
  progress: number;
  speed: number;
  maxSpeed: number;
  x: number;
  z: number;
  yaw: number;
  hornTimer: number;
  asset?: VehicleAssetInstance;
}

interface Pedestrian {
  mesh: THREE.Group;
  leftLeg: THREE.Object3D;
  rightLeg: THREE.Object3D;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  fromNode: RoadNode;
  toNode: RoadNode;
  prevKey: string;
  progress: number;
  speed: number;
  sideOffset: number;
  walkPhase: number;
  x: number;
  z: number;
}

export interface TrafficSignal {
  nodeKey: string;
  x: number;
  z: number;
  cycleTime: number;
  cycleDuration: number;
}

interface PooledSignalRig {
  group: THREE.Group;
  nsRed: THREE.MeshBasicMaterial;
  nsAmber: THREE.MeshBasicMaterial;
  nsGreen: THREE.MeshBasicMaterial;
  ewRed: THREE.MeshBasicMaterial;
  ewAmber: THREE.MeshBasicMaterial;
  ewGreen: THREE.MeshBasicMaterial;
}

const FULL_SIM_DIST = 165; // Full AI braking, collision body, signal compliance, limb anim
const VISUAL_DIST = 340; // Coarse visual render horizon
const RECYCLE_DIST = 480; // Respawn far agents near player district
const PED_FULL_DIST = 120;
const PED_VISUAL_DIST = 210;

// ---------------------------------------------------------------------------
// Shared geometry assets for AI traffic & pedestrians.
// Building each vehicle/pedestrian from cached merged geometries keeps the
// draw-call count low (fewer sub-meshes per agent) and avoids re-allocating
// hundreds of identical BufferGeometries at startup.
// ---------------------------------------------------------------------------
interface AiSharedAssets {
  auto: {
    body: THREE.BufferGeometry;
    canopy: THREE.BufferGeometry;
    windshield: THREE.BufferGeometry;
    head: THREE.BufferGeometry;
    tail: THREE.BufferGeometry;
    wheels: THREE.BufferGeometry;
  };
  bus: {
    body: THREE.BufferGeometry;
    stripe: THREE.BufferGeometry;
    glass: THREE.BufferGeometry;
    head: THREE.BufferGeometry;
    tail: THREE.BufferGeometry;
  };
  car: {
    body: THREE.BufferGeometry;
    glass: THREE.BufferGeometry;
    head: THREE.BufferGeometry;
    tail: THREE.BufferGeometry;
  };
  ped: {
    torso: THREE.BufferGeometry;
    head: THREE.BufferGeometry;
    leg: THREE.BufferGeometry;
    arm: THREE.BufferGeometry;
  };
}

function mergeAll(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  return mergeGeometries(geos, false)!;
}

function boxAt(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}

function withVertexColor(geo: THREE.BufferGeometry, hex: number): THREE.BufferGeometry {
  const c = new THREE.Color(hex);
  const count = geo.getAttribute('position').count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

let aiAssetsCache: AiSharedAssets | null = null;
function getAiAssets(): AiSharedAssets {
  if (aiAssetsCache) return aiAssetsCache;

  // --- Auto-rickshaw ---
  const autoProfile = new THREE.Shape();
  autoProfile.moveTo(-1.1, -0.05);
  autoProfile.lineTo(1.12, -0.05);
  autoProfile.lineTo(1.22, 0.42);
  autoProfile.lineTo(0.86, 0.72);
  autoProfile.lineTo(0.65, 0.72);
  autoProfile.lineTo(0.65, 0.35);
  autoProfile.lineTo(-1.12, 0.35);
  autoProfile.closePath();
  const autoBody = new THREE.ExtrudeGeometry(autoProfile, {
    depth: 1.24,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  autoBody.translate(0, 0, -0.62);
  autoBody.rotateY(-Math.PI / 2);

  const canopyProfile = new THREE.Shape();
  canopyProfile.moveTo(-1.14, 0.35);
  canopyProfile.lineTo(0.7, 1.38);
  canopyProfile.lineTo(-1.05, 1.38);
  canopyProfile.closePath();
  const autoCanopy = new THREE.ExtrudeGeometry(canopyProfile, {
    depth: 1.22,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  autoCanopy.translate(0, 0, -0.61);
  autoCanopy.rotateY(-Math.PI / 2);

  const autoWindshield = new THREE.BoxGeometry(0.95, 0.48, 0.06);
  autoWindshield.rotateX(-0.35);
  autoWindshield.translate(0, 1.05, 0.78);
  const autoHead = new THREE.SphereGeometry(0.11, 8, 6);
  autoHead.translate(0, 0.42, 1.25);
  const autoTail = mergeAll([
    boxAt(0.16, 0.09, 0.05, -0.46, 0.32, -1.16),
    boxAt(0.16, 0.09, 0.05, 0.46, 0.32, -1.16),
  ]);
  const wheelGeo = (wx: number, wy: number, wz: number) => {
    const g = new THREE.CylinderGeometry(0.24, 0.24, 0.16, 12);
    g.rotateZ(Math.PI / 2);
    g.translate(wx, wy, wz);
    return g;
  };
  const autoWheels = mergeAll([
    wheelGeo(0, -0.15, 0.92),
    wheelGeo(-0.64, -0.15, -0.82),
    wheelGeo(0.64, -0.15, -0.82),
  ]);

  // --- City bus ---
  const busShape = new THREE.Shape();
  busShape.moveTo(-3.75, 0.0);
  busShape.lineTo(3.75, 0.0);
  busShape.lineTo(3.82, 1.95);
  busShape.lineTo(3.62, 2.28);
  busShape.lineTo(-3.65, 2.28);
  busShape.lineTo(-3.8, 1.95);
  busShape.closePath();
  const busBody = new THREE.ExtrudeGeometry(busShape, {
    depth: 2.24,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  busBody.translate(0, 0, -1.12);
  busBody.rotateY(-Math.PI / 2);
  const busStripe = boxAt(2.38, 0.38, 7.64, 0, 0.72, 0);
  const busGlass = boxAt(2.39, 0.82, 7.2, 0, 1.48, 0);
  const busHead = mergeAll([
    boxAt(0.32, 0.18, 0.06, -0.85, 0.36, 3.84),
    boxAt(0.32, 0.18, 0.06, 0.85, 0.36, 3.84),
  ]);
  const busTail = mergeAll([
    boxAt(0.32, 0.18, 0.06, -0.85, 0.42, -3.84),
    boxAt(0.32, 0.18, 0.06, 0.85, 0.42, -3.84),
  ]);

  // --- Hatchback / sedan car ---
  const prof = new THREE.Shape();
  prof.moveTo(-1.9, 0.0);
  prof.lineTo(1.9, 0.0);
  prof.lineTo(1.92, 0.38);
  prof.lineTo(0.95, 0.5);
  prof.lineTo(0.35, 0.92);
  prof.lineTo(-0.82, 0.92);
  prof.lineTo(-1.45, 0.52);
  prof.lineTo(-1.92, 0.44);
  prof.closePath();
  const carBody = new THREE.ExtrudeGeometry(prof, {
    depth: 1.56,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  carBody.translate(0, 0, -0.78);
  carBody.rotateY(-Math.PI / 2);
  const gp = new THREE.Shape();
  gp.moveTo(0.92, 0.51);
  gp.lineTo(0.38, 0.91);
  gp.lineTo(-0.82, 0.91);
  gp.lineTo(-1.42, 0.53);
  gp.closePath();
  const carGlass = new THREE.ExtrudeGeometry(gp, {
    depth: 1.6,
    bevelEnabled: true,
    bevelThickness: 0.072,
    bevelSize: 0.056,
  });
  carGlass.translate(0, 0, -0.8);
  carGlass.rotateY(-Math.PI / 2);
  const carHead = mergeAll([
    boxAt(0.24, 0.11, 0.06, -0.58, 0.28, 1.94),
    boxAt(0.24, 0.11, 0.06, 0.58, 0.28, 1.94),
  ]);
  const carTail = mergeAll([
    boxAt(0.26, 0.11, 0.06, -0.58, 0.34, -1.94),
    boxAt(0.26, 0.11, 0.06, 0.58, 0.34, -1.94),
  ]);

  // --- Pedestrian ---
  const pedTorso = new THREE.CapsuleGeometry(0.2, 0.36, 4, 8);
  const pedHeadSkin = new THREE.SphereGeometry(0.16, 10, 8);
  pedHeadSkin.translate(0, 1.56, 0);
  withVertexColor(pedHeadSkin, 0xcf8e60);
  const pedHair = new THREE.SphereGeometry(0.168, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55);
  pedHair.translate(0, 1.58, 0);
  withVertexColor(pedHair, 0x18181b);
  const pedHead = mergeAll([pedHeadSkin, pedHair]);
  const pedLeg = new THREE.CapsuleGeometry(0.08, 0.48, 4, 6);
  const pedArm = new THREE.CapsuleGeometry(0.055, 0.34, 4, 6);

  aiAssetsCache = {
    auto: {
      body: autoBody,
      canopy: autoCanopy,
      windshield: autoWindshield,
      head: autoHead,
      tail: autoTail,
      wheels: autoWheels,
    },
    bus: { body: busBody, stripe: busStripe, glass: busGlass, head: busHead, tail: busTail },
    car: { body: carBody, glass: carGlass, head: carHead, tail: carTail },
    ped: { torso: pedTorso, head: pedHead, leg: pedLeg, arm: pedArm },
  };
  return aiAssetsCache;
}

export class TrafficSystem {
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly mapLoader: MapLoader;
  private readonly sound?: SoundEngine;

  private readonly traffic: AiVehicle[] = [];
  private readonly parked: ParkedVehicle[] = [];
  private readonly pedestrians: Pedestrian[] = [];
  private elapsed = 0;
  private readonly signals = new Map<string, TrafficSignal>();
  private readonly signalsList: TrafficSignal[] = [];
  private readonly signalRigs: PooledSignalRig[] = [];

  // Shared traffic materials (cached instead of allocating per agent)
  private readonly wheelMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9 });
  private readonly aiGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x0f172a, roughness: 0.09, clearcoat: 0.95 });
  private readonly autoYellowMat = new THREE.MeshPhysicalMaterial({ color: 0xfacc15, roughness: 0.32, clearcoat: 0.55 });
  private readonly autoCanopyMat = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.85 });
  private readonly busBodyMat = new THREE.MeshPhysicalMaterial({ color: 0x1d4ed8, roughness: 0.32, clearcoat: 0.5 });
  private readonly busStripeMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 });
  private readonly carBodyMats = new Map<number, THREE.MeshPhysicalMaterial>();
  private readonly pedHeadMat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.8 });
  private readonly pedPantsMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.85 });
  private readonly pedShirtMats = new Map<number, THREE.MeshStandardMaterial>();

  private nodesList: RoadNode[] = [];
  private initialized = false;
  private activeTrafficLimit = 36;
  private activePedLimit = 44;
  private nearbyCount = 0;

  constructor(
    scene: THREE.Scene,
    physics: PhysicsWorld,
    mapLoader: MapLoader,
    sound?: SoundEngine
  ) {
    this.scene = scene;
    this.physics = physics;
    this.mapLoader = mapLoader;
    this.sound = sound;
    this.initSignalPool(12);
  }

  private initSignalPool(count: number): void {
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.55,
      metalness: 0.65,
    });
    const boxMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });
    const poleGeo = new THREE.CylinderGeometry(0.11, 0.14, 5.2, 8);
    const armGeo = new THREE.BoxGeometry(2.4, 0.14, 0.14);
    const housingGeo = new THREE.BoxGeometry(0.42, 1.05, 0.32);
    const bulbGeo = new THREE.SphereGeometry(0.11, 8, 6);

    for (let i = 0; i < count; i++) {
      const group = new THREE.Group();
      const nsRed = new THREE.MeshBasicMaterial({ color: 0xef4444 });
      const nsAmber = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
      const nsGreen = new THREE.MeshBasicMaterial({ color: 0x22c55e });
      const ewRed = new THREE.MeshBasicMaterial({ color: 0xef4444 });
      const ewAmber = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
      const ewGreen = new THREE.MeshBasicMaterial({ color: 0x22c55e });

      const buildPost = (
        px: number,
        pz: number,
        rotY: number,
        rMat: THREE.MeshBasicMaterial,
        aMat: THREE.MeshBasicMaterial,
        gMat: THREE.MeshBasicMaterial
      ) => {
        const postGroup = new THREE.Group();
        postGroup.position.set(px, 0, pz);
        postGroup.rotation.y = rotY;

        const pole = new THREE.Mesh(poleGeo, poleMat);
        pole.position.y = 2.6;
        const arm = new THREE.Mesh(armGeo, poleMat);
        arm.position.set(1.1, 5.05, 0);

        const housing = new THREE.Mesh(housingGeo, boxMat);
        housing.position.set(1.9, 4.75, 0);

        const rBulb = new THREE.Mesh(bulbGeo, rMat);
        rBulb.position.set(1.9, 5.05, 0.16);
        const aBulb = new THREE.Mesh(bulbGeo, aMat);
        aBulb.position.set(1.9, 4.75, 0.16);
        const gBulb = new THREE.Mesh(bulbGeo, gMat);
        gBulb.position.set(1.9, 4.45, 0.16);

        const rBack = new THREE.Mesh(bulbGeo, rMat);
        rBack.position.set(1.9, 5.05, -0.16);
        const aBack = new THREE.Mesh(bulbGeo, aMat);
        aBack.position.set(1.9, 4.75, -0.16);
        const gBack = new THREE.Mesh(bulbGeo, gMat);
        gBack.position.set(1.9, 4.45, -0.16);

        postGroup.add(pole, arm, housing, rBulb, aBulb, gBulb, rBack, aBack, gBack);
        group.add(postGroup);
      };

      // Post 1 faces N-S traffic (NE corner); Post 2 faces E-W traffic (SW corner)
      buildPost(5.6, 5.6, Math.PI, nsRed, nsAmber, nsGreen);
      buildPost(-5.6, -5.6, Math.PI / 2, ewRed, ewAmber, ewGreen);

      group.visible = false;
      this.scene.add(group);
      this.signalRigs.push({ group, nsRed, nsAmber, nsGreen, ewRed, ewAmber, ewGreen });
    }
  }

  public setTargetCounts(trafficCount: number, pedestrianCount: number): void {
    this.activeTrafficLimit = trafficCount;
    this.activePedLimit = pedestrianCount;
  }

  public getNearbyCount(): number {
    return this.nearbyCount;
  }

  public async loadHatchbackTraffic(assets: VehicleAssets): Promise<void> {
    await this.loadFleetTraffic(assets);
  }

  public async loadFleetTraffic(assets: VehicleAssets): Promise<void> {
    if (!assets.trafficEnabled) return;
    const carPool = ['hatchback', 'hatchback_sport', 'suv_scorpio', 'suv_4x4', 'suv_fortuner', 'sedan_classic', 'police', 'ambulance'];
    const busPool = ['bus', 'truck'];
    let carIdx = 0;
    let busIdx = 0;
    await Promise.all(
      this.traffic.map(async (v) => {
        if (v.asset) return;
        const key =
          v.kind === 'auto'
            ? 'autorickshaw'
            : v.kind === 'bus'
              ? busPool[busIdx++ % busPool.length]
              : carPool[carIdx++ % carPool.length];
        const asset = await assets.createVehicle(key);
        if (!asset) return;
        for (const child of v.mesh.children) child.visible = false;
        asset.root.position.y = asset.groundOffsetY;
        v.mesh.add(asset.root);
        v.asset = asset;
        if (key === 'truck') v.maxSpeed = 9.2;
        else if (key === 'bus') v.maxSpeed = 8.4;
        else if (key === 'police' || key === 'ambulance') v.maxSpeed = 14.0;
        else if (key === 'autorickshaw') v.maxSpeed = 9.6;
      })
    );

    // Spawn a lightweight pool of parked roadside vehicles using shared GLB clones
    if (this.parked.length === 0 && this.nodesList.length > 20) {
      const parkedKeys = ['hatchback', 'scooter', 'bike_cruiser', 'bike_naked', 'hatchback_sport', 'suv_scorpio', 'sedan_classic', 'autorickshaw'];
      let placed = 0;
      const usedSpots: [number, number][] = [];
      for (let attempt = 0; attempt < 220 && placed < 18; attempt++) {
        const node = this.pickNodeNear(-30, -370, 22, 260);
        if (!node || node.edges.length === 0) continue;
        const edge = node.edges[0];
        const next = this.mapLoader.getGraph().get(edge.to);
        if (!next) continue;
        const dx = next.x - node.x;
        const dz = next.z - node.z;
        const len = Math.hypot(dx, dz);
        if (len < 24 || edge.width < 9.5) continue;
        const t = 0.25 + Math.random() * 0.5;
        const fx = dx / len;
        const fz = dz / len;
        const side = placed % 2 === 0 ? 1 : -1;
        // Park tight along the outer shoulder so moving left-hand traffic stays clear
        const curbOffset = side * (edge.width * 0.5 - 1.15);
        const px = node.x + dx * t + fz * curbOffset;
        const pz = node.z + dz * t - fx * curbOffset;
        if (usedSpots.some(([ux, uz]) => Math.hypot(ux - px, uz - pz) < 16)) continue;
        usedSpots.push([px, pz]);

        const key = parkedKeys[placed % parkedKeys.length];
        const asset = await assets.createVehicle(key);
        if (!asset) continue;
        const group = new THREE.Group();
        asset.root.position.y = asset.groundOffsetY;
        group.add(asset.root);
        group.position.set(px, 0, pz);
        group.rotation.y = Math.atan2(fx, fz) + (side < 0 ? Math.PI : 0);
        this.scene.add(group);
        this.parked.push({ mesh: group, asset, x: px, z: pz });
        placed++;
      }
    }
  }

  public getSignalState(sig: TrafficSignal): { ns: LightPhase; ew: LightPhase } {
    const t = sig.cycleTime;
    const half = sig.cycleDuration * 0.5;
    const greenSpan = half - 2.4;
    if (t < greenSpan) return { ns: 'green', ew: 'red' };
    if (t < half) return { ns: 'amber', ew: 'red' };
    if (t < half + greenSpan) return { ns: 'red', ew: 'green' };
    return { ns: 'red', ew: 'amber' };
  }

  public getSignalsNear(x: number, z: number, radius: number): Array<TrafficSignal & { ns: LightPhase; ew: LightPhase }> {
    const out: Array<TrafficSignal & { ns: LightPhase; ew: LightPhase }> = [];
    for (const s of this.signalsList) {
      if (Math.hypot(s.x - x, s.z - z) <= radius) {
        const st = this.getSignalState(s);
        out.push({ ...s, ...st });
      }
    }
    return out;
  }

  public refreshRoadNodes(): void {
    this.nodesList = Array.from(this.mapLoader.getGraph().values()).filter(
      (n) => n.edges.length > 0
    );
    this.rebuildTrafficSignals();

    if (!this.initialized && this.nodesList.length > 20) {
      this.initialized = true;
      this.spawnInitialTraffic(48);
      this.spawnInitialPedestrians(56);
    }
  }

  private rebuildTrafficSignals(): void {
    // Identify major 3+/4+ way intersections separated by >= 140m.
    // Uses a spatial hash so it scales to the whole-city graph (~10k+ junctions) in O(n).
    const SPACING = 140;
    const buckets = new Map<string, TrafficSignal[]>();
    const cellKey = (x: number, z: number) => `${Math.floor(x / SPACING)},${Math.floor(z / SPACING)}`;
    for (const sig of this.signalsList) {
      const k = cellKey(sig.x, sig.z);
      const arr = buckets.get(k);
      if (arr) arr.push(sig);
      else buckets.set(k, [sig]);
    }
    for (const node of this.nodesList) {
      if (node.edges.length < 3 || this.signals.has(node.key)) continue;
      const cx = Math.floor(node.x / SPACING);
      const cz = Math.floor(node.z / SPACING);
      let tooClose = false;
      for (let ix = cx - 1; ix <= cx + 1 && !tooClose; ix++) {
        for (let iz = cz - 1; iz <= cz + 1; iz++) {
          const arr = buckets.get(`${ix},${iz}`);
          if (!arr) continue;
          for (const existing of arr) {
            if (Math.hypot(existing.x - node.x, existing.z - node.z) < SPACING) {
              tooClose = true;
              break;
            }
          }
          if (tooClose) break;
        }
      }
      if (tooClose) continue;
      const sig: TrafficSignal = {
        nodeKey: node.key,
        x: node.x,
        z: node.z,
        cycleTime: Math.random() * 22,
        cycleDuration: 22,
      };
      this.signals.set(node.key, sig);
      this.signalsList.push(sig);
      const k = `${cx},${cz}`;
      const arr = buckets.get(k);
      if (arr) arr.push(sig);
      else buckets.set(k, [sig]);
    }
  }

  private spawnInitialTraffic(count: number): void {
    const kinds: TrafficKind[] = ['auto', 'car', 'auto', 'car', 'bus'];
    const colors = [0xf8fafc, 0x94a3b8, 0x3b82f6, 0xef4444, 0x10b981];

    for (let i = 0; i < count; i++) {
      const start =
        i < 16
          ? (this.pickNodeNear(-30, -370, 28, 150) ?? this.pickRandomNode())
          : this.pickRandomNode();
      if (!start || start.edges.length === 0) continue;
      const edge = start.edges[Math.floor(Math.random() * start.edges.length)];
      const next = this.mapLoader.getGraph().get(edge.to);
      if (!next) continue;

      const kind = kinds[i % kinds.length];
      const { group, headMat, tailMat, halfExtents } = this.createAiVehicleMesh(
        kind,
        colors[i % colors.length]
      );

      const body = new CANNON.Body({
        type: CANNON.Body.KINEMATIC,
        collisionFilterGroup: COLLISION_GROUPS.VEHICLE,
        collisionFilterMask: COLLISION_GROUPS.PLAYER | COLLISION_GROUPS.VEHICLE,
      });
      body.addShape(new CANNON.Box(halfExtents));
      this.physics.world.addBody(body);
      this.scene.add(group);

      const prog = Math.random();
      const ix = start.x + (next.x - start.x) * prog;
      const iz = start.z + (next.z - start.z) * prog;
      this.traffic.push({
        kind,
        mesh: group,
        body,
        headMat,
        tailMat,
        fromNode: start,
        toNode: next,
        prevKey: start.key,
        progress: prog,
        speed: 0,
        maxSpeed: kind === 'bus' ? 8.5 : kind === 'auto' ? 9.8 : 13.0,
        x: ix,
        z: iz,
        yaw: 0,
        hornTimer: 2 + Math.random() * 8,
      });
    }
  }

  private spawnInitialPedestrians(count: number): void {
    const shirtColors = [0xf97316, 0x0ea5e9, 0xec4899, 0xeab308, 0x22c55e, 0xf8fafc, 0xa855f7];
    for (let i = 0; i < count; i++) {
      const start =
        i < 16
          ? (this.pickNodeNear(-30, -370, 18, 110) ?? this.pickRandomNode())
          : this.pickRandomNode();
      if (!start || start.edges.length === 0) continue;
      const edge = start.edges[Math.floor(Math.random() * start.edges.length)];
      const next = this.mapLoader.getGraph().get(edge.to);
      if (!next) continue;

      const { group, leftLeg, rightLeg, leftArm, rightArm } = this.createPedestrianMesh(
        shirtColors[i % shirtColors.length]
      );
      this.scene.add(group);

      this.pedestrians.push({
        mesh: group,
        leftLeg,
        rightLeg,
        leftArm,
        rightArm,
        fromNode: start,
        toNode: next,
        prevKey: start.key,
        progress: Math.random(),
        speed: 1.35 + Math.random() * 0.65,
        sideOffset: (Math.random() > 0.5 ? 1 : -1) * (3.2 + Math.random() * 1.4),
        walkPhase: Math.random() * Math.PI * 2,
        x: start.x,
        z: start.z,
      });
    }
  }

  public update(dt: number, playerPos: THREE.Vector3, nightFactor: number): void {
    if (!this.initialized || this.nodesList.length === 0) return;
    this.elapsed += dt;

    // 0. Advance & position pooled nearby 3D Traffic Signal Poles (closest 12 within 220m)
    const nearbySignals: Array<{ sig: TrafficSignal; d: number }> = [];
    for (const sig of this.signalsList) {
      sig.cycleTime = (sig.cycleTime + dt) % sig.cycleDuration;
      const d = Math.hypot(sig.x - playerPos.x, sig.z - playerPos.z);
      if (d < 220) {
        nearbySignals.push({ sig, d });
      }
    }
    nearbySignals.sort((a, b) => a.d - b.d);

    for (let i = 0; i < this.signalRigs.length; i++) {
      const rig = this.signalRigs[i];
      if (i >= nearbySignals.length) {
        rig.group.visible = false;
        continue;
      }
      const sig = nearbySignals[i].sig;
      const phase = this.getSignalState(sig);
      rig.group.position.set(sig.x, 0, sig.z);
      rig.group.visible = true;

      rig.nsRed.color.setHex(phase.ns === 'red' ? 0xff2a2a : 0x220808);
      rig.nsAmber.color.setHex(phase.ns === 'amber' ? 0xffbb00 : 0x221904);
      rig.nsGreen.color.setHex(phase.ns === 'green' ? 0x22ff66 : 0x05220e);

      rig.ewRed.color.setHex(phase.ew === 'red' ? 0xff2a2a : 0x220808);
      rig.ewAmber.color.setHex(phase.ew === 'amber' ? 0xffbb00 : 0x221904);
      rig.ewGreen.color.setHex(phase.ew === 'green' ? 0x22ff66 : 0x05220e);
    }

    let nearTraffic = 0;

    // 1. Update AI Traffic with strict Distance LOD (full simulation ONLY nearby)
    for (let idx = 0; idx < this.traffic.length; idx++) {
      const v = this.traffic[idx];
      if (idx >= this.activeTrafficLimit) {
        v.mesh.visible = false;
        v.body.position.set(0, -140, 0);
        continue;
      }

      const dx = v.toNode.x - v.fromNode.x;
      const dz = v.toNode.z - v.fromNode.z;
      const segLen = Math.max(0.5, Math.hypot(dx, dz));
      let fwdX = dx / segLen;
      let fwdZ = dz / segLen;

      const distPlayer = Math.hypot(v.x - playerPos.x, v.z - playerPos.z);
      const isFullDetail = distPlayer < FULL_SIM_DIST;

      if (isFullDetail) {
        nearTraffic++;
        if (v.hornTimer > 0) v.hornTimer -= dt;

        // Obstacle & traffic-signal check ONLY for nearby vehicles
        let blocked = false;
        let blockedByPlayer = false;
        let safeGap = Infinity;
        let desiredSpeed = v.maxSpeed;
        const halfLength = v.kind === 'bus' ? 3.8 : v.kind === 'auto' ? 1.2 : 1.95;
        const limitForGap = (gap: number, leadSpeed = 0) => {
          safeGap = Math.min(safeGap, Math.max(0, gap));
          desiredSpeed = Math.min(desiredSpeed, Math.sqrt(Math.max(0, leadSpeed * leadSpeed + 8 * Math.max(0, gap))));
          blocked = true;
        };

        // Stop for Red/Amber signal when approaching intersection stop line
        const sig = this.signals.get(v.toNode.key);
        if (sig) {
          const remDist = (1 - v.progress) * segLen;
          if (remDist > halfLength + 1 && remDist < 40) {
            const st = this.getSignalState(sig);
            const nsAxis = Math.abs(fwdZ) >= Math.abs(fwdX);
            const light = nsAxis ? st.ns : st.ew;
            if (light === 'red' || light === 'amber') {
              limitForGap(remDist - halfLength - 2.5);
            }
          }
        }

        // Player / driven vehicle obstacle ahead
        const pdx = playerPos.x - v.x;
        const pdz = playerPos.z - v.z;
        const pDist = Math.hypot(pdx, pdz);
        const playerAhead = pdx * fwdX + pdz * fwdZ;
        if (playerAhead > 0 && playerAhead < 35 && Math.abs(pdx * fwdZ - pdz * fwdX) < 2.4) {
          limitForGap(playerAhead - halfLength - 3);
          blockedByPlayer = true;
        }

        // Ahead AI vehicle spacing
        {
          for (const other of this.traffic) {
            if (other === v || !other.mesh.visible) continue;
            const odx = other.x - v.x;
            const odz = other.z - v.z;
            const ahead = odx * fwdX + odz * fwdZ;
            if (ahead > 0 && ahead < 50 && Math.abs(odx * fwdZ - odz * fwdX) < 2.1) {
              const otherHalf = other.kind === 'bus' ? 3.8 : other.kind === 'auto' ? 1.2 : 1.95;
              limitForGap(ahead - halfLength - otherHalf - 2 - v.speed * 0.65, other.speed);
            }
          }
        }

        for (const ped of this.pedestrians) {
          if (!ped.mesh.visible) continue;
          const px = ped.x - v.x, pz = ped.z - v.z;
          const ahead = px * fwdX + pz * fwdZ;
          if (ahead > 0 && ahead < 30 && Math.abs(px * fwdZ - pz * fwdX) < 1.8) {
            limitForGap(ahead - halfLength - 1.5);
          }
        }
        if (blockedByPlayer && v.hornTimer <= 0 && this.sound) {
          v.hornTimer = 4.2 + Math.random() * 4.5;
          const hornKind =
            v.kind === 'bus' ? 'ai_bus' : v.kind === 'auto' ? 'autorickshaw' : 'car';
          this.sound.playDistantHorn(hornKind, pDist);
        }

        const accel = desiredSpeed < v.speed ? 6 : v.kind === 'bus' ? 1.2 : 2.3;
        v.speed += THREE.MathUtils.clamp(desiredSpeed - v.speed, -accel * dt, accel * dt);
        const travel = Math.min(v.speed * dt, safeGap);
        if (dt > 0) v.speed = travel / dt;
        v.progress += travel / segLen;
        v.tailMat.emissiveIntensity = blocked ? 1.8 : 0.25 + nightFactor * 0.65;

        v.body.position.set(v.x, 0.75, v.z);
        v.body.quaternion.setFromEuler(0, v.yaw, 0);
      } else {
        // Coarse mid/far progression: zero collision checks, physics parked off-world
        v.speed = v.maxSpeed * 0.85;
        v.progress += (v.speed * dt) / segLen;
        v.body.position.set(0, -140, 0);
      }

      if (v.progress >= 1) {
        this.advanceNode(v);
        const length = Math.max(0.01, Math.hypot(v.toNode.x - v.fromNode.x, v.toNode.z - v.fromNode.z));
        fwdX = (v.toNode.x - v.fromNode.x) / length;
        fwdZ = (v.toNode.z - v.fromNode.z) / length;
      }

      // Rajkot left-hand lane offset (+2.0m to the left of travel vector)
      const leftX = fwdZ;
      const leftZ = -fwdX;
      const laneOffset = 2.0;

      v.x = v.fromNode.x + (v.toNode.x - v.fromNode.x) * v.progress + leftX * laneOffset;
      v.z = v.fromNode.z + (v.toNode.z - v.fromNode.z) * v.progress + leftZ * laneOffset;
      const targetYaw = Math.atan2(fwdX, fwdZ);
      let yawDiff = targetYaw - v.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      v.yaw += yawDiff * (1 - Math.exp(-8 * dt));

      v.mesh.visible = distPlayer < VISUAL_DIST;
      if (v.mesh.visible) {
        v.mesh.position.set(v.x, v.asset ? 0 : 0.45, v.z);
        v.mesh.rotation.y = v.yaw;
        v.headMat.emissiveIntensity = 0.2 + nightFactor * 2.2;
        if (v.asset) {
          v.asset.update(distPlayer, nightFactor, v.tailMat.emissiveIntensity > 1, false, 0, this.elapsed, v.asset.emergency);
          const steerCount = v.asset.wheels.length === 4 ? 2 : 1;
          for (const [i, wheel] of v.asset.wheels.entries()) {
            const rad = v.asset.wheelRadii[i] ?? 0.34;
            wheel.rotation.x += (v.speed * dt) / rad;
            if (i < steerCount) wheel.rotation.y = THREE.MathUtils.clamp(yawDiff, -0.45, 0.45);
          }
        }
      }
      if (isFullDetail) {
        v.body.position.set(v.x, 0.75, v.z);
        v.body.quaternion.setFromEuler(0, v.yaw, 0);
        v.body.aabbNeedsUpdate = true;
      }

      if (distPlayer > RECYCLE_DIST) {
        const near = this.pickNodeNear(playerPos.x, playerPos.z, 135, 320);
        if (near && near.edges.length > 0) {
          const edge = near.edges[Math.floor(Math.random() * near.edges.length)];
          const next = this.mapLoader.getGraph().get(edge.to);
          if (next) {
            v.fromNode = near;
            v.toNode = next;
            v.prevKey = near.key;
            v.progress = 0;
          }
        }
      }
    }
    this.nearbyCount = nearTraffic;

    // 2. Update NPC Pedestrians (full animation only when within PED_FULL_DIST)
    for (let idx = 0; idx < this.pedestrians.length; idx++) {
      const p = this.pedestrians[idx];
      if (idx >= this.activePedLimit) {
        p.mesh.visible = false;
        continue;
      }

      const dx = p.toNode.x - p.fromNode.x;
      const dz = p.toNode.z - p.fromNode.z;
      const segLen = Math.max(0.5, Math.hypot(dx, dz));
      const distPlayer = Math.hypot(p.x - playerPos.x, p.z - playerPos.z);

      // Pause briefly near red lights if close to a crosswalk
      let stepSpeed = p.speed;
      if (distPlayer < PED_FULL_DIST) {
        const pFwdX = dx / segLen;
        const pFwdZ = dz / segLen;
        const sig = this.signals.get(p.toNode.key);
        const remDist = (1 - p.progress) * segLen;
        if (sig && remDist > 5 && remDist < 9) {
          const st = this.getSignalState(sig);
          const nsAxis = Math.abs(pFwdZ) >= Math.abs(pFwdX);
          if ((nsAxis ? st.ns : st.ew) === 'red') {
            stepSpeed = 0;
          }
        }
      }

      p.progress += (stepSpeed * dt) / segLen;
      if (p.progress >= 1) {
        this.advanceNode(p);
      }

      const fwdX = dx / segLen;
      const fwdZ = dz / segLen;
      p.x = p.fromNode.x + dx * p.progress + fwdZ * p.sideOffset;
      p.z = p.fromNode.z + dz * p.progress - fwdX * p.sideOffset;

      p.mesh.visible = distPlayer < PED_VISUAL_DIST;
      if (p.mesh.visible) {
        p.mesh.position.set(p.x, 0, p.z);
        p.mesh.rotation.y = Math.atan2(fwdX, fwdZ);
        if (distPlayer < PED_FULL_DIST && stepSpeed > 0.1) {
          p.walkPhase += dt * p.speed * 4.5;
          const swing = Math.sin(p.walkPhase) * 0.55;
          p.leftLeg.rotation.x = swing;
          p.rightLeg.rotation.x = -swing;
          p.leftArm.rotation.x = -swing * 0.7;
          p.rightArm.rotation.x = swing * 0.7;
        } else {
          p.leftLeg.rotation.x = 0;
          p.rightLeg.rotation.x = 0;
          p.leftArm.rotation.x = 0;
          p.rightArm.rotation.x = 0;
        }
      }

      if (distPlayer > 420) {
        const near = this.pickNodeNear(playerPos.x, playerPos.z, 55, 195);
        if (near && near.edges.length > 0) {
          const edge = near.edges[Math.floor(Math.random() * near.edges.length)];
          const next = this.mapLoader.getGraph().get(edge.to);
          if (next) {
            p.fromNode = near;
            p.toNode = next;
            p.prevKey = near.key;
            p.progress = 0;
          }
        }
      }
    }

    // 3. Distance LOD / shadow culling on parked roadside vehicles
    for (const pk of this.parked) {
      const d = Math.hypot(pk.x - playerPos.x, pk.z - playerPos.z);
      pk.mesh.visible = d < 220;
      if (pk.mesh.visible) {
        pk.asset.update(d, nightFactor * 0.2, false, false, 0, this.elapsed, false);
      }
    }
  }

  private advanceNode(agent: {
    fromNode: RoadNode;
    toNode: RoadNode;
    prevKey: string;
    progress: number;
  }): void {
    agent.progress = 0;
    const current = agent.toNode;
    const candidates = current.edges.filter((e) => e.to !== agent.prevKey);
    const pool = candidates.length > 0 ? candidates : current.edges;
    if (pool.length === 0) return;

    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const nextNode = this.mapLoader.getGraph().get(chosen.to);
    if (!nextNode) return;

    agent.prevKey = agent.fromNode.key;
    agent.fromNode = current;
    agent.toNode = nextNode;
  }

  private pickRandomNode(): RoadNode | null {
    if (this.nodesList.length === 0) return null;
    return this.nodesList[Math.floor(Math.random() * this.nodesList.length)];
  }

  private pickNodeNear(x: number, z: number, minR: number, maxR: number): RoadNode | null {
    const candidates = this.mapLoader.getGraphNodesInRadius(x, z, maxR);
    if (candidates.length === 0) return null;
    const minSq = minR * minR;
    let count = 0;
    let chosen: RoadNode | null = null;
    for (const n of candidates) {
      const dSq = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
      if (dSq < minSq) continue;
      count++;
      // Reservoir sampling: uniform pick among valid nodes in one pass
      if (Math.random() * count < 1) chosen = n;
    }
    return chosen;
  }

  private createAiVehicleMesh(
    kind: TrafficKind,
    carColor: number
  ): {
    group: THREE.Group;
    headMat: THREE.MeshStandardMaterial;
    tailMat: THREE.MeshStandardMaterial;
    halfExtents: CANNON.Vec3;
  } {
    const group = new THREE.Group();
    const assets = getAiAssets();
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: new THREE.Color(0xfff1c2),
      emissiveIntensity: 0.2,
    });
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: new THREE.Color(0xff2222),
      emissiveIntensity: 0.25,
    });

    if (kind === 'auto') {
      const base = new THREE.Mesh(assets.auto.body, this.autoYellowMat);
      base.castShadow = true;
      const canopy = new THREE.Mesh(assets.auto.canopy, this.autoCanopyMat);
      canopy.castShadow = true;
      const windshield = new THREE.Mesh(assets.auto.windshield, this.aiGlassMat);
      const hl = new THREE.Mesh(assets.auto.head, headMat);
      const tl = new THREE.Mesh(assets.auto.tail, tailMat);
      const wheels = new THREE.Mesh(assets.auto.wheels, this.wheelMat);
      group.add(base, canopy, windshield, hl, tl, wheels);
      return { group, headMat, tailMat, halfExtents: new CANNON.Vec3(0.68, 0.65, 1.2) };
    }

    if (kind === 'bus') {
      const body = new THREE.Mesh(assets.bus.body, this.busBodyMat);
      body.castShadow = true;
      const stripe = new THREE.Mesh(assets.bus.stripe, this.busStripeMat);
      const winBand = new THREE.Mesh(assets.bus.glass, this.aiGlassMat);
      const hl = new THREE.Mesh(assets.bus.head, headMat);
      const tl = new THREE.Mesh(assets.bus.tail, tailMat);
      group.add(body, stripe, winBand, hl, tl);
      return { group, headMat, tailMat, halfExtents: new CANNON.Vec3(1.2, 1.15, 3.8) };
    }

    let bodyMat = this.carBodyMats.get(carColor);
    if (!bodyMat) {
      bodyMat = new THREE.MeshPhysicalMaterial({
        color: carColor,
        roughness: 0.22,
        metalness: 0.4,
        clearcoat: 0.8,
      });
      this.carBodyMats.set(carColor, bodyMat);
    }
    const carMesh = new THREE.Mesh(assets.car.body, bodyMat);
    carMesh.castShadow = true;
    const top = new THREE.Mesh(assets.car.glass, this.aiGlassMat);
    const hl = new THREE.Mesh(assets.car.head, headMat);
    const tl = new THREE.Mesh(assets.car.tail, tailMat);
    group.add(carMesh, top, hl, tl);
    return { group, headMat, tailMat, halfExtents: new CANNON.Vec3(0.88, 0.62, 1.95) };
  }

  private createPedestrianMesh(shirtHex: number): {
    group: THREE.Group;
    leftLeg: THREE.Object3D;
    rightLeg: THREE.Object3D;
    leftArm: THREE.Object3D;
    rightArm: THREE.Object3D;
  } {
    const group = new THREE.Group();
    const assets = getAiAssets();
    let shirt = this.pedShirtMats.get(shirtHex);
    if (!shirt) {
      shirt = new THREE.MeshStandardMaterial({ color: shirtHex, roughness: 0.75 });
      this.pedShirtMats.set(shirtHex, shirt);
    }

    const torso = new THREE.Mesh(assets.ped.torso, shirt);
    torso.scale.set(1.05, 1.0, 0.72);
    torso.position.y = 1.08;
    torso.castShadow = true;
    // Head + hair are baked into a single vertex-coloured geometry (1 draw call)
    const head = new THREE.Mesh(assets.ped.head, this.pedHeadMat);

    const makeLimb = (x: number, y: number, offY: number, geo: THREE.BufferGeometry, mat: THREE.Material) => {
      const pivot = new THREE.Group();
      pivot.position.set(x, y, 0);
      const limb = new THREE.Mesh(geo, mat);
      limb.position.y = offY;
      pivot.add(limb);
      group.add(pivot);
      return pivot;
    };

    const leftLeg = makeLimb(-0.11, 0.76, -0.34, assets.ped.leg, this.pedPantsMat);
    const rightLeg = makeLimb(0.11, 0.76, -0.34, assets.ped.leg, this.pedPantsMat);
    const leftArm = makeLimb(-0.27, 1.24, -0.22, assets.ped.arm, shirt);
    const rightArm = makeLimb(0.27, 1.24, -0.22, assets.ped.arm, shirt);

    group.add(torso, head);
    return { group, leftLeg, rightLeg, leftArm, rightArm };
  }
}
