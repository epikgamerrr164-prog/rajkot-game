import type { BuildingData, OsmChunk } from '../types/world';
import { GANDHIGRAM_HOME } from './GandhigramHome';
import { REPLACED_LANDMARK_BUILDING_IDS } from './LandmarkCatalog';
import type { MapLoader } from './MapLoader';
import { RoadClearance, type ClearanceRoad } from './RoadClearance';

type Point = readonly [number, number];

const HOME_RADIUS = 235;
// Work extent around the home and Nanavati approach, not an administrative boundary.
export function inGandhigramCore(x: number, z: number): boolean {
  return x >= -2520 && x <= -1930 && z >= -1420 && z <= -880;
}
const RACE_COURSE_FRONTAGE_DEPTH = 160;
const footprintEdge: ClearanceRoad = { points: [], width: 0, highway: '' };

// Selection boundary only, following the outer carriageways of Race Course
// Circle, Race Course Ring Road and Raiya Road in the checked-in OSM extract.
// It is not used to render or move any roads, fences or buildings.
const raceCourseBoundary: Point[] = [
  [-497, -219], [-515, -246], [-542, -399], [-550, -484], [-549, -542],
  [-520, -660], [-476, -802], [-430, -945], [-347, -1150], [-321, -1201],
  [-281, -1235], [-230, -1256], [-150, -1271], [-74, -1285], [-49, -1282],
  [-36, -1266], [-25, -1214], [-14, -1015], [-6, -847], [3, -710],
  [18, -665], [13, -648], [-5, -557], [-21, -462], [-40, -273],
  [-36, -263], [-53, -247], [-142, -248], [-224, -240], [-414, -220], [-470, -211],
];

const home = GANDHIGRAM_HOME;
const cos = Math.cos(home.yaw);
const sin = Math.sin(home.yaw);
// Includes the compound walls, entrance apron and space to swing the gate.
const homeReserve = ([[-14, -16.5], [14, -16.5], [14, 12], [-14, 12]] as Point[])
  .map(([x, z]): Point => [home.x + x * cos + z * sin, home.z - x * sin + z * cos]);

function contains(ring: readonly Point[], [x, z]: Point): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i];
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) inside = !inside;
  }
  return inside;
}

function distanceToEdge(point: Point, a: Point, b: Point): number {
  const dx = b[0] - a[0], dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz;
  const t = lengthSquared > 0
    ? Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared))
    : 0;
  return Math.hypot(point[0] - a[0] - dx * t, point[1] - a[1] - dz * t);
}

function edgesCross(a: Point, b: Point, c: Point, d: Point): boolean {
  const side = (p: Point, q: Point, r: Point) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
}

function overlaps(ring: readonly Point[], reserve: readonly Point[]): boolean {
  if (ring.some(point => contains(reserve, point)) || reserve.some(point => contains(ring, point))) return true;
  return ring.some((a, i) => reserve.some((c, j) => edgesCross(a, ring[(i + 1) % ring.length], c, reserve[(j + 1) % reserve.length])));
}

export function selectNeighborhoodBuildings(chunk: OsmChunk, map: MapLoader): BuildingData[] {
  const candidates = chunk.buildings.filter(building => {
    const ring = building.ring;
    if (ring.length < 3 || REPLACED_LANDMARK_BUILDING_IDS.has(building.id)) return false;

    const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length;
    const z = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const nearHome = inGandhigramCore(x, z) || Math.hypot(x - home.x, z - home.z) <= HOME_RADIUS;
    const nearRaceCourse = x >= -715 && x <= 178 && z >= -1445 && z <= -50 &&
      raceCourseBoundary.some((a, i) => distanceToEdge([x, z], a, raceCourseBoundary[(i + 1) % raceCourseBoundary.length]) <= RACE_COURSE_FRONTAGE_DEPTH);
    if (!nearHome && !nearRaceCourse) return false;
    if (nearHome && overlaps(ring, homeReserve)) return false;
    return !nearRaceCourse || !overlaps(ring, raceCourseBoundary);
  });
  if (candidates.length === 0) return candidates;

  // The 1 km chunk stores a footprint by its owner; a road in the next
  // chunk can still cross it. Use the city-wide overview regardless of LOD.
  const { minX, maxX, minZ, maxZ } = chunk.meta.bounds;
  const roads = new Map(
    map.getRoadsInBounds(minX - 100, maxX + 100, minZ - 100, maxZ + 100).map(road => [road.id, road])
  );
  for (const road of chunk.roads) roads.set(road.id, road);
  const clearance = new RoadClearance([...roads.values()].filter(road => (road.layer ?? 0) >= 0), true);
  const areas = [...chunk.areas, ...map.getAreasInBounds(minX - 100, maxX + 100, minZ - 100, maxZ + 100)];

  return candidates.filter(({ ring }) => {
    if (areas.some(area => area.ring.length >= 3 && overlaps(ring, area.ring))) return false;
    // Test full wall edges against road strips rather than just footprint centres.
    return ring.every((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const visible = clearance.intervals(footprintEdge, a, b, 0.25);
      return visible.length === 1 && visible[0][0] === 0 && visible[0][1] === 1;
    });
  });
}
