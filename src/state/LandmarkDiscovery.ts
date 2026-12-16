import { RAJKOT_LANDMARKS, type RajkotLandmarkDef } from '../world/LandmarkCatalog';

const DISCOVERY_STORAGE_KEY = 'rajkot_discovered_landmarks_v1';

export class LandmarkDiscovery {
  private readonly discovered = new Set<string>();

  constructor(initialIds?: string[]) {
    if (initialIds && initialIds.length > 0) {
      for (const id of initialIds) this.discovered.add(id);
    } else {
      try {
        const raw = localStorage.getItem(DISCOVERY_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as unknown;
          if (Array.isArray(parsed)) {
            for (const item of parsed) {
              if (typeof item === 'string') this.discovered.add(item);
            }
          }
        }
      } catch {
        // ignore storage restrictions
      }
    }
  }

  public checkProximity(x: number, z: number): RajkotLandmarkDef | null {
    for (const lm of RAJKOT_LANDMARKS) {
      if (this.discovered.has(lm.id)) continue;
      const dist = Math.hypot(x - lm.x, z - lm.z);
      if (dist <= lm.discoverRadius) {
        this.discovered.add(lm.id);
        this.persist();
        return lm;
      }
    }
    return null;
  }

  public isDiscovered(id: string): boolean {
    return this.discovered.has(id);
  }

  public getDiscoveredIds(): string[] {
    return Array.from(this.discovered);
  }

  public setDiscoveredIds(ids: string[]): void {
    this.discovered.clear();
    for (const id of ids) this.discovered.add(id);
    this.persist();
  }

  public reset(): void {
    this.discovered.clear();
    this.persist();
  }

  public getProgress(): { count: number; total: number } {
    const validIds = new Set(RAJKOT_LANDMARKS.map((l) => l.id));
    let count = 0;
    for (const id of this.discovered) {
      if (validIds.has(id)) count++;
    }
    return { count, total: RAJKOT_LANDMARKS.length };
  }

  private persist(): void {
    try {
      localStorage.setItem(DISCOVERY_STORAGE_KEY, JSON.stringify(this.getDiscoveredIds()));
    } catch {
      // ignore
    }
  }
}
