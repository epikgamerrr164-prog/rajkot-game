import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { MapLoader, RoadNode } from '../world/MapLoader';
import type { CityShop } from '../world/ShopSystem';
import type { SoundEngine } from '../audio/SoundEngine';
import { isRestrictedAirsideOrRailZone } from '../world/InfrastructureBuilder';
import type { FenceColliderIndex } from '../world/RaceCourseBuilder';

export type NpcRole = 'commuter' | 'shopper' | 'walker' | 'bus_waiter' | 'shopkeeper' | 'vendor' | 'worker';
export type NpcAnimState = 'idle' | 'idleFolded' | 'walk' | 'jog' | 'sit' | 'talk' | 'wave' | 'work';

export interface BusStopPoint {
  name: string;
  x: number;
  z: number;
  heading: number;
}

export interface VehicleObstacle {
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  radius: number;
}

export interface NpcInteractPrompt {
  id: number;
  name: string;
  roleLabel: string;
  x: number;
  z: number;
}

interface SignalQuery {
  phaseAt(nodeKey: string, fwdX: number, fwdZ: number): 'green' | 'amber' | 'red';
}

interface Palette {
  shirt: number;
  pants: number;
  skin: number;
  hair: number;
  shoes: number;
}

interface RigTemplate {
  scene: THREE.Group;
  clips: Map<string, THREE.AnimationClip>;
}

interface NpcAgent {
  id: number;
  name: string;
  role: NpcRole;
  female: boolean;
  paletteIdx: number;
  anchorGroup: THREE.Group;
  lodMesh: THREE.Group;
  rigGroup: THREE.Group | null;
  mixer: THREE.AnimationMixer | null;
  actions: Map<NpcAnimState, THREE.AnimationAction>;
  activeState: NpcAnimState;
  headAttach?: THREE.Object3D;
  fromNode: RoadNode;
  toNode: RoadNode;
  prevKey: string;
  progress: number;
  baseSpeed: number;
  sideOffset: number;
  stationed?: { x: number; z: number; yaw: number; sitY?: number; state: NpcAnimState; benchGroup?: THREE.Object3D };
  x: number;
  z: number;
  yaw: number;
  dodgeTimer: number;
  dodgeDirX: number;
  dodgeDirZ: number;
  greetTimer: number;
  waitAtCrosswalk: boolean;
  cachedBuildings: [number, number, number, number][];
  buildingCacheTimer: number;
  walkPhase: number;
  lodLeftLeg: THREE.Object3D;
  lodRightLeg: THREE.Object3D;
  lastSafeX?: number;
  lastSafeZ?: number;
}

const MALE_NAMES = ['Aarav', 'Rohan', 'Kiran', 'Bhavesh', 'Harsh', 'Pratik', 'Jayesh', 'Mahesh', 'Dev', 'Nikhil', 'Sagar', 'Tushar'];
const FEMALE_NAMES = ['Priya', 'Meera', 'Kavita', 'Neha', 'Hetal', 'Pooja', 'Anjali', 'Riddhi', 'Minal', 'Komal', 'Shruti', 'Payal'];

const SKIN_TONES = [0xc88a58, 0xb87544, 0xd49b6c, 0x9c5e34, 0xae6c3e];
const HAIR_TONES = [0x141418, 0x241a15, 0x1b191d, 0x4b5563];
const MALE_SHIRTS = [0xf8fafc, 0x0284c7, 0xd97706, 0x059669, 0x3b82f6, 0xe11d48, 0x7c3aed, 0x475569];
const FEMALE_KURTIS = [0xe11d48, 0xf59e0b, 0x0d9488, 0x9333ea, 0xec4899, 0x2563eb, 0x16a34a, 0xf97316];
const PANTS_TONES = [0x1e293b, 0x334155, 0x292524, 0x1e3a5f, 0x44403c];

// Shared low-poly LOD proxy geometries (used beyond 58 m or when skeletal mixer budget is full)
interface ProxyGeos {
  torso: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  leg: THREE.BufferGeometry;
}
let proxyGeos: ProxyGeos | null = null;
function getProxyGeos(): ProxyGeos {
  if (proxyGeos) return proxyGeos;
  proxyGeos = {
    torso: new THREE.CapsuleGeometry(0.19, 0.42, 3, 6),
    head: new THREE.SphereGeometry(0.145, 8, 6),
    leg: new THREE.CapsuleGeometry(0.075, 0.48, 3, 5),
  };
  return proxyGeos;
}

/** Derive Talk_Loop, Wave_Greet and Work_Loop from Quaternius Idle_Loop at runtime. */
function makeGestureClip(
  idle: THREE.AnimationClip,
  name: string,
  duration: number,
  kind: 'talk' | 'wave' | 'work'
): THREE.AnimationClip {
  const clip = idle.clone();
  clip.name = name;
  clip.duration = duration;
  for (const track of clip.tracks) {
    track.scale(duration / Math.max(0.01, idle.duration));
    const m = /^(upperarm_r|lowerarm_r|upperarm_l|lowerarm_l|Head|spine_02)\.quaternion$/.exec(track.name);
    if (!m) continue;
    const bone = m[1];
    const rest = new THREE.Quaternion().fromArray(track.values);
    const steps = 16;
    const vals: number[] = [];
    for (let i = 0; i <= steps; i++) {
      const p = (i / steps) * Math.PI * 2;
      let rx = 0, ry = 0, rz = 0;
      if (kind === 'talk') {
        if (bone === 'upperarm_r') { rx = -0.35 + Math.sin(p) * 0.18; rz = 0.18; }
        else if (bone === 'lowerarm_r') { rx = -0.75 + Math.cos(p * 2) * 0.22; }
        else if (bone === 'upperarm_l') { rx = -0.22 - Math.sin(p) * 0.12; rz = -0.14; }
        else if (bone === 'lowerarm_l') { rx = -0.52 + Math.sin(p) * 0.16; }
        else if (bone === 'Head') { rx = Math.sin(p * 2) * 0.08; ry = Math.cos(p) * 0.12; }
      } else if (kind === 'wave') {
        if (bone === 'upperarm_r') { rx = -1.35; rz = 0.55 + Math.sin(p * 2) * 0.24; }
        else if (bone === 'lowerarm_r') { rx = -0.45 + Math.sin(p * 2) * 0.28; }
        else if (bone === 'Head') { rx = -0.06; ry = Math.sin(p) * 0.1; }
      } else {
        // work
        if (bone === 'spine_02') { rx = 0.18 + Math.sin(p) * 0.08; }
        else if (bone === 'upperarm_r') { rx = -0.58 + Math.sin(p * 2) * 0.28; }
        else if (bone === 'lowerarm_r') { rx = -0.72 + Math.cos(p * 2) * 0.26; }
        else if (bone === 'upperarm_l') { rx = -0.48 - Math.sin(p) * 0.16; }
      }
      const q = rest.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)));
      vals.push(...q.toArray());
    }
    track.times = Float32Array.from({ length: steps + 1 }, (_, i) => (i * duration) / steps);
    track.values = Float32Array.from(vals);
  }
  return clip;
}

