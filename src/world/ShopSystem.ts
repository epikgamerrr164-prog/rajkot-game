import * as THREE from 'three';
import type { MapLoader } from './MapLoader';

export interface ShopItem {
  id: string;
  name: string;
  price: number;
  description: string;
  effect: 'sprint_boost' | 'vehicle_tune' | 'monsoon_gear' | 'souvenir' | 'food' | 'drink' | 'clothing' | 'accessory';
  /** Health restored when a food or drink item is consumed. */
  nutrition?: number;
  /** Stamina restored when a food or drink item is consumed. */
  stamina?: number;
}

export interface CityShop {
  id: string;
  name: string;
  gujaratiName: string;
  category: string;
  x: number;
  z: number;
  openHour: number;
  closeHour: number;
  isOpenNow?: boolean;
  items: ShopItem[];
  ringMesh: THREE.Mesh;
  markerMesh: THREE.Mesh;
}

export class ShopSystem {
  private readonly scene: THREE.Scene;
  private readonly shops: CityShop[] = [];
  private pulseTime = 0;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  public initNearRoads(mapLoader: MapLoader, spawnRoadX: number, spawnRoadZ: number): void {
    this.shops.length = 0;

    const specs: Array<{
      id: string;
      name: string;
      gujaratiName: string;
      category: string;
      seedX: number;
      seedZ: number;
      sideMult: number;
      accentHex: number;
      items: ShopItem[];
    }> = [
      {
        id: 'shop-farsan-racecourse',
        name: 'Rajkot Farsan & Tea Stall',
        gujaratiName: 'રાજકોટ ફરસાણ & ચા',
        category: 'Farsan & Chai',
        seedX: spawnRoadX - 18,
        seedZ: spawnRoadZ + 12,
        sideMult: 1,
        accentHex: 0x22c55e,
        items: [
          {
            id: 'masala-chai',
            name: 'Adrak Masala Chai',
            price: 40,
            description: 'Refreshes energy & +20% Sprint Speed boost.',
            effect: 'sprint_boost',
          },
          {
            id: 'ganthiya-jalebi',
            name: 'Rajkot Ganthiya & Jalebi',
            price: 90,
            description: 'Classic morning snack + Sprint Speed boost.',
            effect: 'sprint_boost',
          },
          {
            id: 'mithai-box',
            name: 'Kathiyawadi Mithai Box',
            price: 180,
            description: 'Collectible Rajkot city souvenir.',
            effect: 'souvenir',
          },
          {
            id: 'vada-pav',
            name: 'Rajkot Vada Pav',
            price: 60,
            description: 'Fresh vada pav. Restores 28 health when eaten.',
            effect: 'food',
            nutrition: 28,
            stamina: 10,
          },
          {
            id: 'nimbu-pani',
            name: 'Nimbu Pani',
            price: 25,
            description: 'Sweet lime cooler. Restores 12 health and 18 stamina.',
            effect: 'drink',
            nutrition: 12,
            stamina: 18,
          },
        ],
      },
      {
        id: 'shop-chai-yagnik',
        name: 'Yagnik Road Night Cafe',
        gujaratiName: 'યાજ્ઞિક રોડ ચા & નાસ્તો',
        category: 'Street Food',
        seedX: 255,
        seedZ: 210,
        sideMult: -1,
        accentHex: 0xf59e0b,
        items: [
          {
            id: 'dabeli-combo',
            name: 'Kutchi Dabeli & Chaas',
            price: 70,
            description: 'Quick snack with +20% Sprint Speed boost.',
            effect: 'sprint_boost',
          },
          {
            id: 'raincoat-kit',
            name: 'Monsoon Raincoat Pack',
            price: 150,
            description: 'Stay dry in Rajkot thunderstorms.',
            effect: 'monsoon_gear',
          },
        ],
      },
      {
        id: 'shop-garage-kalawad',
        name: 'Patel Auto Care & Tuning',
        gujaratiName: 'પટેલ ઓટો કેર',
        category: 'Vehicle Workshop',
        seedX: -520,
        seedZ: 140,
        sideMult: 1,
        accentHex: 0x38bdf8,
        items: [
          {
            id: 'engine-tune',
            name: 'Turbo Engine Tune-Up',
            price: 250,
            description: '+18% acceleration & +20 km/h top speed on your active/next vehicle.',
            effect: 'vehicle_tune',
          },
          {
            id: 'all-weather-tires',
            name: 'Monsoon Raincoat + Grip Kit',
            price: 160,
            description: 'Equips waterproof gear & workshop badge.',
            effect: 'monsoon_gear',
          },
        ],
      },
      {
        id: 'shop-jubilee-bazaar',
        name: 'Jubilee Chowk Bazaar',
        gujaratiName: 'જ્યુબિલી બજાર',
        category: 'Market & Gear',
        seedX: 740,
        seedZ: -180,
        sideMult: 1,
        accentHex: 0xa855f7,
        items: [
          {
            id: 'monsoon-umbrella',
            name: 'Jubilee Monsoon Umbrella',
            price: 140,
            description: 'Unlock storm gear for rainy weather.',
            effect: 'monsoon_gear',
          },
          {
            id: 'patola-gift',
            name: 'Saurashtra Patola Gift',
            price: 280,
            description: 'Rare local craft collectible.',
            effect: 'souvenir',
          },
          {
            id: 'cotton-kurta',
            name: 'Kathiyawadi Cotton Kurta',
            price: 450,
            description: 'Light cotton kurta for Rajkot summers. Kept in your bag.',
            effect: 'clothing',
          },
          {
            id: 'sunglasses',
            name: 'Sitaram Nagar Sunglasses',
            price: 220,
            description: 'Polarised sunglasses for bright afternoons. Kept in your bag.',
            effect: 'accessory',
          },
        ],
      },
    ];

    for (const s of specs) {
      const road = mapLoader.findNearestRoadInfo(s.seedX, s.seedZ, true);
      const sideX = Math.cos(road.heading) * 6.2 * s.sideMult;
      const sideZ = -Math.sin(road.heading) * 6.2 * s.sideMult;
      const sx = road.x + sideX;
      const sz = road.z + sideZ;

      const { ringMesh, markerMesh } = this.createShopKiosk(
        sx,
        sz,
        road.heading,
        s.name,
        s.gujaratiName,
        s.accentHex
      );

      const isCafe = s.id.includes('chai') || s.id.includes('farsan');
      this.shops.push({
        id: s.id,
        name: s.name,
        gujaratiName: s.gujaratiName,
        category: s.category,
        x: sx,
        z: sz,
        openHour: isCafe ? 6.0 : 8.5,
        closeHour: isCafe ? 23.5 : 21.5,
        isOpenNow: true,
        items: s.items,
        ringMesh,
        markerMesh,
      });
    }
  }

