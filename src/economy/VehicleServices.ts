export interface VehicleServiceState {
  /** 0 = badly damaged, 100 = factory fresh. */
  condition: number;
  /** 0 = filthy, 100 = freshly washed. */
  cleanliness: number;
  /** Engine health; scales available engine force. */
  engine: number;
  /** Tire health; scales wheel grip. */
  tires: number;
  headlightsBroken: boolean;
  windowsBroken: boolean;
}

export interface VehicleServicesSnapshot {
  vehicles: Record<string, VehicleServiceState>;
}

const DEFAULT: VehicleServiceState = {
  condition: 100,
  cleanliness: 100,
  engine: 100,
  tires: 100,
  headlightsBroken: false,
  windowsBroken: false,
};

function clamp(v: number): number {
  return Math.max(0, Math.min(100, v));
}

function readState(raw: Partial<VehicleServiceState> | undefined): VehicleServiceState {
  const num = (value: unknown, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const condition = num(raw?.condition, 100);
  return {
    condition: clamp(condition),
    cleanliness: clamp(num(raw?.cleanliness, 100)),
    engine: clamp(num(raw?.engine, condition)),
    tires: clamp(num(raw?.tires, condition)),
    headlightsBroken: raw?.headlightsBroken === true,
    windowsBroken: raw?.windowsBroken === true,
  };
}

/** Persistent wear, damage and dirt for the player's own car and motorcycle. */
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
    state.tires = clamp(state.tires - metres * 0.0011);
  }

  /** Applies a collision's damage. Returns the condition loss (0 when trivial). */
  applyImpact(id: string, impactSpeed: number, hasWindows: boolean): number {
    if (!Number.isFinite(impactSpeed) || impactSpeed < 4) return 0;
    const state = this.get(id);
    const loss = Math.min(35, (impactSpeed - 4) * 1.8);
    state.condition = clamp(state.condition - loss);
    state.engine = clamp(state.engine - loss * 0.55);
    state.tires = clamp(state.tires - loss * 0.32);
    if (impactSpeed >= 12) state.headlightsBroken = true;
    if (hasWindows && impactSpeed >= 9) state.windowsBroken = true;
    return loss;
  }

  /** Handling multipliers consumed by VehicleManager; severe damage matters. */
  getPerformance(id: string): { engine: number; grip: number; braking: number } {
    const s = this.get(id);
    return {
      engine: 0.55 + 0.45 * (s.engine / 100),
      grip: 0.72 + 0.28 * (s.tires / 100),
      braking: 0.7 + 0.3 * (s.tires / 100),
    };
  }

  repairCost(id: string): number {
    const s = this.get(id);
    return Math.ceil((100 - s.condition) * 3.5);
  }

  cleanCost(id: string): number {
    return Math.ceil((100 - this.get(id).cleanliness) * 1.6);
  }

  repair(id: string): void {
    const state = this.get(id);
    Object.assign(state, DEFAULT, { cleanliness: state.cleanliness });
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
      this.states.set(id, readState(state));
    }
  }

  reset(): void {
    this.states.clear();
  }
}
