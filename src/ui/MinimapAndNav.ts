import * as THREE from 'three';
import type { MapLoader } from '../world/MapLoader';
import type { DrivableVehicle } from '../vehicles/VehicleManager';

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
    const scale = 0.28; // pixels per meter (~375m radius visible)

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    // Rotate map so player's facing direction is up
    ctx.rotate(headingRad);

    const viewRange = (w * 0.75) / scale;
    const minBX = px - viewRange - 250;
    const maxBX = px + viewRange + 250;
    const minBZ = pz - viewRange - 250;
    const maxBZ = pz + viewRange + 250;

    // 1. Parks & Water (O(1) spatial cell query)
    for (const area of this.mapLoader.getAreasInBounds(minBX, maxBX, minBZ, maxBZ)) {
      if (area.ring.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo((area.ring[0][0] - px) * scale, (area.ring[0][1] - pz) * scale);
      for (let i = 1; i < area.ring.length; i++) {
        ctx.lineTo((area.ring[i][0] - px) * scale, (area.ring[i][1] - pz) * scale);
      }
      ctx.closePath();
      ctx.fillStyle = area.kind === 'water' ? 'rgba(56, 189, 248, 0.45)' : 'rgba(74, 222, 128, 0.28)';
      ctx.fill();
    }

    // 2. Roads (O(1) spatial cell query)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of this.mapLoader.getRoadsInBounds(minBX, maxBX, minBZ, maxBZ)) {
      if (road.points.length < 2) continue;

      const isMajor =
        road.highway === 'trunk' || road.highway === 'primary' || road.highway === 'secondary';
      ctx.strokeStyle = road.bridge
        ? '#f59e0b'
        : isMajor
          ? '#64748b'
          : '#334155';
      ctx.lineWidth = Math.max(1.2, road.width * scale * 0.75);
      ctx.beginPath();
      ctx.moveTo((road.points[0][0] - px) * scale, (road.points[0][1] - pz) * scale);
      for (let i = 1; i < road.points.length; i++) {
        ctx.lineTo((road.points[i][0] - px) * scale, (road.points[i][1] - pz) * scale);
      }
      ctx.stroke();
    }

    // 3. Active GPS Route
    if (this.route.length >= 2 && this.target) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      for (const [rx, rz] of this.route) {
        ctx.lineTo((rx - px) * scale, (rz - pz) * scale);
      }
      ctx.lineTo((this.target.x - px) * scale, (this.target.z - pz) * scale);
      ctx.stroke();
    }

    // 4. Parked Vehicles & Shops
    for (const s of this.shops) {
      const sx = (s.x - px) * scale;
      const sz = (s.z - pz) * scale;
      if (Math.abs(sx) > w * 0.6 || Math.abs(sz) > h * 0.6) continue;
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(sx - 3.5, sz - 3.5, 7, 7);
    }
    for (const v of vehicles) {
      const vx = (v.chassisBody.position.x - px) * scale;
      const vz = (v.chassisBody.position.z - pz) * scale;
      if (Math.abs(vx) > w * 0.6 || Math.abs(vz) > h * 0.6) continue;
      ctx.fillStyle = v.kind === 'motorcycle' ? '#fb7185' : '#e2e8f0';
      ctx.beginPath();
      ctx.arc(vx, vz, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. Mission / GPS Target Marker
    const marker = missionPoint || this.target;
    if (marker) {
      const mx = (marker.x - px) * scale;
      const mz = (marker.z - pz) * scale;
      const clampedDist = Math.min(w * 0.43, Math.hypot(mx, mz));
      const ang = Math.atan2(mz, mx);
      const drawX = Math.cos(ang) * clampedDist;
      const drawZ = Math.sin(ang) * clampedDist;

      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.arc(drawX, drawZ, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.restore();

    // 6. Player directional arrow at center
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.fillStyle = '#38bdf8';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(6, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
