import * as THREE from 'three';
import { overlapsNanavatiBrts } from './NanavatiBrtsSite';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type * as CANNON from 'cannon-es';
import type { AreaData, OsmChunk, RoadData } from '../types/world';
import { COLLISION_GROUPS, type PhysicsWorld } from '../physics/PhysicsWorld';
import type { NearestCarriageway, RoadClearance } from './RoadClearance';
import {
  RUNWAY,
  VERIFIED_AEROWAY,
  VERIFIED_PLATFORMS,
  VERIFIED_RAILS,
} from './VerifiedInfraData';
import { isRaceCourseParkArea } from './RaceCourseBuilder';

export interface InfraLampPlacement {
  pos: THREE.Vector3;
  yaw: number;
}

type Pt = [number, number];
type Quad = [Pt, Pt, Pt, Pt];

// ---------------------------------------------------------------------------
// Geometry helpers shared by the verified airport & railway reconstruction
// ---------------------------------------------------------------------------

function pointInPoly(x: number, z: number, poly: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const zi = poly[i][1];
    const xj = poly[j][0];
    const zj = poly[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distToSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

function distToPolyline(px: number, pz: number, pts: readonly Pt[]): number {
  let m = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSeg(px, pz, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
    if (d < m) m = d;
  }
  return m;
}

function segIntersect(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const rx = b[0] - a[0];
  const rz = b[1] - a[1];
  const sx = d[0] - c[0];
  const sz = d[1] - c[1];
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = c[0] - a[0];
  const qz = c[1] - a[1];
  const t = (qx * sz - qz * sx) / den;
  const u = (qx * rz - qz * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return [a[0] + rx * t, a[1] + rz * t];
}

function chunkRect(key: string): [number, number, number, number] | null {
  const m = /^c_(-?\d+)_(-?\d+)$/.exec(key);
  if (!m) return null;
  const ix = Number(m[1]);
  const iz = Number(m[2]);
  return [ix * 1000, iz * 1000, ix * 1000 + 1000, iz * 1000 + 1000];
}

/** Sutherland–Hodgman clip of a simple polygon against an axis-aligned chunk rectangle. */
function clipPolyToRect(poly: readonly Pt[], x0: number, z0: number, x1: number, z1: number): Pt[] {
  let out: Pt[] = [];
  for (const p of poly) {
    const prev = out[out.length - 1];
    if (!prev || prev[0] !== p[0] || prev[1] !== p[1]) out.push([p[0], p[1]]);
  }
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  if (out.length < 3) return [];
  const clip = (inside: (p: Pt) => boolean, cut: (a: Pt, b: Pt) => Pt) => {
    if (out.length === 0) return;
    const next: Pt[] = [];
    for (let i = 0; i < out.length; i++) {
      const cur = out[i];
      const prev = out[(i + out.length - 1) % out.length];
      const cIn = inside(cur);
      const pIn = inside(prev);
      if (cIn) {
        if (!pIn) next.push(cut(prev, cur));
        next.push(cur);
      } else if (pIn) {
        next.push(cut(prev, cur));
      }
    }
    out = next;
  };
  clip(
    (p) => p[0] >= x0,
    (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]
  );
  clip(
    (p) => p[0] <= x1,
    (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]
  );
  clip(
    (p) => p[1] >= z0,
    (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0]
  );
  clip(
    (p) => p[1] <= z1,
    (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1]
  );
  return out;
}

/** Liang–Barsky segment clip against a chunk rectangle. */
function clipSegToRect(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  x0: number,
  z0: number,
  x1: number,
  z1: number
): [number, number, number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = bx - ax;
  const dz = bz - az;
  const p = [-dx, dx, -dz, dz];
  const q = [ax - x0, x1 - ax, az - z0, z1 - az];
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null;
    } else {
      const r = q[i] / p[i];
      if (p[i] < 0) {
        if (r > t1) return null;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return null;
        if (r < t1) t1 = r;
      }
    }
  }
  if (t1 - t0 < 1e-6) return null;
  return [ax + t0 * dx, az + t0 * dz, ax + t1 * dx, az + t1 * dz];
}

/** Miter-scaled 2D normals for an open polyline. */
function polylineNormals(pts: readonly Pt[]): Pt[] {
  const n = pts.length;
  const segN: Pt[] = [];
  for (let i = 0; i < n - 1; i++) {
    const dx = pts[i + 1][0] - pts[i][0];
    const dz = pts[i + 1][1] - pts[i][1];
    const len = Math.hypot(dx, dz) || 1;
    segN.push([-dz / len, dx / len]);
  }
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (i === 0) out.push(segN[0]);
    else if (i === n - 1) out.push(segN[n - 2]);
    else {
      const a = segN[i - 1];
      const b = segN[i];
      let mx = a[0] + b[0];
      let mz = a[1] + b[1];
      const ml = Math.hypot(mx, mz);
      if (ml < 1e-4) {
        out.push(a);
      } else {
        mx /= ml;
        mz /= ml;
        const scale = Math.min(2.2, 1 / Math.max(0.35, mx * a[0] + mz * a[1]));
        out.push([mx * scale, mz * scale]);
      }
    }
  }
  return out;
}

function ribbonQuads(pts: readonly Pt[], halfW: number): Quad[] {
  if (pts.length < 2) return [];
  const offs = polylineNormals(pts);
  const quads: Quad[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const oa = offs[i];
    const ob = offs[i + 1];
    quads.push([
      [a[0] + oa[0] * halfW, a[1] + oa[1] * halfW],
      [a[0] - oa[0] * halfW, a[1] - oa[1] * halfW],
      [b[0] - ob[0] * halfW, b[1] - ob[1] * halfW],
      [b[0] + ob[0] * halfW, b[1] + ob[1] * halfW],
    ]);
  }
  return quads;
}

function offsetPolyline(pts: readonly Pt[], offset: number): Pt[] {
  const offs = polylineNormals(pts);
  return pts.map((p, i) => [p[0] + offs[i][0] * offset, p[1] + offs[i][1] * offset] as Pt);
}

function flatQuad(ax: number, az: number, bx: number, bz: number, halfW: number): Quad {
  const dx = bx - ax;
  const dz = bz - az;
  const len = Math.hypot(dx, dz) || 1;
  const nx = (-dz / len) * halfW;
  const nz = (dx / len) * halfW;
  return [
    [ax + nx, az + nz],
    [ax - nx, az - nz],
    [bx - nx, bz - nz],
    [bx + nx, bz + nz],
  ];
}

/** Triangulates XZ polygons into a flat, upward-facing indexed-free geometry. */
function makeFlatGeometry(polys: readonly (readonly Pt[])[], y: number): THREE.BufferGeometry | null {
  const pos: number[] = [];
  for (const poly of polys) {
    if (poly.length < 3) continue;
    const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
    let faces: number[][];
    try {
      faces = THREE.ShapeUtils.triangulateShape(contour, []);
    } catch {
      continue;
    }
    for (const f of faces) {
      const a = poly[f[0]];
      const b = poly[f[1]];
      const c = poly[f[2]];
      if (!a || !b || !c) continue;
      const crossY = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
      if (crossY >= 0) pos.push(a[0], y, a[1], b[0], y, b[1], c[0], y, c[1]);
      else pos.push(a[0], y, a[1], c[0], y, c[1], b[0], y, b[1]);
    }
  }
  if (pos.length === 0) return null;
  const tri = new Float32Array(pos);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(tri, 3));
  const normals = new Float32Array(tri.length);
  for (let i = 1; i < normals.length; i += 3) normals[i] = 1;
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((tri.length / 3) * 2), 2));
  return geo;
}

/** Raised slab geometry: flat top + vertical perimeter skirt (render with DoubleSide material). */
function makeSlabGeometry(polys: readonly (readonly Pt[])[], height: number): THREE.BufferGeometry | null {
  const pos: number[] = [];
  const nor: number[] = [];
  const pushTri = (
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    nx: number,
    ny: number,
    nz: number
  ) => {
    pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    nor.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  };
  for (const poly of polys) {
    if (poly.length < 3) continue;
    const contour = poly.map((p) => new THREE.Vector2(p[0], p[1]));
    let faces: number[][];
    try {
      faces = THREE.ShapeUtils.triangulateShape(contour, []);
    } catch {
      continue;
    }
    for (const f of faces) {
      const a = poly[f[0]];
      const b = poly[f[1]];
      const c = poly[f[2]];
      if (!a || !b || !c) continue;
      const crossY = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]);
      if (crossY >= 0) pushTri(a[0], height, a[1], b[0], height, b[1], c[0], height, c[1], 0, 1, 0);
      else pushTri(a[0], height, a[1], c[0], height, c[1], b[0], height, b[1], 0, 1, 0);
    }
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i];
      const b = poly[(i + 1) % poly.length];
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const len = Math.hypot(dx, dz) || 1;
      const nx = dz / len;
      const nz = -dx / len;
      pushTri(a[0], 0, a[1], b[0], 0, b[1], b[0], height, b[1], nx, 0, nz);
      pushTri(a[0], 0, a[1], b[0], height, b[1], a[0], height, a[1], nx, 0, nz);
    }
  }
  if (pos.length === 0) return null;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  return geo;
}

