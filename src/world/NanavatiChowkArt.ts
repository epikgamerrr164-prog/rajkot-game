/**
 * Procedural canvas artwork for the Nanavati Chowk / Sterling Hospital
 * reconstruction. Every painter below is a hand-coded, stylised recreation of
 * what the project owner's reference photos and public Street View imagery
 * show. No map tiles, photographs or third-party artwork are copied into the
 * textures; lettering, logos and facades are redrawn from scratch.
 */

export type ArtPainter = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

export interface ArtSpec {
  w: number;
  h: number;
  paint: ArtPainter;
  /** True when the painter leaves transparent pixels (rooftop letters, cut-outs). */
  transparent?: boolean;
}

const GUJ = '"Noto Sans Gujarati", "Nirmala UI", "Shruti", "Segoe UI", sans-serif';
const LAT = '"Segoe UI", "Arial", system-ui, sans-serif';
const LOGO = '"Trebuchet MS", "Segoe UI", sans-serif';

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rad = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function fillRR(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, color: string): void {
  ctx.fillStyle = color;
  rr(ctx, x, y, w, h, r);
  ctx.fill();
}

/** Draw text fitted to maxW and return the rendered font size. */
function text(
  ctx: CanvasRenderingContext2D,
  str: string,
  x: number,
  y: number,
  maxW: number,
  px: number,
  color: string,
  opts: { weight?: string | number; family?: string; align?: CanvasTextAlign; baseline?: CanvasTextBaseline; stroke?: string; strokeW?: number; style?: string } = {}
): number {
  let size = px;
  const family = opts.family ?? LAT;
  const weight = opts.weight ?? 700;
  const style = opts.style ?? '';
  for (let i = 0; i < 18; i++) {
    ctx.font = `${style} ${weight} ${size}px ${family}`.trim();
    if (ctx.measureText(str).width <= maxW || size <= 5) break;
    size *= Math.max(0.8, maxW / ctx.measureText(str).width);
  }
  ctx.textAlign = opts.align ?? 'center';
  ctx.textBaseline = opts.baseline ?? 'middle';
  if (opts.stroke) {
    ctx.strokeStyle = opts.stroke;
    ctx.lineWidth = opts.strokeW ?? 2;
    ctx.strokeText(str, x, y, maxW);
  }
  ctx.fillStyle = color;
  ctx.fillText(str, x, y, maxW);
  return size;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Blue curtain-wall pane with sky reflection and mullion lines. */
function glassPane(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number, tone: 'blue' | 'teal' | 'dark' = 'blue'): void {
  const r = rng(seed);
  const g = ctx.createLinearGradient(x, y, x + w * 0.35, y + h);
  if (tone === 'blue') {
    g.addColorStop(0, '#5f9ccf');
    g.addColorStop(0.35, '#3578b4');
    g.addColorStop(0.75, '#235587');
    g.addColorStop(1, '#173b60');
  } else if (tone === 'teal') {
    g.addColorStop(0, '#5aa6ad');
    g.addColorStop(0.4, '#2f7d8c');
    g.addColorStop(0.8, '#1d5368');
    g.addColorStop(1, '#15394c');
  } else {
    g.addColorStop(0, '#3d5063');
    g.addColorStop(0.6, '#1d2a38');
    g.addColorStop(1, '#111a24');
  }
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  // soft sky reflection
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.globalAlpha = 0.16 + r() * 0.12;
  ctx.fillStyle = '#e8f4ff';
  ctx.beginPath();
  const sx = x + w * (0.1 + r() * 0.4);
  ctx.moveTo(sx, y);
  ctx.lineTo(sx + w * 0.28, y);
  ctx.lineTo(sx - w * 0.08, y + h);
  ctx.lineTo(sx - w * 0.36, y + h);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.restore();
  // transom + mullion
  ctx.strokeStyle = 'rgba(12, 24, 38, 0.55)';
  ctx.lineWidth = Math.max(1, w * 0.018);
  ctx.beginPath();
  ctx.moveTo(x + w * 0.5, y);
  ctx.lineTo(x + w * 0.5, y + h);
  ctx.moveTo(x, y + h * 0.5);
  ctx.lineTo(x + w, y + h * 0.5);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(210, 232, 248, 0.28)';
  ctx.lineWidth = Math.max(1, w * 0.012);
  ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
}

/** Small wall-mounted AC outdoor unit. */
function acUnit(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.fillStyle = '#d9dde0';
  ctx.fillRect(x, y, s, s * 0.62);
  ctx.strokeStyle = '#8b959d';
  ctx.lineWidth = Math.max(1, s * 0.05);
  ctx.strokeRect(x, y, s, s * 0.62);
  ctx.beginPath();
  ctx.arc(x + s * 0.68, y + s * 0.31, s * 0.19, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = 'rgba(40, 52, 62, 0.35)';
  ctx.fillRect(x + s * 0.08, y + s * 0.14, s * 0.38, s * 0.34);
}

/** Pasted paper poster with a bold headline and a couple of colour blocks. */
function poster(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg: string,
  accent: string,
  title: string,
  sub: string,
  titleColor = '#ffffff'
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(x + w * 0.04, y + h * 0.05, w, h);
  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = accent;
  ctx.fillRect(x, y, w, h * 0.2);
  ctx.fillRect(x, y + h * 0.82, w, h * 0.18);
  text(ctx, title, x + w * 0.5, y + h * 0.36, w * 0.88, h * 0.26, titleColor, { weight: 800 });
  text(ctx, sub, x + w * 0.5, y + h * 0.62, w * 0.84, h * 0.15, '#1f2937', { weight: 600 });
  // tiny portrait/photo placeholder
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.fillRect(x + w * 0.62, y + h * 0.26, w * 0.26, h * 0.42);
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(x + w * 0.75, y + h * 0.4, Math.min(w, h) * 0.07, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

// ============================================================================
// DIVYA BHASKAR / WINGS IVF BLOCK (south corner, segments A, B recessed, C)
// ============================================================================

const DIVYA_H = 21.6;

function paintDivyaFacade(ctx: CanvasRenderingContext2D, w: number, h: number, variant: 'A' | 'C'): void {
  const Y = (m: number) => h * (1 - m / DIVYA_H);
  const M = (m: number) => (m / DIVYA_H) * h;
  // base wall
  ctx.fillStyle = '#e4e8ea';
  ctx.fillRect(0, 0, w, h);

  // Ground floor peach-stone shops (0 .. 3.6 m)
  ctx.fillStyle = '#e6b88f';
  ctx.fillRect(0, Y(3.6), w, M(3.6));
  const tiles = variant === 'A' ? 12 : 10;
  for (let i = 0; i < tiles; i++) {
    for (let j = 0; j < 4; j++) {
      ctx.fillStyle = (i + j) % 2 === 0 ? 'rgba(255,240,220,0.16)' : 'rgba(120,70,40,0.08)';
      ctx.fillRect((i * w) / tiles + 1, Y(3.6) + (j * M(3.6)) / 4 + 1, w / tiles - 2, M(3.6) / 4 - 2);
    }
  }
  const bays = variant === 'A' ? 4 : 3;
  const signCols = ['#d92d20', '#1d4ed8', '#f97316', '#15803d', '#7c3aed', '#0f766e'];
  for (let i = 0; i < bays; i++) {
    const bx = (i + 0.06) * (w / bays);
    const bw = 0.88 * (w / bays);
    // dark shop opening
    ctx.fillStyle = '#1d2630';
    ctx.fillRect(bx, Y(2.95), bw, M(2.35));
    // warm interior glow + shelves
    const g = ctx.createLinearGradient(0, Y(2.9), 0, Y(0.6));
    g.addColorStop(0, 'rgba(255,214,150,0.25)');
    g.addColorStop(1, 'rgba(20,20,25,0.1)');
    ctx.fillStyle = g;
    ctx.fillRect(bx + bw * 0.06, Y(2.75), bw * 0.88, M(2.0));
    ctx.fillStyle = 'rgba(230,240,250,0.2)';
    ctx.fillRect(bx + bw * 0.5 - 1, Y(2.9), 2, M(2.2));
    // sign board
    const col = signCols[(i + (variant === 'A' ? 1 : 0)) % signCols.length];
    ctx.fillStyle = col;
    ctx.fillRect(bx, Y(3.52), bw, M(0.62));
    const labels = variant === 'A'
      ? ['SHREEJI', 'APEX CLASSES', 'CAPITA', 'MEDICAL']
      : ['DIVINE IVF', 'NOW IVF', 'ROOTS DENTAL', 'FERTILITY'];
    text(ctx, labels[i % labels.length], bx + bw * 0.5, Y(3.2), bw * 0.9, M(0.42), '#ffffff', { weight: 800 });
  }
  // peach canopy strip above shops
  ctx.fillStyle = '#c98e64';
  ctx.fillRect(0, Y(3.62), w, M(0.12));

  // Upper curtain wall: five glass floors between 3.6 m and 19.6 m
  const floorLines = [3.6, 6.8, 10.0, 13.2, 16.4, 19.6];
  const bayCount = variant === 'A' ? 4 : 3;
  const bayW = w / bayCount;
  const pier = Math.max(4, w * 0.024);
  for (let f = 0; f < 5; f++) {
    const yTop = Y(floorLines[f + 1]);
    const yBot = Y(floorLines[f]);
    for (let b = 0; b < bayCount; b++) {
      const x0 = b * bayW + pier * 0.5;
      const x1 = (b + 1) * bayW - pier * 0.5;
      glassPane(ctx, x0, yTop + M(0.12), x1 - x0, yBot - yTop - M(0.12), 100 + f * 17 + b * 7 + (variant === 'A' ? 0 : 500));
      // lower spandrel darker blue strip
      ctx.fillStyle = 'rgba(16, 42, 70, 0.45)';
      ctx.fillRect(x0, yTop + (yBot - yTop) * 0.78, x1 - x0, (yBot - yTop) * 0.22);
      // some AC units + posters / white paper notices
      const r = rng(f * 31 + b * 13 + (variant === 'A' ? 3 : 9));
      if (r() > 0.45) acUnit(ctx, x0 + (x1 - x0) * (0.15 + r() * 0.45), yTop + (yBot - yTop) * 0.6, Math.min((x1 - x0) * 0.2, M(0.62)));
      if (r() > 0.55) {
        ctx.fillStyle = r() > 0.5 ? 'rgba(245, 240, 225, 0.85)' : 'rgba(250, 204, 21, 0.8)';
        ctx.fillRect(x0 + (x1 - x0) * 0.1, yTop + (yBot - yTop) * 0.3, (x1 - x0) * 0.26, (yBot - yTop) * 0.24);
      }
    }
  }
  // white vertical piers (columns)
  for (let b = 0; b <= bayCount; b++) {
    const px = b * bayW;
    const grad = ctx.createLinearGradient(px - pier, 0, px + pier, 0);
    grad.addColorStop(0, '#c3ccd2');
    grad.addColorStop(0.5, '#f7f9fa');
    grad.addColorStop(1, '#bcc6cc');
    ctx.fillStyle = grad;
    ctx.fillRect(px - pier * 0.5, Y(19.6), pier, M(16.0));
  }
  // white horizontal slab bands with a soft underside shadow
  for (const fl of floorLines) {
    const y = Y(fl);
    ctx.fillStyle = 'rgba(30, 45, 60, 0.35)';
    ctx.fillRect(0, y, w, M(0.22));
    const g = ctx.createLinearGradient(0, y - M(0.34), 0, y);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#cfd8dd');
    ctx.fillStyle = g;
    ctx.fillRect(0, y - M(0.34), w, M(0.34));
  }

  // Navy top band (19.6 .. 21.6 m)
  const navy = ctx.createLinearGradient(0, Y(21.6), 0, Y(19.6));
  navy.addColorStop(0, '#1b2c40');
  navy.addColorStop(0.5, '#122132');
  navy.addColorStop(1, '#0d1826');
  ctx.fillStyle = navy;
  ctx.fillRect(0, Y(21.6), w, M(2.0));
  ctx.fillStyle = '#33485e';
  ctx.fillRect(0, Y(21.6), w, M(0.14));
  ctx.fillStyle = '#f6c343';
  ctx.fillRect(0, Y(19.72), w, M(0.08));
  if (variant === 'C') {
    // yellow sun disc + Gujarati masthead "દિવ્ય ભાસ્કર"
    const cy = Y(20.6);
    const r = M(0.62);
    const sx = w * 0.83;
    const sun = ctx.createRadialGradient(sx - r * 0.25, cy - r * 0.25, r * 0.1, sx, cy, r);
    sun.addColorStop(0, '#ffe58a');
    sun.addColorStop(0.6, '#f7b733');
    sun.addColorStop(1, '#d98a12');
    ctx.fillStyle = sun;
    ctx.beginPath();
    ctx.arc(sx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, 'દિવ્ય ભાસ્કર', w * 0.47, cy + M(0.05), w * 0.74, M(1.45), '#ffffff', {
      weight: 800,
      family: GUJ,
    });
  } else {
    // south block: restrained masthead accent
    text(ctx, 'દિવ્ય ભાસ્કર', w * 0.5, Y(20.6), w * 0.55, M(1.0), 'rgba(255,255,255,0.88)', { weight: 800, family: GUJ });
  }

  // subtle weathering streaks under slabs
  const r = rng(variant === 'A' ? 77 : 33);
  for (let i = 0; i < 18; i++) {
    ctx.fillStyle = `rgba(70, 80, 88, ${0.04 + r() * 0.05})`;
    const x = r() * w;
    ctx.fillRect(x, Y(19.6), 2 + r() * 5, M(1.5 + r() * 4));
  }
}

function paintDivyaRecess(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const H = 17.6;
  const Y = (m: number) => h * (1 - m / H);
  const M = (m: number) => (m / H) * h;
  ctx.fillStyle = '#cfd5d9';
  ctx.fillRect(0, 0, w, h);
  // ground floor: dark entrance with warm interior
  ctx.fillStyle = '#e4b78f';
  ctx.fillRect(0, Y(3.5), w, M(3.5));
  ctx.fillStyle = '#16202b';
  ctx.fillRect(w * 0.08, Y(3.15), w * 0.84, M(2.8));
  const g = ctx.createLinearGradient(0, Y(3.1), 0, Y(0.4));
  g.addColorStop(0, 'rgba(255, 224, 170, 0.32)');
  g.addColorStop(0.5, 'rgba(255, 200, 120, 0.14)');
  g.addColorStop(1, 'rgba(10, 14, 20, 0.1)');
  ctx.fillStyle = g;
  ctx.fillRect(w * 0.12, Y(3.0), w * 0.76, M(2.6));
  for (let i = 0; i < 5; i++) {
    ctx.fillStyle = 'rgba(230, 240, 250, 0.22)';
    ctx.fillRect(w * (0.18 + i * 0.16), Y(3.0), 3, M(2.6));
  }
  // small red & white clinic boards at the lintel
  fillRR(ctx, w * 0.05, Y(3.48), w * 0.36, M(0.56), 3, '#dc2626');
  text(ctx, 'NOW IVF FERTILITY', w * 0.23, Y(3.2), w * 0.32, M(0.34), '#ffffff', { weight: 800 });
  fillRR(ctx, w * 0.44, Y(3.48), w * 0.3, M(0.56), 3, '#1d4ed8');
  text(ctx, 'DIVINE IVF', w * 0.59, Y(3.2), w * 0.26, M(0.36), '#ffffff', { weight: 800 });
  fillRR(ctx, w * 0.77, Y(3.48), w * 0.2, M(0.56), 3, '#f8fafc');
  text(ctx, 'PHARMACY', w * 0.87, Y(3.2), w * 0.17, M(0.3), '#0f766e', { weight: 800 });

  // three glass floors + cream bands (3.5 .. 15.0) and parapet
  const rows = [3.5, 6.4, 9.3, 12.2, 15.0];
  for (let f = 0; f < 4; f++) {
    const yTop = Y(rows[f + 1]);
    const yBot = Y(rows[f]);
    for (let b = 0; b < 3; b++) {
      const bw = w / 3;
      glassPane(ctx, b * bw + 6, yTop + M(0.15), bw - 12, yBot - yTop - M(0.3), 300 + f * 11 + b, f < 2 ? 'dark' : 'blue');
      if (f === 1 && b === 0) {
        fillRR(ctx, b * bw + 10, yTop + M(0.28), bw - 20, (yBot - yTop) * 0.42, 2, '#1d4ed8');
        text(ctx, 'DIVINE IVF', b * bw + bw * 0.5, yTop + M(0.28) + (yBot - yTop) * 0.21, bw - 34, (yBot - yTop) * 0.22, '#ffffff', { weight: 800 });
      }
      if (f === 1 && b === 1) {
        fillRR(ctx, b * bw + 10, yTop + M(0.28), bw - 20, (yBot - yTop) * 0.42, 2, '#b91c1c');
        text(ctx, 'IVF CENTRE', b * bw + bw * 0.5, yTop + M(0.28) + (yBot - yTop) * 0.21, bw - 34, (yBot - yTop) * 0.22, '#ffffff', { weight: 800 });
      }
      if (f === 2 && b === 2) acUnit(ctx, b * bw + bw * 0.3, yTop + (yBot - yTop) * 0.5, bw * 0.28);
    }
  }
  for (const fl of rows) {
    ctx.fillStyle = '#aeb7bd';
    ctx.fillRect(0, Y(fl), w, M(0.2));
    ctx.fillStyle = '#f1f4f5';
    ctx.fillRect(0, Y(fl + 0.22), w, M(0.3));
  }
  ctx.fillStyle = '#d9dee1';
  ctx.fillRect(0, Y(H), w, M(2.6));
  ctx.fillStyle = '#b7c0c6';
  ctx.fillRect(0, Y(H), w, M(0.2));
  ctx.fillStyle = '#9aa5ac';
  ctx.fillRect(0, Y(15.0), w, M(0.14));
}

function paintDivyaSide(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const Y = (m: number) => h * (1 - m / DIVYA_H);
  const M = (m: number) => (m / DIVYA_H) * h;
  ctx.fillStyle = '#e2e7e9';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#dcae86';
  ctx.fillRect(0, Y(3.6), w, M(3.6));
  const rows = [3.6, 6.8, 10.0, 13.2, 16.4, 19.6];
  const bays = 7;
  for (let f = 0; f < 5; f++) {
    for (let b = 0; b < bays; b++) {
      const bw = w / bays;
      if ((b + f) % 5 === 4) {
        // solid white stair-core pier
        continue;
      }
      glassPane(ctx, b * bw + 5, Y(rows[f + 1]) + M(0.15), bw - 10, Y(rows[f]) - Y(rows[f + 1]) - M(0.3), 700 + f * 9 + b, 'blue');
    }
  }
  for (const fl of rows) {
    ctx.fillStyle = '#f5f7f8';
    ctx.fillRect(0, Y(fl) - M(0.3), w, M(0.32));
    ctx.fillStyle = 'rgba(25, 40, 55, 0.3)';
    ctx.fillRect(0, Y(fl), w, M(0.16));
  }
  for (let b = 0; b <= bays; b++) {
    ctx.fillStyle = '#eef1f3';
    ctx.fillRect(b * (w / bays) - 3, Y(19.6), 6, M(16));
  }
  // ground shutters + service doors
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 ? '#2a323b' : '#3b434c';
    ctx.fillRect(w * (0.04 + i * 0.16), Y(2.9), w * 0.13, M(2.4));
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    for (let s = 0; s < 8; s++) ctx.fillRect(w * (0.04 + i * 0.16), Y(2.85 - s * 0.28), w * 0.13, 2);
  }
  // navy top band
  const navy = ctx.createLinearGradient(0, Y(DIVYA_H), 0, Y(19.6));
  navy.addColorStop(0, '#1b2c40');
  navy.addColorStop(1, '#0d1826');
  ctx.fillStyle = navy;
  ctx.fillRect(0, Y(DIVYA_H), w, M(2.0));
  ctx.fillStyle = '#f6c343';
  ctx.fillRect(0, Y(19.72), w, M(0.08));
}

function paintDivyaGapSide(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // South-facing wall of the north Divya bay above the canopy gap (10.5 m x 21.6 m)
  const Y = (m: number) => h * (1 - m / DIVYA_H);
  const M = (m: number) => (m / DIVYA_H) * h;
  ctx.fillStyle = '#dde3e6';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#d9a77f';
  ctx.fillRect(0, Y(3.6), w, M(3.6));
  const rows = [3.6, 6.8, 10.0, 13.2, 16.4, 19.6];
  for (let f = 0; f < 5; f++) {
    glassPane(ctx, w * 0.08, Y(rows[f + 1]) + M(0.15), w * 0.84, Y(rows[f]) - Y(rows[f + 1]) - M(0.3), 900 + f, 'blue');
  }
  for (const fl of rows) {
    ctx.fillStyle = '#f4f6f7';
    ctx.fillRect(0, Y(fl) - M(0.3), w, M(0.32));
  }
  ctx.fillStyle = '#c4cdd2';
  ctx.fillRect(0, Y(19.6), w * 0.05, M(16));
  ctx.fillRect(w * 0.95, Y(19.6), w * 0.05, M(16));
  const navy = ctx.createLinearGradient(0, Y(DIVYA_H), 0, Y(19.6));
  navy.addColorStop(0, '#1b2c40');
  navy.addColorStop(1, '#0d1826');
  ctx.fillStyle = navy;
  ctx.fillRect(0, Y(DIVYA_H), w, M(2.0));
  ctx.fillStyle = '#f6c343';
  ctx.fillRect(0, Y(19.72), w, M(0.08));
}

// ============================================================================
// RECESSED LINK BUILDING UNDER THE CANOPY (D) AND BLISS / JASAL (E)
// ============================================================================

function paintLinkFacade(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const H = 14.6;
  const Y = (m: number) => h * (1 - m / H);
  const M = (m: number) => (m / H) * h;
  ctx.fillStyle = '#cdbfa9';
  ctx.fillRect(0, 0, w, h);
  // wall panel joints
  ctx.strokeStyle = 'rgba(95, 82, 66, 0.22)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 6; i++) {
    ctx.beginPath();
    ctx.moveTo((i * w) / 6, 0);
    ctx.lineTo((i * w) / 6, h);
    ctx.stroke();
  }
  // ground shops: dark glass with sign fascia
  ctx.fillStyle = '#2a2622';
  ctx.fillRect(w * 0.04, Y(3.0), w * 0.92, M(2.6));
  const shopCols = ['#1d4ed8', '#dc2626', '#0f766e'];
  const shopNames = ['MEDICAL STORE', 'BLISS PHARMACY', 'DIAGNOSTICS'];
  for (let i = 0; i < 3; i++) {
    const sx = w * (0.06 + i * 0.31);
    const sw = w * 0.27;
    ctx.fillStyle = shopCols[i];
    ctx.fillRect(sx, Y(3.45), sw, M(0.58));
    text(ctx, shopNames[i], sx + sw * 0.5, Y(3.16), sw * 0.9, M(0.32), '#ffffff', { weight: 800 });
    ctx.fillStyle = 'rgba(255, 220, 160, 0.16)';
    ctx.fillRect(sx + sw * 0.06, Y(2.75), sw * 0.88, M(2.1));
    ctx.fillStyle = 'rgba(230, 240, 250, 0.25)';
    ctx.fillRect(sx + sw * 0.5, Y(2.8), 3, M(2.2));
  }
  // three upper levels of recessed balconies + cream columns
  const levels = [3.6, 6.6, 9.6, 12.6];
  for (let l = 0; l < 3; l++) {
    const yTop = Y(levels[l + 1]);
    const yBot = Y(levels[l]);
    // deep balcony recess
    const g = ctx.createLinearGradient(0, yTop, 0, yBot);
    g.addColorStop(0, '#2d261f');
    g.addColorStop(0.45, '#463b30');
    g.addColorStop(1, '#241e19');
    ctx.fillStyle = g;
    ctx.fillRect(w * 0.05, yTop + M(0.1), w * 0.9, yBot - yTop - M(0.1));
    // windows / doors inside the recess
    for (let b = 0; b < 4; b++) {
      const bx = w * (0.09 + b * 0.215);
      glassPane(ctx, bx, yTop + M(0.5), w * 0.15, (yBot - yTop) - M(0.9), 400 + l * 13 + b, 'dark');
      ctx.fillStyle = 'rgba(255, 196, 120, 0.22)';
      ctx.fillRect(bx, yTop + M(0.5), w * 0.15, (yBot - yTop) - M(0.9));
    }
    // balcony railing (brown horizontal bars)
    ctx.fillStyle = '#6f4c32';
    ctx.fillRect(w * 0.05, yBot - M(0.95), w * 0.9, M(0.12));
    ctx.fillRect(w * 0.05, yBot - M(0.55), w * 0.9, M(0.09));
    for (let b = 0; b <= 12; b++) ctx.fillRect(w * (0.05 + b * 0.075), yBot - M(0.95), 3, M(0.9));
    // slab + shadow
    ctx.fillStyle = '#a89a85';
    ctx.fillRect(0, yBot - M(0.18), w, M(0.24));
    ctx.fillStyle = 'rgba(20, 16, 12, 0.3)';
    ctx.fillRect(0, yBot + M(0.06), w, M(0.2));
    // cream columns
    for (let c = 0; c <= 4; c++) {
      ctx.fillStyle = '#e2d6c2';
      ctx.fillRect(w * (0.05 + c * 0.225) - w * 0.018, yTop, w * 0.036, yBot - yTop);
      ctx.fillStyle = 'rgba(80, 66, 50, 0.25)';
      ctx.fillRect(w * (0.05 + c * 0.225) + w * 0.018, yTop, 2, yBot - yTop);
    }
  }
  // parapet + top slab
  ctx.fillStyle = '#d8ccb9';
  ctx.fillRect(0, 0, w, Y(12.6));
  ctx.fillStyle = '#b3a58f';
  ctx.fillRect(0, Y(12.6) - M(0.25), w, M(0.25));
  ctx.fillStyle = 'rgba(60, 50, 38, 0.2)';
  for (let i = 0; i < 8; i++) ctx.fillRect(w * (0.06 + i * 0.12), Y(12.5), 4, M(1.2));
}

function paintJasalFacade(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const H = 16.8;
  const Y = (m: number) => h * (1 - m / H);
  const M = (m: number) => (m / H) * h;
  ctx.fillStyle = '#eef0ec';
  ctx.fillRect(0, 0, w, h);

  // Ground floor peach stone with four shops
  ctx.fillStyle = '#e7b58d';
  ctx.fillRect(0, Y(3.9), w, M(3.9));
  for (let i = 0; i < 14; i++) {
    for (let j = 0; j < 5; j++) {
      ctx.fillStyle = (i + j) % 2 ? 'rgba(120,70,40,0.08)' : 'rgba(255,240,220,0.16)';
      ctx.fillRect((i * w) / 14 + 1, Y(3.9) + (j * M(3.9)) / 5 + 1, w / 14 - 2, M(3.9) / 5 - 2);
    }
  }
  const shopCols = ['#1d4ed8', '#dc2626', '#0f766e', '#f97316'];
  const shopNames = ['APEX', 'CAPITA CLASSES', 'BLISS PHARMACY', 'CARE CLINIC'];
  for (let i = 0; i < 4; i++) {
    const bx = w * (0.035 + i * 0.24);
    const bw = w * 0.215;
    ctx.fillStyle = '#1c252f';
    ctx.fillRect(bx, Y(2.95), bw, M(2.3));
    ctx.fillStyle = 'rgba(255, 214, 150, 0.2)';
    ctx.fillRect(bx + bw * 0.07, Y(2.8), bw * 0.86, M(2.0));
    ctx.fillStyle = shopCols[i];
    ctx.fillRect(bx, Y(3.75), bw, M(0.62));
    text(ctx, shopNames[i], bx + bw * 0.5, Y(3.44), bw * 0.92, M(0.42), '#ffffff', { weight: 800 });
    ctx.fillStyle = 'rgba(230, 240, 250, 0.22)';
    ctx.fillRect(bx + bw * 0.5, Y(2.8), 3, M(2.1));
  }

  // Level 1 (3.9 .. 7.2): green BLISS IVF band
  const bandTop = Y(7.2);
  const bandH = M(3.3);
  const gb = ctx.createLinearGradient(0, bandTop, 0, bandTop + bandH);
  gb.addColorStop(0, '#3fa35b');
  gb.addColorStop(0.45, '#2b8a4b');
  gb.addColorStop(1, '#1f6f3c');
  ctx.fillStyle = gb;
  ctx.fillRect(0, bandTop, w, bandH);
  // subtle photo-collage strip inside band (green hospital imagery blocks)
  const r = rng(42);
  for (let i = 0; i < 12; i++) {
    ctx.fillStyle = `rgba(${180 + r() * 50}, ${220 + r() * 30}, ${180 + r() * 40}, ${0.08 + r() * 0.1})`;
    ctx.fillRect(r() * w, bandTop + bandH * 0.1, w * (0.08 + r() * 0.1), bandH * 0.8);
  }
  // circular logo
  const lx = w * 0.095;
  const ly = bandTop + bandH * 0.5;
  const lr = bandH * 0.3;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(lx, ly, lr, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#1e88c9';
  ctx.lineWidth = lr * 0.22;
  ctx.beginPath();
  ctx.arc(lx, ly, lr * 0.62, -0.4, Math.PI * 1.15);
  ctx.stroke();
  ctx.fillStyle = '#7bc043';
  ctx.beginPath();
  ctx.arc(lx + lr * 0.25, ly - lr * 0.3, lr * 0.2, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, 'BLISS IVF HOSPITAL | TEST TUBE BABY CENTER', w * 0.56, bandTop + bandH * 0.34, w * 0.76, bandH * 0.27, '#ffffff', { weight: 800 });
  text(ctx, 'બ્લિસ આઈવીએફ હોસ્પિટલ | ટેસ્ટ ટ્યુબ બેબી સેન્ટર', w * 0.56, bandTop + bandH * 0.68, w * 0.76, bandH * 0.19, '#d9f7e2', { weight: 700, family: GUJ });
  // white slab under green band
  ctx.fillStyle = '#f7f8f6';
  ctx.fillRect(0, Y(3.9) - M(0.34), w, M(0.34));
  ctx.fillStyle = 'rgba(40, 50, 45, 0.3)';
  ctx.fillRect(0, Y(3.9), w, M(0.18));

  // Level 2 (7.2 .. 10.3): windows + ad poster collage
  const row2Top = Y(10.3);
  const row2Bot = Y(7.2);
  ctx.fillStyle = '#e8ece8';
  ctx.fillRect(0, row2Top, w, row2Bot - row2Top);
  for (let b = 0; b < 3; b++) {
    const bx = w * (0.06 + b * 0.32);
    glassPane(ctx, bx, row2Top + M(0.35), w * 0.26, row2Bot - row2Top - M(0.7), 520 + b, 'teal');
  }
  // collage of coaching / clinic posters over the windows
  poster(ctx, w * 0.04, Y(9.5), w * 0.21, M(1.8), '#ec4899', '#831843', 'CAPITA', 'CLASSES 11-12', '#ffffff');
  poster(ctx, w * 0.26, Y(9.35), w * 0.17, M(1.55), '#f8fafc', '#dc2626', 'APEX', 'ADMISSION OPEN', '#b91c1c');
  poster(ctx, w * 0.44, Y(9.55), w * 0.18, M(1.8), '#2563eb', '#1e3a8a', 'CAPITA', 'NEET / JEE', '#ffffff');
  poster(ctx, w * 0.63, Y(9.45), w * 0.15, M(1.7), '#f97316', '#7c2d12', 'BLISS', 'IVF CARE', '#ffffff');
  poster(ctx, w * 0.79, Y(9.6), w * 0.17, M(1.95), '#fef3c7', '#b45309', 'APEX', 'COACHING', '#92400e');
  ctx.fillStyle = '#f7f8f6';
  ctx.fillRect(0, row2Bot - M(0.32), w, M(0.32));
  ctx.fillStyle = 'rgba(40, 50, 45, 0.3)';
  ctx.fillRect(0, row2Bot, w, M(0.18));

  // Level 3 (10.3 .. 13.5): teal windows, clean wall (3D Care Pharmacy sign goes here)
  const row3Top = Y(13.5);
  const row3Bot = Y(10.3);
  ctx.fillStyle = '#edf0ec';
  ctx.fillRect(0, row3Top, w, row3Bot - row3Top);
  for (let b = 0; b < 3; b++) {
    const bx = w * (0.06 + b * 0.32);
    glassPane(ctx, bx, row3Top + M(0.35), w * 0.26, row3Bot - row3Top - M(0.7), 620 + b, 'teal');
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(bx + w * 0.02, row3Top + M(0.5), w * 0.1, row3Bot - row3Top - M(1.0));
  }
  acUnit(ctx, w * 0.37, Y(11.0), w * 0.06);
  acUnit(ctx, w * 0.69, Y(11.15), w * 0.06);
  ctx.fillStyle = '#f7f8f6';
  ctx.fillRect(0, row3Bot - M(0.32), w, M(0.32));
  ctx.fillStyle = 'rgba(40, 50, 45, 0.3)';
  ctx.fillRect(0, row3Bot, w, M(0.18));

  // Parapet (13.5 .. 16.8): cream wall with JASAL lettering + thin orange band
  ctx.fillStyle = '#f1f2ee';
  ctx.fillRect(0, 0, w, Y(13.5));
  ctx.fillStyle = 'rgba(120, 130, 130, 0.22)';
  for (let i = 1; i < 7; i++) ctx.fillRect((i * w) / 7, 0, 2, Y(13.5));
  ctx.fillStyle = '#e2e5df';
  ctx.fillRect(0, Y(13.9), w, M(0.4));
  // orange-red JASAL letters on a white fascia
  fillRR(ctx, w * 0.24, Y(15.9), w * 0.34, M(1.25), 6, 'rgba(255,255,255,0.92)');
  ctx.fillStyle = '#ef5a24';
  ctx.fillRect(w * 0.25, Y(14.72), w * 0.32, M(0.1));
  text(ctx, 'JASAL', w * 0.41, Y(15.3), w * 0.28, M(1.05), '#e8531f', { weight: 900, family: LAT });
  // small round green emblem on the parapet right
  ctx.fillStyle = '#2f8f4e';
  ctx.beginPath();
  ctx.arc(w * 0.78, Y(15.2), M(0.55), 0, Math.PI * 2);
  ctx.fill();
  text(ctx, 'BLISS', w * 0.78, Y(15.2), M(0.8), M(0.36), '#ffffff', { weight: 800 });
  // vertical edge pilasters
  ctx.fillStyle = '#dfe4e0';
  ctx.fillRect(0, 0, w * 0.018, h);
  ctx.fillRect(w - w * 0.018, 0, w * 0.018, h);

  // Reference photo: glazed top floor above the green clinical-advertising
  // band; JASAL is small rooftop lettering rather than a blank tall parapet.
  ctx.fillStyle = '#e7e4d8';
  ctx.fillRect(0, 0, w, Y(10.3));
  for (let b = 0; b < 3; b++) {
    glassPane(ctx, w * (0.02 + b / 3), Y(16.55), w * 0.295, M(2.9), 730 + b, 'teal');
  }
  ctx.fillStyle = '#d5e4a4';
  ctx.fillRect(0, Y(13.45), w, M(3.15));
  for (let b = 0; b < 4; b++) {
    const bx = w * b / 4;
    ctx.strokeStyle = '#77905c';
    ctx.lineWidth = 2;
    ctx.strokeRect(bx + 4, Y(12.8), w / 4 - 8, M(2.3));
    text(ctx, ['IVF CARE', 'BLISS', 'FERTILITY', 'IVF CENTRE'][b],
      bx + w / 8, Y(12), w * 0.21, M(0.38), '#31503b');
    text(ctx, 'TEST TUBE BABY', bx + w / 8, Y(11.3), w * 0.21, M(0.2), '#31503b');
  }
  ctx.fillStyle = '#274940';
  ctx.fillRect(0, Y(13.75), w, M(0.55));
  text(ctx, 'BLISS IVF HOSPITAL | TEST TUBE BABY CENTER', w / 2, Y(13.47),
    w * 0.96, M(0.4), '#ffffff');
  ctx.fillStyle = '#eae7dc';
  for (const fl of [10.3, 13.75, 16.8]) ctx.fillRect(0, Y(fl), w, M(0.22));
  // Window row below the coaching-ad collage.
  for (let b = 0; b < 3; b++) {
    glassPane(ctx, w * (0.04 + b / 3), Y(7.1), w * 0.25, M(2.9), 760 + b, 'teal');
  }
}

function paintJasalSide(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const H = 16.8;
  const Y = (m: number) => h * (1 - m / H);
  const M = (m: number) => (m / H) * h;
  ctx.fillStyle = '#e9ebe7';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#e2b088';
  ctx.fillRect(0, Y(3.9), w, M(3.9));
  // green band continuation
  const gb = ctx.createLinearGradient(0, Y(7.2), 0, Y(3.9));
  gb.addColorStop(0, '#3fa35b');
  gb.addColorStop(1, '#1f6f3c');
  ctx.fillStyle = gb;
  ctx.fillRect(0, Y(7.2), w, M(3.3));
  text(ctx, 'BLISS IVF', w * 0.5, Y(5.55), w * 0.7, M(1.1), '#ffffff', { weight: 800 });
  // two window rows
  for (let b = 0; b < 2; b++) {
    glassPane(ctx, w * (0.12 + b * 0.45), Y(10.0), w * 0.32, M(2.4), 810 + b, 'teal');
    glassPane(ctx, w * (0.12 + b * 0.45), Y(13.2), w * 0.32, M(2.4), 830 + b, 'teal');
  }
  for (const fl of [7.2, 10.3, 13.5]) {
    ctx.fillStyle = '#f7f8f6';
    ctx.fillRect(0, Y(fl) - M(0.3), w, M(0.3));
    ctx.fillStyle = 'rgba(40, 50, 45, 0.28)';
    ctx.fillRect(0, Y(3.9), w, M(0.16));
  }
  // ground shutters
  for (let i = 0; i < 3; i++) {
    ctx.fillStyle = '#27303a';
    ctx.fillRect(w * (0.08 + i * 0.3), Y(2.9), w * 0.24, M(2.3));
  }
  ctx.fillStyle = '#f1f2ee';
  ctx.fillRect(0, 0, w, Y(13.5));
  text(ctx, 'JASAL', w * 0.5, Y(15.1), w * 0.6, M(1.1), '#e8531f', { weight: 900 });
}

// ============================================================================
// WHITE BUILDING H (north end of the commercial row)
// ============================================================================

function paintWhiteBuilding(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const H = 16.93;
  const Y = (m: number) => h * (1 - m / H);
  const M = (m: number) => (m / H) * h;
  ctx.fillStyle = '#eceae3';
  ctx.fillRect(0, 0, w, h);
  // tile joints
  ctx.strokeStyle = 'rgba(120, 125, 128, 0.24)';
  ctx.lineWidth = 1.5;
  for (let i = 1; i < 14; i++) {
    ctx.beginPath();
    ctx.moveTo((i * w) / 14, 0);
    ctx.lineTo((i * w) / 14, h);
    ctx.stroke();
  }
  for (let j = 1; j < 10; j++) {
    ctx.beginPath();
    ctx.moveTo(0, (j * h) / 10);
    ctx.lineTo(w, (j * h) / 10);
    ctx.stroke();
  }
  // ground floor peach shops
  ctx.fillStyle = '#e4b591';
  ctx.fillRect(0, Y(3.5), w, M(3.5));
  for (let i = 0; i < 11; i++) {
    for (let j = 0; j < 4; j++) {
      ctx.fillStyle = (i + j) % 2 ? 'rgba(110, 65, 40, 0.08)' : 'rgba(255, 240, 225, 0.18)';
      ctx.fillRect((i * w) / 11 + 1, Y(3.5) + (j * M(3.5)) / 4 + 1, w / 11 - 2, M(3.5) / 4 - 2);
    }
  }
  for (let i = 0; i < 4; i++) {
    const bx = w * (0.05 + i * 0.235);
    const bw = w * 0.2;
    ctx.fillStyle = '#1e2832';
    ctx.fillRect(bx, Y(2.75), bw, M(2.1));
    ctx.fillStyle = 'rgba(255, 216, 160, 0.18)';
    ctx.fillRect(bx + bw * 0.07, Y(2.6), bw * 0.86, M(1.8));
    const cols = ['#dc2626', '#1d4ed8', '#0f766e', '#c2410c'];
    ctx.fillStyle = cols[i];
    ctx.fillRect(bx, Y(3.32), bw, M(0.48));
    text(ctx, ['CARE CLINIC', 'MEDICAL', 'DENTAL CARE', 'PHARMACY'][i], bx + bw * 0.5, Y(3.08), bw * 0.9, M(0.3), '#ffffff', { weight: 800 });
  }
  // four upper floors: alternating white fins + blue glass strips + pale blue spandrels
  const rows = [3.5, 6.6, 9.7, 12.8, 15.9];
  const cols = 5;
  for (let f = 0; f < 4; f++) {
    const yTop = Y(rows[f + 1]);
    const yBot = Y(rows[f]);
    for (let c = 0; c < cols; c++) {
      const cw = w / cols;
      const x0 = c * cw;
      // spandrel band (pale blue-grey)
      ctx.fillStyle = f % 2 === 0 ? '#cfdde8' : '#d6e2ea';
      ctx.fillRect(x0 + cw * 0.05, yTop + (yBot - yTop) * 0.62, cw * 0.9, (yBot - yTop) * 0.3);
      glassPane(ctx, x0 + cw * 0.05, yTop + (yBot - yTop) * 0.1, cw * 0.9, (yBot - yTop) * 0.54, 1100 + f * 19 + c, 'blue');
      // frame
      ctx.strokeStyle = '#f7f8f6';
      ctx.lineWidth = Math.max(3, cw * 0.03);
      ctx.strokeRect(x0 + cw * 0.05, yTop + (yBot - yTop) * 0.1, cw * 0.9, (yBot - yTop) * 0.54);
    }
    // white slab ledge + shadow
    ctx.fillStyle = '#fbfbf8';
    ctx.fillRect(0, yBot - M(0.42), w, M(0.42));
    ctx.fillStyle = 'rgba(45, 55, 62, 0.28)';
    ctx.fillRect(0, yBot, w, M(0.22));
  }
  // vertical white fins
  for (let c = 0; c <= cols; c++) {
    const g = ctx.createLinearGradient(c * (w / cols) - 8, 0, c * (w / cols) + 8, 0);
    g.addColorStop(0, '#d5d8d4');
    g.addColorStop(0.5, '#ffffff');
    g.addColorStop(1, '#cfd4d1');
    ctx.fillStyle = g;
    ctx.fillRect(c * (w / cols) - 8, Y(15.9), 16, M(12.4));
  }
  // parapet
  ctx.fillStyle = '#f4f3ee';
  ctx.fillRect(0, 0, w, Y(15.9));
  ctx.fillStyle = '#dedcd5';
  ctx.fillRect(0, Y(15.9) - M(0.2), w, M(0.2));
  // weathering streaks
  const r = rng(19);
  for (let i = 0; i < 26; i++) {
    ctx.fillStyle = `rgba(70, 78, 82, ${0.04 + r() * 0.06})`;
    ctx.fillRect(r() * w, Y(15.9), 2 + r() * 5, M(0.8 + r() * 2.5));
  }
}

function paintWhiteBuildingSide(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const H = 16.93;
  const Y = (m: number) => h * (1 - m / H);
  const M = (m: number) => (m / H) * h;
  ctx.fillStyle = '#e9e7e0';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#dfae88';
  ctx.fillRect(0, Y(3.5), w, M(3.5));
  const rows = [3.5, 6.6, 9.7, 12.8, 15.9];
  for (let f = 0; f < 4; f++) {
    for (let c = 0; c < 6; c++) {
      const cw = w / 6;
      glassPane(ctx, c * cw + cw * 0.12, Y(rows[f + 1]) + M(0.5), cw * 0.76, Y(rows[f]) - Y(rows[f + 1]) - M(1.0), 1300 + f * 11 + c, 'blue');
    }
    ctx.fillStyle = '#f9f9f5';
    ctx.fillRect(0, Y(rows[f]) - M(0.36), w, M(0.36));
    ctx.fillStyle = 'rgba(40, 50, 58, 0.26)';
    ctx.fillRect(0, Y(rows[f]), w, M(0.18));
  }
}

// ============================================================================
// STERLING HOSPITAL FRONT FACADE
// ============================================================================

const STERLING_W = 43.4;
const STERLING_H = 23.4;

function tilePanel(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number): void {
  const r = rng(seed);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  // base stone tones with slight per-tile variation
  const tile = Math.max(8, Math.min(w, h) * 0.14);
  for (let ty = y; ty < y + h; ty += tile) {
    for (let tx = x; tx < x + w; tx += tile) {
      const v = 231 + Math.floor(r() * 10);
      ctx.fillStyle = `rgb(${v}, ${v + 2}, ${v + 2})`;
      ctx.fillRect(tx, ty, tile, tile);
    }
  }
  // subtle vertical dirt streaks
  for (let i = 0; i < Math.ceil(w / 28); i++) {
    ctx.fillStyle = `rgba(90, 100, 108, ${0.025 + r() * 0.03})`;
    ctx.fillRect(x + r() * w, y, 2 + r() * 4, h * (0.2 + r() * 0.6));
  }
  // grid joints
  ctx.strokeStyle = 'rgba(112, 124, 132, 0.34)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  for (let ty = y; ty <= y + h + 0.5; ty += tile) {
    ctx.moveTo(x, Math.round(ty) + 0.5);
    ctx.lineTo(x + w, Math.round(ty) + 0.5);
  }
  for (let tx = x; tx <= x + w + 0.5; tx += tile) {
    ctx.moveTo(Math.round(tx) + 0.5, y);
    ctx.lineTo(Math.round(tx) + 0.5, y + h);
  }
  ctx.stroke();
  ctx.restore();
}

function smallWindowStack(ctx: CanvasRenderingContext2D, cx: number, yTop: number, yBot: number, count: number, size: number): void {
  const step = (yBot - yTop) / count;
  for (let i = 0; i < count; i++) {
    const cy = yTop + step * (i + 0.5);
    ctx.fillStyle = '#d6dadb';
    ctx.fillRect(cx - size * 0.62, cy - size * 0.6, size * 1.24, size * 1.2);
    const g = ctx.createLinearGradient(cx - size * 0.5, cy - size * 0.5, cx + size * 0.5, cy + size * 0.5);
    g.addColorStop(0, '#a9c7dc');
    g.addColorStop(0.5, '#587c99');
    g.addColorStop(1, '#324c63');
    ctx.fillStyle = g;
    ctx.fillRect(cx - size * 0.5, cy - size * 0.5, size, size);
    ctx.strokeStyle = '#f4f6f6';
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - size * 0.5, cy - size * 0.5, size, size);
    ctx.fillStyle = '#f4f6f6';
    ctx.fillRect(cx - size * 0.5, cy - 1, size, 2);
  }
}

function paintSterlingFront(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const Y = (m: number) => h * (1 - m / STERLING_H);
  const M = (m: number) => (m / STERLING_H) * h;
  const X = (mLocal: number) => ((mLocal + STERLING_W / 2) / STERLING_W) * w; // local X -21.7..21.7 -> 0..w

  ctx.fillStyle = '#d7dbdc';
  ctx.fillRect(0, 0, w, h);

  // Major vertical divisions (metres along facade from south edge)
  const xLeftRecess0 = X(-19.6);
  const xLeftRecess1 = X(-14.3);
  const xGlass0 = X(-8.35);
  const xGlass1 = X(5.25);
  const xRightRecess0 = X(9.1);
  const xRightRecess1 = X(13.0);
  const leftTop = 22.55;
  const rightTop = 23.35;
  const glassTop = 22.3;

  // ---- LEFT WING tile walls ----
  tilePanel(ctx, 0, Y(leftTop), xLeftRecess0, M(leftTop), 11);
  tilePanel(ctx, xLeftRecess1, Y(leftTop), xGlass0 - xLeftRecess1, M(leftTop), 12);
  // left wing white panels around entrance
  ctx.fillStyle = '#f2f4f4';
  ctx.fillRect(xLeftRecess1, Y(3.6), xGlass0 - xLeftRecess1, M(0.35));
  // ---- RIGHT WING tile walls ----
  tilePanel(ctx, xGlass1, Y(rightTop), xRightRecess0 - xGlass1, M(rightTop), 13);
  tilePanel(ctx, xRightRecess1, Y(rightTop), w - xRightRecess1, M(rightTop), 14);

  // ---- Ground floor beige plinth strips on wings ----
  ctx.fillStyle = '#d9cdbb';
  ctx.fillRect(0, Y(3.2), xGlass0, M(3.2));
  ctx.fillRect(xGlass1, Y(3.2), w - xGlass1, M(3.2));
  // tinted ground-floor glazing left wing
  for (let i = 0; i < 2; i++) {
    const gx = X(-20.8 + i * 5.8);
    glassPane(ctx, gx, Y(2.85), X(-16.2) - X(-21.4) + (i ? 0 : 0), M(2.35), 1500 + i, 'dark');
  }
  for (let i = 0; i < 3; i++) {
    const gx = X(14.4 + i * 2.5);
    glassPane(ctx, gx, Y(2.8), X(16.2) - X(14.4), M(2.3), 1520 + i, 'dark');
  }
  // horizontal plinth band above ground glazing
  ctx.fillStyle = '#eef0f0';
  ctx.fillRect(0, Y(3.55), xGlass0, M(0.34));
  ctx.fillRect(xGlass1, Y(3.55), w - xGlass1, M(0.34));

  // ---- LEFT light-blue balcony recess ----
  const lbx = xLeftRecess0;
  const lbw = xLeftRecess1 - xLeftRecess0;
  const lRecessTop = 20.9;
  const lRecessBot = 3.7;
  ctx.fillStyle = '#b6d0e4';
  ctx.fillRect(lbx, Y(lRecessTop), lbw, M(lRecessTop - lRecessBot));
  // subtle vertical shading
  const lsh = ctx.createLinearGradient(lbx, 0, lbx + lbw, 0);
  lsh.addColorStop(0, 'rgba(52, 84, 110, 0.34)');
  lsh.addColorStop(0.22, 'rgba(190, 214, 232, 0.1)');
  lsh.addColorStop(0.8, 'rgba(232, 242, 250, 0.28)');
  lsh.addColorStop(1, 'rgba(52, 84, 110, 0.3)');
  ctx.fillStyle = lsh;
  ctx.fillRect(lbx, Y(lRecessTop), lbw, M(lRecessTop - lRecessBot));
  // dark head opening at top of recess
  ctx.fillStyle = '#222f3b';
  ctx.fillRect(lbx + lbw * 0.14, Y(lRecessTop), lbw * 0.72, M(1.0));
  ctx.strokeStyle = '#f4f6f6';
  ctx.lineWidth = 4;
  ctx.strokeRect(lbx, Y(lRecessTop), lbw, M(lRecessTop - lRecessBot));
  const lBalconyY = [5.1, 8.5, 11.9, 15.3, 18.7];
  for (const by of lBalconyY) {
    // tall dark glass door behind balcony
    glassPane(ctx, lbx + lbw * 0.2, Y(by + 2.95), lbw * 0.6, M(2.7), 1600 + by * 10, 'blue');
    // white balcony slab
    ctx.fillStyle = '#f6f8f8';
    ctx.fillRect(lbx - 4, Y(by + 0.32), lbw + 8, M(0.32));
    ctx.fillStyle = 'rgba(40, 60, 80, 0.32)';
    ctx.fillRect(lbx, Y(by), lbw, M(0.2));
    // white railing bars
    ctx.strokeStyle = '#f2f5f6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let r = 0; r <= 7; r++) {
      const rx = lbx + lbw * (0.08 + r * 0.14);
      ctx.moveTo(rx, Y(by + 1.05));
      ctx.lineTo(rx, Y(by + 0.3));
    }
    ctx.moveTo(lbx + lbw * 0.06, Y(by + 1.05));
    ctx.lineTo(lbx + lbw * 0.94, Y(by + 1.05));
    ctx.stroke();
    // AC unit / small dark window detail
    if (by === 8.5 || by === 15.3) acUnit(ctx, lbx + lbw * 0.72, Y(by + 0.95), lbw * 0.22);
  }
  // white lintel band above recess
  ctx.fillStyle = '#f8f9f9';
  ctx.fillRect(lbx - 6, Y(lRecessTop + 0.55), lbw + 12, M(0.55));
  ctx.fillStyle = 'rgba(40, 55, 68, 0.28)';
  ctx.fillRect(lbx, Y(lRecessTop), lbw, M(0.22));
  // small window strip between recess and glass (left wing)
  smallWindowStack(ctx, X(-11.2), Y(21.0), Y(4.0), 9, X(-6.9) - X(-15.5) > 0 ? 26 : 22);

  // ---- RIGHT light-blue balcony recess ----
  const rbx = xRightRecess0;
  const rbw = xRightRecess1 - xRightRecess0;
  const rRecessTop = 21.7;
  const rRecessBot = 3.9;
  ctx.fillStyle = '#b9d4e7';
  ctx.fillRect(rbx, Y(rRecessTop), rbw, M(rRecessTop - rRecessBot));
  const rsh = ctx.createLinearGradient(rbx, 0, rbx + rbw, 0);
  rsh.addColorStop(0, 'rgba(52, 84, 110, 0.3)');
  rsh.addColorStop(0.18, 'rgba(205, 226, 242, 0.16)');
  rsh.addColorStop(0.82, 'rgba(232, 242, 250, 0.24)');
  rsh.addColorStop(1, 'rgba(52, 84, 110, 0.36)');
  ctx.fillStyle = rsh;
  ctx.fillRect(rbx, Y(rRecessTop), rbw, M(rRecessTop - rRecessBot));
  ctx.strokeStyle = '#f4f6f6';
  ctx.lineWidth = 4;
  ctx.strokeRect(rbx, Y(rRecessTop), rbw, M(rRecessTop - rRecessBot));
  const rBalconyY = [6.1, 10.05, 14.0, 17.95];
  // upper open loggia with dark window
  glassPane(ctx, rbx + rbw * 0.24, Y(21.3), rbw * 0.52, M(1.8), 1700, 'blue');
  ctx.fillStyle = '#f6f8f8';
  ctx.fillRect(rbx - 4, Y(19.15), rbw + 8, M(0.3));
  for (const by of rBalconyY) {
    glassPane(ctx, rbx + rbw * 0.22, Y(by + 2.95), rbw * 0.56, M(2.75), 1720 + by * 10, 'blue');
    ctx.fillStyle = '#f6f8f8';
    ctx.fillRect(rbx - 4, Y(by + 0.32), rbw + 8, M(0.32));
    ctx.fillStyle = 'rgba(40, 60, 80, 0.34)';
    ctx.fillRect(rbx, Y(by), rbw, M(0.2));
    ctx.strokeStyle = '#f2f5f6';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let r = 0; r <= 7; r++) {
      const rx = rbx + rbw * (0.08 + r * 0.14);
      ctx.moveTo(rx, Y(by + 1.05));
      ctx.lineTo(rx, Y(by + 0.3));
    }
    ctx.moveTo(rbx + rbw * 0.06, Y(by + 1.05));
    ctx.lineTo(rbx + rbw * 0.94, Y(by + 1.05));
    ctx.stroke();
    if (by === 10.05 || by === 17.95) acUnit(ctx, rbx + rbw * 0.72, Y(by + 0.95), rbw * 0.2);
  }
  ctx.fillStyle = '#f8f9f9';
  ctx.fillRect(rbx - 6, Y(rRecessTop + 0.5), rbw + 12, M(0.5));
  ctx.fillStyle = 'rgba(40, 55, 68, 0.28)';
  ctx.fillRect(rbx, Y(rRecessTop), rbw, M(0.22));
  // small square windows right of recess
  smallWindowStack(ctx, X(16.1), Y(21.6), Y(4.0), 9, 24);
  smallWindowStack(ctx, X(19.0), Y(21.6), Y(7.0), 6, 20);

  // ---- CENTRAL BLUE REFLECTIVE GLASS CURTAIN WALL ----
  const gx0 = xGlass0;
  const gw = xGlass1 - xGlass0;
  // white reveal frame around the glass (the wall thickness of the recess)
  ctx.fillStyle = '#f7f8f8';
  ctx.fillRect(gx0 - 7, Y(glassTop + 0.45), gw + 14, M(glassTop + 0.45 - 4.25));
  ctx.fillStyle = 'rgba(45, 62, 78, 0.35)';
  ctx.fillRect(gx0, Y(glassTop), gw, M(0.35));
  // curtain wall glass gradient
  const gg = ctx.createLinearGradient(gx0, Y(glassTop), gx0 + gw * 0.4, Y(4.5));
  gg.addColorStop(0, '#2a5f92');
  gg.addColorStop(0.28, '#4f8ec2');
  gg.addColorStop(0.55, '#2f6ca3');
  gg.addColorStop(0.8, '#1e4a78');
  gg.addColorStop(1, '#16324f');
  ctx.fillStyle = gg;
  ctx.fillRect(gx0, Y(glassTop), gw, M(glassTop - 4.5));
  ctx.save();
  ctx.beginPath();
  ctx.rect(gx0, Y(glassTop), gw, M(glassTop - 4.5));
  ctx.clip();
  // sky reflection cloud + building/tree reflections at bottom
  ctx.fillStyle = 'rgba(196, 226, 248, 0.24)';
  ctx.beginPath();
  ctx.ellipse(gx0 + gw * 0.3, Y(19.2), gw * 0.34, M(3.6), -0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(210, 235, 252, 0.16)';
  ctx.beginPath();
  ctx.ellipse(gx0 + gw * 0.66, Y(16.6), gw * 0.26, M(2.8), 0.5, 0, Math.PI * 2);
  ctx.fill();
  // diagonal light streak
  ctx.fillStyle = 'rgba(190, 224, 250, 0.14)';
  ctx.beginPath();
  ctx.moveTo(gx0 + gw * 0.08, Y(glassTop));
  ctx.lineTo(gx0 + gw * 0.32, Y(glassTop));
  ctx.lineTo(gx0 + gw * 0.06, Y(4.5));
  ctx.lineTo(gx0 - gw * 0.1, Y(4.5));
  ctx.closePath();
  ctx.fill();
  // reflected trees & street at lower third
  const r = rng(2026);
  for (let i = 0; i < 26; i++) {
    const tx = gx0 + r() * gw;
    const ty = Y(4.6 + r() * 6.2);
    const tr = 12 + r() * 28;
    ctx.fillStyle = `rgba(${10 + r() * 18}, ${42 + r() * 34}, ${48 + r() * 30}, ${0.18 + r() * 0.22})`;
    ctx.beginPath();
    ctx.arc(tx, ty, tr, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(12, 26, 40, 0.36)';
  ctx.fillRect(gx0, Y(9.6), gw, M(5.1));
  // reflection of skyline
  ctx.fillStyle = 'rgba(20, 42, 66, 0.32)';
  ctx.fillRect(gx0 + gw * 0.58, Y(12.8), gw * 0.2, M(3.3));
  ctx.fillRect(gx0 + gw * 0.08, Y(11.6), gw * 0.14, M(2.1));
  ctx.restore();
  // curtain wall mullions
  ctx.strokeStyle = 'rgba(10, 24, 40, 0.62)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  const coils = 12;
  for (let i = 1; i < coils; i++) {
    const mx = gx0 + (gw * i) / coils;
    ctx.moveTo(mx, Y(glassTop));
    ctx.lineTo(mx, Y(4.5));
  }
  const mrows = 16;
  for (let j = 1; j < mrows; j++) {
    const my = Y(4.5 + ((glassTop - 4.5) * j) / mrows);
    ctx.moveTo(gx0, my);
    ctx.lineTo(gx0 + gw, my);
  }
  ctx.stroke();
  // heavier structural mullions every 4 panels
  ctx.strokeStyle = 'rgba(8, 20, 34, 0.85)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  for (let i = 0; i <= 3; i++) {
    const mx = gx0 + (gw * i) / 3;
    ctx.moveTo(mx, Y(glassTop));
    ctx.lineTo(mx, Y(4.5));
  }
  for (let j = 0; j <= 4; j++) {
    const my = Y(4.5 + ((glassTop - 4.5) * j) / 4);
    ctx.moveTo(gx0, my);
    ctx.lineTo(gx0 + gw, my);
  }
  ctx.stroke();
  // thin bright edges inside the glass
  ctx.strokeStyle = 'rgba(180, 220, 250, 0.4)';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.moveTo(gx0, Y(glassTop));
  ctx.lineTo(gx0 + gw, Y(glassTop));
  ctx.stroke();

  // ---- "sterling" logo + tagline on the glass ----
  const logoCx = gx0 + gw * 0.5;
  const logoCy = Y(18.75);
  ctx.save();
  ctx.shadowColor = 'rgba(12, 34, 56, 0.55)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 3;
  text(ctx, 'sterling', logoCx, logoCy, gw * 0.7, M(2.65), '#d7f0fa', { weight: 600, family: LOGO, style: 'italic' });
  ctx.restore();
  // small sparkle / cross star accent near the wordmark
  ctx.fillStyle = '#f4b63f';
  const sx = logoCx - gw * 0.345;
  const sy = logoCy - M(0.75);
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? M(0.36) : M(0.12);
    ctx.lineTo(sx + Math.cos(a) * rad, sy + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
  text(ctx, 'Because life matters', logoCx, Y(17.1), gw * 0.56, M(0.82), '#e6f4fb', { weight: 500, family: LAT });
  // soft white horizontal hairline under tagline
  ctx.fillStyle = 'rgba(230, 245, 255, 0.45)';
  ctx.fillRect(logoCx - gw * 0.2, Y(16.55), gw * 0.4, 2);

  // ---- central entrance / ground floor glazing under glass wall ----
  ctx.fillStyle = '#1d344b';
  ctx.fillRect(gx0 + 8, Y(4.45), gw - 16, M(4.45));
  const eg = ctx.createLinearGradient(0, Y(4.45), 0, Y(0.1));
  eg.addColorStop(0, 'rgba(255, 226, 170, 0.2)');
  eg.addColorStop(0.55, 'rgba(80, 120, 150, 0.2)');
  eg.addColorStop(1, 'rgba(8, 14, 22, 0.28)');
  ctx.fillStyle = eg;
  ctx.fillRect(gx0 + 14, Y(4.2), gw - 28, M(4.1));
  // door frames
  ctx.strokeStyle = '#d9e4ec';
  ctx.lineWidth = 5;
  for (let i = 0; i <= 5; i++) {
    const dx = gx0 + 14 + ((gw - 28) * i) / 5;
    ctx.beginPath();
    ctx.moveTo(dx, Y(4.2));
    ctx.lineTo(dx, Y(0.1));
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(gx0 + 14, Y(3.45));
  ctx.lineTo(gx0 + gw - 14, Y(3.45));
  ctx.stroke();
  // warm interior lights
  for (let i = 0; i < 5; i++) {
    const lx = gx0 + 28 + ((gw - 56) * (i + 0.5)) / 5;
    ctx.fillStyle = 'rgba(255, 218, 158, 0.3)';
    ctx.fillRect(lx - 14, Y(4.0), 28, M(0.35));
  }

  // ---- EMERGENCY sign on left wing ----
  fillRR(ctx, X(-21.0), Y(3.85), X(-15.4) - X(-21.0), M(1.0), 3, '#f8fafc');
  ctx.strokeStyle = '#cbd5dc';
  ctx.lineWidth = 3;
  rr(ctx, X(-21.0), Y(3.85), X(-15.4) - X(-21.0), M(1.0), 3);
  ctx.stroke();
  // red cross
  const ecx = X(-20.1);
  const ecy = Y(3.35);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(ecx - 5, ecy - 16, 10, 32);
  ctx.fillRect(ecx - 16, ecy - 5, 32, 10);
  text(ctx, 'EMERGENCY', X(-17.1), ecy, X(-15.7) - X(-19.2), M(0.62), '#b91c1c', { weight: 900, family: LAT });
  // small signage near main entrance and right wing
  fillRR(ctx, X(14.2), Y(3.75), X(18.4) - X(14.2), M(0.8), 3, '#f8fafc');
  text(ctx, 'OPD • 24x7 PHARMACY', (X(14.2) + X(18.4)) * 0.5, Y(3.35), X(18.4) - X(14.5), M(0.4), '#1e4170', { weight: 800 });
  fillRR(ctx, X(-7.4), Y(4.55), X(-2.4) - X(-7.4), M(0.62), 3, '#f8fafc');
  text(ctx, 'STERLING HOSPITAL', (X(-7.4) + X(-2.4)) * 0.5, Y(4.24), X(-2.4) - X(-7.6), M(0.34), '#0f5f7a', { weight: 800 });

  // ---- cornice / parapet tops & shadow lines ----
  // left wing parapet cap
  const capL = ctx.createLinearGradient(0, Y(leftTop), 0, Y(leftTop - 0.42));
  capL.addColorStop(0, '#ffffff');
  capL.addColorStop(1, '#c7cfd4');
  ctx.fillStyle = capL;
  ctx.fillRect(0, Y(leftTop), xGlass0, M(0.42));
  ctx.fillStyle = 'rgba(40, 55, 68, 0.3)';
  ctx.fillRect(0, Y(leftTop - 0.42), xGlass0, M(0.24));
  // right wing parapet cap (slightly taller)
  const capR = ctx.createLinearGradient(0, Y(rightTop), 0, Y(rightTop - 0.42));
  capR.addColorStop(0, '#ffffff');
  capR.addColorStop(1, '#c7cfd4');
  ctx.fillStyle = capR;
  ctx.fillRect(xGlass1, Y(rightTop), w - xGlass1, M(0.42));
  ctx.fillStyle = 'rgba(40, 55, 68, 0.3)';
  ctx.fillRect(xGlass1, Y(rightTop - 0.42), w - xGlass1, M(0.24));
  // step between left wing and central glass top
  ctx.fillStyle = '#f1f3f4';
  ctx.fillRect(xGlass0, Y(leftTop), xGlass1 - xGlass0, M(leftTop - glassTop));
  // central cornice shadow
  ctx.fillStyle = 'rgba(30, 46, 60, 0.36)';
  ctx.fillRect(xGlass0, Y(glassTop), xGlass1 - xGlass0, M(0.3));

  // edge return strips
  ctx.fillStyle = 'rgba(55, 72, 86, 0.28)';
  ctx.fillRect(0, 0, 5, h);
  ctx.fillRect(w - 5, 0, 5, h);

  // weather wash on white tiles
  const rw = rng(88);
  for (let i = 0; i < 40; i++) {
    const sx = 30 + rw() * (w - 60);
    if (sx > xGlass0 && sx < xGlass1) continue;
    ctx.fillStyle = `rgba(92, 102, 108, ${0.025 + rw() * 0.035})`;
    ctx.fillRect(sx, Y(22.2), 2 + rw() * 4, M(1.5 + rw() * 5));
  }
}

function paintSterlingSide(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  tilePanel(ctx, 0, 0, w, h, 51);
  // blue-tinted vertical window strips and ground plinth
  ctx.fillStyle = '#d9cdbb';
  ctx.fillRect(0, h - (3.2 / STERLING_H) * h, w, (3.2 / STERLING_H) * h);
  for (let c = 0; c < 9; c++) {
    const cx = w * (0.06 + c * 0.105);
    for (let f = 0; f < 5; f++) {
      const y = h * (0.1 + f * 0.155);
      glassPane(ctx, cx, y, w * 0.055, h * 0.1, 2100 + c * 7 + f, 'blue');
    }
  }
  const cap = ctx.createLinearGradient(0, 0, 0, h * 0.06);
  cap.addColorStop(0, '#ffffff');
  cap.addColorStop(1, '#c7cfd4');
  ctx.fillStyle = cap;
  ctx.fillRect(0, 0, w, h * 0.05);
}

function paintSterlingPylon(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f6f8f9';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#c5cfd6';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, w - 10, h - 10);
  // teal logo
  ctx.save();
  ctx.shadowColor = 'rgba(20, 60, 80, 0.25)';
  ctx.shadowBlur = 8;
  text(ctx, 'sterling', w * 0.5, h * 0.24, w * 0.82, h * 0.2, '#0e7490', { weight: 700, family: LOGO, style: 'italic' });
  ctx.restore();
  ctx.fillStyle = '#f4b63f';
  const sx = w * 0.16;
  const sy = h * 0.19;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? h * 0.035 : h * 0.012;
    ctx.lineTo(sx + Math.cos(a) * rad, sy + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
  text(ctx, 'Because life matters', w * 0.5, h * 0.36, w * 0.72, h * 0.065, '#334155', { weight: 500, family: LAT });
  ctx.fillStyle = '#d3dce2';
  ctx.fillRect(w * 0.12, h * 0.42, w * 0.76, 4);
  text(ctx, 'MULTI SPECIALITY HOSPITAL', w * 0.5, h * 0.5, w * 0.82, h * 0.06, '#0f172a', { weight: 700 });
  text(ctx, '24 x 7 EMERGENCY & TRAUMA CARE', w * 0.5, h * 0.61, w * 0.86, h * 0.068, '#b91c1c', { weight: 800 });
  // red cross + arrow band
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(w * 0.14, h * 0.7, w * 0.72, h * 0.055);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(w * 0.2, h * 0.78, w * 0.09, h * 0.09);
  ctx.fillRect(w * 0.165, h * 0.8, w * 0.16, h * 0.04);
  text(ctx, 'EMERGENCY', w * 0.64, h * 0.83, w * 0.46, h * 0.075, '#b91c1c', { weight: 900 });
  text(ctx, 'ઇમરજન્સી', w * 0.5, h * 0.93, w * 0.6, h * 0.055, '#475569', { weight: 700, family: GUJ });
}

// ============================================================================
// 3D SIGN BOARDS / ROOFTOP LOGOS / ISLAND BOARDS
// ============================================================================

function paintBlissLogo(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // circular blue swirl emblem
  const cx = h * 0.52;
  const cy = h * 0.5;
  const r = h * 0.38;
  const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  g.addColorStop(0, '#38bdf8');
  g.addColorStop(0.55, '#1d7fd6');
  g.addColorStop(1, '#0b4a9c');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, r, r * 1.05, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = r * 0.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.58, -0.7, Math.PI * 1.1);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx + r * 0.24, cy - r * 0.28, r * 0.2, 0, Math.PI * 1.6);
  ctx.lineWidth = r * 0.14;
  ctx.stroke();
  // BLISS white + IVF lime green with dark outline for skyline readability
  text(ctx, 'BLISS', w * 0.46, h * 0.5, w * 0.44, h * 0.72, '#ffffff', { weight: 800, stroke: '#12324d', strokeW: 9, family: LAT });
  text(ctx, 'IVF', w * 0.81, h * 0.5, w * 0.26, h * 0.74, '#a3e635', { weight: 900, stroke: '#1a3a1f', strokeW: 8, family: LAT });
}

function paintWingsLogo(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  text(ctx, 'WINGS', w * 0.42, h * 0.44, w * 0.62, h * 0.66, '#ffffff', { weight: 900, stroke: '#13293d', strokeW: 9, family: LAT });
  text(ctx, 'IVF', w * 0.82, h * 0.42, w * 0.26, h * 0.62, '#fb923c', { weight: 900, stroke: '#3b1a08', strokeW: 8, family: LAT });
  // little yellow ring mark
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = h * 0.07;
  ctx.beginPath();
  ctx.arc(w * 0.955, h * 0.24, h * 0.12, 0, Math.PI * 2);
  ctx.stroke();
  text(ctx, 'FERTILITY & IVF CENTRE', w * 0.46, h * 0.82, w * 0.7, h * 0.2, '#e0f2fe', { weight: 700, stroke: '#13293d', strokeW: 4 });
}

function paintCarePharmacy(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fillRR(ctx, 4, 4, w - 8, h - 8, 16, '#1d4ed8');
  ctx.strokeStyle = '#93c5fd';
  ctx.lineWidth = 5;
  rr(ctx, 8, 8, w - 16, h - 16, 14);
  ctx.stroke();
  // white medical cross in rounded square
  fillRR(ctx, h * 0.22, h * 0.22, h * 0.56, h * 0.56, 10, '#ffffff');
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(h * 0.45, h * 0.3, h * 0.1, h * 0.4);
  ctx.fillRect(h * 0.3, h * 0.45, h * 0.4, h * 0.1);
  text(ctx, 'Care Pharmacy', w * 0.6, h * 0.42, w * 0.6, h * 0.44, '#ffffff', { weight: 800, family: LAT });
  text(ctx, '24 x 7 • દવાઓ ઉપલબ્ધ', w * 0.6, h * 0.76, w * 0.56, h * 0.22, '#dbeafe', { weight: 600, family: GUJ });
}

function paintRootsSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, w, h * 0.1);
  ctx.fillRect(0, h * 0.9, w, h * 0.1);
  // tooth icon
  const tx = h * 1.1;
  const ty = h * 0.5;
  ctx.fillStyle = '#1e40af';
  ctx.beginPath();
  ctx.moveTo(tx - h * 0.24, ty - h * 0.22);
  ctx.quadraticCurveTo(tx, ty - h * 0.42, tx + h * 0.24, ty - h * 0.22);
  ctx.quadraticCurveTo(tx + h * 0.34, ty + h * 0.05, tx + h * 0.14, ty + h * 0.34);
  ctx.quadraticCurveTo(tx + h * 0.04, ty + h * 0.38, tx, ty + h * 0.14);
  ctx.quadraticCurveTo(tx - h * 0.04, ty + h * 0.38, tx - h * 0.14, ty + h * 0.34);
  ctx.quadraticCurveTo(tx - h * 0.34, ty + h * 0.05, tx - h * 0.24, ty - h * 0.22);
  ctx.fill();
  text(ctx, 'ROOTS', w * 0.26, h * 0.5, w * 0.18, h * 0.62, '#1e3a8a', { weight: 900, family: LAT });
  text(ctx, 'DENTISTRY', w * 0.6, h * 0.44, w * 0.38, h * 0.42, '#1d4ed8', { weight: 800, family: LAT });
  text(ctx, 'IMPLANTS • BRACES • RCT • PAINLESS CARE', w * 0.6, h * 0.72, w * 0.4, h * 0.18, '#475569', { weight: 600 });
}

function paintDivineSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.fillStyle = '#f8fbff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, w, h * 0.12);
  ctx.fillRect(0, h * 0.84, w, h * 0.16);
  text(ctx, 'DIVINE', w * 0.5, h * 0.42, w * 0.84, h * 0.42, '#1e40af', { weight: 900, family: LAT });
  text(ctx, 'IVF & FERTILITY', w * 0.5, h * 0.7, w * 0.8, h * 0.2, '#dc2626', { weight: 800 });
}

function paintNowIvfSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fillRR(ctx, 2, 2, w - 4, h - 4, 10, '#b91c1c');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(w * 0.03, h * 0.16, 4, h * 0.68);
  text(ctx, 'NOW IVF FERTILITY', w * 0.52, h * 0.4, w * 0.82, h * 0.42, '#ffffff', { weight: 800 });
  text(ctx, 'નો આઈવીએફ ફર્ટિલિટી', w * 0.52, h * 0.74, w * 0.8, h * 0.26, '#fee2e2', { weight: 700, family: GUJ });
}

function paintGantrySign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fillRR(ctx, 3, 3, w - 6, h - 6, 12, '#0f5132');
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 6;
  rr(ctx, 12, 12, w - 24, h - 24, 8);
  ctx.stroke();
  // up arrow
  const ax = w * 0.06;
  const ay = h * 0.5;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(ax, ay - h * 0.3);
  ctx.lineTo(ax + h * 0.24, ay - h * 0.02);
  ctx.lineTo(ax + h * 0.1, ay - h * 0.02);
  ctx.lineTo(ax + h * 0.1, ay + h * 0.3);
  ctx.lineTo(ax - h * 0.1, ay + h * 0.3);
  ctx.lineTo(ax - h * 0.1, ay - h * 0.02);
  ctx.lineTo(ax - h * 0.24, ay - h * 0.02);
  ctx.closePath();
  ctx.fill();
  text(ctx, '150 FEET RING ROAD', w * 0.5, h * 0.34, w * 0.76, h * 0.34, '#ffffff', { weight: 800, family: LAT });
  text(ctx, '૧૫૦ ફૂટ રિંગ રોડ → નાનાવટી ચોકડી', w * 0.5, h * 0.7, w * 0.76, h * 0.3, '#fde68a', { weight: 700, family: GUJ });
}

