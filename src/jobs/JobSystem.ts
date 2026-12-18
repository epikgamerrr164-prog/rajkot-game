import * as THREE from 'three';
import type { Economy } from '../economy/Economy';
import type { MapLoader } from '../world/MapLoader';
import type { PoiData } from '../types/world';
import type { MinimapAndNav } from '../ui/MinimapAndNav';
import type { CityShop } from '../world/ShopSystem';

export type JobType = 'food' | 'taxi' | 'courier';
export type JobVehicle = 'car-hatch' | 'bike-sport' | 'any';

export interface JobLocation {
  name: string;
  x: number;
  z: number;
  roadName: string;
}

export interface JobOffer {
  id: string;
  type: JobType;
  title: string;
  description: string;
  pickup: JobLocation;
  dropoff: JobLocation;
  distanceMeters: number;
  reward: number;
  tier: 1 | 2 | 3;
  timeLimitSec?: number;
  vehicle: JobVehicle;
  seed: number;
}

export interface ActiveJob {
  offer: JobOffer;
  stage: 'pickup' | 'dropoff';
  elapsed: number;
  sincePickup: number;
}

export interface JobStats {
  completed: Record<JobType, number>;
  earnings: Record<JobType, number>;
  bestRating: Record<JobType, number>;
}

export interface JobMessage {
  id: string;
  from: string;
  body: string;
  at: string;
}

export interface JobSnapshot {
  seed: number;
  activeJob: ActiveJob | null;
  stats: JobStats;
  messages: JobMessage[];
}

export interface JobCallbacks {
  toast: (message: string) => void;
  notify: (title: string, body: string) => void;
  chime: () => void;
}

const REACH = 14;
const TITLES: Record<JobType, string> = {
  food: 'Food Delivery',
  taxi: 'Taxi Fare',
  courier: 'Courier Parcel',
};
const DISPATCHERS: Record<JobType, string> = {
  food: 'Rajkot Eats · Dispatch',
  taxi: 'Rajkot Taxi Union',
  courier: 'Rajkot Courier Desk',
};

