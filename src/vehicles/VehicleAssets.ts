import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const WHEEL_NAMES_4 = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'] as const;
export const WHEEL_NAMES_3 = ['Wheel_F', 'Wheel_RL', 'Wheel_RR'] as const;
export const WHEEL_NAMES_2 = ['Wheel_F', 'Wheel_R'] as const;
export const WHEEL_NAMES = WHEEL_NAMES_4;

const BASE_LIGHT_NAMES = ['Headlamp', 'BrakeLamp', 'ReverseLamp', 'Indicator_L', 'Indicator_R'] as const;
const ALL_LIGHT_NAMES = [...BASE_LIGHT_NAMES, 'Siren_Red', 'Siren_Blue'] as const;
export type LightName = typeof ALL_LIGHT_NAMES[number];

export interface VehicleAssetInstance {
  key: string;
  root: THREE.Group;
  wheels: THREE.Object3D[];
  wheelPositions: THREE.Vector3[];
  wheelRadii: number[];
  groundOffsetY: number;
  openCabin: boolean;
  emergency: boolean;
  lights: Record<LightName, THREE.MeshStandardMaterial[]>;
  seat: THREE.Vector3;
  eye: THREE.Vector3;
  steering?: THREE.Object3D;
  update(
    distance: number,
    night: number,
    braking: boolean,
    reversing: boolean,
    indicator: number,
    time: number,
    sirenOn?: boolean
  ): void;
}

export interface AssetEntry {
  url: string;
  author: string;
  source: string;
  license: string;
  wheels?: 2 | 3 | 4;
  openCabin?: boolean;
  emergency?: boolean;
  class?: 'hatch' | 'suv' | 'sedan' | 'bike' | 'scooter' | 'auto' | 'bus' | 'truck' | 'van';
}

interface Manifest {
  hatchback?: AssetEntry | null;
  vehicles?: Record<string, AssetEntry>;
  trafficEnabled: boolean;
}

/** A failed/missing asset never breaks or removes an existing gameplay vehicle. */
export class VehicleAssets {
  private readonly loader: GLTFLoader;
  private readonly manifest: Promise<Manifest>;
  private readonly templates = new Map<string, Promise<THREE.Group | null>>();
  private readonly metaCache = new Map<string, { entry: AssetEntry; groundOffsetY: number; wheelNames: readonly string[] }>();
  public readonly loadedKeys = new Set<string>();
  public readonly failedKeys = new Set<string>();
  status = 'Loading manifest';
  trafficEnabled = false;

  constructor(renderer: THREE.WebGLRenderer) {
    const ktx = new KTX2Loader().setTranscoderPath('/models/vehicles/decoders/basis/').detectSupport(renderer);
    const draco = new DRACOLoader().setDecoderPath('/models/vehicles/decoders/draco/');
    this.loader = new GLTFLoader().setKTX2Loader(ktx).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
    this.manifest = fetch('/models/vehicles/manifest.json').then(async response => {
      if (!response.ok) throw new Error(`Vehicle manifest HTTP ${response.status}`);
      const data = await response.json() as Manifest;
      if (!data || typeof data !== 'object') throw new Error('Invalid vehicle manifest');
      this.trafficEnabled = data.trafficEnabled === true;
      return data;
    });
  }

  public async getRegisteredKeys(): Promise<string[]> {
    const m = await this.manifest;
    const keys = new Set<string>();
    if (m.hatchback) keys.add('hatchback');
    if (m.vehicles) for (const k of Object.keys(m.vehicles)) keys.add(k);
    return Array.from(keys);
  }

  public async createHatchback(): Promise<VehicleAssetInstance | null> {
    return this.createVehicle('hatchback');
  }

