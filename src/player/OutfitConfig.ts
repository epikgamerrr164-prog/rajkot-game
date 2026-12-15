export type OutfitSlot = 'tshirt' | 'jeans' | 'shoes' | 'soles' | 'hair';

export interface OutfitColors {
  contrastSleeves: boolean;
  washedDenim: boolean;
  contrastToes: boolean;
  tshirt: string;
  jeans: string;
  shoes: string;
  soles: string;
  hair: string;
}

export interface OutfitSwatch {
  name: string;
  hex: string;
}

export interface OutfitSlotDef {
  id: OutfitSlot;
  label: string;
  hint: string;
  swatches: OutfitSwatch[];
}

export interface OutfitPreset {
  id: string;
  name: string;
  colors: OutfitColors;
}

export const OUTFIT_STORAGE_KEY = 'rajkot_character_outfit_v1';

export const DEFAULT_OUTFIT: OutfitColors = {
  contrastSleeves: false,
  washedDenim: false,
  contrastToes: false,
  tshirt: '#1a1c20',
  jeans: '#476384',
  shoes: '#f1f0ea',
  soles: '#1c1d22',
  hair: '#3b2a21',
};

export const OUTFIT_SLOT_DEFS: OutfitSlotDef[] = [
  {
    id: 'tshirt',
    label: 'T-Shirt',
    hint: 'Cotton crew-neck tee',
    swatches: [
      { name: 'Jet Black', hex: '#1a1c20' },
      { name: 'Charcoal', hex: '#3a3f47' },
      { name: 'Off-White', hex: '#e4dfd3' },
      { name: 'Navy', hex: '#213a63' },
      { name: 'Olive', hex: '#4d5a38' },
      { name: 'Maroon', hex: '#6d2130' },
      { name: 'Kutchi Red', hex: '#b3262c' },
      { name: 'Mustard', hex: '#cf9a24' },
      { name: 'Sky Blue', hex: '#4f9bd8' },
      { name: 'Teal', hex: '#167a78' },
    ],
  },
  {
    id: 'jeans',
    label: 'Jeans',
    hint: 'Slim-fit denim',
    swatches: [
      { name: 'Classic Blue', hex: '#476384' },
      { name: 'Dark Indigo', hex: '#22365e' },
      { name: 'Light Wash', hex: '#6f97c9' },
      { name: 'Black Denim', hex: '#24262c' },
      { name: 'Slate Grey', hex: '#5c6470' },
      { name: 'Olive Cargo', hex: '#4f5a40' },
      { name: 'Khaki', hex: '#9a8563' },
      { name: 'Walnut', hex: '#5a3d2b' },
      { name: 'Rust', hex: '#8a4a2c' },
      { name: 'Deep Teal', hex: '#25545c' },
    ],
  },
  {
    id: 'shoes',
    label: 'Sneakers',
    hint: 'Low-top lace-up sneakers',
    swatches: [
      { name: 'White', hex: '#f1f0ea' },
      { name: 'Cream', hex: '#e3d6b8' },
      { name: 'Black', hex: '#1f2126' },
      { name: 'Grey', hex: '#8a8f98' },
      { name: 'Navy', hex: '#243a5e' },
      { name: 'Red', hex: '#b3262c' },
      { name: 'Royal Blue', hex: '#2f5fc4' },
      { name: 'Forest', hex: '#2f6b43' },
      { name: 'Tan', hex: '#b08a5e' },
      { name: 'Lilac', hex: '#a48fd0' },
    ],
  },
  {
    id: 'soles',
    label: 'Soles',
    hint: 'Rubber midsole & laces',
    swatches: [
      { name: 'Charcoal', hex: '#1c1d22' },
      { name: 'White', hex: '#e6e4dc' },
      { name: 'Gum', hex: '#a8763e' },
      { name: 'Black', hex: '#0e0f12' },
      { name: 'Red', hex: '#9b2226' },
      { name: 'Blue', hex: '#244b8a' },
      { name: 'Olive', hex: '#4a5233' },
    ],
  },
  {
    id: 'hair',
    label: 'Hair & Brows',
    hint: 'Hair and eyebrow tint',
    swatches: [
      { name: 'Dark Brown', hex: '#3b2a21' },
      { name: 'Black', hex: '#1d1a1a' },
      { name: 'Espresso', hex: '#2c1e18' },
      { name: 'Auburn', hex: '#5a2d1b' },
      { name: 'Chestnut', hex: '#6b3f25' },
      { name: 'Sandy', hex: '#a9844f' },
      { name: 'Ash Grey', hex: '#8b8d90' },
      { name: 'Silver', hex: '#c9cbcf' },
      { name: 'Blue-Black', hex: '#202a3c' },
    ],
  },
];