  private createShopKiosk(
    x: number,
    z: number,
    heading: number,
    name: string,
    gujarati: string,
    accentHex: number
  ): { ringMesh: THREE.Mesh; markerMesh: THREE.Mesh } {
    const kiosk = new THREE.Group();
    kiosk.position.set(x, 0, z);
    kiosk.rotation.y = heading;

    const accentCss = `#${accentHex.toString(16).padStart(6, '0')}`;
    const accentMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.58 });
    const counterMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65 });

    // Painted plaster stall wall texture with rolling shutter + grilled side windows,
    // so the kiosk looks like a real roadside shop from every direction.
    const wallCanvas = document.createElement('canvas');
    wallCanvas.width = 512;
    wallCanvas.height = 432;
    const wctx = wallCanvas.getContext('2d')!;
    wctx.fillStyle = '#efe7d7';
    wctx.fillRect(0, 0, 512, 432);
    for (let i = 0; i < 1600; i++) {
      const v = 200 + Math.floor(Math.random() * 38);
      wctx.fillStyle = `rgba(${v},${v - 8},${v - 22},0.20)`;
      wctx.fillRect(Math.random() * 512, Math.random() * 432, 2, 2);
    }
    // Painted accent plinth & parapet bands
    wctx.fillStyle = accentCss;
    wctx.fillRect(0, 0, 512, 34);
    wctx.fillRect(0, 398, 512, 34);
    wctx.fillStyle = 'rgba(15,23,42,0.28)';
    wctx.fillRect(0, 34, 512, 5);
    wctx.fillRect(0, 393, 512, 5);
    // Central rolling shutter
    const shG = wctx.createLinearGradient(0, 64, 0, 372);
    shG.addColorStop(0, '#9aa7b8');
    shG.addColorStop(0.5, '#c3cedb');
    shG.addColorStop(1, '#8794a6');
    wctx.fillStyle = shG;
    wctx.fillRect(140, 62, 232, 310);
    wctx.fillStyle = 'rgba(30,41,59,0.42)';
    for (let sy = 70; sy < 370; sy += 15) wctx.fillRect(144, sy, 224, 3);
    wctx.strokeStyle = '#475569';
    wctx.lineWidth = 6;
    wctx.strokeRect(140, 62, 232, 310);
    // Side grilled display windows
    for (const wx of [26, 396]) {
      wctx.fillStyle = '#475569';
      wctx.fillRect(wx - 4, 70, 92, 142);
      const wg = wctx.createLinearGradient(wx, 74, wx, 208);
      wg.addColorStop(0, '#2c4257');
      wg.addColorStop(1, '#162433');
      wctx.fillStyle = wg;
      wctx.fillRect(wx, 74, 84, 134);
      wctx.fillStyle = '#0f172a';
      for (let gx = wx + 10; gx < wx + 84; gx += 16) wctx.fillRect(gx, 74, 4, 134);
      wctx.fillRect(wx, 136, 84, 4);
    }
    // Colourful local product posters on the lower side walls
    const posterCols = ['#f59e0b', '#dc2626', '#16a34a', '#2563eb'];
    for (const px of [34, 404]) {
      wctx.fillStyle = '#f8fafc';
      wctx.fillRect(px, 244, 72, 110);
      wctx.fillStyle = posterCols[(px + accentHex) % posterCols.length];
      wctx.fillRect(px, 244, 72, 26);
      wctx.fillStyle = posterCols[(px + accentHex + 2) % posterCols.length];
      wctx.fillRect(px + 6, 280, 60, 30);
      wctx.fillStyle = 'rgba(30,41,59,0.55)';
      wctx.fillRect(px + 8, 320, 56, 5);
      wctx.fillRect(px + 8, 332, 40, 5);
    }
    const wallTex = new THREE.CanvasTexture(wallCanvas);
    wallTex.colorSpace = THREE.SRGBColorSpace;
    wallTex.anisotropy = 4;
    const wallMat = new THREE.MeshStandardMaterial({ map: wallTex, roughness: 0.82 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.7, 2.2), wallMat);
    body.position.set(0, 1.35, 0);
    body.castShadow = true;
    body.receiveShadow = true;

    // Overhanging roof slab + trim
    const roof = new THREE.Mesh(new THREE.BoxGeometry(3.64, 0.2, 2.76), accentMat);
    roof.position.set(0, 2.8, 0);
    roof.castShadow = true;

    // Bilingual Gujarati + English illuminated shop fascia
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 6;
    ctx.strokeRect(4, 4, 504, 120);
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 36px "Nirmala UI", "Shruti", "Noto Sans Gujarati", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(gujarati, 256, 56, 480);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 25px "Segoe UI", sans-serif';
    ctx.fillText(name, 256, 100, 480);

    const signTex = new THREE.CanvasTexture(canvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.42,
      roughness: 0.4,
    });

    kiosk.add(body, roof);

    // Front (counter side) and back both get a signboard and awning
    for (const side of [-1, 1]) {
      const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(3.06, 0.74), signMat);
      signBoard.position.set(0, 2.02, side * 1.115);
      signBoard.rotation.y = side === -1 ? Math.PI : 0;
      kiosk.add(signBoard);

      const awning = new THREE.Mesh(new THREE.BoxGeometry(3.44, 0.14, 0.95), accentMat);
      awning.position.set(0, 2.56, side * 1.32);
      awning.rotation.x = side === -1 ? 0.22 : -0.22;
      awning.castShadow = true;
      kiosk.add(awning);
    }

    const counter = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 0.5), counterMat);
    counter.position.set(0, 0.45, -1.25);
    counter.castShadow = true;
    kiosk.add(counter);
    this.scene.add(kiosk);

    // Glowing sidewalk trigger ring directly in front of the counter
    const rx = x - Math.sin(heading) * 2.5;
    const rz = z - Math.cos(heading) * 2.5;
    const ringGeo = new THREE.RingGeometry(1.4, 2.1, 24);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: accentHex,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.82,
    });
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.position.set(rx, 0.14, rz);
    this.scene.add(ringMesh);

    const markerGeo = new THREE.OctahedronGeometry(0.45, 0);
    const markerMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
    const markerMesh = new THREE.Mesh(markerGeo, markerMat);
    markerMesh.position.set(rx, 2.0, rz);
    this.scene.add(markerMesh);

    return { ringMesh, markerMesh };
  }

  public getShops(): CityShop[] {
    return this.shops;
  }

  public getNearbyShop(playerX: number, playerZ: number): CityShop | null {
    let best: CityShop | null = null;
    let bestD = 5.4;
    for (const s of this.shops) {
      const d = Math.hypot(s.ringMesh.position.x - playerX, s.ringMesh.position.z - playerZ);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  public update(dt: number, timeHours = 12): void {
    this.pulseTime += dt;
    const sc = 1 + Math.sin(this.pulseTime * 4) * 0.1;
    for (const s of this.shops) {
      const open = timeHours >= s.openHour && timeHours <= s.closeHour;
      s.isOpenNow = open;
      const ringMat = s.ringMesh.material as THREE.MeshBasicMaterial;
      ringMat.opacity = open ? 0.82 : 0.22;
      s.markerMesh.visible = open;
      s.ringMesh.scale.set(open ? sc : 0.85, open ? sc : 0.85, 1);
      if (open) {
        s.markerMesh.rotation.y += dt * 2.0;
        s.markerMesh.position.y = 1.9 + Math.sin(this.pulseTime * 3.2) * 0.2;
      }
    }
  }
}