function paintSterlingGatePlate(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  fillRR(ctx, 2, 2, w - 4, h - 4, 10, '#0e7490');
  text(ctx, 'sterling', w * 0.5, h * 0.42, w * 0.7, h * 0.48, '#ffffff', { weight: 700, family: LOGO, style: 'italic' });
  text(ctx, 'Because life matters', w * 0.5, h * 0.78, w * 0.74, h * 0.2, '#cffafe', { weight: 500 });
}

// ============================================================================
// JUNCTION ISLAND SIGN BOARDS, AD BOARDS & STREET FURNITURE
// ============================================================================

function paintIslandBoard(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Tall blue multi-panel Gujarati direction board (stylised recreation).
  ctx.clearRect(0, 0, w, h);
  const rows = [
    { gu: 'કોર્પોરેશન કમિશનર કચેરી', en: 'CORPORATION COMMISSIONER OFFICE', header: true },
    { gu: 'સર્વિસ રોડ', en: 'SERVICE ROAD', arrow: true },
    { gu: 'સ્ટર્લિંગ હોસ્પિટલ', en: 'STERLING HOSPITAL', arrow: true },
    { gu: 'રામદેવપીર ચોકડી', en: 'RAMDEV PIR CHOWK', arrow: true },
    { gu: 'માધાપર ચોકડી', en: 'MADHAPAR CHOWK', arrow: true },
    { gu: 'મોરબી બાયપાસ', en: 'MORBI BYPASS', arrow: true },
  ];
  const gap = h * 0.012;
  const rowH = (h - gap * (rows.length + 1)) / rows.length;
  rows.forEach((r, i) => {
    const y = gap + i * (rowH + gap);
    const g = ctx.createLinearGradient(0, y, 0, y + rowH);
    if (r.header) {
      g.addColorStop(0, '#2b5aa6');
      g.addColorStop(1, '#173d78');
    } else {
      g.addColorStop(0, i % 2 === 0 ? '#214f96' : '#1a3f7d');
      g.addColorStop(1, i % 2 === 0 ? '#173b76' : '#12305f');
    }
    ctx.fillStyle = g;
    ctx.fillRect(w * 0.02, y, w * 0.96, rowH);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 3;
    ctx.strokeRect(w * 0.02 + 2, y + 2, w * 0.96 - 4, rowH - 4);
    if (r.header) {
      // circular municipal emblems left and right
      for (const ex of [w * 0.1, w * 0.9]) {
        ctx.fillStyle = '#e8eef8';
        ctx.beginPath();
        ctx.arc(ex, y + rowH * 0.5, rowH * 0.26, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#1d4ed8';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.arc(ex, y + rowH * 0.5, rowH * 0.15, 0, Math.PI * 2);
        ctx.stroke();
      }
      text(ctx, r.gu, w * 0.5, y + rowH * 0.42, w * 0.62, rowH * 0.36, '#ffffff', { weight: 800, family: GUJ });
      text(ctx, r.en, w * 0.5, y + rowH * 0.74, w * 0.6, rowH * 0.15, '#cfe0fb', { weight: 600, family: LAT });
    } else {
      // white arrow on the left
      const ax = w * 0.085;
      const ay = y + rowH * 0.5;
      const s = rowH * 0.2;
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(ax - s * 1.1, ay);
      ctx.lineTo(ax - s * 0.2, ay - s * 0.7);
      ctx.lineTo(ax - s * 0.2, ay - s * 0.28);
      ctx.lineTo(ax + s * 1.1, ay - s * 0.28);
      ctx.lineTo(ax + s * 1.1, ay + s * 0.28);
      ctx.lineTo(ax - s * 0.2, ay + s * 0.28);
      ctx.lineTo(ax - s * 0.2, ay + s * 0.7);
      ctx.closePath();
      ctx.fill();
      text(ctx, r.gu, w * 0.55, y + rowH * 0.44, w * 0.74, rowH * 0.42, '#ffffff', { weight: 800, family: GUJ });
      text(ctx, r.en, w * 0.55, y + rowH * 0.78, w * 0.7, rowH * 0.15, '#d6e4fa', { weight: 600, family: LAT });
    }
  });
}

function paintAdBoardCream(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Cream / orange promotional board with a stylised portrait (not a real person).
  ctx.fillStyle = '#f8ecd8';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, 0, w, h * 0.18);
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(0, h * 0.18, w, h * 0.035);
  text(ctx, 'સ્ટર્લિંગ હોસ્પિટલ', w * 0.5, h * 0.09, w * 0.86, h * 0.085, '#ffffff', { weight: 800, family: GUJ });
  text(ctx, 'સંપૂર્ણ સારવાર', w * 0.4, h * 0.3, w * 0.68, h * 0.1, '#b91c1c', { weight: 800, family: GUJ });
  text(ctx, 'વિશ્વસનીય સેવા', w * 0.4, h * 0.42, w * 0.68, h * 0.085, '#c2410c', { weight: 800, family: GUJ });
  text(ctx, '24 કલાક ઇમરજન્સી', w * 0.4, h * 0.53, w * 0.66, h * 0.065, '#7c2d12', { weight: 700, family: GUJ });
  text(ctx, 'આરોગ્ય જ રાજ્યની સંપત્તિ', w * 0.4, h * 0.62, w * 0.66, h * 0.048, '#475569', { weight: 600, family: GUJ });
  text(ctx, 'RAJKOT', w * 0.36, h * 0.73, w * 0.56, h * 0.075, '#0f766e', { weight: 900, family: LAT });
  // stylised bust portrait on the right
  const px = w * 0.75;
  const py = h * 0.56;
  ctx.fillStyle = '#1f2937';
  ctx.beginPath();
  ctx.ellipse(px, py + h * 0.22, w * 0.2, h * 0.19, 0, Math.PI, Math.PI * 2);
  ctx.fill();
  ctx.fillRect(px - w * 0.2, py + h * 0.22, w * 0.4, h * 0.16);
  // neck
  ctx.fillStyle = '#b9825b';
  ctx.fillRect(px - w * 0.055, py + h * 0.06, w * 0.11, h * 0.16);
  // face
  ctx.fillStyle = '#d9a37c';
  ctx.beginPath();
  ctx.ellipse(px, py, w * 0.105, h * 0.125, 0, 0, Math.PI * 2);
  ctx.fill();
  // hair
  ctx.fillStyle = '#161616';
  ctx.beginPath();
  ctx.ellipse(px, py - h * 0.07, w * 0.12, h * 0.08, 0, Math.PI, 0);
  ctx.fill();
  ctx.fillRect(px - w * 0.12, py - h * 0.075, w * 0.05, h * 0.1);
  ctx.fillRect(px + w * 0.07, py - h * 0.075, w * 0.05, h * 0.08);
  // beard
  ctx.fillStyle = 'rgba(25,25,25,0.75)';
  ctx.beginPath();
  ctx.ellipse(px, py + h * 0.065, w * 0.075, h * 0.055, 0, 0, Math.PI);
  ctx.fill();
  // eyes/brows
  ctx.fillStyle = '#1f1f1f';
  ctx.fillRect(px - w * 0.06, py - h * 0.02, w * 0.035, 3);
  ctx.fillRect(px + w * 0.025, py - h * 0.02, w * 0.035, 3);
  // folded hands accent
  ctx.fillStyle = '#d9a37c';
  ctx.beginPath();
  ctx.ellipse(px - w * 0.04, py + h * 0.34, w * 0.05, h * 0.04, -0.3, 0, Math.PI * 2);
  ctx.fill();
  // bottom orange strip with Gujarati line
  ctx.fillStyle = '#f59e0b';
  ctx.fillRect(0, h * 0.88, w, h * 0.12);
  text(ctx, 'નાનાવટી ચોકડી, રાજકોટ', w * 0.5, h * 0.94, w * 0.86, h * 0.06, '#ffffff', { weight: 800, family: GUJ });
}

function paintParasSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Vertical yellow "PARAS" board.
  ctx.fillStyle = '#f7c600';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 12;
  ctx.strokeRect(8, 8, w - 16, h - 16);
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(16, h * 0.82, w - 32, 6);
  const letters = ['P', 'A', 'R', 'A', 'S'];
  letters.forEach((ch, i) => {
    text(ctx, ch, w * 0.5, h * (0.1 + i * 0.14), w * 0.72, h * 0.12, '#b91c1c', { weight: 900, family: LAT });
  });
  text(ctx, 'પારસ', w * 0.5, h * 0.9, w * 0.72, h * 0.085, '#1e3a8a', { weight: 800, family: GUJ });
}

function paintMercyDrum(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  // Brushed stainless drum wrap with "MERCY" lettering (stylised, per photo).
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#8e969d');
  g.addColorStop(0.08, '#d7dde2');
  g.addColorStop(0.35, '#eef2f5');
  g.addColorStop(0.6, '#b8c0c7');
  g.addColorStop(0.86, '#e3e8ec');
  g.addColorStop(1, '#828b93');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // horizontal brushed-metal streaks
  const r = rng(404);
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = `rgba(${r() > 0.5 ? 255 : 40}, ${r() > 0.5 ? 255 : 48}, ${r() > 0.5 ? 255 : 55}, ${0.03 + r() * 0.05})`;
    ctx.fillRect(0, r() * h, w, 1 + r() * 2);
  }
  // top and bottom rims + rivets
  ctx.fillStyle = '#6c757d';
  ctx.fillRect(0, 0, w, h * 0.07);
  ctx.fillRect(0, h * 0.93, w, h * 0.07);
  ctx.fillStyle = '#cfd6dc';
  for (let i = 0; i < 16; i++) {
    ctx.beginPath();
    ctx.arc((i + 0.5) * (w / 16), h * 0.04, h * 0.018, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc((i + 0.5) * (w / 16), h * 0.96, h * 0.018, 0, Math.PI * 2);
    ctx.fill();
  }
  // vertical welding seam on one side
  ctx.fillStyle = 'rgba(60, 70, 80, 0.35)';
  ctx.fillRect(w * 0.04, h * 0.07, 3, h * 0.86);
  ctx.fillStyle = 'rgba(255,255,255,0.5)';
  ctx.fillRect(w * 0.042, h * 0.07, 2, h * 0.86);
  // lettering, centred on the front
  text(ctx, 'MERCY', w * 0.5, h * 0.46, w * 0.64, h * 0.33, '#1f3a60', { weight: 800, family: LAT });
  ctx.fillStyle = '#c2410c';
  ctx.fillRect(w * 0.3, h * 0.66, w * 0.4, 3);
  text(ctx, 'OBEY TRAFFIC RULES', w * 0.5, h * 0.76, w * 0.6, h * 0.09, '#334155', { weight: 700, family: LAT });
}

