import type { OsmChunk } from '../types/world';

// Bump the DB name whenever the chunk data format or source data changes.
// v2 held pre-Overture chunks (OSM-only, almost no buildings), which caused
// returning players to see mostly empty districts from stale IndexedDB cache.
const DB_NAME = 'rajkot3d_osm_cache_v3_buildings';
const LEGACY_DB_NAMES = ['rajkot3d_osm_cache_v2', 'rajkot3d_osm_cache_v1'];
const STORE_NAME = 'chunks';

export class ChunkCache {
  private readonly mem = new Map<string, OsmChunk>();
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private readonly maxMemEntries = 32;

  private openDb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    if (typeof indexedDB === 'undefined') {
      this.dbPromise = Promise.resolve(null);
      return this.dbPromise;
    }

    // Remove legacy caches that may contain outdated chunk geometry
    for (const legacy of LEGACY_DB_NAMES) {
      try {
        indexedDB.deleteDatabase(legacy);
      } catch {
        // ignore
      }
    }

    this.dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  public async get(key: string): Promise<OsmChunk | null> {
    const inMem = this.mem.get(key);
    if (inMem) {
      // Refresh LRU order
      this.mem.delete(key);
      this.mem.set(key, inMem);
      return inMem;
    }

    const db = await this.openDb();
    if (!db) return null;

    return new Promise((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).get(key);
        req.onsuccess = () => {
          const val = req.result as OsmChunk | undefined;
          if (val) {
            this.putMem(key, val);
            resolve(val);
          } else {
            resolve(null);
          }
        };
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }

  public async set(key: string, chunk: OsmChunk): Promise<void> {
    this.putMem(key, chunk);
    const db = await this.openDb();
    if (!db) return;

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(chunk, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  private putMem(key: string, chunk: OsmChunk): void {
    if (this.mem.has(key)) this.mem.delete(key);
    this.mem.set(key, chunk);
    if (this.mem.size > this.maxMemEntries) {
      const oldest = this.mem.keys().next().value;
      if (oldest) this.mem.delete(oldest);
    }
  }
}
