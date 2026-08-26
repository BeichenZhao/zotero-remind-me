/* global Buffer, console */
// Generates addon/content/icons/favicon.png (96px) and favicon@0.5x.png (48px):
// a yellow sticky note with a folded corner and three text lines.
// Run: node scripts/make-icon.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";

const SS = 4; // supersampling factor for anti-aliasing

// Colours
const NOTE = [255, 214, 90];
const NOTE_DARK = [232, 186, 60];
const FOLD = [214, 168, 44];
const FOLD_SHADOW = [190, 145, 30];
const LINE = [120, 100, 40];
const SHADOW = [0, 0, 0, 60];

function shade(x, y, size) {
  // Coordinates in [0, 1]
  const u = x / size;
  const v = y / size;
  const m = 0.09; // margin
  const fold = 0.3; // fold size (fraction)
  const r = 0.06; // corner radius

  // Drop shadow (offset down-right)
  const su = u - 0.03;
  const sv = v - 0.04;
  const inShadow =
    su > m &&
    su < 1 - m &&
    sv > m &&
    sv < 1 - m &&
    !(
      1 - su - m < fold &&
      1 - sv - m < fold &&
      1 - su - m + (1 - sv - m) < fold
    );

  // Note body: square with rounded corners, minus the folded triangle
  const inSquare =
    u > m && u < 1 - m && v > m && v < 1 - m && roundedOk(u, v, m, 1 - m, r);
  const dx = 1 - m - u; // distance from right edge
  const dy = 1 - m - v; // distance from bottom edge
  const inCut = dx + dy < fold; // triangle removed at bottom-right
  const inBody = inSquare && !inCut;

  // Folded flap: triangle mirrored over the cut line
  const inFlap =
    inSquare &&
    inCut &&
    dx >= 0 &&
    dy >= 0 &&
    dx + dy > fold * 0.02 &&
    dx < fold &&
    dy < fold &&
    dx + dy < fold &&
    dx + dy > fold - fold &&
    mirroredInFlap(dx, dy, fold);

  if (inBody) {
    // Subtle gradient
    const t = (u + v) / 2;
    const base = lerp(NOTE, NOTE_DARK, t * 0.6);
    // Text lines
    const lines = [0.32, 0.46, 0.6];
    for (const ly of lines) {
      const len = ly === 0.6 ? 0.42 : 0.62;
      if (Math.abs(v - ly) < 0.028 && u > m + 0.12 && u < m + 0.12 + len) {
        return [...LINE, 255];
      }
    }
    return [...base, 255];
  }
  if (inFlap) {
    const t = (dx + dy) / fold;
    return [...lerp(FOLD, FOLD_SHADOW, 1 - t), 255];
  }
  if (inShadow) {
    return SHADOW;
  }
  return [0, 0, 0, 0];
}

function mirroredInFlap(dx, dy, fold) {
  // The flap is the triangle with vertices at the two cut-line endpoints and
  // the point (fold*0.55, fold*0.55) toward the inside of the cut.
  const ax = fold,
    ay = 0;
  const bx = 0,
    by = fold;
  const cx = fold * 0.62,
    cy = fold * 0.62;
  return pointInTriangle(dx, dy, ax, ay, bx, by, cx, cy);
}

function pointInTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const s = (ax - cx) * (py - cy) - (ay - cy) * (px - cx);
  const t = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  if (s < 0 !== t < 0 && s !== 0 && t !== 0) return false;
  const d = (cx - bx) * (py - by) - (cy - by) * (px - bx);
  return d === 0 || d < 0 === s + t <= 0;
}

function roundedOk(u, v, lo, hi, r) {
  const cx = u < lo + r ? lo + r : u > hi - r ? hi - r : u;
  const cy = v < lo + r ? lo + r : v > hi - r ? hi - r : v;
  return (u - cx) ** 2 + (v - cy) ** 2 <= r * r;
}

function lerp(a, b, t) {
  return a.map((c, i) => Math.round(c + (b[i] - c) * t));
}

function render(size) {
  const px = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const c = shade(x + (sx + 0.5) / SS, y + (sy + 0.5) / SS, size);
          const al = c[3] / 255;
          r += c[0] * al;
          g += c[1] * al;
          b += c[2] * al;
          a += al;
        }
      }
      const n = SS * SS;
      const i = (y * size + x) * 4;
      if (a > 0) {
        px[i] = Math.round(r / a);
        px[i + 1] = Math.round(g / a);
        px[i + 2] = Math.round(b / a);
        px[i + 3] = Math.round((a / n) * 255);
      }
    }
  }
  return px;
}

function crc32(buf) {
  let c,
    crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

function png(size, px) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    Buffer.from(px.buffer, y * size * 4, size * 4).copy(
      raw,
      y * (size * 4 + 1) + 1,
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

mkdirSync("addon/content/icons", { recursive: true });
writeFileSync("addon/content/icons/favicon.png", png(96, render(96)));
writeFileSync("addon/content/icons/favicon@0.5x.png", png(48, render(48)));
writeFileSync("addon/content/icons/menu.png", png(16, render(16)));
writeFileSync("addon/content/icons/menu@2x.png", png(32, render(32)));
console.log("icons written");
