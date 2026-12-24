import type { RoadData } from '../types/world';

/** Median between mapped ways 374237107 and 374201279, north of the circle. */
export const NANAVATI_BRTS_SITE = {
  x: -2445.373,
  z: -1122,
  yaw: Math.atan(0.157852),
  platformWidth: 2.96,
  platformLength: 36,
  roofWidth: 3.40,
  roofLength: 35.4,
  roofCenterZ: 0.7,
  rampLength: 6,
} as const;

const FLARE_PER_SIDE = 0.72;
const FLARE_FLAT_MIN_V = -20;
const FLARE_FLAT_MAX_V = 25;
const FLARE_TAPER = 12;

function brtsFlareShiftU(v: number, dir: number): number {
  if (v <= FLARE_FLAT_MIN_V - FLARE_TAPER || v >= FLARE_FLAT_MAX_V + FLARE_TAPER) return 0;
  if (v < FLARE_FLAT_MIN_V) {
    const t = (v - (FLARE_FLAT_MIN_V - FLARE_TAPER)) / FLARE_TAPER;
    return dir * FLARE_PER_SIDE * (t * t * (3 - 2 * t));
  }
  if (v <= FLARE_FLAT_MAX_V) return dir * FLARE_PER_SIDE;
  const t = 1 - (v - FLARE_FLAT_MAX_V) / FLARE_TAPER;
  return dir * FLARE_PER_SIDE * (t * t * (3 - 2 * t));
}

/**
 * Gently bow mapped 150 Ft Ring Road dual carriageways (374201279 / 374237107)
 * outward around the median BRTS bay so traffic lanes and a walkable 2.96 m station fit cleanly.
 */
export function flareNanavatiBrtsRoad<T extends Pick<RoadData, 'id' | 'points' | 'nodeIds'>>(road: T): T {
  const dir = road.id === 374201279 ? 1 : road.id === 374237107 ? -1 : 0;
  if (dir === 0 || road.points.length < 2) return road;

  const site = NANAVATI_BRTS_SITE;
  const c = Math.cos(site.yaw);
  const s = Math.sin(site.yaw);
  const toLocal = (x: number, z: number): [number, number] => {
    const dx = x - site.x, dz = z - site.z;
    return [dx * c - dz * s, dx * s + dz * c];
  };
  const cutsV = [
    FLARE_FLAT_MIN_V - FLARE_TAPER,
    FLARE_FLAT_MIN_V,
    4,
    FLARE_FLAT_MAX_V,
    FLARE_FLAT_MAX_V + FLARE_TAPER,
  ];

  const idNum = Math.abs(Number(road.id) || 0);
  const outPts: [number, number][] = [];
  const outNodes: (number | string)[] | undefined = road.nodeIds ? [] : undefined;
  let synthSeq = 1;

  for (let i = 0; i < road.points.length; i++) {
    const [ax, az] = road.points[i];
    const [, va] = toLocal(ax, az);
    const sa = brtsFlareShiftU(va, dir);
    outPts.push([ax + sa * c, az - sa * s]);
    if (outNodes && road.nodeIds) outNodes.push(road.nodeIds[i] ?? -(idNum * 100 + synthSeq++));

    if (i === road.points.length - 1) break;
    const [bx, bz] = road.points[i + 1];
    const [, vb] = toLocal(bx, bz);
    if (Math.abs(vb - va) < 1e-4) continue;

    const ts: number[] = [];
    for (const cv of cutsV) {
      const t = (cv - va) / (vb - va);
      if (t > 0.015 && t < 0.985) ts.push(t);
    }
    ts.sort((p, q) => p - q);
    for (const t of ts) {
      const px = ax + (bx - ax) * t;
      const pz = az + (bz - az) * t;
      const [, vp] = toLocal(px, pz);
      const sp = brtsFlareShiftU(vp, dir);
      outPts.push([px + sp * c, pz - sp * s]);
      if (outNodes) outNodes.push(-(idNum * 100 + synthSeq++));
    }
  }

  return {
    ...road,
    points: outPts,
    ...(outNodes ? { nodeIds: outNodes } : {}),
  };
}

/** Reserve space for the enclosed BRTS station without deleting the whole dual-carriageway median. */
export function overlapsNanavatiBrts(x: number, z: number, radius = 0): boolean {
  const site = NANAVATI_BRTS_SITE;
  const dx = x - site.x, dz = z - site.z;
  const u = dx * Math.cos(site.yaw) - dz * Math.sin(site.yaw);
  const v = dx * Math.sin(site.yaw) + dz * Math.cos(site.yaw);
  return Math.abs(u) < 1.85 + radius && Math.abs(v - 3) < 22 + radius;
}
