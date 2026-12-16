import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { AreaData, BuildingData, OsmChunk, RoadData } from '../types/world';
import type { RoadClearance } from './RoadClearance';

export interface FenceSegment2D {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfThick: number;
  chunkKey: string;
}

export interface RaceCourseBuildOutput {
  lamps: { pos: THREE.Vector3; yaw: number }[];
  neemTrees: THREE.Vector3[];
  gulmoharTrees: THREE.Vector3[];
  benches: { x: number; z: number; rotY: number }[];
  fenceSegments: FenceSegment2D[];
}

export const RACE_COURSE_CHUNKS = new Set(['c_-1_-1', 'c_-1_-2']);

// Verified OSM area IDs forming the Race Course complex across c_-1_-1 and c_-1_-2
export const RACE_COURSE_AREA_IDS = new Set([
  465388301, // Race Course Park
  491530492, // Bal Bhavan
  465387713, // Nehru Udhyan
  1009993622, // Madhavrao Sindhiya Cricket Ground
  801008359, // Race Course Ground (north oval in c_-1_-2)
  1009993625,
  647019994,
  647019995,
  1009993626,
  1009993627,
]);

// Coarse outer oval bounds containing all Race Course complex grounds & interior walkways
export function isInsideRaceCourseComplex(x: number, z: number): boolean {
  return x >= -555 && x <= 18 && z >= -1290 && z <= -215;
}

export function isRaceCourseParkArea(area: AreaData): boolean {
  if (RACE_COURSE_AREA_IDS.has(area.id)) return true;
  if (area.kind !== 'park') return false;
  if (area.ring.length === 0) return false;
  let cx = 0;
  let cz = 0;
  for (const [px, pz] of area.ring) {
    cx += px;
    cz += pz;
  }
  cx /= area.ring.length;
  cz /= area.ring.length;
  return isInsideRaceCourseComplex(cx, cz);
}

/**
 * Spatial grid of solid fence segments used by pedestrians to respect fenced boundaries
 * while still allowing passage through open pedestrian & main gates.
 */
export class FenceColliderIndex {
  private readonly cellSize = 32;
  private readonly cells = new Map<string, FenceSegment2D[]>();
  private readonly allSegments: FenceSegment2D[] = [];

  public addSegments(segments: FenceSegment2D[]): void {
    for (const seg of segments) {
      this.allSegments.push(seg);
      const minX = Math.floor((Math.min(seg.ax, seg.bx) - 2) / this.cellSize);
      const maxX = Math.floor((Math.max(seg.ax, seg.bx) + 2) / this.cellSize);
      const minZ = Math.floor((Math.min(seg.az, seg.bz) - 2) / this.cellSize);
      const maxZ = Math.floor((Math.max(seg.az, seg.bz) + 2) / this.cellSize);
      for (let ix = minX; ix <= maxX; ix++) {
        for (let iz = minZ; iz <= maxZ; iz++) {
          const k = `${ix},${iz}`;
          let arr = this.cells.get(k);
          if (!arr) {
            arr = [];
            this.cells.set(k, arr);
          }
          arr.push(seg);
        }
      }
    }
  }

  public removeChunk(chunkKey: string): void {
    for (let i = this.allSegments.length - 1; i >= 0; i--) {
      if (this.allSegments[i].chunkKey === chunkKey) {
        this.allSegments.splice(i, 1);
      }
    }
    for (const [k, arr] of this.cells) {
      const filtered = arr.filter((s) => s.chunkKey !== chunkKey);
      if (filtered.length === 0) this.cells.delete(k);
      else this.cells.set(k, filtered);
    }
  }

  public getSegmentCount(): number {
    return this.allSegments.length;
  }

  /** Push an NPC/entity smoothly outside any fence segment collider within `radius`. */
  public resolvePoint(x: number, z: number, radius = 0.65): { x: number; z: number; collided: boolean } {
    const ix = Math.floor(x / this.cellSize);
    const iz = Math.floor(z / this.cellSize);
    let rx = x;
    let rz = z;
    let collided = false;
    const seen = new Set<FenceSegment2D>();

    for (let cx = ix - 1; cx <= ix + 1; cx++) {
      for (let cz = iz - 1; cz <= iz + 1; cz++) {
        const list = this.cells.get(`${cx},${cz}`);
        if (!list) continue;
        for (const s of list) {
          if (seen.has(s)) continue;
          seen.add(s);
          const dx = s.bx - s.ax;
          const dz = s.bz - s.az;
          const lenSq = dx * dx + dz * dz;
          if (lenSq < 0.01) continue;
          const t = Math.max(0, Math.min(1, ((rx - s.ax) * dx + (rz - s.az) * dz) / lenSq));
          const px = s.ax + dx * t;
          const pz = s.az + dz * t;
          const ox = rx - px;
          const oz = rz - pz;
          const d = Math.hypot(ox, oz);
          const minD = s.halfThick + radius;
          if (d < minD) {
            collided = true;
            if (d > 0.001) {
              const push = minD - d;
              rx += (ox / d) * push;
              rz += (oz / d) * push;
            } else {
              const len = Math.sqrt(lenSq);
              rx += (-dz / len) * minD;
              rz += (dx / len) * minD;
            }
          }
        }
      }
    }
    return { x: rx, z: rz, collided };
  }
}

interface PlacedSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  len: number;
  yaw: number;
}

interface GateOpening {
  x: number;
  z: number;
  radius: number;
  major: boolean;
}

export class RaceCourseBuilder {
  private readonly physics: PhysicsWorld;

  private readonly stoneWallMat: THREE.MeshStandardMaterial;
  private readonly stoneCapMat: THREE.MeshStandardMaterial;
  private readonly pillarStoneMat: THREE.MeshStandardMaterial;
  private readonly charcoalMetalMat: THREE.MeshStandardMaterial;
  private readonly floralPanelMat: THREE.MeshStandardMaterial;
  private readonly medallionMat: THREE.MeshStandardMaterial;
  private readonly yellowCurbMat: THREE.MeshStandardMaterial;
  private readonly blackCurbMat: THREE.MeshStandardMaterial;
  private readonly footpathMat: THREE.MeshStandardMaterial;
  private readonly joggingTrackMat: THREE.MeshStandardMaterial;
  private readonly hedgeMat: THREE.MeshStandardMaterial;
  private readonly binBodyMat: THREE.MeshStandardMaterial;
  private readonly binAccentMat: THREE.MeshStandardMaterial;
  private readonly lanternGlowMat: THREE.MeshStandardMaterial;

