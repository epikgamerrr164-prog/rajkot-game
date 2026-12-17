import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type * as CANNON from 'cannon-es';
import type { BuildingData, OsmChunk, PoiData, RoadData } from '../types/world';
import type { PhysicsWorld } from '../physics/PhysicsWorld';

type MajorPlaceStyle = 'heritage' | 'terminal' | 'institution' | 'hall' | 'temple' | 'cinema' | 'mosque';

interface MajorPlaceSpec {
  landmarkId: string;
  chunkKey: string;
  buildingId: number;
  /** cx, cz, width, depth, heading used only when the host footprint is missing. */
  fallback: [number, number, number, number, number];
  style: MajorPlaceStyle;
  en: string;
  gu: string;
  accent: string;
  height: number;
  /** Local-Y rotation applied to the entrance/sign side so it faces the nearest mapped road. */
  frontRotation: number;
}

/**
 * Major Rajkot places whose coordinates come from OSM POIs/ways and whose
 * host footprints come from Overture 2026-11-18.0. All architecture is a
 * clearly labelled procedural recreation, never copied map geometry.
 */
const MAJOR_PLACE_SPECS: MajorPlaceSpec[] = [
  { landmarkId: 'kaba-gandhi-no-delo', chunkKey: 'c_1_-1', buildingId: -150968414547016,
    fallback: [1335, -112, 18, 28, 0], style: 'heritage', height: 8, frontRotation: Math.PI,
    en: 'KABA GANDHI NO DELO', gu: 'કાબા ગાંધી નો દેલો', accent: '#e7af5d' },
  { landmarkId: 'gsrtc-central-bus-station', chunkKey: 'c_1_0', buildingId: -194815993507153,
    fallback: [1049, 548, 90, 90, 0], style: 'terminal', height: 11, frontRotation: -Math.PI / 2,
    en: 'GSRTC CENTRAL BUS STATION', gu: 'કેન્દ્રીય બસ સ્ટેશન', accent: '#38bdf8' },
  { landmarkId: 'rajkot-new-bus-station', chunkKey: 'c_0_0', buildingId: -81238748786691,
    fallback: [790, 74, 90, 90, 0], style: 'terminal', height: 12, frontRotation: Math.PI,
    en: 'RAJKOT NEW BUS STATION', gu: 'રાજકોટ નવું બસ સ્ટેશન', accent: '#38bdf8' },
  { landmarkId: 'pdu-medical-college', chunkKey: 'c_0_-1', buildingId: -174621416592262,
    fallback: [690, -987, 90, 80, 0], style: 'institution', height: 17, frontRotation: Math.PI / 2,
    en: 'PDU MEDICAL COLLEGE', gu: 'પી.ડી.યુ. મેડિકલ કોલેજ', accent: '#34d399' },
  { landmarkId: 'atmiya-university', chunkKey: 'c_-3_1', buildingId: -259493312512411,
    fallback: [-2468, 1576, 30, 41, 0], style: 'institution', height: 16, frontRotation: -Math.PI / 2,
    en: 'ATMIYA UNIVERSITY', gu: 'આત્મિયા યુનિવર્સિટી', accent: '#a78bfa' },
  { landmarkId: 'kkv-hall', chunkKey: 'c_-3_1', buildingId: -147572357822825,
    fallback: [-2007, 1079, 32, 36, 0], style: 'hall', height: 13, frontRotation: 0,
    en: 'KKV HALL', gu: 'કે.કે.વી. હોલ', accent: '#f59e0b' },
  { landmarkId: 'akshardham', chunkKey: 'c_-3_1', buildingId: -71199635638921,
    fallback: [-2103, 1682, 14, 17, 0], style: 'temple', height: 11, frontRotation: -Math.PI / 2,
    en: 'AKSHARDHAM', gu: 'અક્ષરધામ', accent: '#fb923c' },
  { landmarkId: 'galaxy-cinema', chunkKey: 'c_0_-1', buildingId: -29696650774377,
    fallback: [3, -381, 60, 46, 0], style: 'cinema', height: 12, frontRotation: -Math.PI / 2,
    en: 'GALAXY CINEMA', gu: 'ગેલેક્સી સિનેમા', accent: '#f472b6' },
  { landmarkId: 'qutbi-masjid', chunkKey: 'c_2_-1', buildingId: -145668525084944,
    fallback: [2024, -617, 20, 23, 0], style: 'mosque', height: 9, frontRotation: Math.PI,
    en: 'QUTBI MASJID', gu: 'કુત્બી મસ્જિદ', accent: '#4ade80' },
];

class PartBatcher {
  private readonly buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  public add(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    rotY = 0,
    rotX = 0,
    rotZ = 0,
    sx = 1,
    sy = 1,
    sz = 1
  ): void {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const c = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(c * 2), 2));
    }
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    }
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ));
    m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
    g.applyMatrix4(m);
    let arr = this.buckets.get(mat);
    if (!arr) {
      arr = [];
      this.buckets.set(mat, arr);
    }
    arr.push(g);
  }

  public flushInto(target: THREE.Group, castShadow = true, receiveShadow = true): void {
    for (const [mat, geos] of this.buckets) {
      if (geos.length === 0) continue;
      const merged = mergeGeometries(geos, false);
      for (const g of geos) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      target.add(mesh);
    }
    this.buckets.clear();
  }
}

export class LandmarkBuilder {
  private readonly physics: PhysicsWorld;

  private readonly creamStoneMat: THREE.MeshStandardMaterial;
  private readonly warmSandstoneMat: THREE.MeshStandardMaterial;
  private readonly pinkSandstoneMat: THREE.MeshStandardMaterial;
  private readonly roofTileMat: THREE.MeshStandardMaterial;
  private readonly darkSteelMat: THREE.MeshStandardMaterial;
  private readonly brassGoldMat: THREE.MeshStandardMaterial;
  private readonly acpCladMat: THREE.MeshStandardMaterial;
  private readonly hospitalWhiteMat: THREE.MeshStandardMaterial;
  private readonly brtsBlueMat: THREE.MeshStandardMaterial;
  private readonly greeneryMat: THREE.MeshStandardMaterial;
  private readonly medicalCrossMat: THREE.MeshStandardMaterial;
  private readonly windowDarkMat: THREE.MeshStandardMaterial;
  private readonly glassMat: THREE.MeshPhysicalMaterial;
  private readonly waterMat: THREE.MeshPhysicalMaterial;
  private readonly lanternMats: THREE.MeshStandardMaterial[] = [];
  private readonly signTexCache = new Map<string, THREE.CanvasTexture>();

