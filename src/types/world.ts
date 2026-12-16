export type HighwayType =
  | 'motorway'
  | 'trunk'
  | 'primary'
  | 'secondary'
  | 'tertiary'
  | 'residential'
  | 'unclassified'
  | 'service'
  | 'living_street'
  | 'pedestrian'
  | 'footway'
  | 'path'
  | 'cycleway';

export interface RoadData {
  id: number;
  name: string;
  highway: HighwayType;
  width: number;
  lanes: number;
  oneway: boolean;
  bridge: boolean;
  layer: number;
  roundabout: boolean;
  points: [number, number][];
  nodeIds?: (number | string)[];
  elevations?: number[];
  elevationBasis?: string;
  tunnel?: string;
  covered?: string;
  incline?: string;
  onewayReverse?: boolean;
  dividedMedian?: boolean;
  sourceTags?: Record<string, string>;
}

export interface BuildingData {
  id: number;
  name: string;
  kind: string;
  amenity: string;
  height: number;
  minHeight: number;
  ring: [number, number][];
  holes?: [number, number][][];
  sourceId?: string;
  sourcePart?: number;
  floors?: number | null;
  buildingPart?: boolean;
  roof?: { shape: string; height: number; basis: string };
  provenance?: { geometry: string; release: string; height: string; classification: string; sources: unknown[]; osmMatch?: string };
}

export interface AreaData {
  id: number;
  name: string;
  kind: 'park' | 'water';
  ring: [number, number][];
}

export interface PoiData {
  id: string;
  name: string;
  category: string;
  x: number;
  z: number;
}

export interface DistrictMeta {
  district: string;
  cx?: number;
  cz?: number;
  name: string;
  attribution: string;
  origin: { lat: number; lon: number };
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  counts: {
    roads: number;
    buildings: number;
    areas: number;
    pois: number;
  };
}

export interface GridManifest {
  attribution: string;
  dataRevision?: number;
  origin: { lat: number; lon: number };
  chunkSize: number;
  starterBounds: { minCx: number; maxCx: number; minCz: number; maxCz: number };
  fullBounds: { minCx: number; maxCx: number; minCz: number; maxCz: number };
  chunks: Record<
    string,
    {
      cx: number;
      cz: number;
      counts: { roads: number; buildings: number; areas: number; pois: number };
    }
  >;
}

/**
 * Chunk-independent city map data (all 10x10 km roads, parks/water and simplified
 * building blocks derived from the real OSM + Overture footprints).
 * Used by the minimap, full-screen GPS map and A* router without waiting for
 * 3D chunk streaming.
 */
export interface CityMapOverview {
  version: number;
  generatedFromRevision?: number;
  roads: RoadData[];
  areas: AreaData[];
  /** [centerX, centerZ, halfX, halfZ] building blocks for map display */
  buildings: [number, number, number, number][];
}

export type ChunkLOD = 0 | 1 | 2 | 3;

export interface OsmChunk {
  meta: DistrictMeta;
  roads: RoadData[];
  buildings: BuildingData[];
  areas: AreaData[];
  pois: PoiData[];
}

export type VehicleKind = 'car' | 'motorcycle' | 'autorickshaw';

export interface Mission {
  id: string;
  title: string;
  description: string;
  type: 'visit' | 'delivery' | 'timetrial';
  waypoints: { name: string; x: number; z: number; radius?: number }[];
  timeLimitSec?: number;
  rewardText: string;
  rewardRupees?: number;
}