  public async createVehicle(key: string): Promise<VehicleAssetInstance | null> {
    if (!this.templates.has(key)) {
      this.templates.set(key, this.loadTemplate(key));
    }
    const template = await this.templates.get(key)!;
    const meta = this.metaCache.get(key);
    if (!template || !meta) return null;

    const root = template.clone(true);
    // Only emissive lamp/siren materials are unique per instance. Body geometry,
    // clearcoat paint, glass, and 1K PBR textures remain shared across all instances.
    const lights = Object.fromEntries(ALL_LIGHT_NAMES.map(n => [n, []])) as unknown as VehicleAssetInstance['lights'];
    const unique = new Map<THREE.Material, THREE.Material>();
    const meshes: THREE.Mesh[] = [];
    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      meshes.push(obj);
      const source = Array.isArray(obj.material) ? obj.material : [obj.material];
      const materials = source.map(mat => {
        if (!(mat instanceof THREE.MeshStandardMaterial) || !ALL_LIGHT_NAMES.includes(mat.name as LightName)) return mat;
        if (!unique.has(mat)) {
          const copy = mat.clone();
          unique.set(mat, copy);
          lights[mat.name as LightName].push(copy);
        }
        return unique.get(mat)!;
      });
      obj.material = Array.isArray(obj.material) ? materials : materials[0];
    });

    const near = root.getObjectByName('Body_LOD0')!;
    const far = root.getObjectByName('Body_LOD1')!;
    const wheels = meta.wheelNames.map(name => root.getObjectByName(name)!);
    const wheelPositions = wheels.map(w => w.position.clone());
    const minR = meta.entry.class === 'auto' ? 0.23 : meta.entry.class === 'bus' || meta.entry.class === 'truck' ? 0.46 : 0.16;
    const wheelRadii = wheels.map(w => {
      const box = new THREE.Box3().setFromObject(w);
      return THREE.MathUtils.clamp((box.max.y - box.min.y) * 0.5, minR, 0.72);
    });

    return {
      key,
      root,
      wheels,
      wheelPositions,
      wheelRadii,
      groundOffsetY: meta.groundOffsetY,
      openCabin: Boolean(meta.entry.openCabin),
      emergency: Boolean(meta.entry.emergency),
      lights,
      seat: root.getObjectByName('Seat_Driver')!.position.clone(),
      eye: root.getObjectByName('Camera_Driver')!.position.clone(),
      steering: root.getObjectByName('SteeringWheel'),
      update(distance, night, braking, reversing, indicator, time, sirenOn = false) {
        const showNear = distance < 38;
        near.visible = showNear;
        far.visible = !showNear;
        const shadows = distance < 26;
        for (const mesh of meshes) mesh.castShadow = shadows;
        const blink = Math.floor(time / 0.42) % 2 === 0;
        const strobePhase = time % 0.48;
        for (const name of ALL_LIGHT_NAMES) {
          let intensity = 0;
          if (name === 'Headlamp') intensity = 0.25 + night * 2.6;
          else if (name === 'BrakeLamp') intensity = braking ? 3.4 : 0.2 + night * 0.85;
          else if (name === 'ReverseLamp') intensity = reversing ? 2.4 : 0;
          else if (name === 'Indicator_L') intensity = blink && (indicator === 2 || indicator === -1) ? 3.2 : 0;
          else if (name === 'Indicator_R') intensity = blink && (indicator === 2 || indicator === 1) ? 3.2 : 0;
          else if (name === 'Siren_Red') intensity = sirenOn && strobePhase < 0.22 ? 5.8 : 0.18;
          else if (name === 'Siren_Blue') intensity = sirenOn && strobePhase >= 0.24 && strobePhase < 0.46 ? 5.8 : 0.18;
          for (const mat of lights[name]) mat.emissiveIntensity = intensity;
        }
      },
    };
  }

  private async loadTemplate(key: string): Promise<THREE.Group | null> {
    try {
      const m = await this.manifest;
      const entry = m.vehicles?.[key] ?? (key === 'hatchback' ? m.hatchback ?? null : null);
      if (!entry) {
        this.failedKeys.add(key);
        return null;
      }
      if (!entry.url.startsWith('/models/vehicles/') || !entry.author || !entry.source || !entry.license) {
        throw new Error(`${key}: local asset URL and provenance fields are required`);
      }
      const wheelCount = entry.wheels ?? 4;
      const wheelNames = wheelCount === 2 ? WHEEL_NAMES_2 : wheelCount === 3 ? WHEEL_NAMES_3 : WHEEL_NAMES_4;

      const { scene } = await this.loader.loadAsync(entry.url);
      for (const name of ['Body_LOD0', 'Body_LOD1', ...wheelNames, 'Seat_Driver', 'Camera_Driver']) {
        const node = scene.getObjectByName(name);
        if (!node || node.parent !== scene) throw new Error(`${key}: ${name} must be a direct scene child`);
      }

      const materialNames = new Set<string>();
      scene.traverse(obj => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.receiveShadow = true;
        obj.castShadow = true;
        for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
          materialNames.add(mat.name);
        }
      });
      for (const name of BASE_LIGHT_NAMES) {
        if (!materialNames.has(name)) throw new Error(`${key}: missing ${name} material`);
      }

      for (const name of wheelNames) {
        const node = scene.getObjectByName(name)!;
        if (node.scale.distanceTo(new THREE.Vector3(1, 1, 1)) > 0.002 || node.quaternion.angleTo(new THREE.Quaternion()) > 0.002) {
          throw new Error(`${key}: ${name} must have applied scale/rotation`);
        }
      }

      const fullBox = new THREE.Box3().setFromObject(scene);
      const size = fullBox.getSize(new THREE.Vector3());
      const cls = entry.class ?? 'hatch';
      const minLen = cls === 'bike' || cls === 'scooter' ? 1.5 : cls === 'auto' ? 2.2 : 3.2;
      const maxLen = cls === 'bus' ? 10.5 : cls === 'truck' ? 8.5 : cls === 'van' ? 6.2 : 5.4;
      if (size.z < minLen || size.z > maxLen || size.x > 3.0 || size.y > 4.0) {
        throw new Error(`${key}: dimensions (${size.x.toFixed(2)}x${size.y.toFixed(2)}x${size.z.toFixed(2)}) out of bounds`);
      }

      const groundOffsetY = Math.max(0.25, -fullBox.min.y);
      this.metaCache.set(key, { entry, groundOffsetY, wheelNames });
      this.loadedKeys.add(key);
      this.status = `Loaded: ${this.loadedKeys.size} models (${Array.from(this.loadedKeys).join(', ')})`;
      return scene;
    } catch (error) {
      this.failedKeys.add(key);
      console.error(`Vehicle asset rejected (${key}):`, error);
      if (this.loadedKeys.size === 0) this.status = `Vehicle asset rejected: ${String(error)}`;
      return null;
    }
  }
}