export class PedestrianManager {
  private readonly scene: THREE.Scene;
  private readonly mapLoader: MapLoader;
  private readonly sound?: SoundEngine;

  private readonly npcs: NpcAgent[] = [];
  private readonly busStops: BusStopPoint[] = [];
  private readonly vendorSpots: { x: number; z: number; name: string }[] = [];
  private readonly sharedMats = new Map<string, THREE.MeshStandardMaterial>();
  private readonly rigPool: { male: THREE.Group; female: THREE.Group; clips: Map<string, THREE.AnimationClip> } | null = null;
  private templates: { male: RigTemplate; female: RigTemplate } | null = null;
  private loadingStarted = false;

  private nodesList: RoadNode[] = [];
  private baseTargetCount = 46;
  private densityMultiplier = 1.0;
  private maxRiggedMixers = 16;
  private nextNpcId = 1;
  private initialized = false;
  private crowdAudioCooldown = 0;
  private footstepsCooldown = 0;
  private fenceColliders: FenceColliderIndex | null = null;

  // Shared props for bus shelters, roadside stalls, and construction cones
  private readonly activityGroup = new THREE.Group();

  constructor(scene: THREE.Scene, mapLoader: MapLoader, sound?: SoundEngine) {
    this.scene = scene;
    this.mapLoader = mapLoader;
    this.sound = sound;
    this.activityGroup.name = 'RajkotCityActivity';
    this.scene.add(this.activityGroup);
    void this.rigPool;
  }

  public setLimits(baseCount: number, maxMixers: number): void {
    this.baseTargetCount = baseCount;
    this.maxRiggedMixers = maxMixers;
  }

  public setDensityMultiplier(mult: number): void {
    this.densityMultiplier = THREE.MathUtils.clamp(mult, 0.25, 1.5);
  }

  public setFenceColliders(idx: FenceColliderIndex): void {
    this.fenceColliders = idx;
  }

  public getDensityMultiplier(): number {
    return this.densityMultiplier;
  }

  public getBusStops(): BusStopPoint[] {
    return this.busStops;
  }

  public getVendorSpots(): { x: number; z: number; name: string }[] {
    return this.vendorSpots;
  }

  public getActiveCount(): number {
    let n = 0;
    for (const a of this.npcs) if (a.anchorGroup.visible) n++;
    return n;
  }

  public getRiggedActiveCount(): number {
    let n = 0;
    for (const a of this.npcs) if (a.anchorGroup.visible && a.rigGroup?.visible) n++;
    return n;
  }

  public getConstructionZones(): { x: number; z: number }[] {
    return this.npcs
      .filter((n) => n.role === 'worker' && n.stationed)
      .map((n) => ({ x: n.x, z: n.z }));
  }

  public getPedestriansSnapshot(): { x: number; z: number; visible: boolean; dodging: boolean }[] {
    return this.npcs.map((n) => ({
      x: n.x,
      z: n.z,
      visible: n.anchorGroup.visible,
      dodging: n.dodgeTimer > 0,
    }));
  }

  public async preloadRigAssets(): Promise<void> {
    if (this.loadingStarted) return;
    this.loadingStarted = true;
    const loader = new GLTFLoader();
    try {
      const [maleGltf, femaleGltf] = await Promise.all([
        loader.loadAsync('/models/character/npc_male.glb'),
        loader.loadAsync('/models/character/npc_female.glb'),
      ]);
      const buildClips = (anims: THREE.AnimationClip[]) => {
        const m = new Map<string, THREE.AnimationClip>();
        for (const c of anims) m.set(c.name, c);
        const idle = m.get('Idle_Loop') ?? anims[0];
        if (idle) {
          m.set('Talk_Loop', makeGestureClip(idle, 'Talk_Loop', 2.2, 'talk'));
          m.set('Wave_Greet', makeGestureClip(idle, 'Wave_Greet', 1.4, 'wave'));
          m.set('Work_Loop', makeGestureClip(idle, 'Work_Loop', 1.6, 'work'));
        }
        return m;
      };
      this.templates = {
        male: { scene: maleGltf.scene, clips: buildClips(maleGltf.animations) },
        female: { scene: femaleGltf.scene, clips: buildClips(femaleGltf.animations) },
      };
      // Attach rigged meshes cleanly onto existing nearby/all pooled agents
      for (const npc of this.npcs) {
        this.attachRigToNpc(npc);
      }
    } catch (err) {
      console.warn('NPC rigged GLBs failed to load, using proxy capsules:', err);
    }
  }

