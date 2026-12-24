import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { BuildingData, OsmChunk } from '../types/world';
import {
  RACE_COURSE_BUILDINGS,
  createComplexHeaderTexture,
  createStorefrontRowTexture,
  createUpperFacadeTexture,
} from './RaceCourseArt';

type Pt = readonly [number, number];

// Coarse Race Course Ring outer edge polyline used strictly to orient building facades toward the ring.
const RING_OUTLINE: Pt[] = [
  [-497, -219], [-515, -246], [-542, -399], [-550, -484], [-549, -542],
  [-520, -660], [-476, -802], [-430, -945], [-347, -1150], [-321, -1201],
  [-281, -1235], [-230, -1256], [-150, -1271], [-74, -1285], [-49, -1282],
  [-36, -1266], [-25, -1214], [-14, -1015], [-6, -847], [3, -710],
  [18, -665], [13, -648], [-5, -557], [-21, -462], [-40, -273],
  [-36, -263], [-53, -254], [-142, -254], [-224, -244], [-414, -220], [-470, -211],
];

const RC_CHUNKS = new Set(['c_-1_-1', 'c_-1_-2', 'c_0_-1', 'c_0_-2']);

function nearestPointOnOutline(x: number, z: number): [number, number] {
  let bestD = Infinity;
  let bx = x;
  let bz = z;
  for (let i = 0; i < RING_OUTLINE.length; i++) {
    const [ax, az] = RING_OUTLINE[i];
    const [cx, cz] = RING_OUTLINE[(i + 1) % RING_OUTLINE.length];
    const dx = cx - ax;
    const dz = cz - az;
    const l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
    const px = ax + dx * t;
    const pz = az + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < bestD) {
      bestD = d;
      bx = px;
      bz = pz;
    }
  }
  return [bx, bz];
}

interface FrontagePlacement {
  mx: number;
  mz: number;
  length: number;
  yaw: number;
}

function findRoadFacingEdge(b: BuildingData): FrontagePlacement | null {
  const ring = b.ring;
  if (ring.length < 3) return null;
  let cx = 0;
  let cz = 0;
  for (const [x, z] of ring) {
    cx += x;
    cz += z;
  }
  cx /= ring.length;
  cz /= ring.length;
  const [qx, qz] = nearestPointOnOutline(cx, cz);

  let bestScore = -1;
  let best: FrontagePlacement | null = null;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i];
    const [bx, bz] = ring[(i + 1) % ring.length];
    const ex = bx - ax;
    const ez = bz - az;
    const len = Math.hypot(ex, ez);
    if (len < 6.0) continue;

    const mx = (ax + bx) * 0.5;
    const mz = (az + bz) * 0.5;
    // Candidate edge normal oriented away from building centroid.
    let nx = -ez / len;
    let nz = ex / len;
    if (nx * (mx - cx) + nz * (mz - cz) < 0) {
      nx = -nx;
      nz = -nz;
    }

    const toRoadX = qx - mx;
    const toRoadZ = qz - mz;
    const roadDist = Math.hypot(toRoadX, toRoadZ);
    if (roadDist < 0.1) continue;
    const dot = (nx * toRoadX + nz * toRoadZ) / roadDist;
    if (dot < 0.25) continue;

    const score = (len * (0.45 + 0.55 * dot)) / (1 + roadDist * 0.03);
    if (score > bestScore) {
      bestScore = score;
      best = {
        mx,
        mz,
        length: len,
        yaw: Math.atan2(nx, nz),
      };
    }
  }
  return best;
}

/**
 * Renders verified Race Course perimeter building facades, ground-floor shopfronts,
 * canopy awnings, rooftop complex nameboards and Akashvani tower on exact mapped footprints.
 */
export class RaceCourseBuildings {
  private readonly nightMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly staticMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly upperMaterials = new Map<string, THREE.MeshStandardMaterial>();
  private readonly beaconMaterials: THREE.MeshStandardMaterial[] = [];

