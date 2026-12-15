import type { MapLoader } from '../world/MapLoader';
import type { PoiData } from '../types/world';
import type { DrivableVehicle } from '../vehicles/VehicleManager';
import type { NavTarget } from './MinimapAndNav';

export class InteractiveMap {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly mapLoader: MapLoader;
  private readonly hoverEl: HTMLElement;
  private readonly onPickTarget: (target: NavTarget) => void;

  private centerX = 0;
  private centerZ = 0;
  private zoom = 0.24; // pixels per meter
  private isDragging = false;
  private dragMoved = false;
  private downX = 0;
  private downY = 0;
  private lastX = 0;
  private lastY = 0;
  private hoveredPoi: PoiData | null = null;
  private hoverWorld: { x: number; z: number } | null = null;

  private playerX = 0;
  private playerZ = 0;
  private vehicles: DrivableVehicle[] = [];
  private activeDest: NavTarget | null = null;
  private route: [number, number][] = [];
  private shops: { name: string; x: number; z: number }[] = [];

  public setShops(shops: { name: string; x: number; z: number }[]): void {
    this.shops = shops;
  }

  constructor(
    canvas: HTMLCanvasElement,
    hoverEl: HTMLElement,
    mapLoader: MapLoader,
    onPickTarget: (target: NavTarget) => void
  ) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.hoverEl = hoverEl;
    this.mapLoader = mapLoader;
    this.onPickTarget = onPickTarget;

