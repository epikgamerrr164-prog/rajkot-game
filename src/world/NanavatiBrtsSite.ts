/** Median between mapped ways 374237107 and 374201279, north of the circle. */
export const NANAVATI_BRTS_SITE = {
  x: -2445.373,
  z: -1122,
  yaw: Math.atan(0.157852),
  platformWidth: 1.82,
  platformLength: 36,
  roofWidth: 2.26,
  roofLength: 35.4,
  roofCenterZ: 0.7,
  rampLength: 6,
} as const;

/** Reserve space for the enclosed BRTS station without deleting the whole dual-carriageway median. */
export function overlapsNanavatiBrts(x: number, z: number, radius = 0): boolean {
  const site = NANAVATI_BRTS_SITE;
  const dx = x - site.x, dz = z - site.z;
  const u = dx * Math.cos(site.yaw) - dz * Math.sin(site.yaw);
  const v = dx * Math.sin(site.yaw) + dz * Math.cos(site.yaw);
  return Math.abs(u) < 1.2 + radius && Math.abs(v - 3) < 22 + radius;
}
