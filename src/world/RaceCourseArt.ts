import * as THREE from 'three';

export interface ShopBaySpec {
  name: string;
  guj?: string;
  color: string;
  textColor?: string;
}

export type RaceCourseFacadeKind = 'civic' | 'retail' | 'hotel' | 'bank' | 'food' | 'sports';

export interface RaceCourseBuildingSpec {
  buildingId: number;
  chunkKey: 'c_-1_-1' | 'c_-1_-2' | 'c_0_-1' | 'c_0_-2';
  title: string;
  gujarati: string;
  kind: RaceCourseFacadeKind;
  accentColor: string;
  wallColor: string;
  shops: ShopBaySpec[];
  broadcastMast?: boolean;
}

const GUJ_FONT = '"Nirmala UI", "Noto Sans Gujarati", "Shruti", sans-serif';
const LAT_FONT = '"Segoe UI", "Roboto", "Arial", sans-serif';

function fitText(
  ctx: CanvasRenderingContext2D,
  str: string,
  x: number,
  y: number,
  maxW: number,
  maxPx: number,
  color: string,
  family = LAT_FONT,
  weight = 700
): void {
  let px = maxPx;
  ctx.font = `${weight} ${px}px ${family}`;
  while (px > 11 && ctx.measureText(str).width > maxW) {
    px -= 2;
    ctx.font = `${weight} ${px}px ${family}`;
  }
  ctx.fillStyle = color;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y, maxW);
}

