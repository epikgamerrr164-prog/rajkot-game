import * as THREE from 'three';
import type { Mission, PoiData } from '../types/world';
import type { MinimapAndNav } from '../ui/MinimapAndNav';

export interface MissionState {
  active: Mission | null;
  waypointIndex: number;
  timeRemaining: number;
  completedIds: Set<string>;
}

export class MissionSystem {
  private readonly scene: THREE.Scene;
  private readonly nav: MinimapAndNav;
  private readonly ringMesh: THREE.Mesh;
  private readonly beamMesh: THREE.Mesh;
  private readonly missions: Mission[] = [];

  public readonly state: MissionState = {
    active: null,
    waypointIndex: 0,
    timeRemaining: 0,
    completedIds: new Set(),
  };

  private onToast: (msg: string) => void;
  private onReward?: (rupees: number, missionId: string) => void;
  private pulseTime = 0;

  constructor(
    scene: THREE.Scene,
    nav: MinimapAndNav,
    onToast: (msg: string) => void,
    onReward?: (rupees: number, missionId: string) => void
  ) {
    this.scene = scene;
    this.nav = nav;
    this.onToast = onToast;
    this.onReward = onReward;

    const ringGeo = new THREE.RingGeometry(4.2, 5.5, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
    });
    this.ringMesh = new THREE.Mesh(ringGeo, ringMat);
    this.ringMesh.position.y = 0.25;
    this.ringMesh.visible = false;

    const beamGeo = new THREE.CylinderGeometry(2.2, 2.2, 36, 16, 1, true);
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.beamMesh = new THREE.Mesh(beamGeo, beamMat);
    this.beamMesh.position.y = 18;
    this.beamMesh.visible = false;