  public initCityActivity(shops: CityShop[]): void {
    this.nodesList = Array.from(this.mapLoader.getGraph().values()).filter((n) => n.edges.length > 0);
    if (this.initialized || this.nodesList.length < 20) return;
    this.initialized = true;

    // 1. Bus Stops along Race Course Ring Rd & Yagnik Rd + Jubilee / Kalawad
    const busStopSeeds: { name: string; x: number; z: number }[] = [
      { name: 'Race Course Garden Stop', x: -20, z: -325 },
      { name: 'Ring Road Circle Stop', x: 110, z: -210 },
      { name: 'Yagnik Road Market Stop', x: 245, z: 185 },
      { name: 'Kalawad Road Corner Stop', x: -390, z: 95 },
    ];
    for (const seed of busStopSeeds) {
      const road = this.mapLoader.findNearestRoadInfo(seed.x, seed.z, true);
      const sx = road.x + Math.cos(road.heading) * 6.0;
      const sz = road.z - Math.sin(road.heading) * 6.0;
      this.busStops.push({ name: seed.name, x: sx, z: sz, heading: road.heading });
      const benchSpot = this.buildBusShelter(sx, sz, road.heading, seed.name);
      // Spawn 2 waiting passengers per bus stop (one sitting, one standing!)
      this.spawnStationedNpc('bus_waiter', benchSpot.sitX, benchSpot.sitZ, benchSpot.yaw, 'sit', 0.30);
      this.spawnStationedNpc('bus_waiter', sx + Math.sin(road.heading) * 1.4, sz + Math.cos(road.heading) * 1.4, benchSpot.yaw, 'idleFolded');
    }

    // 2. Shopkeepers standing next to every active CityShop kiosk
    for (const s of shops) {
      const kx = s.x + (s.ringMesh.position.x - s.x) * 0.45;
      const kz = s.z + (s.ringMesh.position.z - s.z) * 0.45;
      const yaw = Math.atan2(s.ringMesh.position.x - s.x, s.ringMesh.position.z - s.z);
      this.spawnStationedNpc('shopkeeper', kx, kz, yaw, 'idleFolded');
      this.vendorSpots.push({ x: s.x, z: s.z, name: s.name });
    }

    // 3. Roadside Vendors / Carts in busy commercial corridors (Race Course + Yagnik)
    const vendorSpecs = [
      { name: 'Babu Bhai Chai Cart', color: 0xea580c, x: -45, z: -340 },
      { name: 'Kathiyawad Fruit Thela', color: 0x16a34a, x: 45, z: -275 },
      { name: 'Ganthiya Corner Stall', color: 0xeab308, x: 185, z: -90 },
      { name: 'Yagnik Fresh Juice Cart', color: 0x0ea5e9, x: 260, z: 120 },
      { name: 'Limbu Pani Corner', color: 0x84cc16, x: -240, z: -120 },
    ];
    for (const vs of vendorSpecs) {
      const road = this.mapLoader.findNearestRoadInfo(vs.x, vs.z, false);
      const vx = road.x - Math.cos(road.heading) * 5.6;
      const vz = road.z + Math.sin(road.heading) * 5.6;
      const faceYaw = road.heading + Math.PI * 0.5;
      this.buildVendorCart(vx, vz, faceYaw, vs.color, vs.name);
      this.vendorSpots.push({ x: vx, z: vz, name: vs.name });
      this.spawnStationedNpc('vendor', vx - Math.sin(faceYaw) * 0.7, vz - Math.cos(faceYaw) * 0.7, faceYaw, 'talk');
      // Add a browsing shopper chatting nearby
      this.spawnStationedNpc('shopper', vx + Math.sin(faceYaw) * 1.4, vz + Math.cos(faceYaw) * 1.4, faceYaw + Math.PI, 'talk');
    }

    // 4. Road Maintenance / Construction Crews
    const workZones = [
      { x: 12, z: -290 },
      { x: 195, z: 25 },
    ];
    for (const wz of workZones) {
      const road = this.mapLoader.findNearestRoadInfo(wz.x, wz.z, true);
      const cx = road.x + Math.cos(road.heading) * 5.2;
      const cz = road.z - Math.sin(road.heading) * 5.2;
      this.buildConstructionZone(cx, cz, road.heading);
      this.spawnStationedNpc('worker', cx, cz, road.heading, 'work');
      this.spawnStationedNpc('worker', cx + Math.sin(road.heading) * 2.2, cz + Math.cos(road.heading) * 2.2, road.heading + Math.PI * 0.7, 'talk');
    }

    // 5. Dynamic roaming footpath pool (~78 NPCs biased toward Race Course & Yagnik Rd initially)
    for (let i = 0; i < 78; i++) {
      const start =
        i < 10
          ? (this.pickNodeNear(-145, -520, 8, 220) ?? this.pickNodeNear(-20, -330, 12, 165) ?? this.pickRandomNode())
          : i < 24
            ? (this.pickNodeNear(-20, -330, 12, 165) ?? this.pickNodeNear(210, 140, 15, 220) ?? this.pickRandomNode())
            : this.pickRandomNode();
      if (!start || start.edges.length === 0) continue;
      const edge = start.edges[Math.floor(Math.random() * start.edges.length)];
      const next = this.mapLoader.getGraph().get(edge.to);
      if (!next) continue;
      const role: NpcRole = i % 5 === 0 || i < 10 ? 'walker' : i % 3 === 0 ? 'shopper' : 'commuter';
      this.spawnRoamingNpc(role, start, next, edge.width);
    }

    void this.preloadRigAssets();
  }

