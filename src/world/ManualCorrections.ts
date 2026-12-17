import type { BuildingData, OsmChunk, PoiData, RoadData } from '../types/world';

export interface ManualBuildingPatch {
  id: number;
  action: 'add' | 'update' | 'delete';
  chunkKey: string;
  name?: string;
  kind?: string;
  amenity?: string;
  height?: number;
  minHeight?: number;
  floors?: number | null;
  roofShape?: string;
  roofHeight?: number;
  ring?: [number, number][];
  holes?: [number, number][][];
}

export interface ManualRoadPatch {
  id: number;
  name?: string;
  chunkKey?: string;
  width?: number;
  layer?: number;
  bridge?: boolean;
  tunnel?: string;
  covered?: string;
  dividedMedian?: boolean;
  elevations?: number[];
  underpassDepthM?: number;
}

export interface ManualWallFeature {
  id: string;
  chunkKey: string;
  kind: 'boundary' | 'divider' | 'retaining';
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  height: number;
}

export interface ManualLandmarkFeature {
  id: string;
  chunkKey: string;
  name: string;
  gujaratiName: string;
  category: string;
  x: number;
  z: number;
}

export interface ManualCorrectionsDoc {
  version: number;
  description: string;
  updatedAt: string | null;
  buildings: ManualBuildingPatch[];
  roads: ManualRoadPatch[];
  walls: ManualWallFeature[];
  landmarks: ManualLandmarkFeature[];
}

const STORAGE_KEY = 'rajkot_dev_manual_corrections_v1';
const LON_SCALE = 111320 * Math.cos((22.296 * Math.PI) / 180);

function localToLonLat(x: number, z: number): [number, number] {
  return [
    Number((70.792 + x / LON_SCALE).toFixed(7)),
    Number((22.296 - z / 110730).toFixed(7)),
  ];
}

export function createEmptyCorrections(): ManualCorrectionsDoc {
  return {
    version: 1,
    description: 'Developer manual geographic corrections kept strictly separate from raw Overture/OSM data.',
    updatedAt: null,
    buildings: [],
    roads: [],
    walls: [],
    landmarks: [],
  };
}

export class ManualCorrectionsStore {
  private doc: ManualCorrectionsDoc = createEmptyCorrections();
  private loaded = false;

