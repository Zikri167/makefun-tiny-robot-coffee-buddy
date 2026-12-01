import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";

// Tiny Robot Coffee Buddy — a cozy 1024x1024 PNG drawn procedurally with
// pure Node stdlib (no dependencies, no network, fully deterministic).
// A tiny cream robot hugs an oversized coral mug of coffee; warm honey
// background, soft steam, big glossy eyes, cheek-squished smile.

const W = 1024;
const H = 1024;

// Warm cozy palette (art-director brief): deep espresso ink, warm oat
// cream, soft honey, terracotta, cozy coral, warm taupe.
const INK = [59, 40, 32];
const CREAM = [255, 244, 230];
const HONEY = [246, 194, 139];
const TERRA = [217, 130, 91];
const CORAL = [232, 106, 88];
const TAUPE = [163, 123, 115];
const WHITE = [255, 255, 255];
const COFFEE = [74, 48, 32];

type RGB = [number, number, number];

const buf = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i++) {
  buf[i * 4 + 3] = 255;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function mix(c1: RGB, c2: RGB, t: number): RGB {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}

function blend(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H || a <= 0) return;
  const i = (y * W + x) * 4;
  const inv = 1 - a;
  buf[i] = Math.round(c[0] * a + buf[i] * inv);
  buf[i + 1] = Math.round(c[1] * a + buf[i + 1] * inv);
  buf[i + 2] = Math.round(c[2] * a + buf[i + 2] * inv);
}

function fillCircle(cx: number, cy: number, r: number, c: RGB, a = 1): void {
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(W - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(H - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - cx;
      const dy = y + 0.5 - cy;
      if (dx * dx + dy * dy <= r * r) blend(x, y, c, a);
    }
  }
}

function fillEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: RGB,
  a = 1,
): void {
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) blend(x, y, c, a);
    }
  }
}

// Soft elliptical shadow: alpha fades smoothly to zero at the edge.
function softEllipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  c: RGB,
  peak: number,
): void {
  const x0 = Math.max(0, Math.floor(cx - rx));
  const x1 = Math.min(W - 1, Math.ceil(cx + rx));
  const y0 = Math.max(0, Math.floor(cy - ry));
  const y1 = Math.min(H - 1, Math.ceil(cy + ry));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const d2 = dx * dx + dy * dy;
      if (d2 < 1) {
        const fall = 1 - d2;
        blend(x, y, c, peak * fall * fall);
      }
    }
  }
}

function inRoundRect(
  x: number,
  y: number,
  px: number,
  py: number,
  w: number,
  h: number,
  r: number,
): boolean {
  const cx = clamp(px, x + r, x + w - r);
  const cy = clamp(py, y + r, y + h - r);
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy <= r * r;
}

function fillRoundRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  c: RGB,
  a = 1,
): void {
  const x0 = Math.max(0, Math.floor(x));
  const x1 = Math.min(W - 1, Math.ceil(x + w));
  const y0 = Math.max(0, Math.floor(y));
  const y1 = Math.min(H - 1, Math.ceil(y + h));
  for (let py = y0; py <= y1; py++) {
    for (let px = x0; px <= x1; px++) {
      if (inRoundRect(x, y, px + 0.5, py + 0.5, w, h, r)) blend(px, py, c, a);
    }
  }
}

function outlineRoundRect(
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  c: RGB,
  ow: number,
): void {
  fillRoundRect(x - ow, y - ow, w + ow * 2, h + ow * 2, r + ow, c);
}

function outlineCircle(cx: number, cy: number, r: number, c: RGB, ow: number): void {
  fillCircle(cx, cy, r + ow, c);
}

// Thick polyline with round caps/joins, drawn as a chain of discs.
function strokePath(
  pts: [number, number][],
  width: number,
  c: RGB,
  a = 1,
): void {
  for (let s = 0; s < pts.length - 1; s++) {
    const [x1, y1] = pts[s];
    const [x2, y2] = pts[s + 1];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const steps = Math.max(2, Math.ceil(len / 4));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      fillCircle(lerp(x1, x2, t), lerp(y1, y2, t), width / 2, c, a);
    }
  }
}

function quad(p0: number, p1: number, p2: number, t: number): number {
  const u = 1 - t;
  return u * u * p0 + 2 * u * t * p1 + t * t * p2;
}

function quadPath(
  x0: number,
  y0: number,
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  steps = 24,
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push([quad(x0, cx, x1, t), quad(y0, cy, y1, t)]);
  }
  return pts;
}

