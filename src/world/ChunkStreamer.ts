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
  private lodTimer = 0;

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

  public async initStarter2x2(): Promise<void> {
    const starterChunks = await this.mapLoader.loadStarterArea();
    for (const chunk of starterChunks) {
      this.cityBuilder.buildDistrict(chunk, true);
      this.builtKeys.add(chunk.meta.district);
    }
    this.onNewChunksBuilt?.();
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
        this.cityBuilder.buildDistrict(ch, Math.abs(ch.meta.cx! - pcx) <= 1 && Math.abs(ch.meta.cz! - pcz) <= 1);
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

  public update(dt: number, playerX: number, playerZ: number, viewDistance: number): void {
    const m = this.mapLoader.getManifest();
    if (!m) return;

    // 1. Stream in nearby chunks within 2-chunk (5x5 km) window when 10x10km mode is active
    if (this.expandedMode) {
      const pcx = Math.floor(playerX / m.chunkSize);
      const pcz = Math.floor(playerZ / m.chunkSize);
      if (pcx !== this.lastStreamCx || pcz !== this.lastStreamCz) {
        this.lastStreamCx = pcx;
        this.lastStreamCz = pcz;
        this.requestSurroundingChunks(playerX, playerZ);
      }
    }

    // 2. Build at most 1 streamed chunk per frame so framerate stays smooth
    if (this.buildQueue.length > 0) {
      const next = this.buildQueue.shift()!;
      this.queuedKeys.delete(next.meta.district);
      if (!this.builtKeys.has(next.meta.district)) {
        const b = next.meta.bounds;
        const cx = (b.minX + b.maxX) * 0.5;
        const cz = (b.minZ + b.maxZ) * 0.5;
        const dist = Math.hypot(playerX - cx, playerZ - cz);
        this.cityBuilder.buildDistrict(next, dist < 1350);
        this.builtKeys.add(next.meta.district);
        this.onNewChunksBuilt?.();
      }
    }

    // 3. Update 3-tier LOD across all built chunks (~4 Hz)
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
        if (dist < 1250) lod = 0;
        else if (dist < Math.min(2200, viewDistance * 0.72)) lod = 1;
        else if (dist < viewDistance) lod = 2;

        this.cityBuilder.setChunkLOD(chunk.meta.district, lod);
      }
    }
  }

  private requestSurroundingChunks(playerX: number, playerZ: number): void {
    const m = this.mapLoader.getManifest();
    if (!m) return;
    const pcx = Math.floor(playerX / m.chunkSize);
    const pcz = Math.floor(playerZ / m.chunkSize);

    const targets: { cx: number; cz: number; d: number }[] = [];
    const radius = 2; // 5x5 km active streaming neighborhood around player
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
        if (chunk && !this.builtKeys.has(chunk.meta.district) && !this.queuedKeys.has(chunk.meta.district)) {
          this.queuedKeys.add(chunk.meta.district);
          this.buildQueue.push(chunk);
        }
      });
    }
  }
}
