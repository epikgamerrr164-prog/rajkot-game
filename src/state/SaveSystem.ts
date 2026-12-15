import type { WeatherType } from '../environment/WeatherSystem';

export interface RajkotSaveData {
  version: 1;
  savedAt: string;
  rupees: number;
  inventory: string[];
  sprintBoost: boolean;
  timeHours: number;
  weather: WeatherType;
  expanded10km: boolean;
  activeVehicleId: string | null;
  playerPos: { x: number; y: number; z: number; yaw: number };
  vehiclePos?: { id: string; x: number; y: number; z: number; yaw: number } | null;
  completedMissions: string[];
  navTarget: { name: string; x: number; z: number } | null;
}

const SAVE_KEY = 'rajkot_open_world_save_v1';

export class SaveSystem {
  public save(data: RajkotSaveData): boolean {
    try {
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
      return true;
    } catch {
      return false;
    }
  }

  public load(): RajkotSaveData | null {
    try {
      const raw = localStorage.getItem(SAVE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<RajkotSaveData>;
      if (parsed.version !== 1 || !parsed.playerPos) return null;
      return parsed as RajkotSaveData;
    } catch {
      return null;
    }
  }

  public hasSave(): boolean {
    return localStorage.getItem(SAVE_KEY) !== null;
  }

  public clear(): void {
    try {
      localStorage.removeItem(SAVE_KEY);
    } catch {
      // ignore
    }
  }
}
