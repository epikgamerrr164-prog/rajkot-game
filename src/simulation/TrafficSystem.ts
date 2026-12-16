import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { TRAFFIC_HIGHWAYS, type MapLoader, type RoadEdge, type RoadNode } from '../world/MapLoader';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../physics/PhysicsWorld';
import type { SoundEngine } from '../audio/SoundEngine';
import type { VehicleAssets, VehicleAssetInstance } from '../vehicles/VehicleAssets';
import type { BusStopPoint, VehicleObstacle } from './PedestrianManager';
import { isRestrictedAirsideOrRailZone } from '../world/InfrastructureBuilder';
import type { FenceColliderIndex } from '../world/RaceCourseBuilder';

type TrafficKind = 'auto' | 'car' | 'bus' | 'moto';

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
  curEdge: RoadEdge;
  prevKey: string;
  progress: number;
  speed: number;
  maxSpeed: number;
  laneSlot: number; // -1 inner/left, +1 outer/right on multi-lane one-ways
  passOffset: number;
  overtakeTimer: number;
  pauseTimer: number;
  pauseCooldown: number;
  turnIndicator: number;
  enterX: number;
  enterZ: number;
  enterBlendDist: number;
  leanAngle: number;
  x: number;
  z: number;
  yaw: number;
  hornTimer: number;
  asset?: VehicleAssetInstance;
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

