import * as THREE from 'three';
import { RoadClearance } from './RoadClearance';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as CANNON from 'cannon-es';
import type { AreaData, BuildingData, ChunkLOD, OsmChunk } from '../types/world';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { COLLISION_GROUPS } from '../physics/PhysicsWorld';
import { createCityTextures, type CityTextureSet } from '../graphics/ProceduralTextures';
import { LandmarkBuilder } from './LandmarkBuilder';
import { overlapsNanavatiBrts } from './NanavatiBrtsSite';
import { InfrastructureBuilder, type InfraLampPlacement } from './InfrastructureBuilder';
import { FenceColliderIndex, RaceCourseBuilder } from './RaceCourseBuilder';
import { REPLACED_LANDMARK_BUILDING_IDS } from './LandmarkCatalog';
import { inGandhigramCore, selectNeighborhoodBuildings } from './NeighborhoodBuildings';
import type { MapLoader } from './MapLoader';
import type { ManualWallFeature } from './ManualCorrections';

/**
 * Outside the two selected neighborhoods, only curated landmarks render.
 * The full Overture/OSM dataset remains available to the map and routing.
 */
const ENABLE_GENERIC_CITY_BUILDINGS = false;

export interface LampPlacement {
  pos: THREE.Vector3;
  yaw: number;
}

export interface BuiltDistrict {
  key: string;
  group: THREE.Group;
  buildingsGroup: THREE.Group;
  farGroup: THREE.Group;
  minorGroup: THREE.Group;
  detailGroup: THREE.Group;
  bodies: CANNON.Body[];
  bodiesAttached: boolean;
  lod: ChunkLOD;
  lampPositions: THREE.Vector3[];
  buildingCount: number;
}

export class CityBuilder {
  private readonly scene: THREE.Scene;
  private readonly physics: PhysicsWorld;
  private readonly textures: CityTextureSet;
  private readonly roadMaterials: THREE.MeshStandardMaterial[];
  private readonly buildingMaterials: THREE.MeshStandardMaterial[];
  private readonly roofMaterial: THREE.MeshStandardMaterial;
  private readonly parkMaterial: THREE.MeshStandardMaterial;
  private readonly waterMaterial: THREE.MeshPhysicalMaterial;
  private readonly bridgeRailMaterial: THREE.MeshStandardMaterial;
  private readonly lampBulbMaterial: THREE.MeshStandardMaterial;
  private readonly lampPoolMaterial: THREE.MeshBasicMaterial;
  private readonly groundMaterial: THREE.MeshStandardMaterial;
  private readonly farBuildingMaterial: THREE.MeshStandardMaterial;
  private readonly built = new Map<string, BuiltDistrict>();

  // Proximity-based static collision: only buildings near the player keep CANNON bodies
  // attached to the world, so physics cost stays constant (~100 bodies) instead of
  // growing with every streamed 1 km² district (thousands of bodies).
  private readonly attachedBodies = new Set<CANNON.Body>();
  private static readonly COLLIDER_RADIUS = 190;
  private physFocusX = 0;
  private physFocusZ = 0;
  private lastSyncX = Number.NaN;
  private lastSyncZ = Number.NaN;
  private hasPhysFocus = false;

  // Pooled dynamic point lights attached to the nearest streetlamps at night
  private readonly lampLights: THREE.PointLight[] = [];
  private readonly allLampPositions: THREE.Vector3[] = [];
  private nightLampBudget = 8;
  private readonly landmarkBuilder: LandmarkBuilder;
  private readonly infraBuilder: InfrastructureBuilder;
  private readonly raceCourseBuilder: RaceCourseBuilder;
  public readonly fenceColliders = new FenceColliderIndex();

