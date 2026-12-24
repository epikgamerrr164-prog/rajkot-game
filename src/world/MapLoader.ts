import type {
  AreaData,
  CityMapOverview,
  GridManifest,
  OsmChunk,
  PoiData,
  RoadData,
} from '../types/world';
import { ChunkCache } from './ChunkCache';
import { ManualCorrectionsStore } from './ManualCorrections';
import { flareNanavatiBrtsRoad } from './NanavatiBrtsSite';

export interface RoadEdge {
  to: string;
  dist: number;
  roadName: string;
  width: number;
  highway: string;
  oneway: boolean;
  roundabout: boolean;
  bridge: boolean;
  layer: number;
}

export interface RoadNode {
  key: string;
  x: number;
  z: number;
  y: number;
  edges: RoadEdge[];
}

export const TRAFFIC_HIGHWAYS = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
]);

const SPATIAL_CELL = 500;
const NODE_CELL = 50;

export class MapLoader {
  private manifest: GridManifest | null = null;
  private readonly cache = new ChunkCache();
  public readonly corrections = new ManualCorrectionsStore();
  private readonly loaded = new Map<string, OsmChunk>();
  private readonly rawLoaded = new Map<string, OsmChunk>();
  private readonly inflight = new Map<string, Promise<OsmChunk | null>>();
  private readonly roadGraph = new Map<string, RoadNode>();
  private readonly nodeCells = new Map<string, RoadNode[]>();

  // Spatial indices for O(1) road/area/building lookup across the full 10 km x 10 km city.
  // Populated from city-map-overview.json at init(), completely independent of 3D chunk streaming.
  private readonly roadCells = new Map<string, RoadData[]>();
  private readonly areaCells = new Map<string, AreaData[]>();
  private readonly buildingCells = new Map<string, [number, number, number, number][]>();
  private readonly indexedChunkKeys = new Set<string>();
  private overviewLoaded = false;

  private globalPois: PoiData[] = [];
  private readonly allRoads: RoadData[] = [];
  private readonly allAreas: AreaData[] = [];
  private overviewBuildingCount = 0;
  private graphEdgeCount = 0;

  public async init(): Promise<GridManifest> {
    if (this.manifest) return this.manifest;
    const mRes = await fetch('/data/rajkot-grid/manifest.json', { cache: 'no-cache' });
    if (!mRes.ok) throw new Error(`Failed to load Rajkot grid manifest: HTTP ${mRes.status}`);
    this.manifest = (await mRes.json()) as GridManifest;
    const rev = this.manifest.dataRevision ?? 0;
    const q = rev ? `?rev=${rev}` : '';

    const [pRes, oRes] = await Promise.all([
      fetch(`/data/rajkot-grid/pois.json${q}`),
      fetch(`/data/rajkot-grid/city-map-overview.json${q}`).catch(() => null),
      this.corrections.load(),
    ]);
    if (pRes.ok) {
      this.globalPois = (await pRes.json()) as PoiData[];
    }

    // Full-city overview: all roads, areas and building blocks available immediately
    if (oRes && oRes.ok) {
      try {
        const overview = (await oRes.json()) as CityMapOverview;
        this.indexOverview(overview);
      } catch (err) {
        console.warn('Could not parse city-map-overview.json, falling back to streamed chunk map data', err);
      }
    }
    return this.manifest;
  }