const AIRPORT_ZONE_BOUNDS = { x0: -1920, x1: -560, z0: -2180, z1: -840 };
const RAIL_ZONE_BOUNDS = { x0: 720, x1: 1480, z0: -2480, z1: -1290 };
const AIRSIDE_ZONE_POLYS: readonly (readonly Pt[])[] = VERIFIED_AEROWAY.filter(
  (w) => w.kind === 'apron' || w.kind === 'terminal' || w.kind === 'tower'
).map((w) => w.pts);
const TAXIWAY_ZONE_LINES: readonly (readonly Pt[])[] = VERIFIED_AEROWAY.filter(
  (w) => w.kind === 'taxiway'
).map((w) => w.pts);
const PLATFORM_POLYS: readonly (readonly Pt[])[] = VERIFIED_PLATFORMS.map((p) => p.pts);

const EXTERNAL_EXCLUSION_ZONES: ((x: number, z: number) => boolean)[] = [];

export function registerRestrictedCompoundZone(fn: (x: number, z: number) => boolean): void {
  EXTERNAL_EXCLUSION_ZONES.push(fn);
}

/**
 * Spatial exclusion zones for AI traffic and pedestrian spawns/routing, derived from the
 * verified OSM aeroway / railway geometry (not a guessed rectangular box):
 * - Old Rajkot Airport: runway 05/23 strip, paved aprons, terminal/tower footprints and taxiways
 * - Rajkot Junction railway: active broad-gauge trackbeds and mapped platforms
 */
export function isRestrictedAirsideOrRailZone(x: number, z: number): boolean {
  for (const fn of EXTERNAL_EXCLUSION_ZONES) {
    if (fn(x, z)) return true;
  }
  if (x > AIRPORT_ZONE_BOUNDS.x0 && x < AIRPORT_ZONE_BOUNDS.x1 && z > AIRPORT_ZONE_BOUNDS.z0 && z < AIRPORT_ZONE_BOUNDS.z1) {
    if (distToPolyline(x, z, RUNWAY.pts) < RUNWAY.widthM * 0.5 + 1.5) return true;
    for (const poly of AIRSIDE_ZONE_POLYS) {
      if (pointInPoly(x, z, poly)) return true;
    }
    for (const line of TAXIWAY_ZONE_LINES) {
      if (distToPolyline(x, z, line) < 7) return true;
    }
  }
  if (x > RAIL_ZONE_BOUNDS.x0 && x < RAIL_ZONE_BOUNDS.x1 && z > RAIL_ZONE_BOUNDS.z0 && z < RAIL_ZONE_BOUNDS.z1) {
    for (const r of VERIFIED_RAILS) {
      if (distToPolyline(x, z, r.pts) < 4.6) return true;
    }
    for (const poly of PLATFORM_POLYS) {
      if (pointInPoly(x, z, poly)) return true;
    }
  }
  return false;
}

function ensureAttribs(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  if (!geo.getAttribute('uv')) {
    const c = geo.getAttribute('position').count;
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(c * 2), 2));
  }
  for (const key of Object.keys(geo.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') geo.deleteAttribute(key);
  }
  return geo;
}

export class InfrastructureBuilder {
  private readonly physics: PhysicsWorld;

  private readonly curbLightMat: THREE.MeshStandardMaterial;
  private readonly curbDarkMat: THREE.MeshStandardMaterial;
  private readonly planterSoilMat: THREE.MeshStandardMaterial;
  private readonly shrubMat: THREE.MeshStandardMaterial;
  private readonly concreteJerseyMat: THREE.MeshStandardMaterial;
  private readonly laneWhiteMat: THREE.MeshStandardMaterial;
  private readonly hazardYellowMat: THREE.MeshStandardMaterial;
  private readonly ironMat: THREE.MeshStandardMaterial;
  private readonly ballastMat: THREE.MeshStandardMaterial;
  private readonly runwayAsphaltMat: THREE.MeshStandardMaterial;
  private readonly aircraftWhiteMat: THREE.MeshStandardMaterial;
  private readonly aircraftAccentMat: THREE.MeshStandardMaterial;
  private readonly apronAsphaltMat: THREE.MeshStandardMaterial;
  private readonly taxiwayAsphaltMat: THREE.MeshStandardMaterial;
  private readonly platformMat: THREE.MeshStandardMaterial;
  private readonly railSteelMat: THREE.MeshStandardMaterial;
  private readonly fencePanelMat: THREE.MeshStandardMaterial;