  constructor(physics: PhysicsWorld) {
    this.physics = physics;

    const stoneTex = this.createStoneMasonryTextures();
    this.stoneWallMat = new THREE.MeshStandardMaterial({
      map: stoneTex.diffuse,
      normalMap: stoneTex.normal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.88,
      metalness: 0.04,
    });
    this.pillarStoneMat = new THREE.MeshStandardMaterial({
      map: stoneTex.pillarDiffuse,
      normalMap: stoneTex.normal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.84,
      metalness: 0.05,
    });
    this.stoneCapMat = new THREE.MeshStandardMaterial({
      color: 0xdcccbd,
      roughness: 0.74,
      metalness: 0.04,
    });

    this.charcoalMetalMat = new THREE.MeshStandardMaterial({
      color: 0x252a30,
      roughness: 0.42,
      metalness: 0.78,
    });

    const floralTex = this.createOrnamentalFloralTexture();
    this.floralPanelMat = new THREE.MeshStandardMaterial({
      map: floralTex,
      color: 0xffffff,
      roughness: 0.44,
      metalness: 0.76,
      alphaTest: 0.46,
      side: THREE.DoubleSide,
      shadowSide: THREE.DoubleSide,
    });

    const medallionTex = this.createMedallionTexture();
    this.medallionMat = new THREE.MeshStandardMaterial({
      map: medallionTex,
      color: 0xffffff,
      roughness: 0.4,
      metalness: 0.68,
    });

    this.yellowCurbMat = new THREE.MeshStandardMaterial({
      color: 0xf4b41a,
      roughness: 0.78,
      metalness: 0.04,
    });
    this.blackCurbMat = new THREE.MeshStandardMaterial({
      color: 0x1b1f24,
      roughness: 0.82,
      metalness: 0.04,
    });

    this.footpathMat = new THREE.MeshStandardMaterial({
      map: this.createFootpathPaverTexture(),
      roughness: 0.86,
      metalness: 0.03,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.joggingTrackMat = new THREE.MeshStandardMaterial({
      map: this.createJoggingTrackTexture(),
      roughness: 0.88,
      metalness: 0.02,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });

    this.hedgeMat = new THREE.MeshStandardMaterial({
      color: 0x2f6b2e,
      roughness: 0.92,
      metalness: 0.02,
    });
    this.binBodyMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.52, metalness: 0.45 });
    this.binAccentMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, roughness: 0.48, metalness: 0.25 });
    this.lanternGlowMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 0.85,
      roughness: 0.3,
    });
  }

  // ==================== PROCEDURAL ORNAMENTAL & MASONRY TEXTURES ====================

  /**
   * Generates a crisp laser-cut ornamental dark-charcoal metal panel alpha+color texture
   * matching the floral, starburst & botanical leaf silhouette from the reference photo.
   */
  private createOrnamentalFloralTexture(): THREE.CanvasTexture {
    const w = 512;
    const h = 256;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, w, h);

    const drawFloralCell = (cx: number, cy: number, rx: number, ry: number) => {
      ctx.save();
      ctx.translate(cx, cy);

      // Subtle metallic satin charcoal stroke/fill palette
      const grad = ctx.createLinearGradient(0, -ry, 0, ry);
      grad.addColorStop(0, '#3a4048');
      grad.addColorStop(0.5, '#262b31');
      grad.addColorStop(1, '#1a1e24');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#292e36';

      // Bold diamond trellis ribs connecting center rosette to corners & mid-edges
      ctx.lineWidth = 9.5;
      ctx.beginPath();
      ctx.moveTo(0, -ry);
      ctx.lineTo(rx, 0);
      ctx.lineTo(0, ry);
      ctx.lineTo(-rx, 0);
      ctx.closePath();
      ctx.stroke();

      // Secondary inner diamond & interlaced S-scroll botanical stems
      ctx.lineWidth = 7.5;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(sx * 14, sy * 10);
          ctx.bezierCurveTo(sx * rx * 0.42, sy * ry * 0.06, sx * rx * 0.50, sy * ry * 0.65, sx * rx * 0.94, sy * ry * 0.94);
          ctx.stroke();

          ctx.beginPath();
          ctx.moveTo(sx * rx * 0.08, sy * ry * 0.46);
          ctx.quadraticCurveTo(sx * rx * 0.54, sy * ry * 0.48, sx * rx * 0.88, sy * ry * 0.14);
          ctx.stroke();

          // Rich 4-leaf botanical cluster + corner petal accent
          ctx.save();
          ctx.translate(sx * rx * 0.56, sy * ry * 0.56);
          for (let p = 0; p < 4; p++) {
            const ang = (p * Math.PI) / 2 + Math.PI / 4;
            ctx.save();
            ctx.rotate(ang);
            ctx.beginPath();
            ctx.ellipse(10, 0, 12.5, 5.4, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
          ctx.restore();
        }
      }

      // Vertical & horizontal structural scrollwork bars
      ctx.lineWidth = 8.5;
      ctx.beginPath();
      ctx.moveTo(0, -ry);
      ctx.lineTo(0, ry);
      ctx.moveTo(-rx, 0);
      ctx.lineTo(rx, 0);
      ctx.stroke();

      // Outer scalloped botanical ring around central starburst medallion
      ctx.lineWidth = 7.5;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * 0.48, ry * 0.48, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Central 12-petal floral starburst rosette (bold centerpiece matching reference photo)
      ctx.beginPath();
      const petals = 12;
      for (let i = 0; i < petals * 2; i++) {
        const ang = (i * Math.PI) / petals;
        const rOuter = i % 2 === 0 ? Math.min(rx, ry) * 0.40 : Math.min(rx, ry) * 0.21;
        const px = Math.cos(ang) * rOuter;
        const py = Math.sin(ang) * rOuter;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();

      // Outer pointed botanical leaf tips radiating around centerpiece
      for (let k = 0; k < 8; k++) {
        const ang = (k * Math.PI) / 4;
        ctx.save();
        ctx.rotate(ang);
        ctx.beginPath();
        ctx.moveTo(Math.min(rx, ry) * 0.42, 0);
        ctx.quadraticCurveTo(Math.min(rx, ry) * 0.65, -9, Math.min(rx, ry) * 0.84, 0);
        ctx.quadraticCurveTo(Math.min(rx, ry) * 0.65, 9, Math.min(rx, ry) * 0.42, 0);
        ctx.fill();
        ctx.restore();
      }

      ctx.restore();
    };

    // Draw outer charcoal metal border frame around full panel
    ctx.fillStyle = '#252a30';
    ctx.fillRect(0, 0, w, 14);
    ctx.fillRect(0, h - 14, w, 14);
    ctx.fillRect(0, 0, 12, h);
    ctx.fillRect(w - 12, 0, 12, h);
    ctx.fillRect(w / 2 - 5, 0, 10, h);

    // Two seamless symmetrical ornamental floral medallions per panel bay (matching 2-square composition)
    drawFloralCell(w * 0.25, h * 0.5, 118, 112);
    drawFloralCell(w * 0.75, h * 0.5, 118, 112);

    // Highlight edge catchlight along top rail and rosette highlights
    ctx.fillStyle = 'rgba(210, 222, 236, 0.22)';
    ctx.fillRect(0, 2, w, 3);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  }

  private createMedallionTexture(): THREE.CanvasTexture {
    const s = 128;
    const canvas = document.createElement('canvas');
    canvas.width = s;
    canvas.height = s;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#332d29';
    ctx.fillRect(0, 0, s, s);
    ctx.strokeStyle = '#c89b6e';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(64, 64, 52, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#b98352';
    for (let i = 0; i < 8; i++) {
      ctx.save();
      ctx.translate(64, 64);
      ctx.rotate((i * Math.PI) / 4);
      ctx.beginPath();
      ctx.ellipse(24, 0, 14, 6.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = '#d8b084';
    ctx.beginPath();
    ctx.arc(64, 64, 11, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  /**
   * Generates warm pinkish-brown natural split-stone masonry texture + height-derived normal map
   * for the raised foundation base wall and supporting pillars.
   */
  private createStoneMasonryTextures(): {
    diffuse: THREE.CanvasTexture;
    pillarDiffuse: THREE.CanvasTexture;
    normal: THREE.CanvasTexture;
  } {
    const size = 256;
    const cDiff = document.createElement('canvas');
    cDiff.width = size;
    cDiff.height = size;
    const ctx = cDiff.getContext('2d')!;

    const cHeight = document.createElement('canvas');
    cHeight.width = size;
    cHeight.height = size;
    const hCtx = cHeight.getContext('2d')!;

    // Warm mortar base
    ctx.fillStyle = '#79594b';
    ctx.fillRect(0, 0, size, size);
    hCtx.fillStyle = '#404040';
    hCtx.fillRect(0, 0, size, size);

    const palette = ['#b7826b', '#a8725b', '#c6957c', '#986653', '#bf8c74', '#cfb09a'];
    let seed = 4219;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const rows = 5;
    const rowH = size / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * rowH;
      let x = (r % 2) * -28;
      while (x < size) {
        const bw = 44 + Math.floor(rnd() * 34);
        const gap = 4;
        ctx.fillStyle = palette[Math.floor(rnd() * palette.length)];
        ctx.fillRect(x + gap * 0.5, y + gap * 0.5, bw - gap, rowH - gap);

        // Chiseled highlight top & darker bevel bottom
        ctx.fillStyle = 'rgba(255, 232, 214, 0.18)';
        ctx.fillRect(x + gap * 0.5, y + gap * 0.5, bw - gap, 4);
        ctx.fillStyle = 'rgba(54, 34, 24, 0.22)';
        ctx.fillRect(x + gap * 0.5, y + rowH - 5, bw - gap, 3.5);

        const lum = Math.round(165 + rnd() * 65);
        hCtx.fillStyle = `rgb(${lum},${lum},${lum})`;
        hCtx.fillRect(x + gap * 0.5, y + gap * 0.5, bw - gap, rowH - gap);
        x += bw;
      }
    }

    // Fine natural sandstone speckle
    for (let i = 0; i < 1600; i++) {
      const px = Math.floor(rnd() * size);
      const py = Math.floor(rnd() * size);
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(255,240,225,0.12)' : 'rgba(48,30,22,0.14)';
      ctx.fillRect(px, py, 2, 2);
    }

    const diffuse = new THREE.CanvasTexture(cDiff);
    diffuse.colorSpace = THREE.SRGBColorSpace;
    diffuse.wrapS = diffuse.wrapT = THREE.RepeatWrapping;
    diffuse.repeat.set(2, 1);

    const pillarDiffuse = new THREE.CanvasTexture(cDiff);
    pillarDiffuse.colorSpace = THREE.SRGBColorSpace;
    pillarDiffuse.wrapS = pillarDiffuse.wrapT = THREE.RepeatWrapping;
    pillarDiffuse.repeat.set(1, 2);

    // Derive simple tangent normal map from heightmap
    const hImg = hCtx.getImageData(0, 0, size, size).data;
    const cNorm = document.createElement('canvas');
    cNorm.width = size;
    cNorm.height = size;
    const nCtx = cNorm.getContext('2d')!;
    const nImg = nCtx.createImageData(size, size);
    const sampleH = (xx: number, yy: number) => {
      const wx = ((xx % size) + size) % size;
      const wy = ((yy % size) + size) % size;
      return hImg[(wy * size + wx) * 4] / 255;
    };
    for (let py = 0; py < size; py++) {
      for (let px = 0; px < size; px++) {
        const dx = (sampleH(px + 1, py) - sampleH(px - 1, py)) * 2.2;
        const dy = (sampleH(px, py + 1) - sampleH(px, py - 1)) * 2.2;
        const len = Math.hypot(-dx, -dy, 1);
        const idx = (py * size + px) * 4;
        nImg.data[idx] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
        nImg.data[idx + 1] = Math.round(((-dy / len) * 0.5 + 0.5) * 255);
        nImg.data[idx + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
        nImg.data[idx + 3] = 255;
      }
    }
    nCtx.putImageData(nImg, 0, 0);

    const normal = new THREE.CanvasTexture(cNorm);
    normal.wrapS = normal.wrapT = THREE.RepeatWrapping;
    normal.repeat.set(2, 1);
    return { diffuse, pillarDiffuse, normal };
  }

  private createFootpathPaverTexture(): THREE.CanvasTexture {
    const s = 256;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#cfc3b4';
    ctx.fillRect(0, 0, s, s);
    const cols = ['#d8cdbf', '#c9bcb0', '#ded3c6', '#c1b4a6'];
    let seed = 9182;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
    const step = 32;
    for (let y = 0; y < s; y += step) {
      for (let x = 0; x < s; x += step) {
        ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
        ctx.fillRect(x + 1, y + 1, step - 2, step - 2);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  private createJoggingTrackTexture(): THREE.CanvasTexture {
    const s = 256;
    const c = document.createElement('canvas');
    c.width = s;
    c.height = s;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#c88462';
    ctx.fillRect(0, 0, s, s);
    let seed = 3311;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 4294967296);
    for (let i = 0; i < 1800; i++) {
      ctx.fillStyle = rnd() > 0.5 ? 'rgba(244,208,185,0.22)' : 'rgba(98,48,30,0.18)';
      ctx.fillRect(Math.floor(rnd() * s), Math.floor(rnd() * s), 3, 2);
    }
    ctx.fillStyle = 'rgba(255,244,228,0.35)';
    ctx.fillRect(0, 4, s, 4);
    ctx.fillRect(0, s - 8, s, 4);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  // ==================== BUILD RACE COURSE PERIMETER, CURBS & INTERIOR ====================

  public buildForChunk(
    chunk: OsmChunk,
    roads: RoadData[],
    buildings: BuildingData[],
    clearance: RoadClearance,
    _buildingsGroup: THREE.Group,
    minorGroup: THREE.Group,
    detailGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): RaceCourseBuildOutput {
    const out: RaceCourseBuildOutput = {
      lamps: [],
      neemTrees: [],
      gulmoharTrees: [],
      benches: [],
      fenceSegments: [],
    };

    const key = chunk.meta.district;
    if (!RACE_COURSE_CHUNKS.has(key)) return out;

    const rcAreas = chunk.areas.filter((a) => isRaceCourseParkArea(a));
    if (rcAreas.length === 0) return out;

    // 1. Collect all mapped park gates & main entrances (where OSM footpaths meet park perimeters + main portals)
    const footpaths = roads.filter(
      (r) => r.highway === 'pedestrian' || r.highway === 'footway' || r.highway === 'path'
    );
    const gates = this.collectPublicGates(rcAreas, footpaths, key);

    // 2. Collect non-overlapping boundary edges across all Race Course park polygons + verified East boulevard link
    const rawEdges = this.extractPerimeterEdges(chunk, rcAreas, footpaths, clearance, gates);
    const placedSegments = this.splitEdgesAroundGatesAndRoads(rawEdges, gates, clearance);

    // 3. Emit InstancedMesh decorative metal fencing + stone foundation + pillars + colliders
    this.buildModularFenceGeometry(
      key,
      placedSegments,
      gates,
      minorGroup,
      detailGroup,
      farGroup,
      bodies,
      out
    );

    // 4. Build Race Course roadside alternating yellow/black curbs, paved footpaths, mature trees, lamps & waste bins
    this.buildRoadsideCurbsAndPromenade(
      roads,
      rcAreas,
      buildings,
      clearance,
      minorGroup,
      detailGroup,
      out
    );

    // 5. Upgrade internal Race Course walking & jogging paths with bordered track paving, hedges & benches
    this.buildInteriorPathsAndGardens(
      footpaths,
      rcAreas,
      buildings,
      minorGroup,
      detailGroup,
      out
    );

    return out;
  }

  private collectPublicGates(areas: AreaData[], footpaths: RoadData[], chunkKey: string): GateOpening[] {
    const gates: GateOpening[] = [];
    const pushGate = (x: number, z: number, radius: number, major = false) => {
      for (const g of gates) {
        if (Math.hypot(g.x - x, g.z - z) < 11) return;
      }
      gates.push({ x, z, radius, major });
    };

    // Main recognized Race Course entrances along c_-1_-1 and c_-1_-2 (aligned with clear building gaps)
    if (chunkKey === 'c_-1_-1') {
      pushGate(-47.5, -432, 4.2, true); // East Main Monument Entrance facing Race Course Ring Rd (clear of -421..-376 kiosks)
      pushGate(-46, -505, 3.4, false); // Race Course Park mid-east walk gate
      pushGate(-28, -756, 3.6, true); // Nehru Udhyan East Gate
      pushGate(-26, -692, 3.2, false); // Nehru Udhyan promenade gate
      pushGate(-240, -256, 3.8, true); // Raiya Road South Gate
      pushGate(-325, -278, 3.4, false); // Bal Bhavan South Gate
      pushGate(-512, -362, 3.6, true); // Bal Bhavan West Race Course Circle Gate
      pushGate(-312, -574, 3.6, false); // Scindia Cricket Ground North Entrance
      pushGate(-224, -686, 3.4, false); // Cricket Ground East Approach
    } else if (chunkKey === 'c_-1_-2') {
      pushGate(-182, -1248, 4.2, true); // Race Course Ground North Ring Road Gate
      pushGate(-37, -1105, 3.8, true); // Race Course Ground East Ring Road Gate
      pushGate(-340, -1128, 3.4, false); // North-West Corner Gate
    }

    // Automatically detect every crossing between OSM pedestrian paths and any Race Course park boundary
    for (const area of areas) {
      if (area.ring.length < 3) continue;
      for (let i = 0; i < area.ring.length; i++) {
        const [ax, az] = area.ring[i];
        const [bx, bz] = area.ring[(i + 1) % area.ring.length];
        for (const fp of footpaths) {
          for (let j = 0; j < fp.points.length - 1; j++) {
            const [cx, cz] = fp.points[j];
            const [dx, dz] = fp.points[j + 1];
            const hit = this.intersectSegments(ax, az, bx, bz, cx, cz, dx, dz);
            if (hit) {
              pushGate(hit[0], hit[1], 2.8, false);
            }
          }
        }
      }
    }
    return gates;
  }

  private extractPerimeterEdges(
    chunk: OsmChunk,
    rcAreas: AreaData[],
    footpaths: RoadData[],
    clearance: RoadClearance,
    gates: GateOpening[]
  ): { ax: number; az: number; bx: number; bz: number }[] {
    const edges: { ax: number; az: number; bx: number; bz: number }[] = [];

    // Helper: checks if an edge midpoint lies deeply inside ANOTHER Race Course park polygon,
    // while always preserving Bal Bhavan (south Raiya Rd boundary) and Cricket Ground oval edges.
    const isHiddenInternalOverlap = (mx: number, mz: number, ownerId: number): boolean => {
      if (ownerId === 1009993622 || ownerId === 491530492) return false;
      for (const other of rcAreas) {
        if (other.id === ownerId || other.ring.length < 3) continue;
        if (this.pointInPolygon(mx, mz, other.ring)) {
          return true;
        }
      }
      return false;
    };

    const nearExistingEdge = (ax: number, az: number, bx: number, bz: number): boolean => {
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      for (const e of edges) {
        const d = this.pointToSegmentDist(mx, mz, e.ax, e.az, e.bx, e.bz);
        if (d < 3.4) return true;
      }
      return false;
    };

    for (const area of rcAreas) {
      if (area.ring.length < 3) continue;
      for (let i = 0; i < area.ring.length; i++) {
        const [ax, az] = area.ring[i];
        const [bx, bz] = area.ring[(i + 1) % area.ring.length];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 3.5) continue;
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        if (isHiddenInternalOverlap(mx, mz, area.id)) continue;
        if (nearExistingEdge(ax, az, bx, bz)) continue;
        edges.push({ ax, az, bx, bz });
      }
    }

    // Verified road-facing boulevard gap bridge in c_-1_-1 along East Race Course Ring Road
    // connecting Nehru Udhyan north corner (-34, -884) smoothly north to chunk edge (-28, -996)
    // parallel to roadway 374242261's park-facing west edge.
    if (chunk.meta.district === 'c_-1_-1') {
      const bridgePts: [number, number][] = [
        [-34, -884],
        [-31, -935],
        [-29, -974],
      ];
      for (let i = 0; i < bridgePts.length - 1; i++) {
        const [ax, az] = bridgePts[i];
        const [bx, bz] = bridgePts[i + 1];
        if (!clearance.overlapsRoad((ax + bx) * 0.5, (az + bz) * 0.5, 1.5)) {
          edges.push({ ax, az, bx, bz });
        }
      }
      // Guarantee pedestrian gate openings if any footway crosses bridge
      for (const fp of footpaths) {
        for (let j = 0; j < fp.points.length - 1; j++) {
          const hit = this.intersectSegments(-34, -884, -29, -974, fp.points[j][0], fp.points[j][1], fp.points[j + 1][0], fp.points[j + 1][1]);
          if (hit) gates.push({ x: hit[0], z: hit[1], radius: 2.8, major: false });
        }
      }
    }

    return edges;
  }

  private splitEdgesAroundGatesAndRoads(
    edges: { ax: number; az: number; bx: number; bz: number }[],
    gates: GateOpening[],
    clearance: RoadClearance
  ): PlacedSegment[] {
    const result: PlacedSegment[] = [];
    const STEP = 1.6; // fine sampling for accurate road & gate cutouts on curved/long edges

    for (const edge of edges) {
      const dx = edge.bx - edge.ax;
      const dz = edge.bz - edge.az;
      const totalLen = Math.hypot(dx, dz);
      if (totalLen < 2.2) continue;

      const ux = dx / totalLen;
      const uz = dz / totalLen;
      const steps = Math.max(2, Math.ceil(totalLen / STEP));
      const dt = 1 / steps;

      let runStartT: number | null = null;

      for (let s = 0; s <= steps; s++) {
        const isEnd = s === steps;
        const tMid = (s + 0.5) * dt;
        let blocked = isEnd;
        if (!isEnd) {
          const sx = edge.ax + dx * tMid;
          const sz = edge.az + dz * tMid;
          if (clearance.overlapsRoad(sx, sz, 2.0)) {
            blocked = true;
          } else {
            for (const g of gates) {
              if (Math.hypot(sx - g.x, sz - g.z) < g.radius) {
                blocked = true;
                break;
              }
            }
          }
        }

        if (!blocked && runStartT === null) {
          runStartT = s * dt;
        } else if (blocked && runStartT !== null) {
          const runEndT = Math.min(1, s * dt);
          const ax = edge.ax + dx * runStartT;
          const az = edge.az + dz * runStartT;
          const bx = edge.ax + dx * runEndT;
          const bz = edge.az + dz * runEndT;
          const len = Math.hypot(bx - ax, bz - az);
          if (len >= 2.1) {
            result.push({
              ax,
              az,
              bx,
              bz,
              len,
              yaw: Math.atan2(ux, uz),
            });
          }
          runStartT = null;
        }
      }
    }
    return result;
  }

  private buildModularFenceGeometry(
    chunkKey: string,
    segments: PlacedSegment[],
    gates: GateOpening[],
    minorGroup: THREE.Group,
    detailGroup: THREE.Group,
    farGroup: THREE.Group,
    bodies: CANNON.Body[],
    out: RaceCourseBuildOutput
  ): void {
    if (segments.length === 0) return;

    const PANEL_SPAN = 3.0;
    const baseTransforms: { x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number }[] = [];
    const capTransforms: { x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number }[] = [];
    const railTransforms: { x: number; y: number; z: number; sx: number; sy: number; sz: number; yaw: number }[] = [];
    const panelTransforms: { x: number; z: number; span: number; yaw: number }[] = [];
    const postTransforms: { x: number; z: number; yaw: number }[] = [];
    const pillarTransforms: { x: number; z: number; h: number; yaw: number; hasMedallion: boolean }[] = [];
    const farWallTransforms: { x: number; z: number; len: number; yaw: number }[] = [];

    const pillarSeen = new Set<string>();
    const addPillar = (x: number, z: number, h: number, yaw: number, hasMedallion: boolean) => {
      const pk = `${Math.round(x * 1.4)},${Math.round(z * 1.4)}`;
      if (pillarSeen.has(pk)) return;
      pillarSeen.add(pk);
      pillarTransforms.push({ x, z, h, yaw, hasMedallion });
    };

    for (const seg of segments) {
      const mx = (seg.ax + seg.bx) * 0.5;
      const mz = (seg.az + seg.bz) * 0.5;

      // 1. Pinkish-brown stone foundation base (y: 0 -> 0.56m) + overhanging coping ledge (y: 0.56 -> 0.65m)
      baseTransforms.push({ x: mx, y: 0.28, z: mz, sx: 0.36, sy: 0.56, sz: seg.len, yaw: seg.yaw });
      capTransforms.push({ x: mx, y: 0.605, z: mz, sx: 0.48, sy: 0.09, sz: seg.len + 0.08, yaw: seg.yaw });

      // Top & bottom metallic structural rails running continuously along the fence run
      railTransforms.push({ x: mx, y: 0.70, z: mz, sx: 0.075, sy: 0.06, sz: seg.len, yaw: seg.yaw });
      railTransforms.push({ x: mx, y: 1.56, z: mz, sx: 0.075, sy: 0.06, sz: seg.len, yaw: seg.yaw });
      farWallTransforms.push({ x: mx, z: mz, len: seg.len, yaw: seg.yaw });

      // Physics collider preventing players/vehicles passing through solid fence while keeping gates clear
      const col = this.physics.addStaticBox(mx, 0.85, mz, 0.24, 0.9, seg.len * 0.5, seg.yaw);
      bodies.push(col);
      out.fenceSegments.push({
        ax: seg.ax,
        az: seg.az,
        bx: seg.bx,
        bz: seg.bz,
        halfThick: 0.26,
        chunkKey,
      });

      // Subdivide run cleanly into ~3.0m decorative metal bays + pillars every 3 bays & ends
      const bays = Math.max(1, Math.round(seg.len / PANEL_SPAN));
      const bayLen = seg.len / bays;
      const dx = seg.bx - seg.ax;
      const dz = seg.bz - seg.az;

      for (let b = 0; b <= bays; b++) {
        const t = b / bays;
        const px = seg.ax + dx * t;
        const pz = seg.az + dz * t;
        const nearGate = gates.some((g) => Math.hypot(px - g.x, pz - g.z) < g.radius + 1.2);
        const isStonePillar = b === 0 || b === bays || b % 3 === 0;

        if (isStonePillar) {
          addPillar(px, pz, nearGate ? 1.98 : 1.70, seg.yaw, true);
        } else {
          postTransforms.push({ x: px, z: pz, yaw: seg.yaw });
        }

        if (b < bays) {
          const mt = (b + 0.5) / bays;
          panelTransforms.push({
            x: seg.ax + dx * mt,
            z: seg.az + dz * mt,
            span: Math.max(0.8, bayLen - 0.14),
            yaw: seg.yaw,
          });
        }
      }
    }

    // Add tall gate pier lanterns at major Race Course entrances
    for (const g of gates) {
      if (!g.major) continue;
      out.lamps.push({ pos: new THREE.Vector3(g.x, 0, g.z), yaw: 0 });
    }

    const dummy = new THREE.Object3D();

    // --- Minor LOD (LOD 0 & LOD 1): Stone plinth, coping sill, pillars, caps & structural metal rails ---
    if (baseTransforms.length > 0) {
      const bGeo = new THREE.BoxGeometry(1, 1, 1);
      const bInst = new THREE.InstancedMesh(bGeo, this.stoneWallMat, baseTransforms.length);
      bInst.castShadow = true;
      bInst.receiveShadow = true;
      baseTransforms.forEach((t, i) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.yaw, 0);
        dummy.scale.set(t.sx, t.sy, t.sz);
        dummy.updateMatrix();
        bInst.setMatrixAt(i, dummy.matrix);
      });
      minorGroup.add(bInst);

      const cGeo = new THREE.BoxGeometry(1, 1, 1);
      const cInst = new THREE.InstancedMesh(cGeo, this.stoneCapMat, capTransforms.length);
      cInst.receiveShadow = true;
      cInst.castShadow = true;
      capTransforms.forEach((t, i) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.yaw, 0);
        dummy.scale.set(t.sx, t.sy, t.sz);
        dummy.updateMatrix();
        cInst.setMatrixAt(i, dummy.matrix);
      });
      minorGroup.add(cInst);
    }

    if (railTransforms.length > 0) {
      const rGeo = new THREE.BoxGeometry(1, 1, 1);
      const rInst = new THREE.InstancedMesh(rGeo, this.charcoalMetalMat, railTransforms.length);
      rInst.castShadow = true;
      railTransforms.forEach((t, i) => {
        dummy.position.set(t.x, t.y, t.z);
        dummy.rotation.set(0, t.yaw, 0);
        dummy.scale.set(t.sx, t.sy, t.sz);
        dummy.updateMatrix();
        rInst.setMatrixAt(i, dummy.matrix);
      });
      minorGroup.add(rInst);
    }

    if (pillarTransforms.length > 0) {
      const pGeo = new THREE.BoxGeometry(0.52, 1, 0.52);
      const pInst = new THREE.InstancedMesh(pGeo, this.pillarStoneMat, pillarTransforms.length);
      pInst.castShadow = true;
      pInst.receiveShadow = true;

      const capGeo = new THREE.BoxGeometry(0.64, 0.11, 0.64);
      const capInst = new THREE.InstancedMesh(capGeo, this.stoneCapMat, pillarTransforms.length);
      capInst.castShadow = true;
      capInst.receiveShadow = true;

      const medGeo = new THREE.CylinderGeometry(0.14, 0.14, 0.04, 16);
      medGeo.rotateZ(Math.PI / 2);
      const medInst = new THREE.InstancedMesh(medGeo, this.medallionMat, pillarTransforms.length * 2);

      pillarTransforms.forEach((p, i) => {
        dummy.position.set(p.x, p.h * 0.5, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, p.h, 1);
        dummy.updateMatrix();
        pInst.setMatrixAt(i, dummy.matrix);

        dummy.position.set(p.x, p.h + 0.055, p.z);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        capInst.setMatrixAt(i, dummy.matrix);

        // Front and rear circular pillar medallions aligned perpendicular to the fence run
        const nx = Math.cos(p.yaw);
        const nz = -Math.sin(p.yaw);
        for (const side of [-1, 1]) {
          dummy.position.set(p.x + nx * 0.275 * side, Math.min(p.h - 0.34, 1.32), p.z + nz * 0.275 * side);
          dummy.rotation.set(0, p.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          medInst.setMatrixAt(i * 2 + (side === 1 ? 0 : 1), dummy.matrix);
        }
      });
      minorGroup.add(pInst, capInst);
      detailGroup.add(medInst);
    }

    // --- Close & Mid LOD (LOD 0 & LOD 1): Floral/leaf laser-cut ornamental panels ---
    if (panelTransforms.length > 0) {
      // Oriented along local Z (thickness along X), DoubleSide alpha cutout casts floral shadows on stone sill
      const panelGeo = new THREE.PlaneGeometry(1, 0.88);
      panelGeo.rotateY(Math.PI / 2);
      const panelInst = new THREE.InstancedMesh(panelGeo, this.floralPanelMat, panelTransforms.length);
      panelInst.castShadow = true;
      panelInst.receiveShadow = true;
      panelTransforms.forEach((p, i) => {
        dummy.position.set(p.x, 1.13, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, 1, p.span);
        dummy.updateMatrix();
        panelInst.setMatrixAt(i, dummy.matrix);
      });
      minorGroup.add(panelInst);
    }

    if (postTransforms.length > 0) {
      const mGeo = new THREE.BoxGeometry(0.07, 1.02, 0.07);
      const mInst = new THREE.InstancedMesh(mGeo, this.charcoalMetalMat, postTransforms.length);
      mInst.castShadow = true;
      postTransforms.forEach((p, i) => {
        dummy.position.set(p.x, 1.15, p.z);
        dummy.rotation.set(0, p.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mInst.setMatrixAt(i, dummy.matrix);
      });
      detailGroup.add(mInst);
    }

    // --- Far LOD (LOD 2): Lightweight single simplified masonry wall bar ---
    if (farWallTransforms.length > 0) {
      const fGeo = new THREE.BoxGeometry(0.4, 1.35, 1);
      const fInst = new THREE.InstancedMesh(fGeo, this.stoneWallMat, farWallTransforms.length);
      farWallTransforms.forEach((f, i) => {
        dummy.position.set(f.x, 0.675, f.z);
        dummy.rotation.set(0, f.yaw, 0);
        dummy.scale.set(1, 1, f.len);
        dummy.updateMatrix();
        fInst.setMatrixAt(i, dummy.matrix);
      });
      farGroup.add(fInst);
    }
  }

  // ==================== ROADSIDE CURBS (YELLOW/BLACK), PROMENADE, TREES & BINS ====================

  private buildRoadsideCurbsAndPromenade(
    roads: RoadData[],
    rcAreas: AreaData[],
    buildings: BuildingData[],
    clearance: RoadClearance,
    minorGroup: THREE.Group,
    detailGroup: THREE.Group,
    out: RaceCourseBuildOutput
  ): void {
    const curbs: { x: number; z: number; yaw: number; yellow: boolean }[] = [];
    const bins: { x: number; z: number; yaw: number }[] = [];
    const lampSet = new Set<string>();

    const CURB_STEP = 0.86;
    const isNearRaceCourseRoad = (road: RoadData): boolean => {
      if (road.bridge || road.elevations) return false;
      if (road.highway === 'footway' || road.highway === 'path' || road.highway === 'pedestrian' || road.highway === 'cycleway') {
        return false;
      }
      const nm = road.name ?? '';
      if (/race course/i.test(nm)) return true;
      // Include Raiya Road segment directly fronting southern Race Course Park / Bal Bhavan
      if (/raiya/i.test(nm) && road.points.some(([px, pz]) => px > -525 && px < -35 && pz > -295 && pz < -210)) {
        return true;
      }
      return false;
    };

    for (const road of roads) {
      if (!isNearRaceCourseRoad(road)) continue;
      const halfW = road.width * 0.5;
      let binAccum = 14;
      let treeAccum = 5;

      for (let i = 0; i < road.points.length - 1; i++) {
        const [x1, z1] = road.points[i];
        const [x2, z2] = road.points[i + 1];
        if (!isInsideRaceCourseComplex((x1 + x2) * 0.5, (z1 + z2) * 0.5)) continue;
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 1.2) continue;

        const ux = dx / len;
        const uz = dz / len;
        const nx = -uz;
        const nz = ux;
        const yaw = Math.atan2(ux, uz);

        // Alternating yellow and black curbs along BOTH outer sidewalk edges of Race Course roads
        for (const side of [-1, 1]) {
          const offset = (halfW + 0.14) * side;
          const spans = clearance.intervals(
            road,
            [x1 + nx * offset, z1 + nz * offset],
            [x2 + nx * offset, z2 + nz * offset],
            0.35
          );
          for (const [s0, s1] of spans) {
            const subLen = (s1 - s0) * len;
            const nCurbs = Math.floor(subLen / CURB_STEP);
            for (let k = 0; k < nCurbs; k++) {
              const distAlong = s0 * len + (k + 0.5) * CURB_STEP;
              const cx = x1 + ux * distAlong + nx * offset;
              const cz = z1 + uz * distAlong + nz * offset;
              if (clearance.overlapsRoad(cx, cz, -0.25)) continue;
              curbs.push({ x: cx, z: cz, yaw, yellow: k % 2 === 0 });
            }
          }
        }

        // Promenade streetlights, mature trees behind fence, and public waste bins on sidewalks
        binAccum += len;
        treeAccum += len;
        if (binAccum >= 38) {
          binAccum = 0;
          const mx = (x1 + x2) * 0.5;
          const mz = (z1 + z2) * 0.5;
          for (const side of [-1, 1]) {
            const bx = mx + nx * (halfW + 1.55) * side;
            const bz = mz + nz * (halfW + 1.55) * side;
            if (!clearance.overlapsRoad(bx, bz, 0.8) && !this.overlapsAnyBuilding(bx, bz, buildings, 1.5)) {
              bins.push({ x: bx, z: bz, yaw: Math.atan2(-nx * side, -nz * side) });
              const lk = `${Math.round(bx / 18)},${Math.round(bz / 18)}`;
              if (!lampSet.has(lk)) {
                lampSet.add(lk);
                out.lamps.push({ pos: new THREE.Vector3(bx, 0, bz), yaw: Math.atan2(-nx * side, -nz * side) });
              }
              break;
            }
          }
        }

        if (treeAccum >= 11) {
          treeAccum = 0;
          const mx = (x1 + x2) * 0.5;
          const mz = (z1 + z2) * 0.5;
          for (const side of [-1, 1]) {
            const tx = mx + nx * (halfW + 3.6) * side;
            const tz = mz + nz * (halfW + 3.6) * side;
            if (
              rcAreas.some((a) => this.pointInPolygon(tx, tz, a.ring)) &&
              !clearance.overlapsRoad(tx, tz, 1.6) &&
              !this.overlapsAnyBuilding(tx, tz, buildings, 2.5)
            ) {
              if ((Math.round(tx + tz) & 3) === 0) out.gulmoharTrees.push(new THREE.Vector3(tx, 0, tz));
              else out.neemTrees.push(new THREE.Vector3(tx, 0, tz));
            }
          }
        }
      }
    }

    const dummy = new THREE.Object3D();
    if (curbs.length > 0) {
      const curbGeo = new THREE.BoxGeometry(0.24, 0.15, 0.82);
      const yellows = curbs.filter((c) => c.yellow);
      const blacks = curbs.filter((c) => !c.yellow);
      if (yellows.length > 0) {
        const yInst = new THREE.InstancedMesh(curbGeo, this.yellowCurbMat, yellows.length);
        yInst.receiveShadow = true;
        yellows.forEach((c, idx) => {
          dummy.position.set(c.x, 0.085, c.z);
          dummy.rotation.set(0, c.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          yInst.setMatrixAt(idx, dummy.matrix);
        });
        minorGroup.add(yInst);
      }
      if (blacks.length > 0) {
        const bInst = new THREE.InstancedMesh(curbGeo, this.blackCurbMat, blacks.length);
        bInst.receiveShadow = true;
        blacks.forEach((c, idx) => {
          dummy.position.set(c.x, 0.085, c.z);
          dummy.rotation.set(0, c.yaw, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          bInst.setMatrixAt(idx, dummy.matrix);
        });
        minorGroup.add(bInst);
      }
    }

    // Paved pedestrian promenade strip directly along road-facing Race Course corridors
    const walkStripGeos: THREE.BufferGeometry[] = [];
    for (const road of roads) {
      if (!isNearRaceCourseRoad(road)) continue;
      const halfW = road.width * 0.5;
      for (let i = 0; i < road.points.length - 1; i++) {
        const [x1, z1] = road.points[i];
        const [x2, z2] = road.points[i + 1];
        if (!isInsideRaceCourseComplex((x1 + x2) * 0.5, (z1 + z2) * 0.5)) continue;
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 1.5) continue;
        const ux = dx / len;
        const uz = dz / len;
        const nx = -uz;
        const nz = ux;
        for (const side of [-1, 1]) {
          const inner = (halfW + 0.22) * side;
          const outer = (halfW + 3.4) * side;
          const midOff = (inner + outer) * 0.5;
          const parkCheckX = (x1 + x2) * 0.5 + nx * (halfW + 4.5) * side;
          const parkCheckZ = (z1 + z2) * 0.5 + nz * (halfW + 4.5) * side;
          const nearPark = rcAreas.some((a) => this.pointInPolygon(parkCheckX, parkCheckZ, a.ring));
          if (!nearPark) continue;
          const spans = clearance.intervals(
            road,
            [x1 + nx * midOff, z1 + nz * midOff],
            [x2 + nx * midOff, z2 + nz * midOff],
            1.4
          );
          const v0 = Math.min(inner, outer);
          const v1 = Math.max(inner, outer);
          for (const [s0, s1] of spans) {
            const subLen = (s1 - s0) * len;
            if (subLen < 0.8) continue;
            const ax = x1 + dx * s0;
            const az = z1 + dz * s0;
            const bx = x1 + dx * s1;
            const bz = z1 + dz * s1;
            const pGeo = new THREE.BufferGeometry();
            pGeo.setAttribute(
              'position',
              new THREE.Float32BufferAttribute(
                [
                  ax + nx * v0, 0.095, az + nz * v0,
                  ax + nx * v1, 0.095, az + nz * v1,
                  bx + nx * v1, 0.095, bz + nz * v1,
                  bx + nx * v0, 0.095, bz + nz * v0,
                ],
                3
              )
            );
            pGeo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
            pGeo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, subLen / 4, 0, subLen / 4], 2));
            pGeo.setIndex([0, 1, 2, 0, 2, 3]);
            walkStripGeos.push(pGeo);
          }
        }
      }
    }
    if (walkStripGeos.length > 0) {
      const merged = mergeGeometries(walkStripGeos, false);
      walkStripGeos.forEach((g) => g.dispose());
      if (merged) {
        const m = new THREE.Mesh(merged, this.footpathMat);
        m.receiveShadow = true;
        minorGroup.add(m);
      }
    }

    if (bins.length > 0) {
      const binGeo = new THREE.CylinderGeometry(0.22, 0.19, 0.82, 10);
      const lidGeo = new THREE.CylinderGeometry(0.25, 0.25, 0.12, 10);
      const binInst = new THREE.InstancedMesh(binGeo, this.binBodyMat, bins.length);
      const lidInst = new THREE.InstancedMesh(lidGeo, this.binAccentMat, bins.length);
      binInst.castShadow = true;
      bins.forEach((b, idx) => {
        dummy.position.set(b.x, 0.44, b.z);
        dummy.rotation.set(0, b.yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        binInst.setMatrixAt(idx, dummy.matrix);

        dummy.position.set(b.x, 0.88, b.z);
        dummy.updateMatrix();
        lidInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(binInst, lidInst);
    }
  }

  // ==================== INTERIOR JOGGING PATHS, SHRUBS & BENCHES ====================

  private buildInteriorPathsAndGardens(
    footpaths: RoadData[],
    rcAreas: AreaData[],
    buildings: BuildingData[],
    minorGroup: THREE.Group,
    detailGroup: THREE.Group,
    out: RaceCourseBuildOutput
  ): void {
    const trackGeos: THREE.BufferGeometry[] = [];
    const hedges: { x: number; z: number; len: number; yaw: number }[] = [];

    for (const fp of footpaths) {
      if (fp.points.length < 2) continue;
      const inPark = fp.points.some(
        ([px, pz]) => isInsideRaceCourseComplex(px, pz) && rcAreas.some((a) => this.pointInPolygon(px, pz, a.ring))
      );
      if (!inPark) continue;

      const halfW = 1.65;
      const pos: number[] = [];
      const norm: number[] = [];
      const uvs: number[] = [];
      const idx: number[] = [];
      let vOff = 0;
      let uvDist = 0;

      for (let i = 0; i < fp.points.length - 1; i++) {
        const [x1, z1] = fp.points[i];
        const [x2, z2] = fp.points[i + 1];
        const dx = x2 - x1;
        const dz = z2 - z1;
        const len = Math.hypot(dx, dz);
        if (len < 0.6) continue;
        const ux = dx / len;
        const uz = dz / len;
        const nx = -uz;
        const nz = ux;
        const yaw = Math.atan2(ux, uz);

        pos.push(
          x1 - nx * halfW,
          0.055,
          z1 - nz * halfW,
          x1 + nx * halfW,
          0.055,
          z1 + nz * halfW,
          x2 + nx * halfW,
          0.055,
          z2 + nz * halfW,
          x2 - nx * halfW,
          0.055,
          z2 - nz * halfW
        );
        for (let k = 0; k < 4; k++) norm.push(0, 1, 0);
        const v0 = uvDist / 6;
        uvDist += len;
        const v1 = uvDist / 6;
        uvs.push(0, v0, 1, v0, 1, v1, 0, v1);
        idx.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
        vOff += 4;

        // Place low trimmed ornamental garden shrubs + benches every ~22m alongside interior tracks
        if (len >= 5) {
          const mx = (x1 + x2) * 0.5;
          const mz = (z1 + z2) * 0.5;
          const side = i % 2 === 0 ? 1 : -1;
          const bx = mx + nx * (halfW + 1.15) * side;
          const bz = mz + nz * (halfW + 1.15) * side;
          if (!this.overlapsAnyBuilding(bx, bz, buildings, 1.8) && rcAreas.some((a) => this.pointInPolygon(bx, bz, a.ring))) {
            if (i % 3 === 0) {
              out.benches.push({ x: bx, z: bz, rotY: Math.atan2(-nx * side, -nz * side) });
            } else {
              hedges.push({ x: bx, z: bz, len: Math.min(len * 0.65, 5.5), yaw });
            }
          }
        }
      }

      if (pos.length > 0) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        g.setIndex(idx);
        trackGeos.push(g);
      }
    }

    if (trackGeos.length > 0) {
      const merged = mergeGeometries(trackGeos, false);
      trackGeos.forEach((g) => g.dispose());
      if (merged) {
        const mesh = new THREE.Mesh(merged, this.joggingTrackMat);
        mesh.receiveShadow = true;
        minorGroup.add(mesh);
      }
    }

    if (hedges.length > 0) {
      const hGeo = new THREE.BoxGeometry(0.65, 0.52, 1);
      const hInst = new THREE.InstancedMesh(hGeo, this.hedgeMat, hedges.length);
      hInst.castShadow = true;
      hInst.receiveShadow = true;
      const dummy = new THREE.Object3D();
      hedges.forEach((h, idx) => {
        dummy.position.set(h.x, 0.26, h.z);
        dummy.rotation.set(0, h.yaw, 0);
        dummy.scale.set(1, 1, h.len);
        dummy.updateMatrix();
        hInst.setMatrixAt(idx, dummy.matrix);
      });
      detailGroup.add(hInst);
    }

    // Keep unused footpath material referenced gracefully if no extra strips emitted
    void this.footpathMat;
    void this.lanternGlowMat;
  }

  // ==================== GEOMETRY UTILITIES ====================

  private overlapsAnyBuilding(x: number, z: number, buildings: BuildingData[], margin: number): boolean {
    for (const b of buildings) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [bx, bz] of b.ring) {
        if (bx < minX) minX = bx;
        if (bx > maxX) maxX = bx;
        if (bz < minZ) minZ = bz;
        if (bz > maxZ) maxZ = bz;
      }
      if (x >= minX - margin && x <= maxX + margin && z >= minZ - margin && z <= maxZ + margin) {
        return true;
      }
    }
    return false;
  }

  private intersectSegments(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    x4: number,
    y4: number
  ): [number, number] | null {
    const den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
    if (Math.abs(den) < 1e-6) return null;
    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
    const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / den;
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
      return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
    }
    return null;
  }

  private pointToSegmentDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
    const dx = bx - ax;
    const dz = bz - az;
    const lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lenSq));
    return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
  }

  private pointInPolygon(x: number, z: number, ring: readonly (readonly [number, number])[]): boolean {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, zi] = ring[i];
      const [xj, zj] = ring[j];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi + 1e-12) + xi) {
        inside = !inside;
      }
    }
    return inside;
  }
}