// Even-odd scanline polygon fill.
function fillPolygon(pts: [number, number][], c: RGB, a = 1): void {
  let minY = H;
  let maxY = 0;
  for (const [, y] of pts) {
    minY = Math.min(minY, Math.floor(y));
    maxY = Math.max(maxY, Math.ceil(y));
  }
  for (let y = Math.max(0, minY); y <= Math.min(H - 1, maxY); y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const [x1, y1] = pts[i];
      const [x2, y2] = pts[(i + 1) % pts.length];
      if ((y1 <= y + 0.5 && y2 > y + 0.5) || (y2 <= y + 0.5 && y1 > y + 0.5)) {
        xs.push(x1 + ((y + 0.5 - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      for (let x = Math.max(0, Math.ceil(xs[k])); x <= Math.min(W - 1, xs[k + 1]); x++) {
        blend(x, y, c, a);
      }
    }
  }
}

function heart(cx: number, cy: number, s: number, c: RGB, a = 1): void {
  fillCircle(cx - s * 0.32, cy - s * 0.18, s * 0.36, c, a);
  fillCircle(cx + s * 0.32, cy - s * 0.18, s * 0.36, c, a);
  fillPolygon(
    [
      [cx - s * 0.62, cy - s * 0.05],
      [cx + s * 0.62, cy - s * 0.05],
      [cx, cy + s * 0.72],
    ],
    c,
    a,
  );
}

// Four-point sparkle.
function sparkle(cx: number, cy: number, s: number, c: RGB, a = 1): void {
  fillPolygon(
    [
      [cx, cy - s],
      [cx + s * 0.28, cy - s * 0.28],
      [cx + s, cy],
      [cx + s * 0.28, cy + s * 0.28],
      [cx, cy + s],
      [cx - s * 0.28, cy + s * 0.28],
      [cx - s, cy],
      [cx - s * 0.28, cy - s * 0.28],
    ],
    c,
    a,
  );
}

// ---------- background: warm radial glow, honey centre to terracotta edge ----------
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const dx = (x - 512) / 760;
    const dy = (y - 430) / 760;
    const d = Math.min(1, Math.sqrt(dx * dx + dy * dy));
    const c = d < 0.55 ? mix(HONEY, [238, 164, 108], d / 0.55) : mix([238, 164, 108], TERRA, (d - 0.55) / 0.45);
    const i = (y * W + x) * 4;
    buf[i] = c[0];
    buf[i + 1] = c[1];
    buf[i + 2] = c[2];
  }
}

// Soft top-left light.
softEllipse(330, 250, 420, 320, WHITE, 0.1);

// Sparkles in the empty corners.
sparkle(150, 170, 20, CREAM, 0.9);
sparkle(880, 150, 14, CREAM, 0.8);
sparkle(905, 830, 16, CREAM, 0.7);

// ---------- ground: woven mat + soft shadow ----------
fillEllipse(512, 872, 372, 74, [226, 158, 110]);
fillEllipse(512, 872, 372, 74, INK, 0.0);
softEllipse(512, 884, 330, 52, [120, 70, 45], 0.4);
fillEllipse(512, 866, 330, 58, [238, 178, 126]);
fillEllipse(512, 866, 330, 58, INK, 0.0);

// ---------- robot feet (stubby, tucked under the body) ----------
outlineRoundRect(384, 806, 108, 66, 30, INK, 9);
fillRoundRect(384, 806, 108, 66, 30, CREAM);
outlineRoundRect(532, 806, 108, 66, 30, INK, 9);
fillRoundRect(532, 806, 108, 66, 30, CREAM);

// ---------- robot body (capsule, warm cream) ----------
outlineRoundRect(336, 566, 352, 268, 110, INK, 10);
fillRoundRect(336, 566, 352, 268, 110, CREAM);
// Warm shading on the body's right side.
for (let y = 576; y < 824; y++) {
  for (let x = 560; x < 678; x++) {
    const dx = (x - 512) / 176;
    const dy = (y - 700) / 134;
    if (dx * dx + dy * dy <= 1 && inRoundRect(336, 566, x + 0.5, y + 0.5, 352, 268, 110)) {
      blend(x, y, TERRA, 0.16 * clamp((x - 560) / 110, 0, 1));
    }
  }
}
// Body shading is applied on the right side below; the chest stays clean
// so the mug reads clearly against it.

// ---------- ears (side caps with coral dots) ----------
outlineCircle(322, 400, 34, INK, 9);
fillCircle(322, 400, 34, CREAM);
fillCircle(322, 400, 12, CORAL);
outlineCircle(702, 400, 34, INK, 9);
fillCircle(702, 400, 34, CREAM);
fillCircle(702, 400, 12, CORAL);

// ---------- antenna: curved stem leaning right + glowing coral bulb ----------
softEllipse(600, 118, 60, 60, CORAL, 0.45);
strokePath(quadPath(528, 214, 560, 150, 592, 128), 16, INK);
strokePath(quadPath(528, 214, 560, 150, 592, 128), 9, TAUPE);
outlineCircle(598, 122, 26, INK, 8);
fillCircle(598, 122, 26, CORAL);
fillCircle(590, 114, 8, WHITE, 0.95);

// ---------- head: big dome ----------
outlineCircle(512, 392, 208, INK, 10);
fillCircle(512, 392, 208, CREAM);
// Soft cheek shading at the dome's lower right.
for (let y = 420; y < 590; y++) {
  for (let x = 560; x < 710; x++) {
    const dx = x - 512;
    const dy = y - 392;
    if (dx * dx + dy * dy <= 208 * 208) {
      blend(x, y, TERRA, 0.1 * clamp((x - 560) / 130, 0, 1));
    }
  }
}

// ---------- face visor (deep espresso screen) ----------
outlineRoundRect(344, 288, 336, 216, 72, INK, 8);
fillRoundRect(344, 288, 336, 216, 72, [43, 30, 24]);

// ---------- eyes: huge, glossy, gazing down at the cup ----------
function eye(cx: number, cy: number): void {
  fillEllipse(cx, cy, 54, 70, CREAM);
  fillEllipse(cx + 4, cy + 12, 26, 32, [43, 30, 24]);
  fillCircle(cx - 12, cy - 26, 13, WHITE);
  fillCircle(cx + 18, cy + 26, 6, WHITE, 0.95);
}
eye(438, 398);
eye(586, 398);

// ---------- cheek-squished smile, high between the eyes ----------
strokePath(quadPath(482, 452, 512, 486, 542, 452), 11, CREAM);

// ---------- warm coral blush under the outer eye corners ----------
fillEllipse(388, 478, 26, 13, CORAL, 0.85);
fillEllipse(636, 478, 26, 13, CORAL, 0.85);

// ---------- mug: oversized coral cup hugged at the chest ----------
// Handle first (ring): espresso outer, cream hole, mug body overlaps its left.
fillCircle(664, 716, 62, INK);
fillCircle(664, 716, 62, CORAL);
fillCircle(664, 716, 36, CREAM);
// Mug body.
outlineRoundRect(398, 636, 228, 178, 40, INK, 10);
fillRoundRect(398, 636, 228, 178, 40, CORAL);
// Coffee surface.
fillEllipse(512, 652, 96, 24, COFFEE);
fillEllipse(512, 652, 96, 24, INK, 0.0);
fillEllipse(496, 648, 40, 9, [122, 84, 56], 0.8);
// Warm highlight stripe on the mug.
fillRoundRect(420, 668, 22, 112, 11, [244, 138, 116], 0.9);
// Little cream heart on the mug front, clear of the gripping hands.
heart(512, 726, 26, CREAM, 0.95);

// ---------- arms wrapping around the mug (hugging the warmth) ----------
strokePath(quadPath(352, 640, 392, 700, 428, 748), 62, INK);
strokePath(quadPath(352, 640, 392, 700, 428, 748), 44, CREAM);
strokePath(quadPath(672, 640, 632, 700, 596, 748), 62, INK);
strokePath(quadPath(672, 640, 632, 700, 596, 748), 44, CREAM);
// Little hands gripping the mug.
outlineCircle(432, 752, 24, INK, 7);
fillCircle(432, 752, 24, CREAM);
outlineCircle(592, 752, 24, INK, 7);
fillCircle(592, 752, 24, CREAM);

// ---------- steam: smooth ribbons (filled tapering bands, no beads) ----------
function steamRibbon(x0: number, y0: number, y1: number, drift: number): void {
  const steps = 20;
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = lerp(y0, y1, t);
    const x = x0 + Math.sin(t * Math.PI * 1.6) * drift * (0.4 + t);
    const half = lerp(15, 8, t);
    left.push([x - half, y]);
    right.push([x + half, y]);
  }
  const poly: [number, number][] = [...left, ...right.reverse()];
  fillPolygon(poly, [255, 250, 240], 0.32);
  const core: [number, number][] = [];
  const coreR: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = lerp(y0, y1, t);
    const x = x0 + Math.sin(t * Math.PI * 1.6) * drift * (0.4 + t);
    const half = lerp(6, 3, t);
    core.push([x - half, y]);
    coreR.push([x + half, y]);
  }
  fillPolygon([...core, ...coreR.reverse()], [255, 255, 255], 0.3);
}
steamRibbon(468, 634, 566, 14);
steamRibbon(556, 634, 566, -14);
steamRibbon(748, 620, 330, 24);
// Tiny coral heart floating in the steam.
heart(742, 300, 26, CORAL, 0.95);