function paintBrtsRoundSign(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  ctx.clearRect(0, 0, w, h);
  const cx = w * 0.5;
  const cy = h * 0.5;
  const r = w * 0.46;
  ctx.fillStyle = '#1d6fd6';
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = w * 0.055;
  ctx.beginPath();
  ctx.arc(cx, cy, r - w * 0.035, 0, Math.PI * 2);
  ctx.stroke();
  // bus front glyph
  ctx.fillStyle = '#ffffff';
  rr(ctx, cx - r * 0.48, cy - r * 0.46, r * 0.96, r * 0.8, r * 0.14);
  ctx.fill();
  ctx.fillStyle = '#1d6fd6';
  rr(ctx, cx - r * 0.38, cy - r * 0.34, r * 0.76, r * 0.3, r * 0.06);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(cx - r * 0.26, cy + r * 0.22, r * 0.11, 0, Math.PI * 2);
  ctx.arc(cx + r * 0.26, cy + r * 0.22, r * 0.11, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, 'BRTS', cx, cy + r * 0.62, r * 1.1, r * 0.32, '#ffffff', { weight: 900, family: LAT });
}

function paintBrtsFence(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, '#3f74b8');
  g.addColorStop(1, '#244b84');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.45)';
  ctx.lineWidth = 5;
  ctx.strokeRect(4, 4, w - 8, h - 8);
  // logo circle + bilingual text
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(h * 0.56, h * 0.5, h * 0.26, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#1d4ed8';
  ctx.beginPath();
  ctx.arc(h * 0.56, h * 0.5, h * 0.14, 0, Math.PI * 2);
  ctx.fill();
  text(ctx, 'RAJKOT BRTS', w * 0.34, h * 0.38, w * 0.42, h * 0.34, '#ffffff', { weight: 800, family: LAT });
  text(ctx, 'રાજકોટ બીઆરટીએસ', w * 0.34, h * 0.72, w * 0.42, h * 0.3, '#dbeafe', { weight: 700, family: GUJ });
  text(ctx, 'નાનાવટી ચોકડી', w * 0.76, h * 0.38, w * 0.36, h * 0.32, '#ffffff', { weight: 800, family: GUJ });
  text(ctx, 'NANAVATI CHOWK', w * 0.76, h * 0.72, w * 0.36, h * 0.26, '#dbeafe', { weight: 700, family: LAT });
}

