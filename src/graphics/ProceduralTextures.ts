import * as THREE from 'three';
import { isMobileDevice } from '../mobile/MobileInput';
import { loadGameSettings } from '../state/GameSettings';

export interface FacadeMaterialMaps {
  map: THREE.CanvasTexture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
}

export interface CityTextureSet {
  asphaltMap: THREE.CanvasTexture;
  asphaltNormal: THREE.Texture;
  asphaltRough: THREE.Texture;
  sidewalkMap: THREE.Texture;
  sidewalkNormal: THREE.Texture;
  sidewalkRough: THREE.Texture;
  groundMap: THREE.Texture;
  groundNormal: THREE.Texture;
  groundRough: THREE.Texture;
  grassMap: THREE.Texture;
  barkMap: THREE.Texture;
  barkNormal: THREE.Texture;
  barkRough: THREE.Texture;
  leafMap: THREE.CanvasTexture;
  gulmoharMap: THREE.CanvasTexture;
  lampHaloMap: THREE.CanvasTexture;
  facades: FacadeMaterialMaps[];
  allTextures: THREE.Texture[];
}

const GUJARATI_SHOPS = [
  { guj: 'રાજકોટ ફરસાણ & સ્વીટ્સ', eng: 'RAJKOT FARSAN', bg: '#7f1d1d', fg: '#fef08a' },
  { guj: 'શ્રી રામ મેડિકલ સ્ટોર', eng: 'SHREE RAM MEDICAL', bg: '#064e3b', fg: '#ecfdf5' },
  { guj: 'પટેલ ઇલેક્ટ્રોનિક્સ', eng: 'PATEL ELECTRONICS', bg: '#1e3a8a', fg: '#fde047' },
  { guj: 'કાઠિયાવાડી ભોજનાલય', eng: 'KATHIYAWADI THALI', bg: '#7c2d12', fg: '#fef3c7' },
  { guj: 'બંસી ડેરી & આઈસ્ક્રીમ', eng: 'BANSI DAIRY', bg: '#075985', fg: '#f0f9ff' },
  { guj: 'રાજ લક્ષ્મી જ્વેલર્સ', eng: 'RAJLAXMI JEWELLERS', bg: '#4c1d95', fg: '#fde68a' },
  { guj: 'જય અંબે ટી સ્ટોલ', eng: 'JAI AMBE CHAI', bg: '#713f12', fg: '#fef3c7' },
  { guj: 'સૌરાષ્ટ્ર બુક ડેપો', eng: 'SAURASHTRA BOOKS', bg: '#0f172a', fg: '#7dd3fc' },
  { guj: 'જય સોમનાથ પાન ભંડાર', eng: 'JAI SOMNATH PAAN', bg: '#14532d', fg: '#fef9c3' },
  { guj: 'આશાપુરી કિરાણા સ્ટોર', eng: 'ASHAPURI KIRANA', bg: '#9a3412', fg: '#fffbeb' },
  { guj: 'શિવશક્તિ ઓટો પાર્ટ્સ', eng: 'SHIVSHAKTI AUTO PARTS', bg: '#1e293b', fg: '#fbbf24' },
  { guj: 'મહાદેવ મિઠાઈ ભંડાર', eng: 'MAHADEV SWEETS', bg: '#831843', fg: '#fce7f3' },
];