  private indexOverview(overview: CityMapOverview): void {
    if (this.overviewLoaded) return;
    this.overviewLoaded = true;

    const areas = Array.isArray(overview.areas) ? overview.areas : [];
    for (const area of areas) {
      if (!area.ring || area.ring.length < 3) continue;
      this.allAreas.push(area);
      this.insertSpatial(this.areaCells, area, area.ring);
    }

    const roadNamePatches = new Map<number, string>();
    for (const rp of this.corrections.getDoc().roads) {
      if (rp.name) roadNamePatches.set(rp.id, rp.name);
    }

    const roads = Array.isArray(overview.roads) ? overview.roads : [];
    for (const rawRoad of roads) {
      if (!rawRoad.points || rawRoad.points.length < 2) continue;
      // Overview strips defaults for a few optional fields – restore them
      const patchedName = roadNamePatches.get(rawRoad.id);
      const road: RoadData = flareNanavatiBrtsRoad({
        ...rawRoad,
        name: patchedName !== undefined ? patchedName : rawRoad.name,
        lanes: rawRoad.lanes ?? 2,
        layer: rawRoad.layer ?? 0,
      });
      this.allRoads.push(road);
      this.insertSpatial(this.roadCells, road, road.points);
      this.addRoadToGraph(road);
    }

    const blocks = Array.isArray(overview.buildings) ? overview.buildings : [];
    const deletedIds = new Set(
      this.corrections
        .getDoc()
        .buildings.filter((b) => b.action === 'delete')
        .map((b) => b.id)
    );
    const removedOverviewRects: [number, number, number][] = [
      [-230437753908555, -2117.954, -1043.8465],
      [-194231316517005, -2145.83, -1018.7435],
      [-111926041526102, -2139.228, -1019.375],
      [-224485380706470, -2137.271, -1008.5395],
      [-190496307612906, -2132.3945, -1003.053],
      [-271301625316153, -2132.631, -1020.7205],
      [-218830105301188, -2125.6115, -1022.276],
      [1581853619, -2119.41, -978.945],
      [-129857219130966, -2429.0, -1092.8],
      [-187701519197987, -2426.5, -1032.5],
      [-68806247308065, -2444.7, -1049.8],
      [-67342404321480, -2448.7, -1062.1],
      [-259202161173366, -2505.9, -1021.9],
      [-228878670782008, -2466.0, -790.6],
      [-260260675798258, -2469.4, -694.8],
    ];
    this.overviewBuildingCount = blocks.length;
    for (const rect of blocks) {
      if (!rect || rect.length < 4) continue;
      const [cx, cz, hx, hz] = rect;
      if (
        (deletedIds.has(1581853619) && Math.abs(cx - -2119.41) < 1 && Math.abs(cz - -978.945) < 1) ||
        removedOverviewRects.some(
          ([id, rx, rz]) => deletedIds.has(id) && Math.abs(cx - rx) < 0.3 && Math.abs(cz - rz) < 0.3
        )
      ) {
        continue;
      }
      const cMinX = Math.floor((cx - hx) / SPATIAL_CELL);
      const cMaxX = Math.floor((cx + hx) / SPATIAL_CELL);
      const cMinZ = Math.floor((cz - hz) / SPATIAL_CELL);
      const cMaxZ = Math.floor((cz + hz) / SPATIAL_CELL);
      for (let ix = cMinX; ix <= cMaxX; ix++) {
        for (let iz = cMinZ; iz <= cMaxZ; iz++) {
          const k = `${ix},${iz}`;
          let arr = this.buildingCells.get(k);
          if (!arr) {
            arr = [];
            this.buildingCells.set(k, arr);
          }
          arr.push(rect);
        }
      }
    }
  }

  public getManifest(): GridManifest | null {
    return this.manifest;
  }