export const NANAVATI_ART = {
  brtsStationName: { w: 1024, h: 256, paint: ((c, w, h) => {
    c.fillStyle = '#4e6f95'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#6889ad'; c.fillRect(0, 0, w, h * 0.07);
    c.fillRect(0, h * 0.93, w, h * 0.07);
    text(c, 'નાણાવટી ચોક', w / 2, h * 0.39, w * 0.88, h * 0.40, '#f8fafc', { family: GUJ, weight: 700 });
    text(c, 'ગાંધીગ્રામ', w / 2, h * 0.76, w * 0.74, h * 0.24, '#e2e8f0', { family: GUJ, weight: 600 });
  }) as ArtPainter },
  brtsStationInfo: { w: 384, h: 640, paint: ((c, w, h) => {
    c.fillStyle = '#c02d28'; c.fillRect(0, 0, w, h);
    c.fillStyle = '#1e293b'; c.fillRect(w * 0.08, h * 0.08, w * 0.84, h * 0.28);
    // Teller glass reflection + louver grille
    c.fillStyle = '#94a3b8';
    for (let y = h * 0.1; y < h * 0.22; y += 14) c.fillRect(w * 0.11, y, w * 0.78, 5);
    c.fillStyle = '#475569'; c.fillRect(w * 0.11, h * 0.39, w * 0.78, h * 0.24);
    c.fillStyle = '#f8fafc'; c.fillRect(w * 0.09, h * 0.68, w * 0.82, h * 0.09);
    text(c, 'રાજકોટ રાજપથ લી.', w / 2, h * 0.725, w * 0.76, h * 0.055, '#b91c1c', { family: GUJ, weight: 800 });
    text(c, 'BRTS TICKET COUNTER', w / 2, h * 0.84, w * 0.84, h * 0.042, '#fff7ed', { weight: 700 });
    text(c, 'પ્રવેશ · ENTRY', w / 2, h * 0.92, w * 0.76, h * 0.042, '#fde68a', { family: GUJ });
  }) as ArtPainter },
  brtsStationAd: { w: 768, h: 512, paint: ((c, w, h) => {
    c.fillStyle = '#e7d5be'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#645447'; c.lineWidth = 14; c.strokeRect(10, 10, w - 20, h - 20);
    c.fillStyle = '#d4aa7d'; c.fillRect(28, 28, w - 56, h * 0.17);
    text(c, 'રાજકોટ મહાનગરપાલિકા', w / 2, h * 0.135, w * 0.82, h * 0.11, '#3b2c22', { family: GUJ, weight: 700 });
    text(c, 'સ્વચ્છ રાજકોટ · સુંદર રાજકોટ', w / 2, h * 0.43, w * 0.84, h * 0.12, '#43342a', { family: GUJ });
    text(c, 'રાજકોટ રાજપથ બસ સેવા', w / 2, h * 0.66, w * 0.78, h * 0.09, '#7c2d12', { family: GUJ });
    text(c, 'RAJKOT BRTS · 150 FT RING ROAD', w / 2, h * 0.84, w * 0.82, h * 0.055, '#574337');
  }) as ArtPainter },
  jasalRoof: { w: 512, h: 128, transparent: true, paint: ((c, w, h) =>
    text(c, 'JASAL', w / 2, h / 2, w * 0.96, h * 0.84, '#c84c28',
      { weight: 900, stroke: '#f4f0e4', strokeW: 6 })) as ArtPainter },
  divyaA: { w: 1024, h: 1280, paint: ((c, w, h) => paintDivyaFacade(c, w, h, 'A')) as ArtPainter },
  divyaC: { w: 928, h: 1312, paint: ((c, w, h) => paintDivyaFacade(c, w, h, 'C')) as ArtPainter },
  divyaRecess: { w: 864, h: 1248, paint: paintDivyaRecess },
  divyaSide: { w: 1280, h: 784, paint: paintDivyaSide },
  divyaGapSide: { w: 512, h: 1056, paint: paintDivyaGapSide },
  link: { w: 832, h: 1048, paint: paintLinkFacade },
  jasal: { w: 1152, h: 1112, paint: paintJasalFacade },
  jasalSide: { w: 640, h: 1144, paint: paintJasalSide },
  whiteBldg: { w: 1152, h: 744, paint: paintWhiteBuilding },
  whiteSide: { w: 1024, h: 490, paint: paintWhiteBuildingSide },
  sterlingFront: { w: 1664, h: 896, paint: paintSterlingFront },
  sterlingSide: { w: 1280, h: 660, paint: paintSterlingSide },
  sterlingPylon: { w: 512, h: 640, paint: paintSterlingPylon },
  blissLogo: { w: 1024, h: 256, paint: paintBlissLogo, transparent: true },
  wingsLogo: { w: 960, h: 256, paint: paintWingsLogo, transparent: true },
  carePharmacy: { w: 640, h: 160, paint: paintCarePharmacy },
  rootsSign: { w: 768, h: 160, paint: paintRootsSign },
  divineSign: { w: 512, h: 256, paint: paintDivineSign },
  nowIvfSign: { w: 640, h: 140, paint: paintNowIvfSign },
  gantrySign: { w: 1536, h: 224, paint: paintGantrySign },
  sterlingGatePlate: { w: 512, h: 128, paint: paintSterlingGatePlate },
  islandBoard: { w: 640, h: 760, paint: paintIslandBoard, transparent: true },
  adBoardCream: { w: 420, h: 560, paint: paintAdBoardCream },
  parasSign: { w: 180, h: 560, paint: paintParasSign },
  mercyDrum: { w: 512, h: 256, paint: paintMercyDrum },
  brtsRoundSign: { w: 256, h: 256, paint: paintBrtsRoundSign, transparent: true },
  brtsFence: { w: 1024, h: 160, paint: paintBrtsFence },
} satisfies Record<string, ArtSpec>;

export type NanavatiArtKey = keyof typeof NANAVATI_ART;