// ---------- PNG encode (RGBA, filter 0, zlib level 9) ----------
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const crcBytes = new Uint8Array(4 + data.length);
  for (let i = 0; i < 4; i++) crcBytes[i] = type.charCodeAt(i);
  crcBytes.set(data, 4);
  dv.setUint32(8 + data.length, crc32(crcBytes));
  return out;
}

const raw = new Uint8Array(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0;
  raw.set(buf.subarray(y * W * 4, (y + 1) * W * 4), y * (1 + W * 4) + 1);
}
const ihdr = new Uint8Array(13);
const ihdrView = new DataView(ihdr.buffer);
ihdrView.setUint32(0, W);
ihdrView.setUint32(4, H);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  Buffer.from(chunk("IHDR", ihdr)),
  Buffer.from(chunk("IDAT", deflateSync(raw, { level: 9 }))),
  Buffer.from(chunk("IEND", new Uint8Array(0))),
]);

const outDir = resolve(process.env.MAKEFUN_OUTPUT_DIR || "/output");
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "entry.png");
writeFileSync(outPath, png);
const hash = createHash("sha256").update(png).digest("hex");
console.log(`wrote ${outPath} ${png.length} bytes sha256=${hash}`);
if (png.length > 1048576) throw new Error("entry.png exceeds 1 MiB");
