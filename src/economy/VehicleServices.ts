export interface VehicleServiceState {
  /** 0 = badly damaged, 100 = factory fresh. */
  condition: number;
  /** 0 = filthy, 100 = freshly washed. */
  cleanliness: number;
}

export interface VehicleServicesSnapshot {
  vehicles: Record<string, VehicleServiceState>;
}

const DEFAULT: VehicleServiceState = { condition: 100, cleanliness: 100 };

function clamp(v: number): number {
  return Math.max(0, Math.min(100, v));
}

/** Persistent wear and dirt for the player's own car and motorcycle. */
export class VehicleServices {
  private readonly states = new Map<string, VehicleServiceState>();

  get(id: string): VehicleServiceState {
    const existing = this.states.get(id);
    if (existing) return existing;
    const next = { ...DEFAULT };
    this.states.set(id, next);
    return next;
  }

  wear(id: string, metres: number): void {
    if (!Number.isFinite(metres) || metres <= 0) return;
    const state = this.get(id);
    state.condition = clamp(state.condition - metres * 0.0016);
    state.cleanliness = clamp(state.cleanliness - metres * 0.0024);
  }

  repairCost(id: string): number {
    return Math.ceil((100 - this.get(id).condition) * 3.5);
  }

  cleanCost(id: string): number {
    return Math.ceil((100 - this.get(id).cleanliness) * 1.6);
  }

  repair(id: string): void {
    this.get(id).condition = 100;
  }

  clean(id: string): void {
    this.get(id).cleanliness = 100;
  }

  snapshot(): VehicleServicesSnapshot {
    const vehicles: Record<string, VehicleServiceState> = {};
    for (const [id, state] of this.states) vehicles[id] = { ...state };
    return { vehicles };
  }

  restore(snapshot?: Partial<VehicleServicesSnapshot> | null): void {
    this.states.clear();
    if (!snapshot?.vehicles) return;
    for (const [id, state] of Object.entries(snapshot.vehicles)) {
      if (!state) continue;
      this.states.set(id, {
        condition: clamp(Number.isFinite(state.condition) ? state.condition : 100),
        cleanliness: clamp(Number.isFinite(state.cleanliness) ? state.cleanliness : 100),
      });
    }
  }

  reset(): void {
    this.states.clear();
  }
}