const FULL_SIM_DIST = 175;
const VISUAL_DIST = 345;
const RECYCLE_DIST = 480;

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
  moto: {
    body: THREE.BufferGeometry;
    wheels: THREE.BufferGeometry;
    head: THREE.BufferGeometry;
    tail: THREE.BufferGeometry;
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

let aiAssetsCache: AiSharedAssets | null = null;
function getAiAssets(): AiSharedAssets {
  if (aiAssetsCache) return aiAssetsCache;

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

  const busStripe = boxAt(2.38, 0.26, 7.62, 0, 0.85, 0);
  const busGlass = mergeAll([
    boxAt(2.14, 0.72, 0.08, 0, 1.56, 3.82),
    boxAt(2.4, 0.68, 6.4, 0, 1.58, -0.1),
  ]);
  const busHead = mergeAll([
    boxAt(0.28, 0.16, 0.06, -0.85, 0.48, 3.84),
    boxAt(0.28, 0.16, 0.06, 0.85, 0.48, 3.84),
  ]);
  const busTail = mergeAll([
    boxAt(0.28, 0.18, 0.06, -0.88, 0.52, -3.84),
    boxAt(0.28, 0.18, 0.06, 0.88, 0.52, -3.84),
  ]);

  const carShape = new THREE.Shape();
  carShape.moveTo(-1.95, 0.04);
  carShape.lineTo(1.98, 0.04);
  carShape.lineTo(2.04, 0.42);
  carShape.lineTo(1.22, 0.6);
  carShape.lineTo(0.68, 1.06);
  carShape.lineTo(-0.88, 1.06);
  carShape.lineTo(-1.58, 0.6);
  carShape.lineTo(-2.0, 0.48);
  carShape.closePath();
  const carBody = new THREE.ExtrudeGeometry(carShape, {
    depth: 1.66,
    bevelEnabled: true,
    bevelThickness: 0.07,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  carBody.translate(0, 0, -0.83);
  carBody.rotateY(-Math.PI / 2);

  const carGlass = boxAt(1.48, 0.36, 1.84, 0, 0.82, -0.1);
  const carHead = mergeAll([
    boxAt(0.24, 0.12, 0.06, -0.62, 0.36, 2.04),
    boxAt(0.24, 0.12, 0.06, 0.62, 0.36, 2.04),
  ]);
  const carTail = mergeAll([
    boxAt(0.26, 0.12, 0.06, -0.64, 0.4, -2.02),
    boxAt(0.26, 0.12, 0.06, 0.64, 0.4, -2.02),
  ]);

  const motoBody = mergeAll([
    boxAt(0.26, 0.34, 1.18, 0, 0.48, -0.05),
    boxAt(0.66, 0.05, 0.05, 0, 0.78, 0.42),
  ]);
  const wFront = new THREE.CylinderGeometry(0.28, 0.28, 0.12, 12);
  wFront.rotateZ(Math.PI / 2);
  wFront.translate(0, 0.28, 0.62);
  const wRear = new THREE.CylinderGeometry(0.28, 0.28, 0.14, 12);
  wRear.rotateZ(Math.PI / 2);
  wRear.translate(0, 0.28, -0.62);
  const motoWheels = mergeAll([wFront, wRear]);
  const motoHead = boxAt(0.14, 0.14, 0.08, 0, 0.68, 0.56);
  const motoTail = boxAt(0.14, 0.08, 0.06, 0, 0.52, -0.68);

  aiAssetsCache = {
    auto: { body: autoBody, canopy: autoCanopy, windshield: autoWindshield, head: autoHead, tail: autoTail, wheels: autoWheels },
    bus: { body: busBody, stripe: busStripe, glass: busGlass, head: busHead, tail: busTail },
    car: { body: carBody, glass: carGlass, head: carHead, tail: carTail },
    moto: { body: motoBody, wheels: motoWheels, head: motoHead, tail: motoTail },
  };
  return aiAssetsCache;
}

function isTrafficRoadEdge(edge: RoadEdge): boolean {
  return TRAFFIC_HIGHWAYS.has(edge.highway);
}

export class TrafficSystem {
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly mapLoader: MapLoader;
  private readonly sound?: SoundEngine;

  private readonly traffic: AiVehicle[] = [];
  private readonly parked: ParkedVehicle[] = [];
  private externalPedestrians: { x: number; z: number; visible: boolean }[] = [];
  private busStops: BusStopPoint[] = [];
  private vendorSpots: { x: number; z: number }[] = [];
  private fenceColliders: FenceColliderIndex | null = null;
  private densityMultiplier = 1.0;
  private elapsed = 0;
  private readonly signals = new Map<string, TrafficSignal>();
  private readonly signalsList: TrafficSignal[] = [];
  private readonly signalRigs: PooledSignalRig[] = [];

  private readonly wheelMat = new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.9 });
  private readonly aiGlassMat = new THREE.MeshPhysicalMaterial({ color: 0x0f172a, roughness: 0.09, clearcoat: 0.95 });
  private readonly autoYellowMat = new THREE.MeshPhysicalMaterial({ color: 0xfacc15, roughness: 0.32, clearcoat: 0.55 });
  private readonly autoCanopyMat = new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.85 });
  private readonly busBodyMat = new THREE.MeshPhysicalMaterial({ color: 0x1d4ed8, roughness: 0.32, clearcoat: 0.5 });
  private readonly busStripeMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 });
  private readonly carBodyMats = new Map<number, THREE.MeshPhysicalMaterial>();

  private nodesList: RoadNode[] = [];
  private initialized = false;
  private activeTrafficLimit = 36;
  private nearbyCount = 0;
  private readonly playerAvoidPos = new THREE.Vector3(-30, 0, -370);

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

  public setFenceColliders(idx: FenceColliderIndex): void {
    this.fenceColliders = idx;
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

      buildPost(5.6, 5.6, Math.PI, nsRed, nsAmber, nsGreen);
      buildPost(-5.6, -5.6, Math.PI / 2, ewRed, ewAmber, ewGreen);

      group.visible = false;
      this.scene.add(group);
      this.signalRigs.push({ group, nsRed, nsAmber, nsGreen, ewRed, ewAmber, ewGreen });
    }
  }

  public setTargetCounts(trafficCount: number, _pedestrianCount: number): void {
    this.activeTrafficLimit = trafficCount;
  }

  public getNearbyCount(): number {
    return this.nearbyCount;
  }

  public getTrafficSnapshot(): Array<{
    kind: TrafficKind;
    assetKey: string | null;
    x: number;
    z: number;
    yaw: number;
    speed: number;
    highway: string;
    oneway: boolean;
    roundabout: boolean;
    visible: boolean;
  }> {
    return this.traffic.map((v) => ({
      kind: v.kind,
      assetKey: v.asset?.key ?? null,
      x: v.x,
      z: v.z,
      yaw: v.yaw,
      speed: v.speed,
      highway: v.curEdge.highway,
      oneway: v.curEdge.oneway,
      roundabout: v.curEdge.roundabout,
      visible: v.mesh.visible,
    }));
  }

  public getParkedCount(): number {
    return this.parked.length;
  }

  public async loadHatchbackTraffic(assets: VehicleAssets): Promise<void> {
    await this.loadFleetTraffic(assets);
  }

  public async loadFleetTraffic(assets: VehicleAssets): Promise<void> {
    if (!assets.trafficEnabled) return;
    const carPool = ['hatchback', 'hatchback_sport', 'suv_scorpio', 'suv_4x4', 'suv_fortuner', 'sedan_classic', 'police', 'ambulance'];
    const busPool = ['bus', 'truck'];
    const motoPool = ['bike_cruiser', 'bike_naked', 'scooter'];
    let carIdx = 0;
    let busIdx = 0;
    let motoIdx = 0;

    await Promise.all(
      this.traffic.map(async (v) => {
        if (v.asset) return;
        const key =
          v.kind === 'auto'
            ? 'autorickshaw'
            : v.kind === 'bus'
              ? busPool[busIdx++ % busPool.length]
              : v.kind === 'moto'
                ? motoPool[motoIdx++ % motoPool.length]
                : carPool[carIdx++ % carPool.length];
        const asset = await assets.createVehicle(key);
        if (!asset) return;
        for (const child of v.mesh.children) child.visible = false;
        asset.root.position.y = asset.groundOffsetY;
        v.mesh.add(asset.root);
        v.asset = asset;
        if (key === 'truck') v.maxSpeed = 9.0;
        else if (key === 'bus') v.maxSpeed = 8.4;
        else if (key === 'police' || key === 'ambulance') v.maxSpeed = 13.8;
        else if (key === 'autorickshaw') v.maxSpeed = 9.4;
        else if (key === 'scooter') v.maxSpeed = 10.2;
        else if (key === 'bike_cruiser' || key === 'bike_naked') v.maxSpeed = 13.2;
      })
    );

    // Non-drivable parked roadside city vehicles along wide curbs (includes cars, SUVs, trucks, buses, autos, motorcycles)
    if (this.parked.length === 0 && this.nodesList.length > 20) {
      const parkedKeys = [
        'suv_scorpio', 'autorickshaw', 'bike_cruiser', 'sedan_classic', 'suv_fortuner',
        'scooter', 'police', 'hatchback_sport', 'suv_4x4', 'ambulance', 'truck', 'bus', 'bike_naked',
      ];
      let placed = 0;
      const usedSpots: [number, number][] = [];
      for (let attempt = 0; attempt < 320 && placed < 26; attempt++) {
        const node = this.pickNodeNear(-30, -370, 32, 340);
        if (!node) continue;
        const validEdges = node.edges.filter((e) => isTrafficRoadEdge(e) && !e.bridge);
        if (validEdges.length === 0) continue;
        const edge = validEdges[0];
        const next = this.mapLoader.getGraph().get(edge.to);
        if (!next) continue;
        const dx = next.x - node.x;
        const dz = next.z - node.z;
        const len = Math.hypot(dx, dz);
        if (len < 26 || edge.width < 8.5) continue;

        const key = parkedKeys[placed % parkedKeys.length];
        const vehHalfW = key === 'bus' || key === 'truck' ? 1.2 : key === 'scooter' || key.startsWith('bike') ? 0.36 : 0.92;
        const t = 0.25 + Math.random() * 0.5;
        const fx = dx / len;
        const fz = dz / len;
        // On two-way roads, park facing traffic direction on left curb; on one-way, use outer edge facing fwd
        const side = edge.oneway ? (placed % 2 === 0 ? 1 : -1) : 1;
        const curbOffset = side * Math.max(2.2, edge.width * 0.5 - vehHalfW - 0.15);
        const px = node.x + dx * t + fz * curbOffset;
        const pz = node.z + dz * t - fx * curbOffset;

        if (!this.isSafeRoadPosition(px, pz, 2.0, 26)) continue;
        if (usedSpots.some(([ux, uz]) => Math.hypot(ux - px, uz - pz) < 16)) continue;
        usedSpots.push([px, pz]);

        const asset = await assets.createVehicle(key);
        if (!asset) continue;
        const group = new THREE.Group();
        asset.root.position.y = asset.groundOffsetY;
        group.add(asset.root);
        group.position.set(px, 0, pz);
        group.rotation.y = Math.atan2(fx, fz);
        this.scene.add(group);
        this.parked.push({ mesh: group, asset, x: px, z: pz });
        placed++;
      }
    }
  }

  public setDensityMultiplier(mult: number): void {
    this.densityMultiplier = THREE.MathUtils.clamp(mult, 0.25, 1.5);
  }

  public getDensityMultiplier(): number {
    return this.densityMultiplier;
  }

  public setExternalPedestrians(list: { x: number; z: number; visible: boolean }[]): void {
    this.externalPedestrians = list;
  }

  public setActivityAnchors(busStops: BusStopPoint[], vendorSpots: { x: number; z: number }[]): void {
    this.busStops = busStops;
    this.vendorSpots = vendorSpots;
  }

  public phaseAt(nodeKey: string, fwdX: number, fwdZ: number): LightPhase {
    const sig = this.signals.get(nodeKey);
    if (!sig) return 'green';
    const st = this.getSignalState(sig);
    return Math.abs(fwdZ) >= Math.abs(fwdX) ? st.ns : st.ew;
  }

  public getVehicleObstacles(): VehicleObstacle[] {
    const out: VehicleObstacle[] = [];
    for (const v of this.traffic) {
      if (!v.mesh.visible) continue;
      const fx = Math.sin(v.yaw);
      const fz = Math.cos(v.yaw);
      out.push({
        x: v.x,
        z: v.z,
        vx: fx * v.speed,
        vz: fz * v.speed,
        speed: v.speed,
        radius: this.getHalfLength(v) * 0.95,
      });
    }
    return out;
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
      (n) => !isRestrictedAirsideOrRailZone(n.x, n.z) && n.edges.some((e) => isTrafficRoadEdge(e))
    );
    this.rebuildTrafficSignals();

    if (!this.initialized && this.nodesList.length > 20) {
      this.initialized = true;
      this.spawnInitialTraffic(60);
    }
  }

  private rebuildTrafficSignals(): void {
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
      const trafficEdges = node.edges.filter((e) => isTrafficRoadEdge(e));
      if (trafficEdges.length < 3 || this.signals.has(node.key)) continue;
      if (trafficEdges.some((e) => e.roundabout || e.bridge)) continue;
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

  private getHalfWidth(v: { kind: TrafficKind; asset?: VehicleAssetInstance }): number {
    if (v.asset?.key === 'bus' || v.asset?.key === 'truck' || v.kind === 'bus') return 1.18;
    if (v.kind === 'moto') return 0.36;
    if (v.kind === 'auto') return 0.68;
    return 0.94;
  }

  private getHalfLength(v: { kind: TrafficKind; asset?: VehicleAssetInstance }): number {
    if (v.asset?.key === 'truck' || v.kind === 'bus') return 3.8;
    if (v.kind === 'moto') return 1.05;
    if (v.kind === 'auto') return 1.35;
    return 2.15;
  }

  /**
   * Computes exact signed left-lateral offset from the road centerline following
   * Indian left-hand traffic rules cleanly inside the asphalt width.
   */
  private computeLaneOffset(v: { kind: TrafficKind; asset?: VehicleAssetInstance; laneSlot: number; passOffset: number }, edge: RoadEdge): number {
    const vehHalfW = this.getHalfWidth(v);
    const roadHalfW = Math.max(2.2, edge.width * 0.5);
    const maxSafeLat = Math.max(0.25, roadHalfW - vehHalfW - 0.38);

    if (!edge.oneway && !edge.roundabout) {
      // Indian Left-Hand driving: keep strictly in the left half of two-way roads
      const baseLeft = roadHalfW >= 4.4
        ? Math.min(maxSafeLat, Math.max(1.35, roadHalfW * 0.52))
        : Math.min(maxSafeLat, roadHalfW * 0.45);
      return THREE.MathUtils.clamp(baseLeft + v.passOffset, 0.25, maxSafeLat);
    }

    // One-way / Divided boulevard / Roundabout: all lanes travel in road direction
    if (roadHalfW >= 4.2 && !edge.roundabout) {
      const slotOffset = v.laneSlot * Math.min(maxSafeLat * 0.68, 1.85);
      return THREE.MathUtils.clamp(slotOffset + v.passOffset * 0.5, -maxSafeLat, maxSafeLat);
    }
    const narrowOffset = v.laneSlot * Math.min(maxSafeLat * 0.32, 0.55);
    return THREE.MathUtils.clamp(narrowOffset, -maxSafeLat, maxSafeLat);
  }

  private computeWorldPoint(
    fromNode: RoadNode,
    toNode: RoadNode,
    _edge: RoadEdge,
    progress: number,
    laneOffset: number
  ): { x: number; z: number; y: number; fwdX: number; fwdZ: number } {
    const dx = toNode.x - fromNode.x;
    const dz = toNode.z - fromNode.z;
    const len = Math.max(0.01, Math.hypot(dx, dz));
    const fwdX = dx / len;
    const fwdZ = dz / len;
    const leftX = fwdZ;
    const leftZ = -fwdX;
    const t = THREE.MathUtils.clamp(progress, 0, 1);
    return {
      x: fromNode.x + dx * t + leftX * laneOffset,
      z: fromNode.z + dz * t + leftZ * laneOffset,
      y: fromNode.y + (toNode.y - fromNode.y) * t,
      fwdX,
      fwdZ,
    };
  }

  private isSafeRoadPosition(x: number, z: number, fenceMargin: number, minPlayerDist: number): boolean {
    if (isRestrictedAirsideOrRailZone(x, z)) return false;
    if (Math.hypot(x - this.playerAvoidPos.x, z - this.playerAvoidPos.z) < minPlayerDist) return false;
    if (this.fenceColliders && this.fenceColliders.resolvePoint(x, z, fenceMargin).collided) return false;
    const bldgs = this.mapLoader.getBuildingsInBounds(x - 3.5, x + 3.5, z - 3.5, z + 3.5);
    for (const [cx, cz, hx, hz] of bldgs) {
      if (Math.abs(x - cx) < hx + 1.4 && Math.abs(z - cz) < hz + 1.4) return false;
    }
    return true;
  }

  private pickValidEdge(node: RoadNode, kind: TrafficKind): { edge: RoadEdge; next: RoadNode } | null {
    const graph = this.mapLoader.getGraph();
    const candidates: { edge: RoadEdge; next: RoadNode }[] = [];
    for (const e of node.edges) {
      if (!isTrafficRoadEdge(e)) continue;
      if (kind === 'bus' && e.width < 6.5) continue;
      const next = graph.get(e.to);
      if (!next || isRestrictedAirsideOrRailZone(next.x, next.z)) continue;
      if (Math.hypot(next.x - node.x, next.z - node.z) < 6) continue;
      candidates.push({ edge: e, next });
    }
    if (candidates.length === 0) return null;
    return candidates[Math.floor(Math.random() * candidates.length)];
  }

  private spawnInitialTraffic(count: number): void {
    const kinds: TrafficKind[] = ['car', 'auto', 'moto', 'car', 'bus', 'car', 'moto', 'auto'];
    const colors = [0xf8fafc, 0x94a3b8, 0x3b82f6, 0xef4444, 0x10b981];

    for (let i = 0; i < count; i++) {
      const kind = kinds[i % kinds.length];
      let chosenStart: RoadNode | null = null;
      let chosenEdge: RoadEdge | null = null;
      let chosenNext: RoadNode | null = null;
      let prog = 0.25 + Math.random() * 0.5;
      const laneSlot = i % 2 === 0 ? -1 : 1;

      for (let attempt = 0; attempt < 36; attempt++) {
        const cand =
          i < 20
            ? (this.pickNodeNear(-30, -370, 35, 220) ?? this.pickRandomNode())
            : this.pickRandomNode();
        if (!cand) continue;
        const pick = this.pickValidEdge(cand, kind);
        if (!pick) continue;

        const testOffset = this.computeLaneOffset({ kind, laneSlot, passOffset: 0 }, pick.edge);
        const pt = this.computeWorldPoint(cand, pick.next, pick.edge, prog, testOffset);
        if (!this.isSafeRoadPosition(pt.x, pt.z, 1.4, 24)) continue;
        if (this.traffic.some((other) => Math.hypot(other.x - pt.x, other.z - pt.z) < 13)) continue;

        chosenStart = cand;
        chosenEdge = pick.edge;
        chosenNext = pick.next;
        break;
      }

      if (!chosenStart || !chosenEdge || !chosenNext) continue;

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

      const initOffset = this.computeLaneOffset({ kind, laneSlot, passOffset: 0 }, chosenEdge);
      const pt = this.computeWorldPoint(chosenStart, chosenNext, chosenEdge, prog, initOffset);
      const yaw = Math.atan2(pt.fwdX, pt.fwdZ);
      this.traffic.push({
        kind,
        mesh: group,
        body,
        headMat,
        tailMat,
        fromNode: chosenStart,
        toNode: chosenNext,
        curEdge: chosenEdge,
        prevKey: chosenStart.key,
        progress: prog,
        speed: 0,
        maxSpeed: kind === 'bus' ? 8.4 : kind === 'auto' ? 9.5 : kind === 'moto' ? 12.2 : 12.6,
        laneSlot,
        passOffset: 0,
        overtakeTimer: 0,
        pauseTimer: 0,
        pauseCooldown: 0,
        turnIndicator: 0,
        enterX: pt.x,
        enterZ: pt.z,
        enterBlendDist: 0,
        leanAngle: 0,
        x: pt.x,
        z: pt.z,
        yaw,
        hornTimer: 2 + Math.random() * 8,
      });
    }
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    nightFactor: number,
    timeHours = 12,
    camRight?: THREE.Vector3
  ): void {
    if (!this.initialized || this.nodesList.length === 0) return;
    this.elapsed += dt;
    this.playerAvoidPos.copy(playerPos);

    let timeScale = 1.0;
    if (timeHours >= 17 && timeHours < 21.5) timeScale = 1.25;
    else if (timeHours >= 7 && timeHours < 10.5) timeScale = 1.1;
    else if (timeHours >= 22 || timeHours < 5.5) timeScale = 0.4;
    const isCommercialCore = Math.hypot(playerPos.x - 90, playerPos.z + 120) < 550;
    const effectiveLimit = Math.min(
      this.traffic.length,
      Math.max(8, Math.round(this.activeTrafficLimit * this.densityMultiplier * timeScale * (isCommercialCore ? 1.12 : 0.92)))
    );

    const nearbySignals: Array<{ sig: TrafficSignal; d: number }> = [];
    for (const sig of this.signalsList) {
      sig.cycleTime = (sig.cycleTime + dt) % sig.cycleDuration;
      const d = Math.hypot(sig.x - playerPos.x, sig.z - playerPos.z);
      if (d < 220) nearbySignals.push({ sig, d });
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

    for (let idx = 0; idx < this.traffic.length; idx++) {
      const v = this.traffic[idx];
      if (idx >= effectiveLimit) {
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
        if (v.pauseCooldown > 0) v.pauseCooldown -= dt;
        if (v.pauseTimer > 0) v.pauseTimer = Math.max(0, v.pauseTimer - dt);

        if (v.pauseTimer <= 0 && v.pauseCooldown <= 0) {
          if (v.asset?.key === 'bus') {
            for (const bs of this.busStops) {
              if (Math.hypot(v.x - bs.x, v.z - bs.z) < 11) {
                v.pauseTimer = 3.0;
                v.pauseCooldown = 28;
                break;
              }
            }
          } else if ((v.asset?.key === 'truck' || v.kind === 'auto') && timeHours >= 7 && timeHours <= 20) {
            for (const vs of this.vendorSpots) {
              if (Math.hypot(v.x - vs.x, v.z - vs.z) < 9.5) {
                v.pauseTimer = 2.4;
                v.pauseCooldown = 38;
                break;
              }
            }
          }
        }

        let blocked = false;
        let blockedByPlayer = false;
        let safeGap = Infinity;
        // Slow down cleanly inside roundabouts and ahead of turns
        let roadMaxSpeed = v.curEdge.roundabout
          ? Math.min(v.maxSpeed, 7.2)
          : v.curEdge.highway === 'residential' || v.curEdge.highway === 'living_street'
            ? Math.min(v.maxSpeed, 9.0)
            : v.maxSpeed;
        const remDist = (1 - v.progress) * segLen;
        if (remDist < 16 && v.turnIndicator !== 0) {
          roadMaxSpeed = Math.min(roadMaxSpeed, 6.2);
        }

        let desiredSpeed = v.pauseTimer > 0 ? 0 : roadMaxSpeed;
        const halfLength = this.getHalfLength(v);
        const myHalfW = this.getHalfWidth(v);

        const limitForGap = (gap: number, leadSpeed = 0) => {
          safeGap = Math.min(safeGap, Math.max(0, gap));
          desiredSpeed = Math.min(desiredSpeed, Math.sqrt(Math.max(0, leadSpeed * leadSpeed + 7.5 * Math.max(0, gap))));
          blocked = true;
        };

        // Traffic signal stop line check
        const sig = this.signals.get(v.toNode.key);
        if (sig && remDist > halfLength + 1.2 && remDist < 42) {
          const st = this.getSignalState(sig);
          const nsAxis = Math.abs(fwdZ) >= Math.abs(fwdX);
          const light = nsAxis ? st.ns : st.ew;
          if (light === 'red' || light === 'amber') {
            limitForGap(remDist - halfLength - 2.6);
          }
        }

        // Player / player-driven vehicle collision avoidance
        const pdx = playerPos.x - v.x;
        const pdz = playerPos.z - v.z;
        const pDist = Math.hypot(pdx, pdz);
        const playerAhead = pdx * fwdX + pdz * fwdZ;
        if (playerAhead > 0 && playerAhead < 34 && Math.abs(pdx * fwdZ - pdz * fwdX) < myHalfW + 1.5) {
          limitForGap(playerAhead - halfLength - 3.2);
          blockedByPlayer = true;
        }

        // Same-lane vehicle spacing, intersection cross-traffic yielding, and safe multi-lane overtaking
        let slowLeadAhead = false;
        let adjacentLaneClear = true;
        for (let otherIdx = 0; otherIdx < this.traffic.length; otherIdx++) {
          if (otherIdx === idx) continue;
          const other = this.traffic[otherIdx];
          if (!other.mesh.visible) continue;
          const odx = other.x - v.x;
          const odz = other.z - v.z;
          const distBetween = Math.hypot(odx, odz);
          if (distBetween > 54) continue;

          const ahead = odx * fwdX + odz * fwdZ;
          const lat = odx * fwdZ - odz * fwdX;
          const oFwdDot = Math.sin(other.yaw) * fwdX + Math.cos(other.yaw) * fwdZ;
          const otherHalfLen = this.getHalfLength(other);
          const otherHalfW = this.getHalfWidth(other);
          const minSep = halfLength + otherHalfLen;

          // Same-lane car ahead
          if (ahead > 0 && ahead < 48 && Math.abs(lat) < myHalfW + otherHalfW + 0.55) {
            limitForGap(ahead - minSep - 2.1 - v.speed * 0.55, other.speed);
            if (ahead < 18 && oFwdDot > 0.5 && other.speed < roadMaxSpeed * 0.72) {
              slowLeadAhead = true;
            }
          } else if (distBetween < minSep + 4.8 && ahead > -0.6 && oFwdDot < 0.65) {
            // Cross-traffic / intersection merge priority (vehicle ahead/smaller index goes first)
            const otherClosing = (v.x - other.x) * Math.sin(other.yaw) + (v.z - other.z) * Math.cos(other.yaw);
            if (otherClosing > ahead || (Math.abs(otherClosing - ahead) < 1.5 && otherIdx < idx)) {
              limitForGap(Math.max(0, ahead - minSep - 1.4), 0);
            }
          }

          // Adjacent lane occupation check for safe overtaking
          if (ahead > -10 && ahead < 36 && Math.abs(lat) < myHalfW + otherHalfW + 3.2) {
            if (lat < -0.5) adjacentLaneClear = false;
          }
        }

        if (v.overtakeTimer > 0) v.overtakeTimer = Math.max(0, v.overtakeTimer - dt);
        if (
          (v.kind === 'car' || v.kind === 'moto') &&
          !v.asset?.emergency &&
          (v.curEdge.width >= 9.5 || (v.curEdge.oneway && v.curEdge.width >= 8.2)) &&
          !v.curEdge.roundabout &&
          slowLeadAhead &&
          adjacentLaneClear &&
          remDist > 28 &&
          v.overtakeTimer <= 0
        ) {
          v.overtakeTimer = 3.2;
          desiredSpeed = Math.max(desiredSpeed, roadMaxSpeed * 1.08);
        }
        const targetPass = v.overtakeTimer > 0 ? -1.9 : 0;
        v.passOffset = THREE.MathUtils.damp(v.passOffset, targetPass, 4.2, dt);

        // Yield smoothly for pedestrians near/crossing the driving lane
        for (const ped of this.externalPedestrians) {
          if (!ped.visible) continue;
          const px = ped.x - v.x;
          const pz = ped.z - v.z;
          const ahead = px * fwdX + pz * fwdZ;
          if (ahead > 0 && ahead < 26 && Math.abs(px * fwdZ - pz * fwdX) < myHalfW + 1.25) {
            limitForGap(ahead - halfLength - 1.6);
          }
        }

        if (blockedByPlayer && v.hornTimer <= 0 && this.sound) {
          v.hornTimer = 4.5 + Math.random() * 4.5;
          const hornKind =
            v.kind === 'bus' ? 'ai_bus' : v.kind === 'auto' ? 'autorickshaw' : 'car';
          const pan = camRight ? THREE.MathUtils.clamp(((v.x - playerPos.x) * camRight.x + (v.z - playerPos.z) * camRight.z) / 28, -1, 1) : 0;
          this.sound.playDistantHorn(hornKind, pDist, pan);
        }

        const accel = desiredSpeed < v.speed ? 6.8 : v.kind === 'bus' ? 1.35 : 2.6;
        v.speed += THREE.MathUtils.clamp(desiredSpeed - v.speed, -accel * dt, accel * dt);
        const travel = Math.max(0, Math.min(v.speed * dt, safeGap));
        if (dt > 0) v.speed = travel / dt;
        v.progress += travel / segLen;
        v.tailMat.emissiveIntensity = blocked || v.pauseTimer > 0 ? 1.8 : 0.25 + nightFactor * 0.65;
      } else {
        v.speed = v.maxSpeed * 0.85;
        v.progress += (v.speed * dt) / segLen;
        v.body.position.set(0, -140, 0);
      }

      if (v.progress >= 1) {
        const overflowMeters = (v.progress - 1) * segLen;
        this.advanceNode(v);
        const nextLen = Math.max(0.5, Math.hypot(v.toNode.x - v.fromNode.x, v.toNode.z - v.fromNode.z));
        v.progress = THREE.MathUtils.clamp(overflowMeters / nextLen, 0, 0.45);
        fwdX = (v.toNode.x - v.fromNode.x) / nextLen;
        fwdZ = (v.toNode.z - v.fromNode.z) / nextLen;
      }

      const curSegLen = Math.max(0.5, Math.hypot(v.toNode.x - v.fromNode.x, v.toNode.z - v.fromNode.z));
      const laneOffset = this.computeLaneOffset(v, v.curEdge);
      const targetPt = this.computeWorldPoint(v.fromNode, v.toNode, v.curEdge, v.progress, laneOffset);

      // Smooth corner transition over the entry span of each new road segment (eliminates sharp curb-cutting)
      let posX = targetPt.x;
      let posZ = targetPt.z;
      const distIntoSeg = v.progress * curSegLen;
      if (v.enterBlendDist > 0.2 && distIntoSeg < v.enterBlendDist) {
        const u = distIntoSeg / v.enterBlendDist;
        const smooth = u * u * (3 - 2 * u);
        const projectedX = v.enterX + targetPt.fwdX * distIntoSeg;
        const projectedZ = v.enterZ + targetPt.fwdZ * distIntoSeg;
        posX = projectedX + (targetPt.x - projectedX) * smooth;
        posZ = projectedZ + (targetPt.z - projectedZ) * smooth;
      }

      const stepDx = posX - v.x;
      const stepDz = posZ - v.z;
      const stepLen = Math.hypot(stepDx, stepDz);
      v.x = posX;
      v.z = posZ;

      const pitch = -Math.atan2(
        v.toNode.y - v.fromNode.y,
        Math.hypot(v.toNode.x - v.fromNode.x, v.toNode.z - v.fromNode.z)
      );
      const targetYaw = stepLen > 0.04 ? Math.atan2(stepDx, stepDz) : Math.atan2(targetPt.fwdX, targetPt.fwdZ);
      let yawDiff = targetYaw - v.yaw;
      while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
      while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
      v.yaw += yawDiff * (1 - Math.exp(-9.5 * dt));

      // Motorcycle lean slightly into curves
      const targetLean = v.kind === 'moto' ? THREE.MathUtils.clamp(-yawDiff * 0.65, -0.28, 0.28) : 0;
      v.leanAngle = THREE.MathUtils.damp(v.leanAngle, targetLean, 8, dt);

      const activeIndicator =
        v.overtakeTimer > 0 ? -1 : v.progress < 0.25 ? v.turnIndicator : Math.abs(yawDiff) > 0.25 ? (yawDiff > 0 ? -1 : 1) : 0;

      v.mesh.visible = distPlayer < VISUAL_DIST;
      if (v.mesh.visible) {
        v.mesh.position.set(v.x, targetPt.y + (v.asset ? 0 : 0.45), v.z);
        v.mesh.rotation.set(pitch, v.yaw, v.leanAngle, 'YXZ');
        v.headMat.emissiveIntensity = 0.2 + nightFactor * 2.2;
        if (v.asset) {
          v.asset.update(distPlayer, nightFactor, v.tailMat.emissiveIntensity > 1, false, activeIndicator, this.elapsed, v.asset.emergency);
          const steerCount = v.asset.wheels.length === 4 ? 2 : 1;
          for (const [i, wheel] of v.asset.wheels.entries()) {
            const rad = v.asset.wheelRadii[i] ?? 0.34;
            wheel.rotation.x += (v.speed * dt) / rad;
            if (i < steerCount) wheel.rotation.y = THREE.MathUtils.clamp(yawDiff, -0.45, 0.45);
          }
        }
      }
      if (isFullDetail) {
        v.body.position.set(v.x, targetPt.y + 0.75, v.z);
        v.body.quaternion.setFromEuler(pitch, v.yaw, 0, 'YXZ');
        v.body.aabbNeedsUpdate = true;
      }

      if (distPlayer > RECYCLE_DIST) {
        for (let attempt = 0; attempt < 16; attempt++) {
          const near = this.pickNodeNear(playerPos.x, playerPos.z, 130, 320);
          if (!near) continue;
          const pick = this.pickValidEdge(near, v.kind);
          if (!pick) continue;
          const pt = this.computeWorldPoint(near, pick.next, pick.edge, 0.15, this.computeLaneOffset(v, pick.edge));
          if (!this.isSafeRoadPosition(pt.x, pt.z, 1.4, 24)) continue;
          if (this.traffic.some((other) => other !== v && Math.hypot(other.x - pt.x, other.z - pt.z) < 12)) continue;

          v.fromNode = near;
          v.toNode = pick.next;
          v.curEdge = pick.edge;
          v.prevKey = near.key;
          v.progress = 0.15;
          v.enterX = pt.x;
          v.enterZ = pt.z;
          v.enterBlendDist = 0;
          v.x = pt.x;
          v.z = pt.z;
          v.yaw = Math.atan2(pt.fwdX, pt.fwdZ);
          break;
        }
      }
    }
    this.nearbyCount = nearTraffic;

    for (const pk of this.parked) {
      const d = Math.hypot(pk.x - playerPos.x, pk.z - playerPos.z);
      pk.mesh.visible = d < 220;
      if (pk.mesh.visible) {
        pk.asset.update(d, nightFactor * 0.2, false, false, 0, this.elapsed, false);
      }
    }
  }

  private advanceNode(agent: AiVehicle): void {
    agent.enterX = agent.x;
    agent.enterZ = agent.z;

    const current = agent.toNode;
    const graph = this.mapLoader.getGraph();
    const oldDx = current.x - agent.fromNode.x;
    const oldDz = current.z - agent.fromNode.z;
    const oldLen = Math.max(0.1, Math.hypot(oldDx, oldDz));
    const oldUx = oldDx / oldLen;
    const oldUz = oldDz / oldLen;

    const candidates: Array<{ edge: RoadEdge; next: RoadNode; cosTurn: number; sinTurn: number; weight: number }> = [];
    for (const e of current.edges) {
      if (!isTrafficRoadEdge(e)) continue;
      if (e.to === agent.prevKey) continue;
      const next = graph.get(e.to);
      if (!next || isRestrictedAirsideOrRailZone(next.x, next.z)) continue;
      // Enforce elevation/layer continuity on bridges and underbridges
      if (Math.abs(next.y - current.y) > 2.4) continue;
      if (e.bridge !== agent.curEdge.bridge && Math.abs(next.y - current.y) < 0.1 && e.layer !== agent.curEdge.layer) continue;

      const ndx = next.x - current.x;
      const ndz = next.z - current.z;
      const nLen = Math.max(0.1, Math.hypot(ndx, ndz));
      const cosTurn = (oldUx * ndx + oldUz * ndz) / nLen;
      const sinTurn = (oldUx * ndz - oldUz * ndx) / nLen;
      // Disallow unrealistic > 123 deg U-turns in normal junction scoring
      if (cosTurn < -0.55) continue;

      let w = cosTurn > 0.72 ? 3.2 : cosTurn > 0.15 ? 1.5 : 0.7;
      if (agent.kind === 'bus' && e.width < 6.5) w *= 0.15;
      if (e.roadName && e.roadName === agent.curEdge.roadName) w *= 1.8;
      candidates.push({ edge: e, next, cosTurn, sinTurn, weight: w });
    }

    // Dead-end turnaround fallback ONLY if zero valid forward/turning traffic edges exist
    let chosen = candidates.length > 0 ? candidates[0] : null;
    if (candidates.length > 1) {
      let totalW = 0;
      for (const c of candidates) totalW += c.weight;
      let r = Math.random() * totalW;
      for (const c of candidates) {
        r -= c.weight;
        if (r <= 0) {
          chosen = c;
          break;
        }
      }
    } else if (!chosen) {
      for (const e of current.edges) {
        if (!isTrafficRoadEdge(e)) continue;
        const next = graph.get(e.to);
        if (!next) continue;
        chosen = { edge: e, next, cosTurn: -1, sinTurn: 0, weight: 1 };
        break;
      }
    }

    if (!chosen) {
      agent.progress = 0;
      return;
    }

    agent.turnIndicator = chosen.sinTurn > 0.35 ? -1 : chosen.sinTurn < -0.35 ? 1 : 0;
    const segLen = Math.max(1, Math.hypot(chosen.next.x - current.x, chosen.next.z - current.z));
    agent.enterBlendDist = Math.min(6.8, segLen * 0.42);
    agent.curEdge = chosen.edge;
    agent.prevKey = agent.fromNode.key;
    agent.fromNode = current;
    agent.toNode = chosen.next;
    agent.progress = 0;
  }

  private pickRandomNode(): RoadNode | null {
    if (this.nodesList.length === 0) return null;
    for (let i = 0; i < 8; i++) {
      const n = this.nodesList[Math.floor(Math.random() * this.nodesList.length)];
      if (!isRestrictedAirsideOrRailZone(n.x, n.z)) return n;
    }
    return this.nodesList[Math.floor(Math.random() * this.nodesList.length)];
  }

  private pickNodeNear(x: number, z: number, minR: number, maxR: number): RoadNode | null {
    const candidates = this.mapLoader.getGraphNodesInRadius(x, z, maxR);
    if (candidates.length === 0) return null;
    const minSq = minR * minR;
    let count = 0;
    let chosen: RoadNode | null = null;
    for (const n of candidates) {
      if (isRestrictedAirsideOrRailZone(n.x, n.z)) continue;
      if (!n.edges.some((e) => isTrafficRoadEdge(e))) continue;
      const dSq = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
      if (dSq < minSq) continue;
      count++;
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

    if (kind === 'moto') {
      const body = new THREE.Mesh(assets.moto.body, bodyMat);
      body.castShadow = true;
      const wheels = new THREE.Mesh(assets.moto.wheels, this.wheelMat);
      const hl = new THREE.Mesh(assets.moto.head, headMat);
      const tl = new THREE.Mesh(assets.moto.tail, tailMat);
      group.add(body, wheels, hl, tl);
      return { group, headMat, tailMat, halfExtents: new CANNON.Vec3(0.38, 0.52, 0.95) };
    }

    const carMesh = new THREE.Mesh(assets.car.body, bodyMat);
    carMesh.castShadow = true;
    const top = new THREE.Mesh(assets.car.glass, this.aiGlassMat);
    const hl = new THREE.Mesh(assets.car.head, headMat);
    const tl = new THREE.Mesh(assets.car.tail, tailMat);
    group.add(carMesh, top, hl, tl);
    return { group, headMat, tailMat, halfExtents: new CANNON.Vec3(0.88, 0.62, 1.95) };
  }
}