  constructor(physics: PhysicsWorld, waterMat: THREE.MeshPhysicalMaterial) {
    this.physics = physics;
    this.waterMat = waterMat;

    this.creamStoneMat = new THREE.MeshStandardMaterial({ color: 0xe6dac3, roughness: 0.78, metalness: 0.04 });
    this.warmSandstoneMat = new THREE.MeshStandardMaterial({ color: 0xd19f6c, roughness: 0.74, metalness: 0.05 });
    this.pinkSandstoneMat = new THREE.MeshStandardMaterial({ color: 0xd68466, roughness: 0.72, metalness: 0.05 });
    this.roofTileMat = new THREE.MeshStandardMaterial({ color: 0xa13822, roughness: 0.68, metalness: 0.08 });
    this.darkSteelMat = new THREE.MeshStandardMaterial({ color: 0x26323c, roughness: 0.44, metalness: 0.72 });
    this.brassGoldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.25, metalness: 0.85 });
    this.acpCladMat = new THREE.MeshStandardMaterial({ color: 0xb96839, roughness: 0.38, metalness: 0.32 });
    this.hospitalWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.42, metalness: 0.08 });
    this.brtsBlueMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.34, metalness: 0.45 });
    this.greeneryMat = new THREE.MeshStandardMaterial({ color: 0x2b7a3d, roughness: 0.85, metalness: 0.02 });
    this.medicalCrossMat = this.makeEmissiveMat(0xdc2626, 0xef4444);
    this.windowDarkMat = new THREE.MeshStandardMaterial({
      color: 0x1e3346,
      emissive: 0x2c1f10,
      emissiveIntensity: 0.15,
      roughness: 0.22,
      metalness: 0.55,
    });
    this.lanternMats.push(this.windowDarkMat);

    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x4b93bf,
      roughness: 0.14,
      metalness: 0.2,
      reflectivity: 0.85,
      clearcoat: 0.8,
    });
  }

  public updateNightEmissive(nightFactor: number): void {
    const glow = Math.max(0, nightFactor);
    for (const m of this.lanternMats) {
      m.emissiveIntensity = m === this.windowDarkMat ? glow * 0.95 : 0.25 + glow * 2.2;
    }
  }

  private makeEmissiveMat(hex: number, emissiveHex: number): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: hex,
      emissive: emissiveHex,
      emissiveIntensity: 0.25,
      roughness: 0.35,
    });
    this.lanternMats.push(mat);
    return mat;
  }

  private getSignTexture(titleEn: string, titleGu: string, accent = '#e7af5d'): THREE.CanvasTexture {
    const key = `${titleEn}|${titleGu}|${accent}`;
    const existing = this.signTexCache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0f161b';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 116);

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 34px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(titleEn, 256, 46, 476);

    ctx.fillStyle = accent;
    ctx.font = '600 28px "Noto Sans Gujarati", "Segoe UI", sans-serif';
    ctx.fillText(titleGu, 256, 90, 476);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.signTexCache.set(key, tex);
    return tex;
  }

  private createSignBoard(
    w: number,
    h: number,
    titleEn: string,
    titleGu: string,
    doubleSided = true,
    accent = '#e7af5d',
    mountThickness = 0.24
  ): THREE.Group {
    const g = new THREE.Group();
    const tex = this.getSignTexture(titleEn, titleGu, accent);
    const faceMat = new THREE.MeshStandardMaterial({
      map: tex,
      emissive: 0x2a1f10,
      emissiveMap: tex,
      emissiveIntensity: 0.55,
      roughness: 0.45,
    });
    this.lanternMats.push(faceMat);

    const halfZ = mountThickness * 0.5 + 0.08;
    const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), faceMat);
    front.position.z = halfZ;
    g.add(front);

    if (doubleSided) {
      const back = new THREE.Mesh(new THREE.PlaneGeometry(w, h), faceMat);
      back.position.z = -halfZ;
      back.rotation.y = Math.PI;
      g.add(back);
    }
    return g;
  }

  private findRoadHeadingNear(roads: RoadData[], tx: number, tz: number, nameHint?: string): {
    x: number;
    z: number;
    heading: number;
    width: number;
  } {
    let bestDist = Infinity;
    let best = { x: tx, z: tz, heading: 0, width: 10 };
    const hint = nameHint?.toLowerCase();

    for (const r of roads) {
      if (r.points.length < 2) continue;
      if (hint && !(r.name || '').toLowerCase().includes(hint)) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i];
        const [bx, bz] = r.points[i + 1];
        const dx = bx - ax;
        const dz = bz - az;
        const l2 = dx * dx + dz * dz;
        if (l2 < 1) continue;
        const t = Math.max(0, Math.min(1, ((tx - ax) * dx + (tz - az) * dz) / l2));
        const px = ax + dx * t;
        const pz = az + dz * t;
        const d = Math.hypot(px - tx, pz - tz);
        if (d < bestDist) {
          bestDist = d;
          best = { x: px, z: pz, heading: Math.atan2(dx, dz), width: r.width || 10 };
        }
      }
    }
    if (bestDist === Infinity && hint) {
      return this.findRoadHeadingNear(roads, tx, tz);
    }
    return best;
  }

  private findBuilding(chunk: OsmChunk, id: number): BuildingData | undefined {
    return chunk.buildings.find((b) => b.id === id);
  }

  private getRingAngle(ring: [number, number][]): {
    cx: number;
    cz: number;
    lenX: number;
    lenZ: number;
    angle: number;
  } {
    let bestLen = 0;
    let angle = 0;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i];
      const [bx, bz] = ring[(i + 1) % ring.length];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz;
      if (l2 > bestLen) {
        bestLen = l2;
        angle = Math.atan2(dx, dz);
      }
    }
    // Canonical principal-axis heading in (-PI/2, PI/2]: local +X points roughly east
    // and local +Z points roughly south, matching how three.js rotates the landmark group.
    while (angle > Math.PI / 2) angle -= Math.PI;
    while (angle <= -Math.PI / 2) angle += Math.PI;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // three.js rotation.y = angle maps local (u, v) to world (u*cos + v*sin, -u*sin + v*cos),
    // so the inverse projection into the footprint's local frame is:
    //   u = x*cos - z*sin,  v = x*sin + z*cos
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity;
    for (const [x, z] of ring) {
      const u = x * cos - z * sin;
      const v = x * sin + z * cos;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const cu = (minU + maxU) * 0.5;
    const cv = (minV + maxV) * 0.5;
    return {
      cx: cu * cos + cv * sin,
      cz: -cu * sin + cv * cos,
      lenX: Math.max(4, maxU - minU),
      lenZ: Math.max(4, maxV - minV),
      angle,
    };
  }

  /**
   * Procedural recreation of a source-verified major Rajkot place. The site
   * coordinates and host footprint are real OSM/Overture data; the building
   * itself is an artistic reconstruction and is labelled as such in the
   * landmark catalog. Geometry is batched to keep draw calls predictable.
   */
  private buildMajorPlace(
    spec: MajorPlaceSpec,
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const host = this.findBuilding(chunk, spec.buildingId);
    const box = host
      ? this.getRingAngle(host.ring)
      : { cx: spec.fallback[0], cz: spec.fallback[1], lenX: spec.fallback[2],
          lenZ: spec.fallback[3], angle: spec.fallback[4] };
    const w = Math.min(90, Math.max(12, box.lenX));
    const d = Math.min(90, Math.max(12, box.lenZ));
    const h = spec.height;

    const style = spec.style;
    const bodyMat = style === 'temple' ? this.pinkSandstoneMat
      : style === 'heritage' ? this.creamStoneMat
      : style === 'terminal' ? this.hospitalWhiteMat
      : style === 'cinema' ? this.acpCladMat
      : this.creamStoneMat;

    const g = new THREE.Group();
    g.position.set(box.cx, 0, box.cz);
    g.rotation.y = box.angle;

    const bodyBatch = new PartBatcher();
    const frontBatch = new PartBatcher();
    bodyBatch.add(new THREE.BoxGeometry(w, h, d), bodyMat, 0, h / 2, 0);
    // Entrances, porches and signage live in a child group rotated toward the
    // nearest mapped road; the massing stays aligned to the source footprint.
    frontBatch.add(new THREE.BoxGeometry(w * 0.7, 0.5, 3.2), this.warmSandstoneMat, 0, 0.25, -(d / 2 + 1.4));

    if (style === 'heritage') {
      // Hipped red-tile bungalow with a full-length verandah.
      bodyBatch.add(new THREE.BoxGeometry(w + 1.2, 0.7, d + 1.2), this.roofTileMat, 0, h + 0.35, 0);
      frontBatch.add(new THREE.BoxGeometry(w + 0.6, 0.5, 5.2), this.roofTileMat, 0, h * 0.68, -(d / 2 + 2.2));
      for (let i = 0; i < 5; i++) {
        const px = -w * 0.4 + (i * w * 0.8) / 4;
        frontBatch.add(new THREE.CylinderGeometry(0.32, 0.36, h * 0.62, 8), this.creamStoneMat,
          px, h * 0.31 + 0.4, -(d / 2 + 2.2));
      }
      for (let i = 0; i < 3; i++) {
        frontBatch.add(new THREE.BoxGeometry(2.4, 3.2, 0.18), this.windowDarkMat,
          -w * 0.28 + i * w * 0.28, h * 0.52, -(d / 2 + 0.12));
      }
    } else if (style === 'terminal') {
      // Glazed concourse band, floor bands, long canopy and support columns.
      bodyBatch.add(new THREE.BoxGeometry(w * 0.94, 1.1, d * 0.94), this.glassMat, 0, h * 0.62, 0);
      for (let fy = 3; fy < h; fy += 3) {
        bodyBatch.add(new THREE.BoxGeometry(w + 0.6, 0.35, d + 0.6), this.darkSteelMat, 0, fy, 0);
      }
      frontBatch.add(new THREE.BoxGeometry(w * 0.96, 0.7, 7.5), this.darkSteelMat, 0, h * 0.55, -(d / 2 + 3.2));
      for (let i = 0; i < 7; i++) {
        const px = -w * 0.42 + (i * w * 0.84) / 6;
        frontBatch.add(new THREE.BoxGeometry(0.35, h * 0.55, 0.35), this.hospitalWhiteMat,
          px, h * 0.275, -(d / 2 + 6.4));
      }
    } else if (style === 'institution') {
      for (let fy = 4; fy < h; fy += 4) {
        bodyBatch.add(new THREE.BoxGeometry(w + 0.7, 0.42, d + 0.7), this.creamStoneMat, 0, fy, 0);
      }
      frontBatch.add(new THREE.BoxGeometry(w + 1, 0.8, 5.6), this.creamStoneMat, 0, h * 0.5, -(d / 2 + 2.4));
      for (let i = 0; i < 6; i++) {
        const px = -w * 0.4 + (i * w * 0.8) / 5;
        frontBatch.add(new THREE.CylinderGeometry(0.45, 0.5, h * 0.48, 10), this.creamStoneMat,
          px, h * 0.24 + 0.5, -(d / 2 + 2.4));
      }
      frontBatch.add(new THREE.BoxGeometry(w * 0.35, h * 0.42, 0.2), this.glassMat, 0, h * 0.3, -(d / 2 + 0.15));
    } else if (style === 'hall') {
      frontBatch.add(new THREE.BoxGeometry(w + 1.4, 1.1, 6.2), this.creamStoneMat, 0, h * 0.56, -(d / 2 + 2.8));
      for (let i = 0; i < 6; i++) {
        const px = -w * 0.42 + (i * w * 0.84) / 5;
        frontBatch.add(new THREE.CylinderGeometry(0.55, 0.6, h * 0.55, 10), this.creamStoneMat,
          px, h * 0.275 + 0.4, -(d / 2 + 2.8));
      }
      frontBatch.add(new THREE.BoxGeometry(w * 0.55, 2.6, 0.25), this.glassMat, 0, h * 0.34, -(d / 2 + 0.16));
      for (let s = 0; s < 3; s++) {
        frontBatch.add(new THREE.BoxGeometry(w * 0.7 - s * 1.2, 0.22, 1.0), this.warmSandstoneMat,
          0, 0.18 + s * 0.22, -(d / 2 + 1.6 - s * 0.3));
      }
    } else if (style === 'temple') {
      bodyBatch.add(new THREE.BoxGeometry(w + 0.8, 0.7, d + 0.8), this.warmSandstoneMat, 0, h + 0.35, 0);
      bodyBatch.add(new THREE.ConeGeometry(Math.min(w, d) * 0.28, h * 0.62, 4), this.brassGoldMat,
        0, h + 0.7 + h * 0.31, 0);
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          bodyBatch.add(new THREE.ConeGeometry(1.0, 3.4, 4), this.brassGoldMat,
            sx * w * 0.34, h + 2.0, sz * d * 0.34);
        }
      }
      frontBatch.add(new THREE.BoxGeometry(w * 0.34, h * 0.5, 0.3), this.windowDarkMat,
        0, h * 0.26, -(d / 2 + 0.2));
      frontBatch.add(new THREE.BoxGeometry(0.6, 5.2, 0.6), this.pinkSandstoneMat, -w * 0.32, 2.6, -(d / 2 + 4));
      frontBatch.add(new THREE.BoxGeometry(0.6, 5.2, 0.6), this.pinkSandstoneMat, w * 0.32, 2.6, -(d / 2 + 4));
      frontBatch.add(new THREE.BoxGeometry(w * 0.72, 0.7, 1.2), this.pinkSandstoneMat, 0, 5.2, -(d / 2 + 4));
    } else if (style === 'cinema') {
      bodyBatch.add(new THREE.BoxGeometry(w * 0.96, 1.0, d * 0.96), this.creamStoneMat, 0, h + 0.5, 0);
      frontBatch.add(new THREE.BoxGeometry(w + 2.5, 0.8, 5.4), this.darkSteelMat, 0, h * 0.5, -(d / 2 + 2.6));
      frontBatch.add(new THREE.BoxGeometry(w * 0.8, h * 0.4, 0.25), this.glassMat, 0, h * 0.32, -(d / 2 + 0.18));
      frontBatch.add(new THREE.BoxGeometry(2.2, h + 5, 2.2), this.acpCladMat, -w * 0.42, (h + 5) / 2, -(d / 2 + 0.6));
    } else if (style === 'mosque') {
      for (const sx of [-1, 1]) {
        frontBatch.add(new THREE.CylinderGeometry(1.0, 1.3, h + 5, 10), this.creamStoneMat,
          sx * w * 0.42, (h + 5) / 2, -(d / 2 + 1.2));
        frontBatch.add(new THREE.ConeGeometry(1.25, 2.2, 10), this.brassGoldMat,
          sx * w * 0.42, h + 6.1, -(d / 2 + 1.2));
      }
      for (const off of [-0.22, 0.22]) {
        bodyBatch.add(new THREE.SphereGeometry(Math.min(w, d) * 0.2, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2),
          this.creamStoneMat, off * w, h + 0.2, 0);
      }
      frontBatch.add(new THREE.BoxGeometry(w * 0.4, h * 0.55, 0.3), this.windowDarkMat,
        0, h * 0.28, -(d / 2 + 0.18));
    }

    bodyBatch.flushInto(g);

    const front = new THREE.Group();
    front.rotation.y = spec.frontRotation;
    frontBatch.flushInto(front);
    const sign = this.createSignBoard(
      Math.min(18, Math.max(7, w * 0.55)), 2.1, spec.en, spec.gu, true, spec.accent, 0.4
    );
    sign.position.set(0, h * (style === 'temple' ? 0.52 : 0.78), -(d / 2 + 0.55));
    front.add(sign);
    g.add(front);
    buildingsGroup.add(g);

    const far = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bodyMat);
    far.position.set(box.cx, h / 2, box.cz);
    far.rotation.y = box.angle;
    farGroup.add(far);

    bodies.push(this.physics.addStaticBox(box.cx, h / 2, box.cz, w * 0.5, h / 2, d * 0.5, box.angle));
  }

  public buildChunkLandmarks(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const key = chunk.meta.district;

    if (key === 'c_-1_-1') {
      this.buildRaceCourse(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_-1_0') {
      this.buildKotechaChowk(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_0_0') {
      this.buildRoadPortal(chunk.roads, 525, 440, 'yagnik', 'DR. YAGNIK ROAD', 'ડો. યાજ્ઞિક રોડ', buildingsGroup, farGroup, bodies);
    } else if (key === 'c_-2_0') {
      this.buildRoadPortal(chunk.roads, -1190, 495, 'kalawad', 'KALAWAD ROAD', 'કાલાવડ રોડ', buildingsGroup, farGroup, bodies);
    } else if (key === 'c_1_0') {
      this.buildTrikonBaug(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_1_-1') {
      this.buildJubileeWatsonAlfred(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_1_-2') {
      this.buildRailwayStation(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_-2_1') {
      this.buildSwaminarayanMandir(chunk, buildingsGroup, farGroup, bodies);
      this.buildKkvRingRoad(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_-3_1') {
      this.buildCrystalMall(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_-3_0') {
      this.buildRaiyaCircle(buildingsGroup, farGroup, bodies);
    } else if (key === 'c_-3_-2') {
      this.buildNanavatiChowkArea(chunk, buildingsGroup, farGroup, bodies);
      this.buildRamapirChowkArea(chunk, buildingsGroup, farGroup, bodies);
    } else if (key === 'c_-2_-2') {
      this.buildOldAirportTerminal(chunk, buildingsGroup, farGroup, bodies);
    }

    // Major source-verified Rajkot places reconstructions for this chunk.
    for (const spec of MAJOR_PLACE_SPECS) {
      if (spec.chunkKey === key) {
        this.buildMajorPlace(spec, chunk, buildingsGroup, farGroup, bodies);
      }
    }
  }

  // ==================== 1. RACE COURSE ====================
  private buildRaceCourse(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const rcPark: PoiData | undefined = chunk.pois.find((p) => p.name === 'Race Course Park');
    const px = rcPark?.x ?? -134;
    const pz = rcPark?.z ?? -405;

    const batch = new PartBatcher();
    const g = new THREE.Group();
    g.position.set(px, 0, pz);

    batch.add(new THREE.CylinderGeometry(16.5, 17.5, 0.24, 32), this.creamStoneMat, 0, 0.12, 0);
    const armGeo = new THREE.BoxGeometry(5.2, 0.12, 34);
    for (let a = 0; a < 4; a++) {
      const ang = (a * Math.PI) / 2;
      batch.add(armGeo, this.warmSandstoneMat, Math.sin(ang) * 24, 0.06, Math.cos(ang) * 24, ang);
    }

    batch.add(new THREE.CylinderGeometry(7.2, 7.8, 0.72, 24), this.warmSandstoneMat, 0, 0.48, 0);
    batch.add(new THREE.CylinderGeometry(6.4, 6.4, 0.35, 24), this.waterMat, 0, 0.76, 0);
    batch.add(new THREE.CylinderGeometry(2.1, 2.5, 1.5, 12), this.creamStoneMat, 0, 1.45, 0);
    batch.add(new THREE.CylinderGeometry(0.68, 1.5, 11.2, 8), this.creamStoneMat, 0, 7.4, 0);
    batch.add(new THREE.OctahedronGeometry(1.0), this.brassGoldMat, 0, 13.5, 0);

    const lanternMat = this.makeEmissiveMat(0xfff1c4, 0xfbbf24);
    const postGeo = new THREE.CylinderGeometry(0.14, 0.2, 2.8, 8);
    const bulbGeo = new THREE.SphereGeometry(0.28, 10, 8);
    for (let i = 0; i < 4; i++) {
      const ang = (i * Math.PI) / 2 + Math.PI / 4;
      batch.add(postGeo, this.darkSteelMat, Math.cos(ang) * 11.5, 1.4, Math.sin(ang) * 11.5);
      batch.add(bulbGeo, lanternMat, Math.cos(ang) * 11.5, 2.9, Math.sin(ang) * 11.5);
    }

    // East Gate with double-sided signage mounted clear of lintel faces
    const colGeo = new THREE.BoxGeometry(0.95, 5.2, 0.95);
    batch.add(colGeo, this.warmSandstoneMat, 22, 2.6, -4.2);
    batch.add(colGeo, this.warmSandstoneMat, 22, 2.6, 4.2);
    batch.add(new THREE.BoxGeometry(1.15, 1.3, 10.2), this.creamStoneMat, 22, 5.6, 0);
    const sign = this.createSignBoard(7.8, 1.5, 'RAJKOT RACE COURSE', 'રેસકોર્સ બગીચો', true, '#e7af5d', 1.15);
    sign.rotation.y = Math.PI / 2;
    sign.position.set(22, 5.65, 0);
    g.add(sign);

    // Veer Savarkar Indoor Stadium (OSM building 1009993623 in c_-1_-1)
    const stadium = this.findBuilding(chunk, 1009993623);
    if (stadium) {
      const box = this.getRingAngle(stadium.ring);
      const sx = box.cx - px;
      const sz = box.cz - pz;
      const cos = Math.cos(box.angle);
      const sin = Math.sin(box.angle);
      const rotPt = (lx: number, lz: number): [number, number] => [sx + lx * cos + lz * sin, sz - lx * sin + lz * cos];

      batch.add(new THREE.BoxGeometry(box.lenX, 7.6, box.lenZ), this.creamStoneMat, sx, 3.8, sz, box.angle);
      batch.add(new THREE.BoxGeometry(box.lenX + 1.4, 1.0, box.lenZ + 1.4), this.warmSandstoneMat, sx, 7.8, sz, box.angle);
      // Low stepped dome vault (height ~4.8m above parapet, never oversized)
      batch.add(
        new THREE.CylinderGeometry(1.0, 1.0, 1.0, 18),
        this.acpCladMat,
        sx,
        9.4,
        sz,
        box.angle,
        0,
        0,
        box.lenX * 0.44,
        2.6,
        box.lenZ * 0.44
      );
      batch.add(
        new THREE.BoxGeometry(box.lenX * 0.84, 2.2, 0.2),
        this.windowDarkMat,
        ...((() => {
          const [wx, wz] = rotPt(0, box.lenZ * 0.5 + 0.12);
          return [wx, 4.2, wz, box.angle] as [number, number, number, number];
        })())
      );

      const stSign = this.createSignBoard(14, 2.2, 'VEER SAVARKAR STADIUM', 'વીર સાવરકર સ્ટેડિયમ', false);
      const [sgx, sgz] = rotPt(0, box.lenZ * 0.5 + 0.35);
      stSign.position.set(sgx, 6.4, sgz);
      stSign.rotation.y = box.angle;
      g.add(stSign);

      const farSt = new THREE.Mesh(new THREE.BoxGeometry(box.lenX, 10, box.lenZ), this.creamStoneMat);
      farSt.position.set(box.cx, 5.0, box.cz);
      farSt.rotation.y = box.angle;
      farGroup.add(farSt);
      bodies.push(this.physics.addStaticBox(box.cx, 5.0, box.cz, box.lenX * 0.5, 5.0, box.lenZ * 0.5, box.angle));
    }

    // Scindia Cricket Pavilion & 4 Floodlight Masts
    const pavX = -398 - px;
    const pavZ = -660 - pz;
    batch.add(new THREE.BoxGeometry(8, 5.2, 34), this.warmSandstoneMat, pavX, 2.6, pavZ);
    batch.add(new THREE.BoxGeometry(10.5, 0.7, 36), this.roofTileMat, pavX, 5.55, pavZ);
    const cgSign = this.createSignBoard(9.2, 1.5, 'SCINDIA CRICKET GROUND', 'માધવરાવ સિંધિયા ગ્રાઉન્ડ', false);
    cgSign.rotation.y = Math.PI / 2;
    cgSign.position.set(pavX + 4.3, 4.2, pavZ);
    g.add(cgSign);
    bodies.push(this.physics.addStaticBox(-398, 2.6, -660, 4.0, 2.6, 17.0));

    const mastGeo = new THREE.CylinderGeometry(0.42, 0.82, 22, 8);
    const bankGeo = new THREE.BoxGeometry(4.6, 1.8, 0.9);
    for (const [tx, tz] of [
      [-392, -735],
      [-232, -735],
      [-392, -588],
      [-232, -588],
    ]) {
      batch.add(mastGeo, this.darkSteelMat, tx - px, 11, tz - pz);
      const yaw = Math.atan2(-311 - tx, -662 - tz);
      batch.add(bankGeo, lanternMat, tx - px, 21.8, tz - pz, yaw);
      const farMast = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.9, 22, 5), this.darkSteelMat);
      farMast.position.set(tx, 11, tz);
      farGroup.add(farMast);
    }

    batch.flushInto(g);
    buildingsGroup.add(g);
    bodies.push(this.physics.addStaticBox(px, 2.5, pz, 7.2, 2.5, 7.2));

    const farObelisk = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.8, 13.5, 6), this.creamStoneMat);
    farObelisk.position.set(px, 6.75, pz);
    farGroup.add(farObelisk);
  }

  // ==================== 2. KOTECHA CHOWK + MAHILA CIRCLE ====================
  private buildKotechaChowk(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    this.buildRoadPortal(
      chunk.roads,
      -948,
      339,
      'kalawad',
      'KOTECHA CHOWK',
      'કોટેચા ચોક',
      buildingsGroup,
      farGroup,
      bodies,
      16.2
    );

    const g = new THREE.Group();
    const batch = new PartBatcher();

    // South shoulder stone chhatri pavilion (-920, 353)
    const pX = -920;
    const pZ = 353;
    batch.add(new THREE.BoxGeometry(6.8, 0.2, 6.8), this.warmSandstoneMat, pX, 0.1, pZ);
    const colGeo = new THREE.CylinderGeometry(0.24, 0.3, 3.6, 10);
    for (const [ox, oz] of [[-2.5, -2.5], [2.5, -2.5], [-2.5, 2.5], [2.5, 2.5]]) {
      batch.add(colGeo, this.creamStoneMat, pX + ox, 1.8, pZ + oz);
    }
    batch.add(new THREE.ConeGeometry(4.4, 2.1, 4), this.roofTileMat, pX, 4.6, pZ, Math.PI / 4);
    batch.add(new THREE.SphereGeometry(0.32, 10, 8), this.brassGoldMat, pX, 5.8, pZ);
    bodies.push(this.physics.addStaticBox(pX, 1.8, pZ, 3.2, 1.8, 3.2));

    // Nearby Mahila College Circle roundabout central monument (-665, 171)
    batch.add(new THREE.CylinderGeometry(4.6, 5.2, 0.85, 20), this.warmSandstoneMat, -665, 0.42, 171);
    batch.add(new THREE.CylinderGeometry(0.65, 0.95, 6.2, 12), this.creamStoneMat, -665, 3.4, 171);
    batch.add(new THREE.SphereGeometry(0.95, 14, 10), this.brassGoldMat, -665, 6.9, 171);
    bodies.push(this.physics.addStaticBox(-665, 2.0, 171, 4.5, 2.0, 4.5));

    batch.flushInto(g);
    buildingsGroup.add(g);
  }

  private buildRoadPortal(
    roads: RoadData[],
    tx: number,
    tz: number,
    hint: string,
    titleEn: string,
    titleGu: string,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[],
    spanOverride?: number
  ): void {
    const rd = this.findRoadHeadingNear(roads, tx, tz, hint);
    const span = spanOverride ?? Math.max(14.0, rd.width + 4.8);
    const halfSpan = span * 0.5;
    const beamDepth = 0.72;

    const g = new THREE.Group();
    g.position.set(rd.x, 0, rd.z);
    g.rotation.y = rd.heading;

    const batch = new PartBatcher();
    batch.add(new THREE.BoxGeometry(1.1, 6.6, 1.1), this.warmSandstoneMat, -halfSpan, 3.3, 0);
    batch.add(new THREE.BoxGeometry(1.1, 6.6, 1.1), this.warmSandstoneMat, halfSpan, 3.3, 0);
    batch.add(new THREE.BoxGeometry(span + 1.6, 1.8, beamDepth), this.darkSteelMat, 0, 6.55, 0);
    batch.add(new THREE.BoxGeometry(4.8, 0.6, 0.9), this.acpCladMat, 0, 7.65, 0);
    batch.flushInto(g);

    // Mount signboard faces OUTSIDE the steel beam thickness (z = ±(beamDepth*0.5 + 0.08))
    const sign = this.createSignBoard(
      Math.min(11.6, span - 2.2),
      1.7,
      titleEn,
      titleGu,
      true,
      '#e7af5d',
      beamDepth
    );
    sign.position.set(0, 6.55, 0);
    g.add(sign);

    buildingsGroup.add(g);

    const farGate = new THREE.Mesh(new THREE.BoxGeometry(span + 1.5, 1.6, 1.0), this.warmSandstoneMat);
    farGate.position.set(rd.x, 6.5, rd.z);
    farGate.rotation.y = rd.heading;
    farGroup.add(farGate);

    const cos = Math.cos(rd.heading);
    const sin = Math.sin(rd.heading);
    bodies.push(this.physics.addStaticBox(rd.x - cos * halfSpan, 3.2, rd.z + sin * halfSpan, 0.7, 3.2, 0.7));
    bodies.push(this.physics.addStaticBox(rd.x + cos * halfSpan, 3.2, rd.z - sin * halfSpan, 0.7, 3.2, 0.7));
  }

  // ==================== 3. TRIKON BAUG ====================
  private buildTrikonBaug(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    this.buildRoadPortal(
      chunk.roads,
      1102,
      94,
      'lakhaj',
      'TRIKON BAUG',
      'ત્રિકોણ બાગ',
      buildingsGroup,
      farGroup,
      bodies,
      13.6
    );

    const rd = this.findRoadHeadingNear(chunk.roads, 1102, 94, 'lakhaj');
    const tower = new THREE.Group();
    tower.position.set(rd.x, 7.5, rd.z);
    tower.rotation.y = rd.heading;
    const batch = new PartBatcher();
    batch.add(new THREE.BoxGeometry(2.6, 3.0, 2.6), this.creamStoneMat, 0, 1.5, 0);
    const clockMat = this.makeEmissiveMat(0xfef3c7, 0xfde68a);
    batch.add(new THREE.CylinderGeometry(0.82, 0.82, 0.2, 16), clockMat, 0, 1.65, 1.32, 0, Math.PI / 2);
    batch.add(new THREE.CylinderGeometry(0.82, 0.82, 0.2, 16), clockMat, 0, 1.65, -1.32, 0, Math.PI / 2);
    batch.add(new THREE.ConeGeometry(2.2, 1.8, 4), this.roofTileMat, 0, 3.9, 0, Math.PI / 4);
    batch.flushInto(tower);
    buildingsGroup.add(tower);
  }

  // ==================== 4. JUBILEE GARDEN, WATSON MUSEUM & ALFRED HIGH SCHOOL ====================
  private buildJubileeWatsonAlfred(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    // A. Watson Museum (OSM building 1192158114)
    const wm = this.findBuilding(chunk, 1192158114);
    const wx = wm ? this.getRingAngle(wm.ring).cx : 1019;
    const wz = wm ? this.getRingAngle(wm.ring).cz : -469;
    const wLenX = wm ? Math.min(36, this.getRingAngle(wm.ring).lenX * 0.86) : 34;
    const wLenZ = wm ? Math.min(64, this.getRingAngle(wm.ring).lenZ * 0.88) : 60;
    const wRot = wm ? this.getRingAngle(wm.ring).angle : 0;

    const wmGroup = new THREE.Group();
    wmGroup.position.set(wx, 0, wz);
    wmGroup.rotation.y = wRot;
    const wmBatch = new PartBatcher();

    wmBatch.add(new THREE.BoxGeometry(wLenX + 4, 1.1, wLenZ + 4), this.warmSandstoneMat, 0, 0.55, 0);
    wmBatch.add(new THREE.BoxGeometry(wLenX - 4, 10.6, wLenZ - 6), this.creamStoneMat, 0, 6.2, 0);
    // Ground & upper arched gallery windows on east/west facades
    const winGeo = new THREE.BoxGeometry(0.25, 3.0, 2.4);
    const colGeo = new THREE.CylinderGeometry(0.32, 0.36, 9.6, 10);
    for (let z = -wLenZ * 0.4; z <= wLenZ * 0.4; z += 7.2) {
      wmBatch.add(colGeo, this.warmSandstoneMat, -(wLenX * 0.5 - 0.5), 5.6, z);
      wmBatch.add(colGeo, this.warmSandstoneMat, wLenX * 0.5 - 0.5, 5.6, z);
      wmBatch.add(winGeo, this.windowDarkMat, -(wLenX * 0.5 - 1.95), 3.6, z + 3.4);
      wmBatch.add(winGeo, this.windowDarkMat, -(wLenX * 0.5 - 1.95), 8.0, z + 3.4);
      wmBatch.add(winGeo, this.windowDarkMat, wLenX * 0.5 - 1.95, 3.6, z + 3.4);
      wmBatch.add(winGeo, this.windowDarkMat, wLenX * 0.5 - 1.95, 8.0, z + 3.4);
    }

    wmBatch.add(new THREE.BoxGeometry(wLenX + 4.8, 12.2, 11.5), this.warmSandstoneMat, 0, 6.5, 0);
    wmBatch.add(new THREE.CylinderGeometry(5.2, 5.6, 2.8, 16), this.creamStoneMat, 0, 13.8, 0);
    wmBatch.add(
      new THREE.SphereGeometry(5.1, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2),
      this.roofTileMat,
      0,
      15.1,
      0
    );
    wmBatch.add(new THREE.ConeGeometry(0.55, 3.8, 8), this.brassGoldMat, 0, 21.8, 0);

    for (const [cx, cz] of [
      [-wLenX * 0.44, -wLenZ * 0.44],
      [wLenX * 0.44, -wLenZ * 0.44],
      [-wLenX * 0.44, wLenZ * 0.44],
      [wLenX * 0.44, wLenZ * 0.44],
    ]) {
      wmBatch.add(new THREE.CylinderGeometry(1.5, 1.7, 3.2, 8), this.creamStoneMat, cx, 13.0, cz);
      wmBatch.add(new THREE.ConeGeometry(1.9, 2.2, 8), this.roofTileMat, cx, 15.6, cz);
    }
    wmBatch.flushInto(wmGroup);

    const wmSign = this.createSignBoard(11.5, 1.9, 'WATSON MUSEUM · 1888', 'વોટસન મ્યુઝિયમ', false);
    wmSign.rotation.y = -Math.PI / 2;
    wmSign.position.set(-(wLenX * 0.5 + 2.65), 8.2, 0);
    wmGroup.add(wmSign);
    buildingsGroup.add(wmGroup);

    const farWm = new THREE.Mesh(new THREE.BoxGeometry(wLenX, 14, wLenZ), this.creamStoneMat);
    farWm.position.set(wx, 7, wz);
    farWm.rotation.y = wRot;
    farGroup.add(farWm);
    bodies.push(this.physics.addStaticBox(wx, 6.0, wz, wLenX * 0.5, 6.0, wLenZ * 0.5, wRot));

    // B. Jubilee Garden Victorian Bandstand Pavilion (1048, -552)
    const band = new THREE.Group();
    band.position.set(1048, 0, -552);
    const bBatch = new PartBatcher();
    bBatch.add(new THREE.CylinderGeometry(5.6, 6.2, 0.9, 8), this.warmSandstoneMat, 0, 0.45, 0);
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4;
      bBatch.add(new THREE.CylinderGeometry(0.2, 0.24, 3.8, 8), this.creamStoneMat, Math.cos(ang) * 4.5, 2.6, Math.sin(ang) * 4.5);
    }
    bBatch.add(new THREE.ConeGeometry(6.4, 2.8, 8), this.roofTileMat, 0, 5.8, 0);
    bBatch.flushInto(band);
    const jSign = this.createSignBoard(7.2, 1.4, 'JUBILEE GARDEN', 'જ્યુબિલી ગાર્ડન', true);
    jSign.position.set(0, 4.8, 5.6);
    band.add(jSign);
    buildingsGroup.add(band);
    bodies.push(this.physics.addStaticBox(1048, 2.2, -552, 5.5, 2.2, 5.5));

    // C. Alfred High School (Mahatma Gandhi Museum) with arched veranda columns & gallery windows
    const alf = new THREE.Group();
    alf.position.set(981, 0, -495);
    const aBatch = new PartBatcher();
    aBatch.add(new THREE.BoxGeometry(15, 7.6, 38), this.creamStoneMat, 0, 3.8, 0);
    aBatch.add(new THREE.BoxGeometry(16, 0.65, 39), this.warmSandstoneMat, 0, 7.7, 0);
    for (let z = -16; z <= 16; z += 4.5) {
      aBatch.add(new THREE.CylinderGeometry(0.26, 0.3, 6.8, 8), this.warmSandstoneMat, -7.8, 3.4, z);
      aBatch.add(new THREE.BoxGeometry(0.22, 2.6, 2.2), this.windowDarkMat, -7.55, 2.4, z + 2.1);
      aBatch.add(new THREE.BoxGeometry(0.22, 2.4, 2.2), this.windowDarkMat, -7.55, 5.6, z + 2.1);
    }
    aBatch.add(new THREE.ConeGeometry(13.5, 3.6, 4), this.roofTileMat, 0, 9.6, 0, Math.PI / 4, 0, 0, 0.95, 1, 2.2);
    aBatch.add(new THREE.BoxGeometry(4.5, 6.4, 11), this.warmSandstoneMat, -7.8, 3.2, 0);
    aBatch.flushInto(alf);

    const alfSign = this.createSignBoard(9.6, 1.65, 'ALFRED HIGH SCHOOL', 'આલ્ફ્રેડ હાઇસ્કૂલ · ગાંધી મ્યુઝિયમ', false);
    alfSign.rotation.y = -Math.PI / 2;
    alfSign.position.set(-10.25, 5.2, 0);
    alf.add(alfSign);
    buildingsGroup.add(alf);

    const farAlf = new THREE.Mesh(new THREE.BoxGeometry(15, 9.5, 38), this.warmSandstoneMat);
    farAlf.position.set(981, 4.75, -495);
    farGroup.add(farAlf);
    bodies.push(this.physics.addStaticBox(981, 3.8, -495, 8.2, 3.8, 19.0));
  }

  // ==================== 5. RAJKOT RAILWAY STATION ====================
  private buildRailwayStation(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const b = this.findBuilding(chunk, 1082451768);
    const box = b
      ? this.getRingAngle(b.ring)
      : { cx: 1094, cz: -1789.5, lenX: 14.8, lenZ: 319.5, angle: 0.219 };
    const sx = box.cx;
    const sz = box.cz;
    // Real OSM train_station footprint 1082451768 is a 15 m x 320 m long concourse building running
    // along the west side of the platforms. Clamp only slightly so the heritage facade stays in footprint;
    // the adjacent mapped platforms/tracks are generated from VerifiedInfraData by InfrastructureBuilder.
    const spanZ = Math.min(314, Math.max(90, box.lenZ));
    const spanX = Math.min(18, Math.max(10, box.lenX));

    const st = new THREE.Group();
    st.position.set(sx, 0, sz);
    st.rotation.y = box.angle;
    const batch = new PartBatcher();
    const halfW = spanX * 0.5;

    // Plinth, cream-sandstone concourse block and layered roof slabs
    batch.add(new THREE.BoxGeometry(spanX + 1.4, 0.7, spanZ + 1.2), this.warmSandstoneMat, 0, 0.35, 0);
    batch.add(new THREE.BoxGeometry(spanX, 8.2, spanZ), this.creamStoneMat, 0, 4.5, 0);
    batch.add(new THREE.BoxGeometry(spanX + 0.55, 0.4, spanZ + 0.3), this.warmSandstoneMat, 0, 8.72, 0);
    batch.add(new THREE.BoxGeometry(spanX + 1.5, 0.55, spanZ + 1.1), this.acpCladMat, 0, 9.1, 0);
    batch.add(new THREE.BoxGeometry(spanX * 0.62, 0.7, spanZ + 0.4), this.roofTileMat, 0, 9.65, 0);

    // West (city-side) facade: rhythmic pilasters, arched window bays & lower arcade openings
    for (let z = -spanZ * 0.47; z <= spanZ * 0.47; z += 6.4) {
      batch.add(new THREE.BoxGeometry(0.42, 7.6, 0.85), this.warmSandstoneMat, -halfW - 0.14, 4.35, z);
      if (Math.abs(z) > 9) {
        batch.add(new THREE.BoxGeometry(0.22, 2.9, 2.6), this.windowDarkMat, -halfW - 0.06, 2.55, z + 3.2);
        batch.add(new THREE.CylinderGeometry(1.3, 1.3, 0.22, 12, 1, false, 0, Math.PI), this.windowDarkMat, -halfW - 0.06, 4.0, z + 3.2, 0, 0, Math.PI / 2);
        batch.add(new THREE.BoxGeometry(0.22, 2.1, 2.2), this.windowDarkMat, -halfW - 0.06, 6.45, z + 3.2);
      }
    }
    // East (platform-side) glazing bays facing the verified platforms
    for (let z = -spanZ * 0.44; z <= spanZ * 0.44; z += 12.8) {
      batch.add(new THREE.BoxGeometry(0.2, 2.6, 4.2), this.windowDarkMat, halfW + 0.05, 5.4, z);
    }

    // Central entrance block with clock tower protruding toward the city-side forecourt
    const tx = -(halfW + 2.4);
    const tz = 0;
    batch.add(new THREE.BoxGeometry(8.2, 14.6, 12.4), this.warmSandstoneMat, tx, 7.3, tz);
    batch.add(new THREE.BoxGeometry(8.9, 0.55, 13.1), this.creamStoneMat, tx, 14.6, tz);
    batch.add(new THREE.BoxGeometry(6.4, 5.2, 6.4), this.creamStoneMat, tx, 17.45, tz);
    batch.add(new THREE.BoxGeometry(7.0, 0.5, 7.0), this.warmSandstoneMat, tx, 20.1, tz);
    const clockFaceMat = this.makeEmissiveMat(0xfef3c7, 0xfde68a);
    batch.add(new THREE.CylinderGeometry(1.45, 1.45, 0.25, 18), clockFaceMat, tx - 3.28, 17.5, tz, 0, 0, Math.PI / 2);
    batch.add(new THREE.ConeGeometry(4.9, 4.2, 4), this.roofTileMat, tx, 22.45, tz, Math.PI / 4);
    // Arched entrance portal on the west face of the tower
    batch.add(new THREE.BoxGeometry(0.3, 4.2, 3.8), this.windowDarkMat, tx - 4.14, 2.7, tz);
    batch.add(new THREE.CylinderGeometry(1.9, 1.9, 0.3, 14, 1, false, 0, Math.PI), this.windowDarkMat, tx - 4.14, 4.8, tz, 0, 0, Math.PI / 2);
    batch.flushInto(st);

    const stSign = this.createSignBoard(19, 2.3, 'RAJKOT JUNCTION RAILWAY', 'રાજકોટ જંક્શન રેલ્વે સ્ટેશન', false);
    stSign.rotation.y = -Math.PI / 2;
    stSign.position.set(tx - 4.3, 10.9, 0);
    st.add(stSign);
    buildingsGroup.add(st);

    const farSt = new THREE.Mesh(new THREE.BoxGeometry(spanX + 1.2, 12.4, spanZ + 0.8), this.creamStoneMat);
    farSt.position.set(sx, 6.2, sz);
    farSt.rotation.y = box.angle;
    farGroup.add(farSt);

    bodies.push(
      this.physics.addStaticBox(sx, 4.6, sz, spanX * 0.5, 4.6, spanZ * 0.5, box.angle)
    );
    bodies.push(
      this.physics.addStaticBox(
        sx + tx * Math.cos(box.angle),
        7.3,
        sz - tx * Math.sin(box.angle),
        4.1,
        7.3,
        6.2,
        box.angle
      )
    );
  }

  // ==================== 6. SWAMINARAYAN MANDIR & 150 FT RING ROAD ====================
  private buildSwaminarayanMandir(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const b = this.findBuilding(chunk, 475590831);
    const box = b ? this.getRingAngle(b.ring) : { cx: -1745, cz: 1101, lenX: 54, lenZ: 44, angle: 0 };

    const g = new THREE.Group();
    g.position.set(box.cx, 0, box.cz);
    g.rotation.y = box.angle;
    const batch = new PartBatcher();

    batch.add(new THREE.BoxGeometry(42, 1.8, 34), this.pinkSandstoneMat, 0, 0.9, 0);
    batch.add(new THREE.BoxGeometry(28, 7.6, 22), this.pinkSandstoneMat, 0, 5.4, 0);
    batch.add(new THREE.SphereGeometry(5.6, 18, 12, 0, Math.PI * 2, 0, Math.PI / 2), this.creamStoneMat, 0, 9.2, 4);

    for (const [sx, sH, sRad] of [
      [0, 17.5, 4.4],
      [-9.5, 13.0, 3.2],
      [9.5, 13.0, 3.2],
    ]) {
      batch.add(new THREE.ConeGeometry(sRad, sH, 8), this.pinkSandstoneMat, sx, 9.0 + sH * 0.5, -5.5);
      batch.add(new THREE.SphereGeometry(0.65, 10, 8), this.brassGoldMat, sx, 9.0 + sH + 0.5, -5.5);
      batch.add(new THREE.CylinderGeometry(0.08, 0.08, 2.2, 6), this.brassGoldMat, sx, 9.0 + sH + 1.8, -5.5);
    }

    batch.add(new THREE.BoxGeometry(1.4, 5.8, 1.4), this.pinkSandstoneMat, -4.5, 3.2, 15.5);
    batch.add(new THREE.BoxGeometry(1.4, 5.8, 1.4), this.pinkSandstoneMat, 4.5, 3.2, 15.5);
    batch.add(new THREE.BoxGeometry(11.4, 1.6, 1.2), this.pinkSandstoneMat, 0, 6.4, 15.5);
    batch.flushInto(g);

    const tSign = this.createSignBoard(11, 1.75, 'SWAMINARAYAN MANDIR', 'શ્રી સ્વામિનારાયણ મંદિર', true, '#e7af5d', 1.2);
    tSign.position.set(0, 6.4, 15.5);
    g.add(tSign);
    buildingsGroup.add(g);

    const farMandir = new THREE.Mesh(new THREE.ConeGeometry(6.5, 22, 6), this.pinkSandstoneMat);
    farMandir.position.set(box.cx, 11, box.cz);
    farGroup.add(farMandir);

    bodies.push(this.physics.addStaticBox(box.cx, 5.0, box.cz, 20.5, 5.0, 16.5, box.angle));
  }

  private buildKkvRingRoad(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    this.buildRoadPortal(
      chunk.roads,
      -1741,
      1158,
      '150',
      '150 FEET RING ROAD · KKV',
      '૧૫૦ ફૂટ રીંગ રોડ',
      buildingsGroup,
      farGroup,
      bodies,
      18.0
    );
  }

  // ==================== 7. CRYSTAL MALL ====================
  private buildCrystalMall(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const b = this.findBuilding(chunk, 1840408778);
    const box = b ? this.getRingAngle(b.ring) : { cx: -2403, cz: 1427, lenX: 38, lenZ: 28, angle: 0.45 };

    const g = new THREE.Group();
    g.position.set(box.cx, 0, box.cz);
    g.rotation.y = box.angle;
    const w = Math.min(40, Math.max(24, box.lenX));
    const d = Math.min(30, Math.max(20, box.lenZ));

    const batch = new PartBatcher();
    batch.add(new THREE.BoxGeometry(w, 17.5, d), this.acpCladMat, 0, 8.75, 0);
    batch.add(new THREE.BoxGeometry(w * 0.7, 15.6, d + 0.6), this.glassMat, 0, 8.4, 0);
    batch.add(new THREE.BoxGeometry(w + 0.6, 14.8, d * 0.66), this.glassMat, 0, 8.4, 0);
    // Architectural horizontal floor bands & steel mullions around all 4 facades
    for (let fy = 4.2; fy <= 16.8; fy += 4.2) {
      batch.add(new THREE.BoxGeometry(w + 0.9, 0.48, d + 0.9), this.darkSteelMat, 0, fy, 0);
    }
    for (let mx = -w * 0.3; mx <= w * 0.3; mx += 4.8) {
      batch.add(new THREE.BoxGeometry(0.32, 16.5, d + 0.8), this.darkSteelMat, mx, 8.5, 0);
    }
    batch.add(new THREE.BoxGeometry(w * 0.56, 0.7, 5.2), this.darkSteelMat, 0, 4.6, -(d * 0.5 + 2.4));
    batch.flushInto(g);

    const crownSignF = this.createSignBoard(14, 2.4, 'CRYSTAL MALL', 'ક્રિસ્ટલ મોલ', true, '#f59e0b', 0.4);
    crownSignF.position.set(0, 18.9, -(d * 0.46));
    const crownSignS = this.createSignBoard(12, 2.4, 'CRYSTAL MALL', 'ક્રિસ્ટલ મોલ', true, '#f59e0b', 0.4);
    crownSignS.rotation.y = Math.PI / 2;
    crownSignS.position.set(w * 0.46, 18.9, 0);
    g.add(crownSignF, crownSignS);
    buildingsGroup.add(g);

    const farMall = new THREE.Mesh(new THREE.BoxGeometry(w, 18, d), this.acpCladMat);
    farMall.position.set(box.cx, 9, box.cz);
    farMall.rotation.y = box.angle;
    farGroup.add(farMall);

    bodies.push(this.physics.addStaticBox(box.cx, 8.8, box.cz, w * 0.5, 8.8, d * 0.5, box.angle));
  }

  // ==================== 8. RAIYA CIRCLE ====================
  private buildRaiyaCircle(
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const cx = -2285;
    const cz = 198;
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);

    const batch = new PartBatcher();
    batch.add(new THREE.CylinderGeometry(6.2, 6.8, 0.85, 24), this.warmSandstoneMat, 0, 0.42, 0);
    batch.add(new THREE.CylinderGeometry(5.2, 5.2, 0.3, 24), this.waterMat, 0, 0.76, 0);
    batch.add(new THREE.CylinderGeometry(0.7, 1.05, 8.4, 14), this.creamStoneMat, 0, 4.6, 0);
    batch.add(new THREE.OctahedronGeometry(1.1), this.brassGoldMat, 0, 9.4, 0);
    batch.flushInto(g);

    const sign = this.createSignBoard(7.8, 1.5, 'RAIYA CIRCLE', 'રૈયા ચોકડી', true, '#e7af5d', 0.6);
    sign.position.set(0, 5.8, 0);
    g.add(sign);
    buildingsGroup.add(g);

    const farCol = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.2, 9.5, 6), this.creamStoneMat);
    farCol.position.set(cx, 4.75, cz);
    farGroup.add(farCol);

    bodies.push(this.physics.addStaticBox(cx, 2.2, cz, 5.8, 2.2, 5.8));
  }

  // ==================== 9. RAJKOT OLD AIRPORT TERMINAL (OSM 891069910) ====================
  private buildOldAirportTerminal(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const b = this.findBuilding(chunk, 891069910);
    const box = b
      ? this.getRingAngle(b.ring)
      : { cx: -1004.2, cz: -1420, lenX: 50.1, lenZ: 102.6, angle: -0.839 };

    const g = new THREE.Group();
    g.position.set(box.cx, 0, box.cz);
    g.rotation.y = box.angle;
    const w = Math.min(76, Math.max(46, box.lenX));
    const d = Math.min(26, Math.max(16, box.lenZ));

    const batch = new PartBatcher();
    // Main terminal plinth + modern concourse facade
    batch.add(new THREE.BoxGeometry(w + 4, 0.55, d + 4), this.creamStoneMat, 0, 0.275, 0);
    batch.add(new THREE.BoxGeometry(w, 8.6, d), this.creamStoneMat, 0, 4.5, 0);
    batch.add(new THREE.BoxGeometry(w * 0.86, 6.8, d + 0.5), this.glassMat, 0, 4.4, 0);
    batch.add(new THREE.BoxGeometry(w + 2.4, 0.9, d + 2.4), this.acpCladMat, 0, 9.1, 0);
    // Mullions & departure canopy over Airport Road forecourt (+Z / landside)
    for (let mx = -w * 0.4; mx <= w * 0.4; mx += 6.2) {
      batch.add(new THREE.BoxGeometry(0.32, 7.6, d + 0.8), this.darkSteelMat, mx, 4.4, 0);
    }
    batch.add(new THREE.BoxGeometry(w * 0.68, 0.55, 6.0), this.darkSteelMat, 0, 4.8, d * 0.5 + 3.0);
    for (const px of [-w * 0.28, -w * 0.09, w * 0.09, w * 0.28]) {
      batch.add(new THREE.CylinderGeometry(0.18, 0.2, 4.6, 8), this.darkSteelMat, px, 2.3, d * 0.5 + 5.2);
    }
    batch.flushInto(g);

    const signLand = this.createSignBoard(18, 2.6, 'RAJKOT OLD AIRPORT', 'રાજકોટ જૂનું એરપોર્ટ · ટર્મિનલ', true, '#f59e0b', 0.36);
    signLand.position.set(0, 10.6, d * 0.48);
    const signAir = this.createSignBoard(18, 2.6, 'RAJKOT AERODROME · 05/23', 'રાજકોટ સિવિલ એરોડ્રોમ', false, '#f59e0b', 0.36);
    signAir.rotation.y = Math.PI;
    signAir.position.set(0, 10.6, -d * 0.48);
    g.add(signLand, signAir);
    buildingsGroup.add(g);

    const farTerm = new THREE.Mesh(new THREE.BoxGeometry(w, 9.2, d), this.creamStoneMat);
    farTerm.position.set(box.cx, 4.6, box.cz);
    farTerm.rotation.y = box.angle;
    farGroup.add(farTerm);

    bodies.push(this.physics.addStaticBox(box.cx, 4.6, box.cz, w * 0.5, 4.6, d * 0.5, box.angle));
  }

  // ==================== 10. NANAVATI CHOWK, BRTS SHELTERS & STERLING HOSPITAL ====================
  private buildNanavatiChowkArea(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    // A. Central Nanavati Chowk Civic Roundabout Monument (-2431.61, -1034.07)
    // Inner island clear radius is 3.85 m so all circulating 150 ft Ring Road lanes stay unobstructed.
    const cx = -2431.61;
    const cz = -1034.07;
    const circleG = new THREE.Group();
    circleG.position.set(cx, 0, cz);
    const cBatch = new PartBatcher();

    cBatch.add(new THREE.CylinderGeometry(3.55, 3.72, 0.36, 28), this.creamStoneMat, 0, 0.18, 0);
    cBatch.add(new THREE.CylinderGeometry(3.15, 3.2, 0.42, 24), this.greeneryMat, 0, 0.24, 0);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      cBatch.add(
        new THREE.IcosahedronGeometry(0.42, 1),
        this.greeneryMat,
        Math.cos(a) * 2.45,
        0.58,
        Math.sin(a) * 2.45
      );
    }
    cBatch.add(new THREE.CylinderGeometry(1.35, 1.52, 1.15, 12), this.warmSandstoneMat, 0, 0.85, 0);
    cBatch.add(new THREE.CylinderGeometry(0.55, 0.85, 5.8, 12), this.creamStoneMat, 0, 4.2, 0);
    const domeGlowMat = this.makeEmissiveMat(0xfff1c4, 0xfbbf24);
    cBatch.add(new THREE.SphereGeometry(0.68, 14, 10), domeGlowMat, 0, 7.35, 0);
    cBatch.add(new THREE.OctahedronGeometry(0.75), this.brassGoldMat, 0, 8.25, 0);
    cBatch.flushInto(circleG);

    for (let d = 0; d < 2; d++) {
      const sign = this.createSignBoard(
        4.6,
        1.1,
        'NANAVATI CHOWK',
        'નાણાવટી ચોક · ૧૫૦ ફૂટ રીંગ રોડ',
        true,
        '#f59e0b',
        0.34
      );
      sign.position.set(0, 4.9, 0);
      sign.rotation.y = d * (Math.PI / 2);
      circleG.add(sign);
    }
    buildingsGroup.add(circleG);

    const farPylon = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.95, 8.0, 8), this.creamStoneMat);
    farPylon.position.set(cx, 4.0, cz);
    farGroup.add(farPylon);
    // Cross-box approximation keeps corner radius <= 3.53 m (< 3.85 m carriageway edge)
    bodies.push(this.physics.addStaticBox(cx, 1.6, cz, 2.5, 1.6, 2.5));
    bodies.push(this.physics.addStaticBox(cx, 1.6, cz, 2.5, 1.6, 2.5, Math.PI / 4));

    // B. Paved Civic Corner Aprons (NE plaza near Wings IVF & SE corner) + Rajkot BRTS Bus Shelters
    const plazaG = new THREE.Group();
    const pBatch = new PartBatcher();

    for (const [px, pz, pw, pd] of [
      [-2406.5, -1056.0, 11.5, 11.5], // NE Plaza (set back well clear of 150 ft Ring Rd & Gandhigram feeder)
      [-2409.5, -1023.5, 7.5, 7.5], // SE Corner Plaza (clear of residential road & building -557812)
    ]) {
      pBatch.add(new THREE.BoxGeometry(pw, 0.08, pd), this.creamStoneMat, px, 0.04, pz);
      pBatch.add(new THREE.BoxGeometry(pw + 0.4, 0.16, 0.35), this.warmSandstoneMat, px, 0.08, pz - pd * 0.5);
      pBatch.add(new THREE.BoxGeometry(pw + 0.4, 0.16, 0.35), this.warmSandstoneMat, px, 0.08, pz + pd * 0.5);
      pBatch.add(new THREE.CylinderGeometry(1.1, 1.2, 0.45, 12), this.warmSandstoneMat, px, 0.24, pz);
      pBatch.add(new THREE.IcosahedronGeometry(0.95, 1), this.greeneryMat, px, 0.85, pz);
      pBatch.add(new THREE.BoxGeometry(2.1, 0.45, 0.65), this.darkSteelMat, px - 3.0, 0.28, pz + 2.5);
      pBatch.add(new THREE.BoxGeometry(2.1, 0.45, 0.65), this.darkSteelMat, px + 3.0, 0.28, pz - 2.5);
    }

    // Two Rajkot BRTS Shelters along 150 Feet Ring Road outside carriageway curbs
    const shelterBlueGlow = this.makeEmissiveMat(0x93c5fd, 0x3b82f6);
    for (const [sx, sz, syaw] of [
      [-2422.5, -1115.0, 0.17], // East (SB side) BRTS Nanavati Chowk Stop
      [-2465.5, -1132.0, 0.15 + Math.PI], // West (NB side) BRTS Nanavati Chowk Stop
    ]) {
      const sh = new THREE.Group();
      sh.position.set(sx, 0, sz);
      sh.rotation.y = syaw;
      const sb = new PartBatcher();
      sb.add(new THREE.BoxGeometry(3.4, 0.26, 11.4), this.creamStoneMat, 0, 0.13, 0);
      for (const lz of [-4.6, 0, 4.6]) {
        sb.add(new THREE.CylinderGeometry(0.11, 0.13, 3.05, 8), this.darkSteelMat, 1.15, 1.55, lz);
        sb.add(new THREE.CylinderGeometry(0.11, 0.13, 3.05, 8), this.darkSteelMat, -1.15, 1.55, lz);
      }
      sb.add(new THREE.BoxGeometry(0.08, 2.3, 10.6), this.glassMat, 1.15, 1.45, 0);
      sb.add(new THREE.BoxGeometry(3.6, 0.28, 12.0), this.brtsBlueMat, 0, 3.18, 0);
      sb.add(new THREE.BoxGeometry(3.7, 0.14, 12.1), shelterBlueGlow, 0, 3.04, 0);
      sb.add(new THREE.BoxGeometry(0.6, 0.45, 3.4), this.darkSteelMat, 0.4, 0.48, -2.5);
      sb.add(new THREE.BoxGeometry(0.6, 0.45, 3.4), this.darkSteelMat, 0.4, 0.48, 2.5);
      sb.flushInto(sh);

      const brtsSign = this.createSignBoard(
        6.4,
        0.9,
        'BRTS · NANAVATI CHOWK',
        'નાણાવટી ચોક · બીઆરટીએસ',
        true,
        '#60a5fa',
        0.22
      );
      brtsSign.position.set(-1.72, 3.55, 0);
      brtsSign.rotation.y = -Math.PI / 2;
      sh.add(brtsSign);
      plazaG.add(sh);
      bodies.push(this.physics.addStaticBox(sx, 1.6, sz, 1.65, 1.6, 5.6, syaw));
    }

    // Arterial Overhead Gantry north of Nanavati Chowk spanning 150 Feet Ring Road dual carriageways
    const gx = -2454.5;
    const gz = -1178.0;
    const gyaw = 0.145;
    const gantry = new THREE.Group();
    gantry.position.set(gx, 0, gz);
    gantry.rotation.y = gyaw;
    const gb = new PartBatcher();
    gb.add(new THREE.CylinderGeometry(0.32, 0.4, 6.8, 10), this.darkSteelMat, -15.4, 3.4, 0);
    gb.add(new THREE.CylinderGeometry(0.32, 0.4, 6.8, 10), this.darkSteelMat, 15.4, 3.4, 0);
    gb.add(new THREE.BoxGeometry(31.6, 0.65, 0.65), this.darkSteelMat, 0, 6.65, 0);
    gb.flushInto(gantry);
    const gantrySign = this.createSignBoard(
      14.5,
      2.1,
      '150 FEET RING ROAD · NANAVATI CHOWK',
      '૧૫૦ ફૂટ રીંગ રોડ · નાણાવટી ચોક',
      true,
      '#e7af5d',
      0.34
    );
    gantrySign.position.set(0, 6.65, 0);
    gantry.add(gantrySign);
    plazaG.add(gantry);

    pBatch.flushInto(plazaG);
    buildingsGroup.add(plazaG);

    // C. Sterling Hospital, Rajkot (OSM footprint -67881821527911 at (-2508.1, -1190.9))
    const hosp = this.findBuilding(chunk, -67881821527911);
    const hbox = hosp
      ? this.getRingAngle(hosp.ring)
      : { cx: -2508.1, cz: -1190.9, lenX: 46, lenZ: 44, angle: 0.08 };
    const hw = Math.min(48, Math.max(30, hbox.lenX));
    const hd = Math.min(46, Math.max(28, hbox.lenZ));
    // Align hospital building cleanly with 150 Feet Ring Road (+X local faces East toward Ring Road)
    const hYaw = 0.09;
    const hG = new THREE.Group();
    hG.position.set(hbox.cx, 0, hbox.cz);
    hG.rotation.y = hYaw;
    const hBatch = new PartBatcher();

    hBatch.add(new THREE.BoxGeometry(hw, 20.0, hd), this.hospitalWhiteMat, 0, 10.0, 0);
    // Floor-by-floor clinical glass curtain bands & vertical mullions on all 4 facades
    for (let fy = 2.2; fy <= 17.5; fy += 3.95) {
      hBatch.add(new THREE.BoxGeometry(hw + 0.35, 2.15, hd * 0.82), this.glassMat, 0, fy, 0);
      hBatch.add(new THREE.BoxGeometry(hw * 0.82, 2.15, hd + 0.35), this.glassMat, 0, fy, 0);
    }
    for (let fy = 4.0; fy <= 19.8; fy += 3.95) {
      hBatch.add(new THREE.BoxGeometry(hw + 0.9, 0.55, hd + 0.9), this.hospitalWhiteMat, 0, fy, 0);
    }
    for (const mx of [-hw * 0.25, 0, hw * 0.25]) {
      hBatch.add(new THREE.BoxGeometry(0.45, 19.4, hd + 0.6), this.darkSteelMat, mx, 9.7, 0);
    }
    for (const mz of [-hd * 0.25, 0, hd * 0.25]) {
      hBatch.add(new THREE.BoxGeometry(hw + 0.6, 19.4, 0.45), this.darkSteelMat, 0, 9.7, mz);
    }
    hBatch.add(new THREE.BoxGeometry(hw + 0.8, 0.95, hd + 0.8), this.brtsBlueMat, 0, 19.8, 0);
    // East emergency ambulance portico facing 150 Feet Ring Road (+X local)
    hBatch.add(new THREE.BoxGeometry(4.8, 0.5, 14.0), this.hospitalWhiteMat, hw * 0.5 + 2.4, 4.4, 0);
    for (const pzOff of [-5.8, 5.8]) {
      hBatch.add(new THREE.CylinderGeometry(0.24, 0.28, 4.4, 8), this.darkSteelMat, hw * 0.5 + 4.3, 2.2, pzOff);
    }
    // Backlit Medical Cross on East facade
    hBatch.add(new THREE.BoxGeometry(0.35, 3.8, 1.2), this.medicalCrossMat, hw * 0.5 + 0.55, 15.8, 0);
    hBatch.add(new THREE.BoxGeometry(0.35, 1.2, 3.8), this.medicalCrossMat, hw * 0.5 + 0.55, 15.8, 0);
    hBatch.flushInto(hG);

    const hospSignE = this.createSignBoard(
      16.0,
      2.4,
      'STERLING HOSPITAL · EMERGENCY',
      'સ્ટર્લિંગ હોસ્પિટલ · રાજકોટ',
      true,
      '#60a5fa',
      0.38
    );
    hospSignE.position.set(hw * 0.48, 21.4, 0);
    hospSignE.rotation.y = Math.PI / 2;
    const hospSignS = this.createSignBoard(
      14.0,
      2.2,
      'STERLING HOSPITAL',
      'સ્ટર્લિંગ હોસ્પિટલ',
      true,
      '#60a5fa',
      0.38
    );
    hospSignS.position.set(0, 21.4, hd * 0.48);
    hG.add(hospSignE, hospSignS);
    buildingsGroup.add(hG);

    const farHosp = new THREE.Mesh(new THREE.BoxGeometry(hw, 20.2, hd), this.hospitalWhiteMat);
    farHosp.position.set(hbox.cx, 10.1, hbox.cz);
    farHosp.rotation.y = hYaw;
    farGroup.add(farHosp);
    bodies.push(this.physics.addStaticBox(hbox.cx, 10.0, hbox.cz, hw * 0.5, 10.0, hd * 0.5, hYaw));
  }

  // ==================== 11. RAMAPIR CHOWK ====================
  private buildRamapirChowkArea(
    chunk: OsmChunk,
    buildingsGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    // OSM trunk roundabout 374201277: centroid (-2493.5, -1681.5), ring centreline
    // radius ~13 m with a 13 m carriageway, so the clear inner edge is ~6.5 m.
    // The island and street furniture below are procedural, not surveyed structures.
    const cx = -2493.5;
    const cz = -1681.5;
    const g = new THREE.Group();
    g.position.set(cx, 0, cz);
    const batch = new PartBatcher();

    batch.add(new THREE.CylinderGeometry(3.05, 3.2, 0.34, 24), this.creamStoneMat, 0, 0.17, 0);
    batch.add(new THREE.CylinderGeometry(2.7, 2.78, 0.42, 22), this.greeneryMat, 0, 0.23, 0);
    batch.add(new THREE.CylinderGeometry(1.05, 1.2, 0.92, 12), this.warmSandstoneMat, 0, 0.76, 0);
    batch.add(new THREE.CylinderGeometry(0.4, 0.68, 4.5, 10), this.creamStoneMat, 0, 3.3, 0);
    const lampGlow = this.makeEmissiveMat(0xfff1c4, 0xfbbf24);
    batch.add(new THREE.SphereGeometry(0.48, 12, 8), lampGlow, 0, 5.9, 0);
    batch.add(new THREE.OctahedronGeometry(0.52), this.brassGoldMat, 0, 6.45, 0);
    for (let i = 0; i < 10; i++) {
      const a = (i * Math.PI * 2) / 10;
      batch.add(
        new THREE.CylinderGeometry(0.07, 0.09, 0.52, 6),
        this.darkSteelMat,
        Math.cos(a) * 2.93,
        0.6,
        Math.sin(a) * 2.93
      );
    }
    for (const [tx, tz] of [
      [1.45, 0.85],
      [-1.3, -1.05],
    ]) {
      batch.add(new THREE.IcosahedronGeometry(0.6, 1), this.greeneryMat, tx, 1.0, tz);
    }
    batch.flushInto(g);

    for (let d = 0; d < 2; d++) {
      const sign = this.createSignBoard(
        4.4,
        1.05,
        'RAMAPIR CHOWK',
        'રામાપીર ચોક · ૧૫૦ ફૂટ રીંગ રોડ',
        true,
        '#f59e0b',
        0.3
      );
      sign.position.set(0, 4.25, 0);
      sign.rotation.y = d * (Math.PI / 2);
      g.add(sign);
    }
    buildingsGroup.add(g);

    const farPylon = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.8, 6.5, 8), this.creamStoneMat);
    farPylon.position.set(cx, 3.25, cz);
    farGroup.add(farPylon);

    // Cross-rotated boxes approximate the circle; max corner radius 2.84 m < 3.05 m.
    const half = 3.05 * 0.66;
    bodies.push(this.physics.addStaticBox(cx, 0.35, cz, half, 0.35, half));
    bodies.push(this.physics.addStaticBox(cx, 0.35, cz, half, 0.35, half, Math.PI / 4));

    // Corner pedestrian aprons, placed only where they clear every mapped carriageway.
    const clearOfRoads = (x: number, z: number, pad: number) =>
      chunk.roads.every((r) => {
        if (r.bridge || r.points.length < 2) return true;
        const limit = r.width / 2 + pad;
        for (let i = 0; i < r.points.length - 1; i++) {
          const [ax, az] = r.points[i];
          const [bx, bz] = r.points[i + 1];
          const dx = bx - ax;
          const dz = bz - az;
          const l2 = dx * dx + dz * dz;
          if (l2 < 1e-4) continue;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
          if (Math.hypot(x - ax - t * dx, z - az - t * dz) < limit) return false;
        }
        return true;
      });

    const clearOfBuildings = (x: number, z: number, halfSize: number) =>
      chunk.buildings.every((b) => {
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (const [px, pz] of b.ring) {
          if (px < minX) minX = px;
          if (px > maxX) maxX = px;
          if (pz < minZ) minZ = pz;
          if (pz > maxZ) maxZ = pz;
        }
        return x + halfSize < minX || x - halfSize > maxX || z + halfSize < minZ || z - halfSize > maxZ;
      });

    const apronG = new THREE.Group();
    const aBatch = new PartBatcher();
    let placed = 0;
    for (const [sx, sz] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      let ax = Number.NaN;
      let az = Number.NaN;
      for (const radius of [24, 27, 30]) {
        const x = cx + sx * radius * 0.707;
        const z = cz + sz * radius * 0.707;
        if (clearOfRoads(x, z, 1.4) && clearOfBuildings(x, z, 3.4)) {
          ax = x;
          az = z;
          break;
        }
      }
      if (Number.isNaN(ax)) continue;
      placed++;
      aBatch.add(new THREE.BoxGeometry(5.4, 0.08, 5.4), this.creamStoneMat, ax, 0.04, az);
      aBatch.add(new THREE.BoxGeometry(5.7, 0.14, 0.3), this.warmSandstoneMat, ax, 0.08, az - 2.7);
      aBatch.add(new THREE.BoxGeometry(5.7, 0.14, 0.3), this.warmSandstoneMat, ax, 0.08, az + 2.7);
      aBatch.add(new THREE.BoxGeometry(1.9, 0.4, 0.55), this.darkSteelMat, ax, 0.28, az);
      aBatch.add(new THREE.IcosahedronGeometry(0.85, 1), this.greeneryMat, ax - 1.9, 0.95, az + 1.5);
      aBatch.add(new THREE.CylinderGeometry(0.18, 0.26, 0.42, 8), this.warmSandstoneMat, ax + 2.2, 0.24, az - 1.9);
    }
    if (placed > 0) {
      aBatch.flushInto(apronG);
      buildingsGroup.add(apronG);
    }
  }
}
