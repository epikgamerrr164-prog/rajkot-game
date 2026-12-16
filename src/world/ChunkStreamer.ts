import type { ChunkLOD, OsmChunk } from '../types/world';
import type { MapLoader } from './MapLoader';
import type { CityBuilder } from './CityBuilder';

export class ChunkStreamer {
  private readonly mapLoader: MapLoader;
  private readonly cityBuilder: CityBuilder;
  private readonly buildQueue: OsmChunk[] = [];
  private readonly queuedKeys = new Set<string>();
  private readonly builtKeys = new Set<string>();

  public expandedMode = false;
  private lastStreamCx = Number.NaN;
  private lastStreamCz = Number.NaN;
  private currentCx = 0;
  private currentCz = 0;
  private lodTimer = 0;
  private mobile = false;
  private retryAfter = 0;
  public setMobileBudget(enabled: boolean): void {
    if (this.mobile === enabled) return;
    this.mobile = enabled;
    this.lastStreamCx = Number.NaN;
  }

  private onNewChunksBuilt?: () => void;

  constructor(
    mapLoader: MapLoader,
    cityBuilder: CityBuilder,
    onNewChunksBuilt?: () => void
  ) {
    this.mapLoader = mapLoader;
    this.cityBuilder = cityBuilder;
    this.onNewChunksBuilt = onNewChunksBuilt;
  }

  public async initStarter2x2(
    onProgress?: (fraction: number, detail: string) => void
  ): Promise<void> {
    onProgress?.(0.08, 'Loading Rajkot OSM manifest & road network...');
    const starterChunks = await this.mapLoader.loadStarterArea();
    const total = Math.max(1, starterChunks.length);
    let done = 0;
    for (const chunk of starterChunks) {
      onProgress?.(0.2 + (done / total) * 0.55, `Building sector ${done + 1}/${total} (${chunk.meta.district})...`);
      this.cityBuilder.buildDistrict(
        chunk,
        true,
        this.mapLoader.corrections.getDoc().walls.filter((w) => w.chunkKey === chunk.meta.district)
      );
      this.builtKeys.add(chunk.meta.district);
      done++;
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
    }
    this.onNewChunksBuilt?.();
    onProgress?.(0.78, 'Central Rajkot 2x2 km road & building sectors ready');
  }

  public enableFull10kmStreaming(playerX: number, playerZ: number): void {
    if (this.expandedMode) return;
    this.expandedMode = true;
    this.lastStreamCx = Number.NaN;
    this.lastStreamCz = Number.NaN;
    this.requestSurroundingChunks(playerX, playerZ);
  }

