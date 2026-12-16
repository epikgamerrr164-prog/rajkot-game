import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type * as CANNON from 'cannon-es';
import type { AreaData, OsmChunk, RoadData } from '../types/world';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import type { RoadClearance } from './RoadClearance';

export interface InfraLampPlacement {
  pos: THREE.Vector3;
  yaw: number;
}

/**
 * Spatial exclusion zones for AI traffic and pedestrian spawns/routing:
 * - Old Airport airside runway & aircraft apron (north of terminal forecourt road)
 * - Active broad-gauge railway trackbed at Rajkot Junction (keeps AI inside valid road crossings)
 */
export function isRestrictedAirsideOrRailZone(x: number, z: number): boolean {
  // 1. Old Airport airside runway/apron (public Airport Road forecourt south at z > -1480 stays open)
  if (x >= -1455 && x <= -740 && z >= -1955 && z <= -1480) return true;
  // 2. Rajkot Junction dual broad-gauge track corridor (excludes road nodes inside trackbed)
  const sin = Math.sin(-0.22);
  const cos = Math.cos(-0.22);
  const dx = x - 1101;
  const dz = z + 1810;
  const lat = Math.abs(dx * (-cos) + dz * sin);
  const along = Math.abs(dx * sin + dz * cos);
  if (lat < 5.6 && along < 230) return true;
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
  private readonly guardrailSteelMat: THREE.MeshStandardMaterial;
  private readonly laneWhiteMat: THREE.MeshStandardMaterial;
  private readonly hazardYellowMat: THREE.MeshStandardMaterial;
  private readonly ironMat: THREE.MeshStandardMaterial;
  private readonly ballastMat: THREE.MeshStandardMaterial;
  private readonly runwayAsphaltMat: THREE.MeshStandardMaterial;
  private readonly aircraftWhiteMat: THREE.MeshStandardMaterial;
  private readonly aircraftAccentMat: THREE.MeshStandardMaterial;
  private readonly terminalGlassMat: THREE.MeshPhysicalMaterial;

  constructor(physics: PhysicsWorld) {
    this.physics = physics;
    this.curbLightMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.78 });
    this.curbDarkMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.82 });
    this.planterSoilMat = new THREE.MeshStandardMaterial({ color: 0x5c4738, roughness: 0.96 });
    this.shrubMat = new THREE.MeshStandardMaterial({ color: 0x2f7a3e, roughness: 0.86 });
    this.concreteJerseyMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.88 });
    this.guardrailSteelMat = new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.42, metalness: 0.72 });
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
    this.terminalGlassMat = new THREE.MeshPhysicalMaterial({
      color: 0x4b93bf,
      roughness: 0.16,
      metalness: 0.22,
      reflectivity: 0.8,
    });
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
    this.buildUnderpassInfra(roads, buildingsGroup, detailGroup, bodies);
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
    if (key === 'c_-2_-2' || key === 'c_-1_-2') {
      this.buildOldAirport(key, clearance, buildingsGroup, detailGroup, bodies);
    }
    if (key === 'c_1_-2') {
      this.buildRailwayCorridor(roads, buildingsGroup, detailGroup, bodies);
    }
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
      if (r.highway !== 'trunk' && r.highway !== 'primary') continue;

      if (r.oneway) {
        for (let i = 0; i < r.points.length - 1; i++) {
          const [ax, az] = r.points[i];
          const [bx, bz] = r.points[i + 1];
          const len = Math.hypot(bx - ax, bz - az);
          if (len < 10) continue;
          onewaySegs.push({
            id: r.id * 100 + i,
            ax,
            az,
            bx,
            bz,
            ux: (bx - ax) / len,
            uz: (bz - az) / len,
            len,
            mx: (ax + bx) * 0.5,
            mz: (az + bz) * 0.5,
            hw: r.highway,
          });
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
          if (nearJunction(cx, cz, 14)) continue;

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
      plantedMedians.push({ x: cx, z: cz, len: medLen, yaw, w: medW });
      bodies.push(this.physics.addStaticBox(cx, 0.25, cz, medW * 0.45, 0.25, medLen * 0.48, yaw));

      const nx = -a.uz;
      const nz = a.ux;
      const steps = Math.floor(medLen / 2.4);
      for (let k = 0; k < steps; k++) {
        const off = -medLen * 0.5 + (k + 0.5) * 2.4;
        const px = cx + a.ux * off;
        const pz = cz + a.uz * off;
        if (nearJunction(px, pz, 12)) continue;
        paintCurbs.push({ x: px + nx * (medW * 0.5), z: pz + nz * (medW * 0.5), yaw, dark: k % 2 === 0 });
        paintCurbs.push({ x: px - nx * (medW * 0.5), z: pz - nz * (medW * 0.5), yaw, dark: k % 2 === 0 });
        if (k % 3 === 1) shrubs.push({ x: px, z: pz, s: 0.8 + (k % 3) * 0.14 });
      }
      if (medLen >= 22) {
        lampPlacements.push({ pos: new THREE.Vector3(cx, 0, cz), yaw: yaw + Math.PI * 0.5 });
      }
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

  // ==================== 2. UNDERPASS RETAINING WALLS (OSM layer < 0) ====================
  private buildUnderpassInfra(
    roads: RoadData[],
    buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    const walls: { x: number; z: number; len: number; yaw: number }[] = [];
    const beams: { x: number; z: number; w: number; yaw: number }[] = [];

    for (const r of roads) {
      if (r.layer >= 0 || r.points.length < 2) continue;
      const halfW = r.width * 0.5;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [x1, z1] = r.points[i];
        const [x2, z2] = r.points[i + 1];
        const len = Math.hypot(x2 - x1, z2 - z1);
        if (len < 6) continue;
        const yaw = Math.atan2(x2 - x1, z2 - z1);
        const nx = -(z2 - z1) / len;
        const nz = (x2 - x1) / len;
        const mx = (x1 + x2) * 0.5;
        const mz = (z1 + z2) * 0.5;
        for (const side of [-1, 1]) {
          const wx = mx + nx * (halfW + 0.55) * side;
          const wz = mz + nz * (halfW + 0.55) * side;
          walls.push({ x: wx, z: wz, len, yaw });
          bodies.push(this.physics.addStaticBox(wx, 1.35, wz, 0.3, 1.35, len * 0.48, yaw));
        }
        if (i === 0) {
          beams.push({ x: mx, z: mz, w: r.width + 1.4, yaw });
        }
      }
    }

    const dummy = new THREE.Object3D();
    if (walls.length > 0) {
      const wGeo = new THREE.BoxGeometry(0.48, 2.7, 1);
      const inst = new THREE.InstancedMesh(wGeo, this.concreteJerseyMat, walls.length);
      inst.castShadow = true;
      walls.forEach((w, idx) => {
        dummy.position.set(w.x, 1.35, w.z);
        dummy.rotation.set(0, w.yaw, 0);
        dummy.scale.set(1, 1, w.len);
        dummy.updateMatrix();
        inst.setMatrixAt(idx, dummy.matrix);
      });
      buildingsGroup.add(inst);
    }

    if (beams.length > 0) {
      const bGeo = new THREE.BoxGeometry(1, 0.55, 0.6);
      const bInst = new THREE.InstancedMesh(bGeo, this.hazardYellowMat, beams.length);
      beams.forEach((b, idx) => {
        dummy.position.set(b.x, 5.1, b.z);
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

    // Multi-arm crosswalk stripes, stop lines & corner signals at major intersections
    for (const j of intersections.values()) {
      if (j.count < 3 || j.maxW < 4.2) continue;
      const rOff = j.maxW + 1.8;
      for (let arm = 0; arm < 4; arm++) {
        const ang = (arm * Math.PI) / 2;
        const ax = j.x + Math.sin(ang) * rOff;
        const az = j.z + Math.cos(ang) * rOff;
        // White stop bar
        lineMarks.push({
          x: j.x + Math.sin(ang) * (rOff + 1.9),
          z: j.z + Math.cos(ang) * (rOff + 1.9),
          sx: j.maxW * 1.4,
          sz: 0.34,
          yaw: ang,
        });
        for (let s = -2; s <= 2; s++) {
          const perpX = Math.cos(ang);
          const perpZ = -Math.sin(ang);
          lineMarks.push({
            x: ax + perpX * s * 1.05,
            z: az + perpZ * s * 1.05,
            sx: 0.48,
            sz: 2.2,
            yaw: ang,
          });
        }
      }

      // Corner traffic signal post + corner bollards on clear sidewalk corners
      const sigX = j.x + j.maxW + 1.1;
      const sigZ = j.z + j.maxW + 1.1;
      if (!clearance.overlapsRoad(sigX, sigZ, 0.35)) {
        signals.push({ x: sigX, z: sigZ, yaw: -Math.PI * 0.75 });
      }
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
        if (islandR >= 2.6 && islandR <= 28 && !seenRoundabouts.has(key)) {
          seenRoundabouts.add(key);
          islandCenters.push({ x: cx, z: cz, r: islandR });
          bodies.push(this.physics.addStaticBox(cx, 0.35, cz, islandR * 0.72, 0.35, islandR * 0.72));
        }
      }

      if (r.bridge || r.points.length < 2) continue;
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

        if (isMajor && i % 2 === 0) {
          drains.push({ x: mx + nx * (halfW - 0.5), z: mz + nz * (halfW - 0.5), yaw });
        }
        if (r.highway === 'tertiary' && segLen > 24 && seed % 7 === 0) {
          speedBreakers.push({ x: mx, z: mz, w: r.width * 0.88, yaw });
        }
        if (isMajor && seed % 9 === 0) {
          const bx = mx + nx * (halfW + 1.15);
          const bz = mz + nz * (halfW + 1.15);
          if (!clearance.overlapsRoad(bx, bz, 0.3)) dustbins.push({ x: bx, z: bz });
        }
        if ((r.highway === 'primary' || r.highway === 'secondary') && seed % 11 === 0) {
          const rsx = mx - nx * (halfW + 0.9);
          const rsz = mz - nz * (halfW + 0.9);
          if (!clearance.overlapsRoad(rsx, rsz, 0.25)) roadSigns.push({ x: rsx, z: rsz, yaw });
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
      if (!isWater && !area.name) continue;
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
        if (isWater) {
          bodies.push(this.physics.addStaticBox(mx, 0.6, mz, 0.25, 0.6, fenceLen * 0.48, yaw));
        }
      }
    }

    if (rails.length === 0) return;
    const dummy = new THREE.Object3D();
    const rGeo = new THREE.BoxGeometry(0.18, 0.95, 1);
    const inst = new THREE.InstancedMesh(rGeo, this.ironMat, rails.length);
    rails.forEach((r, idx) => {
      dummy.position.set(r.x, 0.48, r.z);
      dummy.rotation.set(0, r.yaw, 0);
      dummy.scale.set(1, 1, r.len);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    const target = rails.some((r) => r.isWater) ? buildingsGroup : detailGroup;
    target.add(inst);
  }

  // ==================== 5. RAJKOT OLD AIRPORT (c_-2_-2 & c_-1_-2) ====================
  private buildOldAirport(
    chunkKey: string,
    clearance: RoadClearance,
    buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    // Verified zero-building NE-SW runway corridor centered inside c_-2_-2 / c_-1_-2:
    // Terminal building (891069910) sits at (-1006, -1419).
    const rwCx = -1175;
    const rwCz = -1725;
    const rwYaw = 0.94; // NE-SW 05/23 runway (~54 deg)

    if (chunkKey === 'c_-2_-2') {
      const g = new THREE.Group();

      // Main 920m × 38m runway strip + taxiway + terminal apron pad
      const runway = new THREE.Mesh(new THREE.BoxGeometry(38, 0.08, 860), this.runwayAsphaltMat);
      runway.position.set(rwCx, 0.05, rwCz);
      runway.rotation.y = rwYaw;
      runway.receiveShadow = true;

      const apron = new THREE.Mesh(new THREE.BoxGeometry(115, 0.08, 72), this.runwayAsphaltMat);
      apron.position.set(-1048, 0.055, -1490);
      apron.rotation.y = rwYaw;
      apron.receiveShadow = true;

      const taxiway = new THREE.Mesh(new THREE.BoxGeometry(16, 0.075, 165), this.runwayAsphaltMat);
      taxiway.position.set(-1112, 0.052, -1610);
      taxiway.rotation.y = rwYaw - Math.PI * 0.5;
      taxiway.receiveShadow = true;
      g.add(runway, apron, taxiway);

      // Runway centerline dashed stripes & threshold piano-key markings (merged)
      const markGeos: THREE.BufferGeometry[] = [];
      const cos = Math.cos(rwYaw);
      const sin = Math.sin(rwYaw);
      for (let d = -390; d <= 390; d += 28) {
        const dash = new THREE.PlaneGeometry(1.1, 14);
        dash.rotateX(-Math.PI / 2);
        dash.rotateY(rwYaw);
        dash.translate(rwCx + sin * d, 0.1, rwCz + cos * d);
        markGeos.push(ensureAttribs(dash));
      }
      for (const endD of [-415, 415]) {
        for (let k = -4; k <= 4; k++) {
          if (k === 0) continue;
          const bar = new THREE.PlaneGeometry(1.4, 18);
          bar.rotateX(-Math.PI / 2);
          bar.rotateY(rwYaw);
          bar.translate(rwCx + sin * endD + cos * (k * 3.2), 0.1, rwCz + cos * endD - sin * (k * 3.2));
          markGeos.push(ensureAttribs(bar));
        }
      }
      const marksMerged = mergeGeometries(markGeos, false);
      if (marksMerged) {
        g.add(new THREE.Mesh(marksMerged, this.laneWhiteMat));
      }

      // Air Traffic Control Tower next to Rajkot Airport Terminal (-1052, -1462)
      const atc = new THREE.Group();
      atc.position.set(-1052, 0, -1462);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 3.2, 18, 10), this.concreteJerseyMat);
      shaft.position.y = 9;
      shaft.castShadow = true;
      const cab = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 3.4, 3.2, 10), this.terminalGlassMat);
      cab.position.y = 19.6;
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(4.8, 4.8, 0.5, 10), this.curbDarkMat);
      cap.position.y = 21.4;
      atc.add(shaft, cab, cap);
      g.add(atc);
      bodies.push(this.physics.addStaticBox(-1052, 10, -1462, 3.2, 10, 3.2));

      // 3 Civil Regional Aircraft parked cleanly on apron (tapered nose/tail, cockpit glass, swept wings, engines)
      const planeGeosWhite: THREE.BufferGeometry[] = [];
      const planeGeosTail: THREE.BufferGeometry[] = [];
      const planeGeosDark: THREE.BufferGeometry[] = [];
      const bays: [number, number, number][] = [
        [-1025, -1492, 0.94],
        [-1065, -1518, 0.94],
        [-1105, -1542, 0.94],
      ];
      for (const [ax, az, ayaw] of bays) {
        const sYaw = Math.sin(ayaw);
        const cYaw = Math.cos(ayaw);
        const addWhite = (geo: THREE.BufferGeometry) => {
          geo.rotateY(ayaw);
          geo.translate(ax, 0, az);
          planeGeosWhite.push(ensureAttribs(geo));
        };
        const addDark = (geo: THREE.BufferGeometry) => {
          geo.rotateY(ayaw);
          geo.translate(ax, 0, az);
          planeGeosDark.push(ensureAttribs(geo));
        };
        // Main fuselage + nose radome + tapered aft tail cone
        addWhite(new THREE.CylinderGeometry(1.45, 1.45, 18.5, 14).rotateX(Math.PI / 2).translate(0, 2.35, 0));
        addWhite(new THREE.ConeGeometry(1.45, 4.6, 14).rotateX(Math.PI / 2).translate(0, 2.25, 11.55));
        addWhite(new THREE.ConeGeometry(1.45, 5.8, 14).rotateX(-Math.PI / 2).translate(0, 2.55, -12.1));
        // Swept main wings + winglets + horizontal tailplane
        addWhite(new THREE.BoxGeometry(12.2, 0.32, 3.4).rotateY(-0.26).translate(6.1, 1.85, -1.2));
        addWhite(new THREE.BoxGeometry(12.2, 0.32, 3.4).rotateY(0.26).translate(-6.1, 1.85, -1.2));
        addWhite(new THREE.BoxGeometry(8.6, 0.24, 2.0).translate(0, 2.65, -11.4));
        // Twin underwing turbofan nacelles + cockpit windscreen + landing gear struts
        for (const side of [-1, 1]) {
          addDark(new THREE.CylinderGeometry(0.66, 0.58, 2.7, 12).rotateX(Math.PI / 2).translate(side * 4.4, 1.25, 0.2));
          addDark(new THREE.BoxGeometry(0.18, 1.15, 0.22).translate(side * 2.2, 0.72, -1.2));
        }
        addDark(new THREE.BoxGeometry(0.18, 1.2, 0.22).translate(0, 0.72, 9.8));
        addDark(new THREE.BoxGeometry(1.65, 0.45, 1.6).translate(0, 2.8, 9.8));

        const vTail = new THREE.BoxGeometry(0.3, 4.4, 3.2);
        vTail.rotateX(-0.22);
        vTail.rotateY(ayaw);
        vTail.translate(ax - sYaw * 11.2, 4.7, az - cYaw * 11.2);
        planeGeosTail.push(ensureAttribs(vTail));
      }
      const wMesh = mergeGeometries(planeGeosWhite, false);
      const tMesh = mergeGeometries(planeGeosTail, false);
      const dMesh = mergeGeometries(planeGeosDark, false);
      if (wMesh) {
        const m = new THREE.Mesh(wMesh, this.aircraftWhiteMat);
        m.castShadow = true;
        g.add(m);
      }
      if (tMesh) g.add(new THREE.Mesh(tMesh, this.aircraftAccentMat));
      if (dMesh) g.add(new THREE.Mesh(dMesh, this.curbDarkMat));

      // Airport perimeter wall: masonry concrete plinth + pillars + open vertical steel railing (never blocks view)
      const fenceSpecs: { x1: number; z1: number; x2: number; z2: number }[] = [
        { x1: -1455, z1: -1535, x2: -1455, z2: -1955 }, // West edge
        { x1: -1455, z1: -1955, x2: -1005, z2: -1955 }, // North edge
        { x1: -1005, z1: -1480, x2: -1395, z2: -1480 }, // South-side apron security fence (north of terminal road)
      ];
      const fBaseGeos: THREE.BufferGeometry[] = [];
      const fRailGeos: THREE.BufferGeometry[] = [];
      for (const f of fenceSpecs) {
        const len = Math.hypot(f.x2 - f.x1, f.z2 - f.z1);
        const segs = Math.ceil(len / 36);
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs;
          const t1 = (s + 1) / segs;
          const mx = f.x1 + (f.x2 - f.x1) * ((t0 + t1) * 0.5);
          const mz = f.z1 + (f.z2 - f.z1) * ((t0 + t1) * 0.5);
          if (clearance.overlapsRoad(mx, mz, 2.5)) continue;
          const subL = len / segs;
          const yaw = Math.atan2(f.x2 - f.x1, f.z2 - f.z1);
          // 0.95m concrete plinth + coping
          const base = new THREE.BoxGeometry(0.32, 0.95, subL);
          base.rotateY(yaw);
          base.translate(mx, 0.48, mz);
          fBaseGeos.push(ensureAttribs(base));
          // Top horizontal steel bar + pickets
          const topBar = new THREE.BoxGeometry(0.1, 0.08, subL);
          topBar.rotateY(yaw);
          topBar.translate(mx, 2.32, mz);
          fRailGeos.push(ensureAttribs(topBar));
          const ux = (f.x2 - f.x1) / Math.max(1, len);
          const uz = (f.z2 - f.z1) / Math.max(1, len);
          for (let d = -subL * 0.45; d <= subL * 0.45; d += 3.0) {
            const post = new THREE.BoxGeometry(0.28, 2.4, 0.28);
            post.rotateY(yaw);
            post.translate(mx + ux * d, 1.2, mz + uz * d);
            fBaseGeos.push(ensureAttribs(post));
          }
          bodies.push(this.physics.addStaticBox(mx, 1.25, mz, 0.3, 1.25, subL * 0.5, yaw));
        }
      }
      const fMerged = mergeGeometries(fBaseGeos, false);
      const rMerged = mergeGeometries(fRailGeos, false);
      if (fMerged) {
        const fm = new THREE.Mesh(fMerged, this.concreteJerseyMat);
        fm.castShadow = true;
        detailGroup.add(fm);
      }
      if (rMerged) detailGroup.add(new THREE.Mesh(rMerged, this.ironMat));

      buildingsGroup.add(g);
    }

    if (chunkKey === 'c_-1_-2') {
      // Runway northeast extension clear of surrounding eastern blocks in c_-1_-2
      const eastFenceSpecs = [
        { x1: -995, z1: -1955, x2: -740, z2: -1955 },
        { x1: -740, z1: -1955, x2: -740, z2: -1640 },
      ];
      const fGeos: THREE.BufferGeometry[] = [];
      for (const f of eastFenceSpecs) {
        const len = Math.hypot(f.x2 - f.x1, f.z2 - f.z1);
        const mx = (f.x1 + f.x2) * 0.5;
        const mz = (f.z1 + f.z2) * 0.5;
        if (clearance.overlapsRoad(mx, mz, 2.5)) continue;
        const yaw = Math.atan2(f.x2 - f.x1, f.z2 - f.z1);
        const fg = new THREE.BoxGeometry(0.35, 2.5, len);
        fg.rotateY(yaw);
        fg.translate(mx, 1.25, mz);
        fGeos.push(ensureAttribs(fg));
        bodies.push(this.physics.addStaticBox(mx, 1.25, mz, 0.3, 1.25, len * 0.5, yaw));
      }
      const fMerged = mergeGeometries(fGeos, false);
      if (fMerged) detailGroup.add(new THREE.Mesh(fMerged, this.concreteJerseyMat));
    }
  }

  // ==================== 6. RAILWAY TRACKS, GRAVEL BED, FENCES & LEVEL CROSSINGS ====================
  private buildRailwayCorridor(
    roads: RoadData[],
    buildingsGroup: THREE.Group,
    detailGroup: THREE.Group,
    bodies: CANNON.Body[]
  ): void {
    // Aligned seamlessly between Platform 1 (+7m) and Platform 2 (+20m) of Rajkot Junction (1089, -1810, heading -0.22 rad)
    const sx = 1089;
    const sz = -1810;
    const heading = -0.22;
    const sin = Math.sin(heading);
    const cos = Math.cos(heading);
    // In Three.js rotation.y = heading: local +X maps along (+cos, -sin), local +Z maps along (+sin, +cos)
    const rx = cos;
    const rz = -sin;
    const cx = sx + rx * 13.5; // Corridor centerline halfway between Track 1 (+7) and Track 2 (+20)
    const cz = sz + rz * 13.5;

    const trackLen = 460; // extends cleanly from Z=-2040 to -1580 across c_1_-2
    const g = new THREE.Group();

    // Separate crushed-stone ballast beds along Track 1 (local +7 relative to station = -6.5 rel corridor) & Track 2 (+20 = +6.5 rel corridor)
    for (const tOff of [-6.5, 6.5]) {
      const ballast = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.14, trackLen), this.ballastMat);
      ballast.position.set(cx + rx * tOff, 0.06, cz + rz * tOff);
      ballast.rotation.y = heading;
      ballast.receiveShadow = true;
      g.add(ballast);
    }

    const dummy = new THREE.Object3D();
    // Instanced concrete sleepers across both broad-gauge tracks
    const sleepers: { x: number; z: number }[] = [];
    for (let d = -trackLen * 0.48; d <= trackLen * 0.48; d += 1.3) {
      sleepers.push({ x: cx + sin * d - rx * 6.5, z: cz + cos * d - rz * 6.5 });
      sleepers.push({ x: cx + sin * d + rx * 6.5, z: cz + cos * d + rz * 6.5 });
    }
    const slGeo = new THREE.BoxGeometry(2.3, 0.08, 0.24);
    const slInst = new THREE.InstancedMesh(slGeo, this.concreteJerseyMat, sleepers.length);
    sleepers.forEach((s, idx) => {
      dummy.position.set(s.x, 0.13, s.z);
      dummy.rotation.set(0, heading, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      slInst.setMatrixAt(idx, dummy.matrix);
    });
    detailGroup.add(slInst);

    // Continuous 4 steel rails (2 broad-gauge lines centered cleanly in ballast bays)
    for (const off of [-6.5 - 0.84, -6.5 + 0.84, 6.5 - 0.84, 6.5 + 0.84]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.15, trackLen), this.guardrailSteelMat);
      rail.position.set(cx + rx * off, 0.19, cz + rz * off);
      rail.rotation.y = heading;
      g.add(rail);
    }

    // Check ground-level roads crossing track centerline -> build Level Crossing Boom Gates, else fence
    const crossingPts: { x: number; z: number; w: number }[] = [];
    for (const r of roads) {
      if (r.bridge || r.points.length < 2) continue;
      for (let i = 0; i < r.points.length - 1; i++) {
        const [ax, az] = r.points[i];
        const [bx, bz] = r.points[i + 1];
        const mx = (ax + bx) * 0.5;
        const mz = (az + bz) * 0.5;
        const lat = Math.abs((mx - cx) * rx + (mz - cz) * rz);
        const along = (mx - cx) * sin + (mz - cz) * cos;
        if (lat < 14 && Math.abs(along) < trackLen * 0.48) {
          crossingPts.push({ x: mx, z: mz, w: r.width });
        }
      }
    }

    const nearCrossing = (x: number, z: number): boolean =>
      crossingPts.some((cp) => Math.hypot(x - cp.x, z - cp.z) < cp.w + 5);

    // Outer railway boundary fence on east side (outside Track 2 +10m) & beyond Platform 1 north/south
    const fenceGeos: THREE.BufferGeometry[] = [];
    for (let d = -trackLen * 0.45; d <= trackLen * 0.45; d += 22) {
      const tx = cx + sin * d;
      const tz = cz + cos * d;
      if (nearCrossing(tx, tz)) continue;
      for (const sideOff of Math.abs(d) > 125 ? [-10.5, 10.5] : [10.5]) {
        const fx = tx + rx * sideOff;
        const fz = tz + rz * sideOff;
        const fg = new THREE.BoxGeometry(0.24, 1.65, 20);
        fg.rotateY(heading);
        fg.translate(fx, 0.82, fz);
        fenceGeos.push(ensureAttribs(fg));
        bodies.push(this.physics.addStaticBox(fx, 0.82, fz, 0.25, 0.82, 9.8, heading));
      }
    }
    const fMerged = mergeGeometries(fenceGeos, false);
    if (fMerged) detailGroup.add(new THREE.Mesh(fMerged, this.concreteJerseyMat));

    // Level-crossing yellow-black gates positioned safely beside tracks at crossing approaches
    if (crossingPts.length > 0) {
      const gateGeo = new THREE.BoxGeometry(0.22, 1.3, 0.22);
      const gateInst = new THREE.InstancedMesh(gateGeo, this.hazardYellowMat, crossingPts.length * 2);
      const barGeo = new THREE.BoxGeometry(0.14, 0.14, 4.2);
      barGeo.translate(0, 1.1, 2.1);
      const barInst = new THREE.InstancedMesh(barGeo, this.hazardYellowMat, crossingPts.length * 2);
      crossingPts.forEach((cp, idx) => {
        for (const [k, side] of [-1, 1].entries()) {
          const i = idx * 2 + k;
          dummy.position.set(cp.x + rx * 10.2 * side, 0.65, cp.z + rz * 10.2 * side);
          dummy.rotation.set(0, heading, 0);
          dummy.scale.set(1, 1, 1);
          dummy.updateMatrix();
          gateInst.setMatrixAt(i, dummy.matrix);
          dummy.position.set(cp.x + rx * 10.2 * side, 0.2, cp.z + rz * 10.2 * side);
          dummy.rotation.set(0.75, heading, 0); // raised 43° so traffic clears tracks safely while visibly gated
          dummy.updateMatrix();
          barInst.setMatrixAt(i, dummy.matrix);
        }
      });
      detailGroup.add(gateInst, barInst);
    }

    buildingsGroup.add(g);
  }
}