  constructor(physics: PhysicsWorld) {
    this.physics = physics;
    this.curbLightMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.78 });
    this.curbDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82 });
    this.planterSoilMat = new THREE.MeshStandardMaterial({ color: 0x5c4738, roughness: 0.96 });
    this.shrubMat = new THREE.MeshStandardMaterial({ color: 0x2f7a3e, roughness: 0.86 });
    this.concreteJerseyMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.88 });
    this.laneWhiteMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.72,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.hazardYellowMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.52 });
    this.ironMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.65 });
    this.ballastMat = new THREE.MeshStandardMaterial({ color: 0x6b645c, roughness: 0.96 });
    this.runwayAsphaltMat = new THREE.MeshStandardMaterial({ color: 0x262b30, roughness: 0.86 });
    this.aircraftWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.28, metalness: 0.25 });
    this.aircraftAccentMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.35, metalness: 0.3 });
    this.apronAsphaltMat = new THREE.MeshStandardMaterial({
      color: 0x353c44,
      roughness: 0.9,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.taxiwayAsphaltMat = new THREE.MeshStandardMaterial({
      color: 0x2d333a,
      roughness: 0.88,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    this.platformMat = new THREE.MeshStandardMaterial({
      color: 0xbdb3a3,
      roughness: 0.9,
      side: THREE.DoubleSide,
    });
    this.railSteelMat = new THREE.MeshStandardMaterial({ color: 0x8b929c, roughness: 0.32, metalness: 0.82 });
    this.fencePanelMat = new THREE.MeshStandardMaterial({ color: 0x52606f, roughness: 0.5, metalness: 0.55 });
  }

  public buildRoadInfrastructure(
    chunk: OsmChunk,
    roads: RoadData[],
    clearance: RoadClearance,
    intersections: Map<string, { x: number; z: number; count: number; maxW: number }>,
    buildingsGroup: THREE.Group,
    minorGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[],
    lampPlacements: InfraLampPlacement[]
  ): void {
    this.buildDividedMedians(roads, clearance, intersections, buildingsGroup, detailGroup, bodies, lampPlacements);
    this.buildUnderpassInfra(roads, clearance, buildingsGroup, detailGroup, bodies);
    this.buildJunctionMarkingsSignalsAndFurniture(
      roads,
      clearance,
      intersections,
      minorGroup,
      detailGroup,
      bodies
    );
    this.buildParkAndWaterBoundaries(chunk.areas, clearance, buildingsGroup, detailGroup, bodies);

    const key = chunk.meta.district;
    this.buildVerifiedAirport(key, chunk, roads, clearance, buildingsGroup, detailGroup, bodies);
    this.buildVerifiedRailway(key, chunk, roads, clearance, buildingsGroup, detailGroup, bodies);
  }

  // ==================== 1. ROAD DIVIDERS & PLANTED MEDIANS ====================
  private buildDividedMedians(
    roads: RoadData[],
    clearance: RoadClearance,
    intersections: Map<string, { x: number; z: number; count: number; maxW: number }>,
    buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[],
    lampPlacements: InfraLampPlacement[]
  ): void {
    const narrowMedians: { x: number; z: number; len: number; yaw: number; w: number }[] = [];
    const plantedMedians: { x: number; z: number; len: number; yaw: number; w: number }[] = [];
    const paintCurbs: { x: number; z: number; yaw: number; dark: boolean }[] = [];
    const shrubs: { x: number; z: number; s: number }[] = [];

    const junctionPts: [number, number][] = [];
    for (const j of intersections.values()) {
      if (j.count >= 3) junctionPts.push([j.x, j.z]);
    }
    const nearJunction = (x: number, z: number, minR = 14): boolean => {
      for (const [jx, jz] of junctionPts) {
        if (Math.hypot(x - jx, z - jz) < minR) return true;
      }
      return false;
    };

    // Collect oneway trunk/primary segments for dual-carriageway pairing
    interface SegRec {
      id: number;
      ax: number;
      az: number;
      bx: number;
      bz: number;
      ux: number;
      uz: number;
      len: number;
      mx: number;
      mz: number;
      hw: string;
    }
    const onewaySegs: SegRec[] = [];

    for (const r of roads) {
      if (r.bridge || r.roundabout || r.layer < 0 || r.points.length < 2) continue;
      if (r.dividedMedian === false) continue;
      if (r.dividedMedian !== true && r.highway !== 'trunk' && r.highway !== 'primary') continue;

      if (r.oneway) {
        for (let i = 0; i < r.points.length - 1; i++) {
          const [ax0, az0] = r.points[i];
          const [bx0, bz0] = r.points[i + 1];
          const totalLen = Math.hypot(bx0 - ax0, bz0 - az0);
          if (totalLen < 10) continue;
          const subs = Math.max(1, Math.ceil(totalLen / 30));
          for (let s = 0; s < subs; s++) {
            const t0 = s / subs;
            const t1 = (s + 1) / subs;
            const ax = ax0 + (bx0 - ax0) * t0;
            const az = az0 + (bz0 - az0) * t0;
            const bx = ax0 + (bx0 - ax0) * t1;
            const bz = az0 + (bz0 - az0) * t1;
            const len = totalLen / subs;
            onewaySegs.push({
              id: (r.id * 100 + i) * 16 + s,
              ax,
              az,
              bx,
              bz,
              ux: (bx0 - ax0) / totalLen,
              uz: (bz0 - az0) / totalLen,
              len,
              mx: (ax + bx) * 0.5,
              mz: (az + bz) * 0.5,
              hw: r.highway,
            });
          }
        }
        continue;
      }

      // Bidirectional wide major divided road (only when width >= 10m; never narrow streets)
      if (r.width < 10) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [x1, z1] = r.points[i];
        const [x2, z2] = r.points[i + 1];
        const segLen = Math.hypot(x2 - x1, z2 - z1);
        if (segLen < 12) continue;
        const yaw = Math.atan2(x2 - x1, z2 - z1);
        const spans = clearance.intervals(r, [x1, z1], [x2, z2], 0.9);
        for (const [t0, t1] of spans) {
          const trim0 = Math.max(t0, Math.min(0.45, 7.5 / segLen));
          const trim1 = Math.min(t1, Math.max(0.55, 1 - 7.5 / segLen));
          const subLen = (trim1 - trim0) * segLen;
          if (subLen < 6.5) continue;
          const cx = x1 + (x2 - x1) * ((trim0 + trim1) * 0.5);
          const cz = z1 + (z2 - z1) * ((trim0 + trim1) * 0.5);
          if (nearJunction(cx, cz, 14) || overlapsNanavatiBrts(cx, cz, subLen / 2)) continue;

          const medW = r.highway === 'trunk' ? 1.45 : 0.65;
          if (r.highway === 'trunk') {
            plantedMedians.push({ x: cx, z: cz, len: subLen, yaw, w: medW });
          } else {
            narrowMedians.push({ x: cx, z: cz, len: subLen, yaw, w: medW });
          }
          bodies.push(this.physics.addStaticBox(cx, 0.25, cz, medW * 0.45, 0.25, subLen * 0.48, yaw));

          // Alternating black & white curb blocks + shrubs/lamps on wide medians
          const sx = x1 + (x2 - x1) * trim0;
          const sz = z1 + (z2 - z1) * trim0;
          const dx = (x2 - x1) / segLen;
          const dz = (z2 - z1) / segLen;
          const nx = -dz;
          const nz = dx;
          const steps = Math.floor(subLen / 2.4);
          for (let k = 0; k < steps; k++) {
            const d = (k + 0.5) * 2.4;
            const px = sx + dx * d;
            const pz = sz + dz * d;
            if (nearJunction(px, pz, 12)) continue;
            paintCurbs.push({ x: px + nx * (medW * 0.5), z: pz + nz * (medW * 0.5), yaw, dark: k % 2 === 0 });
            paintCurbs.push({ x: px - nx * (medW * 0.5), z: pz - nz * (medW * 0.5), yaw, dark: k % 2 === 0 });
            if (r.highway === 'trunk' && k % 3 === 1) {
              shrubs.push({ x: px, z: pz, s: 0.75 + (k % 3) * 0.14 });
            }
          }
          if (r.highway === 'trunk' && subLen >= 20) {
            lampPlacements.push({ pos: new THREE.Vector3(cx, 0, cz), yaw: yaw + Math.PI * 0.5 });
          }
        }
      }
    }

    // Pair opposite-direction parallel oneway carriageways (e.g. 150 Ft Ring Road dual carriageway)
    const usedPairs = new Set<number>();
    for (let i = 0; i < onewaySegs.length; i++) {
      const a = onewaySegs[i];
      if (usedPairs.has(i)) continue;
      let bestIdx = -1;
      let bestDist = 21;
      for (let j = i + 1; j < onewaySegs.length; j++) {
        if (usedPairs.has(j)) continue;
        const b = onewaySegs[j];
        if (a.ux * b.ux + a.uz * b.uz > -0.78) continue; // must be opposite heading
        const dm = Math.hypot(a.mx - b.mx, a.mz - b.mz);
        if (dm > 38) continue;
        // Lateral distance between centerlines
        const lat = Math.abs(-(b.mx - a.mx) * a.uz + (b.mz - a.mz) * a.ux);
        if (lat >= 7.5 && lat <= 20 && lat < bestDist) {
          bestDist = lat;
          bestIdx = j;
        }
      }
      if (bestIdx === -1) continue;
      usedPairs.add(i);
      usedPairs.add(bestIdx);
      const b = onewaySegs[bestIdx];
      const cx = (a.mx + b.mx) * 0.5;
      const cz = (a.mz + b.mz) * 0.5;
      const medLen = Math.min(a.len, b.len) - 10;
      if (medLen < 6 || nearJunction(cx, cz, 14) || clearance.overlapsRoad(cx, cz, 0.5)) continue;
      const yaw = Math.atan2(a.ux, a.uz);
      const medW = Math.min(2.6, Math.max(1.2, bestDist - 12.2));

      const nx = -a.uz;
      const nz = a.ux;
      const steps = Math.floor(medLen / 2.4);
      let runStart = -1;
      const flushMedianRun = (endIdx: number) => {
        if (runStart < 0) return;
        const runCount = endIdx - runStart;
        if (runCount >= 2) {
          const runLen = runCount * 2.4;
          const off = -medLen * 0.5 + (runStart + runCount * 0.5) * 2.4;
          const rx = cx + a.ux * off;
          const rz = cz + a.uz * off;
          plantedMedians.push({ x: rx, z: rz, len: runLen, yaw, w: medW });
          bodies.push(this.physics.addStaticBox(rx, 0.25, rz, medW * 0.45, 0.25, runLen * 0.48, yaw));
          if (runLen >= 22) {
            lampPlacements.push({ pos: new THREE.Vector3(rx, 0, rz), yaw: yaw + Math.PI * 0.5 });
          }
        }
        runStart = -1;
      };
      for (let k = 0; k < steps; k++) {
        const off = -medLen * 0.5 + (k + 0.5) * 2.4;
        const px = cx + a.ux * off;
        const pz = cz + a.uz * off;
        if (nearJunction(px, pz, 12) || overlapsNanavatiBrts(px, pz, 1.4)) {
          flushMedianRun(k);
          continue;
        }
        if (runStart < 0) runStart = k;
        paintCurbs.push({ x: px + nx * (medW * 0.5), z: pz + nz * (medW * 0.5), yaw, dark: k % 2 === 0 });
        paintCurbs.push({ x: px - nx * (medW * 0.5), z: pz - nz * (medW * 0.5), yaw, dark: k % 2 === 0 });
        if (k % 3 === 1) shrubs.push({ x: px, z: pz, s: 0.8 + (k % 3) * 0.14 });
      }
      flushMedianRun(steps);
    }

    const dummy = new THREE.Object3D();
    if (narrowMedians.length > 0) {
      const nGeo = new THREE.BoxGeometry(1, 0.46, 1);
      const inst = new THREE.InstancedMesh(nGeo, this.concreteJerseyMat, narrowMedians.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      narrowMedians.forEach((m, idx) => {
        dummy.position.set(m.x, 0.23, m.z);
        dummy.rotation.set(0, m.yaw, 0);
        dummy.scale.set(m.w, 1, m.len);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      buildingsGroup.add(inst);
    }

    if (plantedMedians.length > 0) {
      const pGeo = new THREE.BoxGeometry(1, 0.3, 1);
      const inst = new THREE.InstancedMesh(pGeo, this.planterSoilMat, plantedMedians.length);
      inst.receiveShadow = true;
      plantedMedians.forEach((m, idx) => {
        dummy.position.set(m.x, 0.15, m.z);
        dummy.rotation.set(0, m.yaw, 0);
        dummy.scale.set(Math.max(0.4, m.w - 0.16), 1, m.len);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      buildingsGroup.add(inst);
    }

    if (paintCurbs.length > 0) {
      const darks = paintCurbs.filter((c) => c.dark);
      const lights = paintCurbs.filter((c) => !c.dark);
      const cGeo = new THREE.BoxGeometry(0.22, 0.34, 2.4);
      if (darks.length > 0) {
        const dInst = new THREE.InstancedMesh(cGeo, this.curbDarkMat, darks.length);
        darks.forEach((c, idx) => {
          dummy.position.set(c.x, 0.17, c.z);
          dummy.rotation.set(0, c.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          dInst.setMatrixAt(idx, dummy.matrix);
        });
        detailGroup.add(dInst);
      }
      if (lights.length > 0) {
        const lInst = new THREE.InstancedMesh(cGeo, this.curbLightMat, lights.length);
        lights.forEach((c, idx) => {
          dummy.position.set(c.x, 0.17, c.z);
          dummy.rotation.set(0, c.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          lInst.setMatrixAt(idx, dummy.matrix);
        });
        detailGroup.add(lInst);
      }
    }

    if (shrubs.length > 0) {
      const tuftA = new THREE.IcosahedronGeometry(0.42, 1).translate(0, 0.44, 0);
      const tuftB = new THREE.IcosahedronGeometry(0.32, 1).translate(0.26, 0.36, 0.16);
      const tuftC = new THREE.IcosahedronGeometry(0.30, 1).translate(-0.24, 0.35, -0.14);
      const sGeo = mergeGeometries([ensureAttribs(tuftA), ensureAttribs(tuftB), ensureAttribs(tuftC)], false)!;
      const sInst = new THREE.InstancedMesh(sGeo, this.shrubMat, shrubs.length);
      sInst.castShadow = true;
      sInst.receiveShadow = true;
      const col = new THREE.Color();
      const greens = [0x266b35, 0x2f7a3e, 0x387e41, 0x1f5c2d];
      shrubs.forEach((sh, idx) => {
        dummy.position.set(sh.x, 0.12, sh.z);
        dummy.rotation.set(0, idx * 1.15, 0);
        dummy.scale.set(sh.s * 0.9, sh.s * 0.85, sh.s * 1.1);
        dummy.updateMatrix();
        sInst.setMatrixAt(idx, dummy.matrix);
        col.setHex(greens[idx % greens.length]);
        sInst.setColorAt(idx, col);
      });
      if (sInst.instanceColor) sInst.instanceColor.needsUpdate = true;
      detailGroup.add(sInst);
    }
  }

  // ==================== 2. UNDERPASS PORTALS, TRENCH GUARDRAILS & RETAINING DETAILS ====================
  private buildUnderpassInfra(
    roads: RoadData[],
    clearance: RoadClearance,
    buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const walls: { x: number; z: number; len: number; yaw: number; yCenter: number; h: number }[] = [];
    const beams: { x: number; z: number; w: number; yaw: number; yPos: number }[] = [];

    for (const r of roads) {
      const hasProfiledCut = Boolean(r.elevations?.some((y) => y < -0.5));
      if (r.layer >= 0 && r.tunnel !== 'yes' && r.covered !== 'yes') continue;
      if (r.points.length < 2) continue;
      if (!hasProfiledCut && r.width < 9 && !(r.name && /underpass/i.test(r.name))) continue;
      const halfW = r.width * 0.5;
      const wallOff = halfW + 0.58;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [x1, z1] = r.points[i];
        const [x2, z2] = r.points[i + 1];
        const y1 = r.elevations?.[i] ?? 0;
        const y2 = r.elevations?.[i + 1] ?? 0;
        const segLen = Math.hypot(x2 - x1, z2 - z1);
        if (segLen < 2.5) continue;
        const dx = (x2 - x1) / segLen;
        const dz = (z2 - z1) / segLen;
        const yaw = Math.atan2(dx, dz);
        const nx = -dz;
        const nz = dx;

        // Place ground-level trench parapet rails ONLY for unprofiled legacy underpasses (profiled cuts already get full retaining walls in CityBuilder)
        if (hasProfiledCut) {
          if (y1 > -2.6 && y2 <= -2.6) {
            beams.push({ x: (x1 + x2) * 0.5, z: (z1 + z2) * 0.5, w: r.width + 1.4, yaw, yPos: -0.35 });
          }
          continue;
        }

        const step = 2;
        const samples = Math.ceil(segLen / step);
        const sideBlocked: boolean[][] = [[], []];
        for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
          const side = sideIdx === 0 ? -1 : 1;
          for (let s = 0; s < samples; s++) {
            const t = (s + 0.5) / samples;
            const wx = x1 + (x2 - x1) * t + nx * wallOff * side;
            const wz = z1 + (z2 - z1) * t + nz * wallOff * side;
            sideBlocked[sideIdx].push(clearance.overlapsRoad(wx, wz, 0.5));
          }
        }
        const parapetH = hasProfiledCut ? 1.05 : 2.7;
        const parapetY = hasProfiledCut ? 0.525 : 1.35;
        for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
          const side = sideIdx === 0 ? -1 : 1;
          const blocked = sideBlocked[sideIdx];
          let runStart = -1;
          for (let s = 0; s <= samples; s++) {
            const isFree = s < samples && !blocked[s];
            if (isFree && runStart < 0) runStart = s;
            if (!isFree && runStart >= 0) {
              const runEnd = s;
              const t0 = runStart / samples;
              const t1 = runEnd / samples;
              const runLen = (t1 - t0) * segLen;
              if (runLen >= 2.2) {
                const tm = (t0 + t1) * 0.5;
                const wx = x1 + (x2 - x1) * tm + nx * wallOff * side;
                const wz = z1 + (z2 - z1) * tm + nz * wallOff * side;
                walls.push({ x: wx, z: wz, len: runLen - 0.08, yaw, yCenter: parapetY, h: parapetH });
                bodies.push(this.physics.addStaticBox(wx, parapetY, wz, 0.25, parapetH * 0.5, (runLen - 0.08) * 0.48, yaw));
              }
              runStart = -1;
            }
          }
        }

        // Low-clearance warning gantry ONLY at the true mouth where an underpass descends into the covered tunnel (-2.2..-3.5m)
        if (hasProfiledCut && y1 > -2.6 && y2 <= -2.6) {
          beams.push({ x: (x1 + x2) * 0.5, z: (z1 + z2) * 0.5, w: r.width + 1.4, yaw, yPos: -0.35 });
        } else if (!hasProfiledCut && i === 0) {
          beams.push({ x: (x1 + x2) * 0.5, z: (z1 + z2) * 0.5, w: r.width + 1.4, yaw, yPos: 4.85 });
        }
      }
    }
    const deduped: typeof beams = [];
    for (const b of beams) {
      if (!deduped.some((d) => Math.hypot(d.x - b.x, d.z - b.z) < 0.8)) deduped.push(b);
    }

    const dummy = new THREE.Object3D();
    if (walls.length > 0) {
      const wGeo = new THREE.BoxGeometry(0.32, 1, 1);
      const inst = new THREE.InstancedMesh(wGeo, this.concreteJerseyMat, walls.length);
      inst.castShadow = true;
      inst.receiveShadow = true;
      walls.forEach((w, idx) => {
        dummy.position.set(w.x, w.yCenter, w.z);
        dummy.rotation.set(0, w.yaw, 0);
        dummy.scale.set(1, w.h, w.len);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      buildingsGroup.add(inst);
    }

    if (deduped.length > 0) {
      const bGeo = new THREE.BoxGeometry(1, 0.52, 0.6);
      const bInst = new THREE.InstancedMesh(bGeo, this.hazardYellowMat, deduped.length);
      deduped.forEach((b, idx) => {
        dummy.position.set(b.x, b.yPos, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(b.w, 1, 1);
        dummy.updateMatrix();
        bInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(bInst);
    }
  }

  // ==================== 3. JUNCTION MARKINGS, TRAFFIC SIGNALS, DRAINAGE & FURNITURE ====================
  private buildJunctionMarkingsSignalsAndFurniture(
    roads: RoadData[],
    clearance: RoadClearance,
    intersections: Map<string, { x: number; z: number; count: number; maxW: number }>,
    minorGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const lineMarks: { x: number; z: number; sx: number; sz: number; yaw: number }[] = [];
    const signals: { x: number; z: number; yaw: number }[] = [];
    const bollards: { x: number; z: number }[] = [];
    const drains: { x: number; z: number; yaw: number }[] = [];
    const speedBreakers: { x: number; z: number; w: number; yaw: number }[] = [];
    const dustbins: { x: number; z: number }[] = [];
    const roadSigns: { x: number; z: number; yaw: number }[] = [];
    const islandCenters: { x: number; z: number; r: number }[] = [];

    // Multi-arm crosswalk stripes, stop lines & corner signals at major intersections.
    // Arms are only painted where an actual carriageway approaches (verified against the chunk's
    // road clearance index); stop bars span the incoming lanes for two-way roads (left-hand traffic)
    // or the full carriageway for one-way roads, and signals sit on the near-left kerb with their
    // mast arm reaching over the incoming lanes.
    for (const j of intersections.values()) {
      if (j.count < 3 || j.maxW < 4.2) continue;
      const rOff = j.maxW + 1.8;
      for (let arm = 0; arm < 4; arm++) {
        const ang = (arm * Math.PI) / 2;
        const dirX = Math.sin(ang);
        const dirZ = Math.cos(ang);
        let hit: NearestCarriageway | null = null;
        for (const r of [rOff + 1.4, rOff + 3.2, rOff + 5.2, rOff + 7.5]) {
          hit = clearance.nearestCarriageway(j.x + dirX * r, j.z + dirZ * r, 2.6);
          if (hit) break;
        }
        if (!hit) continue;
        const armHalfW = Math.min(9, Math.max(2.4, hit.halfWidth));
        // Outward direction along the arm's own carriageway (away from the junction)
        const sgn = hit.ux * dirX + hit.uz * dirZ >= 0 ? 1 : -1;
        const oux = hit.ux * sgn;
        const ouz = hit.uz * sgn;
        // Incoming traffic travels (-oux, -ouz); its left side (Indian left-hand traffic) is:
        const leftX = -ouz;
        const leftZ = oux;
        const acrossX = ouz;
        const acrossZ = -oux;
        const markYaw = Math.atan2(oux, ouz);
        const cxw = hit.x;
        const czw = hit.z;

        // Zebra crossing spanning the approaching carriageway (~0.5 m stripes with ~0.5 m gaps)
        const stripeCount = Math.min(14, Math.max(3, Math.floor((armHalfW * 2 - 0.3) / 1.0)));
        for (let s = 0; s < stripeCount; s++) {
          const off = (s - (stripeCount - 1) * 0.5) * 1.0;
          lineMarks.push({
            x: cxw + acrossX * off,
            z: czw + acrossZ * off,
            sx: 0.5,
            sz: 2.4,
            yaw: markYaw,
          });
        }

        // Stop bar ahead of the crossing (outward = before the crossing for approaching drivers)
        const barOut = 2.0;
        if (hit.oneway) {
          lineMarks.push({
            x: cxw + oux * barOut,
            z: czw + ouz * barOut,
            sx: armHalfW * 1.84,
            sz: 0.34,
            yaw: markYaw,
          });
        } else {
          const latOff = armHalfW * 0.5;
          lineMarks.push({
            x: cxw + oux * barOut + leftX * latOff,
            z: czw + ouz * barOut + leftZ * latOff,
            sx: armHalfW * 0.92,
            sz: 0.34,
            yaw: markYaw,
          });
        }

        // Traffic signal post on the near-left kerb, mast arm reaching over incoming lanes
        let spx = cxw - oux * 1.6 + leftX * (armHalfW + 1.0);
        let spz = czw - ouz * 1.6 + leftZ * (armHalfW + 1.0);
        for (let k = 0; k < 3 && clearance.overlapsRoad(spx, spz, 0.35); k++) {
          spx += leftX * 0.6;
          spz += leftZ * 0.6;
        }
        if (!clearance.overlapsRoad(spx, spz, 0.3)) {
          signals.push({ x: spx, z: spz, yaw: Math.atan2(-leftX, -leftZ) });
        }
      }

      // Corner bollards shielding the junction corners
      for (const [cx, cz] of [
        [j.x - j.maxW - 0.8, j.z - j.maxW - 0.8],
        [j.x + j.maxW + 0.8, j.z - j.maxW - 0.8],
        [j.x - j.maxW - 0.8, j.z + j.maxW + 0.8],
      ]) {
        if (!clearance.overlapsRoad(cx, cz, 0.25)) bollards.push({ x: cx, z: cz });
      }
    }

    // Roundabout traffic islands + drains + speed breakers + street dustbins along roads
    const seenRoundabouts = new Set<string>();
    for (const r of roads) {
      if (r.roundabout && r.points.length >= 4 && !r.bridge) {
        let sx = 0,
          sz = 0;
        for (const p of r.points) {
          sx += p[0];
          sz += p[1];
        }
        const cx = sx / r.points.length;
        const cz = sz / r.points.length;
        let avgR = 0;
        for (const p of r.points) avgR += Math.hypot(p[0] - cx, p[1] - cz);
        avgR /= r.points.length;
        const islandR = avgR - r.width * 0.56;
        const key = `${Math.round(cx / 12)},${Math.round(cz / 12)}`;
        const isCustomNanavati = Math.hypot(cx + 2431.6, cz + 1034.1) < 12;
        const isCustomRamapir = Math.hypot(cx + 2493.5, cz + 1681.5) < 12;
        if (islandR >= 2.6 && islandR <= 28 && !seenRoundabouts.has(key) && !isCustomNanavati && !isCustomRamapir) {
          seenRoundabouts.add(key);
          islandCenters.push({ x: cx, z: cz, r: islandR });
          // Two cross-rotated boxes approximate the circular island: max corner radius 0.93R
          // so circulating traffic and physics vehicles are never blocked outside the island.
          const half = islandR * 0.66;
          bodies.push(this.physics.addStaticBox(cx, 0.35, cz, half, 0.35, half));
          bodies.push(this.physics.addStaticBox(cx, 0.35, cz, half, 0.35, half, Math.PI / 4));
        }
      }

      if (r.bridge || r.roundabout || r.layer < 0 || r.points.length < 2) continue;
      const isMajor = r.highway === 'trunk' || r.highway === 'primary' || r.highway === 'secondary';
      const halfW = r.width * 0.5;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [x1, z1] = r.points[i];
        const [x2, z2] = r.points[i + 1];
        const segLen = Math.hypot(x2 - x1, z2 - z1);
        if (segLen < 16) continue;
        const yaw = Math.atan2(x2 - x1, z2 - z1);
        const nx = -(z2 - z1) / segLen;
        const nz = (x2 - x1) / segLen;
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;
        const seed = Math.abs(Math.round(mx + mz));

        if (r.highway === 'tertiary' && !r.bridge && !r.elevations?.length &&
            !r.layer && segLen > 24 && seed % 7 === 0) {
          speedBreakers.push({ x: mx, z: mz, w: r.width * 0.88, yaw });
        }
        if (isMajor && seed % 9 === 0) {
          const bx = mx + nx * (halfW + 1.25);
          const bz = mz + nz * (halfW + 1.25);
          if (!clearance.overlapsRoad(bx, bz, 0.7)) dustbins.push({ x: bx, z: bz });
        }
        if ((r.highway === 'primary' || r.highway === 'secondary') && seed % 11 === 0) {
          const rsx = mx - nx * (halfW + 1.05);
          const rsz = mz - nz * (halfW + 1.05);
          if (!clearance.overlapsRoad(rsx, rsz, 0.7)) roadSigns.push({ x: rsx, z: rsz, yaw });
        }
      }
    }

    const dummy = new THREE.Object3D();

    if (lineMarks.length > 0) {
      const mGeo = new THREE.PlaneGeometry(1, 1);
      mGeo.rotateX(-Math.PI / 2);
      const inst = new THREE.InstancedMesh(mGeo, this.laneWhiteMat, lineMarks.length);
      lineMarks.forEach((m, idx) => {
        dummy.position.set(m.x, 0.056, m.z);
        dummy.rotation.set(0, m.yaw, 0);
        dummy.scale.set(m.sx, 1, m.sz);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      minorGroup.add(inst);
    }

    if (islandCenters.length > 0) {
      const baseGeo = new THREE.CylinderGeometry(1, 1.05, 0.34, 24);
      const shrubGeo = new THREE.CylinderGeometry(0.84, 0.84, 0.58, 16);
      const bInst = new THREE.InstancedMesh(baseGeo, this.concreteJerseyMat, islandCenters.length);
      const sInst = new THREE.InstancedMesh(shrubGeo, this.shrubMat, islandCenters.length);
      islandCenters.forEach((ic, idx) => {
        dummy.position.set(ic.x, 0.17, ic.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(ic.r, 1, ic.r);
        dummy.updateMatrix();
        bInst.setMatrixAt(idx, dummy.matrix);
        dummy.position.set(ic.x, 0.34, ic.z);
        dummy.updateMatrix();
        sInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(bInst, sInst);
    }

    if (signals.length > 0) {
      const post = new THREE.CylinderGeometry(0.11, 0.14, 5.2, 8);
      post.translate(0, 2.6, 0);
      const arm = new THREE.BoxGeometry(0.12, 0.14, 2.8);
      arm.translate(0, 5.05, 1.3);
      const head = new THREE.BoxGeometry(0.36, 0.95, 0.32);
      head.translate(0, 4.75, 2.4);
      const sigGeo = mergeGeometries([ensureAttribs(post), ensureAttribs(arm), ensureAttribs(head)], false)!;
      const inst = new THREE.InstancedMesh(sigGeo, this.ironMat, signals.length);
      inst.castShadow = true;
      signals.forEach((s, idx) => {
        dummy.position.set(s.x, 0, s.z);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(inst);
    }

    if (bollards.length > 0) {
      const bGeo = new THREE.CylinderGeometry(0.09, 0.1, 0.85, 8);
      bGeo.translate(0, 0.425, 0);
      const inst = new THREE.InstancedMesh(bGeo, this.hazardYellowMat, bollards.length);
      bollards.forEach((b, idx) => {
        dummy.position.set(b.x, 0.08, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(inst);
    }

    if (drains.length > 0) {
      const dGeo = new THREE.BoxGeometry(0.55, 0.03, 0.85);
      const inst = new THREE.InstancedMesh(dGeo, this.ironMat, drains.length);
      drains.forEach((d, idx) => {
        dummy.position.set(d.x, 0.045, d.z);
        dummy.rotation.set(0, d.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(inst);
    }

    if (speedBreakers.length > 0) {
      const sbGeo = new THREE.BoxGeometry(1, 0.1, 0.65);
      const inst = new THREE.InstancedMesh(sbGeo, this.hazardYellowMat, speedBreakers.length);
      speedBreakers.forEach((sb, idx) => {
        bodies.push(this.physics.addStaticBox(
          sb.x, 0.07, sb.z, sb.w * 0.5, 0.05, 0.325, sb.yaw, 0, COLLISION_GROUPS.GROUND
        ));
        dummy.position.set(sb.x, 0.07, sb.z);
        dummy.rotation.set(0, sb.yaw, 0);
        dummy.scale.set(sb.w, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(inst);
    }

    if (dustbins.length > 0) {
      const binGeo = new THREE.CylinderGeometry(0.24, 0.2, 0.82, 8);
      binGeo.translate(0, 0.41, 0);
      const inst = new THREE.InstancedMesh(binGeo, this.shrubMat, dustbins.length);
      dustbins.forEach((b, idx) => {
        dummy.position.set(b.x, 0.08, b.z);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(inst);
    }

    if (roadSigns.length > 0) {
      const pGeo = new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6);
      pGeo.translate(0, 1.2, 0);
      const plate = new THREE.ConeGeometry(0.32, 0.42, 3);
      plate.rotateZ(Math.PI);
      plate.translate(0, 2.35, 0.05);
      const sGeo = mergeGeometries([ensureAttribs(pGeo), ensureAttribs(plate)], false)!;
      const inst = new THREE.InstancedMesh(sGeo, this.hazardYellowMat, roadSigns.length);
      roadSigns.forEach((s, idx) => {
        dummy.position.set(s.x, 0.08, s.z);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(inst);
    }
  }

  // ==================== 4. PARK & WATER BODY PERIMETERS ====================
  private buildParkAndWaterBoundaries(
    areas: AreaData[],
    clearance: RoadClearance,
    buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const rails: { x: number; z: number; len: number; yaw: number; isWater: boolean }[] = [];
    for (const area of areas) {
      if (area.ring.length < 3) continue;
      const isWater = area.kind === 'water';
      if (!isWater && (!area.name || isRaceCourseParkArea(area))) continue;
      for (let i = 0; i < area.ring.length; i++) {
        const [ax, az] = area.ring[i];
        const [bx, bz] = area.ring[(i + 1) % area.ring.length];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 12) continue;
        // Leave periodic 8m pedestrian gates open on long park segments
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        if (clearance.overlapsRoad(mx, mz, 2.2)) continue;
        const yaw = Math.atan2(bx - ax, bz - az);
        const fenceLen = isWater ? len - 1 : Math.min(len - 4, 24);
        if (fenceLen < 4) continue;
        rails.push({ x: mx, z: mz, len: fenceLen, yaw, isWater });
        // Solid low collider on both water railings and park boundary fences so neither NPCs
        // nor physics vehicles can clip through the visual fence line.
        bodies.push(
          this.physics.addStaticBox(mx, isWater ? 0.6 : 0.4, mz, 0.22, isWater ? 0.6 : 0.4, fenceLen * 0.48, yaw)
        );
      }
    }

    if (rails.length === 0) return;
    // Water bodies get a tall iron railing with colliders; parks get a low fenced boundary
    const buildGroupFor = (isWater: boolean): THREE.Group => (isWater ? buildingsGroup : detailGroup);
    const dummy = new THREE.Object3D();
    for (const isWater of [true, false]) {
      const subset = rails.filter((r) => r.isWater === isWater);
      if (subset.length === 0) continue;
      const rGeo = new THREE.BoxGeometry(0.18, isWater ? 0.95 : 0.75, 1);
      const inst = new THREE.InstancedMesh(rGeo, this.ironMat, subset.length);
      subset.forEach((r, idx) => {
        dummy.position.set(r.x, isWater ? 0.48 : 0.38, r.z);
        dummy.rotation.set(0, r.yaw, 0);
        dummy.scale.set(1, 1, r.len);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      buildGroupFor(isWater).add(inst);
    }
  }
  // ==================== 5. VERIFIED RAJKOT OLD AIRPORT (live OSM aeroway data) ====================

  private buildVerifiedAirport(
    chunkKey: string,
    chunk: OsmChunk,
    _roads: RoadData[],
    clearance: RoadClearance,
    _buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const rect = chunkRect(chunkKey);
    if (!rect) return;
    const [rx0, rz0, rx1, rz1] = rect;
    if (rx1 < -1960 || rx0 > -560 || rz1 < -2200 || rz0 > -840) return;

    const addClipped = (list: Pt[][], poly: readonly Pt[]) => {
      const clipped = clipPolyToRect(poly, rx0, rz0, rx1, rz1);
      if (clipped.length >= 3) list.push(clipped);
    };

    // Runway 05/23 ribbon (real mapped centreline; 45 m width is an approximation, not tagged in OSM).
    const runwayPolys: Pt[][] = [];
    for (const q of ribbonQuads(RUNWAY.pts, RUNWAY.widthM * 0.5)) addClipped(runwayPolys, q);

    // Verified aprons, taxiways and stand lead-in lines.
    const apronPolys: Pt[][] = [];
    const taxiPolys: Pt[][] = [];
    const yellowPolys: Pt[][] = [];
    for (const w of VERIFIED_AEROWAY) {
      if (w.kind === 'apron') {
        addClipped(apronPolys, w.pts);
      } else if (w.kind === 'taxiway') {
        const halfW =
          w.id === 891069906 || w.id === 891069907
            ? 6
            : w.id === 891069904 || w.id === 1183757842
              ? 5.5
              : 4.5;
        for (const q of ribbonQuads(w.pts, halfW)) addClipped(taxiPolys, q);
        for (const q of ribbonQuads(w.pts, 0.11)) addClipped(yellowPolys, q);
      } else if (w.kind === 'parking_position') {
        for (const q of ribbonQuads(w.pts, 0.16)) addClipped(yellowPolys, q);
      }
    }

    // Runway painted markings: edge lines, dashed centreline, threshold bars, aiming points & TDZ bars.
    const whitePolys: Pt[][] = [];
    const rwCum = cumulativeLength(RUNWAY.pts);
    const rwLen = rwCum[rwCum.length - 1];
    const addRwMark = (d0: number, d1: number, lat: number, width: number) => {
      const q = runwayMarkQuad(RUNWAY.pts, rwCum, d0, d1, lat, width);
      if (q) addClipped(whitePolys, q);
    };
    for (const lat of [-(RUNWAY.widthM * 0.5 - 1.3), RUNWAY.widthM * 0.5 - 1.3]) {
      for (const q of ribbonQuads(offsetPolyline(RUNWAY.pts, lat), 0.16)) addClipped(whitePolys, q);
    }
    for (let d = 64; d < rwLen - 64; d += 46) addRwMark(d, d + 26, 0, 0.95);
    for (const [start, end] of [
      [6, 36],
      [rwLen - 36, rwLen - 6],
    ]) {
      for (const lat of [-16.8, -14, -11.2, -8.4, -5.6, -2.8, 2.8, 5.6, 8.4, 11.2, 14, 16.8]) {
        addRwMark(start, end, lat, 1.8);
      }
    }
    for (const fromEnd of [0, 1]) {
      const sign = fromEnd === 0 ? 1 : -1;
      const base = fromEnd === 0 ? 0 : rwLen;
      const aim0 = base + sign * 330;
      const aim1 = base + sign * 380;
      for (const lat of [-7, 7]) addRwMark(Math.min(aim0, aim1), Math.max(aim0, aim1), lat, 5.2);
      for (const td of [150, 300, 450, 600, 750]) {
        const d0 = base + sign * td;
        const d1 = base + sign * (td + 22);
        if (d0 < 70 || d0 > rwLen - 70 || d1 < 70 || d1 > rwLen - 70) continue;
        for (const lat of [-10.5, -6.5, 6.5, 10.5]) addRwMark(Math.min(d0, d1), Math.max(d0, d1), lat, 1.8);
      }
    }

    const addFlat = (polys: readonly (readonly Pt[])[], mat: THREE.Material, y: number, target: THREE.Group) => {
      const geo = makeFlatGeometry(polys, y);
      if (!geo) return;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      target.add(mesh);
    };
    addFlat(runwayPolys, this.runwayAsphaltMat, 0.052, detailGroup);
    addFlat(apronPolys, this.apronAsphaltMat, 0.066, detailGroup);
    addFlat(taxiPolys, this.taxiwayAsphaltMat, 0.06, detailGroup);
    addFlat(whitePolys, this.laneWhiteMat, 0.082, detailGroup);
    addFlat(yellowPolys, this.hazardYellowMat, 0.084, detailGroup);

    // Security fence around New Apron (OSM 980243734) with gaps at taxiway entrances / roads / buildings.
    this.buildApronPerimeterFence(rect, chunk, clearance, detailGroup, bodies);

    // Parked civil aircraft on verified apron stands (3 on New Apron, 1 on terminal apron).
    const stands: { x: number; z: number; yaw: number; scale: number }[] = [
      { x: -856, z: -1578, yaw: 0.73, scale: 1 },
      { x: -832, z: -1602, yaw: 0.73, scale: 1 },
      { x: -884, z: -1584, yaw: 0.73, scale: 0.92 },
      { x: -1088, z: -1482, yaw: 0.78, scale: 0.86 },
    ];
    for (const st of stands) {
      if (st.x < rx0 || st.x >= rx1 || st.z < rz0 || st.z >= rz1) continue;
      if (!AIRSIDE_ZONE_POLYS.some((poly) => pointInPoly(st.x, st.z, poly))) continue;
      const geosW: THREE.BufferGeometry[] = [];
      const geosT: THREE.BufferGeometry[] = [];
      const geosD: THREE.BufferGeometry[] = [];
      this.addAircraftGeometry(geosW, geosT, geosD, st.x, st.z, st.yaw, st.scale);
      const wMesh = mergeGeometries(geosW, false);
      const tMesh = mergeGeometries(geosT, false);
      const dMesh = mergeGeometries(geosD, false);
      for (const g of [...geosW, ...geosT, ...geosD]) g.dispose();
      if (wMesh) {
        const m = new THREE.Mesh(wMesh, this.aircraftWhiteMat);
        m.castShadow = true;
        detailGroup.add(m);
      }
      if (tMesh) detailGroup.add(new THREE.Mesh(tMesh, this.aircraftAccentMat));
      if (dMesh) detailGroup.add(new THREE.Mesh(dMesh, this.curbDarkMat));
      bodies.push(this.physics.addStaticBox(st.x, 1.7, st.z, 2.0 * st.scale, 1.7, 10.5 * st.scale, st.yaw));
    }
  }

  private addAircraftGeometry(
    white: THREE.BufferGeometry[],
    tail: THREE.BufferGeometry[],
    dark: THREE.BufferGeometry[],
    ax: number,
    az: number,
    ayaw: number,
    s: number
  ): void {
    const sYaw = Math.sin(ayaw);
    const cYaw = Math.cos(ayaw);
    const add = (arr: THREE.BufferGeometry[], geo: THREE.BufferGeometry) => {
      geo.rotateY(ayaw);
      geo.translate(ax, 0, az);
      arr.push(ensureAttribs(geo));
    };
    // Main fuselage + nose radome + tapered aft tail cone
    add(white, new THREE.CylinderGeometry(1.45 * s, 1.45 * s, 18.5 * s, 14).rotateX(Math.PI / 2).translate(0, 2.35 * s, 0));
    add(white, new THREE.ConeGeometry(1.45 * s, 4.6 * s, 14).rotateX(Math.PI / 2).translate(0, 2.25 * s, 11.55 * s));
    add(white, new THREE.ConeGeometry(1.45 * s, 5.8 * s, 14).rotateX(-Math.PI / 2).translate(0, 2.55 * s, -12.1 * s));
    // Swept main wings + horizontal tailplane
    add(white, new THREE.BoxGeometry(12.2 * s, 0.32 * s, 3.4 * s).rotateY(-0.26).translate(6.1 * s, 1.85 * s, -1.2 * s));
    add(white, new THREE.BoxGeometry(12.2 * s, 0.32 * s, 3.4 * s).rotateY(0.26).translate(-6.1 * s, 1.85 * s, -1.2 * s));
    add(white, new THREE.BoxGeometry(8.6 * s, 0.24 * s, 2.0 * s).translate(0, 2.65 * s, -11.4 * s));
    // Twin underwing turbofan nacelles, cockpit glazing & landing gear struts
    for (const side of [-1, 1]) {
      add(dark, new THREE.CylinderGeometry(0.66 * s, 0.58 * s, 2.7 * s, 12).rotateX(Math.PI / 2).translate(side * 4.4 * s, 1.25 * s, 0.2 * s));
      add(dark, new THREE.BoxGeometry(0.18 * s, 1.15 * s, 0.22 * s).translate(side * 2.2 * s, 0.72 * s, -1.2 * s));
    }
    add(dark, new THREE.BoxGeometry(0.18 * s, 1.2 * s, 0.22 * s).translate(0, 0.72 * s, 9.8 * s));
    add(dark, new THREE.BoxGeometry(1.65 * s, 0.45 * s, 1.6 * s).translate(0, 2.8 * s, 9.8 * s));
    // Vertical stabiliser fin
    const vTail = new THREE.BoxGeometry(0.3 * s, 4.4 * s, 3.2 * s);
    vTail.rotateX(-0.22);
    vTail.rotateY(ayaw);
    vTail.translate(ax - sYaw * 11.2 * s, 4.7 * s, az - cYaw * 11.2 * s);
    tail.push(ensureAttribs(vTail));
  }

  private buildApronPerimeterFence(
    rect: [number, number, number, number],
    chunk: OsmChunk,
    clearance: RoadClearance,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const [rx0, rz0, rx1, rz1] = rect;
    const segs = getApronFenceSegments();
    if (segs.length === 0) return;
    const bedBoxes = chunk.buildings.map((b) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of b.ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { minX, maxX, minZ, maxZ };
    });
    const concreteGeos: THREE.BufferGeometry[] = [];
    const steelGeos: THREE.BufferGeometry[] = [];
    for (const sg of segs) {
      if (sg.x < rx0 || sg.x >= rx1 || sg.z < rz0 || sg.z >= rz1) continue;
      if (clearance.overlapsRoad(sg.x, sg.z, 2.4)) continue;
      if (
        bedBoxes.some(
          (bb) => sg.x > bb.minX - 0.8 && sg.x < bb.maxX + 0.8 && sg.z > bb.minZ - 0.8 && sg.z < bb.maxZ + 0.8
        )
      ) {
        continue;
      }
      concreteGeos.push(transformedBox(sg.len, 0.35, 0.3, sg.x, 0.175, sg.z, sg.yaw));
      steelGeos.push(transformedBox(sg.len, 1.6, 0.06, sg.x, 1.15, sg.z, sg.yaw));
      steelGeos.push(transformedBox(sg.len, 0.09, 0.11, sg.x, 2.0, sg.z, sg.yaw));
      steelGeos.push(transformedBox(0.14, 2.15, 0.14, sg.x, 1.075, sg.z, sg.yaw));
      bodies.push(this.physics.addStaticBox(sg.x, 1.0, sg.z, 0.22, 1.0, sg.len * 0.5, sg.yaw));
    }
    if (concreteGeos.length > 0) {
      const merged = mergeGeometries(concreteGeos, false);
      for (const g of concreteGeos) g.dispose();
      if (merged) {
        const m = new THREE.Mesh(merged, this.concreteJerseyMat);
        m.castShadow = true;
        m.receiveShadow = true;
        detailGroup.add(m);
      }
    }
    if (steelGeos.length > 0) {
      const merged = mergeGeometries(steelGeos, false);
      for (const g of steelGeos) g.dispose();
      if (merged) detailGroup.add(new THREE.Mesh(merged, this.fencePanelMat));
    }
  }

  // ==================== 6. VERIFIED RAILWAY YARD (live OSM railway=rail / platform data) ====================

  private buildVerifiedRailway(
    chunkKey: string,
    chunk: OsmChunk,
    roads: RoadData[],
    clearance: RoadClearance,
    buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const rect = chunkRect(chunkKey);
    if (!rect) return;
    const [rx0, rz0, rx1, rz1] = rect;
    if (rx1 < 720 || rx0 > 1480 || rz1 < -2480 || rz0 > -1290) return;

    // ---- 1. Broad-gauge tracks: ballast shoulder, sleepers & twin steel rails (clipped per chunk) ----
    const ballastPolys: Pt[][] = [];
    const railPolys: Pt[][] = [];
    const sleepers: { x: number; z: number; yaw: number }[] = [];
    for (const rail of VERIFIED_RAILS) {
      const pts = rail.pts as Pt[];
      for (let i = 0; i < pts.length - 1; i++) {
        const c = clipSegToRect(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], rx0, rz0, rx1, rz1);
        if (!c) continue;
        const [ax, az, bx, bz] = c;
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.2) continue;
        const ux = (bx - ax) / len;
        const uz = (bz - az) / len;
        const yaw = Math.atan2(ux, uz);
        const nx = -uz;
        const nz = ux;
        const shoulder = clipPolyToRect(flatQuad(ax, az, bx, bz, 1.75), rx0, rz0, rx1, rz1);
        if (shoulder.length >= 3) ballastPolys.push(shoulder);
        for (const lat of [-0.85, 0.85]) {
          const q: Pt[] = [
            [ax + nx * lat + nx * 0.075, az + nz * lat + nz * 0.075],
            [ax + nx * lat - nx * 0.075, az + nz * lat - nz * 0.075],
            [bx + nx * lat - nx * 0.075, bz + nz * lat - nz * 0.075],
            [bx + nx * lat + nx * 0.075, bz + nz * lat + nz * 0.075],
          ];
          const clipped = clipPolyToRect(q, rx0, rz0, rx1, rz1);
          if (clipped.length >= 3) railPolys.push(clipped);
        }
        const step = 1.35;
        const n = Math.max(1, Math.floor(len / step));
        const start = (len - (n - 1) * step) * 0.5;
        for (let k = 0; k < n; k++) {
          const d = start + k * step;
          sleepers.push({ x: ax + ux * d, z: az + uz * d, yaw });
        }
      }
    }

    const ballastGeo = makeFlatGeometry(ballastPolys, 0.056);
    if (ballastGeo) {
      const m = new THREE.Mesh(ballastGeo, this.ballastMat);
      m.receiveShadow = true;
      detailGroup.add(m);
    }
    const railGeo = makeFlatGeometry(railPolys, 0.158);
    if (railGeo) detailGroup.add(new THREE.Mesh(railGeo, this.railSteelMat));
    if (sleepers.length > 0) {
      const slGeo = new THREE.BoxGeometry(2.5, 0.075, 0.24);
      const slInst = new THREE.InstancedMesh(slGeo, this.concreteJerseyMat, sleepers.length);
      const dummy = new THREE.Object3D();
      sleepers.forEach((s, idx) => {
        dummy.position.set(s.x, 0.118, s.z);
        dummy.rotation.set(0, s.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        slInst.setMatrixAt(idx, dummy.matrix);
      });
      slInst.receiveShadow = true;
      detailGroup.add(slInst);
    }

    // ---- 2. Mapped platforms (OSM 1177943054 Platform 2-3, 1177943055 Platform 1) ----
    const platformPolys: Pt[][] = [];
    for (const p of VERIFIED_PLATFORMS) {
      const clipped = clipPolyToRect(p.pts as Pt[], rx0, rz0, rx1, rz1);
      if (clipped.length >= 3) platformPolys.push(clipped);
    }
    if (platformPolys.length > 0) {
      const slabGeo = makeSlabGeometry(platformPolys, 0.36);
      if (slabGeo) {
        const slab = new THREE.Mesh(slabGeo, this.platformMat);
        slab.receiveShadow = true;
        buildingsGroup.add(slab);
      }
    }

    // ---- 3. Real at-grade road crossings detected from OSM roads crossing any rail way ----
    const crossings: { x: number; z: number; rdx: number; rdz: number; width: number }[] = [];
    for (const r of roads) {
      if (r.points.length < 2 || r.bridge || r.layer < 0) continue;
      if (
        r.highway === 'footway' ||
        r.highway === 'path' ||
        r.highway === 'cycleway' ||
        r.highway === 'pedestrian'
      ) {
        continue;
      }
      const hits: { x: number; z: number; dx: number; dz: number }[] = [];
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i] as Pt;
        const b = r.points[i + 1] as Pt;
        for (const rail of VERIFIED_RAILS) {
          const rp = rail.pts as Pt[];
          for (let j = 0; j < rp.length - 1; j++) {
            const p = segIntersect(a, b, rp[j], rp[j + 1]);
            if (p) hits.push({ x: p[0], z: p[1], dx: b[0] - a[0], dz: b[1] - a[1] });
          }
        }
      }
      if (hits.length === 0) continue;
      const cx = hits.reduce((s, h) => s + h.x, 0) / hits.length;
      const cz = hits.reduce((s, h) => s + h.z, 0) / hits.length;
      let best = hits[0];
      let bestD = Infinity;
      for (const h of hits) {
        const d = Math.hypot(h.x - cx, h.z - cz);
        if (d < bestD) {
          bestD = d;
          best = h;
        }
      }
      const dl = Math.hypot(best.dx, best.dz) || 1;
      crossings.push({ x: cx, z: cz, rdx: best.dx / dl, rdz: best.dz / dl, width: r.width });
    }

    // Raised yellow-black level-crossing boom gates on both approaches of each detected crossing.
    if (crossings.length > 0) {
      const gateGeos: THREE.BufferGeometry[] = [];
      for (const cp of crossings) {
        const bounds = railCorridorBoundsAtZ(cp.z);
        const halfSpan = Math.max(24, bounds ? (bounds.max - bounds.min) * 0.5 + 8 : 30);
        const perpX = -cp.rdz;
        const perpZ = cp.rdx;
        const roadYaw = Math.atan2(cp.rdx, cp.rdz);
        for (const side of [-1, 1]) {
          const px = cp.x + cp.rdx * halfSpan * side;
          const pz = cp.z + cp.rdz * halfSpan * side;
          for (const edge of [-1, 1]) {
            const qx = px + perpX * (cp.width * 0.5 + 0.8) * edge;
            const qz = pz + perpZ * (cp.width * 0.5 + 0.8) * edge;
            gateGeos.push(transformedBox(0.26, 2.0, 0.26, qx, 1.0, qz, roadYaw));
            bodies.push(this.physics.addStaticBox(qx, 1.0, qz, 0.15, 1.0, 0.15, roadYaw));
            const boomLen = cp.width + 1.6;
            const boom = new THREE.BoxGeometry(0.16, 0.14, boomLen);
            boom.translate(0, 0, -boomLen * 0.5 * edge);
            boom.rotateX(0.92 * edge); // raised ~53° so traffic can clear the trackbed safely
            boom.rotateY(roadYaw);
            boom.translate(qx, 1.85, qz);
            gateGeos.push(ensureAttribs(boom));
          }
        }
      }
      const mergedGates = mergeGeometries(gateGeos, false);
      for (const g of gateGeos) g.dispose();
      if (mergedGates) detailGroup.add(new THREE.Mesh(mergedGates, this.hazardYellowMat));
    }

    // ---- 4. Trackside boundary fencing (follows the real rail + platform envelope) ----
    const bedBoxes = chunk.buildings.map((b) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of b.ring) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      return { minX, maxX, minZ, maxZ };
    });
    const fenceConcrete: THREE.BufferGeometry[] = [];
    const fenceSteel: THREE.BufferGeometry[] = [];
    for (let z0 = -2400; z0 < -1320; z0 += 10) {
      const z1 = z0 + 10;
      const mz = z0 + 5;
      if (mz < rz0 + 0.2 || mz >= rz1 - 0.2) continue;
      const e0 = railCorridorBoundsAtZ(z0);
      const e1 = railCorridorBoundsAtZ(z1);
      if (!e0 || !e1) continue;
      for (const side of [-1, 1]) {
        const x0 = side < 0 ? e0.min - 2.8 : e0.max + 3.0;
        const x1 = side < 0 ? e1.min - 2.8 : e1.max + 3.0;
        const mx = (x0 + x1) * 0.5;
        if (mx < rx0 + 0.5 || mx > rx1 - 0.5) continue;
        if (clearance.overlapsRoad(mx, mz, 3.0)) continue;
        if (crossings.some((cp) => Math.hypot(mx - cp.x, mz - cp.z) < 34)) continue;
        if (
          bedBoxes.some(
            (bb) => mx > bb.minX - 1.2 && mx < bb.maxX + 1.2 && mz > bb.minZ - 0.5 && mz < bb.maxZ + 0.5
          )
        ) {
          continue;
        }
        const len = Math.hypot(x1 - x0, z1 - z0);
        const yaw = Math.atan2(x1 - x0, z1 - z0);
        fenceConcrete.push(transformedBox(0.26, 0.3, len, mx, 0.15, mz, yaw));
        fenceSteel.push(transformedBox(0.055, 1.5, len, mx, 1.05, mz, yaw));
        fenceSteel.push(transformedBox(0.1, 0.1, len, mx, 1.83, mz, yaw));
        fenceSteel.push(transformedBox(0.14, 2.0, 0.14, x0, 1.0, z0, yaw));
        bodies.push(this.physics.addStaticBox(mx, 0.95, mz, 0.2, 0.95, len * 0.48, yaw));
      }
    }
    if (fenceConcrete.length > 0) {
      const merged = mergeGeometries(fenceConcrete, false);
      for (const g of fenceConcrete) g.dispose();
      if (merged) {
        const m = new THREE.Mesh(merged, this.concreteJerseyMat);
        m.receiveShadow = true;
        detailGroup.add(m);
      }
    }
    if (fenceSteel.length > 0) {
      const merged = mergeGeometries(fenceSteel, false);
      for (const g of fenceSteel) g.dispose();
      if (merged) detailGroup.add(new THREE.Mesh(merged, this.fencePanelMat));
    }
  }
}

// ---------------------------------------------------------------------------
// Module-level caches & railway/airport mark helpers
// ---------------------------------------------------------------------------

function transformedBox(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  yaw = 0
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (yaw) g.rotateY(yaw);
  g.translate(x, y, z);
  return ensureAttribs(g);
}

function cumulativeLength(pts: readonly Pt[]): number[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  }
  return cum;
}

function pointOnPolyline(
  pts: readonly Pt[],
  cum: readonly number[],
  d: number
): { x: number; z: number; nx: number; nz: number } {
  const total = cum[cum.length - 1];
  const dd = Math.max(0, Math.min(total, d));
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < dd) i++;
  const segLen = Math.max(1e-6, cum[i + 1] - cum[i]);
  const t = (dd - cum[i]) / segLen;
  const ax = pts[i][0];
  const az = pts[i][1];
  const bx = pts[i + 1][0];
  const bz = pts[i + 1][1];
  const ux = (bx - ax) / segLen;
  const uz = (bz - az) / segLen;
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, nx: -uz, nz: ux };
}

function runwayMarkQuad(
  pts: readonly Pt[],
  cum: readonly number[],
  d0: number,
  d1: number,
  lat: number,
  width: number
): Quad | null {
  if (pts.length < 2) return null;
  const a = pointOnPolyline(pts, cum, d0);
  const b = pointOnPolyline(pts, cum, d1);
  const hw = width * 0.5;
  return [
    [a.x + a.nx * (lat + hw), a.z + a.nz * (lat + hw)],
    [a.x + a.nx * (lat - hw), a.z + a.nz * (lat - hw)],
    [b.x + b.nx * (lat - hw), b.z + b.nz * (lat - hw)],
    [b.x + b.nx * (lat + hw), b.z + b.nz * (lat + hw)],
  ];
}

/** Envelope (min/max X) of all verified rail tracks and platform polygons at a given Z. */
function railCorridorBoundsAtZ(z: number): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  const add = (x: number) => {
    if (x < min) min = x;
    if (x > max) max = x;
  };
  for (const r of VERIFIED_RAILS) {
    const pts = r.pts as Pt[];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if ((a[1] - z) * (b[1] - z) <= 0 && a[1] !== b[1]) {
        add(a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]));
      }
    }
  }
  for (const p of VERIFIED_PLATFORMS) {
    const pts = p.pts as Pt[];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      if ((a[1] - z) * (b[1] - z) <= 0 && a[1] !== b[1]) {
        add(a[0] + ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]));
      }
    }
  }
  return min < max ? { min, max } : null;
}

let apronFenceCache: { x: number; z: number; yaw: number; len: number }[] | null = null;

/** Precomputed 6 m security-fence panels around OSM New Apron (980243734), cut at taxiway/stand crossings. */
function getApronFenceSegments(): { x: number; z: number; yaw: number; len: number }[] {
  if (apronFenceCache) return apronFenceCache;
  const apron = VERIFIED_AEROWAY.find((w) => w.id === 980243734)?.pts as Pt[] | undefined;
  const segs: { x: number; z: number; yaw: number; len: number }[] = [];
  if (apron && apron.length >= 4) {
    for (let i = 0; i < apron.length - 1; i++) {
      const a = apron[i];
      const b = apron[i + 1];
      const eLen = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (eLen < 4) continue;
      const cuts: number[] = [];
      for (const w of VERIFIED_AEROWAY) {
        if (w.kind !== 'taxiway' && w.kind !== 'parking_position') continue;
        const wp = w.pts as Pt[];
        for (let j = 0; j < wp.length - 1; j++) {
          const p = segIntersect(a, b, wp[j], wp[j + 1]);
          if (p) cuts.push(Math.hypot(p[0] - a[0], p[1] - a[1]) / eLen);
        }
      }
      cuts.sort((x, y) => x - y);
      const gapT = 13 / eLen;
      const spans: [number, number][] = [];
      let cursor = 0.015;
      for (const c of cuts) {
        const c0 = Math.max(0, c - gapT);
        const c1 = Math.min(1, c + gapT);
        if (c0 > cursor + 0.01) spans.push([cursor, c0]);
        cursor = Math.max(cursor, c1);
      }
      if (cursor < 0.985) spans.push([cursor, 0.985]);
      for (const [t0, t1] of spans) {
        const x0 = a[0] + (b[0] - a[0]) * t0;
        const z0 = a[1] + (b[1] - a[1]) * t0;
        const x1 = a[0] + (b[0] - a[0]) * t1;
        const z1 = a[1] + (b[1] - a[1]) * t1;
        const spanLen = Math.hypot(x1 - x0, z1 - z0);
        if (spanLen < 2) continue;
        const n = Math.max(1, Math.round(spanLen / 6));
        const yaw = Math.atan2(x1 - x0, z1 - z0);
        for (let k = 0; k < n; k++) {
          const f = (k + 0.5) / n;
          segs.push({ x: x0 + (x1 - x0) * f, z: z0 + (z1 - z0) * f, yaw, len: spanLen / n });
        }
      }
    }
  }
  apronFenceCache = segs;
  return segs;
}