export function createCityTextures(): CityTextureSet {
  const allTextures: THREE.Texture[] = [];
  const loader = new THREE.ImageLoader();
  const mobileSize = isMobileDevice() ? (loadGameSettings().graphics.preset === 'MOBILE_HIGH' ? 512 : 256) : 0;
  const loadImage = (url: string, ready: (image: HTMLImageElement) => void) =>
    loader.load(mobileSize ? url.replace('/textures/pbr/', `/textures/mobile-${mobileSize}/`) : url, ready);

  const makeCanvasTex = (canvas: HTMLCanvasElement, repeat = 1, srgb = true) => {
    const t = new THREE.CanvasTexture(canvas);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    if (repeat !== 1) t.repeat.set(repeat, repeat);
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    allTextures.push(t);
    return t;
  };

  // Flat OpenGL normal map canvas (128,128,255) upgraded asynchronously with Poly Haven _nor.jpg
  const makeNormalTex = (url: string, repeat = 1): THREE.Texture => {
    const nc = document.createElement('canvas');
    nc.width = 16;
    nc.height = 16;
    const nctx = nc.getContext('2d')!;
    nctx.fillStyle = 'rgb(128,128,255)';
    nctx.fillRect(0, 0, 16, 16);
    const tex = new THREE.CanvasTexture(nc);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (repeat !== 1) tex.repeat.set(repeat, repeat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    allTextures.push(tex);
    loadImage(url, (img) => {
      tex.image = img;
      tex.needsUpdate = true;
    });
    return tex;
  };

  const makeRoughTex = (url: string, baseGray: number, repeat = 1): THREE.Texture => {
    const c = document.createElement('canvas');
    c.width = 16;
    c.height = 16;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = `rgb(${baseGray},${baseGray},${baseGray})`;
    ctx.fillRect(0, 0, 16, 16);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (repeat !== 1) tex.repeat.set(repeat, repeat);
    tex.colorSpace = THREE.NoColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    allTextures.push(tex);
    loadImage(url, (img) => {
      tex.image = img;
      tex.needsUpdate = true;
    });
    return tex;
  };

  const makePbrColorTex = (url: string, fallbackHex: string, repeat = 1): THREE.Texture => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = fallbackHex;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (repeat !== 1) tex.repeat.set(repeat, repeat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    allTextures.push(tex);
    loadImage(url, (img) => {
      tex.image = img;
      tex.needsUpdate = true;
    });
    return tex;
  };

  // 1. Real CC0 Asphalt PBR (asphalt_02) composited with Rajkot worn lane markings & cracks
  const rc = document.createElement('canvas');
  rc.width = 1024;
  rc.height = 1024;
  const rctx = rc.getContext('2d')!;

  const paintAsphalt = (baseImg?: HTMLImageElement) => {
    if (baseImg) {
      rctx.drawImage(baseImg, 0, 0, 1024, 1024);
      // Natural dark slate bitumen grading so real asphalt cracks & aggregate remain crisp
      rctx.fillStyle = 'rgba(20, 24, 30, 0.36)';
      rctx.fillRect(0, 0, 1024, 1024);
    } else {
      rctx.fillStyle = '#252a32';
      rctx.fillRect(0, 0, 1024, 1024);
      for (let i = 0; i < 24000; i++) {
        const v = 28 + Math.floor(Math.random() * 34);
        rctx.fillStyle = `rgb(${v},${v + 2},${v + 4})`;
        rctx.fillRect(Math.random() * 1024, Math.random() * 1024, 2, 2);
      }
    }

    // Subtle tire-wear wheel tracks
    for (const tx of [140, 664]) {
      const g = rctx.createLinearGradient(tx, 0, tx + 220, 0);
      g.addColorStop(0, 'rgba(10,12,16,0)');
      g.addColorStop(0.5, 'rgba(10,12,16,0.38)');
      g.addColorStop(1, 'rgba(10,12,16,0)');
      rctx.fillStyle = g;
      rctx.fillRect(tx, 0, 220, 1024);
    }

    // Tar seam cracks
    rctx.strokeStyle = 'rgba(10, 12, 16, 0.55)';
    rctx.lineWidth = 1.6;
    for (let s = 0; s < 8; s++) {
      let cx = ((s * 173 + 90) % 900) + 60;
      let cy = (s * 131) % 1024;
      rctx.beginPath();
      rctx.moveTo(cx, cy);
      for (let k = 0; k < 10; k++) {
        cx += Math.sin(s * 3 + k) * 28;
        cy += 52;
        rctx.lineTo(cx, cy);
      }
      rctx.stroke();
    }

    // Weathered edge & double-yellow center divider markings
    rctx.fillStyle = 'rgba(232, 236, 240, 0.8)';
    rctx.fillRect(26, 0, 14, 1024);
    rctx.fillRect(984, 0, 14, 1024);
    rctx.fillStyle = 'rgba(242, 190, 44, 0.88)';
    for (let y = 24; y < 1024; y += 172) {
      rctx.fillRect(496, y, 10, 96);
      rctx.fillRect(518, y, 10, 96);
    }
  };

  paintAsphalt();
  const asphaltMap = makeCanvasTex(rc, 1, true);
  loadImage('/textures/pbr/asphalt_02_diff.jpg', (img) => {
    paintAsphalt(img);
    asphaltMap.needsUpdate = true;
  });
  const asphaltNormal = makeNormalTex('/textures/pbr/asphalt_02_nor.jpg', 1);
  const asphaltRough = makeRoughTex('/textures/pbr/asphalt_02_rough.jpg', 210, 1);

  // 2. Real CC0 Sidewalk Pavers (pavement_02)
  const sidewalkMap = makePbrColorTex('/textures/pbr/pavement_02_diff.jpg', '#9a9286', 1);
  const sidewalkNormal = makeNormalTex('/textures/pbr/pavement_02_nor.jpg', 1);
  const sidewalkRough = makeRoughTex('/textures/pbr/pavement_02_rough.jpg', 215, 1);

  // 3. Semi-arid Urban Earth Ground (derived from CC0 aerial_grass_rock, re-graded to
  // packed dusty soil so built-up city plots read as Rajkot's dry urban ground while
  // proper parks stay lush green via the separate parkMaterial) + Lush Park Lawn
  const ugc = document.createElement('canvas');
  ugc.width = 512;
  ugc.height = 512;
  const ugctx = ugc.getContext('2d')!;
  const paintUrbanGround = (img?: HTMLImageElement) => {
    if (img) {
      ugctx.drawImage(img, 0, 0, 512, 512);
      const id = ugctx.getImageData(0, 0, 512, 512);
      const d = id.data;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i];
        const g = d[i + 1];
        const b = d[i + 2];
        const lum = 0.3 * r + 0.59 * g + 0.11 * b;
        // Blend half original detail, half warm compacted-earth luminance
        d[i] = Math.min(255, (lum * 1.16 + 24) * 0.62 + r * 0.38);
        d[i + 1] = Math.min(255, (lum * 1.01 + 14) * 0.62 + g * 0.38);
        d[i + 2] = Math.min(255, (lum * 0.82 + 4) * 0.62 + b * 0.38);
      }
      ugctx.putImageData(id, 0, 0);
    } else {
      ugctx.fillStyle = '#a5947c';
      ugctx.fillRect(0, 0, 512, 512);
      for (let i = 0; i < 9000; i++) {
        const v = 128 + Math.floor(Math.random() * 58);
        ugctx.fillStyle = `rgba(${v + 16},${v + 3},${v - 18},0.45)`;
        ugctx.fillRect(Math.random() * 512, Math.random() * 512, 2 + Math.random() * 4, 2 + Math.random() * 4);
      }
    }
    // Scattered gravel / dusty earth patches for close-up detail
    for (let i = 0; i < 850; i++) {
      const x = Math.random() * 512;
      const y = Math.random() * 512;
      const w = 2 + Math.random() * 8;
      const h = 1 + Math.random() * 4;
      ugctx.fillStyle =
        i % 4 === 0
          ? 'rgba(118, 100, 78, 0.26)'
          : i % 4 === 1
            ? 'rgba(202, 186, 160, 0.22)'
            : i % 4 === 2
              ? 'rgba(102, 90, 72, 0.18)'
              : 'rgba(158, 148, 116, 0.16)';
      ugctx.fillRect(x, y, w, h);
    }
  };
  paintUrbanGround();
  const groundMap = makeCanvasTex(ugc, 520, true);
  loadImage('/textures/pbr/aerial_grass_rock_diff.jpg', (img) => {
    paintUrbanGround(img);
    groundMap.needsUpdate = true;
  });
  const groundNormal = makeNormalTex('/textures/pbr/aerial_grass_rock_nor.jpg', 520);
  const groundRough = makeRoughTex('/textures/pbr/aerial_grass_rock_rough.jpg', 235, 520);

  const gsc = document.createElement('canvas');
  gsc.width = 512;
  gsc.height = 512;
  const gsctx = gsc.getContext('2d')!;
  gsctx.fillStyle = '#3f7638';
  gsctx.fillRect(0, 0, 512, 512);
  const paintGrass = (img?: HTMLImageElement) => {
    if (img) {
      gsctx.drawImage(img, 0, 0, 512, 512);
      gsctx.fillStyle = 'rgba(42, 110, 44, 0.34)';
      gsctx.fillRect(0, 0, 512, 512);
    } else {
      for (let i = 0; i < 12000; i++) {
        const r = Math.random();
        gsctx.fillStyle = r > 0.6 ? '#4e8a45' : r > 0.25 ? '#35662f' : '#639246';
        gsctx.fillRect(Math.random() * 512, Math.random() * 512, 3, 2);
      }
    }
  };
  paintGrass();
  const grassMap = makeCanvasTex(gsc, 14, true);
  loadImage('/textures/pbr/aerial_grass_rock_diff.jpg', (img) => {
    paintGrass(img);
    grassMap.needsUpdate = true;
  });

  // 4. Real CC0 Tree Bark (bark_brown_02) & Crisp Botanical Alpha Leaf Cards + Radial Lamp Halo
  const barkMap = makePbrColorTex('/textures/pbr/bark_brown_02_diff.jpg', '#4e392a', 1);
  const barkNormal = makeNormalTex('/textures/pbr/bark_brown_02_nor.jpg', 1);
  const barkRough = makeRoughTex('/textures/pbr/bark_brown_02_rough.jpg', 230, 1);

  const lfc = document.createElement('canvas');
  lfc.width = 256;
  lfc.height = 256;
  const lfctx = lfc.getContext('2d')!;
  lfctx.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 145; i++) {
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.random() * 98;
    const lx = 128 + Math.cos(ang) * rad * 0.85;
    const ly = 128 + Math.sin(ang) * rad * 0.85;
    lfctx.save();
    lfctx.translate(lx, ly);
    lfctx.rotate(ang);
    const g = 82 + Math.floor(Math.random() * 56);
    lfctx.fillStyle = `rgb(${Math.floor(g * 0.42)},${g},${Math.floor(g * 0.32)})`;
    lfctx.beginPath();
    lfctx.ellipse(0, 0, 20, 9, 0, 0, Math.PI * 2);
    lfctx.fill();
    lfctx.restore();
  }
  const leafMap = new THREE.CanvasTexture(lfc);
  leafMap.colorSpace = THREE.SRGBColorSpace;
  leafMap.generateMipmaps = true;
  allTextures.push(leafMap);

  // Flowering Indian Gulmohar (crimson-orange blossoms mixed with lush green)
  const glc = document.createElement('canvas');
  glc.width = 256;
  glc.height = 256;
  const glctx = glc.getContext('2d')!;
  glctx.drawImage(lfc, 0, 0);
  for (let i = 0; i < 65; i++) {
    const ang = Math.random() * Math.PI * 2;
    const rad = Math.random() * 88;
    const lx = 128 + Math.cos(ang) * rad * 0.85;
    const ly = 128 + Math.sin(ang) * rad * 0.85;
    glctx.fillStyle = i % 3 === 0 ? '#dc2626' : i % 3 === 1 ? '#ea580c' : '#f97316';
    glctx.beginPath();
    glctx.arc(lx, ly, 6 + Math.random() * 5, 0, Math.PI * 2);
    glctx.fill();
  }
  const gulmoharMap = new THREE.CanvasTexture(glc);
  gulmoharMap.colorSpace = THREE.SRGBColorSpace;
  gulmoharMap.generateMipmaps = true;
  allTextures.push(gulmoharMap);

  // Soft radial light pool / halo sprite texture for streetlamps
  const hc = document.createElement('canvas');
  hc.width = 128;
  hc.height = 128;
  const hctx = hc.getContext('2d')!;
  const hg = hctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  hg.addColorStop(0, 'rgba(255, 224, 160, 0.95)');
  hg.addColorStop(0.32, 'rgba(255, 196, 110, 0.42)');
  hg.addColorStop(0.7, 'rgba(255, 175, 85, 0.10)');
  hg.addColorStop(1, 'rgba(255, 170, 80, 0.0)');
  hctx.fillStyle = hg;
  hctx.fillRect(0, 0, 128, 128);
  const lampHaloMap = makeCanvasTex(hc, 1, true);

  // 5. Ten Reusable Indian Architectural Facade Atlases (Houses, Apartments, Shops, Towers, Industrial)
  const palettes = [
    { wall: '#e5d4bb', trim: '#c3ad8c', accent: '#7c664a', glass: '#1a2f44', lit: '#f6d086', isGlass: false, isBrick: false, shops: true, isHouse: false, isIndustrial: false, shopOffset: 0 },
    { wall: '#5e7a94', trim: '#384f63', accent: '#1e293b', glass: '#163554', lit: '#bae6fd', isGlass: true, isBrick: false, shops: false, isHouse: false, isIndustrial: false, shopOffset: 2 },
    { wall: '#cf8a6b', trim: '#a66549', accent: '#6d3d28', glass: '#262426', lit: '#f7c873', isGlass: false, isBrick: true, shops: true, isHouse: false, isIndustrial: false, shopOffset: 2 },
    { wall: '#ebe4d6', trim: '#c2b39b', accent: '#83725b', glass: '#283645', lit: '#f5dc9c', isGlass: false, isBrick: false, shops: false, isHouse: true, isIndustrial: false, shopOffset: 4 },
    { wall: '#d8cbb8', trim: '#997c58', accent: '#695238', glass: '#1c2b3a', lit: '#f5d27e', isGlass: false, isBrick: false, shops: true, isHouse: false, isIndustrial: false, shopOffset: 4 },
    { wall: '#c7bfb5', trim: '#91877c', accent: '#57534e', glass: '#23262b', lit: '#f3c892', isGlass: false, isBrick: true, shops: true, isHouse: false, isIndustrial: false, shopOffset: 6 },
    { wall: '#cde0d6', trim: '#8fb2a0', accent: '#3d5e4e', glass: '#1f3630', lit: '#fde68a', isGlass: false, isBrick: false, shops: false, isHouse: true, isIndustrial: false, shopOffset: 1 },
    { wall: '#e8c4b0', trim: '#bf8e76', accent: '#7a4d3a', glass: '#222b38', lit: '#fed7aa', isGlass: false, isBrick: false, shops: false, isHouse: true, isIndustrial: false, shopOffset: 3 },
    { wall: '#94a3b8', trim: '#64748b', accent: '#334155', glass: '#1e293b', lit: '#e0f2fe', isGlass: false, isBrick: false, shops: false, isHouse: false, isIndustrial: true, shopOffset: 5 },
    { wall: '#e6d39c', trim: '#bfa258', accent: '#755c24', glass: '#1b2c3d', lit: '#fef08a', isGlass: false, isBrick: true, shops: true, isHouse: false, isIndustrial: false, shopOffset: 7 },
  ];

  const plasterNormal = makeNormalTex('/textures/pbr/plastered_wall_02_nor.jpg', 2);
  const brickNormal = makeNormalTex('/textures/pbr/red_brick_03_nor.jpg', 2);

  let plasterImg: HTMLImageElement | null = null;
  let brickImg: HTMLImageElement | null = null;
  const facadeRebuildFns: Array<() => void> = [];

  const facades = palettes.map((pal) => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 1024;
    const ctx = c.getContext('2d')!;

    const rfc = document.createElement('canvas');
    rfc.width = 1024;
    rfc.height = 1024;
    const rfctx = rfc.getContext('2d')!;

    const ec = document.createElement('canvas');
    ec.width = 1024;
    ec.height = 1024;
    const ectx = ec.getContext('2d')!;

    const mapTex = makeCanvasTex(c, 1, true);
    const roughTex = makeCanvasTex(rfc, 1, false);
    const emissiveTex = makeCanvasTex(ec, 1, true);

    const drawFacade = () => {
      const basePbr = pal.isBrick ? brickImg : plasterImg;
      if (basePbr) {
        // Tile 2x2 real 1k CC0 brick/plaster across the 1024x1024 atlas
        for (let ty = 0; ty < 2; ty++) {
          for (let tx = 0; tx < 2; tx++) {
            ctx.drawImage(basePbr, tx * 512, ty * 512, 512, 512);
          }
        }
        ctx.fillStyle = pal.wall;
        ctx.globalAlpha = pal.isBrick ? 0.56 : 0.72;
        ctx.fillRect(0, 0, 1024, 1024);
        ctx.globalAlpha = 1.0;
      } else {
        ctx.fillStyle = pal.wall;
        ctx.fillRect(0, 0, 1024, 1024);
      }

      rfctx.fillStyle = pal.isGlass ? '#585858' : '#eaeaea';
      rfctx.fillRect(0, 0, 1024, 1024);
      ectx.fillStyle = '#000000';
      ectx.fillRect(0, 0, 1024, 1024);

      for (let row = 0; row < 4; row++) {
        const y0 = row * 256;
        ctx.fillStyle = pal.trim;
        ctx.fillRect(0, y0, 1024, 24);
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(0, y0 + 24, 1024, 8);

        const isGroundShopRow = pal.shops && row === 3;
        const isHouseGroundRow = pal.isHouse && row === 3;

        for (let col = 0; col < 4; col++) {
          const bx = col * 256;
          if (pal.isIndustrial && row === 3 && (col === 1 || col === 2)) {
            // Warehouse / industrial loading bay shutter
            ctx.fillStyle = '#475569';
            ctx.fillRect(bx + 24, y0 + 50, 208, 196);
            for (let sy = y0 + 62; sy < y0 + 244; sy += 14) {
              ctx.fillStyle = 'rgba(0,0,0,0.28)';
              ctx.fillRect(bx + 24, sy, 208, 4);
            }
            continue;
          }
          if (isHouseGroundRow && (col === 1 || col === 2)) {
            // Residential house wooden/steel entrance door + veranda porch light
            const dx = bx + 68;
            const dy = y0 + 78;
            ctx.fillStyle = pal.accent;
            ctx.fillRect(dx - 8, dy - 8, 120, 174);
            ctx.fillStyle = col === 1 ? '#5c3a21' : '#3f2e21';
            ctx.fillRect(dx, dy, 104, 166);
            ctx.fillStyle = '#d4af37';
            ctx.fillRect(dx + 84, dy + 82, 8, 18);
            ectx.fillStyle = '#f6d086';
            ectx.fillRect(dx + 38, dy - 26, 28, 12);
            continue;
          }
          if (isGroundShopRow) {
            const shop = GUJARATI_SHOPS[(pal.shopOffset + col) % GUJARATI_SHOPS.length];
            const signX = bx + 12;
            const signY = y0 + 28;
            const signW = 232;
            const signH = 54;
            ctx.fillStyle = shop.bg;
            ctx.fillRect(signX, signY, signW, signH);
            ctx.strokeStyle = '#e2e8f0';
            ctx.lineWidth = 3;
            ctx.strokeRect(signX + 2, signY + 2, signW - 4, signH - 4);

            ctx.fillStyle = shop.fg;
            ctx.textAlign = 'center';
            ctx.font = 'bold 20px "Nirmala UI", "Shruti", "Noto Sans Gujarati", sans-serif';
            ctx.fillText(shop.guj, signX + signW / 2, signY + 27, signW - 14);
            ctx.font = 'bold 12px "Segoe UI", sans-serif';
            ctx.fillText(shop.eng, signX + signW / 2, signY + 46, signW - 14);

            // Restrained backlit fascia glow (not blown-out solid blocks)
            ectx.fillStyle = shop.fg;
            ectx.globalAlpha = 0.28;
            ectx.fillRect(signX + 6, signY + 6, signW - 12, signH - 12);
            ectx.globalAlpha = 1.0;

            const winX = bx + 20;
            const winY = y0 + 94;
            const winW = 216;
            const winH = 148;
            if (col % 3 === 2) {
              ctx.fillStyle = '#64748b';
              ctx.fillRect(winX, winY, winW, winH);
              for (let sy = winY; sy < winY + winH; sy += 12) {
                ctx.fillStyle = 'rgba(0,0,0,0.24)';
                ctx.fillRect(winX, sy, winW, 4);
              }
            } else {
              // Open shopfront: warm lit interior visible even in daytime, with
              // shelves, colourful goods and glass mullions for a lively bazaar feel.
              const sg = ctx.createLinearGradient(winX, winY, winX, winY + winH);
              sg.addColorStop(0, '#3a2a18');
              sg.addColorStop(0.35, '#7a592e');
              sg.addColorStop(0.78, '#b98544');
              sg.addColorStop(1, '#d6a35c');
              ctx.fillStyle = sg;
              ctx.fillRect(winX, winY, winW, winH);
              rfctx.fillStyle = '#3a3a3a';
              rfctx.fillRect(winX, winY, winW, winH);

              // Dark shelf ledges
              ctx.fillStyle = 'rgba(28, 18, 8, 0.72)';
              ctx.fillRect(winX + 8, winY + 56, winW - 16, 5);
              ctx.fillRect(winX + 8, winY + 102, winW - 16, 5);
              // Assorted packaged goods on shelves
              const goodsCols = [
                '#dc2626', '#2563eb', '#16a34a', '#f59e0b', '#f8fafc',
                '#a855f7', '#0ea5e9', '#fde047', '#ec4899',
              ];
              for (let gi = 0; gi < 20; gi++) {
                const colIdx = (gi + col * 3 + pal.shopOffset) % goodsCols.length;
                ctx.fillStyle = goodsCols[colIdx];
                ctx.globalAlpha = 0.86;
                const gx = winX + 12 + (gi % 10) * 20;
                const gy = gi < 10 ? winY + 32 + ((gi * 7) % 6) : winY + 76 + ((gi * 5) % 7);
                ctx.fillRect(gx, gy, 13, gi < 10 ? 24 - ((gi * 7) % 6) : 26 - ((gi * 5) % 7));
                ctx.globalAlpha = 1;
              }
              // Glass panes & dark mullions
              ctx.fillStyle = '#0f172a';
              ctx.fillRect(winX + winW * 0.48, winY, 8, winH);
              ctx.fillRect(winX, winY, 6, winH);
              ctx.fillRect(winX + winW - 6, winY, 6, winH);
              // Diagonal glass reflection streaks
              ctx.strokeStyle = 'rgba(224, 242, 254, 0.30)';
              ctx.lineWidth = 9;
              ctx.beginPath();
              ctx.moveTo(winX + 22, winY + winH - 4);
              ctx.lineTo(winX + 88, winY + 4);
              ctx.stroke();
              ctx.lineWidth = 4;
              ctx.beginPath();
              ctx.moveTo(winX + 42, winY + winH - 4);
              ctx.lineTo(winX + 108, winY + 4);
              ctx.stroke();

              // Matching warm emissive glow for dusk/night activation
              const eg = ectx.createLinearGradient(winX, winY, winX, winY + winH);
              eg.addColorStop(0, '#9a6e38');
              eg.addColorStop(0.55, '#593d1c');
              eg.addColorStop(1, '#26180a');
              ectx.fillStyle = eg;
              ectx.fillRect(winX + 6, winY + 8, winW - 12, winH - 16);
              ectx.fillStyle = '#000000';
              ectx.fillRect(winX + winW * 0.48, winY + 8, 8, winH - 16);
              ectx.fillRect(winX + 6, winY + 58, winW - 12, 8);
            }
            continue;
          }

          const wx = bx + 38;
          const wy = y0 + 48;
          const ww = 180;
          const wh = 132;

          ctx.fillStyle = pal.accent;
          ctx.fillRect(wx - 8, wy - 8, ww + 16, wh + 16);

          const grad = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
          grad.addColorStop(0, pal.glass);
          grad.addColorStop(0.6, '#2d4b69');
          grad.addColorStop(1, '#587b9c');
          ctx.fillStyle = grad;
          ctx.fillRect(wx, wy, ww, wh);

          // Glossy glass roughness so HDR sky & sun reflections glint cleanly
          rfctx.fillStyle = '#121212';
          rfctx.fillRect(wx, wy, ww, wh);

          ctx.fillStyle = pal.accent;
          ctx.fillRect(wx + ww * 0.33, wy, 6, wh);
          ctx.fillRect(wx + ww * 0.66, wy, 6, wh);
          ctx.fillRect(wx, wy + wh * 0.45, ww, 5);

          ctx.fillStyle = pal.trim;
          ctx.fillRect(wx - 14, wy - 16, ww + 28, 12);

          if (!pal.isGlass && (col + row) % 2 === 0) {
            const balY = wy + wh - 12;
            ctx.fillStyle = pal.trim;
            ctx.fillRect(wx - 14, balY + 42, ww + 28, 16);
            ctx.fillStyle = '#334155';
            ctx.fillRect(wx - 12, balY, ww + 24, 6);
            for (let rx = wx - 10; rx <= wx + ww + 8; rx += 18) {
              ctx.fillRect(rx, balY, 4, 44);
            }
          } else if (!pal.isGlass && col === 1) {
            ctx.fillStyle = '#e2e8f0';
            ctx.fillRect(bx + 188, y0 + 188, 42, 30);
            ctx.fillStyle = '#334155';
            ctx.beginPath();
            ctx.arc(bx + 203, y0 + 203, 10, 0, Math.PI * 2);
            ctx.fill();
          }

          if (((row * 5 + col * 3 + pal.shopOffset) % 3) !== 0) {
            ectx.fillStyle = pal.lit;
            ectx.globalAlpha = 0.55;
            ectx.fillRect(wx + 6, wy + 6, ww * 0.33 - 8, wh * 0.45 - 8);
            if ((row + col) % 2 === 0) {
              ectx.fillRect(wx + ww * 0.33 + 8, wy + wh * 0.45 + 6, ww * 0.33 - 10, wh * 0.55 - 12);
            }
            ectx.globalAlpha = 1.0;
          }
        }
      }

      mapTex.needsUpdate = true;
      roughTex.needsUpdate = true;
      emissiveTex.needsUpdate = true;
    };

    drawFacade();
    facadeRebuildFns.push(drawFacade);

    return {
      map: mapTex,
      normalMap: pal.isBrick ? brickNormal : plasterNormal,
      roughnessMap: roughTex,
      emissiveMap: emissiveTex,
    };
  });

  loadImage('/textures/pbr/plastered_wall_02_diff.jpg', (img) => {
    plasterImg = img;
    for (const fn of facadeRebuildFns) fn();
  });
  loadImage('/textures/pbr/red_brick_03_diff.jpg', (img) => {
    brickImg = img;
    for (const fn of facadeRebuildFns) fn();
  });

  return {
    asphaltMap,
    asphaltNormal,
    asphaltRough,
    sidewalkMap,
    sidewalkNormal,
    sidewalkRough,
    groundMap,
    groundNormal,
    groundRough,
    grassMap,
    barkMap,
    barkNormal,
    barkRough,
    leafMap,
    gulmoharMap,
    lampHaloMap,
    facades,
    allTextures,
  };
}