  private getSolidMat(color: string, roughness = 0.72, metalness = 0.15): THREE.MeshStandardMaterial {
    const k = `${color}:${roughness}:${metalness}`;
    let m = this.staticMaterials.get(k);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
      this.staticMaterials.set(k, m);
    }
    return m;
  }

  public updateNightEmissive(night: number): void {
    const n = Math.max(0, night);
    const intensity = 0.10 + n * 0.58;
    for (const m of this.nightMaterials.values()) {
      m.emissiveIntensity = intensity;
    }
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() * 0.004);
    for (const b of this.beaconMaterials) {
      b.emissiveIntensity = 0.4 + n * 2.2 * (0.4 + 0.6 * pulse);
    }
  }

  public buildChunk(chunk: OsmChunk, near: THREE.Group): void {
    const key = chunk.meta.district;
    if (!RC_CHUNKS.has(key)) return;

    const specs = RACE_COURSE_BUILDINGS.filter((s) => s.chunkKey === key);
    if (specs.length === 0) return;

    const byId = new Map<number, BuildingData>();
    for (const b of chunk.buildings) byId.set(b.id, b);

    const group = new THREE.Group();
    group.name = `RaceCoursePerimeter_${key}`;
    near.add(group);

    // Batch non-textured structural boxes (canopy awnings, crown frames, poles, tower bars).
    const structBuckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
    const pushBox = (
      w: number,
      h: number,
      d: number,
      px: number,
      py: number,
      pz: number,
      yaw: number,
      color: string,
      roughness = 0.6,
      metalness = 0.25
    ) => {
      const mat = this.getSolidMat(color, roughness, metalness);
      const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
      g.applyMatrix4(
        new THREE.Matrix4().compose(
          new THREE.Vector3(px, py, pz),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)),
          new THREE.Vector3(1, 1, 1)
        )
      );
      const list = structBuckets.get(mat) ?? [];
      list.push(g);
      structBuckets.set(mat, list);
    };

    for (const spec of specs) {
      const b = byId.get(spec.buildingId);
      if (!b) continue;
      const edge = findRoadFacingEdge(b);
      if (!edge) continue;

      const sin = Math.sin(edge.yaw);
      const cos = Math.cos(edge.yaw);
      const baseH = b.minHeight ?? 0;
      const totalH = Math.max(4.5, b.height - baseH);
      const usableW = Math.max(5.2, Math.min(edge.length - 0.12, 82));
      const shopH = Math.min(3.9, totalH * 0.62);

      // 1. Upper architectural facade skin proud of extruded footprint wall (zero z-fighting)
      if (totalH > shopH + 0.8) {
        const upperH = totalH - shopH;
        const uKey = `upper:${spec.buildingId}`;
        let upperMat = this.upperMaterials.get(uKey);
        if (!upperMat) {
          const upperTex = createUpperFacadeTexture(spec.wallColor, spec.accentColor, spec.kind);
          upperTex.repeat.set(Math.max(1, Math.round(usableW / 10)), Math.max(1, Math.round(upperH / 12)));
          upperMat = new THREE.MeshStandardMaterial({
            map: upperTex,
            roughness: spec.kind === 'retail' || spec.kind === 'bank' ? 0.38 : 0.68,
            metalness: spec.kind === 'retail' || spec.kind === 'bank' ? 0.25 : 0.08,
          });
          this.upperMaterials.set(uKey, upperMat);
        }
        const upperMesh = new THREE.Mesh(new THREE.PlaneGeometry(usableW, upperH), upperMat);
        upperMesh.position.set(edge.mx + sin * 0.11, baseH + shopH + upperH * 0.5, edge.mz + cos * 0.11);
        upperMesh.rotation.y = edge.yaw;
        upperMesh.castShadow = false;
        upperMesh.receiveShadow = true;
        group.add(upperMesh);
      }

      // 2. Ground-floor multi-shop real facade + glowing window storefronts
      const sKey = `shop:${spec.buildingId}`;
      let shopMat = this.nightMaterials.get(sKey);
      if (!shopMat) {
        const shopTex = createStorefrontRowTexture(spec.shops);
        shopMat = new THREE.MeshStandardMaterial({
          map: shopTex,
          emissiveMap: shopTex,
          emissive: 0xffe8c2,
          emissiveIntensity: 0.10,
          roughness: 0.45,
          metalness: 0.12,
        });
        this.nightMaterials.set(sKey, shopMat);
      }
      const shopMesh = new THREE.Mesh(new THREE.PlaneGeometry(usableW, shopH), shopMat);
      shopMesh.position.set(edge.mx + sin * 0.14, baseH + shopH * 0.5, edge.mz + cos * 0.14);
      shopMesh.rotation.y = edge.yaw;
      group.add(shopMesh);

      // Projecting storefront canopy / chajja cornice above the shop bays
      pushBox(
        usableW + 0.2,
        0.22,
        0.88,
        edge.mx + sin * 0.48,
        baseH + shopH + 0.06,
        edge.mz + cos * 0.48,
        edge.yaw,
        spec.accentColor,
        0.42,
        0.35
      );

      // 3. Rooftop architectural crown signboard with English + Gujarati complex name
      const signW = Math.min(usableW * 0.92, 18.0);
      const signH = Math.min(2.6, Math.max(1.55, signW * 0.18));
      const signY = baseH + totalH + signH * 0.5 + 0.42;
      const hKey = `header:${spec.buildingId}`;
      let headerMat = this.nightMaterials.get(hKey);
      if (!headerMat) {
        const headerTex = createComplexHeaderTexture(spec.title, spec.gujarati, spec.accentColor);
        headerMat = new THREE.MeshStandardMaterial({
          map: headerTex,
          emissiveMap: headerTex,
          emissive: 0xffffff,
          emissiveIntensity: 0.12,
          roughness: 0.42,
        });
        this.nightMaterials.set(hKey, headerMat);
      }

      const signFront = new THREE.Mesh(new THREE.PlaneGeometry(signW, signH), headerMat);
      signFront.position.set(edge.mx + sin * 0.26, signY, edge.mz + cos * 0.26);
      signFront.rotation.y = edge.yaw;
      group.add(signFront);

      pushBox(
        signW + 0.24,
        signH + 0.22,
        0.22,
        edge.mx + sin * 0.12,
        signY,
        edge.mz + cos * 0.12,
        edge.yaw,
        '#1e293b',
        0.55,
        0.5
      );
      for (const frac of [-0.36, 0.36]) {
        const px = edge.mx + cos * (signW * frac) + sin * 0.08;
        const pz = edge.mz - sin * (signW * frac) + cos * 0.08;
        pushBox(0.14, signH * 0.5 + 0.55, 0.14, px, baseH + totalH + signH * 0.25, pz, edge.yaw, '#334155', 0.5, 0.6);
      }

      // 4. Optional Akashvani All India Radio broadcast mast on building rooftop
      if (spec.broadcastMast) {
        let cx = 0;
        let cz = 0;
        for (const [rx, rz] of b.ring) {
          cx += rx;
          cz += rz;
        }
        cx /= b.ring.length;
        cz /= b.ring.length;
        const baseY = baseH + totalH;
        for (let seg = 0; seg < 6; seg++) {
          const segH = 4.5;
          const color = seg % 2 === 0 ? '#dc2626' : '#f8fafc';
          const w = 1.3 - seg * 0.16;
          pushBox(w, segH, w, cx, baseY + seg * segH + segH * 0.5, cz, 0, color, 0.5, 0.45);
        }
        const beaconMat = new THREE.MeshStandardMaterial({
          color: 0xff2a2a,
          emissive: 0xff1e1e,
          emissiveIntensity: 0.6,
          roughness: 0.2,
        });
        this.beaconMaterials.push(beaconMat);
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.45, 10, 8), beaconMat);
        beacon.position.set(cx, baseY + 27.4, cz);
        group.add(beacon);
      }
    }

    // Add Pramukh Swami Planetarium dome inside Race Course East Lawn (c_-1_-1)
    if (key === 'c_-1_-1') {
      const px = -123;
      const pz = -343;
      pushBox(20, 4.2, 16, px, 2.1, pz, 0.1, '#e2d9c8', 0.72, 0.08);
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(7.2, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.5),
        this.getSolidMat('#cbd5e1', 0.35, 0.3)
      );
      dome.position.set(px, 4.2, pz);
      group.add(dome);
      let pMat = this.nightMaterials.get('planetarium');
      if (!pMat) {
        const pTex = createComplexHeaderTexture(
          'PRAMUKH SWAMI PLANETARIUM',
          'શ્રી પ્રમુખ સ્વામી પ્લેનેટોરિયમ',
          '#0369a1'
        );
        pMat = new THREE.MeshStandardMaterial({
          map: pTex,
          emissiveMap: pTex,
          emissive: 0xffffff,
          emissiveIntensity: 0.12,
          roughness: 0.4,
        });
        this.nightMaterials.set('planetarium', pMat);
      }
      const pSign = new THREE.Mesh(new THREE.PlaneGeometry(11.5, 2.1), pMat);
      pSign.position.set(px, 4.9, pz + 8.15);
      group.add(pSign);
    }

    for (const [mat, geos] of structBuckets) {
      const merged = mergeGeometries(geos, false);
      geos.forEach((g) => g.dispose());
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }
}
