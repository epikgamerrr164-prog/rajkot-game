type Point = readonly [number, number];
export interface NearestCarriageway {
  /** Closest point on the carriageway centreline. */
  x: number;
  z: number;
  halfWidth: number;
  oneway: boolean;
  /** Unit direction of the carriageway segment (from segment start to end). */
  ux: number;
  uz: number;
}
export interface ClearanceRoad {
  points: Point[];
  width: number;
  bridge?: boolean;
  layer?: number;
  highway: string;
  oneway?: boolean;
  id?: number;
}
interface Segment { road: ClearanceRoad; a: Point; b: Point; width: number }
const CELL = 64;

/** Broadphase index used only during chunk construction, never in the render loop. */
export class RoadClearance {
  private cells = new Map<string, Segment[]>();

  constructor(roads: readonly ClearanceRoad[], includePedestrianWays = false) {
    for (const road of roads) {
      if (road.bridge || (!includePedestrianWays && ['footway', 'path', 'pedestrian', 'cycleway'].includes(road.highway))) continue;
      for (let i = 1; i < road.points.length; i++) {
        const segment = { road, a: road.points[i - 1], b: road.points[i], width: road.width };
        const pad = road.width / 2 + 3;
        this.visit(segment.a, segment.b, pad, key => {
          const bucket = this.cells.get(key) ?? [];
          bucket.push(segment);
          this.cells.set(key, bucket);
        });
      }
    }
  }

  private visit(a: Point, b: Point, pad: number, fn: (key: string) => void) {
    for (let x = Math.floor((Math.min(a[0], b[0]) - pad) / CELL); x <= Math.floor((Math.max(a[0], b[0]) + pad) / CELL); x++) {
      for (let z = Math.floor((Math.min(a[1], b[1]) - pad) / CELL); z <= Math.floor((Math.max(a[1], b[1]) + pad) / CELL); z++) {
        fn(`${x},${z}`);
      }
    }
  }

  /** Visible intervals along a pavement strip, excluding other carriageways. */
  intervals(road: ClearanceRoad, a: Point, b: Point, halfStrip: number): [number, number][] {
    const candidates = new Set<Segment>();
    this.visit(a, b, halfStrip, key => this.cells.get(key)?.forEach(s => candidates.add(s)));
    let visible: [number, number][] = [[0, 1]];
    for (const s of candidates) {
      if (s.road === road) continue;
      const dx = s.b[0] - s.a[0], dz = s.b[1] - s.a[1];
      const length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      const ux = dx / length, uz = dz / length;
      const project = (p: Point): Point => [
        (p[0] - s.a[0]) * ux + (p[1] - s.a[1]) * uz,
        -(p[0] - s.a[0]) * uz + (p[1] - s.a[1]) * ux,
      ];
      const p = project(a), q = project(b);
      const pad = halfStrip + 0.15;
      const bounds = [[-pad, length + pad], [-s.width / 2 - pad, s.width / 2 + pad]];
      let lo = 0, hi = 1;
      for (let axis = 0; axis < 2; axis++) {
        const delta = q[axis] - p[axis], [min, max] = bounds[axis];
        if (Math.abs(delta) < 1e-8) {
          if (p[axis] < min || p[axis] > max) hi = -1;
        } else {
          const t0 = (min - p[axis]) / delta, t1 = (max - p[axis]) / delta;
          lo = Math.max(lo, Math.min(t0, t1));
          hi = Math.min(hi, Math.max(t0, t1));
        }
      }
      if (lo >= hi) continue;
      visible = visible.flatMap(([start, end]) => {
        if (hi <= start || lo >= end) return [[start, end] as [number, number]];
        const result: [number, number][] = [];
        if (lo > start) result.push([start, lo]);
        if (hi < end) result.push([hi, end]);
        return result;
      });
    }
    return visible;
  }

  /** Returns true if point (x, z) is within `margin` meters of any non-bridge roadway carriageway edge. */
  public overlapsRoad(x: number, z: number, margin = 1.6): boolean {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const segs = this.cells.get(`${ix},${iz}`);
        if (!segs) continue;
        for (const s of segs) {
          const dx = s.b[0] - s.a[0];
          const dz = s.b[1] - s.a[1];
          const l2 = dx * dx + dz * dz;
          if (l2 < 1e-4) continue;
          const t = Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / l2));
          const px = s.a[0] + dx * t;
          const pz = s.a[1] + dz * t;
          const d = Math.hypot(x - px, z - pz);
          if (d < s.width * 0.5 + margin) return true;
        }
      }
    }
    return false;
  }

  /** Returns true if a DIFFERENT ground/surface crossing road (transverse >=0 layer) covers (x, z). */
  public overlapsSurfaceCrossingRoad(self: ClearanceRoad, x: number, z: number, ux: number, uz: number, margin = 1.6): boolean {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const segs = this.cells.get(`${ix},${iz}`);
        if (!segs) continue;
        for (const s of segs) {
          if (s.road === self || (self.id !== undefined && s.road.id === self.id)) continue;
          if ((s.road.layer ?? 0) < 0 || s.road.bridge) continue;
          const dx = s.b[0] - s.a[0];
          const dz = s.b[1] - s.a[1];
          const l2 = dx * dx + dz * dz;
          if (l2 < 1e-4) continue;
          const len = Math.sqrt(l2);
          // Skip parallel/collinear twin lanes; match only crossing roadways
          if (Math.abs((dx / len) * ux + (dz / len) * uz) > 0.72) continue;
          const t = Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / l2));
          const px = s.a[0] + dx * t;
          const pz = s.a[1] + dz * t;
          if (Math.hypot(x - px, z - pz) <= s.width * 0.5 + margin) return true;
        }
      }
    }
    return false;
  }

  /**
   * Returns the nearest carriageway covering (x, z) within `margin` beyond its edge,
   * together with the projected centreline point, half-width, direction and oneway flag.
   */
  public nearestCarriageway(x: number, z: number, margin = 1.6): NearestCarriageway | null {
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    let best: NearestCarriageway | null = null;
    let bestExcess = Infinity;
    for (let ix = cx - 1; ix <= cx + 1; ix++) {
      for (let iz = cz - 1; iz <= cz + 1; iz++) {
        const segs = this.cells.get(`${ix},${iz}`);
        if (!segs) continue;
        for (const s of segs) {
          const dx = s.b[0] - s.a[0];
          const dz = s.b[1] - s.a[1];
          const l2 = dx * dx + dz * dz;
          if (l2 < 1e-4) continue;
          const t = Math.max(0, Math.min(1, ((x - s.a[0]) * dx + (z - s.a[1]) * dz) / l2));
          const px = s.a[0] + dx * t;
          const pz = s.a[1] + dz * t;
          const d = Math.hypot(x - px, z - pz);
          const excess = d - (s.width * 0.5 + margin);
          if (excess <= 0 && excess < bestExcess) {
            const len = Math.sqrt(l2);
            bestExcess = excess;
            best = {
              x: px,
              z: pz,
              halfWidth: s.width * 0.5,
              oneway: !!s.road.oneway,
              ux: dx / len,
              uz: dz / len,
            };
          }
        }
      }
    }
    return best;
  }
}