export function createComplexHeaderTexture(
  title: string,
  gujarati: string,
  accentColor: string
): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#18222e';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = accentColor;
  ctx.fillRect(0, 0, w, 18);
  ctx.fillRect(0, h - 14, w, 14);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 22, w - 20, h - 40);

  fitText(ctx, title, w / 2, h * 0.40, w * 0.90, 74, '#f8fafc', LAT_FONT, 800);
  fitText(ctx, gujarati, w / 2, h * 0.75, w * 0.86, 48, '#fcd34d', GUJ_FONT, 700);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function createUpperFacadeTexture(
  wallColor: string,
  accentColor: string,
  kind: RaceCourseFacadeKind
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = wallColor;
  ctx.fillRect(0, 0, w, h);

  // Architectural floor bands & realistic window mullions
  const floors = 4;
  const floorH = h / floors;
  for (let f = 0; f < floors; f++) {
    const y0 = f * floorH;
    // Floor cornice ledge
    ctx.fillStyle = 'rgba(0,0,0,0.12)';
    ctx.fillRect(0, y0, w, 6);

    if (kind === 'sports') {
      // Modern retail warehouse panel ribs (Decathlon style)
      ctx.fillStyle = 'rgba(255,255,255,0.08)';
      for (let x = 16; x < w; x += 32) ctx.fillRect(x, y0 + 8, 4, floorH - 12);
      if (f === 1) {
        ctx.fillStyle = '#0f3c68';
        ctx.fillRect(0, y0 + 28, w, floorH * 0.56);
      }
      continue;
    }

    if (kind === 'retail' || kind === 'bank' || kind === 'hotel') {
      // Horizontal curtain-wall window band + aluminum mullions
      const wy = y0 + floorH * 0.22;
      const wh = floorH * 0.58;
      ctx.fillStyle = '#1e3547';
      ctx.fillRect(14, wy, w - 28, wh);
      const cols = 6;
      const cw = (w - 28) / cols;
      for (let c = 0; c < cols; c++) {
        const x = 14 + c * cw;
        const grad = ctx.createLinearGradient(x, wy, x + cw, wy + wh);
        grad.addColorStop(0, '#335c7d');
        grad.addColorStop(0.55, '#1d374c');
        grad.addColorStop(1, '#4c7ea3');
        ctx.fillStyle = grad;
        ctx.fillRect(x + 3, wy + 3, cw - 6, wh - 6);
      }
      ctx.fillStyle = accentColor;
      ctx.fillRect(14, wy - 5, w - 28, 5);
    } else {
      // Civic / Government / Heritage arched or rectangular recessed windows
      const cols = 4;
      const cw = w / cols;
      for (let c = 0; c < cols; c++) {
        const x = c * cw + 22;
        const ww = cw - 44;
        const wy = y0 + floorH * 0.22;
        const wh = floorH * 0.60;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(x - 4, wy - 4, ww + 8, wh + 8);
        ctx.fillStyle = '#1f3242';
        ctx.fillRect(x, wy, ww, wh);
        ctx.fillStyle = 'rgba(148, 197, 232, 0.35)';
        ctx.fillRect(x + 4, wy + 4, ww * 0.44, wh - 8);
        ctx.fillRect(x + ww * 0.52, wy + 4, ww * 0.42, wh - 8);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}

export function createStorefrontRowTexture(shops: ShopBaySpec[]): THREE.CanvasTexture {
  const count = Math.max(1, shops.length);
  const w = Math.min(2048, count * 512);
  const h = 384;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#d6cfc4';
  ctx.fillRect(0, 0, w, h);

  const bayW = w / count;
  for (let i = 0; i < count; i++) {
    const shop = shops[i];
    const x0 = i * bayW;

    // Granite pilaster frame
    ctx.fillStyle = '#475569';
    ctx.fillRect(x0, 0, 14, h);
    ctx.fillRect(x0 + bayW - 14, 0, 14, h);

    // Colorful shop signage fascia header (top 36% of storefront height)
    const signH = h * 0.35;
    ctx.fillStyle = shop.color;
    ctx.fillRect(x0 + 10, 6, bayW - 20, signH);
    ctx.strokeStyle = 'rgba(255,255,255,0.6)';
    ctx.lineWidth = 4;
    ctx.strokeRect(x0 + 14, 10, bayW - 28, signH - 8);

    const fg = shop.textColor ?? '#ffffff';
    if (shop.guj) {
      fitText(ctx, shop.name, x0 + bayW / 2, 10 + signH * 0.36, bayW - 44, 44, fg, LAT_FONT, 800);
      fitText(ctx, shop.guj, x0 + bayW / 2, 10 + signH * 0.74, bayW - 44, 28, '#fef3c7', GUJ_FONT, 700);
    } else {
      fitText(ctx, shop.name, x0 + bayW / 2, 6 + signH * 0.5, bayW - 40, 48, fg, LAT_FONT, 800);
    }

    // Glazed showroom display window + warm lit interior depth
    const winY = signH + 14;
    const winH = h - winY - 18;
    const gx = x0 + 20;
    const gw = bayW - 40;
    const interior = ctx.createLinearGradient(gx, winY, gx, winY + winH);
    interior.addColorStop(0, '#1e293b');
    interior.addColorStop(0.35, '#2b3b4e');
    interior.addColorStop(1, '#3d3326');
    ctx.fillStyle = interior;
    ctx.fillRect(gx, winY, gw, winH);

    // Warm display lights inside shopfront
    ctx.fillStyle = 'rgba(254, 240, 199, 0.58)';
    ctx.fillRect(gx + 18, winY + 18, gw * 0.38, 12);
    ctx.fillRect(gx + gw * 0.54, winY + 18, gw * 0.38, 12);

    // Glass entrance doorway split & metallic handle bars
    ctx.fillStyle = 'rgba(148, 210, 245, 0.16)';
    ctx.fillRect(gx + 8, winY + 6, gw * 0.58, winH - 12);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 4;
    ctx.strokeRect(gx + gw * 0.70, winY + 10, gw * 0.25, winH - 14);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(gx + gw * 0.73, winY + winH * 0.48, 8, 36);

    // Lower stone plinth
    ctx.fillStyle = '#334155';
    ctx.fillRect(x0 + 10, h - 18, bayW - 20, 18);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Verified Race Course perimeter buildings & commercial shops matched against
 * OSM/Overpass footprints and Google Maps labels around Race Course Ring Road,
 * Race Course Circle, Raiya Road, Kasturba Road, Bahumali & Jilla Panchayat.
 */
export const RACE_COURSE_BUILDINGS: RaceCourseBuildingSpec[] = [
  // ==================== SOUTH SIDE (Raiya Rd -> Jilla Panchayat Circle) ====================
  {
    buildingId: -4510675728222,
    chunkKey: 'c_-1_-1',
    title: 'KISHANPARA CIRCLE ARCADE',
    gujarati: 'કિશનપરા ચોક કોમ્પ્લેક્સ',
    kind: 'food',
    accentColor: '#d97706',
    wallColor: '#dcd5c7',
    shops: [
      { name: 'BURGER-BHAU', guj: 'બર્ગર-ભાઉ', color: '#b91c1c' },
      { name: 'CAFFOTTO', guj: 'કાફોટો', color: '#78350f' },
    ],
  },
  {
    buildingId: -133457890346374,
    chunkKey: 'c_-1_-1',
    title: 'NAVJIVAN CORNER STORES',
    gujarati: 'નવજીવન કોર્નર',
    kind: 'retail',
    accentColor: '#0284c7',
    wallColor: '#d5d0c5',
    shops: [{ name: 'COLLEGIAN SALOON', guj: 'કોલેજીયન સલૂન', color: '#0f172a' }],
  },
  {
    buildingId: -82971546938701,
    chunkKey: 'c_-1_-1',
    title: 'OFFICE OF ACCOUNTANT GENERAL',
    gujarati: 'એકાઉન્ટન્ટ જનરલ કચેરી · રાજકોટ',
    kind: 'civic',
    accentColor: '#9f4f28',
    wallColor: '#e2d7c5',
    shops: [
      { name: 'A.G. OFFICE MAIN GATE', guj: 'મહાલેખાકાર કચેરી', color: '#7c2d12' },
      { name: 'A.G. RECREATIONAL CLUB', guj: 'એ.જી. ઓફિસ ક્લબ', color: '#14532d' },
    ],
  },
  {
    buildingId: -173068106909564,
    chunkKey: 'c_-1_-1',
    title: 'PR. ACCOUNTANT GENERAL BHAVAN',
    gujarati: 'એ.જી. ઓફિસ · કેગ રાજકોટ',
    kind: 'civic',
    accentColor: '#9f4f28',
    wallColor: '#e5dbc9',
    shops: [{ name: 'CAG · AUDIT BHAWAN', guj: 'ભારતીય લેખા અને ઓડિટ વિભાગ', color: '#78350f' }],
  },
  {
    buildingId: -102647468984693,
    chunkKey: 'c_-1_-1',
    title: 'CRESCENT COMPLEX',
    gujarati: 'ક્રેસન્ટ કોમ્પ્લેક્સ · એ.જી. ઓફિસ પાસે',
    kind: 'food',
    accentColor: '#b45309',
    wallColor: '#dad3c4',
    shops: [
      { name: 'TEA POST', guj: 'ટી પોસ્ટ', color: '#9a3412' },
      { name: 'PATEL ICE-CREAM', guj: 'શ્રી સત્ય વિજય પટેલ આઇસક્રીમ', color: '#be185d' },
    ],
  },
  {
    buildingId: -195567439071790,
    chunkKey: 'c_-1_-1',
    title: 'VITHAL APARTMENT',
    gujarati: 'વિઠ્ઠલ એપાર્ટમેન્ટ',
    kind: 'food',
    accentColor: '#ea580c',
    wallColor: '#d9d4c7',
    shops: [
      { name: 'THE STREET CAFE', guj: 'ધ સ્ટ્રીટ કાફે', color: '#c2410c' },
      { name: 'MEET DUGDHALAY', guj: 'મીત દુગ્ધાલય', color: '#1d4ed8' },
    ],
  },
  {
    buildingId: -85492375960476,
    chunkKey: 'c_-1_-1',
    title: 'RACE COURSE FOOD LANE',
    gujarati: 'રેસકોર્સ રોડ શોપ્સ',
    kind: 'food',
    accentColor: '#0f766e',
    wallColor: '#dfd9cc',
    shops: [{ name: 'MOMOBILE CHINESE', guj: 'મોમોબાઇલ ચાઇનીઝ', color: '#b91c1c' }],
  },
  {
    buildingId: -179030343973550,
    chunkKey: 'c_-1_-1',
    title: 'SARDAR PATEL PAVILION PLAZA',
    gujarati: 'રેસકોર્સ ગાર્ડન ફૂડ કોર્ટ',
    kind: 'food',
    accentColor: '#ea580c',
    wallColor: '#dcd5c8',
    shops: [
      { name: 'THE STREET CAFE · PATEL', guj: 'ધ સ્ટ્રીટ કાફે', color: '#c2410c' },
      { name: 'CREAM CORNER · SHAKES', guj: 'ક્રીમ કોર્નર', color: '#7e22ce' },
    ],
  },
  {
    buildingId: -127152659912921,
    chunkKey: 'c_-1_-1',
    title: 'PANCHAYAT CIRCLE PLAZA',
    gujarati: 'પંચાયત ચોક કોમ્પ્લેક્સ',
    kind: 'retail',
    accentColor: '#1d4ed8',
    wallColor: '#d8dfe5',
    shops: [
      { name: 'ALLEN SOLLY JUNIOR', guj: 'એલન સોલી જુનિયર', color: '#1e3a8a' },
      { name: 'SANKALP RESTAURANT', guj: 'સંકલ્પ રેસ્ટોરન્ટ', color: '#7c2d12' },
    ],
  },
  {
    buildingId: -76303271256854,
    chunkKey: 'c_-1_-1',
    title: 'JILLA PANCHAYAT & INCOME TAX',
    gujarati: 'જિલ્લા પંચાયત ભવન · આવકવેરા કચેરી',
    kind: 'civic',
    accentColor: '#1e40af',
    wallColor: '#e2ded4',
    shops: [
      { name: 'JILLA PANCHAYAT RAJKOT', guj: 'જિલ્લા પંચાયત કચેરી', color: '#1e3a8a' },
      { name: 'INCOME TAX OFFICE', guj: 'આવકવેરા કચેરી', color: '#334155' },
      { name: 'OPTIONS · YAGNIK RD', guj: 'ઓપ્શન્સ સ્ટોર', color: '#0369a1' },
    ],
  },

  // ==================== WEST SIDE (Kishanpara -> CGST Bhavan) ====================
  {
    buildingId: -159027655405729,
    chunkKey: 'c_-1_-1',
    title: 'KISHANPARA TRADE CENTRE',
    gujarati: 'કિશનપરા ટ્રેડ સેન્ટર',
    kind: 'retail',
    accentColor: '#1f2937',
    wallColor: '#cfd6dc',
    shops: [{ name: 'WESTSIDE · RAJKOT', guj: 'વેસ્ટસાઇડ', color: '#111827' }],
  },
  {
    buildingId: -155603754208703,
    chunkKey: 'c_-1_-1',
    title: 'BAL BHAVAN OPP. ARCADE',
    gujarati: 'બાલ ભવન રોડ આર્કેડ',
    kind: 'retail',
    accentColor: '#0369a1',
    wallColor: '#d7d2c6',
    shops: [{ name: 'TRENDS · RACE COURSE', guj: 'ટ્રેન્ડ્સ સ્ટોર', color: '#0f172a' }],
  },
  {
    buildingId: -149399871266642,
    chunkKey: 'c_-1_-1',
    title: 'CITY SPORTS BUILDING',
    gujarati: 'સિટી સ્પોર્ટ્સ બિલ્ડિંગ · બાલ ભવન સામે',
    kind: 'sports',
    accentColor: '#15803d',
    wallColor: '#d6dde3',
    shops: [
      { name: 'CITY SPORTS', guj: 'સિટી સ્પોર્ટ્સ', color: '#166534' },
      { name: 'SAMVEDA MUSIC ACADEMY', guj: 'સંવેદા મ્યુઝિક એકેડમી', color: '#7e22ce' },
    ],
  },
  {
    buildingId: -53751450657787,
    chunkKey: 'c_-1_-1',
    title: 'KANKAI COMMERCIAL CHAMBERS',
    gujarati: 'કંકાઈ ચેમ્બર્સ · રેસકોર્સ રોડ',
    kind: 'food',
    accentColor: '#dc2626',
    wallColor: '#ddd5c7',
    shops: [
      { name: 'KANKAI FAST FOOD', guj: 'કંકાઈ ફાસ્ટ ફૂડ', color: '#b91c1c' },
      { name: 'RACE COURSE OPTICALS', guj: 'રેસકોર્સ ઓપ્ટિકલ્સ', color: '#1e293b' },
    ],
  },
  {
    buildingId: -205711441689845,
    chunkKey: 'c_-1_-1',
    title: 'RACE COURSE PLAZA',
    gujarati: 'રેસકોર્સ પ્લાઝા · રેસકોર્સ રીંગ રોડ',
    kind: 'retail',
    accentColor: '#15803d',
    wallColor: '#d8dee4',
    shops: [
      { name: 'CAFE COFFEE DAY', guj: 'કાફે કોફી ડે', color: '#991b1b' },
      { name: 'SUBWAY', guj: 'સબવે', color: '#15803d', textColor: '#fde047' },
      { name: 'BASKIN ROBBINS', guj: 'બાસ્કિન રોબિન્સ', color: '#be185d' },
    ],
  },
  {
    buildingId: -280988868718865,
    chunkKey: 'c_-1_-1',
    title: 'AVISHKAR APARTMENT',
    gujarati: 'આવિષ્કાર કોમ્પ્લેક્સ · રેસકોર્સ રોડ',
    kind: 'food',
    accentColor: '#ea580c',
    wallColor: '#e0d6c6',
    shops: [
      { name: 'CHA VALA · CHAIWALA', guj: 'ચાયવાલા', color: '#0f766e' },
      { name: "BAKED BY NINI'S", guj: 'બેક્ડ બાય નીનીસ', color: '#be123c' },
      { name: 'ANGEL ONE SECURITIES', guj: 'એન્જલ વન', color: '#1d4ed8' },
    ],
  },
  {
    buildingId: -63849154618823,
    chunkKey: 'c_-1_-1',
    title: 'RACE COURSE COMMERCIAL HOUSE',
    gujarati: 'રેસકોર્સ કોમર્શિયલ સેન્ટર',
    kind: 'retail',
    accentColor: '#0369a1',
    wallColor: '#d7dde3',
    shops: [
      { name: 'KANKAI MEDICAL & STORES', guj: 'કંકાઈ મેડિકલ', color: '#0369a1' },
      { name: 'ROLLIES FAST FOOD', guj: 'રોલીઝ ફાસ્ટ ફૂડ', color: '#b45309' },
    ],
  },
  {
    buildingId: -190515739014681,
    chunkKey: 'c_-1_-1',
    title: 'BIG BITE FOOD COURT',
    gujarati: 'બિગ બાઇટ · રેસકોર્સ રીંગ રોડ',
    kind: 'food',
    accentColor: '#dc2626',
    wallColor: '#ded6c8',
    shops: [
      { name: 'BIG BITE FAST FOOD', guj: 'બિગ બાઇટ ફાસ્ટ ફૂડ', color: '#dc2626', textColor: '#fef08a' },
      { name: 'SHIV ICE CREAM', guj: 'શિવ આઇસક્રીમ', color: '#0369a1' },
    ],
  },
  {
    buildingId: -182945254826146,
    chunkKey: 'c_-1_-1',
    title: 'KALYAN NAGAR CORNER',
    gujarati: 'કલ્યાણ નગર કોર્નર · રેસકોર્સ',
    kind: 'food',
    accentColor: '#9333ea',
    wallColor: '#d9dde3',
    shops: [
      { name: 'SAI DRIVING ACADEMY', guj: 'સાઈ ડ્રાઇવિંગ એકેડમી', color: '#1e293b' },
      { name: 'MWAI DESSERT LOUNGE', guj: 'મ્વાઈ ડેઝર્ટ લાઉન્જ', color: '#6b21a8' },
    ],
  },
  {
    buildingId: -120190551550225,
    chunkKey: 'c_-1_-1',
    title: 'INDOOR STADIUM SQUARE',
    gujarati: 'વીર સાવરકર સ્ટેડિયમ સામે',
    kind: 'retail',
    accentColor: '#1e3a8a',
    wallColor: '#d6dde4',
    shops: [
      { name: 'STADIUM SPORTS SHOP', guj: 'સ્ટેડિયમ સ્પોર્ટ્સ', color: '#0369a1' },
      { name: 'ICICI BANK · ATM', guj: 'આઈસીઆઈસીઆઈ બેંક', color: '#b45309' },
    ],
  },
  {
    buildingId: -157541496689572,
    chunkKey: 'c_-1_-1',
    title: 'PRIDE EMPIRE · OPP. INDOOR STADIUM',
    gujarati: 'પ્રાઇડ એમ્પાયર · ઈન્ડોર સ્ટેડિયમ સામે',
    kind: 'bank',
    accentColor: '#1e3a8a',
    wallColor: '#cfd8e3',
    shops: [
      { name: 'HDFC BANK', guj: 'એચડીએફસી બેંક · પ્રાઇડ એમ્પાયર', color: '#003874' },
      { name: 'UNION BANK OF INDIA', guj: 'યુનિયન બેંક ઓફ ઈન્ડિયા', color: '#b91c1c' },
    ],
  },
  {
    buildingId: -24986831053516,
    chunkKey: 'c_-1_-1',
    title: 'STADIUM CORPORATE CHAMBERS',
    gujarati: 'સ્ટેડિયમ કોર્પોરેટ હાઉસ',
    kind: 'bank',
    accentColor: '#1e40af',
    wallColor: '#d6dce2',
    shops: [
      { name: 'BANK OF BARODA · ATM', guj: 'બેંક ઓફ બરોડા', color: '#ea580c' },
      { name: 'PRIDE FINANCIAL PLAZA', guj: 'ફાઇનાન્સ એન્ડ ટેક્સ ઓફિસ', color: '#1e293b' },
    ],
  },
  {
    buildingId: -90947076841864,
    chunkKey: 'c_-1_-1',
    title: 'DECATHLON SPORTS · RAJKOT',
    gujarati: 'ડેકાથલોન સ્પોર્ટ્સ · રાજકોટ',
    kind: 'sports',
    accentColor: '#007dbf',
    wallColor: '#0068a8',
    shops: [
      { name: 'DECATHLON SPORTS RAJKOT', guj: 'ડેકાથલોન સ્પોર્ટિંગ ગૂડ્સ', color: '#007dbf' },
    ],
  },
  {
    buildingId: -119790239022247,
    chunkKey: 'c_-1_-1',
    title: 'PRATYAKSH KAR BHAVAN',
    gujarati: 'પ્રત્યક્ષ કર ભવન · આવકવેરા વિભાગ',
    kind: 'civic',
    accentColor: '#334155',
    wallColor: '#dcd9d0',
    shops: [
      { name: 'INCOME TAX · PRATYAKSH KAR', guj: 'આવકવેરા કચેરી', color: '#1e293b' },
      { name: 'MAP COLLABORATIVE', guj: 'આર્કિટેક્ટ ઓફિસ', color: '#475569' },
    ],
  },
  {
    buildingId: -273433490758371,
    chunkKey: 'c_-1_-2',
    title: 'CENTRAL GST BHAVAN · RAJKOT',
    gujarati: 'સેન્ટ્રલ જીએસટી ભવન · રાજકોટ',
    kind: 'civic',
    accentColor: '#1e3a8a',
    wallColor: '#dad6cb',
    shops: [
      { name: 'CGST & CENTRAL EXCISE HQ', guj: 'કેન્દ્રીય જીએસટી અને કસ્ટમ્સ', color: '#1e3a8a' },
      { name: 'TAXPAYER SEVA KENDRA', guj: 'કરદાતા સેવા કેન્દ્ર', color: '#0f766e' },
    ],
  },
  {
    buildingId: -68678185142863,
    chunkKey: 'c_-1_-2',
    title: 'CENTRAL EXCISE & CUSTOMS ANNEX',
    gujarati: 'સેન્ટ્રલ એક્સાઇઝ ભવન · રેસકોર્સ',
    kind: 'civic',
    accentColor: '#334155',
    wallColor: '#d7d2c5',
    shops: [{ name: 'CUSTOMS & GST ANNEX', guj: 'જીએસટી પરિસર', color: '#334155' }],
  },

  // ==================== NORTH SIDE (Airport Main Rd -> Press Rd) ====================
  {
    buildingId: -276343334731534,
    chunkKey: 'c_-1_-2',
    title: 'SANIDHYA APARTMENT',
    gujarati: 'સાનિધ્ય એપાર્ટમેન્ટ · એરપોર્ટ રોડ',
    kind: 'retail',
    accentColor: '#0284c7',
    wallColor: '#e0d9cc',
    shops: [
      { name: 'ATHER GRID CHARGING', guj: 'એથર ચાર્જિંગ સ્ટેશન', color: '#0f766e' },
      { name: 'ADITYA APPARELS', guj: 'આદિત્ય એપેરલ્સ', color: '#1d4ed8' },
    ],
  },
  {
    buildingId: -278379368643345,
    chunkKey: 'c_-1_-2',
    title: 'AIRPORT CORNER ARCADE',
    gujarati: 'એરપોર્ટ કોર્નર શોપ્સ',
    kind: 'retail',
    accentColor: '#0f766e',
    wallColor: '#d8d5ca',
    shops: [{ name: 'TRAVELERS PHARMACY · ATM', guj: 'ફાર્મસી · એટીએમ', color: '#0f766e' }],
  },
  {
    buildingId: -158119813161913,
    chunkKey: 'c_-1_-2',
    title: 'RACE COURSE NORTH CHAMBERS',
    gujarati: 'રેસકોર્સ નોર્થ ચેમ્બર્સ',
    kind: 'hotel',
    accentColor: '#7c2d12',
    wallColor: '#ded7cb',
    shops: [{ name: 'SATYAM TRAVELS & TOURS', guj: 'સત્યમ ટ્રાવેલ્સ', color: '#7c2d12' }],
  },
  {
    buildingId: -66034267375311,
    chunkKey: 'c_-1_-2',
    title: 'THE SKY IMPERIAL AARIVAA',
    gujarati: 'ધ સ્કાય ઈમ્પિરિયલ આરીવા લક્ઝરી',
    kind: 'hotel',
    accentColor: '#9d174d',
    wallColor: '#e2d7ca',
    shops: [
      { name: 'SKY IMPERIAL HOTEL', guj: 'હોટેલ સ્કાય ઈમ્પિરિયલ', color: '#831843' },
      { name: 'AARIVAA BANQUETS', guj: 'આરીવા લક્ઝરી સ્યુટ્સ', color: '#9f1239' },
    ],
  },
  {
    buildingId: -253420436097291,
    chunkKey: 'c_-1_-2',
    title: 'AIRPORT ROAD PLAZA',
    gujarati: 'એરપોર્ટ મેઈન રોડ પ્લાઝા',
    kind: 'food',
    accentColor: '#b45309',
    wallColor: '#ded7c9',
    shops: [
      { name: 'SATYANARAYAN MADRAS CAFE', guj: 'મદ્રાસ કાફે', color: '#b45309' },
      { name: 'ANTOP FAMILY SALON', guj: 'એન્ટોપ સલૂન', color: '#334155' },
    ],
  },
  {
    buildingId: -130404904525506,
    chunkKey: 'c_-1_-2',
    title: 'PARADE GROUND PAVILION',
    gujarati: 'પોલીસ હેડક્વાર્ટર પરેડ ગ્રાઉન્ડ',
    kind: 'civic',
    accentColor: '#1e3a8a',
    wallColor: '#dbd5c9',
    shops: [{ name: 'POLICE PARADE GROUND HQ', guj: 'પોલીસ પરેડ ગ્રાઉન્ડ', color: '#1e3a8a' }],
  },
  {
    buildingId: -230673455225723,
    chunkKey: 'c_-1_-2',
    title: 'PRAGTESHWAR COMPLEX',
    gujarati: 'પ્રાગ્તેશ્વર · પ્રેસ રોડ કોર્નર',
    kind: 'civic',
    accentColor: '#b45309',
    wallColor: '#ded6c6',
    shops: [{ name: 'EKLAVYA SCHOOL WING', guj: 'એકલવ્ય સ્કૂલ પરિસર', color: '#92400e' }],
  },

  // ==================== EAST SIDE (Press Rd -> Bahumali -> Akashvani -> Police Comm -> Jilla) ====================
  {
    buildingId: -262666595108898,
    chunkKey: 'c_0_-2',
    title: 'GAZETTE OFFICE & GOVT PRESS',
    gujarati: 'સરકારી પ્રેસ અને ગેઝેટ કચેરી',
    kind: 'civic',
    accentColor: '#475569',
    wallColor: '#ddd6c8',
    shops: [{ name: 'GOVT PRINTING PRESS', guj: 'રાજ્ય મુદ્રણાલય', color: '#334155' }],
  },
  {
    buildingId: -213670832131311,
    chunkKey: 'c_0_-2',
    title: 'RDD OFFICE · RAJKOT',
    gujarati: 'આર.ડી.ડી. કચેરી · રાજકોટ',
    kind: 'civic',
    accentColor: '#1e3a8a',
    wallColor: '#dcd5c7',
    shops: [{ name: 'RDD REGIONAL OFFICE', guj: 'પ્રાદેશિક કચેરી', color: '#1e40af' }],
  },
  {
    buildingId: -180138615808073,
    chunkKey: 'c_0_-2',
    title: 'RAJKOT IRRIGATION CIRCLE',
    gujarati: 'રાજકોટ સિંચાઈ વિભાગ',
    kind: 'civic',
    accentColor: '#0369a1',
    wallColor: '#ddd8cd',
    shops: [{ name: 'IRRIGATION DEPT', guj: 'સિંચાઈ ભવન', color: '#0369a1' }],
  },
  {
    buildingId: -124993298552075,
    chunkKey: 'c_0_-1',
    title: 'DISTRICT TREASURY OFFICE',
    gujarati: 'જિલ્લા તિજોરી કચેરી · રાજકોટ',
    kind: 'civic',
    accentColor: '#1e3a8a',
    wallColor: '#ded7c9',
    shops: [{ name: 'TREASURY OFFICE RAJKOT', guj: 'તિજોરી કચેરી', color: '#1e3a8a' }],
  },
  {
    buildingId: -247204145562130,
    chunkKey: 'c_0_-1',
    title: 'JILLA SEVA SADAN - 2',
    gujarati: 'જિલ્લા સેવા સદન - ૨ · રાજકોટ',
    kind: 'civic',
    accentColor: '#b45309',
    wallColor: '#dfd8c8',
    shops: [
      { name: 'JILLA SEVA SADAN', guj: 'જિલ્લા સેવા સદન', color: '#92400e' },
      { name: 'SHREE RAM SOUND', guj: 'શ્રી રામ સાઉન્ડ', color: '#6b21a8' },
    ],
  },
  {
    buildingId: -251419812073899,
    chunkKey: 'c_0_-1',
    title: 'BAHUMALI BHAVAN · WEST WING',
    gujarati: 'બહુમાળી ભવન · કસ્તુરબા રોડ',
    kind: 'civic',
    accentColor: '#b45309',
    wallColor: '#dfd4be',
    shops: [
      { name: 'PUBLIC SEVA COUNTER', guj: 'જાહેર સેવા કેન્દ્ર', color: '#92400e' },
      { name: 'STAMP & DOCUMENT HALL', guj: 'દસ્તાવેજ વિભાગ', color: '#1e3a8a' },
    ],
  },
  {
    buildingId: -98884531761951,
    chunkKey: 'c_0_-1',
    title: 'BAHUMALI BHAVAN',
    gujarati: 'બહુમાળી ભવન · કસ્તુરબા રોડ',
    kind: 'civic',
    accentColor: '#b45309',
    wallColor: '#dfd4be',
    shops: [
      { name: 'BAHUMALI STATE OFFICES', guj: 'બહુમાળી સરકારી કચેરીઓ', color: '#92400e' },
      { name: 'LOHANA MAHILA GRUH', guj: 'લોહાણા મહિલા વિકાસ ગૃહ', color: '#1e3a8a' },
      { name: 'SBI RACPC RAJKOT', guj: 'એસ.બી.આઈ. બેંક', color: '#0284c7' },
    ],
  },
  {
    buildingId: -50056731333176,
    chunkKey: 'c_0_-1',
    title: 'AKASHVANI RAJKOT · AIR',
    gujarati: 'આકાશવાણી રાજકોટ · પ્રસાર ભારતી',
    kind: 'civic',
    accentColor: '#0f766e',
    wallColor: '#d9ddd8',
    shops: [{ name: 'ALL INDIA RADIO · AKASHVANI', guj: 'પ્રસાર ભારતી કેન્દ્ર', color: '#115e59' }],
    broadcastMast: true,
  },
  {
    buildingId: -30897975876790,
    chunkKey: 'c_0_-1',
    title: 'GERI · RESEARCH INSTITUTE',
    gujarati: 'જી.ઈ.આર.આઈ. · સીતારામ પંડિત માર્ગ',
    kind: 'civic',
    accentColor: '#0369a1',
    wallColor: '#d7dcd8',
    shops: [{ name: 'SBI COMMERCIAL BRANCH', guj: 'એસબીઆઈ કોમર્શિયલ બ્રાન્ચ', color: '#0369a1' }],
  },
  {
    buildingId: -175379512311486,
    chunkKey: 'c_0_-1',
    title: 'ADINATH TOWERS',
    gujarati: 'આદિનાથ ટાવર્સ · સીતારામ પંડિત માર્ગ',
    kind: 'retail',
    accentColor: '#0284c7',
    wallColor: '#d2dae2',
    shops: [
      { name: 'TRENDS · MG ROAD', guj: 'ટ્રેન્ડ્સ', color: '#0f172a' },
      { name: 'STAR PLAZA STORE', guj: 'સ્ટાર પ્લાઝા', color: '#0369a1' },
    ],
  },
  {
    buildingId: -22779926698380,
    chunkKey: 'c_0_-1',
    title: 'RAJKOT POLICE COMMISSIONER OFFICE',
    gujarati: 'રાજકોટ પોલીસ કમિશ્નર કચેરી',
    kind: 'civic',
    accentColor: '#1e3a8a',
    wallColor: '#e2dcd0',
    shops: [
      { name: 'COMMISSIONER OF POLICE HQ', guj: 'પોલીસ કમિશ્નર કચેરી · રાજકોટ શહેર', color: '#1e3a8a' },
      { name: 'CITIZEN HELPDESK', guj: 'નાગરિક સહાય કેન્દ્ર', color: '#991b1b' },
    ],
  },
];
