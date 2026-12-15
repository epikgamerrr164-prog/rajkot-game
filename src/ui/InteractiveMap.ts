import type { MapLoader } from '../world/MapLoader';
import type { PoiData, RoadData } from '../types/world';
import type { DrivableVehicle } from '../vehicles/VehicleManager';
import type { NavTarget } from './MinimapAndNav';

/** Road styling shared by the full-screen GPS map and the HUD minimap. */
export function getRoadMapStyle(road: RoadData, scale: number, minWidth: number): {
  color: string;
  width: number;
  major: boolean;
} {
  const hw = road.highway;
  const isMajor = hw === 'trunk' || hw === 'primary' || hw === 'motorway' || hw === 'secondary';
  const isTertiary = hw === 'tertiary';
  const width = Math.max(minWidth, road.width * scale * 0.72);
  let color: string;
  if (road.bridge) color = '#f59e0b';
  else if (hw === 'motorway' || hw === 'trunk') color = '#a9bad2';
  else if (hw === 'primary') color = '#8ea2bd';
  else if (hw === 'secondary') color = '#7388a4';
  else if (isTertiary) color = '#5a6e88';
  else color = '#44556d';
  return { color, width, major: isMajor };
}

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

  // Static layer cache (grid, parks, buildings, roads) so hover / pan overlays stay fast
  private staticCanvas: HTMLCanvasElement | null = null;
  private staticKey = '';
  private hoverRaf = 0;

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
    this.hoverWorld = null;
    this.hoveredPoi = null;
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
      this.staticKey = '';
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
      if (p.x < wx - hitRadiusWorld || p.x > wx + hitRadiusWorld) continue;
      if (p.z < wz - hitRadiusWorld || p.z > wz + hitRadiusWorld) continue;
      const d = Math.hypot(p.x - wx, p.z - wz);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private scheduleHoverRender(): void {
    if (this.hoverRaf) return;
    this.hoverRaf = requestAnimationFrame(() => {
      this.hoverRaf = 0;
      this.render();
    });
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
        // Clamp panning to the 10x10 km city plus a small margin
        this.centerX = Math.max(-5400, Math.min(5400, this.centerX));
        this.centerZ = Math.max(-5400, Math.min(5400, this.centerZ));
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
        this.scheduleHoverRender();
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

  private buildStaticLayer(w: number, h: number, s: number): void {
    if (!this.staticCanvas) this.staticCanvas = document.createElement('canvas');
    const sc = this.staticCanvas;
    if (sc.width !== w || sc.height !== h) {
      sc.width = w;
      sc.height = h;
    }
    const ctx = sc.getContext('2d')!;
    const toScreenX = (wx: number) => w * 0.5 + (wx - this.centerX) * s;
    const toScreenY = (wz: number) => h * 0.5 + (wz - this.centerZ) * s;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#0b1220';
    ctx.fillRect(0, 0, w, h);

    const manifest = this.mapLoader.getManifest();
    const minWX = this.centerX - (w * 0.5) / s;
    const maxWX = this.centerX + (w * 0.5) / s;
    const minWZ = this.centerZ - (h * 0.5) / s;
    const maxWZ = this.centerZ + (h * 0.5) / s;

    // 1. 1 km x 1 km Grid & streamed-chunk shading
    if (manifest) {
      const cs = manifest.chunkSize;
      for (const ch of Object.values(manifest.chunks)) {
        const x0 = ch.cx * cs;
        const z0 = ch.cz * cs;
        if (x0 > maxWX || x0 + cs < minWX || z0 > maxWZ || z0 + cs < minWZ) continue;
        const loaded = this.mapLoader.isLoadedKey(`c_${ch.cx}_${ch.cz}`);
        ctx.fillStyle = loaded ? 'rgba(30, 41, 59, 0.24)' : 'rgba(15, 23, 42, 0.5)';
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

    // 2. Parks & Water (O(1) spatial cells)
    const pad = 250;
    for (const area of this.mapLoader.getAreasInBounds(minWX - pad, maxWX + pad, minWZ - pad, maxWZ + pad)) {
      if (area.ring.length < 3) continue;
      ctx.beginPath();
      ctx.moveTo(toScreenX(area.ring[0][0]), toScreenY(area.ring[0][1]));
      for (let i = 1; i < area.ring.length; i++) {
        ctx.lineTo(toScreenX(area.ring[i][0]), toScreenY(area.ring[i][1]));
      }
      ctx.closePath();
      ctx.fillStyle =
        area.kind === 'water'
          ? 'rgba(56, 189, 248, 0.42)'
          : area.kind === 'park' || area.kind === 'garden' || area.kind === 'playground'
            ? 'rgba(74, 222, 128, 0.24)'
            : 'rgba(100, 116, 139, 0.16)';
      ctx.fill();
    }

    // 3. Real building blocks (all 98k OSM + Overture footprints, streamed-independent)
    const bPad = 40;
    if (s >= 0.1) {
      const blocks = this.mapLoader.getBuildingsInBounds(
        minWX - bPad,
        maxWX + bPad,
        minWZ - bPad,
        maxWZ + bPad
      );
      if (blocks.length > 0) {
        ctx.beginPath();
        for (const [cx, cz, hx, hz] of blocks) {
          const sx = toScreenX(cx - hx);
          const sy = toScreenY(cz - hz);
          const rw = Math.max(1, hx * 2 * s);
          const rh = Math.max(1, hz * 2 * s);
          ctx.rect(sx, sy, rw, rh);
        }
        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.fill();
        if (s >= 0.55) {
          ctx.strokeStyle = 'rgba(203, 213, 225, 0.22)';
          ctx.lineWidth = 0.6;
          ctx.stroke();
        }
      }
    }

    // 4. Roads & Flyovers – every OSM way (motorway → residential / service / living street)
    const roads = this.mapLoader.getRoadsInBounds(minWX - 120, maxWX + 120, minWZ - 120, maxWZ + 120);
    const local: RoadData[] = [];
    const mid: RoadData[] = [];
    const major: RoadData[] = [];
    for (const r of roads) {
      if (r.points.length < 2) continue;
      const hw = r.highway;
      if (hw === 'footway' || hw === 'path' || hw === 'cycleway' || hw === 'pedestrian') {
        local.push(r);
      } else if (hw === 'trunk' || hw === 'primary' || hw === 'motorway' || hw === 'secondary') {
        major.push(r);
      } else {
        mid.push(r);
      }
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const strokeRoads = (list: RoadData[], minWidth: number, casing: boolean) => {
      for (const road of list) {
        const st = getRoadMapStyle(road, s, minWidth);
        if (st.width < 0.6) continue;
        ctx.beginPath();
        ctx.moveTo(toScreenX(road.points[0][0]), toScreenY(road.points[0][1]));
        for (let i = 1; i < road.points.length; i++) {
          ctx.lineTo(toScreenX(road.points[i][0]), toScreenY(road.points[i][1]));
        }
        if (casing) {
          ctx.strokeStyle = 'rgba(11, 18, 32, 0.9)';
          ctx.lineWidth = st.width + 2.2;
          ctx.stroke();
        }
        ctx.strokeStyle = st.color;
        ctx.lineWidth = st.width;
        ctx.stroke();
      }
    };

    // Faint footpaths / service lanes first
    ctx.globalAlpha = 0.55;
    strokeRoads(local, 0.8, false);
    ctx.globalAlpha = 1;
    strokeRoads(mid, 1.0, false);
    strokeRoads(major, 1.4, true);

    // Starter 2x2 km & Full 10x10 km borders
    ctx.save();
    ctx.setLineDash([6, 4]);
    ctx.strokeStyle = 'rgba(255, 209, 102, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(toScreenX(-1000), toScreenY(-1000), 2000 * s, 2000 * s);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.strokeRect(toScreenX(-5000), toScreenY(-5000), 10000 * s, 10000 * s);
    ctx.restore();
  }

  public render(): void {
    const w = this.canvas.width;
    const h = this.canvas.height;
    const ctx = this.ctx;
    const s = this.zoom;

    const loadedCount = this.mapLoader.getLoadedChunks().length;
    const key = `${w}x${h}|${this.centerX.toFixed(2)}|${this.centerZ.toFixed(2)}|${s.toFixed(5)}|${loadedCount}|${this.mapLoader.getMapRevision()}`;
    if (key !== this.staticKey || !this.staticCanvas) {
      this.staticKey = key;
      this.buildStaticLayer(w, h, s);
    }
    ctx.clearRect(0, 0, w, h);
    if (this.staticCanvas) ctx.drawImage(this.staticCanvas, 0, 0);

    const toScreenX = (wx: number) => w * 0.5 + (wx - this.centerX) * s;
    const toScreenY = (wz: number) => h * 0.5 + (wz - this.centerZ) * s;

    // 5. Landmark / POI Pins
    const showLabels = s >= 0.18;
    ctx.font = '11px "Segoe UI", sans-serif';
    ctx.textBaseline = 'alphabetic';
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

      if (!isImportant && s < 0.24 && !isHovered) continue;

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

    // 5b. Rajkot Interactive Shops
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

    // 6. Active GPS Route
    if (this.activeDest && this.route.length >= 2) {
      ctx.strokeStyle = 'rgba(11, 18, 32, 0.85)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(toScreenX(this.playerX), toScreenY(this.playerZ));
      for (const [rx, rz] of this.route) {
        ctx.lineTo(toScreenX(rx), toScreenY(rz));
      }
      ctx.lineTo(toScreenX(this.activeDest.x), toScreenY(this.activeDest.z));
      ctx.stroke();

      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 3.2;
      ctx.stroke();
    }

    // 7. Active Destination Marker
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

    // 8. Parked Vehicles
    for (const v of this.vehicles) {
      const vx = toScreenX(v.chassisBody.position.x);
      const vy = toScreenY(v.chassisBody.position.z);
      ctx.fillStyle = v.kind === 'motorcycle' ? '#fb7185' : '#e2e8f0';
      ctx.fillRect(vx - 3, vy - 3, 6, 6);
    }

    // 9. Player Position Marker
    const plx = toScreenX(this.playerX);
    const ply = toScreenY(this.playerZ);
    ctx.fillStyle = '#22c55e';
    ctx.beginPath();
    ctx.arc(plx, ply, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();

    // 10. Hover reticle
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
