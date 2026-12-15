import * as THREE from 'three';
import type { MapLoader } from './MapLoader';

export interface ShopItem {
  id: string;
  name: string;
  price: number;
  description: string;
  effect: 'sprint_boost' | 'vehicle_tune' | 'monsoon_gear' | 'souvenir';
}

export interface CityShop {
  id: string;
  name: string;
  gujaratiName: string;
  category: string;
  x: number;
  z: number;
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

      this.shops.push({
        id: s.id,
        name: s.name,
        gujaratiName: s.gujaratiName,
        category: s.category,
        x: sx,
        z: sz,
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

    const wallMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.78 });
    const awningMat = new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.6 });
    const counterMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65 });

    const body = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.7, 2.2), wallMat);
    body.position.set(0, 1.35, 0);
    body.castShadow = true;
    body.receiveShadow = true;

    const awning = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.16, 1.15), awningMat);
    awning.position.set(0, 2.38, -1.35);
    awning.rotation.x = 0.22;

    const counter = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 0.5), counterMat);
    counter.position.set(0, 0.45, -1.25);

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
    ctx.font = 'bold 34px "Noto Sans Gujarati", "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(gujarati, 256, 56);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px "Segoe UI", sans-serif';
    ctx.fillText(name, 256, 100);

    const signTex = new THREE.CanvasTexture(canvas);
    signTex.colorSpace = THREE.SRGBColorSpace;
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      emissiveMap: signTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.42,
      roughness: 0.4,
    });
    const signBoard = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.8), signMat);
    signBoard.position.set(0, 2.85, -1.12);
    signBoard.rotation.y = Math.PI;

    kiosk.add(body, awning, counter, signBoard);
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

  public update(dt: number): void {
    this.pulseTime += dt;
    const sc = 1 + Math.sin(this.pulseTime * 4) * 0.1;
    for (const s of this.shops) {
      s.ringMesh.scale.set(sc, sc, 1);
      s.markerMesh.rotation.y += dt * 2.0;
      s.markerMesh.position.y = 1.9 + Math.sin(this.pulseTime * 3.2) * 0.2;
    }
  }
}
