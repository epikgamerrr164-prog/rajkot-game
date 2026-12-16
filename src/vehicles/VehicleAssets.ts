import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

export const WHEEL_NAMES = ['Wheel_FL', 'Wheel_FR', 'Wheel_RL', 'Wheel_RR'] as const;
const LIGHT_NAMES = ['Headlamp', 'BrakeLamp', 'ReverseLamp', 'Indicator_L', 'Indicator_R'] as const;
type LightName = typeof LIGHT_NAMES[number];
export interface VehicleAssetInstance {
  root: THREE.Group;
  wheels: THREE.Object3D[];
  lights: Record<LightName, THREE.MeshStandardMaterial[]>;
  seat: THREE.Vector3;
  eye: THREE.Vector3;
  steering?: THREE.Object3D;
  update(distance: number, night: number, braking: boolean, reversing: boolean, indicator: number, time: number): void;
}
interface AssetEntry {
  url: string;
  author: string;
  source: string;
  license: string;
}
interface Manifest { hatchback: AssetEntry | null; trafficEnabled: boolean }

/** A failed/missing asset never replaces an existing gameplay vehicle. */
export class VehicleAssets {
  private readonly loader: GLTFLoader;
  private readonly manifest: Promise<Manifest>;
  private template?: Promise<THREE.Group | null>;
  status = 'Loading manifest';
  trafficEnabled = false;

  constructor(renderer: THREE.WebGLRenderer) {
    const ktx = new KTX2Loader().setTranscoderPath('/models/vehicles/decoders/basis/').detectSupport(renderer);
    const draco = new DRACOLoader().setDecoderPath('/models/vehicles/decoders/draco/');
    this.loader = new GLTFLoader().setKTX2Loader(ktx).setDRACOLoader(draco).setMeshoptDecoder(MeshoptDecoder);
    this.manifest = fetch('/models/vehicles/manifest.json').then(async response => {
      if (!response.ok) throw new Error(`Vehicle manifest HTTP ${response.status}`);
      const data = await response.json() as Manifest;
      if (!data || typeof data !== 'object' || !('hatchback' in data)) throw new Error('Invalid vehicle manifest');
      this.trafficEnabled = data.trafficEnabled === true;
      return data;
    });
  }

  async createHatchback(): Promise<VehicleAssetInstance | null> {
    this.template ??= this.loadTemplate();
    const template = await this.template;
    if (!template) return null;
    const root = template.clone(true);
    // Only emissive materials are unique. Body geometry, paint, glass and textures
    // remain shared across parked/drivable/pooled traffic instances.
    const lights = Object.fromEntries(LIGHT_NAMES.map(n => [n, []])) as unknown as VehicleAssetInstance['lights'];
    const unique = new Map<THREE.Material, THREE.Material>();
    const meshes: THREE.Mesh[] = [];
    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      meshes.push(obj);
      const source = Array.isArray(obj.material) ? obj.material : [obj.material];
      const materials = source.map(mat => {
        if (!(mat instanceof THREE.MeshStandardMaterial) || !LIGHT_NAMES.includes(mat.name as LightName)) return mat;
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
    const wheels = WHEEL_NAMES.map(name => root.getObjectByName(name)!);
    return {
      root, wheels, lights,
      seat: root.getObjectByName('Seat_Driver')!.position.clone(),
      eye: root.getObjectByName('Camera_Driver')!.position.clone(),
      steering: root.getObjectByName('SteeringWheel'),
      update(distance, night, braking, reversing, indicator, time) {
        near.visible = distance < 55;
        far.visible = !near.visible;
        for (const mesh of meshes) mesh.castShadow = distance < 35;
        const blink = Math.floor(time / 0.42) % 2 === 0;
        for (const name of LIGHT_NAMES) {
          const intensity = name === 'Headlamp' ? 0.25 + night * 2.4
            : name === 'BrakeLamp' ? (braking ? 3.2 : 0.2 + night * 0.8)
            : name === 'ReverseLamp' ? (reversing ? 2.4 : 0)
            : blink && (indicator === 2 || indicator === (name === 'Indicator_L' ? -1 : 1)) ? 3 : 0;
          for (const mat of lights[name]) mat.emissiveIntensity = intensity;
        }
      },
    };
  }

  private async loadTemplate(): Promise<THREE.Group | null> {
    try {
      const { hatchback } = await this.manifest;
      if (!hatchback) {
        this.status = 'Awaiting licensed hatchback — see public/models/vehicles/IMPORT.md';
        return null;
      }
      if (!hatchback.url.startsWith('/models/vehicles/') || !hatchback.author || !hatchback.source || !hatchback.license) {
        throw new Error('Local asset URL and provenance fields are required');
      }
      const { scene } = await this.loader.loadAsync(hatchback.url);
      for (const name of ['Body_LOD0', 'Body_LOD1', ...WHEEL_NAMES, 'Seat_Driver', 'Camera_Driver']) {
        const node = scene.getObjectByName(name);
        if (!node || node.parent !== scene) throw new Error(`${name} must be a direct scene child`);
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
      for (const name of LIGHT_NAMES) if (!materialNames.has(name)) throw new Error(`Missing ${name} material`);
      // First-stage hatchback collider and suspension contract. Reject mismatches
      // before attaching anything, instead of silently scaling the whole car.
      for (const [i, name] of WHEEL_NAMES.entries()) {
        const node = scene.getObjectByName(name)!;
        const expected = new THREE.Vector3(i % 2 ? 0.86 : -0.86, -0.34, i < 2 ? 1.34 : -1.34);
        if (node.position.distanceTo(expected) > 0.04) throw new Error(`${name}: incorrect wheel pivot`);
        if (node.scale.distanceTo(new THREE.Vector3(1, 1, 1)) > 0.001 || node.quaternion.angleTo(new THREE.Quaternion()) > 0.001) {
          throw new Error(`${name}: apply scale/rotation before export`);
        }
      }
      const size = new THREE.Box3().setFromObject(scene.getObjectByName('Body_LOD0')!).getSize(new THREE.Vector3());
      if (size.x < 1.4 || size.x > 2.1 || size.z < 3.4 || size.z > 4.4 || size.y > 1.9) {
        throw new Error('Hatchback dimensions do not fit the tested collider');
      }
      this.status = `Loaded: ${hatchback.url}`;
      return scene;
    } catch (error) {
      this.status = `Vehicle asset rejected: ${String(error)}`;
      console.error(this.status);
      return null;
    }
  }
}