  public async preloadAreaRadius(centerX: number, centerZ: number, radiusChunks = 2): Promise<void> {
    const m = this.mapLoader.getManifest();
    if (!m) return;
    const pcx = Math.floor(centerX / m.chunkSize);
    const pcz = Math.floor(centerZ / m.chunkSize);

    const jobs: Promise<OsmChunk | null>[] = [];
    for (let dx = -radiusChunks; dx <= radiusChunks; dx++) {
      for (let dz = -radiusChunks; dz <= radiusChunks; dz++) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        if (
          cx < m.fullBounds.minCx ||
          cx > m.fullBounds.maxCx ||
          cz < m.fullBounds.minCz ||
          cz > m.fullBounds.maxCz
        ) {
          continue;
        }
        const key = `c_${cx}_${cz}`;
        if (!this.builtKeys.has(key)) {
          jobs.push(this.mapLoader.loadChunk(cx, cz));
        }
      }
    }
    const loaded = await Promise.all(jobs);
    for (const ch of loaded) {
      if (ch && !this.builtKeys.has(ch.meta.district)) {
        this.cityBuilder.buildDistrict(
          ch,
          Math.abs(ch.meta.cx! - pcx) <= 1 && Math.abs(ch.meta.cz! - pcz) <= 1,
          this.mapLoader.corrections.getDoc().walls.filter((w) => w.chunkKey === ch.meta.district)
        );
        this.builtKeys.add(ch.meta.district);
      }
    }
    this.onNewChunksBuilt?.();
  }

  public getBuiltChunkCount(): number {
    return this.builtKeys.size;
  }

  public getTotalAvailableChunks(): number {
    const m = this.mapLoader.getManifest();
    return m ? Object.keys(m.chunks).length : 4;
  }

  public rebuildLoadedChunks(playerX: number, playerZ: number): number {
    let rebuilt = 0;
    for (const chunk of this.mapLoader.getLoadedChunks()) {
      const key = chunk.meta.district;
      if (!this.builtKeys.has(key)) continue;
      this.cityBuilder.unloadDistrict(key);
      this.cityBuilder.buildDistrict(
        chunk,
        true,
        this.mapLoader.corrections.getDoc().walls.filter((w) => w.chunkKey === chunk.meta.district)
      );
      rebuilt++;
    }
    this.cityBuilder.syncPhysicsProximity(playerX, playerZ, true);
    this.onNewChunksBuilt?.();
    return rebuilt;
  }

  public update(dt: number, playerX: number, playerZ: number, viewDistance: number): void {
    const m = this.mapLoader.getManifest();
    if (!m) return;

    // 1. Stream in nearby chunks within 2-chunk (5x5 km) window when 10x10km mode is active,
    // and seamlessly load northern Race Course chunk (c_-1_-2) when approaching north Race Course Ring Rd
    if (!this.expandedMode && playerX > -680 && playerX < 250 && playerZ < -680) {
      const northRcKey = 'c_-1_-2';
      if (!this.builtKeys.has(northRcKey) && !this.queuedKeys.has(northRcKey)) {
        this.queuedKeys.add(northRcKey);
        void this.mapLoader.loadChunk(-1, -2).then((chunk) => {
          if (chunk && !this.builtKeys.has(northRcKey)) {
            this.buildQueue.push(chunk);
          } else {
            this.queuedKeys.delete(northRcKey);
          }
        }).catch(() => {
          this.queuedKeys.delete(northRcKey);
        });
      }
    }
    if (this.expandedMode) {
      const pcx = Math.floor(playerX / m.chunkSize);
      const pcz = Math.floor(playerZ / m.chunkSize);
      if ((pcx !== this.lastStreamCx || pcz !== this.lastStreamCz) && performance.now() >= this.retryAfter) {
        this.lastStreamCx = pcx;
        this.lastStreamCz = pcz;
        this.unloadDistantChunks(pcx, pcz);
        this.requestSurroundingChunks(playerX, playerZ);
      }
    }

    // 2. Build at most 1 streamed chunk per frame so framerate stays smooth
    if (this.buildQueue.length > 0) {
      const next = this.buildQueue.shift()!;
      this.queuedKeys.delete(next.meta.district);
      if (!this.builtKeys.has(next.meta.district)) {
        this.cityBuilder.buildDistrict(
          next,
          false,
          this.mapLoader.corrections.getDoc().walls.filter((w) => w.chunkKey === next.meta.district)
        );
        this.builtKeys.add(next.meta.district);
        this.onNewChunksBuilt?.();
      }
    }

    // 3. Update 4-tier LOD across all built chunks (~4 Hz)
    this.lodTimer += dt;
    if (this.lodTimer >= 0.25) {
      this.lodTimer = 0;
      for (const chunk of this.mapLoader.getLoadedChunks()) {
        if (!this.builtKeys.has(chunk.meta.district)) continue;
        const b = chunk.meta.bounds;
        const cx = (b.minX + b.maxX) * 0.5;
        const cz = (b.minZ + b.maxZ) * 0.5;
        const dist = Math.hypot(playerX - cx, playerZ - cz);

        let lod: ChunkLOD = 3;
        if (this.mobile) {
          const edgeDistance = Math.hypot(Math.max(b.minX - playerX, 0, playerX - b.maxX),
            Math.max(b.minZ - playerZ, 0, playerZ - b.maxZ));
          lod = edgeDistance < 120 ? 1 : edgeDistance < viewDistance ? 2 : 3;
        } else if (dist < 1100) lod = 0;
        else if (dist < Math.min(1750, viewDistance * 0.62)) lod = 1;
        else if (dist < viewDistance) lod = 2;

        this.cityBuilder.setChunkLOD(chunk.meta.district, lod);
      }
    }

    // 4. Keep only nearby building colliders attached to the physics world
    this.cityBuilder.syncPhysicsProximity(playerX, playerZ);
  }

  private unloadDistantChunks(pcx: number, pcz: number): void {
    const keepRadius = this.mobile ? 1 : 2;
    for (const key of Array.from(this.builtKeys)) {
      const match = /^c_(-?\d+)_(-?\d+)$/.exec(key);
      if (!match) continue;
      const cx = Number(match[1]);
      const cz = Number(match[2]);
      if (Math.abs(cx - pcx) > keepRadius || Math.abs(cz - pcz) > keepRadius) {
        this.cityBuilder.unloadDistrict(key);
        this.builtKeys.delete(key);
        this.mapLoader.unloadChunk(key);
      }
    }
  }

  private requestSurroundingChunks(playerX: number, playerZ: number): void {
    const m = this.mapLoader.getManifest();
    if (!m) return;
    const pcx = Math.floor(playerX / m.chunkSize);
    const pcz = Math.floor(playerZ / m.chunkSize);
    this.currentCx = pcx;
    this.currentCz = pcz;

    // Drop stale queue entries from a previous neighbourhood
    this.buildQueue.length = 0;
    this.queuedKeys.clear();

    const targets: { cx: number; cz: number; d: number }[] = [];
    const radius = this.mobile ? 1 : 2;
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = pcx + dx;
        const cz = pcz + dz;
        if (
          cx < m.fullBounds.minCx ||
          cx > m.fullBounds.maxCx ||
          cz < m.fullBounds.minCz ||
          cz > m.fullBounds.maxCz
        ) {
          continue;
        }
        const key = `c_${cx}_${cz}`;
        if (this.builtKeys.has(key) || this.queuedKeys.has(key)) continue;
        targets.push({ cx, cz, d: Math.hypot(dx, dz) });
      }
    }

    targets.sort((a, b) => a.d - b.d);
    for (const t of targets) {
      void this.mapLoader.loadChunk(t.cx, t.cz).then((chunk) => {
        if (!chunk) {
          this.retryAfter = performance.now() + 10000;
          this.lastStreamCx = Number.NaN;
          return;
        }
        const key = chunk.meta.district;
        // Ignore chunks belonging to a neighbourhood the player already left
        if (this.expandedMode && (Math.abs(t.cx - this.currentCx) > radius || Math.abs(t.cz - this.currentCz) > radius)) {
          return;
        }
        if (!this.builtKeys.has(key) && !this.queuedKeys.has(key)) {
          this.queuedKeys.add(key);
          this.buildQueue.push(chunk);
        }
      }).catch(() => {
        this.retryAfter = performance.now() + 10000;
        this.lastStreamCx = Number.NaN;
      });
    }
  }
}