  private getSharedMat(key: string, colorHex: number, roughness = 0.78): THREE.MeshStandardMaterial {
    const k = `${key}_${colorHex}_${roughness}`;
    let mat = this.sharedMats.get(k);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ color: colorHex, roughness });
      this.sharedMats.set(k, mat);
    }
    return mat;
  }

  private pickPalette(role: NpcRole, female: boolean, idx: number): Palette {
    const skin = SKIN_TONES[idx % SKIN_TONES.length];
    const hair = HAIR_TONES[idx % HAIR_TONES.length];
    let shirt = female
      ? FEMALE_KURTIS[idx % FEMALE_KURTIS.length]
      : MALE_SHIRTS[idx % MALE_SHIRTS.length];
    if (role === 'worker') shirt = 0xf97316; // bright construction safety vest orange
    else if (role === 'shopkeeper') shirt = 0xf8fafc;
    const pants = PANTS_TONES[idx % PANTS_TONES.length];
    return { shirt, pants, skin, hair, shoes: 0x1e293b };
  }

  private createLodProxy(role: NpcRole, female: boolean, pal: Palette): {
    group: THREE.Group;
    leftLeg: THREE.Object3D;
    rightLeg: THREE.Object3D;
  } {
    const g = new THREE.Group();
    const geos = getProxyGeos();
    const shirtMat = this.getSharedMat('shirt', pal.shirt, 0.8);
    const pantsMat = this.getSharedMat('pants', pal.pants, 0.85);
    const skinMat = this.getSharedMat('skin', pal.skin, 0.72);
    const hairMat = this.getSharedMat('hair', role === 'worker' ? 0xfacc15 : pal.hair, 0.65);

    const torso = new THREE.Mesh(geos.torso, shirtMat);
    torso.position.y = 1.04;
    torso.scale.set(female ? 0.88 : 1.0, 1.0, 0.72);
    const head = new THREE.Mesh(geos.head, skinMat);
    head.position.y = 1.52;
    const cap = new THREE.Mesh(geos.head, hairMat);
    cap.position.y = 1.56;
    cap.scale.set(1.06, 0.85, 1.06);

    const mkLeg = (x: number) => {
      const piv = new THREE.Group();
      piv.position.set(x, 0.74, 0);
      const m = new THREE.Mesh(geos.leg, pantsMat);
      m.position.y = -0.34;
      piv.add(m);
      g.add(piv);
      return piv;
    };
    const leftLeg = mkLeg(-0.1);
    const rightLeg = mkLeg(0.1);
    g.add(torso, head, cap);
    if (female) g.scale.setScalar(0.95);
    return { group: g, leftLeg, rightLeg };
  }

  private attachRigToNpc(npc: NpcAgent): void {
    if (!this.templates || npc.rigGroup) return;
    const tpl = npc.female ? this.templates.female : this.templates.male;
    const model = cloneSkinned(tpl.scene) as THREE.Group;
    const pal = this.pickPalette(npc.role, npc.female, npc.paletteIdx);

    const shirtMat = this.getSharedMat('rig_shirt', pal.shirt, 0.8);
    const pantsMat = this.getSharedMat('rig_pants', pal.pants, 0.85);
    const skinMat = this.getSharedMat('rig_skin', pal.skin, 0.72);
    const hairMat = this.getSharedMat('rig_hair', pal.hair, 0.7);
    const shoeMat = this.getSharedMat('rig_shoe', pal.shoes, 0.8);

    model.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const next = mats.map((m) => {
        if (!m) return m;
        if (m.name === 'MAT_Shirt') return shirtMat;
        if (m.name === 'MAT_Pants') return pantsMat;
        if (m.name === 'MAT_Skin') return skinMat;
        if (m.name === 'MAT_Hair') return hairMat;
        if (m.name === 'MAT_Shoes' || m.name === 'MAT_Soles') return shoeMat;
        return m;
      });
      mesh.material = Array.isArray(mesh.material) ? next : next[0];
    });

    // Attach yellow construction helmet onto Head bone for road workers
    if (npc.role === 'worker') {
      const headBone = model.getObjectByName('Head');
      if (headBone) {
        const helmet = new THREE.Mesh(
          new THREE.SphereGeometry(0.158, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56),
          this.getSharedMat('helmet', 0xfacc15, 0.32)
        );
        helmet.position.set(0, 0.09, 0.005);
        headBone.add(helmet);
      }
    }

    const mixer = new THREE.AnimationMixer(model);
    const clipMap: Record<NpcAnimState, string> = {
      idle: 'Idle_Loop',
      idleFolded: 'Idle_FoldArms_Loop',
      walk: 'Walk_Loop',
      jog: 'Jog_Fwd_Loop',
      sit: 'Sitting_Idle_Loop',
      talk: 'Talk_Loop',
      wave: 'Wave_Greet',
      work: 'Work_Loop',
    };
    for (const [st, cname] of Object.entries(clipMap) as [NpcAnimState, string][]) {
      const clip = tpl.clips.get(cname);
      if (!clip) continue;
      const act = mixer.clipAction(clip);
      act.enabled = true;
      npc.actions.set(st, act);
    }

    npc.rigGroup = model;
    npc.mixer = mixer;
    model.visible = false;
    npc.anchorGroup.add(model);

    const startState = npc.stationed?.state ?? 'walk';
    this.setNpcAnim(npc, startState, true);
    mixer.update(Math.random() * 1.2);
  }

  private setNpcAnim(npc: NpcAgent, state: NpcAnimState, force = false): void {
    if (!force && npc.activeState === state) return;
    const prev = npc.actions.get(npc.activeState);
    const next = npc.actions.get(state) ?? npc.actions.get('idle');
    npc.activeState = state;
    if (!next) return;
    if (prev && prev !== next) prev.fadeOut(0.18);
    next.reset();
    next.setEffectiveTimeScale(state === 'walk' ? Math.max(0.75, npc.baseSpeed / 1.45) : 1);
    next.setEffectiveWeight(1);
    next.fadeIn(0.18).play();
  }

  private spawnStationedNpc(
    role: NpcRole,
    x: number,
    z: number,
    yaw: number,
    state: NpcAnimState,
    sitY = 0
  ): void {
    const id = this.nextNpcId++;
    const female = id % 2 === 0 && role !== 'worker';
    const pal = this.pickPalette(role, female, id);
    const anchorGroup = new THREE.Group();
    const { group: lodMesh, leftLeg, rightLeg } = this.createLodProxy(role, female, pal);
    anchorGroup.add(lodMesh);
    anchorGroup.position.set(x, sitY, z);
    anchorGroup.rotation.y = yaw;
    this.scene.add(anchorGroup);

    const dummyNode = this.nodesList[0];
    this.npcs.push({
      id,
      name: (female ? FEMALE_NAMES : MALE_NAMES)[id % 12],
      role,
      female,
      paletteIdx: id,
      anchorGroup,
      lodMesh,
      rigGroup: null,
      mixer: null,
      actions: new Map(),
      activeState: state,
      fromNode: dummyNode,
      toNode: dummyNode,
      prevKey: dummyNode.key,
      progress: 0,
      baseSpeed: 0,
      sideOffset: 0,
      stationed: { x, z, yaw, sitY, state },
      x,
      z,
      yaw,
      dodgeTimer: 0,
      dodgeDirX: 0,
      dodgeDirZ: 0,
      greetTimer: 0,
      waitAtCrosswalk: false,
      cachedBuildings: [],
      buildingCacheTimer: 0,
      walkPhase: Math.random() * 6,
      lodLeftLeg: leftLeg,
      lodRightLeg: rightLeg,
    });
  }

  private spawnRoamingNpc(role: NpcRole, start: RoadNode, next: RoadNode, roadWidth: number): void {
    const id = this.nextNpcId++;
    const female = id % 2 === 1;
    const pal = this.pickPalette(role, female, id);
    const anchorGroup = new THREE.Group();
    const { group: lodMesh, leftLeg, rightLeg } = this.createLodProxy(role, female, pal);
    anchorGroup.add(lodMesh);
    this.scene.add(anchorGroup);

    const side = id % 2 === 0 ? 1 : -1;
    const sideOffset = side * (Math.max(6, roadWidth) * 0.5 + 1.05 + (id % 3) * 0.35);

    this.npcs.push({
      id,
      name: (female ? FEMALE_NAMES : MALE_NAMES)[id % 12],
      role,
      female,
      paletteIdx: id,
      anchorGroup,
      lodMesh,
      rigGroup: null,
      mixer: null,
      actions: new Map(),
      activeState: 'walk',
      fromNode: start,
      toNode: next,
      prevKey: start.key,
      progress: Math.random(),
      baseSpeed: role === 'walker' ? 1.75 : 1.25 + (id % 5) * 0.14,
      sideOffset,
      x: start.x,
      z: start.z,
      yaw: 0,
      dodgeTimer: 0,
      dodgeDirX: 0,
      dodgeDirZ: 0,
      greetTimer: 0,
      waitAtCrosswalk: false,
      cachedBuildings: [],
      buildingCacheTimer: Math.random() * 0.35,
      walkPhase: Math.random() * Math.PI * 2,
      lodLeftLeg: leftLeg,
      lodRightLeg: rightLeg,
    });
  }

  private buildBusShelter(x: number, z: number, heading: number, title: string) {
    const shelter = new THREE.Group();
    shelter.position.set(x, 0, z);
    shelter.rotation.y = heading;

    const metalMat = this.getSharedMat('shelter_metal', 0x1e293b, 0.5);
    const roofMat = this.getSharedMat('shelter_roof', 0xb91c1c, 0.55);
    const benchMat = this.getSharedMat('bench_wood', 0x78350f, 0.82);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.12, 3.6), roofMat);
    roof.position.set(0, 2.35, 0);
    roof.castShadow = true;
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.2, 3.4), metalMat);
    back.position.set(0.62, 1.15, 0);
    const p1 = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.35, 6), metalMat);
    p1.position.set(-0.6, 1.17, -1.6);
    const p2 = p1.clone();
    p2.position.set(-0.6, 1.17, 1.6);
    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.1, 2.3), benchMat);
    bench.position.set(0.15, 0.48, 0);
    bench.castShadow = true;

    const c = document.createElement('canvas');
    c.width = 256; c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0f172a'; ctx.fillRect(0, 0, 256, 64);
    ctx.fillStyle = '#fde047'; ctx.font = 'bold 20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('RAJKOT CITY BUS', 128, 28);
    ctx.fillStyle = '#f8fafc'; ctx.font = '15px sans-serif';
    ctx.fillText(title, 128, 50, 240);
    const stex = new THREE.CanvasTexture(c);
    stex.colorSpace = THREE.SRGBColorSpace;
    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 0.5),
      new THREE.MeshBasicMaterial({ map: stex })
    );
    sign.position.set(-0.76, 2.15, 0);
    sign.rotation.y = -Math.PI / 2;

    shelter.add(roof, back, p1, p2, bench, sign);
    this.activityGroup.add(shelter);

    // Compute world spot for seated waiting passenger facing the road (-X local)
    const sitLocal = new THREE.Vector3(0.05, 0, 0.55).applyAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    return {
      sitX: x + sitLocal.x,
      sitZ: z + sitLocal.z,
      yaw: heading - Math.PI * 0.5,
    };
  }

  private buildVendorCart(x: number, z: number, yaw: number, accent: number, _label: string): void {
    const cart = new THREE.Group();
    cart.position.set(x, 0, z);
    cart.rotation.y = yaw;
    const wood = this.getSharedMat('cart_wood', 0x92400e, 0.85);
    const cloth = this.getSharedMat('cart_canopy', accent, 0.72);
    const steel = this.getSharedMat('cart_steel', 0xcbd5e1, 0.35);

    const base = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.85, 0.95), wood);
    base.position.set(0, 0.55, 0);
    base.castShadow = true;
    const topTray = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 1.05), steel);
    topTray.position.set(0, 1.0, 0);
    const canopy = new THREE.Mesh(new THREE.ConeGeometry(1.35, 0.55, 4), cloth);
    canopy.rotation.y = Math.PI / 4;
    canopy.position.set(0, 2.32, 0);
    canopy.castShadow = true;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 1.3, 6), steel);
    pole.position.set(-0.72, 1.65, 0.35);
    const pole2 = pole.clone();
    pole2.position.set(0.72, 1.65, 0.35);
    cart.add(base, topTray, canopy, pole, pole2);
    this.activityGroup.add(cart);
  }

  private buildConstructionZone(x: number, z: number, heading: number): void {
    const zone = new THREE.Group();
    zone.position.set(x, 0, z);
    zone.rotation.y = heading;
    const coneMat = this.getSharedMat('cone_orange', 0xf97316, 0.5);
    const barrierMat = this.getSharedMat('barrier_yellow', 0xfacc15, 0.65);

    const barrier = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.9, 2.4), barrierMat);
    barrier.position.set(-0.9, 0.45, 0);
    barrier.castShadow = true;
    zone.add(barrier);
    for (const cz of [-1.4, 0, 1.4]) {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.55, 8), coneMat);
      cone.position.set(-1.3, 0.275, cz);
      zone.add(cone);
    }
    this.activityGroup.add(zone);
  }

  public notifyPlayerHorn(x: number, z: number): void {
    for (const npc of this.npcs) {
      if (!npc.anchorGroup.visible || npc.stationed) continue;
      const dx = npc.x - x;
      const dz = npc.z - z;
      const d = Math.hypot(dx, dz);
      if (d < 17 && d > 0.2) {
        npc.dodgeTimer = 1.6;
        npc.dodgeDirX = dx / d;
        npc.dodgeDirZ = dz / d;
      }
    }
  }

  public getInteractableNear(playerPos: THREE.Vector3): NpcInteractPrompt | null {
    let best: NpcAgent | null = null;
    let bestD = 4.2;
    for (const npc of this.npcs) {
      if (!npc.anchorGroup.visible) continue;
      const d = Math.hypot(npc.x - playerPos.x, npc.z - playerPos.z);
      if (d < bestD) {
        bestD = d;
        best = npc;
      }
    }
    if (!best) return null;
    const labels: Record<NpcRole, string> = {
      commuter: 'Commuter',
      shopper: 'Shopper',
      walker: 'Morning Walker',
      bus_waiter: 'Bus Passenger',
      shopkeeper: 'Shopkeeper',
      vendor: 'Street Vendor',
      worker: 'Road Crew',
    };
    return {
      id: best.id,
      name: best.name,
      roleLabel: labels[best.role],
      x: best.x,
      z: best.z,
    };
  }

  public greetNearbyNpc(
    playerPos: THREE.Vector3,
    timeHours: number,
    rainIntensity: number
  ): { npcName: string; line: string } | null {
    const prompt = this.getInteractableNear(playerPos);
    if (!prompt) return null;
    const npc = this.npcs.find((n) => n.id === prompt.id);
    if (!npc) return null;

    npc.greetTimer = 3.6;
    npc.yaw = Math.atan2(playerPos.x - npc.x, playerPos.z - npc.z);
    if (!npc.stationed || npc.stationed.state !== 'sit') {
      this.setNpcAnim(npc, 'wave');
    }

    this.sound?.playVoiceChirp(npc.female, 0);

    const morning = timeHours >= 5.5 && timeHours < 11.5;
    const evening = timeHours >= 17 && timeHours < 22;
    const night = timeHours >= 22 || timeHours < 5.5;

    let line = 'Kem cho! Enjoy driving through Rajkot today.';
    if (rainIntensity > 0.25) {
      line = 'Monsoon showers today—watch out for slick turns near Race Course!';
    } else if (npc.role === 'vendor') {
      line = morning
        ? 'Garama-garam Masala Chai & Ganthiya ready, saheb!'
        : evening
          ? 'Evening rush is picking up—want fresh snacks or cold limbu pani?'
          : 'Stop by anytime for local Rajkot street treats!';
    } else if (npc.role === 'shopkeeper') {
      line = night
        ? 'Closing up for the night soon—press B nearby if you need anything!'
        : 'Jai Shri Krishna! Press B at the counter to browse our stall items.';
    } else if (npc.role === 'bus_waiter') {
      line = 'Waiting for the red city bus toward Yagnik Road and Jubilee Chowk.';
    } else if (npc.role === 'worker') {
      line = 'Sidewalk repair ahead—keep vehicles left of the yellow barriers, please.';
    } else if (morning) {
      line = 'Off to work on Kalawad Road—traffic signals are busy this morning.';
    } else if (evening) {
      line = 'Everyone comes out to Race Course Ring Road in the evening breeze!';
    } else if (night) {
      line = 'Peaceful night walk along Ring Road—stay safe out there.';
    }
    return { npcName: `${npc.name} (${prompt.roleLabel})`, line };
  }

  public update(
    dt: number,
    playerPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    camRight: THREE.Vector3,
    timeHours: number,
    rainIntensity: number,
    vehicles: VehicleObstacle[],
    signals: SignalQuery
  ): void {
    if (!this.initialized || this.nodesList.length === 0) return;

    // Time-of-day crowd schedule: brisk morning, steady afternoon, busy evening, quiet night
    let timeScale = 1.0;
    if (timeHours >= 17 && timeHours < 21.5) timeScale = 1.25;
    else if (timeHours >= 7 && timeHours < 10.5) timeScale = 1.05;
    else if (timeHours >= 22 || timeHours < 5.5) timeScale = 0.34;

    const roamingTarget = Math.min(
      this.npcs.length,
      Math.round(this.baseTargetCount * this.densityMultiplier * timeScale)
    );

    const activeRigCandidates: { npc: NpcAgent; dSq: number }[] = [];
    let roamingSeen = 0;

    for (const npc of this.npcs) {
      if (!npc.stationed) {
        roamingSeen++;
        if (roamingSeen > roamingTarget) {
          npc.anchorGroup.visible = false;
          continue;
        }
      }

      if (npc.greetTimer > 0) {
        npc.greetTimer = Math.max(0, npc.greetTimer - dt);
        if (npc.greetTimer === 0 && npc.stationed) {
          this.setNpcAnim(npc, npc.stationed.state);
        }
      }

      if (npc.stationed) {
        const d = Math.hypot(npc.x - playerPos.x, npc.z - playerPos.z);
        npc.anchorGroup.visible = d < 185;
        if (npc.anchorGroup.visible) {
          npc.anchorGroup.position.set(npc.x, npc.stationed.sitY ?? 0, npc.z);
          npc.anchorGroup.rotation.y = npc.yaw;
          activeRigCandidates.push({ npc, dSq: (npc.x - cameraPos.x) ** 2 + (npc.z - cameraPos.z) ** 2 });
        }
        continue;
      }

      // Roaming footpath navigation
      const dx = npc.toNode.x - npc.fromNode.x;
      const dz = npc.toNode.z - npc.fromNode.z;
      const segLen = Math.max(0.5, Math.hypot(dx, dz));
      const fwdX = dx / segLen;
      const fwdZ = dz / segLen;
      const distPlayer = Math.hypot(npc.x - playerPos.x, npc.z - playerPos.z);

      let speed = npc.baseSpeed * (rainIntensity > 0.25 ? 1.45 : 1.0);
      let desiredAnim: NpcAnimState = rainIntensity > 0.25 ? 'jog' : 'walk';

      // Wait safely at crosswalks if within 11m of a signalized intersection against RED or approaching car
      npc.waitAtCrosswalk = false;
      const remDist = (1 - npc.progress) * segLen;
      if (distPlayer < 130 && remDist > 4 && remDist < 9.5) {
        const sig = signals.phaseAt(npc.toNode.key, fwdX, fwdZ);
        if (sig === 'red') {
          speed = 0;
          desiredAnim = 'idleFolded';
          npc.waitAtCrosswalk = true;
        }
      }

      // Check approaching vehicles within 13m for full nearby simulation
      if (distPlayer < 95) {
        for (const v of vehicles) {
          const vx = npc.x - v.x;
          const vz = npc.z - v.z;
          const dist = Math.hypot(vx, vz);
          if (dist < v.radius + 4.5) {
            // Vehicle approaching or beside pedestrian — dodge away laterally onto curb!
            if (v.speed > 1.2 || dist < v.radius + 1.4) {
              const len = Math.max(0.1, dist);
              npc.dodgeTimer = Math.max(npc.dodgeTimer, 0.9);
              npc.dodgeDirX = vx / len;
              npc.dodgeDirZ = vz / len;
            }
          }
        }
      }

      if (npc.greetTimer > 0) {
        speed = 0;
        desiredAnim = npc.greetTimer > 2.3 ? 'wave' : 'talk';
      } else if (npc.dodgeTimer > 0) {
        npc.dodgeTimer = Math.max(0, npc.dodgeTimer - dt);
        speed = 3.2;
        desiredAnim = 'jog';
        npc.x += npc.dodgeDirX * speed * dt;
        npc.z += npc.dodgeDirZ * speed * dt;
        npc.yaw = Math.atan2(npc.dodgeDirX, npc.dodgeDirZ);
      } else {
        if (speed > 0.05) {
          npc.progress += (speed * dt) / segLen;
          if (npc.progress >= 1) {
            this.advanceNode(npc);
          }
        }
        const tx = npc.fromNode.x + (npc.toNode.x - npc.fromNode.x) * npc.progress + fwdZ * npc.sideOffset;
        const tz = npc.fromNode.z + (npc.toNode.z - npc.fromNode.z) * npc.progress - fwdX * npc.sideOffset;
        npc.x += (tx - npc.x) * Math.min(1, dt * 6);
        npc.z += (tz - npc.z) * Math.min(1, dt * 6);
        if (speed > 0.05) {
          npc.yaw = Math.atan2(npc.toNode.x - npc.fromNode.x, npc.toNode.z - npc.fromNode.z);
        }
      }

      // Keep NPCs out of verified airside (runway/aprons/terminal) & active rail trackbeds.
      // Path nodes are filtered on spawn; if a dodge or correction nudges an NPC inside,
      // pull it straight back to its last valid position rather than teleporting to a fixed row.
      if (isRestrictedAirsideOrRailZone(npc.x, npc.z)) {
        if (npc.lastSafeX !== undefined && npc.lastSafeZ !== undefined) {
          npc.x = npc.lastSafeX;
          npc.z = npc.lastSafeZ;
        } else {
          npc.x = npc.fromNode.x;
          npc.z = npc.fromNode.z;
        }
      } else {
        npc.lastSafeX = npc.x;
        npc.lastSafeZ = npc.z;
      }

      // Building AABB containment avoidance + peer spacing (for nearby NPCs only)
      if (distPlayer < 95) {
        npc.buildingCacheTimer -= dt;
        if (npc.buildingCacheTimer <= 0) {
          npc.buildingCacheTimer = 0.4;
          npc.cachedBuildings = this.mapLoader.getBuildingsInBounds(npc.x - 14, npc.x + 14, npc.z - 14, npc.z + 14);
        }
        for (const [cx, cz, hx, hz] of npc.cachedBuildings) {
          const pad = hx < 14 && hz < 14 ? 1.55 : 0.72;
          const px = hx + pad;
          const pz = hz + pad;
          const dxB = npc.x - cx;
          const dzB = npc.z - cz;
          if (Math.abs(dxB) < px && Math.abs(dzB) < pz) {
            if (px - Math.abs(dxB) < pz - Math.abs(dzB)) {
              npc.x = cx + (dxB >= 0 ? px : -px);
            } else {
              npc.z = cz + (dzB >= 0 ? pz : -pz);
            }
          }
        }
      }

      // Prevent pedestrians from walking or dodging across solid Race Course fences (gates remain open)
      if (this.fenceColliders && distPlayer < 130) {
        const res = this.fenceColliders.resolvePoint(npc.x, npc.z, 0.58);
        if (res.collided) {
          npc.x = res.x;
          npc.z = res.z;
          npc.lastSafeX = res.x;
          npc.lastSafeZ = res.z;
        }
      }

      npc.anchorGroup.visible = distPlayer < 210;
      if (npc.anchorGroup.visible) {
        const groundY = Math.max(0, npc.fromNode.y + (npc.toNode.y - npc.fromNode.y) * npc.progress);
        npc.anchorGroup.position.set(npc.x, groundY, npc.z);
        npc.anchorGroup.rotation.y = npc.yaw;
        if (distPlayer < 75) {
          this.setNpcAnim(npc, desiredAnim);
        } else {
          // Simple leg swing on low-poly LOD proxy
          if (speed > 0.1) {
            npc.walkPhase += dt * speed * 4.5;
            const sw = Math.sin(npc.walkPhase) * 0.5;
            npc.lodLeftLeg.rotation.x = sw;
            npc.lodRightLeg.rotation.x = -sw;
          } else {
            npc.lodLeftLeg.rotation.x = 0;
            npc.lodRightLeg.rotation.x = 0;
          }
        }
        activeRigCandidates.push({ npc, dSq: (npc.x - cameraPos.x) ** 2 + (npc.z - cameraPos.z) ** 2 });
      }

      // Recycle distant pedestrians around the player's current Rajkot district
      if (distPlayer > 360) {
        const near = this.pickNodeNear(playerPos.x, playerPos.z, 45, 180);
        if (near && near.edges.length > 0) {
          const edge = near.edges[Math.floor(Math.random() * near.edges.length)];
          const nxt = this.mapLoader.getGraph().get(edge.to);
          if (nxt) {
            npc.fromNode = near;
            npc.toNode = nxt;
            npc.prevKey = near.key;
            npc.progress = 0;
            npc.x = near.x;
            npc.z = near.z;
          }
        }
      }
    }

    // Pedestrian-to-pedestrian soft separation among visible close crowd
    for (let i = 0; i < activeRigCandidates.length; i++) {
      const a = activeRigCandidates[i].npc;
      if (activeRigCandidates[i].dSq > 3600) continue;
      for (let j = i + 1; j < activeRigCandidates.length; j++) {
        if (activeRigCandidates[j].dSq > 3600) continue;
        const b = activeRigCandidates[j].npc;
        if (a.stationed && b.stationed) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dSq = dx * dx + dz * dz;
        if (dSq > 0.001 && dSq < 0.81) {
          const d = Math.sqrt(dSq);
          const push = (0.9 - d) * 0.45;
          const nx = dx / d;
          const nz = dz / d;
          if (!a.stationed) { a.x -= nx * push; a.z -= nz * push; }
          if (!b.stationed) { b.x += nx * push; b.z += nz * push; }
        }
      }
    }

    // Strict Skeletal Mixer Budget + LOD switch: top N closest visible NPCs run full rigged animations
    activeRigCandidates.sort((a, b) => a.dSq - b.dSq);
    let crowdClose = 0;
    let nearestVoiceNpc: { npc: NpcAgent; pan: number; dist: number } | null = null;
    for (let i = 0; i < activeRigCandidates.length; i++) {
      const { npc, dSq } = activeRigCandidates[i];
      const useRig = i < this.maxRiggedMixers && dSq < 4225 && npc.rigGroup !== null;
      if (npc.rigGroup) npc.rigGroup.visible = useRig;
      npc.lodMesh.visible = !useRig;
      if (useRig && npc.mixer) {
        npc.mixer.update(dt);
        const shadows = dSq < 625;
        npc.rigGroup!.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = shadows;
        });
      }
      if (dSq < 484) {
        crowdClose++;
        if (!nearestVoiceNpc && dSq > 9 && (npc.activeState === 'talk' || npc.stationed)) {
          const pan = ((npc.x - cameraPos.x) * camRight.x + (npc.z - cameraPos.z) * camRight.z) / 18;
          nearestVoiceNpc = { npc, pan: THREE.MathUtils.clamp(pan, -1, 1), dist: Math.sqrt(dSq) };
        }
      }
    }

    // Subtle positional crowd murmur + passing NPC footsteps
    if (this.sound) {
      this.crowdAudioCooldown -= dt;
      if (this.crowdAudioCooldown <= 0) {
        this.crowdAudioCooldown = 2.2 + Math.random() * 2.8;
        if (crowdClose >= 2 && nearestVoiceNpc) {
          this.sound.playVoiceChirp(nearestVoiceNpc.npc.female, nearestVoiceNpc.pan, Math.max(0.1, 1 - nearestVoiceNpc.dist / 26) * 0.25);
        }
      }
      this.footstepsCooldown -= dt;
      if (this.footstepsCooldown <= 0 && crowdClose >= 1) {
        this.footstepsCooldown = 0.42;
        if (nearestVoiceNpc && !nearestVoiceNpc.npc.stationed) {
          this.sound.playPositionalNoiseTick(nearestVoiceNpc.pan, Math.max(0.08, 1 - nearestVoiceNpc.dist / 18) * 0.05);
        }
      }
    }
  }

  private advanceNode(agent: NpcAgent): void {
    agent.progress = 0;
    const current = agent.toNode;
    const graph = this.mapLoader.getGraph();
    const safeEdges = current.edges.filter((e) => {
      const n = graph.get(e.to);
      return n ? Math.abs(n.y) < 0.35 && !isRestrictedAirsideOrRailZone(n.x, n.z) : false;
    });
    const base = safeEdges.length > 0 ? safeEdges : current.edges;
    const candidates = base.filter((e) => e.to !== agent.prevKey);
    const pool = candidates.length > 0 ? candidates : base;
    if (pool.length === 0) return;
    const chosen = pool[Math.floor(Math.random() * pool.length)];
    const nextNode = graph.get(chosen.to);
    if (!nextNode) return;
    agent.prevKey = agent.fromNode.key;
    agent.fromNode = current;
    agent.toNode = nextNode;
    agent.sideOffset = Math.sign(agent.sideOffset || 1) * (Math.max(6, chosen.width) * 0.5 + 1.05);
  }

  private pickRandomNode(): RoadNode | null {
    if (this.nodesList.length === 0) return null;
    for (let i = 0; i < 8; i++) {
      const n = this.nodesList[Math.floor(Math.random() * this.nodesList.length)];
      if (Math.abs(n.y) < 0.35 && !isRestrictedAirsideOrRailZone(n.x, n.z)) return n;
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
      if (Math.abs(n.y) >= 0.35 || isRestrictedAirsideOrRailZone(n.x, n.z)) continue;
      const dSq = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
      if (dSq < minSq) continue;
      count++;
      if (Math.random() * count < 1) chosen = n;
    }
    return chosen;
  }
}