    this.scene.add(this.ringMesh, this.beamMesh);
  }

  public initFromPois(pois: PoiData[]): void {
    this.missions.length = 0;

    const findPoi = (substr: string, fallbackX: number, fallbackZ: number) => {
      const hit = pois.find((p) => p.name.toLowerCase().includes(substr.toLowerCase()));
      return hit ? { x: hit.x, z: hit.z } : { x: fallbackX, z: fallbackZ };
    };

    const raceCourse = findPoi('Race Course Park', -134, -405);
    const watson = findPoi('Watson Museum', 1019, -469);
    const shastri = findPoi('Shastri Maidan', 760, 140);
    const busStation = findPoi('Rajkot New Bus Station', 760, 60);
    const galaxy = findPoi('Galaxy Cinema', 8, -380);
    const cricket = findPoi('Madhavrao', -310, -660);
    const kkv = findPoi('KKV Hall', -2006, 1081);
    const airport = findPoi('Rajkot Airport Terminal', -1006, -1419);
    const bhakti = findPoi('Bhakti Nagar', 2000, 2080);

    this.missions.push(
      {
        id: 'heritage-tour',
        title: 'Heritage Explorer',
        description: 'Visit Race Course Park, Watson Museum & Shastri Maidan.',
        type: 'visit',
        waypoints: [
          { name: 'Race Course Monument', ...raceCourse, radius: 20 },
          { name: 'Watson Museum (Jubilee Park)', ...watson, radius: 22 },
          { name: 'Shastri Maidan', ...shastri, radius: 24 },
        ],
        rewardText: 'Heritage Tour Complete! (+₹400)',
        rewardRupees: 400,
      },
      {
        id: 'yagnik-express',
        title: 'Yagnik Road Express',
        description: 'Deliver an urgent parcel from Rajkot Bus Station to Galaxy Cinema in 90s.',
        type: 'delivery',
        timeLimitSec: 90,
        waypoints: [
          { name: 'Pickup: Rajkot New Bus Station', ...busStation, radius: 18 },
          { name: 'Drop-off: Galaxy Cinema (Race Course)', ...galaxy, radius: 18 },
        ],
        rewardText: 'Parcel Delivered! (+₹550)',
        rewardRupees: 550,
      },
      {
        id: 'farsan-auto-fare',
        title: 'Farsan & Tea Express',
        description: 'Run snacks from Race Course Farsan Stall to Yagnik Road Cafe.',
        type: 'delivery',
        timeLimitSec: 95,
        waypoints: [
          { name: 'Pickup: Race Course Farsan Stall', x: -45, z: -360, radius: 18 },
          { name: 'Drop-off: Yagnik Road Night Cafe', x: 255, z: 210, radius: 22 },
        ],
        rewardText: 'Farsan Delivered! (+₹450)',
        rewardRupees: 450,
      },
      {
        id: 'race-course-sprint',
        title: 'Race Course Time Trial',
        description: 'Hit all 4 checkpoints around Race Course Ring Road in 80s.',
        type: 'timetrial',
        timeLimitSec: 80,
        waypoints: [
          { name: 'Checkpoint 1: Bal Bhavan', ...findPoi('Bal Bhavan', -316, -340), radius: 20 },
          { name: 'Checkpoint 2: Cricket Ground', ...cricket, radius: 20 },
          { name: 'Checkpoint 3: Nehru Udhyan', ...findPoi('Nehru Udhyan', -120, -756), radius: 20 },
          { name: 'Finish: Race Course Park', ...raceCourse, radius: 20 },
        ],
        rewardText: 'Race Course Sprint Cleared! (+₹650)',
        rewardRupees: 650,
      },
      {
        id: 'grand-rajkot',
        title: 'Grand 10km Rajkot Tour',
        description: 'Drive across KKV Hall (Kalawad Rd), Rajkot Airport Terminal & Bhakti Nagar.',
        type: 'visit',
        waypoints: [
          { name: 'KKV Hall (Kalawad Road)', ...kkv, radius: 38 },
          { name: 'Rajkot Airport Terminal', ...airport, radius: 42 },
          { name: 'Bhakti Nagar (East Rajkot)', ...bhakti, radius: 48 },
        ],
        rewardText: 'Master of 10km Rajkot! (+₹1200)',
        rewardRupees: 1200,
      }
    );
  }

  public setCompletedIds(ids: string[]): void {
    this.state.completedIds = new Set(ids);
  }

  public getMissions(): Mission[] {
    return this.missions;
  }

  public startMission(id: string, playerX: number, playerZ: number): void {
    const m = this.missions.find((x) => x.id === id);
    if (!m) return;
    if (this.state.completedIds.has(m.id)) {
      this.onToast(`${m.title} is already completed — reward already paid`);
      return;
    }
    if (this.state.active) {
      this.onToast('Finish or cancel your current mission first');
      return;
    }
    this.state.active = m;
    this.state.waypointIndex = 0;
    this.state.timeRemaining = m.timeLimitSec ?? 0;

    const wp = m.waypoints[0];
    this.placeMarker(wp.x, wp.z);
    this.nav.setDestination({ name: wp.name, x: wp.x, z: wp.z }, playerX, playerZ);
    this.onToast(`Mission Started: ${m.title}`);
  }

  public cancelMission(playerX: number, playerZ: number): void {
    this.state.active = null;
    this.ringMesh.visible = false;
    this.beamMesh.visible = false;
    this.nav.setDestination(null, playerX, playerZ);
  }

  public getActiveWaypoint(): { name: string; x: number; z: number } | null {
    if (!this.state.active) return null;
    return this.state.active.waypoints[this.state.waypointIndex] ?? null;
  }

  public update(dt: number, playerX: number, playerZ: number): void {
    this.pulseTime += dt;
    const m = this.state.active;
    if (!m) return;

    if (m.timeLimitSec) {
      this.state.timeRemaining -= dt;
      if (this.state.timeRemaining <= 0) {
        this.onToast(`Time Up: ${m.title} failed! Try again.`);
        this.cancelMission(playerX, playerZ);
        return;
      }
    }

    const scale = 1 + Math.sin(this.pulseTime * 5) * 0.12;
    this.ringMesh.scale.set(scale, scale, 1);

    const wp = m.waypoints[this.state.waypointIndex];
    const dist = Math.hypot(wp.x - playerX, wp.z - playerZ);
    if (dist <= (wp.radius ?? 16)) {
      this.state.waypointIndex++;
      if (this.state.waypointIndex >= m.waypoints.length) {
        const alreadyPaid = this.state.completedIds.has(m.id);
        this.state.completedIds.add(m.id);
        if (!alreadyPaid && m.rewardRupees && this.onReward) {
          this.onReward(m.rewardRupees, m.id);
        }
        this.onToast(alreadyPaid ? `${m.title} repeated — no extra reward` : `★ ${m.rewardText}`);
        this.cancelMission(playerX, playerZ);
      } else {
        const nextWp = m.waypoints[this.state.waypointIndex];
        this.placeMarker(nextWp.x, nextWp.z);
        this.nav.setDestination({ name: nextWp.name, x: nextWp.x, z: nextWp.z }, playerX, playerZ);
        this.onToast(`Checkpoint reached! Next: ${nextWp.name}`);
      }
    }
  }

  private placeMarker(x: number, z: number): void {
    this.ringMesh.position.set(x, 0.25, z);
    this.ringMesh.visible = true;
    this.beamMesh.position.set(x, 18, z);
    this.beamMesh.visible = true;
  }
}
