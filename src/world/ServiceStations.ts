import * as THREE from 'three';
import type { MapLoader } from './MapLoader';
import type { PoiData } from '../types/world';

export type ServiceKind = 'fuel' | 'repair' | 'clean';

export interface ServiceStation {
  id: string;
  kind: ServiceKind;
  name: string;
  x: number;
  z: number;
  roadName: string;
  marker: THREE.Mesh;
}

const COLORS: Record<ServiceKind, number> = {
  fuel: 0xf59e0b,
  repair: 0x60a5fa,
  clean: 0x2dd4bf,
};

/**
 * World markers for paid vehicle services. Locations come from OSM fuel POIs
 * and the existing mapped workshop; each is snapped to a real carriageway.
 */
export class ServiceStations {
  private readonly stations: ServiceStation[] = [];
  private pulse = 0;

  constructor(private readonly scene: THREE.Scene) {}

  public init(map: MapLoader): void {
    this.stations.length = 0;
    const pois: PoiData[] = map.getPois();
    const seeds: Array<{ id: string; kind: ServiceKind; name: string; x: number; z: number }> = [];

    for (const poi of pois) {
      if (poi.category !== 'fuel') continue;
      seeds.push({ id: `fuel-${poi.id}`, kind: 'fuel', name: poi.name, x: poi.x, z: poi.z });
    }
    // Existing mapped/fictional workshop from the shop system seed in main.ts.
    seeds.push({ id: 'garage-kalawad', kind: 'repair', name: 'Patel Auto Care & Tuning', x: -520, z: 140 });
    seeds.push({ id: 'wash-gandhigram', kind: 'clean', name: 'Gandhigram Car Wash', x: -2060, z: -1010 });

    for (const seed of seeds) {
      const road = map.findNearestRoadInfo(seed.x, seed.z);
      if (!Number.isFinite(road.dist) || road.dist > 150) continue;
      const marker = this.createMarker(road.x, road.z, COLORS[seed.kind]);
      this.stations.push({
        id: seed.id,
        kind: seed.kind,
        name: seed.name,
        x: road.x,
        z: road.z,
        roadName: road.name || 'Rajkot street',
        marker,
      });
    }
  }

  private createMarker(x: number, z: number, color: number): THREE.Mesh {
    const geo = new THREE.OctahedronGeometry(0.85, 0);
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 });
    const marker = new THREE.Mesh(geo, mat);
    marker.position.set(x, 2.3, z);
    this.scene.add(marker);
    return marker;
  }

  public getStations(): ServiceStation[] {
    return [...this.stations];
  }

  public getNearby(x: number, z: number, radius = 13): ServiceStation | null {
    let best: ServiceStation | null = null;
    let bestDist = radius;
    for (const station of this.stations) {
      const d = Math.hypot(station.x - x, station.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = station;
      }
    }
    return best;
  }

  public update(dt: number): void {
    this.pulse += dt;
    for (const station of this.stations) {
      station.marker.rotation.y += dt * 1.6;
      station.marker.position.y = 2.2 + Math.sin(this.pulse * 2.6 + station.x) * 0.22;
    }
  }
}