  private applyAntiTiling(mat: THREE.MeshStandardMaterial, freq: number, strength: number): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uMacroFreq = { value: freq };
      shader.uniforms.uMacroStrength = { value: strength };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vMacroWorldPos;`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vec4 mwp = vec4(transformed, 1.0);
           #ifdef USE_INSTANCING
             mwp = instanceMatrix * mwp;
           #endif
           vMacroWorldPos = (modelMatrix * mwp).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vMacroWorldPos;
           uniform float uMacroFreq;
           uniform float uMacroStrength;
           float macroHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
           float macroNoise(vec2 p) {
             vec2 i = floor(p); vec2 f = fract(p);
             f = f * f * (3.0 - 2.0 * f);
             return mix(mix(macroHash(i), macroHash(i + vec2(1.0, 0.0)), f.x),
                        mix(macroHash(i + vec2(0.0, 1.0)), macroHash(i + vec2(1.0, 1.0)), f.x), f.y);
           }`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           float m1 = macroNoise(vMacroWorldPos.xz * uMacroFreq);
           float m2 = macroNoise(vMacroWorldPos.xz * (uMacroFreq * 3.1) + 17.3);
           float macro = (m1 * 0.65 + m2 * 0.35 - 0.5) * uMacroStrength;
           diffuseColor.rgb *= (1.0 + macro);`
        );
    };
    mat.customProgramCacheKey = () => `anti_tile_${freq}_${strength}`;
  }

  constructor(scene: THREE.Scene, physics: PhysicsWorld, private readonly map: MapLoader) {
    this.scene = scene;
    this.physics = physics;
    this.textures = createCityTextures();

    this.roadMaterials = [
      // 0: Major multi-lane avenues (CC0 asphalt_02 + anti-tiling macro wear)
      new THREE.MeshStandardMaterial({
        map: this.textures.asphaltMap,
        normalMap: this.textures.asphaltNormal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: this.textures.asphaltRough,
        roughness: 0.88,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      // 1: Local streets
      new THREE.MeshStandardMaterial({
        map: this.textures.asphaltMap,
        normalMap: this.textures.asphaltNormal,
        normalScale: new THREE.Vector2(0.55, 0.55),
        roughnessMap: this.textures.asphaltRough,
        color: 0xd0d6df,
        roughness: 0.92,
        metalness: 0.04,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
      // 2: Sidewalks & pedestrian pavements (CC0 pavement_02)
      new THREE.MeshStandardMaterial({
        map: this.textures.sidewalkMap,
        normalMap: this.textures.sidewalkNormal,
        normalScale: new THREE.Vector2(0.72, 0.72),
        roughnessMap: this.textures.sidewalkRough,
        roughness: 0.9,
        metalness: 0.02,
      }),
      // 3: BRTS / Trunk median corridor
      new THREE.MeshStandardMaterial({
        color: 0x8f2424,
        roughness: 0.8,
        metalness: 0.05,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
      // 4: Crosswalks & intersection markings
      new THREE.MeshStandardMaterial({
        color: 0xe8edf2,
        roughness: 0.76,
        polygonOffset: true,
        polygonOffsetFactor: -3,
        polygonOffsetUnits: -3,
      }),
    ];

    this.applyAntiTiling(this.roadMaterials[0], 0.045, 0.16);
    this.applyAntiTiling(this.roadMaterials[1], 0.055, 0.14);
    this.applyAntiTiling(this.roadMaterials[2], 0.08, 0.14);

    this.buildingMaterials = this.textures.facades.map((f, idx) => {
      const m = new THREE.MeshStandardMaterial({
        map: f.map,
        normalMap: f.normalMap,
        normalScale: new THREE.Vector2(idx === 1 ? 0.25 : 0.78, idx === 1 ? 0.25 : 0.78),
        roughnessMap: f.roughnessMap,
        roughness: idx === 1 ? 0.42 : idx === 8 ? 0.68 : 0.88,
        metalness: idx === 1 ? 0.55 : idx === 8 ? 0.28 : 0.06,
        envMapIntensity: idx === 1 ? 1.85 : 1.05,
        emissiveMap: f.emissiveMap,
        emissive: new THREE.Color(idx === 1 ? 0xbae6fd : 0xffcc70),
        emissiveIntensity: 0.0,
      });
      this.applyAntiTiling(m, 0.06, 0.12);
      return m;
    });

    this.roofMaterial = new THREE.MeshStandardMaterial({
      color: 0x9c958b,
      normalMap: this.textures.groundNormal,
      normalScale: new THREE.Vector2(0.4, 0.4),
      roughness: 0.92,
      metalness: 0.04,
    });

    this.parkMaterial = new THREE.MeshStandardMaterial({
      map: this.textures.grassMap,
      normalMap: this.textures.groundNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.92,
      metalness: 0.0,
    });
    this.applyAntiTiling(this.parkMaterial, 0.04, 0.22);

    this.waterMaterial = new THREE.MeshPhysicalMaterial({
      color: 0x0e6e8c,
      roughness: 0.1,
      metalness: 0.18,
      clearcoat: 0.92,
      clearcoatRoughness: 0.06,
      reflectivity: 0.92,
    });

    this.bridgeRailMaterial = new THREE.MeshStandardMaterial({
      color: 0xc2bcb0,
      roughness: 0.82,
      metalness: 0.06,
    });

    this.lampBulbMaterial = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: new THREE.Color(0xffc978),
      emissiveIntensity: 0.18,
      roughness: 0.25,
    });

    this.lampPoolMaterial = new THREE.MeshBasicMaterial({
      map: this.textures.lampHaloMap,
      color: 0xffd28a,
      transparent: true,
      opacity: 0.0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.groundMaterial = new THREE.MeshStandardMaterial({
      map: this.textures.groundMap,
      normalMap: this.textures.groundNormal,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: this.textures.groundRough,
      roughness: 0.96,
      metalness: 0.0,
    });
    this.applyAntiTiling(this.groundMaterial, 0.018, 0.24);


    this.farBuildingMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.93,
      metalness: 0.02,
    });

    for (let i = 0; i < 8; i++) {
      const pl = new THREE.PointLight(0xffcf88, 0, 42, 1.65);
      pl.castShadow = false;
      this.scene.add(pl);
      this.lampLights.push(pl);
    }

    this.buildBaseGround();
    // Geographic mode: no fabricated skyline boxes inside the mapped city.
    this.landmarkBuilder = new LandmarkBuilder(this.physics, this.waterMaterial);
    this.infraBuilder = new InfrastructureBuilder(this.physics);
    this.raceCourseBuilder = new RaceCourseBuilder(this.physics);
  }

  public setAnisotropy(level: number): void {
    for (const tex of this.textures.allTextures) {
      tex.anisotropy = level;
      tex.needsUpdate = true;
    }
  }

  public setNightLampBudget(count: number): void {
    this.nightLampBudget = Math.max(2, Math.min(8, count));
  }

  public setNightFactor(nightFactor: number, focusX = 0, focusZ = 0): void {
    const winGlow = Math.max(0, (nightFactor - 0.22) / 0.78) * 1.05;
    for (const mat of this.buildingMaterials) {
      mat.emissiveIntensity = winGlow;
    }
    this.lampBulbMaterial.emissiveIntensity = 0.2 + nightFactor * 3.4;
    this.lampPoolMaterial.opacity = Math.max(0, (nightFactor - 0.16) / 0.84) * 0.48;
    this.landmarkBuilder.updateNightEmissive(nightFactor);

    // Dynamically assign pooled streetlamp PointLights onto closest lamps within 115m
    const budget = this.nightLampBudget;
    if (nightFactor > 0.15 && this.allLampPositions.length > 0) {
      const nearest: { pos: THREE.Vector3; dSq: number }[] = [];
      for (let i = 0; i < this.allLampPositions.length; i++) {
        const p = this.allLampPositions[i];
        const dx = p.x - focusX;
        const dz = p.z - focusZ;
        const dSq = dx * dx + dz * dz;
        if (dSq < 13225) {
          nearest.push({ pos: p, dSq });
        }
      }
      nearest.sort((a, b) => a.dSq - b.dSq);
      for (let i = 0; i < this.lampLights.length; i++) {
        if (i < budget && i < nearest.length) {
          const p = nearest[i].pos;
          this.lampLights[i].position.set(p.x, 5.4, p.z);
          this.lampLights[i].intensity = nightFactor * 28;
        } else {
          this.lampLights[i].intensity = 0;
        }
      }
    } else {
      for (const pl of this.lampLights) pl.intensity = 0;
    }
  }

  public setWeatherWetness(wetness: number): void {
    wetness = THREE.MathUtils.clamp(wetness, 0, 1);
    const baseRough = [1, 1, 0.96, 0.9];
    for (let i = 0; i < this.roadMaterials.length; i++) {
      const b = baseRough[i] ?? 0.85;
      this.roadMaterials[i].roughness = b - wetness * 0.45;
      this.roadMaterials[i].envMapIntensity = 0.12 + wetness * 0.85;
      this.roadMaterials[i].metalness = 0;
    }
  }

  public getDistrictKeys(): string[] {
    return Array.from(this.built.keys());
  }

  public getChunkBuildSummary(): { key: string; renderedBuildings: number; lod: ChunkLOD; colliders: number }[] {
    return Array.from(this.built.values()).map((d) => ({
      key: d.key,
      renderedBuildings: d.buildingCount,
      lod: d.lod,
      colliders: d.bodies.length,
    }));
  }

  public getRenderedBuildingCount(): number {
    let sum = 0;
    for (const d of this.built.values()) {
      if (d.lod < 3) sum += d.buildingCount;
    }
    return sum;
  }

  public unloadDistrict(key: string): void {
    const d = this.built.get(key);
    if (!d) return;
    for (const b of d.bodies) {
      if (this.attachedBodies.has(b)) {
        this.physics.world.removeBody(b);
        this.attachedBodies.delete(b);
      }
    }
    this.scene.remove(d.group);
    d.group.traverse((obj) => {
      if ((obj as THREE.Mesh).geometry) {
        (obj as THREE.Mesh).geometry.dispose();
      }
    });
    for (const lp of d.lampPositions) {
      const idx = this.allLampPositions.indexOf(lp);
      if (idx >= 0) this.allLampPositions.splice(idx, 1);
    }
    this.fenceColliders.removeChunk(key);
    this.built.delete(key);
  }

  /**
   * Keeps CANNON colliders attached only for buildings within COLLIDER_RADIUS of the
   * active focus (player/camera). Called every frame; cheap no-op unless focus moved.
   */
  public syncPhysicsProximity(focusX: number, focusZ: number, force = false): void {
    const dxFocus = focusX - this.lastSyncX;
    const dzFocus = focusZ - this.lastSyncZ;
    if (!force && this.hasPhysFocus && dxFocus * dxFocus + dzFocus * dzFocus < 100) return;
    this.lastSyncX = focusX;
    this.lastSyncZ = focusZ;
    this.physFocusX = focusX;
    this.physFocusZ = focusZ;
    this.hasPhysFocus = true;

    const rSq = CityBuilder.COLLIDER_RADIUS * CityBuilder.COLLIDER_RADIUS;
    for (const d of this.built.values()) {
      if (d.lod >= 3) continue;
      let anyAttached = false;
      for (const b of d.bodies) {
        const dx = b.position.x - focusX;
        const dz = b.position.z - focusZ;
        const want = dx * dx + dz * dz <= rSq;
        const has = this.attachedBodies.has(b);
        if (want && !has) {
          this.physics.world.addBody(b);
          this.attachedBodies.add(b);
        } else if (!want && has) {
          this.physics.world.removeBody(b);
          this.attachedBodies.delete(b);
        }
        if (want) anyAttached = true;
      }
      d.bodiesAttached = anyAttached;
    }
  }

  public getPhysicsDebugStats(): { attachedColliders: number; totalWorldBodies: number } {
    return {
      attachedColliders: this.attachedBodies.size,
      totalWorldBodies: this.physics.world.bodies.length,
    };
  }

  public buildDistrict(chunk: OsmChunk, _attachPhysics = true, manualWalls: ManualWallFeature[] = []): BuiltDistrict {
    const existing = this.built.get(chunk.meta.district);
    if (existing) return existing;

    const group = new THREE.Group();
    group.name = `chunk-${chunk.meta.district}`;
    const buildingsGroup = new THREE.Group();
    buildingsGroup.name = `chunk-buildings-${chunk.meta.district}`;
    const farGroup = new THREE.Group();
    farGroup.name = `chunk-far-${chunk.meta.district}`;
    farGroup.visible = false;
    const minorGroup = new THREE.Group();
    minorGroup.name = `chunk-minor-${chunk.meta.district}`;
    const detailGroup = new THREE.Group();
    detailGroup.name = `chunk-detail-${chunk.meta.district}`;
    group.add(buildingsGroup, farGroup, minorGroup, detailGroup);

    const bodies: CANNON.Body[] = [];
    const lampPlacements: LampPlacement[] = [];
    const utilityPlacements: LampPlacement[] = [];
    const wireSegments: [THREE.Vector3, THREE.Vector3][] = [];

    this.buildAreas(chunk.areas, group, detailGroup);
    const roadClearance = this.buildRoadsAndBridges(
      chunk,
      group,
      minorGroup,
      detailGroup,
      bodies,
      lampPlacements,
      utilityPlacements,
      wireSegments
    );
    const selectedBuildings = ENABLE_GENERIC_CITY_BUILDINGS
      ? chunk.buildings
      : selectNeighborhoodBuildings(chunk, this.map);
    const renderedIds = new Set(selectedBuildings.map((b) => b.id));
    const renderedBldgs = this.buildBuildings(
      selectedBuildings,
      roadClearance,
      buildingsGroup,
      farGroup,
      detailGroup,
      bodies
    );
    if (manualWalls.length > 0) {
      this.buildManualWalls(manualWalls, detailGroup, bodies);
    }
    const rcOut = this.raceCourseBuilder.buildForChunk(
      chunk,
      chunk.roads,
      chunk.buildings,
      roadClearance,
      buildingsGroup,
      minorGroup,
      detailGroup,
      farGroup,
      bodies
    );
    for (const lp of rcOut.lamps) lampPlacements.push(lp);
    if (rcOut.neemTrees.length > 0) this.buildNeemTrees(rcOut.neemTrees, detailGroup, false);
    if (rcOut.gulmoharTrees.length > 0) this.buildNeemTrees(rcOut.gulmoharTrees, detailGroup, true);
    if (rcOut.benches.length > 0) this.buildParkBenches(rcOut.benches, detailGroup);
    if (rcOut.fenceSegments.length > 0) this.fenceColliders.addSegments(rcOut.fenceSegments);

    // Station ceiling lights replace generic poles within its median footprint.
    for (let i = lampPlacements.length - 1; i >= 0; i--) {
      const p = lampPlacements[i].pos;
      if (overlapsNanavatiBrts(p.x, p.z, 0.6)) lampPlacements.splice(i, 1);
    }
    this.buildStreetLamps(lampPlacements, detailGroup);
    this.buildUtilityPolesAndWires(utilityPlacements, wireSegments, detailGroup);
    this.landmarkBuilder.buildChunkLandmarks(chunk, buildingsGroup, farGroup, bodies, renderedIds);

    const lampPositions = lampPlacements.map((l) => l.pos);

    // Colliders start detached; proximity sync attaches only the ones near the player.
    for (const b of bodies) {
      if (this.physics.world.bodies.includes(b)) {
        this.physics.world.removeBody(b);
      }
    }

    for (const lp of lampPositions) {
      this.allLampPositions.push(lp);
    }

    this.scene.add(group);
    const record: BuiltDistrict = {
      key: chunk.meta.district,
      group,
      buildingsGroup,
      farGroup,
      minorGroup,
      detailGroup,
      bodies,
      bodiesAttached: false,
      lod: 0,
      lampPositions,
      buildingCount: renderedBldgs,
    };
    this.built.set(chunk.meta.district, record);
    if (this.hasPhysFocus) {
      this.syncPhysicsProximity(this.physFocusX, this.physFocusZ, true);
    }
    return record;
  }

  /**
   * 4-tier Chunk LOD:
   * 0 = Full detail (detailed facades, roads, sidewalks, props, trees, streetlights)
   * 1 = Medium LOD (detailed buildings, major + minor roads, no small props/trees)
   * 2 = Far LOD (instanced low-poly building blocks + major arteries + parks)
   * 3 = Culled / hidden
   */
  public setChunkLOD(key: string, lod: ChunkLOD): void {
    const d = this.built.get(key);
    if (!d || d.lod === lod) return;
    d.lod = lod;
    d.group.visible = lod < 3;
    d.buildingsGroup.visible = lod <= 1;
    d.farGroup.visible = lod === 2;
    d.minorGroup.visible = lod <= 1;
    d.detailGroup.visible = lod === 0;

    if (lod >= 3) {
      for (const b of d.bodies) {
        if (this.attachedBodies.has(b)) {
          this.physics.world.removeBody(b);
          this.attachedBodies.delete(b);
        }
      }
      d.bodiesAttached = false;
    } else if (this.hasPhysFocus) {
      this.syncPhysicsProximity(this.physFocusX, this.physFocusZ, true);
    }
  }

  public setDistrictLOD(key: string, visible: boolean, showDetails: boolean): void {
    this.setChunkLOD(key, !visible ? 3 : showDetails ? 0 : 1);
  }

  private buildBaseGround(): void {
    const groundGeo = new THREE.PlaneGeometry(22000, 22000);
    groundGeo.rotateX(-Math.PI / 2);
    const ground = new THREE.Mesh(groundGeo, this.groundMaterial);
    ground.name = 'base-ground';
    ground.receiveShadow = true;
    ground.position.y = -0.02;
    this.scene.add(ground);
  }

  public async loadGeographicTerrain(): Promise<void> {
    const res = await fetch('/data/geography/terrain.json');
    if (!res.ok) throw new Error(`Geographic terrain unavailable: ${res.status}`);
    const data = await res.json() as { boxes: number[][]; triangles: number[][][] };
    const positions: number[] = [];
    const append = (tri: number[][]) => {
      const [a,b,c]=tri;
      const cross=(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
      for (const p of cross>0 ? tri : [a,c,b]) positions.push(p[0],-0.02,p[1]);
    };
    for (const [x,z,hx,hz] of data.boxes) {
      const a=[x-hx,z-hz], b=[x+hx,z-hz], c=[x+hx,z+hz], d=[x-hx,z+hz];
      append([a,b,c]); append([a,c,d]);
    }
    data.triangles.forEach(append);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
    geo.setAttribute('uv',new THREE.Float32BufferAttribute(positions.flatMap((_,i) => i%3===0 ? [positions[i]/22000+0.5,positions[i+2]/22000+0.5] : []),2));
    geo.computeVertexNormals();
    const old=this.scene.getObjectByName('base-ground') as THREE.Mesh;
    old.geometry.dispose();
    old.geometry=geo;
    old.position.y=0;
    this.physics.replaceGround(data.boxes,data.triangles);
  }

  private buildAreas(
    areas: AreaData[],
    parent: THREE.Group,
    detailGroup: THREE.Group
  ): void {
    const parkGeos: THREE.BufferGeometry[] = [];
    const waterGeos: THREE.BufferGeometry[] = [];
    const neemCenters: THREE.Vector3[] = [];
    const gulmoharCenters: THREE.Vector3[] = [];
    const palmCenters: THREE.Vector3[] = [];
    const benchPlacements: { x: number; z: number; rotY: number }[] = [];

    for (const area of areas) {
      if (area.ring.length < 3) continue;
      const shape = new THREE.Shape();
      shape.moveTo(area.ring[0][0], -area.ring[0][1]);
      for (let i = 1; i < area.ring.length; i++) {
        shape.lineTo(area.ring[i][0], -area.ring[i][1]);
      }
      shape.closePath();

      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      if (!geo.getAttribute('position') || geo.getAttribute('position').count === 0) continue;

      if (area.kind === 'water') {
        geo.translate(0, 0.015, 0);
        waterGeos.push(this.ensureStandardAttribs(geo));
      } else {
        geo.translate(0, 0.02, 0);
        parkGeos.push(this.ensureStandardAttribs(geo));

        let minX = Infinity,
          maxX = -Infinity,
          minZ = Infinity,
          maxZ = -Infinity;
        for (const [x, z] of area.ring) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        const spanX = maxX - minX;
        const spanZ = maxZ - minZ;
        const count = Math.min(72, Math.max(5, Math.floor((spanX * spanZ) / 620)));
        for (let i = 0; i < count; i++) {
          const tx = minX + (0.08 + Math.random() * 0.84) * spanX;
          const tz = minZ + (0.08 + Math.random() * 0.84) * spanZ;
          if (this.pointInPolygon(tx, tz, area.ring)) {
            if (i % 7 === 0) palmCenters.push(new THREE.Vector3(tx, 0, tz));
            else if (i % 4 === 1) gulmoharCenters.push(new THREE.Vector3(tx, 0, tz));
            else neemCenters.push(new THREE.Vector3(tx, 0, tz));
          }
        }

        // Park benches set just inside the boundary, facing the lawn/interior
        let cSumX = 0;
        let cSumZ = 0;
        for (const [rx, rz] of area.ring) {
          cSumX += rx;
          cSumZ += rz;
        }
        const centX = cSumX / area.ring.length;
        const centZ = cSumZ / area.ring.length;
        const maxBenches = Math.min(8, Math.max(2, Math.floor((spanX + spanZ) / 130)));
        let placedBenches = 0;
        const nRing = area.ring.length;
        for (let e = 0; e < nRing && placedBenches < maxBenches; e++) {
          const [ax, az] = area.ring[e];
          const [bx2, bz2] = area.ring[(e + 1) % nRing];
          const edgeLen = Math.hypot(bx2 - ax, bz2 - az);
          if (edgeLen < 26 || edgeLen > 260) continue;
          const mx = (ax + bx2) * 0.5;
          const mz = (az + bz2) * 0.5;
          const towardX = centX - mx;
          const towardZ = centZ - mz;
          const towardLen = Math.hypot(towardX, towardZ);
          if (towardLen < 8) continue;
          const inset = Math.min(7, Math.max(3, towardLen * 0.06));
          const bxPos = mx + (towardX / towardLen) * inset;
          const bzPos = mz + (towardZ / towardLen) * inset;
          if (!this.pointInPolygon(bxPos, bzPos, area.ring)) continue;
          benchPlacements.push({
            x: bxPos,
            z: bzPos,
            rotY: Math.atan2(towardX, towardZ),
          });
          placedBenches++;
        }
      }
    }

    if (parkGeos.length > 0) {
      const merged = mergeGeometries(parkGeos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, this.parkMaterial);
        mesh.receiveShadow = true;
        parent.add(mesh);
      }
    }

    if (waterGeos.length > 0) {
      const merged = mergeGeometries(waterGeos, false);
      if (merged) {
        const mesh = new THREE.Mesh(merged, this.waterMaterial);
        mesh.receiveShadow = true;
        parent.add(mesh);
      }
    }

    if (neemCenters.length > 0) this.buildNeemTrees(neemCenters, detailGroup, false);
    if (gulmoharCenters.length > 0) this.buildNeemTrees(gulmoharCenters, detailGroup, true);
    if (palmCenters.length > 0) this.buildPalmTrees(palmCenters, detailGroup);
    if (benchPlacements.length > 0) this.buildParkBenches(benchPlacements, detailGroup);
  }

  private buildParkBenches(benches: { x: number; z: number; rotY: number }[], parent: THREE.Group): void {
    const seat = new THREE.BoxGeometry(1.9, 0.1, 0.52);
    seat.translate(0, 0.46, 0);
    const back = new THREE.BoxGeometry(1.9, 0.46, 0.09);
    back.rotateX(-0.14);
    back.translate(0, 0.80, -0.27);
    const legL = new THREE.BoxGeometry(0.14, 0.46, 0.48);
    legL.translate(-0.76, 0.23, 0);
    const legR = new THREE.BoxGeometry(0.14, 0.46, 0.48);
    legR.translate(0.76, 0.23, 0);
    const benchGeo = mergeGeometries([seat, back, legL, legR], false)!;
    const benchMat = new THREE.MeshStandardMaterial({ color: 0x9a6a3c, roughness: 0.86, metalness: 0.02 });
    const inst = new THREE.InstancedMesh(benchGeo, benchMat, benches.length);
    inst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    benches.forEach((b, idx) => {
      dummy.position.set(b.x, 0.02, b.z);
      dummy.rotation.set(0, b.rotY, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.computeBoundingSphere();
    parent.add(inst);
  }

  private buildNeemTrees(positions: THREE.Vector3[], parent: THREE.Group, isGulmohar = false): void {
    const trunkGeo = new THREE.CylinderGeometry(0.14, 0.32, 3.6, 8);
    trunkGeo.translate(0, 1.8, 0);
    const branch1 = new THREE.CylinderGeometry(0.06, 0.12, 1.6, 6);
    branch1.rotateZ(0.55);
    branch1.translate(-0.55, 3.3, 0);
    const branch2 = new THREE.CylinderGeometry(0.06, 0.12, 1.5, 6);
    branch2.rotateZ(-0.52);
    branch2.translate(0.52, 3.2, 0.25);
    const fullTrunk = mergeGeometries(
      [
        this.ensureStandardAttribs(trunkGeo),
        this.ensureStandardAttribs(branch1),
        this.ensureStandardAttribs(branch2),
      ],
      false
    )!;
    const trunkMat = new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      normalMap: this.textures.barkNormal,
      normalScale: new THREE.Vector2(0.8, 0.8),
      roughnessMap: this.textures.barkRough,
      roughness: 0.94,
    });

    // Crossed botanical alpha-tested leaf cards for realistic Indian Neem/Banyan canopy
    const cardGeos: THREE.BufferGeometry[] = [];
    const cardOffsets: [number, number, number, number, number][] = [
      [0, 4.7, 0, 0, 3.8],
      [0, 4.7, 0, Math.PI * 0.33, 3.8],
      [0, 4.7, 0, Math.PI * 0.66, 3.8],
      [0.9, 4.1, 0.5, 0.2, 2.7],
      [-0.9, 4.2, -0.4, 1.1, 2.7],
      [0, 5.2, 0, 0.5, 3.0],
    ];
    for (const [cx, cy, cz, ry, sz] of cardOffsets) {
      const p = new THREE.PlaneGeometry(sz, sz * 0.85);
      p.rotateY(ry);
      p.translate(cx, cy, cz);
      cardGeos.push(this.ensureStandardAttribs(p));
    }
    const horizCanopy = new THREE.PlaneGeometry(3.6, 3.6);
    horizCanopy.rotateX(-Math.PI / 2);
    horizCanopy.translate(0, 4.65, 0);
    cardGeos.push(this.ensureStandardAttribs(horizCanopy));

    const crownGeo = mergeGeometries(cardGeos, false)!;
    const crownMat = new THREE.MeshStandardMaterial({
      map: isGulmohar ? this.textures.gulmoharMap : this.textures.leafMap,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      roughness: 0.82,
    });

    const trunks = new THREE.InstancedMesh(fullTrunk, trunkMat, positions.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, positions.length);
    trunks.castShadow = true;
    crowns.castShadow = true;
    crowns.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    positions.forEach((p, idx) => {
      const scale = 0.82 + ((idx * 37) % 10) * 0.055;
      dummy.position.copy(p);
      dummy.rotation.y = (idx * 1.9) % (Math.PI * 2);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
      crowns.setMatrixAt(idx, dummy.matrix);
      color.setHSL(0.28 + ((idx % 5) - 2) * 0.015, 0.24, 0.85 + (idx % 3) * 0.06);
      crowns.setColorAt(idx, color);
    });
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;

    parent.add(trunks, crowns);
  }

  private buildPalmTrees(positions: THREE.Vector3[], parent: THREE.Group): void {
    const trunkGeo = new THREE.CylinderGeometry(0.13, 0.26, 6.4, 7);
    trunkGeo.translate(0, 3.2, 0);
    const trunkMat = new THREE.MeshStandardMaterial({
      map: this.textures.barkMap,
      normalMap: this.textures.barkNormal,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: this.textures.barkRough,
      roughness: 0.92,
    });

    const fronds: THREE.BufferGeometry[] = [];
    for (let i = 0; i < 8; i++) {
      const leaf = new THREE.PlaneGeometry(1.1, 3.1, 1, 3);
      // Natural arch droop along frond length
      const pos = leaf.getAttribute('position');
      for (let k = 0; k < pos.count; k++) {
        const y = pos.getY(k) + 1.55;
        const t = y / 3.1;
        pos.setY(k, 6.2 + Math.sin(t * 2.2) * 0.55 - t * t * 0.85);
        pos.setZ(k, y);
      }
      leaf.computeVertexNormals();
      leaf.rotateY((i * Math.PI) / 4);
      fronds.push(this.ensureStandardAttribs(leaf));
    }
    const crownGeo = mergeGeometries(fronds, false)!;
    const crownMat = new THREE.MeshStandardMaterial({
      map: this.textures.leafMap,
      alphaTest: 0.28,
      side: THREE.DoubleSide,
      roughness: 0.78,
    });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, positions.length);
    const crowns = new THREE.InstancedMesh(crownGeo, crownMat, positions.length);
    trunks.castShadow = true;
    crowns.castShadow = true;

    const dummy = new THREE.Object3D();
    positions.forEach((p, idx) => {
      const s = 0.85 + (idx % 4) * 0.1;
      dummy.position.copy(p);
      dummy.rotation.y = (idx * 2.1) % (Math.PI * 2);
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);
      crowns.setMatrixAt(idx, dummy.matrix);
    });

    parent.add(trunks, crowns);
  }

  private buildRoadsAndBridges(
    chunk: OsmChunk,
    parent: THREE.Group,
    minorGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[],
    lampPlacements: LampPlacement[],
    utilityPlacements: LampPlacement[],
    wireSegments: [THREE.Vector3, THREE.Vector3][]
  ): RoadClearance {
    const roads = chunk.roads;
    const buckets: THREE.BufferGeometry[][] = [[], [], [], [], []];
    const clearance = new RoadClearance(roads);
    const swPos: number[] = [];
    const swNorm: number[] = [];
    const swUv: number[] = [];
    const swIdx: number[] = [];
    let swVert = 0;
    const railGeos: THREE.BufferGeometry[] = [];
    const steelGuardGeos: THREE.BufferGeometry[] = [];
    const expJointGeos: THREE.BufferGeometry[] = [];
    const tunnelLightGeos: THREE.BufferGeometry[] = [];
    const pillarPositions: { x: number; z: number; height: number; yaw: number; spanW: number }[] = [];
    const avenueTreePositions: THREE.Vector3[] = [];
    const stallPlacements: { x: number; z: number; yaw: number }[] = [];
    const parkedPlacements: { x: number; z: number; yaw: number; isBike: boolean }[] = [];
    const intersectionCounts = new Map<string, { x: number; z: number; count: number; maxW: number }>();

    const bridgeEndpointCounts = new Map<string, number>();
    const snap = (x: number, z: number) => `${Math.round(x)},${Math.round(z)}`;
    for (const r of roads) {
      if (!r.bridge || r.points.length < 2) continue;
      const first = r.points[0];
      const last = r.points[r.points.length - 1];
      bridgeEndpointCounts.set(snap(first[0], first[1]), (bridgeEndpointCounts.get(snap(first[0], first[1])) || 0) + 1);
      bridgeEndpointCounts.set(snap(last[0], last[1]), (bridgeEndpointCounts.get(snap(last[0], last[1])) || 0) + 1);
    }

    let lampAccum = 0;
    let poleAccum = 0;

    for (const road of roads) {
      if (road.points.length < 2) continue;

      const isFoot =
        road.highway === 'footway' ||
        road.highway === 'path' ||
        road.highway === 'pedestrian' ||
        road.highway === 'cycleway';
      const isMajor =
        road.highway === 'trunk' ||
        road.highway === 'motorway' ||
        road.highway === 'primary' ||
        road.highway === 'secondary';
      const isUtilityStreet =
        !road.elevations &&
        !isMajor &&
        !isFoot &&
        !road.bridge &&
        (road.highway === 'tertiary' || road.highway === 'residential');
      const hasSidewalks =
        !road.elevations &&
        !road.bridge &&
        (isMajor || road.highway === 'tertiary' || road.highway === 'residential');

      let prevPolePos: THREE.Vector3 | null = null;

      const bucketIdx = road.bridge || road.elevations ? 0 : isFoot ? 2 : isMajor ? 0 : 1;
      const halfW = road.width * 0.5;

      // Track intersections for smooth junction asphalt discs & crosswalks
      if (!road.bridge && !road.elevations && !isFoot) {
        for (const [px, pz] of [road.points[0], road.points[road.points.length - 1]]) {
          const k = `${Math.round(px / 3) * 3},${Math.round(pz / 3) * 3}`;
          const rec = intersectionCounts.get(k);
          if (rec) {
            rec.count++;
            rec.maxW = Math.max(rec.maxW, halfW);
          } else {
            intersectionCounts.set(k, { x: px, z: pz, count: 1, maxW: halfW });
          }
        }
      }

      const heights = new Array<number>(road.points.length).fill(0.04);
      if (road.bridge) {
        const BRIDGE_H = 5.2;
        const pts = road.points;
        const startShared = (bridgeEndpointCounts.get(snap(pts[0][0], pts[0][1])) || 0) > 1;
        const endShared = (bridgeEndpointCounts.get(snap(pts[pts.length - 1][0], pts[pts.length - 1][1])) || 0) > 1;

        const cumDist = [0];
        for (let i = 1; i < pts.length; i++) {
          cumDist.push(cumDist[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        }
        const totalLen = cumDist[cumDist.length - 1];
        const rampLen = Math.min(28, totalLen * 0.3);

        for (let i = 0; i < pts.length; i++) {
          let tStart = 1;
          let tEnd = 1;
          if (!startShared && totalLen > 24) tStart = Math.min(1, cumDist[i] / rampLen);
          if (!endShared && totalLen > 24) tEnd = Math.min(1, (totalLen - cumDist[i]) / rampLen);
          heights[i] = 0.05 + Math.min(tStart, tEnd) * (BRIDGE_H - 0.05);
        }
      }
      if (road.elevations?.length === heights.length) {
        road.elevations.forEach((y,i) => heights[i]=y);
      }

      const positions: number[] = [];
      const normals: number[] = [];
      const uvs: number[] = [];
      const indices: number[] = [];
      let vOffset = 0;
      let uvDist = 0;

      for (let i = 0; i < road.points.length - 1; i++) {
        const [x1, z1] = road.points[i];
        const [x2, z2] = road.points[i + 1];
        const y1 = heights[i];
        const y2 = heights[i + 1];

        const dx = x2 - x1;
        const dz = z2 - z1;
        const horizLen = Math.hypot(dx, dz);
        if (horizLen < 0.25) continue;

        const nx = -dz / horizLen;
        const nz = dx / horizLen;

        positions.push(
          x1 - nx * halfW, y1, z1 - nz * halfW,
          x1 + nx * halfW, y1, z1 + nz * halfW,
          x2 + nx * halfW, y2, z2 + nz * halfW,
          x2 - nx * halfW, y2, z2 - nz * halfW
        );

        const dy = y2 - y1;
        const len3 = Math.hypot(horizLen, dy);
        const upX = (-dx / len3) * (dy / len3);
        const upY = horizLen / len3;
        const upZ = (-dz / len3) * (dy / len3);
        for (let k = 0; k < 4; k++) normals.push(upX, upY, upZ);

        const v0 = uvDist / 12;
        uvDist += horizLen;
        const v1 = uvDist / 12;
        uvs.push(0, v0, 1, v0, 1, v1, 0, v1);

        indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
        vOffset += 4;

        // Realistic raised sidewalks with vertical curb lip flanking roads
        if (hasSidewalks && horizLen > 1.5) {
          const swWidth = isMajor ? 2.1 : 1.35;
          const swY = 0.12;
          const vLen = horizLen / 4;
          for (const side of [-1, 1]) {
            const innerOff = halfW * side;
            const outerOff = (halfW + swWidth) * side;
            const a = Math.min(innerOff, outerOff);
            const b = Math.max(innerOff, outerOff);
            const mid = (a + b) / 2;
            const spans = clearance.intervals(road,
              [x1 + nx * mid, z1 + nz * mid], [x2 + nx * mid, z2 + nz * mid], swWidth / 2);
            for (const [start, end] of spans) {
            if ((end - start) * horizLen < 0.3) continue;
            const ax = x1 + dx * start, az = z1 + dz * start;
            const bx = x1 + dx * end, bz = z1 + dz * end;
            // Top surface quad
            swPos.push(
              ax + nx * a, swY, az + nz * a,
              ax + nx * b, swY, az + nz * b,
              bx + nx * b, swY, bz + nz * b,
              bx + nx * a, swY, bz + nz * a
            );
            swNorm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
            swUv.push(0, 0, 1, 0, 1, vLen, 0, vLen);
            swIdx.push(swVert, swVert + 1, swVert + 2, swVert, swVert + 2, swVert + 3);
            swVert += 4;

            // Vertical concrete curb drop down to asphalt level
            const curbX = nx * innerOff;
            const curbZ = nz * innerOff;
            swPos.push(
              ax + curbX, 0.0, az + curbZ,
              ax + curbX, swY, az + curbZ,
              bx + curbX, swY, bz + curbZ,
              bx + curbX, 0.0, bz + curbZ
            );
            swNorm.push(-nx * side, 0, -nz * side, -nx * side, 0, -nz * side, -nx * side, 0, -nz * side, -nx * side, 0, -nz * side);
            swUv.push(0, 0, 0.15, 0, 0.15, vLen, 0, vLen);
            swIdx.push(swVert, swVert + 1, swVert + 2, swVert, swVert + 2, swVert + 3);
            swVert += 4;
            }
          }
        }

        // Streetlamps, regional avenue trees, roadside stalls & parked vehicles (never inside roadways/roundabouts)
        if (isMajor && !road.bridge && !road.elevations && !road.roundabout) {
          lampAccum += horizLen;
          if (lampAccum >= 38) {
            lampAccum = 0;
            const roadYaw = Math.atan2(dx, dz);
            const nearEnd = horizLen < 12;
            const lx = x1 + nx * (halfW + 0.9);
            const lz = z1 + nz * (halfW + 0.9);
            if (!clearance.overlapsRoad(lx, lz, 0.65)) {
              lampPlacements.push({
                pos: new THREE.Vector3(lx, 0, lz),
                yaw: Math.atan2(-nx, -nz),
              });
            }
            if (road.highway === 'trunk' || road.highway === 'primary' || road.highway === 'secondary') {
              const tx = x1 - nx * (halfW + 1.55);
              const tz = z1 - nz * (halfW + 1.55);
              if (!clearance.overlapsRoad(tx, tz, 1.45)) {
                avenueTreePositions.push(new THREE.Vector3(tx, 0, tz));
              }
              const seed = Math.abs(Math.round(x1 + z1));
              if (!nearEnd && road.highway !== 'trunk' && seed % 5 === 0) {
                const sx = x1 + nx * (halfW + 1.65);
                const sz = z1 + nz * (halfW + 1.65);
                if (!clearance.overlapsRoad(sx, sz, 1.85)) {
                  stallPlacements.push({ x: sx, z: sz, yaw: roadYaw });
                }
              } else if (!nearEnd && !road.oneway && road.highway !== 'trunk' && seed % 3 === 1) {
                parkedPlacements.push({
                  x: x1 - nx * (halfW - 0.85),
                  z: z1 - nz * (halfW - 0.85),
                  yaw: roadYaw,
                  isBike: seed % 2 === 0,
                });
              }
            }
          }
        }

        // Indian concrete electricity poles & overhead lines along local streets (strictly clear of cross-roads)
        if (isUtilityStreet && !road.roundabout) {
          poleAccum += horizLen;
          if (poleAccum >= 46) {
            poleAccum = 0;
            const pxPos = x1 + nx * (halfW + 1.15);
            const pzPos = z1 + nz * (halfW + 1.15);
            if (!clearance.overlapsRoad(pxPos, pzPos, 0.9)) {
              const pPos = new THREE.Vector3(pxPos, 0, pzPos);
              utilityPlacements.push({ pos: pPos, yaw: Math.atan2(dx, dz) });
              if (prevPolePos && prevPolePos.distanceTo(pPos) < 95) {
                wireSegments.push([prevPolePos, pPos]);
              }
              prevPolePos = pPos;
            }
          }
        }

        const isElevated = road.bridge || road.layer >= 1;

        // Profiled lower roads & underpasses: sloped decks, retaining walls, tunnel ceiling & drainage
        if (road.elevations && !isElevated) {
          const mx = (x1 + x2) * 0.5;
          const mz = (z1 + z2) * 0.5;
          const my = (y1 + y2) * 0.5;
          const yaw = Math.atan2(dx, dz);
          const pitch = -Math.atan2(dy, horizLen);
          bodies.push(this.physics.addStaticBox(mx, my - 0.2, mz, halfW + 0.6, 0.2, len3 * 0.5 + 0.06, yaw, pitch, COLLISION_GROUPS.BRIDGE));
          if (Math.min(y1, y2) < -0.1) {
            for (const side of [-1, 1]) {
              const height = Math.max(0.35, -my + 0.55);
              const wx = mx + nx * (halfW + 0.62) * side;
              const wz = mz + nz * (halfW + 0.62) * side;
              if (clearance.overlapsRoad(wx, wz, 0.35)) continue;
              const wall = new THREE.BoxGeometry(0.28, height, horizLen + 0.05);
              wall.rotateY(yaw);
              wall.translate(wx, my + height * 0.5, wz);
              railGeos.push(this.ensureStandardAttribs(wall));
              bodies.push(this.physics.addStaticBox(wx, my + height * 0.5, wz, 0.14, height * 0.5, horizLen * 0.5 + 0.03, yaw, 0, COLLISION_GROUPS.BRIDGE));
            }
            // Sidewalk stormwater trench drain strip on depressed tunnel floor
            const drain = new THREE.BoxGeometry(0.32, 0.03, horizLen);
            drain.rotateX(pitch);
            drain.rotateY(yaw);
            drain.translate(mx + nx * (halfW - 0.35), my + 0.02, mz + nz * (halfW - 0.35));
            expJointGeos.push(this.ensureStandardAttribs(drain));
          }
          // Overhead box-culvert concrete roof ceiling + ceiling LED lights ONLY where an actual surface crossing road passes above
          const ux = dx / horizLen;
          const uz = dz / horizLen;
          if ((road.tunnel === 'yes' || road.layer < 0) && Math.max(y1, y2) < -2.6 && clearance.overlapsSurfaceCrossingRoad(road, mx, mz, ux, uz, 2.5)) {
            const ceiling = new THREE.BoxGeometry(halfW * 2 + 1.2, 0.48, horizLen + 0.25);
            ceiling.rotateY(yaw);
            ceiling.translate(mx, -0.26, mz);
            railGeos.push(this.ensureStandardAttribs(ceiling));
            bodies.push(this.physics.addStaticBox(mx, -0.26, mz, halfW + 0.55, 0.24, horizLen * 0.5 + 0.08, yaw, 0, COLLISION_GROUPS.BRIDGE));

            if (horizLen > 2.5) {
              const lightStrip = new THREE.BoxGeometry(0.24, 0.08, Math.min(3.6, horizLen * 0.6));
              lightStrip.rotateY(yaw);
              lightStrip.translate(mx, -0.54, mz);
              tunnelLightGeos.push(this.ensureStandardAttribs(lightStrip));
            }
          }
        } else if ((road.covered === 'yes' || road.tunnel === 'building_passage') && road.layer >= 0 && Math.min(y1, y2) > -0.5) {
          // Ground-level covered passageways / building passages: overhead concrete soffit deck at 4.6m
          const mx = (x1 + x2) * 0.5;
          const mz = (z1 + z2) * 0.5;
          const yaw = Math.atan2(dx, dz);
          const slab = new THREE.BoxGeometry(halfW * 2 + 1.4, 0.45, horizLen + 0.1);
          slab.rotateY(yaw);
          slab.translate(mx, 4.65, mz);
          railGeos.push(this.ensureStandardAttribs(slab));
          for (const side of [-1, 1]) {
            const col = new THREE.BoxGeometry(0.45, 4.5, 0.45);
            col.rotateY(yaw);
            col.translate(mx + nx * (halfW + 0.45) * side, 2.25, mz + nz * (halfW + 0.45) * side);
            railGeos.push(this.ensureStandardAttribs(col));
          }
        }

        // Bridge & multi-level flyover physics deck (layer=1 / layer=2), side NJ crash barriers, guardrails & piers
        if (isElevated && (y1 > 0.25 || y2 > 0.25)) {
          const midX = (x1 + x2) * 0.5;
          const midY = (y1 + y2) * 0.5;
          const midZ = (z1 + z2) * 0.5;
          const segLen3 = Math.hypot(horizLen, dy);
          const yaw = Math.atan2(dx, dz);
          const pitch = -Math.atan2(dy, horizLen);

          bodies.push(
            this.physics.addStaticBox(
              midX,
              midY - 0.3,
              midZ,
              halfW,
              0.3,
              segLen3 * 0.5 + 0.25,
              yaw,
              pitch,
              COLLISION_GROUPS.BRIDGE
            )
          );

          // Solid concrete New Jersey safety crash barriers + top tubular steel guardrails on both bridge edges
          for (const side of [-1, 1]) {
            const wall = new THREE.BoxGeometry(0.42, 0.92, segLen3 + 0.16);
            wall.rotateX(pitch);
            wall.rotateY(yaw);
            wall.translate(
              midX + nx * (halfW - 0.18) * side,
              midY + 0.46,
              midZ + nz * (halfW - 0.18) * side
            );
            railGeos.push(this.ensureStandardAttribs(wall));

            const pipe = new THREE.BoxGeometry(0.1, 0.1, segLen3 + 0.16);
            pipe.rotateX(pitch);
            pipe.rotateY(yaw);
            pipe.translate(
              midX + nx * (halfW - 0.18) * side,
              midY + 1.12,
              midZ + nz * (halfW - 0.18) * side
            );
            steelGuardGeos.push(this.ensureStandardAttribs(pipe));

            // Side barrier collider prevents vehicles falling off flyover while leaving ground underneath clear
            bodies.push(
              this.physics.addStaticBox(
                midX + nx * (halfW - 0.18) * side,
                midY + 0.56,
                midZ + nz * (halfW - 0.18) * side,
                0.24,
                0.56,
                segLen3 * 0.5 + 0.12,
                yaw,
                pitch,
                COLLISION_GROUPS.BRIDGE
              )
            );
          }

          // Central Jersey divider on wide two-way flyovers
          if (!road.oneway && halfW >= 4.8) {
            const cDiv = new THREE.BoxGeometry(0.36, 0.68, segLen3 + 0.1);
            cDiv.rotateX(pitch);
            cDiv.rotateY(yaw);
            cDiv.translate(midX, midY + 0.34, midZ);
            railGeos.push(this.ensureStandardAttribs(cDiv));
            bodies.push(
              this.physics.addStaticBox(
                midX,
                midY + 0.34,
                midZ,
                0.22,
                0.38,
                segLen3 * 0.5 + 0.08,
                yaw,
                pitch,
                COLLISION_GROUPS.BRIDGE
              )
            );
          }

          // Transverse metal bridge expansion joints at structural spans
          if (i % 3 === 0 || i === 0 || i === road.points.length - 2) {
            const ej = new THREE.BoxGeometry(halfW * 2 - 0.72, 0.04, 0.24);
            ej.rotateX(pitch);
            ej.rotateY(yaw);
            ej.translate(x1, y1 + 0.035, z1);
            expJointGeos.push(this.ensureStandardAttribs(ej));
          }

          if (midY > 1.2) {
            const soffit = new THREE.BoxGeometry(halfW * 1.85, 0.42, segLen3 + 0.15);
            soffit.rotateX(pitch);
            soffit.rotateY(yaw);
            soffit.translate(midX, midY - 0.24, midZ);
            railGeos.push(this.ensureStandardAttribs(soffit));
          }

          if (midY > 2.2 && i % 2 === 0) {
            pillarPositions.push({ x: midX, z: midZ, height: midY - 0.3, yaw, spanW: Math.max(4.4, halfW * 1.6) });
          }
        } else if (isElevated && (y1 > 0.06 || y2 > 0.06)) {
          const midX = (x1 + x2) * 0.5;
          const midY = (y1 + y2) * 0.5;
          const midZ = (z1 + z2) * 0.5;
          const segLen3 = Math.hypot(horizLen, dy);
          const yaw = Math.atan2(dx, dz);
          const pitch = -Math.atan2(dy, horizLen);
          bodies.push(
            this.physics.addStaticBox(
              midX,
              midY - 0.25,
              midZ,
              halfW,
              0.25,
              segLen3 * 0.5 + 0.2,
              yaw,
              pitch,
              COLLISION_GROUPS.BRIDGE
            )
          );
        }
      }

      if (positions.length > 0) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices);
        buckets[bucketIdx].push(this.ensureStandardAttribs(geo));
      }
    }

    // Intersection junction discs + zebra crosswalk bars at major 3+/4-way crossings
    for (const junc of intersectionCounts.values()) {
      if (junc.count < 3) continue;
      const pad = new THREE.CircleGeometry(junc.maxW + 0.6, 14);
      pad.rotateX(-Math.PI / 2);
      pad.translate(junc.x, 0.045, junc.z);
      buckets[1].push(this.ensureStandardAttribs(pad));

      if (junc.maxW >= 4.4) {
        for (let s = -2; s <= 2; s++) {
          const stripe = new THREE.PlaneGeometry(0.55, 2.3);
          stripe.rotateX(-Math.PI / 2);
          stripe.translate(junc.x + s * 1.1, 0.06, junc.z + junc.maxW + 1.5);
          buckets[4].push(this.ensureStandardAttribs(stripe));
        }
      }
    }

    if (swPos.length > 0) {
      const swGeo = new THREE.BufferGeometry();
      swGeo.setAttribute('position', new THREE.Float32BufferAttribute(swPos, 3));
      swGeo.setAttribute('normal', new THREE.Float32BufferAttribute(swNorm, 3));
      swGeo.setAttribute('uv', new THREE.Float32BufferAttribute(swUv, 2));
      swGeo.setIndex(swIdx);
      const swMesh = new THREE.Mesh(swGeo, this.roadMaterials[2]);
      swMesh.receiveShadow = true;
      minorGroup.add(swMesh);
    }

    buckets.forEach((geos, idx) => {
      if (geos.length === 0) return;
      const merged = mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, this.roadMaterials[idx]);
      mesh.receiveShadow = true;
      if (idx === 1 || idx === 2) {
        minorGroup.add(mesh);
      } else {
        parent.add(mesh);
      }
    });

    if (railGeos.length > 0) {
      const mergedRails = mergeGeometries(railGeos, false);
      if (mergedRails) {
        const mesh = new THREE.Mesh(mergedRails, this.bridgeRailMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        parent.add(mesh);
      }
    }

    if (steelGuardGeos.length > 0 || expJointGeos.length > 0) {
      const allSteel = [...steelGuardGeos, ...expJointGeos];
      const mergedSteel = mergeGeometries(allSteel, false);
      for (const g of allSteel) g.dispose();
      if (mergedSteel) {
        const steelMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.42, metalness: 0.72 });
        const mesh = new THREE.Mesh(mergedSteel, steelMat);
        mesh.receiveShadow = true;
        parent.add(mesh);
      }
    }

    if (tunnelLightGeos.length > 0) {
      const mergedLights = mergeGeometries(tunnelLightGeos, false);
      for (const g of tunnelLightGeos) g.dispose();
      if (mergedLights) {
        parent.add(new THREE.Mesh(mergedLights, this.lampBulbMaterial));
      }
    }

    if (pillarPositions.length > 0) {
      const pillarGeo = new THREE.CylinderGeometry(0.68, 0.84, 1, 10);
      pillarGeo.translate(0, 0.5, 0);
      const capGeo = new THREE.BoxGeometry(1, 0.65, 1.35);
      const inst = new THREE.InstancedMesh(pillarGeo, this.bridgeRailMaterial, pillarPositions.length);
      const capInst = new THREE.InstancedMesh(capGeo, this.bridgeRailMaterial, pillarPositions.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      capInst.castShadow = true;
      capInst.receiveShadow = true;
      const dummy = new THREE.Object3D();
      pillarPositions.forEach((p, idx) => {
        dummy.position.set(p.x, 0, p.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, p.height, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(p.x, p.height - 0.12, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(p.spanW, 1, 1);
        dummy.updateMatrix();
        capInst.setMatrixAt(idx, dummy.matrix);

        bodies.push(this.physics.addStaticBox(p.x, p.height * 0.5, p.z, 0.72, p.height * 0.5, 0.72));
      });
      parent.add(inst, capInst);
    }

    // Build divided medians, signals, crosswalks, signs, park/water fences, underpasses, airport & railway infra
    const infraLamps: InfraLampPlacement[] = [];
    this.infraBuilder.buildRoadInfrastructure(
      chunk,
      roads,
      clearance,
      intersectionCounts,
      parent,
      minorGroup,
      detailGroup,
      bodies,
      infraLamps
    );
    for (const il of infraLamps) {
      lampPlacements.push({ pos: il.pos, yaw: il.yaw });
    }

    if (avenueTreePositions.length > 0) {
      const avNeem: THREE.Vector3[] = [];
      const avGulmohar: THREE.Vector3[] = [];
      const avPalm: THREE.Vector3[] = [];
      avenueTreePositions.forEach((p, i) => {
        if (i % 7 === 0) avPalm.push(p);
        else if (i % 3 === 1) avGulmohar.push(p);
        else avNeem.push(p);
      });
      if (avNeem.length > 0) this.buildNeemTrees(avNeem, detailGroup, false);
      if (avGulmohar.length > 0) this.buildNeemTrees(avGulmohar, detailGroup, true);
      if (avPalm.length > 0) this.buildPalmTrees(avPalm, detailGroup);
    }

    if (stallPlacements.length > 0) {
      this.buildRoadsideStalls(stallPlacements, detailGroup);
    }
    if (parkedPlacements.length > 0) {
      this.buildParkedVehicles(parkedPlacements, detailGroup);
    }
    return clearance;
  }

  private buildRoadsideStalls(
    stalls: { x: number; z: number; yaw: number }[],
    parent: THREE.Group
  ): void {
    const baseGeo = new THREE.BoxGeometry(1.7, 0.95, 0.9);
    baseGeo.translate(0, 0.52, 0);
    const roofGeo = new THREE.BoxGeometry(2.1, 0.12, 1.35);
    roofGeo.rotateX(0.14);
    roofGeo.translate(0, 2.05, 0);
    const postGeo = new THREE.BoxGeometry(0.08, 1.95, 0.08);
    const p1 = postGeo.clone().translate(-0.78, 1.0, -0.38);
    const p2 = postGeo.clone().translate(0.78, 1.0, -0.38);

    const frameGeo = mergeGeometries(
      [this.ensureStandardAttribs(baseGeo), this.ensureStandardAttribs(p1), this.ensureStandardAttribs(p2)],
      false
    )!;
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x7c4a2d, roughness: 0.85 });
    const awningMat = new THREE.MeshStandardMaterial({ color: 0x0ea5e9, roughness: 0.65 });

    const frames = new THREE.InstancedMesh(frameGeo, frameMat, stalls.length);
    const roofs = new THREE.InstancedMesh(roofGeo, awningMat, stalls.length);
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const awningPalette = [0x0284c7, 0x16a34a, 0xd97706, 0xdc2626, 0x7c3aed];
    stalls.forEach((s, i) => {
      dummy.position.set(s.x, 0.05, s.z);
      dummy.rotation.set(0, s.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      frames.setMatrixAt(i, dummy.matrix);
      roofs.setMatrixAt(i, dummy.matrix);
      color.setHex(awningPalette[i % awningPalette.length]);
      roofs.setColorAt(i, color);
    });
    if (roofs.instanceColor) roofs.instanceColor.needsUpdate = true;
    parent.add(frames, roofs);
  }

  private buildParkedVehicles(
    spots: { x: number; z: number; yaw: number; isBike: boolean }[],
    parent: THREE.Group
  ): void {
    const cars = spots.filter((s) => !s.isBike);
    const bikes = spots.filter((s) => s.isBike);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();

    if (cars.length > 0) {
      const carGeo = new THREE.BoxGeometry(1.65, 1.05, 3.6);
      carGeo.translate(0, 0.65, 0);
      const carMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.25, clearcoat: 0.7 });
      const inst = new THREE.InstancedMesh(carGeo, carMat, cars.length);
      inst.castShadow = true;
      const palette = [0xe2e8f0, 0x94a3b8, 0xdc2626, 0x2563eb, 0xfacc15, 0x1e293b];
      cars.forEach((c, i) => {
        dummy.position.set(c.x, 0, c.z);
        dummy.rotation.set(0, c.yaw, 0);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        col.setHex(palette[i % palette.length]);
        inst.setColorAt(i, col);
      });
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      parent.add(inst);
    }

    if (bikes.length > 0) {
      const bikeGeo = new THREE.BoxGeometry(0.55, 0.85, 1.75);
      bikeGeo.translate(0, 0.48, 0);
      const bikeMat = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, clearcoat: 0.6 });
      const inst = new THREE.InstancedMesh(bikeGeo, bikeMat, bikes.length);
      const palette = [0x18181b, 0xb91c1c, 0x0284c7, 0xd97706];
      bikes.forEach((b, i) => {
        dummy.position.set(b.x, 0, b.z);
        dummy.rotation.set(0, b.yaw + 0.35, 0);
        dummy.updateMatrix();
        inst.setMatrixAt(i, dummy.matrix);
        col.setHex(palette[i % palette.length]);
        inst.setColorAt(i, col);
      });
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      parent.add(inst);
    }
  }

  private buildBuildings(
    buildings: BuildingData[],
    clearance: RoadClearance,
    parent: THREE.Group,
    farParent: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): number {
    const buckets: THREE.BufferGeometry[][] = Array.from({ length: 10 }, () => []);
    const farBlocks: { cx: number; cy: number; cz: number; sx: number; sy: number; sz: number; rotY: number; colorHex: number }[] = [];
    const slopedRoofs: { cx: number; y: number; cz: number; sx: number; sy: number; sz: number; rotY: number; hipped: boolean }[] = [];
    const roofCaps: { cx: number; y: number; cz: number; sx: number; sz: number; rotY: number }[] = [];
    const roofProps: { x: number; y: number; z: number }[] = [];
    const mumties: { x: number; y: number; z: number; rotY: number }[] = [];
    const balconies: { x: number; y: number; z: number; sx: number; rotY: number }[] = [];
    const awnings: { x: number; y: number; z: number; sx: number; rotY: number; idx: number }[] = [];
    const compoundWalls: { x: number; y: number; z: number; sx: number; sz: number; rotY: number; collidable: boolean }[] = [];
    const compoundGates: { x: number; y: number; z: number; rotY: number }[] = [];
    const parkingStripes: { x: number; z: number; rotY: number }[] = [];
    const farPalette = [
      0xc9c2b6, 0xd8cfc0, 0xbfb6a8, 0xd9c7ad, 0xc7b299, 0xe0d6c8, 0xb7c0cc, 0xcbb7a6,
      0xd2cbc0, 0xbcc4c9,
    ];
    let renderedCount = 0;

    for (const b of buildings) {
      if (b.ring.length < 3 || REPLACED_LANDMARK_BUILDING_IDS.has(b.id)) continue;

      const shape = new THREE.Shape();
      shape.moveTo(b.ring[0][0], -b.ring[0][1]);
      for (let i = 1; i < b.ring.length; i++) {
        shape.lineTo(b.ring[i][0], -b.ring[i][1]);
      }
      shape.closePath();
      for (const ring of b.holes ?? []) {
        const hole = new THREE.Path();
        ring.forEach(([x, z], i) => i === 0 ? hole.moveTo(x, -z) : hole.lineTo(x, -z));
        hole.closePath();
        shape.holes.push(hole);
      }

      const depth = Math.max(0.1, b.height - b.minHeight);
      const geo = new THREE.ExtrudeGeometry(shape, {
        depth,
        bevelEnabled: false,
        steps: 1,
      });
      geo.rotateX(-Math.PI / 2);
      if (b.minHeight > 0) geo.translate(0, b.minHeight, 0);
      if (!geo.getAttribute('position') || geo.getAttribute('position').count === 0) continue;

      const uv = geo.getAttribute('uv');
      const pos = geo.getAttribute('position');
      const norm = geo.getAttribute('normal');
      for (let i = 0; i < uv.count; i++) {
        const ny = Math.abs(norm.getY(i));
        if (ny > 0.7) {
          uv.setXY(i, 0.02, 0.02);
        } else {
          const px = pos.getX(i);
          const py = pos.getY(i);
          const pz = pos.getZ(i);
          // Outward-facing horizontal tangent: readable on every facade.
          const horiz = px * norm.getZ(i) - pz * norm.getX(i);
          // Avoid wrapping the ground-floor shop/door strip onto upper storeys.
          uv.setXY(i, horiz / 13.8, (py - b.minHeight) / Math.max(14, depth + 0.05));
        }
      }
      uv.needsUpdate = true;

      const bid = Math.abs(b.id);
      let paletteIdx = [3, 6, 7][bid % 3];
      if (b.kind === 'office') {
        paletteIdx = 1;
      } else if (
        b.amenity === 'museum' ||
        b.amenity === 'temple' ||
        b.kind === 'civic' ||
        b.kind === 'public'
      ) {
        paletteIdx = 3;
      } else if (['commercial', 'shopping_complex', 'retail', 'shop', 'mall'].includes(b.kind)) {
        paletteIdx = [0, 4, 9][bid % 3];
      } else if (b.kind === 'warehouse' || b.kind === 'industrial') {
        paletteIdx = 8;
      }
      buckets[paletteIdx].push(this.ensureStandardAttribs(geo));
      renderedCount++;

      // Accurate physics collision (multi-box decomposition for complex footprints)
      const obb = this.computeOrientedBox(b.ring);
      if (obb.hx > 0.5 && obb.hz > 0.5) {
        const area = Math.abs(b.ring.reduce((s,p,i) => {
          const q=b.ring[(i+1)%b.ring.length]; return s+p[0]*q[1]-q[0]*p[1];
        },0))/2;
        if (b.holes?.length || area < 4*obb.hx*obb.hz*0.97) {
          // Courtyards stay open in physics as well as rendering.
          this.addFootprintPrisms(b, bodies);
        } else {
          this.addBuildingColliders(b.ring, b.minHeight, depth, obb, bodies);
        }

        const sinR = Math.sin(obb.rotY);
        const cosR = Math.cos(obb.rotY);

        // Far LOD2 proxy block (single instanced box per building)
        farBlocks.push({
          cx: obb.cx,
          cy: b.minHeight + depth * 0.5,
          cz: obb.cz,
          sx: obb.hx * 2,
          sy: depth,
          sz: obb.hz * 2,
          rotY: obb.rotY,
          colorHex: farPalette[paletteIdx % farPalette.length],
        });

        // Rooftop parapet trim, pitched roof forms, staircase mumty & Sintex water tanks (compact rect footprints only so roofs never overhang L-notches)
        const isCompactRect = !b.holes?.length && area >= 4 * obb.hx * obb.hz * 0.85;
        const roofShape = b.roof?.shape ?? 'flat';
        if (!b.buildingPart && isCompactRect && obb.hx > 2.2 && obb.hz > 2.2) {
          if (roofShape === 'gabled' || roofShape === 'hipped' || roofShape === 'pyramidal') {
            slopedRoofs.push({
              cx: obb.cx,
              y: b.minHeight + depth,
              cz: obb.cz,
              sx: obb.hx * 2.02,
              sy: Math.max(0.9, Math.min(2.2, b.roof?.height || 1.25)),
              sz: obb.hz * 2.02,
              rotY: obb.rotY,
              hipped: roofShape !== 'pyramidal',
            });
          } else {
            roofCaps.push({
              cx: obb.cx,
              y: b.minHeight + depth + 0.18,
              cz: obb.cz,
              sx: obb.hx * 1.9,
              sz: obb.hz * 1.9,
              rotY: obb.rotY,
            });
            if (bid % 2 === 0) {
              roofProps.push({ x: obb.cx + cosR * 0.9, y: b.minHeight + depth + 0.36, z: obb.cz - sinR * 0.9 });
            }
            if (depth >= 8.5 && obb.hx > 3.5 && obb.hz > 3.5 && bid % 2 === 1) {
              mumties.push({ x: obb.cx - cosR * 0.8, y: b.minHeight + depth + 1.15, z: obb.cz + sinR * 0.8, rotY: obb.rotY });
            }
          }
        }

        // 3D projecting balconies on multi-story apartments
        const residentialFront = inGandhigramCore(obb.cx, obb.cz)
          && ['house', 'apartments', 'residential', 'yes'].includes(b.kind)
          && area >= 4 * obb.hx * obb.hz * 0.97
          && !clearance.overlapsRoad(obb.cx + sinR * (obb.hz + 0.45), obb.cz + cosR * (obb.hz + 0.45), 3.2);
        if ((residentialFront || ENABLE_GENERIC_CITY_BUILDINGS) && !b.buildingPart && isCompactRect && depth >= 7.5 && obb.hx > 3.2 && bid % 2 === 0 && (residentialFront || [0, 2, 5, 7].includes(paletteIdx))) {
          const floors = Math.min(3, Math.floor((depth - 3.6) / 3.4));
          for (let fl = 1; fl <= floors; fl++) {
            const by = b.minHeight + fl * 3.45;
            balconies.push({
              x: obb.cx + sinR * (obb.hz + 0.45),
              y: by,
              z: obb.cz + cosR * (obb.hz + 0.45),
              sx: Math.min(5.2, obb.hx * 1.25),
              rotY: obb.rotY,
            });
          }
        }

        // Ground-floor projecting shop awnings on commercial/retail blocks
        if (ENABLE_GENERIC_CITY_BUILDINGS && !b.buildingPart && isCompactRect && obb.hx > 2.6 && (paletteIdx === 0 || paletteIdx === 2 || paletteIdx === 4 || paletteIdx === 5 || paletteIdx === 9)) {
          awnings.push({
            x: obb.cx + sinR * (obb.hz + 0.65),
            y: b.minHeight + 3.05,
            z: obb.cz + cosR * (obb.hz + 0.65),
            sx: Math.min(9.5, obb.hx * 1.65),
            rotY: obb.rotY,
            idx: bid,
          });
        }

        // Compound boundary walls, stone pillars & open iron entrance gates (skipping any wall segment touching a road)
        const isResCompound = (paletteIdx === 3 || paletteIdx === 6 || paletteIdx === 7) && obb.hx < 14 && obb.hz < 14 && bid % 3 !== 2;
        const isCivicCompound = (paletteIdx === 1 || paletteIdx === 4 || paletteIdx === 8) && obb.hx < 26 && obb.hz < 26 && bid % 4 === 0;
        if (ENABLE_GENERIC_CITY_BUILDINGS && !b.buildingPart && isCompactRect && (isResCompound || isCivicCompound)) {
          const margin = isCivicCompound ? 2.4 : 1.7;
          const wallOutZ = obb.hz + margin;
          const wallOutX = obb.hx + margin;
          const wallW = obb.hx * 2 + margin * 2;
          const wallD = obb.hz * 2 + margin * 2;
          const gateGap = isCivicCompound ? 4.2 : 3.4;
          const halfWing = Math.max(0.8, (wallW - gateGap) * 0.5);
          const wallH = isCivicCompound ? 1.75 : 1.38;

          const tryPushWall = (wx: number, wz: number, sx: number, sz: number, rotY: number) => {
            if (sx < 0.4 || clearance.overlapsRoad(wx, wz, 1.35)) return;
            // Also check endpoints of long walls so corners don't clip into streets
            const c = Math.cos(rotY);
            const s = Math.sin(rotY);
            if (
              clearance.overlapsRoad(wx + c * (sx * 0.45), wz - s * (sx * 0.45), 1.0) ||
              clearance.overlapsRoad(wx - c * (sx * 0.45), wz + s * (sx * 0.45), 1.0)
            ) {
              return;
            }
            compoundWalls.push({ x: wx, y: wallH * 0.5, z: wz, sx, sz, rotY, collidable: true });
          };

          // Front compound wings leaving open gate in the middle
          for (const side of [-1, 1]) {
            const off = halfWing * 0.5 + gateGap * 0.5;
            tryPushWall(
              obb.cx + sinR * wallOutZ + cosR * side * off,
              obb.cz + cosR * wallOutZ - sinR * side * off,
              halfWing,
              0.26,
              obb.rotY
            );
          }
          // Back compound wall
          tryPushWall(obb.cx - sinR * wallOutZ, obb.cz - cosR * wallOutZ, wallW, 0.26, obb.rotY);
          // Side compound walls
          for (const side of [-1, 1]) {
            tryPushWall(
              obb.cx + cosR * side * wallOutX,
              obb.cz - sinR * side * wallOutX,
              wallD,
              0.26,
              obb.rotY + Math.PI / 2
            );
          }

          const gx = obb.cx + sinR * wallOutZ;
          const gz = obb.cz + cosR * wallOutZ;
          if (!clearance.overlapsRoad(gx, gz, 1.3)) {
            compoundGates.push({ x: gx, y: 0.9, z: gz, rotY: obb.rotY });
          }
        }

        // Commercial parking bays marked cleanly outside shopfront compounds
        if (ENABLE_GENERIC_CITY_BUILDINGS && !b.buildingPart && (paletteIdx === 0 || paletteIdx === 2 || paletteIdx === 5) && obb.hx > 4.5 && obb.hx < 22 && bid % 3 === 1) {
          const pxBase = obb.cx + sinR * (obb.hz + 2.5);
          const pzBase = obb.cz + cosR * (obb.hz + 2.5);
          if (!clearance.overlapsRoad(pxBase, pzBase, 1.5)) {
            for (const slot of [-1, 0, 1]) {
              parkingStripes.push({
                x: pxBase + cosR * (slot * 2.5),
                z: pzBase - sinR * (slot * 2.5),
                rotY: obb.rotY,
              });
            }
          }
        }
      }
    }

    buckets.forEach((geos, idx) => {
      if (geos.length === 0) return;
      const merged = mergeGeometries(geos, false);
      if (!merged) return;
      const mesh = new THREE.Mesh(merged, this.buildingMaterials[idx]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      geos.forEach(g => g.dispose());
    });

    const dummy = new THREE.Object3D();

    // Far LOD2 proxy: one InstancedMesh per chunk (12 tris / building instead of full extrusions)
    if (farBlocks.length > 0) {
      const unitBox = new THREE.BoxGeometry(1, 1, 1);
      const farInst = new THREE.InstancedMesh(unitBox, this.farBuildingMaterial, farBlocks.length);
      farInst.castShadow = false;
      farInst.receiveShadow = false;
      const fcol = new THREE.Color();
      farBlocks.forEach((fb, idx) => {
        dummy.position.set(fb.cx, fb.cy, fb.cz);
        dummy.rotation.set(0, fb.rotY, 0);
        dummy.scale.set(fb.sx, fb.sy, fb.sz);
        dummy.updateMatrix();
        farInst.setMatrixAt(idx, dummy.matrix);
        fcol.setHex(fb.colorHex);
        farInst.setColorAt(idx, fcol);
      });
      if (farInst.instanceColor) farInst.instanceColor.needsUpdate = true;
      farInst.computeBoundingSphere();
      farParent.add(farInst);
    }

    if (slopedRoofs.length > 0) {
      const slopeGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4);
      slopeGeo.rotateY(Math.PI / 4);
      slopeGeo.translate(0, 0.5, 0);
      const pitchedMat = new THREE.MeshStandardMaterial({ color: 0xa14228, roughness: 0.72 });
      const slopedInst = new THREE.InstancedMesh(slopeGeo, pitchedMat, slopedRoofs.length);
      slopedInst.castShadow = true;
      slopedInst.receiveShadow = true;
      slopedRoofs.forEach((sr, idx) => {
        dummy.position.set(sr.cx, sr.y, sr.cz);
        dummy.rotation.set(0, sr.rotY, 0);
        dummy.scale.set(sr.sx, sr.sy, sr.sz);
        dummy.updateMatrix();
        slopedInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(slopedInst);
    }

    if (roofCaps.length > 0) {
      const capGeo = new THREE.BoxGeometry(1, 0.38, 1);
      const caps = new THREE.InstancedMesh(capGeo, this.roofMaterial, roofCaps.length);
      caps.receiveShadow = true;
      roofCaps.forEach((rc, idx) => {
        dummy.position.set(rc.cx, rc.y, rc.cz);
        dummy.rotation.set(0, rc.rotY, 0);
        dummy.scale.set(rc.sx, 1, rc.sz);
        dummy.updateMatrix();
        caps.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(caps);
    }

    if (mumties.length > 0) {
      const mumGeo = new THREE.BoxGeometry(2.6, 2.3, 2.4);
      const mumtiesInst = new THREE.InstancedMesh(mumGeo, this.roofMaterial, mumties.length);
      mumties.forEach((m, idx) => {
        dummy.position.set(m.x, m.y, m.z);
        dummy.rotation.set(0, m.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mumtiesInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(mumtiesInst);
    }

    if (balconies.length > 0) {
      const slab = new THREE.BoxGeometry(1, 0.16, 1.05);
      const rail = new THREE.BoxGeometry(1, 0.72, 0.08);
      rail.translate(0, 0.42, 0.48);
      const balGeo = mergeGeometries([this.ensureStandardAttribs(slab), this.ensureStandardAttribs(rail)], false)!;
      const balMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.78 });
      const inst = new THREE.InstancedMesh(balGeo, balMat, balconies.length);
      balconies.forEach((bl, idx) => {
        dummy.position.set(bl.x, bl.y, bl.z);
        dummy.rotation.set(0, bl.rotY, 0);
        dummy.scale.set(bl.sx, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(inst);
    }

    if (awnings.length > 0) {
      const awGeo = new THREE.BoxGeometry(1, 0.12, 1.35);
      awGeo.rotateX(0.24);
      const awMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.65 });
      const inst = new THREE.InstancedMesh(awGeo, awMat, awnings.length);
      const col = new THREE.Color();
      const awPalette = [0x991b1b, 0x065f46, 0x1e40af, 0xb45309, 0x0f766e];
      awnings.forEach((a, idx) => {
        dummy.position.set(a.x, a.y, a.z);
        dummy.rotation.set(0, a.rotY, 0);
        dummy.scale.set(a.sx, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
        col.setHex(awPalette[a.idx % awPalette.length]);
        inst.setColorAt(idx, col);
      });
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
      detailGroup.add(inst);
    }

    if (compoundWalls.length > 0) {
      const baseWall = this.ensureStandardAttribs(new THREE.BoxGeometry(1, 1.38, 1));
      const copingCap = this.ensureStandardAttribs(new THREE.BoxGeometry(1.04, 0.12, 1.24).translate(0, 0.72, 0));
      const wallGeo = mergeGeometries([baseWall, copingCap], false)!;
      const wallMat = new THREE.MeshStandardMaterial({ color: 0xc2b6a4, roughness: 0.92 });
      const inst = new THREE.InstancedMesh(wallGeo, wallMat, compoundWalls.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      compoundWalls.forEach((cw, idx) => {
        dummy.position.set(cw.x, cw.y, cw.z);
        dummy.rotation.set(0, cw.rotY, 0);
        dummy.scale.set(cw.sx, 1, cw.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
        if (cw.collidable) {
          bodies.push(
            this.physics.addStaticBox(
              cw.x,
              cw.y,
              cw.z,
              cw.sx * 0.5,
              0.78,
              cw.sz * 0.5,
              cw.rotY,
              0,
              COLLISION_GROUPS.BUILDING
            )
          );
        }
      });
      detailGroup.add(inst);
    }

    if (compoundGates.length > 0) {
      // Open gate masonry piers + swung-open wrought-iron gate leaves so vehicles/players can enter freely
      const pL = new THREE.BoxGeometry(0.42, 1.9, 0.42).translate(-1.85, 0, 0);
      const pR = new THREE.BoxGeometry(0.42, 1.9, 0.42).translate(1.85, 0, 0);
      const leafL = new THREE.BoxGeometry(0.08, 1.45, 1.35).translate(-1.68, -0.1, 0.75);
      const leafR = new THREE.BoxGeometry(0.08, 1.45, 1.35).translate(1.68, -0.1, 0.75);
      const pierGeo = mergeGeometries([this.ensureStandardAttribs(pL), this.ensureStandardAttribs(pR)], false)!;
      const ironGeo = mergeGeometries([this.ensureStandardAttribs(leafL), this.ensureStandardAttribs(leafR)], false)!;
      const pierMat = new THREE.MeshStandardMaterial({ color: 0xe2dcd0, roughness: 0.85 });
      const gateMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, metalness: 0.65, roughness: 0.4 });
      const pierInst = new THREE.InstancedMesh(pierGeo, pierMat, compoundGates.length);
      const ironInst = new THREE.InstancedMesh(ironGeo, gateMat, compoundGates.length);
      compoundGates.forEach((g, idx) => {
        dummy.position.set(g.x, g.y, g.z);
        dummy.rotation.set(0, g.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pierInst.setMatrixAt(idx, dummy.matrix);
        ironInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(pierInst, ironInst);
    }

    if (parkingStripes.length > 0) {
      const bayGeo = new THREE.PlaneGeometry(0.14, 4.2);
      bayGeo.rotateX(-Math.PI / 2);
      const bayMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.75 });
      const bayInst = new THREE.InstancedMesh(bayGeo, bayMat, parkingStripes.length);
      parkingStripes.forEach((ps, idx) => {
        dummy.position.set(ps.x, 0.035, ps.z);
        dummy.rotation.set(0, ps.rotY, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        bayInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(bayInst);
    }

    if (roofProps.length > 0) {
      const tankGeo = new THREE.CylinderGeometry(0.65, 0.65, 1.25, 8);
      tankGeo.translate(0, 0.62, 0);
      const tankMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.55 });
      const tanks = new THREE.InstancedMesh(tankGeo, tankMat, roofProps.length);
      roofProps.forEach((rp, idx) => {
        dummy.position.set(rp.x, rp.y, rp.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        tanks.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(tanks);
    }

    return renderedCount;
  }

  private buildManualWalls(walls: ManualWallFeature[], detailGroup: THREE.Group, bodies: CANNON.Body[]): void {
    const geos: THREE.BufferGeometry[] = [];
    for (const w of walls) {
      const len = Math.hypot(w.x2 - w.x1, w.z2 - w.z1);
      if (len < 0.5) continue;
      const mx = (w.x1 + w.x2) * 0.5;
      const mz = (w.z1 + w.z2) * 0.5;
      const yaw = Math.atan2(w.x2 - w.x1, w.z2 - w.z1);
      const h = Math.max(0.4, w.height || 1.5);
      const g = new THREE.BoxGeometry(0.32, h, len);
      g.rotateY(yaw);
      g.translate(mx, h * 0.5, mz);
      geos.push(this.ensureStandardAttribs(g));
      bodies.push(this.physics.addStaticBox(mx, h * 0.5, mz, 0.2, h * 0.5, len * 0.5, yaw, 0, COLLISION_GROUPS.BUILDING));
    }
    if (geos.length > 0) {
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (merged) {
        const mat = new THREE.MeshStandardMaterial({ color: 0xb8ad9b, roughness: 0.88 });
        const mesh = new THREE.Mesh(merged, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        detailGroup.add(mesh);
      }
    }
  }

  private addFootprintPrisms(b: BuildingData, bodies: CANNON.Body[]): void {
    const outer = b.ring.map(([x, z]) => new THREE.Vector2(x, z));
    const holes = (b.holes ?? []).map((r) => r.map(([x, z]) => new THREE.Vector2(x, z)));
    const triangles = THREE.ShapeUtils.triangulateShape(outer, holes);
    const points = [...outer, ...holes.flat()];
    if (points.length === 0) return;
    const origin = points[0];
    const body = new CANNON.Body({ mass: 0, material: this.physics.groundMaterial });
    body.position.set(origin.x, b.minHeight, origin.y);
    const h = Math.max(0.2, b.height - b.minHeight);
    let shapeCount = 0;
    for (const triangle of triangles) {
      let [i0, i1, i2] = triangle;
      const p0 = points[i0], p1 = points[i1], p2 = points[i2];
      const cross = (p1.x - p0.x) * (p2.y - p0.y) - (p1.y - p0.y) * (p2.x - p0.x);
      if (Math.abs(cross) < 0.25) continue;
      if (Math.min(Math.hypot(p1.x - p0.x, p1.y - p0.y), Math.hypot(p2.x - p1.x, p2.y - p1.y), Math.hypot(p0.x - p2.x, p0.y - p2.y)) < 0.18) continue;
      if (cross < 0) [i1, i2] = [i2, i1];
      const triPts = [points[i0], points[i1], points[i2]];
      const triCx = (triPts[0].x + triPts[1].x + triPts[2].x) / 3;
      const triCz = (triPts[0].y + triPts[1].y + triPts[2].y) / 3;
      const vertices = [-h * 0.5, h * 0.5].flatMap((y) =>
        triPts.map((pt) => new CANNON.Vec3(pt.x - triCx, y, pt.y - triCz))
      );
      const faces = [[0, 1, 2], [3, 5, 4], [0, 3, 4, 1], [1, 4, 5, 2], [2, 5, 3, 0]];
      body.addShape(
        new CANNON.ConvexPolyhedron({ vertices, faces }),
        new CANNON.Vec3(triCx - origin.x, h * 0.5, triCz - origin.y)
      );
      shapeCount++;
    }
    if (shapeCount > 0) bodies.push(body);
  }

  private addBuildingColliders(
    ring: [number, number][],
    minH: number,
    depth: number,
    obb: { cx: number; cz: number; hx: number; hz: number; rotY: number },
    bodies: CANNON.Body[]
  ): void {
    const cy = minH + depth * 0.5;
    const hy = depth * 0.5;

    // Compact rectangular buildings use a single OBB
    if (obb.hx < 10 && obb.hz < 10) {
      bodies.push(this.physics.addStaticBox(obb.cx, cy, obb.cz, obb.hx, hy, obb.hz, obb.rotY));
      return;
    }

    // Larger / L-shaped / U-shaped footprints: pack up to 3x3 strip shapes onto ONE static CANNON.Body
    const angle = -obb.rotY;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const cols = Math.min(4, Math.max(2, Math.round((obb.hx * 2) / 9)));
    const rows = Math.min(4, Math.max(2, Math.round((obb.hz * 2) / 9)));
    const cellHx = obb.hx / cols;
    const cellHz = obb.hz / rows;

    const offsets: { lx: number; lz: number; hx: number; hz: number }[] = [];
    for (let r = 0; r < rows; r++) {
      let runStart = -1;
      for (let c = 0; c <= cols; c++) {
        let inside = false;
        if (c < cols) {
          const lu = -obb.hx + (c + 0.5) * (cellHx * 2);
          const lv = -obb.hz + (r + 0.5) * (cellHz * 2);
          const wx = obb.cx + lu * cos - lv * sin;
          const wz = obb.cz + lu * sin + lv * cos;
          inside = this.pointInPolygon(wx, wz, ring);
        }

        if (inside && runStart === -1) {
          runStart = c;
        } else if (!inside && runStart !== -1) {
          const spanCols = c - runStart;
          const lu = -obb.hx + (runStart + spanCols * 0.5) * (cellHx * 2);
          const lv = -obb.hz + (r + 0.5) * (cellHz * 2);
          offsets.push({ lx: lu, lz: lv, hx: spanCols * cellHx, hz: cellHz });
          runStart = -1;
        }
      }
    }

    if (offsets.length === 0) {
      bodies.push(this.physics.addStaticBox(obb.cx, cy, obb.cz, obb.hx, hy, obb.hz, obb.rotY));
      return;
    }

    const body = this.physics.addStaticMultiBox(obb.cx, cy, obb.cz, hy, obb.rotY, offsets);
    bodies.push(body);
  }

  private buildStreetLamps(placements: LampPlacement[], parent: THREE.Group): void {
    if (placements.length === 0) return;

    const poleGeo = new THREE.CylinderGeometry(0.08, 0.14, 5.8, 8);
    poleGeo.translate(0, 2.9, 0);
    const armGeo = new THREE.CylinderGeometry(0.045, 0.06, 1.5, 6);
    armGeo.rotateX(Math.PI * 0.42);
    armGeo.translate(0, 5.8, 0.68);
    const hoodGeo = new THREE.BoxGeometry(0.36, 0.1, 0.62);
    hoodGeo.translate(0, 5.98, 1.32);

    const mergedPole = mergeGeometries(
      [
        this.ensureStandardAttribs(poleGeo),
        this.ensureStandardAttribs(armGeo),
        this.ensureStandardAttribs(hoodGeo),
      ],
      false
    )!;
    const poleMat = new THREE.MeshStandardMaterial({
      color: 0x3f4956,
      metalness: 0.72,
      roughness: 0.32,
    });

    const bulbGeo = new THREE.BoxGeometry(0.28, 0.08, 0.5);
    bulbGeo.translate(0, 5.91, 1.32);

    const poles = new THREE.InstancedMesh(mergedPole, poleMat, placements.length);
    const bulbs = new THREE.InstancedMesh(bulbGeo, this.lampBulbMaterial, placements.length);
    poles.castShadow = true;

    const poolGeo = new THREE.PlaneGeometry(13.5, 13.5);
    poolGeo.rotateX(-Math.PI / 2);
    poolGeo.translate(0, 0.05, 1.32);
    const pools = new THREE.InstancedMesh(poolGeo, this.lampPoolMaterial, placements.length);

    const dummy = new THREE.Object3D();
    placements.forEach((p, idx) => {
      dummy.position.copy(p.pos);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);
      bulbs.setMatrixAt(idx, dummy.matrix);
      pools.setMatrixAt(idx, dummy.matrix);
    });

    parent.add(poles, bulbs, pools);
  }

  private buildUtilityPolesAndWires(
    placements: LampPlacement[],
    wireSegments: [THREE.Vector3, THREE.Vector3][],
    parent: THREE.Group
  ): void {
    if (placements.length === 0) return;

    // Indian precast concrete electricity pole + twin cross-arms + insulators
    const shaft = new THREE.BoxGeometry(0.2, 7.6, 0.24);
    shaft.translate(0, 3.8, 0);
    const armTop = new THREE.BoxGeometry(1.55, 0.09, 0.09);
    armTop.translate(0, 7.3, 0);
    const armLow = new THREE.BoxGeometry(1.25, 0.08, 0.08);
    armLow.translate(0, 6.45, 0);

    const poleGeo = mergeGeometries(
      [
        this.ensureStandardAttribs(shaft),
        this.ensureStandardAttribs(armTop),
        this.ensureStandardAttribs(armLow),
      ],
      false
    )!;
    const concreteMat = new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      roughness: 0.92,
      metalness: 0.05,
    });

    const poles = new THREE.InstancedMesh(poleGeo, concreteMat, placements.length);
    poles.castShadow = true;

    // Occasional pole-mounted distribution transformer (every 6th pole)
    const txPositions = placements.filter((_, i) => i % 6 === 0);
    const txGeo = new THREE.BoxGeometry(0.75, 0.95, 0.55);
    txGeo.translate(0, 4.9, 0.35);
    const txMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.6, metalness: 0.4 });
    const transformers =
      txPositions.length > 0 ? new THREE.InstancedMesh(txGeo, txMat, txPositions.length) : null;

    const dummy = new THREE.Object3D();
    placements.forEach((p, idx) => {
      dummy.position.copy(p.pos);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);
    });
    if (transformers) {
      txPositions.forEach((p, idx) => {
        dummy.position.copy(p.pos);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.updateMatrix();
        transformers.setMatrixAt(idx, dummy.matrix);
      });
      parent.add(transformers);
    }
    parent.add(poles);

    // Sagged overhead catenary power lines between consecutive poles
    if (wireSegments.length > 0) {
      const wirePts: number[] = [];
      for (const [a, b] of wireSegments) {
        const midX = (a.x + b.x) * 0.5;
        const midZ = (a.z + b.z) * 0.5;
        for (const h of [7.3, 6.45]) {
          wirePts.push(a.x, h, a.z, midX, h - 0.55, midZ);
          wirePts.push(midX, h - 0.55, midZ, b.x, h, b.z);
        }
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(wirePts, 3));
      const lineMat = new THREE.LineBasicMaterial({
        color: 0x1e293b,
        transparent: true,
        opacity: 0.72,
      });
      parent.add(new THREE.LineSegments(lineGeo, lineMat));
    }
  }

  private ensureStandardAttribs(raw: THREE.BufferGeometry): THREE.BufferGeometry {
    const geo = raw.index ? raw.toNonIndexed() : raw;
    if (!geo.getAttribute('normal')) geo.computeVertexNormals();
    if (!geo.getAttribute('uv')) {
      const count = geo.getAttribute('position').count;
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(geo.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        geo.deleteAttribute(key);
      }
    }
    return geo;
  }

  private computeOrientedBox(ring: [number, number][]): {
    cx: number;
    cz: number;
    hx: number;
    hz: number;
    rotY: number;
  } {
    let bestLenSq = 0;
    let angle = 0;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz;
      if (l2 > bestLenSq) {
        bestLenSq = l2;
        angle = Math.atan2(dx, dz);
      }
    }

    const cos = Math.cos(-angle);
    const sin = Math.sin(-angle);
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity;

    for (const [x, z] of ring) {
      const u = x * cos - z * sin;
      const v = x * sin + z * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }

    const cu = (minU + maxU) * 0.5;
    const cv = (minV + maxV) * 0.5;
    const cosB = Math.cos(angle);
    const sinB = Math.sin(angle);
    return {
      cx: cu * cosB - cv * sinB,
      cz: cu * sinB + cv * cosB,
      hx: Math.max(0.5, (maxU - minU) * 0.5),
      hz: Math.max(0.5, (maxV - minV) * 0.5),
      rotY: -angle,
    };
  }

  private pointInPolygon(x: number, z: number, ring: [number, number][]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0],
        zi = ring[i][1];
      const xj = ring[j][0],
        zj = ring[j][1];
      const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }
}