function emptyStats(): JobStats {
  return {
    completed: { food: 0, taxi: 0, courier: 0 },
    earnings: { food: 0, taxi: 0, courier: 0 },
    bestRating: { food: 0, taxi: 0, courier: 0 },
  };
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function roadside(map: MapLoader, name: string, x: number, z: number): JobLocation | null {
  const road = map.findNearestRoadInfo(x, z);
  if (!Number.isFinite(road.dist) || road.dist > 130) return null;
  return { name, x: road.x, z: road.z, roadName: road.name || 'Rajkot street' };
}

/** Small deterministic PRNG so the same seed always recreates the same offers after loading. */
function makeRandom(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class JobSystem {
  private readonly offers: JobOffer[] = [];
  private readonly stats: JobStats = emptyStats();
  private readonly messages: JobMessage[] = [];
  private active: ActiveJob | null = null;
  private seed = Date.now() & 0x7fffffff;
  private pulse = 0;
  private readonly marker = new THREE.Group();
  private readonly ring: THREE.Mesh;
  private readonly beam: THREE.Mesh;

  constructor(
    scene: THREE.Scene,
    private readonly map: MapLoader,
    private readonly economy: Economy,
    private readonly nav: MinimapAndNav,
    private readonly cb: JobCallbacks
  ) {
    const ringGeo = new THREE.RingGeometry(3.2, 4.6, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({
        color: 0x4ade80,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      })
    );
    this.ring.position.y = 0.28;
    this.beam = new THREE.Mesh(
      new THREE.CylinderGeometry(2, 2, 28, 12, 1, true),
      new THREE.MeshBasicMaterial({
        color: 0x4ade80,
        transparent: true,
        opacity: 0.2,
        side: THREE.DoubleSide,
        depthWrite: false,
      })
    );
    this.beam.position.y = 14;
    this.marker.add(this.ring, this.beam);
    this.marker.visible = false;
    scene.add(this.marker);
  }

  /** Builds a fresh set of offers from licensed POIs snapped onto real roads. */
  public refresh(forceNewSeed = false): void {
    if (forceNewSeed) this.seed = (Date.now() ^ Math.floor(Math.random() * 0xffffff)) & 0x7fffffff;
    this.offers.length = 0;
    const rng = makeRandom(this.seed);
    const pois = this.map.getPois();
    const shops = this.shopLocations;

    const pickups = this.buildPickups(pois, shops);
    const destinations = this.buildDestinations(pois);
    if (pickups.length === 0 || destinations.length < 2) return;

    const types: JobType[] = ['food', 'taxi', 'courier'];
    for (const type of types) {
      for (let index = 0; index < 3; index += 1) {
        const tier = (index === 2 ? 3 : index === 1 ? 2 : 1) as 1 | 2 | 3;
        const pickup = pickups[Math.floor(rng() * pickups.length)];
        let dropoff = destinations[Math.floor(rng() * destinations.length)];
        let attempts = 0;
        while (Math.hypot(dropoff.x - pickup.x, dropoff.z - pickup.z) < 400 && attempts < 24) {
          dropoff = destinations[Math.floor(rng() * destinations.length)];
          attempts += 1;
        }
        const distance = Math.hypot(dropoff.x - pickup.x, dropoff.z - pickup.z);
        if (distance < 250) continue;
        const vehicle: JobVehicle = type === 'taxi' ? 'car-hatch' : type === 'food' && index === 2 ? 'bike-sport' : 'any';
        const base = type === 'taxi' ? 90 : type === 'food' ? 70 : 80;
        const perKm = type === 'taxi' ? 26 : type === 'food' ? 18 : 20;
        const reward = Math.round((base + (distance / 1000) * perKm) * (1 + (tier - 1) * 0.22));
        this.offers.push({
          id: `${type}-${index}`,
          type,
          tier,
          title: `${TITLES[type]} · Tier ${tier}`,
          description: this.describe(type, pickup.name, dropoff.name, vehicle),
          pickup,
          dropoff,
          distanceMeters: Math.round(distance),
          reward,
          timeLimitSec: tier === 3 ? 240 : tier === 2 && type === 'courier' ? 300 : undefined,
          vehicle,
          seed: this.seed,
        });
      }
    }
  }

  private shopLocations: CityShop[] = [];

  public setShops(shops: CityShop[]): void {
    this.shopLocations = shops;
  }

  private describe(type: JobType, from: string, to: string, vehicle: JobVehicle): string {
    const task =
      type === 'food' ? 'Collect the order and deliver it hot' :
      type === 'taxi' ? 'Pick up the passenger and drive them safely' :
      'Collect the parcel and hand it over';
    const ride = vehicle === 'car-hatch' ? 'Use your personal car.' : vehicle === 'bike-sport' ? 'Use your motorcycle.' : 'Car or motorcycle.';
    return `${task} from ${from} to ${to}. ${ride}`;
  }

  private buildPickups(pois: PoiData[], shops: CityShop[]): JobLocation[] {
    const out: JobLocation[] = [];
    const foodCats = new Set(['restaurant', 'fast_food', 'cafe']);
    for (const poi of pois) {
      if (!foodCats.has(poi.category)) continue;
      const hit = roadside(this.map, poi.name, poi.x, poi.z);
      if (hit) out.push(hit);
    }
    for (const shop of shops) {
      if (!/farsan|chai|cafe|tea|street food/i.test(shop.category + ' ' + shop.name)) continue;
      const hit = roadside(this.map, shop.name, shop.x, shop.z);
      if (hit) out.push(hit);
    }
    // Taxi and courier pickups from real civic/commercial POIs.
    const civicCats = new Set(['hotel', 'bank', 'bus_station', 'cinema', 'university', 'townhall', 'travel_agency']);
    for (const poi of pois) {
      if (!civicCats.has(poi.category)) continue;
      const hit = roadside(this.map, poi.name, poi.x, poi.z);
      if (hit) out.push(hit);
    }
    return out;
  }

  private buildDestinations(pois: PoiData[]): JobLocation[] {
    const out: JobLocation[] = [];
    const cats = new Set(['hotel', 'bank', 'hospital', 'park', 'place_of_worship', 'cinema', 'school', 'college', 'bus_station', 'university']);
    for (const poi of pois) {
      if (!cats.has(poi.category)) continue;
      const hit = roadside(this.map, poi.name, poi.x, poi.z);
      if (hit) out.push(hit);
    }
    for (const shop of this.shopLocations) {
      const hit = roadside(this.map, shop.name, shop.x, shop.z);
      if (hit) out.push(hit);
    }
    return out;
  }

  public getOffers(): JobOffer[] {
    const minTier = this.economy.level >= 4 ? 3 : this.economy.level >= 2 ? 2 : 1;
    return this.offers.filter((o) => o.tier <= minTier);
  }

  public getActiveJob(): ActiveJob | null {
    return this.active;
  }

  public getStats(): JobStats {
    return {
      completed: { ...this.stats.completed },
      earnings: { ...this.stats.earnings },
      bestRating: { ...this.stats.bestRating },
    };
  }

  public getMessages(): JobMessage[] {
    return [...this.messages].reverse().slice(0, 12);
  }

  public accept(id: string, x: number, z: number): boolean {
    if (this.active) {
      this.cb.toast('Finish or cancel your current job first');
      return false;
    }
    const offer = this.getOffers().find((o) => o.id === id);
    if (!offer) {
      this.cb.toast('That job is not available at your level');
      return false;
    }
    this.active = { offer, stage: 'pickup', elapsed: 0, sincePickup: 0 };
    this.nav.setDestination({ name: `PICKUP · ${offer.pickup.name}`, x: offer.pickup.x, z: offer.pickup.z }, x, z);
    this.setMarker(offer.pickup.x, offer.pickup.z, 0x4ade80);
    this.addMessage(DISPATCHERS[offer.type], `${offer.title}: pick up at ${offer.pickup.name}, then deliver to ${offer.dropoff.name}.`);
    this.cb.toast(`${TITLES[offer.type]} accepted · GPS set to ${offer.pickup.name}`);
    this.cb.notify(TITLES[offer.type], `Pickup: ${offer.pickup.name}`);
    return true;
  }

  public cancel(x: number, z: number): void {
    if (!this.active) return;
    this.cb.toast(`${TITLES[this.active.offer.type]} cancelled`);
    this.active = null;
    this.marker.visible = false;
    this.nav.setDestination(null, x, z);
  }

  /** Called on load so an unfinished job resumes with its route and marker. */
  public resumeNavigation(x: number, z: number): void {
    if (!this.active) return;
    const target = this.active.stage === 'pickup' ? this.active.offer.pickup : this.active.offer.dropoff;
    this.nav.setDestination({ name: `${this.active.stage.toUpperCase()} · ${target.name}`, x: target.x, z: target.z }, x, z);
    this.setMarker(target.x, target.z, this.active.stage === 'pickup' ? 0x4ade80 : 0xf59e0b);
  }

  public getPrompt(x: number, z: number): string {
    if (!this.active) return '';
    const target = this.active.stage === 'pickup' ? this.active.offer.pickup : this.active.offer.dropoff;
    if (Math.hypot(target.x - x, target.z - z) > 42) return '';
    return this.active.stage === 'pickup'
      ? `Collect order · ${this.active.offer.pickup.name}`
      : `Deliver here · ${this.active.offer.dropoff.name}`;
  }

  public update(dt: number, x: number, z: number, activeVehicleId: string | null): void {
    this.pulse += dt;
    if (this.marker.visible) {
      const s = 1 + Math.sin(this.pulse * 4) * 0.09;
      this.ring.scale.set(s, s, 1);
      this.beam.material instanceof THREE.Material && (this.beam.material.opacity = 0.16 + Math.sin(this.pulse * 3) * 0.05);
    }
    const job = this.active;
    if (!job) return;

    job.elapsed += dt;
    if (job.stage === 'dropoff') job.sincePickup += dt;
    const limit = job.offer.timeLimitSec;
    if (limit && job.elapsed > limit) {
      this.cb.toast(`Time up · ${job.offer.title} failed (no payment)`);
      this.addMessage(DISPATCHERS[job.offer.type], `Job timed out at ${job.offer.dropoff.name}. No payment was issued.`);
      this.cancel(x, z);
      return;
    }

    const target = job.stage === 'pickup' ? job.offer.pickup : job.offer.dropoff;
    if (Math.hypot(target.x - x, target.z - z) > REACH) return;

    if (job.stage === 'pickup') {
      const required = job.offer.vehicle;
      if (required !== 'any' && activeVehicleId !== required) {
        const need = required === 'car-hatch' ? 'your personal car' : 'your motorcycle';
        this.cb.toast(`This job needs ${need} — park it near the pickup and drive over`);
        return;
      }
      job.stage = 'dropoff';
      job.sincePickup = 0;
      this.nav.setDestination(
        { name: `DROP-OFF · ${job.offer.dropoff.name}`, x: job.offer.dropoff.x, z: job.offer.dropoff.z },
        x,
        z
      );
      this.setMarker(job.offer.dropoff.x, job.offer.dropoff.z, 0xf59e0b);
      this.cb.chime();
      this.cb.toast(`Picked up at ${job.offer.pickup.name} · GPS set to ${job.offer.dropoff.name}`);
      this.cb.notify(TITLES[job.offer.type], `Drop-off: ${job.offer.dropoff.name}`);
      return;
    }

    this.complete(job, x, z);
  }

  private complete(job: ActiveJob, x: number, z: number): void {
    const offered = job.offer;
    const rating = clamp(Math.round(100 - Math.max(0, job.sincePickup - 100) * 0.7), 45, 100);
    const bonus = offered.type === 'taxi' ? Math.round(offered.reward * rating * 0.002) : 0;
    const total = offered.reward + bonus;
    const paid = this.economy.credit(total, 'job', `${TITLES[offered.type]} · ${offered.dropoff.name}`, `job:${offered.id}:${offered.seed}`);
    if (!paid) {
      this.cb.toast('Payment already recorded for this job');
      this.active = null;
      this.marker.visible = false;
      this.nav.setDestination(null, x, z);
      return;
    }
    this.stats.completed[offered.type] += 1;
    this.stats.earnings[offered.type] += total;
    this.stats.bestRating[offered.type] = Math.max(this.stats.bestRating[offered.type], rating);
    this.economy.recordCompletion(`job:${offered.type}`);
    this.economy.addXp(35 + offered.tier * 25 + Math.round(offered.distanceMeters / 60));
    this.unlockMilestones();
    this.addMessage(
      DISPATCHERS[offered.type],
      `Delivered to ${offered.dropoff.name}. Paid ₹${total}${bonus ? ` (includes ₹${bonus} satisfaction bonus, ${rating}% rating)` : ''}.`
    );
    this.cb.chime();
    this.cb.toast(`${TITLES[offered.type]} complete · +₹${total}${bonus ? ` · ${rating}% satisfaction` : ''}`);
    this.cb.notify('Payment received', `₹${total} · ${TITLES[offered.type]}`);
    this.active = null;
    this.marker.visible = false;
    this.nav.setDestination(null, x, z);
  }

  private unlockMilestones(): void {
    const checks: Array<[string, boolean]> = [
      ['first-delivery', this.stats.completed.food >= 1],
      ['first-fare', this.stats.completed.taxi >= 1],
      ['first-parcel', this.stats.completed.courier >= 1],
      ['ten-jobs', this.stats.completed.food + this.stats.completed.taxi + this.stats.completed.courier >= 10],
      ['level-3', this.economy.level >= 3],
    ];
    for (const [id, ok] of checks) {
      if (ok && this.economy.unlockAchievement(`achievement:${id}`)) {
        this.cb.notify('Achievement unlocked', id.replace(/-/g, ' '));
      }
    }
  }

  private setMarker(x: number, z: number, color: number): void {
    this.marker.position.set(x, 0, z);
    this.marker.visible = true;
    (this.ring.material as THREE.MeshBasicMaterial).color.setHex(color);
    (this.beam.material as THREE.MeshBasicMaterial).color.setHex(color);
  }

  private addMessage(from: string, body: string): void {
    this.messages.push({ id: `msg-${this.messages.length}-${Date.now()}`, from, body, at: new Date().toISOString() });
    if (this.messages.length > 24) this.messages.splice(0, this.messages.length - 24);
  }

  snapshot(): JobSnapshot {
    return {
      seed: this.seed,
      activeJob: this.active ? { ...this.active, offer: { ...this.active.offer } } : null,
      stats: {
        completed: { ...this.stats.completed },
        earnings: { ...this.stats.earnings },
        bestRating: { ...this.stats.bestRating },
      },
      messages: [...this.messages],
    };
  }

  restore(snapshot?: Partial<JobSnapshot> | null): void {
    this.active = null;
    this.messages.length = 0;
    this.stats.completed = { food: 0, taxi: 0, courier: 0 };
    this.stats.earnings = { food: 0, taxi: 0, courier: 0 };
    this.stats.bestRating = { food: 0, taxi: 0, courier: 0 };
    this.marker.visible = false;
    if (!snapshot) {
      this.seed = (Date.now() ^ Math.floor(Math.random() * 0xffffff)) & 0x7fffffff;
      this.refresh();
      return;
    }
    if (typeof snapshot.seed === 'number') this.seed = snapshot.seed >>> 0;
    if (snapshot.activeJob?.offer) this.active = snapshot.activeJob;
    if (snapshot.stats) {
      for (const key of ['food', 'taxi', 'courier'] as JobType[]) {
        if (Number.isFinite(snapshot.stats.completed?.[key])) this.stats.completed[key] = snapshot.stats.completed[key];
        if (Number.isFinite(snapshot.stats.earnings?.[key])) this.stats.earnings[key] = snapshot.stats.earnings[key];
        if (Number.isFinite(snapshot.stats.bestRating?.[key])) this.stats.bestRating[key] = snapshot.stats.bestRating[key];
      }
    }
    if (Array.isArray(snapshot.messages)) this.messages.push(...snapshot.messages.slice(-24));
    this.refresh();
  }
}
