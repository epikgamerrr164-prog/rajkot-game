import type { WeatherType } from '../environment/WeatherSystem';
import type { OutfitColors } from '../player/OutfitConfig';
import type { EconomySnapshot } from '../economy/Economy';
import type { JobSnapshot } from '../jobs/JobSystem';
import type { VehicleServicesSnapshot } from '../economy/VehicleServices';

export type SaveSlotId = 'autosave' | 'slot1' | 'slot2' | 'slot3';

export const SAVE_SLOT_IDS: SaveSlotId[] = ['autosave', 'slot1', 'slot2', 'slot3'];

export interface SavedVehiclePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface SavedHomeState {
  lightsOn: boolean;
  mainDoorOpen: boolean;
  balconyDoorOpen: boolean;
  gateOpen: boolean;
  tvOn: boolean;
  pcOn?: boolean;
}

export interface RajkotSaveData {
  version: number;
  slotId?: SaveSlotId;
  savedAt: string;
  locationName?: string;
  player: { x: number; y: number; z: number; yaw: number };
  health?: number;
  stamina?: number;
  vehicleId: string | null;
  vehiclePos?: { x: number; y: number; z: number; yaw: number; engineOn?: boolean; headlightsOn?: boolean | null } | null;
  parkedVehicles?: Record<string, SavedVehiclePose>;
  homeState?: SavedHomeState;
  timeHours: number;
  weather: WeatherType;
  rupees: number;
  completedMissions: string[];
  discoveredLandmarks?: string[];
  activeMissionId?: string | null;
  activeMissionStage?: number;
  waypoint: { x: number; z: number; label: string } | null;
  expanded10km: boolean;
  outfit?: OutfitColors;
  /** Optional so saves written before the economy update still load. */
  economy?: EconomySnapshot;
  jobs?: JobSnapshot;
  vehicleServices?: VehicleServicesSnapshot;
}

export interface SaveSlotSummary {
  slotId: SaveSlotId;
  label: string;
  isAutosave: boolean;
  data: RajkotSaveData | null;
}

const LEGACY_SAVE_KEY = 'rajkot_open_world_save_v1';
const SLOT_PREFIX = 'rajkot_open_world_save_v2_';

function slotKey(slotId: SaveSlotId): string {
  return `${SLOT_PREFIX}${slotId}`;
}

export class SaveSystem {
  public static saveToSlot(slotId: SaveSlotId, data: RajkotSaveData): boolean {
    try {
      const payload: RajkotSaveData = {
        ...data,
        version: 2,
        slotId,
        savedAt: data.savedAt || new Date().toISOString(),
      };
      localStorage.setItem(slotKey(slotId), JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  public static loadFromSlot(slotId: SaveSlotId): RajkotSaveData | null {
    try {
      const raw = localStorage.getItem(slotKey(slotId));
      if (raw) {
        const parsed = JSON.parse(raw) as RajkotSaveData;
        if (parsed && parsed.player && typeof parsed.timeHours === 'number') {
          return parsed;
        }
      }
      if (slotId === 'slot1') {
        const legacy = localStorage.getItem(LEGACY_SAVE_KEY);
        if (legacy) {
          const parsed = JSON.parse(legacy) as RajkotSaveData;
          if (parsed && parsed.player && typeof parsed.timeHours === 'number') {
            return { ...parsed, slotId: 'slot1' };
          }
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  public static deleteSlot(slotId: SaveSlotId): boolean {
    try {
      localStorage.removeItem(slotKey(slotId));
      if (slotId === 'slot1') {
        localStorage.removeItem(LEGACY_SAVE_KEY);
      }
      return true;
    } catch {
      return false;
    }
  }

  public static getAllSlots(): SaveSlotSummary[] {
    const labels: Record<SaveSlotId, string> = {
      autosave: 'Autosave',
      slot1: 'Save Slot 1',
      slot2: 'Save Slot 2',
      slot3: 'Save Slot 3',
    };
    return SAVE_SLOT_IDS.map((slotId) => ({
      slotId,
      label: labels[slotId],
      isAutosave: slotId === 'autosave',
      data: SaveSystem.loadFromSlot(slotId),
    }));
  }

  public static getLatestSave(): { slotId: SaveSlotId; data: RajkotSaveData } | null {
    const all = SaveSystem.getAllSlots().filter(
      (s): s is SaveSlotSummary & { data: RajkotSaveData } => s.data !== null
    );
    if (all.length === 0) return null;
    all.sort((a, b) => Date.parse(b.data.savedAt || '') - Date.parse(a.data.savedAt || ''));
    return { slotId: all[0].slotId, data: all[0].data };
  }

  public static hasAnySave(): boolean {
    return SaveSystem.getLatestSave() !== null;
  }

  /** Backward-compatible default save (autosave / slot1) */
  public static save(data: RajkotSaveData): boolean {
    return SaveSystem.saveToSlot(data.slotId ?? 'slot1', data);
  }

  public static load(): RajkotSaveData | null {
    return SaveSystem.getLatestSave()?.data ?? null;
  }
}
