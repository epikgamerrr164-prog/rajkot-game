import * as THREE from 'three';
import type { MapLoader } from '../world/MapLoader';
import type { RoadData } from '../types/world';
import type { DrivableVehicle } from '../vehicles/VehicleManager';
import { getRoadMapStyle } from './InteractiveMap';
import { GANDHIGRAM_HOME } from '../world/GandhigramHome';

export interface NavTarget {
  name: string;
  x: number;
  z: number;
}

export class MinimapAndNav {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly mapLoader: MapLoader;
  private readonly scene: THREE.Scene;
  private readonly hospitals: NavTarget[];

  private target: NavTarget | null = null;
  private route: [number, number][] = [];
  private routeTimer = 0;
  private shops: { name: string; x: number; z: number }[] = [];

  private readonly routeLine: THREE.Line;
  private readonly targetBeacon: THREE.Mesh;

  constructor(canvas: HTMLCanvasElement, mapLoader: MapLoader, scene: THREE.Scene) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.mapLoader = mapLoader;
    this.scene = scene;
    this.hospitals = mapLoader.getPois().filter(poi => poi.category === 'hospital');

    // 3D GPS Route ribbon in world space
    const lineGeo = new THREE.BufferGeometry();
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
    });
    this.routeLine = new THREE.Line(lineGeo, lineMat);
    this.routeLine.visible = false;
    this.scene.add(this.routeLine);

    // Glowing vertical destination beacon
    const beaconGeo = new THREE.CylinderGeometry(1.4, 1.4, 48, 16, 1, true);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.targetBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.targetBeacon.visible = false;
    this.scene.add(this.targetBeacon);
  }

  public setDestination(target: NavTarget | null, fromX: number, fromZ: number): void {
    this.target = target;
    if (!target) {
      this.route = [];
      this.routeLine.visible = false;
      this.targetBeacon.visible = false;
      return;
    }

    this.recomputeRoute(fromX, fromZ);
    this.targetBeacon.position.set(target.x, 24, target.z);
    this.targetBeacon.visible = true;
  }

  public setShops(shops: { name: string; x: number; z: number }[]): void {
    this.shops = shops;
  }

  public getDestination(): NavTarget | null {
    return this.target;
  }

  public getRoute(): [number, number][] {
    return this.route;
  }

  private recomputeRoute(fromX: number, fromZ: number): void {
    if (!this.target) return;
    this.route = this.mapLoader.findRoute(fromX, fromZ, this.target.x, this.target.z);

    if (this.route.length >= 2) {
      const pts = [
        new THREE.Vector3(fromX, 0.35, fromZ),
        ...this.route.map(([x, z]) => new THREE.Vector3(x, 0.35, z)),
        new THREE.Vector3(this.target.x, 0.35, this.target.z),
      ];
      this.routeLine.geometry.dispose();
      this.routeLine.geometry = new THREE.BufferGeometry().setFromPoints(pts);
      this.routeLine.visible = true;
    }
  }

  public update(
    dt: number,
    playerX: number,
    playerZ: number,
    headingRad: number,
    vehicles: DrivableVehicle[],
    missionPoint?: { x: number; z: number } | null
  ): void {
    if (this.target) {
      const dist = Math.hypot(this.target.x - playerX, this.target.z - playerZ);
      if (dist < 14) {
        this.setDestination(null, playerX, playerZ);
      } else {
        this.routeTimer += dt;
        if (this.routeTimer > 1.2) {
          this.routeTimer = 0;
          this.recomputeRoute(playerX, playerZ);
        }
      }
    }

    this.drawMinimap(playerX, playerZ, headingRad, vehicles, missionPoint);
  }

  private drawMinimap(
    px: number,
    pz: number,
    headingRad: number,
    vehicles: DrivableVehicle[],
    missionPoint?: { x: number; z: number } | null
  ): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const radius = Math.min(w, h) * 0.5 - 2;
    const scale = 0.28; // pixels per meter (~340m radius visible)

    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, radius, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = '#101518';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    // Rotate map so player's facing direction is up
    ctx.rotate(headingRad);

    // World-space radius needed to cover the circular viewport plus padding
    const viewRange = radius / scale + 60;
    const minBX = px - viewRange;
    const maxBX = px + viewRange;
    const minBZ = pz - viewRange;
    const maxBZ = pz + viewRange;
    const clipR = radius + 24;

    // 1. Parks & Water (O(1) spatial cell query from full-city overview data)
    for (const area of this.mapLoader.getAreasInBounds(minBX, maxBX, minBZ, maxBZ)) {
      if (area.ring.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo((area.ring[0][0] - px) * scale, (area.ring[0][1] - pz) * scale);
      for (let i = 1; i < area.ring.length; i++) {
        ctx.lineTo((area.ring[i][0] - px) * scale, (area.ring[i][1] - pz) * scale);
      }
      ctx.closePath();
      ctx.fillStyle =
        area.kind === 'water'
          ? 'rgba(56, 189, 248, 0.45)'
          : area.kind === 'park' || area.kind === 'garden' || area.kind === 'playground'
            ? 'rgba(74, 222, 128, 0.26)'
            : 'rgba(100, 116, 139, 0.16)';
      ctx.fill();
    }

    // 2. Building blocks (real OSM + Overture footprints near the player)
    const blocks = this.mapLoader.getBuildingsInBounds(minBX, maxBX, minBZ, maxBZ);
    if (blocks.length > 0) {
      ctx.beginPath();
      for (const [bx, bz, hx, hz] of blocks) {
        const sx = (bx - px) * scale;
        const sz = (bz - pz) * scale;
        if (Math.abs(sx) > clipR || Math.abs(sz) > clipR) continue;
        ctx.rect(sx - Math.max(1, hx * scale), sz - Math.max(1, hz * scale), Math.max(1.6, hx * 2 * scale), Math.max(1.6, hz * 2 * scale));
      }
      ctx.fillStyle = 'rgba(148, 163, 184, 0.24)';
      ctx.fill();
    }

    // 3. Roads – every class, consistent with the full-screen GPS map
    const roads = this.mapLoader.getRoadsInBounds(minBX, maxBX, minBZ, maxBZ);
    const locals: RoadData[] = [];
    const majors: RoadData[] = [];
    for (const r of roads) {
      if (r.points.length < 2) continue;
      const hw = r.highway;
      if (hw === 'trunk' || hw === 'primary' || hw === 'motorway' || hw === 'secondary') majors.push(r);
      else locals.push(r);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const strokeSet = (list: RoadData[], minW: number, alpha: number) => {
      ctx.globalAlpha = alpha;
      for (const road of list) {
        const st = getRoadMapStyle(road, scale, minW);
        ctx.strokeStyle = st.color;
        ctx.lineWidth = st.width;
        ctx.beginPath();
        ctx.moveTo((road.points[0][0] - px) * scale, (road.points[0][1] - pz) * scale);
        for (let i = 1; i < road.points.length; i++) {
          ctx.lineTo((road.points[i][0] - px) * scale, (road.points[i][1] - pz) * scale);
        }
        ctx.stroke();
      }
    };
    strokeSet(locals, 1.1, 0.75);
    ctx.globalAlpha = 1;
    strokeSet(majors, 1.5, 1);

    // 4. Active GPS Route
    if (this.route.length >= 2 && this.target) {
      ctx.beginPath();
      ctx.moveTo(0, 0);
      for (const [rx, rz] of this.route) {
        ctx.lineTo((rx - px) * scale, (rz - pz) * scale);
      }
      ctx.lineTo((this.target.x - px) * scale, (this.target.z - pz) * scale);
      ctx.strokeStyle = 'rgba(16, 21, 24, 0.9)';
      ctx.lineWidth = 5.4;
      ctx.stroke();
      ctx.strokeStyle = '#e7af5d';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // 5. Shops & Parked Vehicles
    for (const hospital of this.hospitals) {
      const x = (hospital.x - px) * scale;
      const z = (hospital.z - pz) * scale;
      if (x * x + z * z > (clipR - 6) ** 2) continue;
      ctx.save();
      ctx.translate(x, z);
      ctx.rotate(-headingRad);
      ctx.fillStyle = '#263747';
      ctx.fillRect(-5, -5, 10, 10);
      ctx.fillStyle = '#b7e5ff';
      ctx.fillRect(-3.5, -1, 7, 2);
      ctx.fillRect(-1, -3.5, 2, 7);
      ctx.restore();
    }
    for (const s of this.shops) {
      const sx = (s.x - px) * scale;
      const sz = (s.z - pz) * scale;
      if (Math.abs(sx) > clipR || Math.abs(sz) > clipR) continue;
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(sx - 3.5, sz - 3.5, 7, 7);
    }
    for (const v of vehicles) {
      const vx = (v.chassisBody.position.x - px) * scale;
      const vz = (v.chassisBody.position.z - pz) * scale;
      if (Math.abs(vx) > clipR || Math.abs(vz) > clipR) continue;
      ctx.fillStyle = v.kind === 'motorcycle' ? '#fb7185' : '#e2e8f0';
      ctx.beginPath();
      ctx.arc(vx, vz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5b. Permanent Gandhigram Home House Icon (always shown on minimap or clamped to rim)
    {
      const hx = (GANDHIGRAM_HOME.x - px) * scale;
      const hz = (GANDHIGRAM_HOME.z - pz) * scale;
      const dist = Math.hypot(hx, hz);
      const drawR = Math.min(radius - 10, dist);
      const ang = Math.atan2(hz, hx);
      const dx = dist > 0.01 ? Math.cos(ang) * drawR : 0;
      const dz = dist > 0.01 ? Math.sin(ang) * drawR : 0;

      ctx.save();
      ctx.translate(dx, dz);
      // Counter-rotate icon upright relative to screen north if needed, or keep subtle upright home badge
      ctx.rotate(-headingRad);
      ctx.fillStyle = '#0f241f';
      ctx.strokeStyle = '#66a88c';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 7.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // House roof + body glyph
      ctx.fillStyle = '#a7f3d0';
      ctx.beginPath();
      ctx.moveTo(0, -4.4);
      ctx.lineTo(4.4, 0);
      ctx.lineTo(2.8, 0);
      ctx.lineTo(2.8, 3.8);
      ctx.lineTo(-2.8, 3.8);
      ctx.lineTo(-2.8, 0);
      ctx.lineTo(-4.4, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // 6. Mission / GPS Target Marker (clamped to circular minimap rim)
    const marker = missionPoint || this.target;
    if (marker) {
      const mx = (marker.x - px) * scale;
      const mz = (marker.z - pz) * scale;
      const clampedDist = Math.min(radius - 9, Math.hypot(mx, mz));
      const ang = Math.atan2(mz, mx);
      const drawX = Math.cos(ang) * clampedDist;
      const drawZ = Math.sin(ang) * clampedDist;

      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(drawX, drawZ, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#101518';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();
    ctx.restore();

    // Subtle circular ring + rotating North badge
    ctx.save();
    ctx.strokeStyle = 'rgba(229, 180, 106, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, radius - 1, 0, Math.PI * 2);
    ctx.stroke();

    const nx = w * 0.5 + Math.sin(headingRad) * (radius - 9);
    const ny = h * 0.5 - Math.cos(headingRad) * (radius - 9);
    ctx.fillStyle = '#101518';
    ctx.beginPath();
    ctx.arc(nx, ny, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#e7af5d';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#f59e0b';
    ctx.font = 'bold 8px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', nx, ny + 0.5);

    // 7. Player directional arrow at center
    ctx.translate(w * 0.5, h * 0.5);
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#101518';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(5.5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-5.5, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
