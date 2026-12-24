import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type * as CANNON from 'cannon-es';
import type { OsmChunk } from '../types/world';
import type { PhysicsWorld } from '../physics/PhysicsWorld';
import { NANAVATI_ART, type ArtSpec, type NanavatiArtKey } from './NanavatiChowkArt';
import { NANAVATI_BRTS_SITE } from './NanavatiBrtsSite';

/** Photo-guided procedural architecture on the project's mapped host footprints. */
export class NanavatiChowk {
  private readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  private ceilingLampMat: THREE.MeshStandardMaterial | null = null;
  private nightLights: THREE.PointLight[] = [];
  constructor(private readonly physics: PhysicsWorld) {}

  private mat(color: string): THREE.MeshStandardMaterial {
    let m = this.materials.get(color);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.72 });
      this.materials.set(color, m);
    }
    return m;
  }

  private getCeilingLampMat(): THREE.MeshStandardMaterial {
    if (!this.ceilingLampMat) {
      this.ceilingLampMat = new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        emissive: 0xffe4b5,
        emissiveIntensity: 0.15,
        roughness: 0.35,
      });
    }
    return this.ceilingLampMat;
  }

  private art(key: NanavatiArtKey): THREE.MeshStandardMaterial {
    let m = this.materials.get(key);
    if (!m) {
      const spec: ArtSpec = NANAVATI_ART[key];
      const canvas = document.createElement('canvas');
      canvas.width = spec.w;
      canvas.height = spec.h;
      spec.paint(canvas.getContext('2d')!, spec.w, spec.h);
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      m = new THREE.MeshStandardMaterial({
        map: tex, roughness: 0.66, emissiveMap: tex, emissive: 0xffffff,
        emissiveIntensity: 0.08, alphaTest: spec.transparent ? 0.4 : 0,
        side: spec.transparent ? THREE.DoubleSide : THREE.FrontSide,
      });
      this.materials.set(key, m);
    }
    return m;
  }

  public updateNightEmissive(night: number): void {
    const n = Math.max(0, night);
    for (const m of this.materials.values()) {
      if (m.map) m.emissiveIntensity = 0.08 + n * 0.52;
    }
    if (this.ceilingLampMat) {
      this.ceilingLampMat.emissiveIntensity = 0.12 + n * 1.65;
    }
    this.nightLights = this.nightLights.filter(l => {
      let cur: THREE.Object3D | null = l;
      while (cur.parent) cur = cur.parent;
      return cur.type === 'Scene';
    });
    for (const l of this.nightLights) {
      l.intensity = n > 0.05 ? n * 3.2 : 0;
    }
  }

  public build(chunk: OsmChunk, near: THREE.Group, far: THREE.Group, bodies: CANNON.Body[]): void {
    // Every component is merged by material within its local site frame.
    const makeSite = (x: number, z: number, yaw = 0) => {
      const group = new THREE.Group();
      group.position.set(x, 0, z);
      group.rotation.y = yaw;
      near.add(group);
      const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();
      const add = (geo: THREE.BufferGeometry, mat: THREE.Material, px: number, py: number, pz: number, ry = 0, rx = 0) => {
        const normalized = geo.index ? geo.toNonIndexed() : geo.clone();
        geo.dispose();
        const matrix = new THREE.Matrix4().compose(new THREE.Vector3(px, py, pz),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, 0)), new THREE.Vector3(1, 1, 1));
        normalized.applyMatrix4(matrix);
        const items = buckets.get(mat) ?? [];
        items.push(normalized);
        buckets.set(mat, items);
      };
      const box = (w: number, h: number, d: number, px: number, py: number, pz: number, color: string, ry = 0) =>
        add(new THREE.BoxGeometry(w, h, d), this.mat(color), px, py, pz, ry);
      const panel = (key: NanavatiArtKey, w: number, h: number, px: number, py: number, pz: number, ry = 0) =>
        add(new THREE.PlaneGeometry(w, h), this.art(key), px, py, pz, ry);
      const pole = (px: number, pz: number, height: number, radius = 0.07, color = '#555d61') =>
        add(new THREE.CylinderGeometry(radius, radius * 1.15, height, 8), this.mat(color), px, height / 2, pz);
      const collider = (px: number, py: number, pz: number, w: number, h: number, d: number, ry = 0, rx = 0) => {
        const c = Math.cos(yaw), s = Math.sin(yaw);
        bodies.push(this.physics.addStaticBox(x + px * c + pz * s, py, z - px * s + pz * c, w / 2, h / 2, d / 2, yaw + ry, rx));
      };
      const tree = (px: number, pz: number, size = 1) => {
        pole(px, pz, 3.8 * size, 0.17 * size, '#71604a');
        for (let i = 0; i < 5; i++) {
          const a = i * 2.4;
          const geo = new THREE.IcosahedronGeometry((1.3 + (i % 2) * 0.3) * size, 1);
          geo.scale(1, 0.8, 1);
          add(geo, this.mat(i % 2 ? '#42643a' : '#36582e'),
            px + Math.cos(a) * size, (3.8 + (i % 3) * 0.45) * size, pz + Math.sin(a) * size);
        }
        collider(px, 1.2, pz, 0.35 * size, 2.4, 0.35 * size);
      };
      const flush = () => {
        for (const [mat, geometries] of buckets) {
          const merged = mergeGeometries(geometries, false);
          geometries.forEach(g => g.dispose());
          if (!merged) continue;
          const mesh = new THREE.Mesh(merged, mat);
          mesh.castShadow = true;
          mesh.receiveShadow = true;
          group.add(mesh);
        }
      };
      const proxy = (w: number, h: number, d: number, px: number, pz: number, color: string) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), this.mat(color));
        const c = Math.cos(yaw), s = Math.sin(yaw);
        mesh.position.set(x + px * c + pz * s, h / 2, z - px * s + pz * c);
        mesh.rotation.y = yaw;
        far.add(mesh);
      };
      return { add, box, panel, pole, collider, tree, flush, proxy, group };
    };

    // The measured clear radius inside OSM roundabout 374237108 is ~4.08 m.
    const island = makeSite(-2431.14, -1034.19, -0.55);
    island.add(new THREE.CylinderGeometry(3.45, 3.65, 0.3, 48), this.mat('#afa58e'), 0, 0.15, 0);
    for (let i = 0; i < 40; i++) {
      island.add(new THREE.CylinderGeometry(3.52, 3.67, 0.3, 2, 1, true, i * Math.PI / 20, Math.PI / 20),
        this.mat(i % 2 ? '#303236' : '#d8b657'), 0, 0.15, 0);
      island.add(new THREE.RingGeometry(3.25, 3.52, 2, 1, i * Math.PI / 20, Math.PI / 20),
        this.mat(i % 2 ? '#303236' : '#d8b657'), 0, 0.305, 0, 0, -Math.PI / 2);
    }
    island.collider(0, 0.25, 0, 4.9, 0.5, 4.9);
    island.collider(0, 0.25, 0, 4.9, 0.5, 4.9, Math.PI / 4);
    for (const px of [-1.5, 1.5]) island.pole(px, -0.45, 5.1, 0.065, '#91999c');
    island.panel('islandBoard', 3.5, 3.9, 0, 3.3, -0.35);
    island.panel('islandBoard', 3.5, 3.9, 0, 3.3, -0.55, Math.PI);
    island.add(new THREE.CylinderGeometry(0.85, 0.85, 0.86, 24), this.art('mercyDrum'), 0.2, 0.73, 1.05);
    island.add(new THREE.CylinderGeometry(0.9, 0.9, 0.07, 24), this.mat('#b4bdc0'), 0.2, 1.2, 1.05);
    // Small open traffic kiosk, slatted roof and tilted advertising board.
    for (const px of [-0.6, 0.6]) island.pole(px + 1.55, -1.3, 2.8, 0.05);
    for (let i = 0; i < 8; i++) island.box(1.65, 0.08, 0.12, 1.55, 2.85, -1.9 + i * 0.17, '#58645a');
    island.panel('adBoardCream', 1.12, 1.65, 2.05, 2.25, 0.3, -0.18);
    island.panel('parasSign', 0.48, 2.05, 1.85, 3.05, -1.12);
    island.pole(-2, 0.2, 9.5, 0.09, '#25282a');
    for (const [px, pz, height] of [[-0.8, -1.8, 10.5], [1, -1.6, 8.5], [2.2, -0.9, 9.3]]) {
      island.pole(px, pz, height, 0.035, '#8e9694');
      const flag = new THREE.PlaneGeometry(1.8, 0.9, 10, 4);
      const pos = flag.getAttribute('position');
      for (let j = 0; j < pos.count; j++) {
        const u = (pos.getX(j) + 0.9) / 1.8;
        pos.setZ(j, Math.sin(u * 7 + pos.getY(j) * 2) * 0.25 * u);
        pos.setY(j, pos.getY(j) - u * 0.26);
      }
      flag.computeVertexNormals();
      const saffron = this.mat('#ed6c20');
      saffron.side = THREE.DoubleSide;
      island.add(flag, saffron, px + 0.9, height - 0.55, pz);
    }
    island.proxy(3.5, 5.2, 0.25, 0, -0.4, '#294777');
    island.flush();

    // Commercial row uses the stepped host outline rather than a bounding box.
    const row = makeSite(-2388.25, -1042.335, 0.19802);
    const host = chunk.buildings.find(b => b.id === -215506649072673);
    if (host) {
      const shape = new THREE.Shape();
      host.ring.forEach(([x, z], i) => {
        const dx = x + 2388.25, dz = z + 1042.335;
        const u = dx * Math.cos(0.19802) - dz * Math.sin(0.19802);
        const v = dx * Math.sin(0.19802) + dz * Math.cos(0.19802);
        if (i === 0) shape.moveTo(u, -v); else shape.lineTo(u, -v);
      });
      shape.closePath();
      const geo = new THREE.ExtrudeGeometry(shape, { depth: 14.6, bevelEnabled: false, steps: 1 });
      row.add(geo, this.mat('#d7d0bd'), 0, 0, 0, 0, -Math.PI / 2);
    }
    // Front segments: Bliss, canopy-link, north glass bay, recess, corner bay.
    for (const [key, x, z0, z1, height] of [
      ['jasal', -0.08, -73.5, -56.14, 16.8],
      ['link', 9.42, -56.14, -44.51, 14.6],
      ['divyaC', -1.11, -44.51, -29.31, 21.6],
      ['divyaRecess', 9.01, -29.31, -17.12, 17.6],
      ['divyaA', 0, -17.12, 0, 21.6],
    ] as const) {
      const width = z1 - z0;
      row.box(25, height - 14.6 + 0.02, width, x + 12.5, (height + 14.6) / 2, (z0 + z1) / 2, '#dcded7');
      row.panel(key, width, height, x - 0.045, height / 2, (z0 + z1) / 2, -Math.PI / 2);
      row.collider(x + 12.5, height / 2, (z0 + z1) / 2, 25, height, width);
      row.proxy(25, height, width, x + 12.5, (z0 + z1) / 2, key.startsWith('divya') ? '#668b9c' : '#d7d0bd');
      for (let y = 3.6; y < height - 1; y += 3.2) {
        row.box(0.45, 0.28, width, x - 0.12, y, (z0 + z1) / 2, '#ece9dd');
      }
      if (key === 'divyaA' || key === 'divyaC' || key === 'jasal') {
        for (let z = z0 + 0.2; z <= z1; z += width / 4) row.box(0.34, height - 3.7, 0.27, x - 0.15, (height + 3.7) / 2, z, '#eeeade');
      }
    }
    row.panel('divyaSide', 35.26, 21.6, 17.63, 10.8, 0.16);
    row.panel('jasalSide', 12.5, 16.8, 6.2, 8.4, -73.56, Math.PI);
    row.panel('divyaGapSide', 10.5, 21.6, 4.14, 10.8, -44.54, Math.PI);
    row.panel('divyaGapSide', 9, 21.6, 4.5, 10.8, -17.15, Math.PI);
    row.panel('link', 9.5, 14.6, 4.65, 7.3, -56.1);
    row.panel('link', 10.5, 14.6, 4.1, 7.3, -29.27);
    row.panel('blissLogo', 12, 2.6, -0.3, 18.25, -65, -Math.PI / 2);
    row.panel('jasalRoof', 5, 0.8, -0.35, 17.05, -69.5, -Math.PI / 2);
    row.panel('wingsLogo', 11, 2.7, -1.4, 23.3, -36.9, -Math.PI / 2);
    for (const z of [-70, -60, -41, -32]) row.pole(0.6, z, z < -50 ? 18 : 23, 0.045);
    row.panel('carePharmacy', 5.2, 1.2, -0.3, 10.2, -59.4, -Math.PI / 2);
    row.panel('rootsSign', 12.8, 1.25, -1.35, 8.5, -36.9, -Math.PI / 2);
    row.panel('divineSign', 4.3, 2, -1.37, 6.1, -42, -Math.PI / 2);
    row.panel('nowIvfSign', 13.7, 1.1, -1.37, 3.85, -36.9, -Math.PI / 2);
    // Rear core is solid as well as the facade segments.
    row.collider(22, 7.3, -35, 24, 14.6, 68);
    // Barrel canopy spanning the recessed link, with visible ribs and skylights.
    for (let i = 0; i < 16; i++) {
      const a = i / 16 * Math.PI, b = (i + 1) / 16 * Math.PI;
      const z0 = -50.32 - Math.cos(a) * 6.05, z1 = -50.32 - Math.cos(b) * 6.05;
      const y0 = 15.7 + Math.sin(a) * 2.7, y1 = 15.7 + Math.sin(b) * 2.7;
      const geo = new THREE.PlaneGeometry(12, Math.hypot(z1 - z0, y1 - y0));
      const roof = this.mat(i % 4 === 2 ? '#739ba6' : '#b7b398');
      roof.side = THREE.DoubleSide;
      row.add(geo, roof, 3.5, (y0 + y1) / 2, (z0 + z1) / 2, 0, Math.atan2(z1 - z0, y1 - y0));
      row.box(12.2, 0.09, 0.09, 3.5, y0, z0, '#424943');
    }
    // White northern neighbour: mapped irregular footprint, facade and returns.
    const white = chunk.buildings.find(b => b.id === -126001741606176);
    if (white) {
      const shape = new THREE.Shape();
      white.ring.forEach(([x, z], i) => {
        const dx = x + 2388.25, dz = z + 1042.335;
        const u = dx * Math.cos(0.19802) - dz * Math.sin(0.19802);
        const v = dx * Math.sin(0.19802) + dz * Math.cos(0.19802);
        if (i === 0) shape.moveTo(u, -v); else shape.lineTo(u, -v);
      });
      shape.closePath();
      row.add(new THREE.ExtrudeGeometry(shape, { depth: 16.93, bevelEnabled: false }), this.mat('#e3dfd3'), 0, 0, 0, 0, -Math.PI / 2);
    }
    row.panel('whiteBldg', 26.15, 16.93, -13.15, 8.465, -98.9, -Math.PI / 2 - 0.027);
    row.panel('whiteSide', 44.2, 16.93, 8.65, 8.465, -85.1, -0.031);
    row.collider(9, 8.4, -100, 41, 16.8, 29);
    row.proxy(41, 16.9, 29, 9, -100, '#dfded4');
    for (const z of [-77, -51, -12]) row.tree(-5, z, z === -12 ? 1.4 : 0.8);
    row.flush();

    // One enclosed median station, replacing both roadside shelters/fence.
    // Width is fitted strictly to the gap between the two mapped carriageways.
    const site = NANAVATI_BRTS_SITE;
    const stop = makeSite(site.x, site.z, site.yaw);
    stop.group.name = 'NanavatiMedianBRTS';
    const blue = '#4e6f95';
    const redRim = '#a83c36';
    const orangeBand = '#df833c';
    const baseSkirt = '#8fa4b4';
    const steelRail = '#cbd5e1';
    const frameDark = '#232a30';

    // Continuous concrete median apron around station & tapered south approach median.
    stop.box(3.26, 0.05, 48, 0.02, 0.025, 3, '#8d9492');
    // Narrow 1.38 m median + low shrub planter strip linking the ramp back toward Nanavati circle.
    stop.box(1.38, 0.14, 34, 0.68, 0.07, 43.5, '#8d9492', 0.025);
    stop.collider(0.68, 0.12, 43.5, 1.38, 0.24, 34, 0.025);
    for (let pz = 28; pz <= 56; pz += 7) {
      const px = 0.25 + (pz - 26) * 0.025;
      stop.box(0.80, 0.22, 4.6, px, 0.20, pz, '#6f5c49', 0.025);
      stop.add(new THREE.IcosahedronGeometry(0.40, 1), this.mat('#35612f'), px, 0.45, pz);
    }
    // Raised station plinth + paved boarding deck (2.96 m wide -> 2.55 m interior aisle).
    stop.box(site.platformWidth, 0.52, site.platformLength, 0, 0.26, 0, baseSkirt);
    stop.box(site.platformWidth + 0.08, 0.06, site.platformLength + 0.08, 0, 0.52, 0, '#b9c5cc');
    stop.collider(0, 0.27, 0, site.platformWidth, 0.54, site.platformLength);
    stop.box(site.platformWidth - 0.18, 0.03, site.platformLength - 0.1, 0, 0.555, 0, '#6e7576');

    // Continuous tactile yellow guidance strip along the platform deck.
    stop.box(0.30, 0.015, site.platformLength - 0.2, 0.22, 0.575, 0, '#dbb84d');
    for (let z = -17.6; z < 17.8; z += 0.35) {
      for (const x of [0.13, 0.22, 0.31]) stop.box(0.02, 0.01, 0.24, x, 0.585, z, '#edd37a');
    }

    // Open junction-facing ramp (z = +18 down to +24) flush with the platform top.
    const slope = Math.atan(0.49 / site.rampLength);
    const rampYaw = 0.027;
    const rampHyp = Math.hypot(site.rampLength, 0.49);
    stop.add(new THREE.BoxGeometry(2.84, 0.09, rampHyp),
      this.mat('#79807e'), 0.081, 0.285, 21, rampYaw, slope);
    stop.collider(0.081, 0.285, 21, 2.84, 0.09, rampHyp, rampYaw, slope);
    stop.add(new THREE.BoxGeometry(0.30, 0.014, rampHyp),
      this.mat('#dbb84d'), 0.301, 0.335, 21, rampYaw, slope);

    // Wide cantilevered roof canopy with red fascia rim and light steel ceiling soffit.
    stop.box(site.roofWidth, 0.14, site.roofLength, 0, 3.85, site.roofCenterZ, redRim);
    stop.box(site.roofWidth - 0.08, 0.08, site.roofLength - 0.08, 0, 3.74, site.roofCenterZ, '#8fa6b8');

    // Structural columns from north glass end (-16) through the open south portico (+17.8).
    const wallX = 1.34;
    const colZs = [-16, -12, -8, -4, 0, 4, 8, 12, 17.8];
    for (const side of [-1, 1]) {
      const x = side * wallX;
      stop.box(0.14, 0.52, 33.9, x, 3.44, 0.9, blue);
      // Signature orange horizontal accent strip running above enclosed window & ad bays.
      stop.box(0.03, 0.24, 28.0, side * (wallX + 0.075), 3.30, -2.0, orangeBand);
      for (const z of colZs) {
        stop.box(0.14, 3.18, 0.14, x, 2.13, z, blue);
        stop.collider(x, 2.13, z, 0.14, 3.18, 0.14);
      }

      // Enclosed waiting-hall & ad bays (-14 .. +10). Open portico sits at +12 .. +17.8.
      for (let z = -14; z <= 10; z += 4) {
        if (z === 10) {
          // Solid outer wall panel supporting the cream municipal ad board beside the portico.
          stop.box(0.14, 2.66, 3.9, x, 1.87, z, blue);
          stop.collider(x, 1.87, z, 0.14, 2.66, 3.9);
          continue;
        }
        if (z === -6 || z === 2) {
          // Boarding doorway with stainless steel safety stanchions and clear middle opening.
          for (const dz of [-1.55, 1.55]) {
            stop.box(0.06, 1.05, 0.06, x, 1.08, z + dz, steelRail);
            stop.box(0.045, 0.045, 0.72, x, 1.56, z + dz, steelRail);
          }
          continue;
        }
        // Concrete/slate-blue lower dado + anodized dark window frame + clear glass.
        stop.box(0.14, 0.40, 3.9, x, 0.75, z, blue);
        const glass = this.mat('#7aa3b0');
        glass.transparent = true;
        glass.opacity = 0.34;
        glass.depthWrite = false;
        glass.side = THREE.DoubleSide;
        stop.add(new THREE.PlaneGeometry(3.84, 2.24), glass, x, 2.08, z, side * Math.PI / 2);
        stop.box(0.10, 0.06, 3.9, x, 0.96, z, frameDark);
        stop.box(0.10, 0.06, 3.9, x, 3.16, z, frameDark);
        stop.box(0.09, 2.20, 0.05, x, 2.06, z, frameDark);
        stop.collider(x, 1.85, z, 0.10, 2.6, 3.88);
      }

      // Stainless steel tubular guardrails along the open portico (+12 .. +17.8) & ramp (+18 .. +24).
      for (const z of [12.8, 14.4, 16.0, 17.6]) {
        stop.box(0.045, 0.96, 0.045, x, 1.04, z, steelRail);
      }
      for (const ry of [1.14, 1.48]) {
        stop.box(0.045, 0.045, 5.7, x, ry, 14.9, steelRail);
      }
      stop.collider(x, 1.05, 14.9, 0.08, 1.1, 5.7);

      for (let z = 18.2; z <= 23.8; z += 1.4) {
        const ground = 0.56 - (z - 18) * 0.081;
        stop.box(0.045, 0.94, 0.045, side * wallX + (z - 18) * 0.027, ground + 0.47, z, steelRail);
      }
      for (const ry of [0.84, 1.24]) {
        stop.add(new THREE.BoxGeometry(0.045, 0.045, rampHyp), this.mat(steelRail),
          side * wallX + 0.081, ry, 21, rampYaw, slope);
      }
    }

    // Both end fascias: south open portico at +17.8 and north glass end at -16.0.
    stop.box(2.68, 0.68, 0.12, 0, 3.44, 17.8, blue);
    stop.panel('brtsStationName', 2.64, 0.66, 0, 3.44, 17.89);
    stop.box(2.68, 0.68, 0.12, 0, 3.44, -16.0, blue);
    stop.panel('brtsStationName', 2.64, 0.66, 0, 3.44, -16.09, Math.PI);

    // Advertisement boards on both exterior flanks of the +10 bay beside the open portico.
    stop.panel('brtsStationAd', 3.65, 2.15, -(wallX + 0.085), 2.02, 10, -Math.PI / 2);
    stop.panel('brtsStationAd', 3.65, 2.15, wallX + 0.085, 2.02, 10, Math.PI / 2);

    // North observation window (-16.0): clean unobstructed panoramic glass with vertical mullions.
    stop.box(2.60, 0.42, 0.14, 0, 0.76, -16.0, blue);
    stop.box(2.60, 0.06, 0.11, 0, 0.98, -16.0, frameDark);
    stop.box(2.60, 0.06, 0.11, 0, 3.10, -16.0, frameDark);
    for (const mx of [-0.42, 0.42]) stop.box(0.055, 2.12, 0.09, mx, 2.04, -16.0, frameDark);
    const northGlass = this.mat('#7aa3b0');
    northGlass.transparent = true;
    northGlass.opacity = 0.34;
    northGlass.depthWrite = false;
    northGlass.side = THREE.DoubleSide;
    stop.add(new THREE.PlaneGeometry(2.54, 2.10), northGlass, 0, 2.04, -16.0);
    stop.collider(0, 1.85, -16.0, 2.60, 2.6, 0.12);

    // Red Rajkot Rajpath ticket booth inside south portico (+12.1), leaving 1.66 m walk-in aisle.
    stop.box(0.80, 2.28, 0.88, 0.82, 1.70, 12.1, '#c02d28');
    stop.box(0.84, 0.10, 0.94, 0.82, 2.86, 12.1, '#991b1b');
    stop.panel('brtsStationInfo', 0.76, 2.18, 0.82, 1.70, 12.55);
    stop.collider(0.82, 1.70, 12.1, 0.80, 2.3, 0.88);
    // Low stainless queue rail next to the ticket counter, keeping left entry completely clear.
    stop.box(0.045, 0.96, 0.045, 0.36, 1.04, 12.2, steelRail);
    stop.box(0.18, 0.045, 0.045, 0.40, 1.46, 12.2, steelRail);

    // Passenger waiting benches and dual warm interior ceiling light bars.
    for (const z of [-12, -2, 6]) {
      stop.box(0.40, 0.06, 1.55, -1.04, 1.00, z, '#94a3b8');
      stop.box(0.05, 0.46, 1.55, -1.24, 1.24, z, '#64748b');
    }
    for (const z of [-13, -5, 3, 11, 16]) {
      stop.add(new THREE.BoxGeometry(0.48, 0.04, 0.95), this.getCeilingLampMat(), 0, 3.69, z);
    }
    for (const lz of [-5, 13]) {
      const p = new THREE.PointLight(0xffe5b8, 0, 18, 1.8);
      p.position.set(0, 3.45, lz);
      stop.group.add(p);
      this.nightLights.push(p);
    }
    stop.proxy(site.platformWidth, 3.9, site.roofLength, 0, site.roofCenterZ, blue);
    stop.flush();

    // Sterling: correct road-facing rotation. Fence remains west of service road.
    const hospital = makeSite(-2508.1, -1190.91225, 1.632089);
    hospital.box(43.4, 22.3, 44.4, 0, 11.15, -0.5, '#e2e5e3');
    hospital.box(13.35, 22.55, 1, -15.025, 11.275, 22.19, '#eceeed');
    hospital.box(16.45, 23.35, 1, 13.475, 11.675, 22.19, '#eceeed');
    hospital.panel('sterlingFront', 43.4, 23.4, 0, 11.7, 22.71);
    hospital.panel('sterlingSide', 45.4, 22.3, -21.72, 11.15, 0, -Math.PI / 2);
    hospital.panel('sterlingSide', 45.4, 22.3, 21.72, 11.15, 0, Math.PI / 2);
    // White relief frames and projecting balconies give real depth to the recesses.
    for (const [x, width, heights] of [
      [-16.95, 5.3, [5.1, 8.5, 11.9, 15.3, 18.7]],
      [11.05, 3.9, [6.1, 10.05, 14, 17.95]],
    ] as [number, number, number[]][]) {
      for (const y of heights) {
        hospital.box(width, 0.2, 0.7, x, y + 0.2, 22.95, '#f1f3ed');
        hospital.box(width, 0.045, 0.045, x, y + 1, 23.27, '#d9dedd');
        for (let t = -width / 2; t <= width / 2; t += 0.55) hospital.box(0.035, 0.8, 0.035, x + t, y + 0.6, 23.27, '#d9dedd');
      }
    }
    // Canopy and columns within the small forecourt, keeping service lane clear.
    hospital.box(14, 0.35, 3.2, -1.55, 4.6, 24, '#edf0eb');
    for (const x of [-7.5, 4.4]) {
      hospital.box(0.35, 4.4, 0.35, x, 2.2, 25.2, '#e8ebe7');
      hospital.collider(x, 2.2, 25.2, 0.35, 4.4, 0.35);
    }
    hospital.box(43.4, 0.08, 4, 0, 0.04, 24.75, '#aaa69b');
    hospital.box(2.5, 3.6, 1, -9.7, 1.8, 25.3, '#f1f1e9');
    hospital.panel('sterlingPylon', 2.5, 3.2, -9.7, 2, 25.82);
    hospital.collider(-9.7, 1.8, 25.3, 2.5, 3.6, 1);
    // Gold loop-bar railing with dark infill; 8 m entrance gap on central axis.
    for (let x = -21; x <= 21; x += 1.8) {
      if (x > -5.6 && x < 3) continue;
      hospital.box(1.65, 0.23, 0.5, x, 0.115, 26.65, '#dbba59');
      hospital.box(0.75, 0.235, 0.51, x - 0.4, 0.118, 26.65, '#303336');
      hospital.box(1.22, 0.85, 0.07, x, 1.12, 26.65, '#263039');
      for (const dx of [-0.7, 0.7]) hospital.pole(x + dx, 26.65, 1.85, 0.045, '#958054');
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.7, 1.8, 0), new THREE.Vector3(-0.62, 2.02, 0),
        new THREE.Vector3(0.62, 2.02, 0), new THREE.Vector3(0.7, 1.8, 0),
      ]);
      hospital.add(new THREE.TubeGeometry(curve, 10, 0.045, 5, false), this.mat('#958054'), x, 0, 26.65);
      hospital.collider(x, 0.9, 26.65, 1.7, 1.8, 0.15);
    }
    hospital.tree(-19.2, 24.9, 0.8);
    hospital.tree(18.5, 24.9, 0.85);
    hospital.collider(0, 11.15, 0, 43.4, 22.3, 45.4);
    hospital.proxy(43.4, 23.4, 45.4, 0, 0, '#e2e5e3');
    hospital.flush();
  }
}