    this.bindEvents();
  }

  public open(
    playerX: number,
    playerZ: number,
    vehicles: DrivableVehicle[],
    activeDest: NavTarget | null,
    route: [number, number][]
  ): void {
    this.playerX = playerX;
    this.playerZ = playerZ;
    this.vehicles = vehicles;
    this.activeDest = activeDest;
    this.route = route;
    this.centerX = playerX;
    this.centerZ = playerZ;
    this.resizeCanvas();
    this.render();
  }

  public syncState(
    playerX: number,
    playerZ: number,
    vehicles: DrivableVehicle[],
    activeDest: NavTarget | null,
    route: [number, number][]
  ): void {
    this.playerX = playerX;
    this.playerZ = playerZ;
    this.vehicles = vehicles;
    this.activeDest = activeDest;
    this.route = route;
    this.render();
  }

  public focusOn(x: number, z: number, zoomLevel = 0.42): void {
    this.centerX = x;
    this.centerZ = z;
    this.zoom = zoomLevel;
    this.render();
  }

  public zoomBy(factor: number): void {
    this.zoom = Math.max(0.06, Math.min(1.4, this.zoom * factor));
    this.render();
  }

  public resizeCanvas(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect) return;
    const w = Math.max(320, Math.floor(rect.width));
    const h = Math.max(300, Math.floor(rect.height));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  private screenToWorld(sx: number, sy: number): { x: number; z: number } {
    const w = this.canvas.width;
    const h = this.canvas.height;
    return {
      x: this.centerX + (sx - w * 0.5) / this.zoom,
      z: this.centerZ + (sy - h * 0.5) / this.zoom,
    };
  }

  private findPoiAt(wx: number, wz: number): PoiData | null {
    const hitRadiusWorld = 16 / this.zoom;
    let best: PoiData | null = null;
    let bestD = hitRadiusWorld;
    for (const p of this.mapLoader.getPois()) {
      const d = Math.hypot(p.x - wx, p.z - wz);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private bindEvents(): void {
    this.canvas.addEventListener('mousedown', (e) => {
      this.isDragging = true;
      this.dragMoved = false;
      this.downX = e.clientX;
      this.downY = e.clientY;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    });

    window.addEventListener('mousemove', (e) => {
      if (this.isDragging) {
        const dx = e.clientX - this.lastX;
        const dy = e.clientY - this.lastY;
        if (Math.hypot(e.clientX - this.downX, e.clientY - this.downY) > 5) {
          this.dragMoved = true;
        }
        this.centerX -= dx / this.zoom;
        this.centerZ -= dy / this.zoom;
        this.lastX = e.clientX;
        this.lastY = e.clientY;
        this.render();
        return;
      }

      if (e.target === this.canvas) {
        const rect = this.canvas.getBoundingClientRect();
        const wp = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
        this.hoverWorld = wp;
        this.hoveredPoi = this.findPoiAt(wp.x, wp.z);
        if (this.hoveredPoi) {
          this.hoverEl.textContent = `Click to set GPS: ${this.hoveredPoi.name} (${this.hoveredPoi.category})`;
          this.canvas.style.cursor = 'pointer';
        } else {
          const road = this.mapLoader.findNearestRoadInfo(wp.x, wp.z);
          this.hoverEl.textContent =
            road.dist < 60
              ? `Click to set GPS: ${road.name}`
              : `Click anywhere on map to set GPS waypoint`;
          this.canvas.style.cursor = 'crosshair';
        }
        this.render();
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (!this.isDragging) return;
      this.isDragging = false;
      if (this.dragMoved || e.target !== this.canvas) return;

      const rect = this.canvas.getBoundingClientRect();
      const wp = this.screenToWorld(e.clientX - rect.left, e.clientY - rect.top);
      const poi = this.findPoiAt(wp.x, wp.z);

      if (poi) {
        this.onPickTarget({ name: poi.name, x: poi.x, z: poi.z });
      } else {
        const road = this.mapLoader.findNearestRoadInfo(wp.x, wp.z);
        const label = road.dist < 85 ? `${road.name}` : 'Custom Map Pin';
        this.onPickTarget({ name: label, x: wp.x, z: wp.z });
      }
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const rect = this.canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const before = this.screenToWorld(mx, my);
        const factor = e.deltaY < 0 ? 1.18 : 0.85;
        this.zoom = Math.max(0.06, Math.min(1.4, this.zoom * factor));
        const after = this.screenToWorld(mx, my);
        // Zoom toward cursor position
        this.centerX += before.x - after.x;
        this.centerZ += before.z - after.z;
        this.render();
      },
      { passive: false }
    );
  }

  public render(): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const s = this.zoom;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, w, h);

    const toScreenX = (wx: number) => w * 0.5 + (wx - this.centerX) * s;
    const toScreenY = (wz: number) => h * 0.5 + (wz - this.centerZ) * s;

    // 1. 1 km x 1 km Grid & Boundaries (2x2 km Starter vs 10x10 km Full)
    const manifest = this.mapLoader.getManifest();
    const minWX = this.centerX - (w * 0.5) / s;
    const maxWX = this.centerX + (w * 0.5) / s;
    const minWZ = this.centerZ - (h * 0.5) / s;
    const maxWZ = this.centerZ + (h * 0.5) / s;

    if (manifest) {
      const cs = manifest.chunkSize;
      for (const ch of Object.values(manifest.chunks)) {
        const x0 = ch.cx * cs;
        const z0 = ch.cz * cs;
        const loaded = this.mapLoader.isLoadedKey(`c_${ch.cx}_${ch.cz}`);
        ctx.fillStyle = loaded ? 'rgba(30, 41, 59, 0.28)' : 'rgba(15, 23, 42, 0.55)';
        ctx.fillRect(toScreenX(x0), toScreenY(z0), cs * s, cs * s);
      }
    }

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.1)';
    ctx.lineWidth = 1;
    const gridWorld = 1000;
    for (let gx = Math.floor(minWX / gridWorld) * gridWorld; gx <= maxWX; gx += gridWorld) {
      const sx = toScreenX(gx);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
      ctx.stroke();
    }
    for (let gz = Math.floor(minWZ / gridWorld) * gridWorld; gz <= maxWZ; gz += gridWorld) {
      const sy = toScreenY(gz);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();
    }

    // 2. Parks & Water (O(1) spatial bounds)
    for (const area of this.mapLoader.getAreasInBounds(minWX - 300, maxWX + 300, minWZ - 300, maxWZ + 300)) {
      if (area.ring.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(toScreenX(area.ring[0][0]), toScreenY(area.ring[0][1]));
      for (let i = 1; i < area.ring.length; i++) {
        ctx.lineTo(toScreenX(area.ring[i][0]), toScreenY(area.ring[i][1]));
      }
      ctx.closePath();
      ctx.fillStyle =
        area.kind === 'water' ? 'rgba(56, 189, 248, 0.42)' : 'rgba(74, 222, 128, 0.25)';
      ctx.fill();
    }

    // 3. Roads & Flyovers (O(1) spatial bounds)
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const road of this.mapLoader.getRoadsInBounds(minWX - 200, maxWX + 200, minWZ - 200, maxWZ + 200)) {
      if (road.points.length < 2) continue;
      const isMajor =
        road.highway === 'trunk' || road.highway === 'primary' || road.highway === 'secondary';
      if (!isMajor && s < 0.14) continue;

      ctx.strokeStyle = road.bridge
        ? '#f59e0b'
        : isMajor
          ? '#64748b'
          : '#334155';
      ctx.lineWidth = Math.max(1, road.width * s * 0.72);
      ctx.beginPath();
      ctx.moveTo(toScreenX(road.points[0][0]), toScreenY(road.points[0][1]));
      for (let i = 1; i < road.points.length; i++) {
        ctx.lineTo(toScreenX(road.points[i][0]), toScreenY(road.points[i][1]));
      }
      ctx.stroke();
    }

    // Starter 2x2 km & Full 10x10 km borders
    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(toScreenX(-1000), toScreenY(-1000), 2000 * s, 2000 * s);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.strokeRect(toScreenX(-5000), toScreenY(-5000), 10000 * s, 10000 * s);
    ctx.restore();

    // 4. Landmark / POI Pins
    const showLabels = s >= 0.18;
    ctx.font = '11px "Segoe UI", sans-serif';
    for (const poi of this.mapLoader.getPois()) {
      const px = toScreenX(poi.x);
      const py = toScreenY(poi.z);
      if (px < -30 || px > w + 30 || py < -30 || py > h + 30) continue;

      const isHovered = this.hoveredPoi?.id === poi.id;
      const isImportant =
        poi.category === 'park' ||
        poi.category === 'museum' ||
        poi.category === 'cinema' ||
        poi.name.includes('KKV') ||
        poi.name.includes('Airport') ||
        poi.name.includes('Bus');

      if (!isImportant && s < 0.24) continue;

      ctx.fillStyle = isHovered ? '#38bdf8' : isImportant ? '#ffd166' : '#94a3b8';
      ctx.beginPath();
      ctx.arc(px, py, isHovered ? 6 : isImportant ? 4.5 : 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0b1220';
      ctx.lineWidth = 1.4;
      ctx.stroke();

      if (isHovered || (isImportant && showLabels)) {
        ctx.fillStyle = isHovered ? '#ffffff' : 'rgba(241, 245, 249, 0.85)';
        ctx.fillText(poi.name, px + 7, py + 4);
      }
    }

    // 4b. Rajkot Interactive Shops
    for (const sh of this.shops) {
      const sx = toScreenX(sh.x);
      const sy = toScreenY(sh.z);
      if (sx < -30 || sx > w + 30 || sy < -30 || sy > h + 30) continue;
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(sx - 5, sy - 5, 10, 10);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(sx - 5, sy - 5, 10, 10);
      if (showLabels) {
        ctx.fillStyle = '#86efac';
        ctx.font = 'bold 11px "Segoe UI", sans-serif';
        ctx.fillText(sh.name, sx + 8, sy + 4);
      }
    }

    // 5. Active GPS Route
    if (this.activeDest && this.route.length >= 2) {
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(toScreenX(this.playerX), toScreenY(this.playerZ));
      for (const [rx, rz] of this.route) {
        ctx.lineTo(toScreenX(rx), toScreenY(rz));
      }
      ctx.lineTo(toScreenX(this.activeDest.x), toScreenY(this.activeDest.z));
      ctx.stroke();
    }

    // 6. Active Destination Marker
    if (this.activeDest) {
      const dx = toScreenX(this.activeDest.x);
      const dy = toScreenY(this.activeDest.z);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(dx, dy, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 12px "Segoe UI", sans-serif';
      ctx.fillText(`★ ${this.activeDest.name}`, dx + 10, dy + 4);
    }

    // 7. Parked Vehicles
    for (const v of this.vehicles) {
      const vx = toScreenX(v.chassisBody.position.x);
      const vy = toScreenY(v.chassisBody.position.z);
      ctx.fillStyle = v.kind === 'motorcycle' ? '#fb7185' : '#e2e8f0';
      ctx.fillRect(vx - 3, vy - 3, 6, 6);
    }

    // 8. Player Position Marker
    const plx = toScreenX(this.playerX);
    const ply = toScreenY(this.playerZ);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(plx, ply, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 9. Hover reticle
    if (this.hoverWorld && !this.isDragging) {
      const hx = toScreenX(this.hoverWorld.x);
      const hy = toScreenY(this.hoverWorld.z);
      ctx.strokeStyle = 'rgba(255, 209, 102, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(hx, hy, 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}
