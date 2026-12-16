/**
 * Zero-dependency fictional Gujarat HSRP number plate PNG generator.
 * Usage: node scripts/generate_plate_png.mjs <out.png> "<TEXT>" [yellow|white]
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

const FONT = {
  '0': ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  'A': ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  'B': ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  'C': ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  'D': ['11100', '10010', '10001', '10001', '10001', '10010', '11100'],
  'E': ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  'F': ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  'G': ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  'H': ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  'I': ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  'J': ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  'K': ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  'L': ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  'M': ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  'N': ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  'O': ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  'P': ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  'R': ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  'S': ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  'T': ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  'U': ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  'V': ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  'W': ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  'X': ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  'Y': ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  'Z': ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function writePlate(outPath, text, isYellow) {
  const W = 512, H = 112;
  const raw = Buffer.alloc((W * 4 + 1) * H);
  const bg = isYellow ? [242, 198, 32] : [244, 246, 248];
  const fg = [16, 22, 32];
  const border = [20, 26, 36];
  const indBlue = [24, 72, 168];

  const setPx = (x, y, r, g, b) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return;
    const o = y * (W * 4 + 1) + 1 + x * 4;
    raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255;
  };

  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      if (x < 5 || x >= W - 5 || y < 5 || y >= H - 5) setPx(x, y, ...border);
      else if (x < 46) setPx(x, y, ...indBlue);
      else setPx(x, y, ...bg);
    }
  }

  // Tiny "IND" mark inside blue strip
  const ind = 'IND';
  for (let ci = 0; ci < ind.length; ci++) {
    const g = FONT[ind[ci]];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) if (g[r][c] === '1') {
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++)
        setPx(9 + ci * 11 + c * 2 + dx, 68 + r * 2 + dy, 240, 244, 250);
    }
  }

  // Main embossed plate text
  const upper = text.toUpperCase();
  const scaleX = 5, scaleY = 9, gap = 6;
  const charW = 5 * scaleX;
  const totalW = upper.length * charW + (upper.length - 1) * gap;
  const startX = Math.max(54, Math.floor(46 + (W - 50 - totalW) / 2));
  const startY = Math.floor((H - 7 * scaleY) / 2);

  for (let ci = 0; ci < upper.length; ci++) {
    const glyph = FONT[upper[ci]] || FONT[' '];
    for (let r = 0; r < 7; r++) for (let c = 0; c < 5; c++) {
      if (glyph[r][c] !== '1') continue;
      for (let dy = 0; dy < scaleY; dy++) for (let dx = 0; dx < scaleX; dx++) {
        setPx(startX + ci * (charW + gap) + c * scaleX + dx, startY + r * scaleY + dy, ...fg);
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6; // RGBA
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(outPath, png);
}

const [, , out, text, style] = process.argv;
if (!out || !text) {
  console.error('Usage: node generate_plate_png.mjs <out.png> "<TEXT>" [yellow|white]');
  process.exit(1);
}
writePlate(out, text, style === 'yellow');
