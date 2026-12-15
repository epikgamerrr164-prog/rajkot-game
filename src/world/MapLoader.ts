import type { AreaData, GridManifest, OsmChunk, PoiData, RoadData } from '../types/world';
import { ChunkCache } from './ChunkCache';

export interface RoadNode {
  key: string;
  x: number;
  z: number;
  edges: { to: string; dist: number; roadName: string; width: number }[];
}

const SPATIAL_CELL = 500;

export class MapLoader {
  private manifest: GridManifest | null = null;
  private readonly cache = new ChunkCache();
  private readonly loaded = new Map<string, OsmChunk>();
  private readonly inflight = new Map<string, Promise<OsmChunk | null>>();
  private readonly roadGraph = new Map<string, RoadNode>();

  // Spatial indices for O(1) road/area lookup across 10 km x 10 km
  private readonly roadCells = new Map<string, RoadData[]>();
  private readonly areaCells = new Map<string, AreaData[]>();
  private readonly indexedChunkKeys = new Set<string>();

  private globalPois: PoiData[] = [];
  private readonly allRoads: RoadData[] = [];
  private readonly allAreas: AreaData[] = [];

  public async init(): Promise<GridManifest> {
    if (this.manifest) return this.manifest;
    const [mRes, pRes] = await Promise.all([
      fetch('/data/rajkot-grid/manifest.json'),
      fetch('/data/rajkot-grid/pois.json'),
    ]);
    if (!mRes.ok) throw new Error(`Failed to load Rajkot grid manifest: HTTP ${mRes.status}`);
    this.manifest = (await mRes.json()) as GridManifest;
    if (pRes.ok) {
      this.globalPois = (await pRes.json()) as PoiData[];
    }
    return this.manifest;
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
        let chunk = await this.cache.get(key);
        if (!chunk) {
          const res = await fetch(`/data/rajkot-grid/chunks/${key}.json`);
          if (!res.ok) return null;
          chunk = (await res.json()) as OsmChunk;
          void this.cache.set(key, chunk);
        }
        this.loaded.set(key, chunk);
        this.indexChunk(chunk);
        return chunk;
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

  public getPois(): PoiData[] {
    return this.globalPois;
  }

  public getRoads(): RoadData[] {
    return this.allRoads;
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

  public getGraph(): Map<string, RoadNode> {
    return this.roadGraph;
  }

  private snapKey(x: number, z: number): string {
    return `${Math.round(x / 2) * 2},${Math.round(z / 2) * 2}`;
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
      if (
        road.highway === 'footway' ||
        road.highway === 'path' ||
        road.highway === 'cycleway' ||
        road.points.length < 2
      ) {
        continue;
      }

      for (let i = 0; i < road.points.length - 1; i++) {
        const [x1, z1] = road.points[i];
        const [x2, z2] = road.points[i + 1];
        const dist = Math.hypot(x2 - x1, z2 - z1);
        if (dist < 0.5) continue;

        const k1 = this.snapKey(x1, z1);
        const k2 = this.snapKey(x2, z2);
        if (k1 === k2) continue;

        if (!this.roadGraph.has(k1)) {
          this.roadGraph.set(k1, { key: k1, x: x1, z: z1, edges: [] });
        }
        if (!this.roadGraph.has(k2)) {
          this.roadGraph.set(k2, { key: k2, x: x2, z: z2, edges: [] });
        }

        const n1 = this.roadGraph.get(k1)!;
        const n2 = this.roadGraph.get(k2)!;
        n1.edges.push({ to: k2, dist, roadName: road.name, width: road.width });
        if (!road.oneway) {
          n2.edges.push({ to: k1, dist, roadName: road.name, width: road.width });
        } else {
          n2.edges.push({ to: k1, dist: dist * 2.4, roadName: road.name, width: road.width });
        }
      }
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
  } {
    const cx = Math.floor(x / SPATIAL_CELL);
    const cz = Math.floor(z / SPATIAL_CELL);

    // Search local 3x3 cells first; fallback to full list only if sparse outskirts
    let candidates = this.getRoadsInBounds(
      (cx - 1) * SPATIAL_CELL,
      (cx + 1) * SPATIAL_CELL + SPATIAL_CELL,
      (cz - 1) * SPATIAL_CELL,
      (cz + 1) * SPATIAL_CELL + SPATIAL_CELL
    );
    if (candidates.length === 0) candidates = this.allRoads;

    let bestDist = Infinity;
    let bestName = 'Rajkot City';
    let bestX = x;
    let bestZ = z;
    let bestHeading = 0;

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
          bestName = road.name || (road.roundabout ? 'Rajkot Circle' : 'Local Street');
          bestX = px;
          bestZ = pz;
          bestHeading = Math.atan2(dx, dz);
        }
      }
    }

    return { name: bestName, x: bestX, z: bestZ, heading: bestHeading, dist: bestDist };
  }

  public findNearestGraphNode(x: number, z: number): RoadNode | null {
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

  /** Fast Binary Min-Heap A* route solver across the real OSM road graph */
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

    while (heap.length > 0 && iters++ < 25000) {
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
          const h = Math.hypot(goalNode.x - toNode.x, goalNode.z - toNode.z) * 0.92;
          pushHeap({ key: edge.to, f: alt + h });
        }
      }
    }

    const path: [number, number][] = [];
    let walk: string | undefined = goalNode.key;
    while (walk) {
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