export const OUTFIT_PRESETS: OutfitPreset[] = [
  {
    id: 'classic',
    name: 'Classic Casual',
    colors: { ...DEFAULT_OUTFIT },
  },
  {
    id: 'monochrome',
    name: 'Monochrome',
    colors: { ...DEFAULT_OUTFIT, contrastSleeves: true, tshirt: '#575b66', jeans: '#24262c', hair: '#1d1a1a' },
  },
  {
    id: 'denim',
    name: 'Double Denim',
    colors: { ...DEFAULT_OUTFIT, washedDenim: true, tshirt: '#e4dfd3', shoes: '#243a5e', soles: '#e6e4dc' },
  },
  {
    id: 'sunset',
    name: 'Rajkot Sunset',
    colors: { ...DEFAULT_OUTFIT, contrastSleeves: true, tshirt: '#b3262c', jeans: '#22365e', hair: '#2c1e18' },
  },
  {
    id: 'olive',
    name: 'Olive Trail',
    colors: { ...DEFAULT_OUTFIT, contrastToes: true, tshirt: '#4d5a38', jeans: '#4f5a40', shoes: '#b08a5e', soles: '#a8763e' },
  },
  {
    id: 'skyline',
    name: 'Sky Runner',
    colors: { ...DEFAULT_OUTFIT, contrastToes: true, tshirt: '#4f9bd8', jeans: '#24262c', soles: '#244b8a', hair: '#2c1e18' },
  },
];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isValidOutfitColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_RE.test(value.trim());
}

export function normalizeOutfit(input: unknown): OutfitColors {
  const out: OutfitColors = { ...DEFAULT_OUTFIT };
  if (!input || typeof input !== 'object') return out;
  const rec = input as Record<string, unknown>;
  for (const slot of ['tshirt', 'jeans', 'shoes', 'soles', 'hair'] as OutfitSlot[]) {
    const v = rec[slot];
    if (isValidOutfitColor(v)) out[slot] = v.trim().toLowerCase();
  }
  for (const style of ['contrastSleeves', 'washedDenim', 'contrastToes'] as const) {
    out[style] = rec[style] === true;
  }
  return out;
}

export function outfitEquals(a: OutfitColors, b: OutfitColors): boolean {
  return (
    a.tshirt === b.tshirt &&
    a.jeans === b.jeans &&
    a.shoes === b.shoes &&
    a.soles === b.soles &&
    a.hair === b.hair &&
    a.contrastSleeves === b.contrastSleeves &&
    a.washedDenim === b.washedDenim &&
    a.contrastToes === b.contrastToes
  );
}

export function loadOutfit(): OutfitColors {
  try {
    const raw = localStorage.getItem(OUTFIT_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_OUTFIT };
    return normalizeOutfit(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_OUTFIT };
  }
}

export function saveOutfit(outfit: OutfitColors): boolean {
  try {
    localStorage.setItem(OUTFIT_STORAGE_KEY, JSON.stringify(normalizeOutfit(outfit)));
    return true;
  } catch {
    return false;
  }
}

export function clearOutfit(): void {
  try {
    localStorage.removeItem(OUTFIT_STORAGE_KEY);
  } catch {
    // ignore storage failures (private mode / quota)
  }
}