  public async load(forceRemote = false): Promise<ManualCorrectionsDoc> {
    if (this.loaded && !forceRemote) return this.doc;
    let base = createEmptyCorrections();
    try {
      const res = await fetch(`/data/geography/manual-corrections.json?t=${Date.now()}`, {
        cache: 'no-cache',
      });
      if (res.ok) {
        const parsed = (await res.json()) as Partial<ManualCorrectionsDoc>;
        base = {
          version: parsed.version ?? 1,
          description: parsed.description ?? base.description,
          updatedAt: parsed.updatedAt ?? null,
          buildings: Array.isArray(parsed.buildings) ? parsed.buildings : [],
          roads: Array.isArray(parsed.roads) ? parsed.roads : [],
          walls: Array.isArray(parsed.walls) ? parsed.walls : [],
          landmarks: Array.isArray(parsed.landmarks) ? parsed.landmarks : [],
        };
      }
    } catch {
      // Static file optional in offline builds
    }

    if (!forceRemote) {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const local = JSON.parse(raw) as Partial<ManualCorrectionsDoc>;
          const localBuildings = Array.isArray(local.buildings) ? local.buildings : [];
          const mergedBuildings = [...localBuildings];
          for (const b of base.buildings) {
            if (!mergedBuildings.some((m) => m.id === b.id && m.chunkKey === b.chunkKey)) {
              mergedBuildings.push(b);
            }
          }
          this.doc = {
            ...base,
            updatedAt: local.updatedAt ?? base.updatedAt,
            buildings: mergedBuildings.length > 0 ? mergedBuildings : base.buildings,
            roads: Array.isArray(local.roads) && local.roads.length > 0 ? local.roads : base.roads,
            walls: Array.isArray(local.walls) && local.walls.length > 0 ? local.walls : base.walls,
            landmarks: Array.isArray(local.landmarks) && local.landmarks.length > 0 ? local.landmarks : base.landmarks,
          };
          this.loaded = true;
          return this.doc;
        }
      } catch {
        // Ignore storage read error
      }
    }

    this.doc = base;
    this.loaded = true;
    return this.doc;
  }

  public getDoc(): ManualCorrectionsDoc {
    return this.doc;
  }

  public setDoc(doc: ManualCorrectionsDoc): void {
    this.doc = { ...doc, updatedAt: new Date().toISOString() };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.doc));
    } catch {
      // Storage quota safe fallback
    }
  }

  public upsertBuildingPatch(patch: ManualBuildingPatch): void {
    const next = [...this.doc.buildings.filter((b) => b.id !== patch.id), patch];
    this.setDoc({ ...this.doc, buildings: next });
  }

  public upsertRoadPatch(patch: ManualRoadPatch): void {
    const idx = this.doc.roads.findIndex((r) => r.id === patch.id);
    const merged = idx >= 0 ? { ...this.doc.roads[idx], ...patch } : patch;
    const next = idx >= 0 ? this.doc.roads.map((r, i) => (i === idx ? merged : r)) : [...this.doc.roads, merged];
    this.setDoc({ ...this.doc, roads: next });
  }

  public addWall(wall: ManualWallFeature): void {
    this.setDoc({ ...this.doc, walls: [...this.doc.walls.filter((w) => w.id !== wall.id), wall] });
  }

  public addLandmark(landmark: ManualLandmarkFeature): void {
    this.setDoc({ ...this.doc, landmarks: [...this.doc.landmarks.filter((l) => l.id !== landmark.id), landmark] });
  }

  public clearLocalDraft(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  public async persistToDevServer(): Promise<{ savedToDisk: boolean; message: string }> {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.doc));
    } catch {
      // ignore
    }
    try {
      const res = await fetch('/__dev/manual-corrections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(this.doc, null, 2),
      });
      if (res.ok) {
        return { savedToDisk: true, message: 'Saved to public/data/geography/manual-corrections.json & local draft.' };
      }
      return { savedToDisk: false, message: `Saved locally (${res.status} from dev endpoint — export file to commit).` };
    } catch {
      return { savedToDisk: false, message: 'Saved to browser draft (use Export JSON/GeoJSON for production builds).' };
    }
  }

  public toGeoJSON(): Record<string, unknown> {
    const features: Record<string, unknown>[] = [];
    for (const b of this.doc.buildings) {
      if (!b.ring || b.ring.length < 3) continue;
      const rings = [[...b.ring, b.ring[0]].map(([x, z]) => localToLonLat(x, z))];
      for (const h of b.holes ?? []) {
        if (h.length >= 3) rings.push([...h, h[0]].map(([x, z]) => localToLonLat(x, z)));
      }
      features.push({
        type: 'Feature',
        properties: {
          layer: 'building-override',
          id: b.id,
          action: b.action,
          chunkKey: b.chunkKey,
          name: b.name,
          kind: b.kind,
          height: b.height,
          minHeight: b.minHeight,
          floors: b.floors,
          roofShape: b.roofShape,
        },
        geometry: { type: 'Polygon', coordinates: rings },
      });
    }
    for (const w of this.doc.walls) {
      features.push({
        type: 'Feature',
        properties: { layer: 'wall-override', id: w.id, kind: w.kind, height: w.height, chunkKey: w.chunkKey },
        geometry: { type: 'LineString', coordinates: [localToLonLat(w.x1, w.z1), localToLonLat(w.x2, w.z2)] },
      });
    }
    for (const r of this.doc.roads) {
      features.push({
        type: 'Feature',
        properties: { layer: 'road-override', ...r },
        geometry: null,
      });
    }
    for (const l of this.doc.landmarks) {
      features.push({
        type: 'Feature',
        properties: { layer: 'landmark-override', ...l },
        geometry: { type: 'Point', coordinates: localToLonLat(l.x, l.z) },
      });
    }
    return {
      type: 'FeatureCollection',
      metadata: {
        origin: [70.792, 22.296],
        updatedAt: this.doc.updatedAt,
        note: 'Developer manual geographic corrections for Rajkot 3D Open World.',
      },
      features,
    };
  }

  public applyToChunk(chunk: OsmChunk): { buildings: BuildingData[]; roads: RoadData[]; pois: PoiData[]; walls: ManualWallFeature[] } {
    const key = chunk.meta.district;
    const bPatches = this.doc.buildings.filter((b) => b.chunkKey === key);
    const deleteIds = new Set(bPatches.filter((b) => b.action === 'delete').map((b) => b.id));
    const updateMap = new Map(bPatches.filter((b) => b.action === 'update').map((b) => [b.id, b]));

    const buildings: BuildingData[] = [];
    for (const rawB of chunk.buildings) {
      if (deleteIds.has(rawB.id)) continue;
      const upd = updateMap.get(rawB.id);
      if (!upd) {
        buildings.push(rawB);
        continue;
      }
      buildings.push({
        ...rawB,
        name: upd.name ?? rawB.name,
        kind: upd.kind ?? rawB.kind,
        amenity: upd.amenity ?? rawB.amenity,
        height: upd.height ?? rawB.height,
        minHeight: upd.minHeight ?? rawB.minHeight,
        floors: upd.floors !== undefined ? upd.floors : rawB.floors,
        ring: upd.ring ?? rawB.ring,
        holes: upd.holes ?? rawB.holes,
        roof: upd.roofShape
          ? { shape: upd.roofShape, height: upd.roofHeight ?? rawB.roof?.height ?? 1.1, basis: 'manual-dev-edit' }
          : rawB.roof,
      });
    }
    for (const addB of bPatches) {
      if (addB.action !== 'add' || !addB.ring || addB.ring.length < 3) continue;
      buildings.push({
        id: addB.id,
        name: addB.name ?? 'Manual Structure',
        kind: addB.kind ?? 'yes',
        amenity: addB.amenity ?? '',
        height: addB.height ?? 6.8,
        minHeight: addB.minHeight ?? 0,
        floors: addB.floors ?? 2,
        ring: addB.ring,
        holes: addB.holes ?? [],
        roof: addB.roofShape ? { shape: addB.roofShape, height: addB.roofHeight ?? 1.1, basis: 'manual-dev-edit' } : undefined,
        provenance: {
          geometry: `manual:${addB.id}`,
          release: 'manual-corrections',
          height: 'manual-dev-edit',
          classification: 'manual-dev-edit',
          sources: ['manual-dev-edit'],
        },
      });
    }

    const rMap = new Map(this.doc.roads.map((r) => [r.id, r]));
    const roads: RoadData[] = chunk.roads.map((rawR) => {
      const rp = rMap.get(rawR.id);
      if (!rp) return rawR;
      const out: RoadData = {
        ...rawR,
        name: rp.name ?? rawR.name,
        width: rp.width ?? rawR.width,
        layer: rp.layer ?? rawR.layer,
        bridge: rp.bridge ?? rawR.bridge,
        tunnel: rp.tunnel ?? rawR.tunnel,
        covered: rp.covered ?? rawR.covered,
        dividedMedian: rp.dividedMedian ?? rawR.dividedMedian,
        elevations: rp.elevations ?? rawR.elevations,
      };
      if (rp.underpassDepthM !== undefined && !rp.elevations && rawR.points.length >= 2) {
        const d = -Math.abs(rp.underpassDepthM);
        out.tunnel = 'yes';
        out.layer = -1;
        out.elevations = rawR.points.map((_, idx) => {
          if (rawR.points.length <= 2) return d;
          const u = idx / (rawR.points.length - 1);
          const arch = Math.sin(u * Math.PI);
          return Number((d * arch).toFixed(3));
        });
        out.elevationBasis = 'manual-dev-edit';
      }
      return out;
    });

    const extraPois: PoiData[] = this.doc.landmarks
      .filter((l) => l.chunkKey === key)
      .map((l) => ({ id: l.id, name: `${l.name} (${l.gujaratiName})`, category: l.category, x: l.x, z: l.z }));

    const walls = this.doc.walls.filter((w) => w.chunkKey === key);
    return { buildings, roads, pois: [...chunk.pois, ...extraPois], walls };
  }
}
