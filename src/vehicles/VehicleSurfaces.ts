import type { MapLoader } from '../world/MapLoader';
import type { WeatherSystem } from '../environment/WeatherSystem';

/**
 * Driving surface classifications. Values are gameplay profiles derived from
 * the licensed road/area data and the existing weather state; they are not
 * surveyed friction coefficients.
 */
export type DrivingSurface =
  | 'asphalt'
  | 'wet-asphalt'
  | 'footpath'
  | 'dirt'
  | 'grass'
  | 'water';

export interface SurfaceSample {
  kind: DrivingSurface;
  /** Multiplier applied to the wheel frictionSlip of every wheel. */
  grip: number;
  /** Extra coasting drag, as a fraction of the vehicle's speed. */
  drag: number;
}

const PROFILES: Record<DrivingSurface, Omit<SurfaceSample, 'kind'>> = {
  asphalt: { grip: 1, drag: 0.004 },
  'wet-asphalt': { grip: 0.72, drag: 0.006 },
  footpath: { grip: 0.82, drag: 0.055 },
  dirt: { grip: 0.62, drag: 0.035 },
  grass: { grip: 0.5, drag: 0.06 },
  water: { grip: 0.32, drag: 0.12 },
};

export type SurfaceSampler = (x: number, z: number) => SurfaceSample;

function inRing(x: number, z: number, ring: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j];
    const [bx, bz] = ring[i];
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
  }
  return inside;
}

/**
 * Builds a surface sampler from the same road, area and
 * weather data already loaded by the game. The sampler is called at a low
 * frequency for the player vehicle only, so no routing or map data is copied.
 */
export function createVehicleSurfaceSampler(
  map: MapLoader,
  weather: WeatherSystem
): SurfaceSampler {
  return (x, z) => {
    const make = (kind: DrivingSurface): SurfaceSample => ({ kind, ...PROFILES[kind] });
    const road = map.findNearestRoadInfo(x, z);
    const halfWidth = (road.width ?? 6) * 0.5;
    const onCarriageway = road.dist <= halfWidth + 0.35;

    if (onCarriageway) {
      if (weather.wetness > 0.25) return make('wet-asphalt');
      return make('asphalt');
    }

    // A narrow band outside the carriageway represents the mapped raised
    // footpath/curb. It is not a surveyed sidewalk polygon.
    if (road.dist <= halfWidth + 2.4) return make('footpath');

    for (const area of map.getAreasInBounds(x - 1, x + 1, z - 1, z + 1)) {
      if (area.ring.length >= 3 && inRing(x, z, area.ring)) {
        return make(area.kind === 'water' ? 'water' : 'grass');
      }
    }
    return make('dirt');
  };
}