  public async loadStarterArea(): Promise<OsmChunk[]> {
    const m = await this.init();
    const { minCx, maxCx, minCz, maxCz } = m.starterBounds;
    const jobs: Promise<OsmChunk | null>[] = [];
    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cz = minCz; cz <= maxCz; cz++) {
        jobs.push(this.loadChunk(cx, cz));
      }
    }
    const res = await Promise.all(jobs);
    return res.filter((c): c is OsmChunk => c !== null);
  }

  private cacheKeyFor(key: string): string {
    const rev = this.manifest?.dataRevision;
    return rev ? `${key}@r${rev}` : key;
  }

  public async loadChunk(cx: number, cz: number): Promise<OsmChunk | null> {
    const key = `c_${cx}_${cz}`;
    const existing = this.loaded.get(key);
    if (existing) return existing;

    if (this.manifest && !this.manifest.chunks[key]) {
      return null;
    }

    const pending = this.inflight.get(key);
    if (pending) return pending;

    const job = (async () => {
      try {
        const cacheKey = this.cacheKeyFor(key);
        let chunk = await this.cache.get(cacheKey);
        if (!chunk) {
          const rev = this.manifest?.dataRevision;
          const chunkUrl = rev
            ? `/data/rajkot-grid/chunks/${key}.json?rev=${rev}`
            : `/data/rajkot-grid/chunks/${key}.json`;
          const res = await fetch(chunkUrl);
          if (!res.ok) return null;
          chunk = (await res.json()) as OsmChunk;
          void this.cache.set(cacheKey, chunk);
        }
        const rawChunk = chunk;
        this.rawLoaded.set(key, rawChunk);
        const patched = this.applyCorrectionsToChunk(rawChunk);
        this.loaded.set(key, patched);
        // Fallback path only: if the full-city overview was unavailable, index
        // streamed chunk roads/areas as they arrive.
        if (!this.overviewLoaded) {
          this.indexChunk(patched);
        }
        return patched;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, job);
    return job;
  }

  public isLoadedKey(key: string): boolean {
    return this.loaded.has(key);
  }

  public getLoadedChunks(): OsmChunk[] {
    return Array.from(this.loaded.values());
  }

  /** Drops a parsed chunk from RAM while keeping the persistent cache entry. */
  public unloadChunk(key: string): void {
    this.loaded.delete(key);
    this.rawLoaded.delete(key);
  }

  public applyCorrectionsToChunk(raw: OsmChunk): OsmChunk {
    const patched = this.corrections.applyToChunk(raw);
    return {
      ...raw,
      buildings: patched.buildings,
      roads: patched.roads.map(flareNanavatiBrtsRoad),
      pois: patched.pois,
    };
  }

  public async reloadManualCorrections(forceRemote = false): Promise<OsmChunk[]> {
    await this.corrections.load(forceRemote);
    const updated: OsmChunk[] = [];
    for (const [key, raw] of this.rawLoaded) {
      const next = this.applyCorrectionsToChunk(raw);
      this.loaded.set(key, next);
      updated.push(next);
    }
    return updated;
  }

  public getRawChunk(key: string): OsmChunk | undefined {
    return this.rawLoaded.get(key);
  }

  public getPois(): PoiData[] {
    return this.globalPois;
  }

  public getMapRevision(): string {
    return `${this.manifest?.dataRevision ?? 0}:${this.overviewLoaded ? 'ov' : 'chunks'}:${this.loaded.size}`;
  }

  public getRoads(): RoadData[] {
    return this.allRoads;
  }

  public getAreas(): AreaData[] {
    return this.allAreas;
  }

  public getRoadsInBounds(minX: number, maxX: number, minZ: number, maxZ: number): RoadData[] {
    const cMinX = Math.floor(minX / SPATIAL_CELL);
    const cMaxX = Math.floor(maxX / SPATIAL_CELL);
    const cMinZ = Math.floor(minZ / SPATIAL_CELL);
    const cMaxZ = Math.floor(maxZ / SPATIAL_CELL);

    const seen = new Set<number>();
    const out: RoadData[] = [];
    for (let ix = cMinX; ix <= cMaxX; ix++) {
      for (let iz = cMinZ; iz <= cMaxZ; iz++) {
        const list = this.roadCells.get(`${ix},${iz}`);
        if (!list) continue;
        for (const r of list) {
          if (!seen.has(r.id)) {
            seen.add(r.id);
            out.push(r);
          }
        }
      }
    }
    return out;
  }

  public getAreasInBounds(minX: number, maxX: number, minZ: number, maxZ: number): AreaData[] {
    const cMinX = Math.floor(minX / SPATIAL_CELL);
    const cMaxX = Math.floor(maxX / SPATIAL_CELL);
    const cMinZ = Math.floor(minZ / SPATIAL_CELL);
    const cMaxZ = Math.floor(maxZ / SPATIAL_CELL);

    const seen = new Set<number>();
    const out: AreaData[] = [];
    for (let ix = cMinX; ix <= cMaxX; ix++) {
      for (let iz = cMinZ; iz <= cMaxZ; iz++) {
        const list = this.areaCells.get(`${ix},${iz}`);
        if (!list) continue;
        for (const a of list) {
          if (!seen.has(a.id)) {
            seen.add(a.id);
            out.push(a);
          }
        }
      }
    }
    return out;
  }

  public getBuildingsInBounds(
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number
  ): [number, number, number, number][] {
    const cMinX = Math.floor(minX / SPATIAL_CELL);
    const cMaxX = Math.floor(maxX / SPATIAL_CELL);
    const cMinZ = Math.floor(minZ / SPATIAL_CELL);
    const cMaxZ = Math.floor(maxZ / SPATIAL_CELL);
    const seen = new Set<[number, number, number, number]>();
    const out: [number, number, number, number][] = [];
    for (let ix = cMinX; ix <= cMaxX; ix++) {
      for (let iz = cMinZ; iz <= cMaxZ; iz++) {
        const list = this.buildingCells.get(`${ix},${iz}`);
        if (!list) continue;
        for (const b of list) {
          if (seen.has(b)) continue;
          if (
            b[0] + b[2] < minX ||
            b[0] - b[2] > maxX ||
            b[1] + b[3] < minZ ||
            b[1] - b[3] > maxZ
          ) {
            continue;
          }
          seen.add(b);
          out.push(b);
        }
      }
    }
    return out;
  }

  public getGraph(): Map<string, RoadNode> {
    return this.roadGraph;
  }

  public getMapDebugStats(): {
    overviewLoaded: boolean;
    totalRoads: number;
    totalAreas: number;
    totalBuildings: number;
    graphNodes: number;
    graphEdges: number;
    loadedChunks: number;
    pois: number;
  } {
    return {
      overviewLoaded: this.overviewLoaded,
      totalRoads: this.allRoads.length,
      totalAreas: this.allAreas.length,
      totalBuildings: this.overviewBuildingCount,
      graphNodes: this.roadGraph.size,
      graphEdges: this.graphEdgeCount,
      loadedChunks: this.loaded.size,
      pois: this.globalPois.length,
    };
  }

  private nodeCellKey(cx: number, cz: number): string {
    return `${cx},${cz}`;
  }

  private getOrCreateNode(x: number, z: number, y: number, identity: string): RoadNode {
    const existing = this.roadGraph.get(identity);
    if (existing) return existing;
    const key = identity;
    const node: RoadNode = { key, x, z, y, edges: [] };
    this.roadGraph.set(key, node);
    const ck = this.nodeCellKey(Math.floor(x / NODE_CELL), Math.floor(z / NODE_CELL));
    let list = this.nodeCells.get(ck);
    if (!list) {
      list = [];
      this.nodeCells.set(ck, list);
    }
    list.push(node);
    return node;
  }

  /** Graph nodes within `radius` meters, backed by the 50 m node spatial index. */
  public getGraphNodesInRadius(x: number, z: number, radius: number): RoadNode[] {
    const out: RoadNode[] = [];
    const rSq = radius * radius;
    const minCx = Math.floor((x - radius) / NODE_CELL);
    const maxCx = Math.floor((x + radius) / NODE_CELL);
    const minCz = Math.floor((z - radius) / NODE_CELL);
    const maxCz = Math.floor((z + radius) / NODE_CELL);
    for (let ix = minCx; ix <= maxCx; ix++) {
      for (let iz = minCz; iz <= maxCz; iz++) {
        const list = this.nodeCells.get(this.nodeCellKey(ix, iz));
        if (!list) continue;
        for (const n of list) {
          if (n.edges.length === 0) continue;
          const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
          if (d <= rSq) out.push(n);
        }
      }
    }
    return out;
  }

  private insertSpatial<T>(map: Map<string, T[]>, item: T, pts: [number, number][]): void {
    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const [x, z] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const cMinX = Math.floor(minX / SPATIAL_CELL);
    const cMaxX = Math.floor(maxX / SPATIAL_CELL);
    const cMinZ = Math.floor(minZ / SPATIAL_CELL);
    const cMaxZ = Math.floor(maxZ / SPATIAL_CELL);
    for (let ix = cMinX; ix <= cMaxX; ix++) {
      for (let iz = cMinZ; iz <= cMaxZ; iz++) {
        const k = `${ix},${iz}`;
        let arr = map.get(k);
        if (!arr) {
          arr = [];
          map.set(k, arr);
        }
        arr.push(item);
      }
    }
  }

  private addRoadToGraph(road: RoadData): void {
    if (road.points.length < 2) return;
    if (
      road.highway === 'footway' ||
      road.highway === 'path' ||
      road.highway === 'cycleway'
    ) {
      return;
    }

    const hw = road.highway || 'residential';
    const isRoundabout = Boolean(road.roundabout);
    const isOneway = Boolean(road.oneway || isRoundabout || hw === 'motorway');
    const isBridge = Boolean(road.bridge);
    const layer = road.layer ?? 0;

    for (let i = 0; i < road.points.length - 1; i++) {
      const [x1, z1] = road.points[i];
      const [x2, z2] = road.points[i + 1];
      const dist = Math.hypot(x2 - x1, z2 - z1);
      if (dist < 0.5) continue;

      const identity = (index: number) => road.nodeIds?.[index] !== undefined
        ? `osm:${road.nodeIds[index]}`
        : `legacy:${layer}:${isBridge}:${road.tunnel ?? 'no'}:${road.points[index].join(',')}`;
      const n1 = this.getOrCreateNode(x1, z1, road.elevations?.[i] ?? 0, identity(i));
      const n2 = this.getOrCreateNode(x2, z2, road.elevations?.[i + 1] ?? 0, identity(i + 1));
      if (n1.key === n2.key) continue;

      const edgeDist = Math.hypot(n2.x - n1.x, n2.z - n1.z);
      if (edgeDist < 0.3) continue;

      if (!road.onewayReverse && !n1.edges.some((e) => e.to === n2.key && e.layer === layer)) {
        n1.edges.push({
          to: n2.key,
          dist: edgeDist,
          roadName: road.name,
          width: road.width,
          highway: hw,
          oneway: isOneway,
          roundabout: isRoundabout,
          bridge: isBridge,
          layer,
        });
        this.graphEdgeCount++;
      }
      if ((!isOneway || road.onewayReverse) && !n2.edges.some((e) => e.to === n1.key && e.layer === layer)) {
        n2.edges.push({
          to: n1.key,
          dist: edgeDist,
          roadName: road.name,
          width: road.width,
          highway: hw,
          oneway: isOneway,
          roundabout: isRoundabout,
          bridge: isBridge,
          layer,
        });
        this.graphEdgeCount++;
      }
    }
  }

  private indexChunk(chunk: OsmChunk): void {
    if (this.indexedChunkKeys.has(chunk.meta.district)) return;
    this.indexedChunkKeys.add(chunk.meta.district);

    for (const area of chunk.areas) {
      this.allAreas.push(area);
      if (area.ring.length >= 3) {
        this.insertSpatial(this.areaCells, area, area.ring);
      }
    }

    for (const road of chunk.roads) {
      this.allRoads.push(road);
      if (road.points.length >= 2) {
        this.insertSpatial(this.roadCells, road, road.points);
      }
      this.addRoadToGraph(road);
    }
  }

  public findNearestRoadInfo(
    x: number,
    z: number,
    majorOnly = false
  ): {
    name: string;
    x: number;
    z: number;
    heading: number;
    dist: number;
    /** Additional geometry metadata for surface-aware driving; never changes routing. */
    width?: number;
  } {
    const cx = Math.floor(x / SPATIAL_CELL);
    const cz = Math.floor(z / SPATIAL_CELL);

    // Search 3x3 neighbourhood first; if no candidate was found, widen to whole list
    let candidates = this.getRoadsInBounds(
      (cx - 1) * SPATIAL_CELL,
      (cx + 2) * SPATIAL_CELL,
      (cz - 1) * SPATIAL_CELL,
      (cz + 2) * SPATIAL_CELL
    );
    if (candidates.length === 0) candidates = this.allRoads;

    let bestDist = Infinity;
    let bestName = 'Rajkot City';
    let bestX = x;
    let bestZ = z;
    let bestHeading = 0;
    let bestWidth: number | undefined;

    for (const road of candidates) {
      if (road.highway === 'footway' || road.highway === 'path') continue;
      if (
        majorOnly &&
        road.highway !== 'trunk' &&
        road.highway !== 'primary' &&
        road.highway !== 'secondary' &&
        road.highway !== 'tertiary'
      ) {
        continue;
      }
      const pts = road.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i];
        const [bx, bz] = pts[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const lenSq = dx * dx + dz * dz;
        if (lenSq < 0.01) continue;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / lenSq));
        const px = ax + t * dx;
        const pz = az + t * dz;
        const d = Math.hypot(x - px, z - pz);
        if (d < bestDist) {
          bestDist = d;
          // Named only from OSM-identified junctions; never invent a place name
          // for an unnamed roundabout. Ramapir Chowk was identified by the owner.
          const isNanavati = road.roundabout && Math.hypot(px + 2431.6, pz + 1034.1) < 90;
          const isRamapir = road.roundabout && Math.hypot(px + 2493.5, pz + 1681.5) < 90;
          bestName =
            road.name ||
            (isNanavati
              ? 'Nanavati Chowk'
              : isRamapir
                ? 'Ramapir Chowk'
                : road.roundabout
                  ? 'Unnamed Roundabout'
                  : 'Local Street');
          bestX = px;
          bestZ = pz;
          bestHeading = Math.atan2(dx, dz);
          bestWidth = road.width;
        }
      }
    }

    return {
      name: bestName, x: bestX, z: bestZ, heading: bestHeading, dist: bestDist,
      width: bestWidth,
    };
  }

  public findNearestGraphNode(x: number, z: number): RoadNode | null {
    // Expanding search through the node spatial index first
    let radius = 80;
    while (radius <= 1000) {
      const near = this.getGraphNodesInRadius(x, z, radius);
      if (near.length > 0) {
        let best = near[0];
        let bestDist = (best.x - x) * (best.x - x) + (best.z - z) * (best.z - z);
        for (let i = 1; i < near.length; i++) {
          const n = near[i];
          const d = (n.x - x) * (n.x - x) + (n.z - z) * (n.z - z);
          if (d < bestDist) {
            bestDist = d;
            best = n;
          }
        }
        return best;
      }
      radius *= 2;
    }
    // Fallback for edge cases (outside grid)
    let best: RoadNode | null = null;
    let bestDist = Infinity;
    for (const node of this.roadGraph.values()) {
      if (node.edges.length === 0) continue;
      const d = (node.x - x) * (node.x - x) + (node.z - z) * (node.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = node;
      }
    }
    return best;
  }

  /** Fast Binary Min-Heap A* route solver across the full real OSM road graph (whole 10x10 km city) */
  public findRoute(
    startX: number,
    startZ: number,
    goalX: number,
    goalZ: number
  ): [number, number][] {
    const startNode = this.findNearestGraphNode(startX, startZ);
    const goalNode = this.findNearestGraphNode(goalX, goalZ);
    if (!startNode || !goalNode) return [[startX, startZ], [goalX, goalZ]];
    if (startNode.key === goalNode.key) return [[startNode.x, startNode.z], [goalX, goalZ]];

    const dist = new Map<string, number>();
    const prev = new Map<string, string>();
    const visited = new Set<string>();

    const heap: { key: string; f: number }[] = [{ key: startNode.key, f: 0 }];
    const pushHeap = (item: { key: string; f: number }) => {
      heap.push(item);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].f <= heap[i].f) break;
        [heap[p], heap[i]] = [heap[i], heap[p]];
        i = p;
      }
    };
    const popHeap = () => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        while (true) {
          let smallest = i;
          const l = 2 * i + 1;
          const r = 2 * i + 2;
          if (l < heap.length && heap[l].f < heap[smallest].f) smallest = l;
          if (r < heap.length && heap[r].f < heap[smallest].f) smallest = r;
          if (smallest === i) break;
          [heap[i], heap[smallest]] = [heap[smallest], heap[i]];
          i = smallest;
        }
      }
      return top;
    };

    dist.set(startNode.key, 0);
    let iters = 0;
    // Whole-city routes can cross tens of thousands of graph nodes
    const MAX_ITERS = 90000;

    while (heap.length > 0 && iters++ < MAX_ITERS) {
      const cur = popHeap();
      if (visited.has(cur.key)) continue;
      visited.add(cur.key);

      if (cur.key === goalNode.key) break;
      const node = this.roadGraph.get(cur.key);
      if (!node) continue;
      const baseD = dist.get(cur.key)!;

      for (const edge of node.edges) {
        if (visited.has(edge.to)) continue;
        const alt = baseD + edge.dist;
        if (alt < (dist.get(edge.to) ?? Infinity)) {
          dist.set(edge.to, alt);
          prev.set(edge.to, cur.key);
          const toNode = this.roadGraph.get(edge.to)!;
          const h = Math.hypot(goalNode.x - toNode.x, goalNode.z - toNode.z) * 0.95;
          pushHeap({ key: edge.to, f: alt + h });
        }
      }
    }

    const path: [number, number][] = [];
    let walk: string | undefined = goalNode.key;
    const guard = new Set<string>();
    while (walk && !guard.has(walk)) {
      guard.add(walk);
      const n = this.roadGraph.get(walk);
      if (n) path.push([n.x, n.z]);
      if (walk === startNode.key) break;
      walk = prev.get(walk);
    }
    path.reverse();
    if (path.length === 0) return [[startX, startZ], [goalX, goalZ]];
    return path;
  }
}
