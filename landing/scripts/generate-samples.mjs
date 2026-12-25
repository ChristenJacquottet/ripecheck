/**
 * Generates deterministic procedural avocado illustrations into public/samples/
 * using the exact arithmetic from web/src/samples/procedural.ts and web/scripts/png.ts.
 * These are computer-drawn illustrations, not photos and not evaluation data.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const SAMPLES = [
  {
    id: "ripe",
    skin: { green: [70, 88, 42], dark: [50, 33, 38], mottle: 0.86, gloss: 0.24, bump: 1, wrinkle: 0 },
    scene: { cx: 0.5, cy: 0.5, scale: 0.6, tilt: [1, -0.05], exposure: 1, cast: [1, 1, 1], noise: 0.012, seed: 37 },
  },
  {
    id: "dim-off-centre",
    skin: { green: [70, 88, 42], dark: [50, 33, 38], mottle: 0.8, gloss: 0.24, bump: 1, wrinkle: 0 },
    scene: { cx: 0.76, cy: 0.7, scale: 0.46, tilt: [1, 0.3], exposure: 0.24, cast: [1.18, 0.96, 0.66], noise: 0.03, seed: 53 },
  },
];

function hash(ix, iy, seed) {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy, seed);
  const b = hash(ix + 1, iy, seed);
  const c = hash(ix, iy + 1, seed);
  const d = hash(ix + 1, iy + 1, seed);
  const top = a + (b - a) * sx;
  return top + (c + (d - c) * sx - top) * sy;
}

function fbm(x, y, seed) {
  const x2 = 0.8 * x - 0.6 * y;
  const y2 = 0.6 * x + 0.8 * y;
  const x3 = 0.8 * x2 - 0.6 * y2;
  const y3 = 0.6 * x2 + 0.8 * y2;
  return (
    (valueNoise(x, y, seed) * 4 +
      valueNoise(x2 * 2.03, y2 * 2.03, seed + 1) * 2 +
      valueNoise(x3 * 4.11, y3 * 4.11, seed + 2)) /
    7
  );
}

function pebble(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let best = 9;
  let bx = 0;
  let by = 0;
  for (let oy = -1; oy <= 1; oy++) {
    for (let ox = -1; ox <= 1; ox++) {
      const cx = ix + ox;
      const cy = iy + oy;
      const dx = x - (cx + 0.15 + 0.7 * hash(cx, cy, seed));
      const dy = y - (cy + 0.15 + 0.7 * hash(cx, cy, seed + 101));
      const d2 = dx * dx + dy * dy;
      if (d2 < best) {
        best = d2;
        bx = dx;
        by = dy;
      }
    }
  }
  const r2 = 0.42;
  if (best >= r2) return [0, 0, 0];
  return [1 - best / r2, (-2 * bx) / r2, (-2 * by) / r2];
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0, e1, v) => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

function fruitDistance(x, y) {
  const d1 = Math.sqrt(x * x + (y - 0.17) * (y - 0.17)) - 0.42;
  const d2 = Math.sqrt(x * x + (y + 0.28) * (y + 0.28)) - 0.27;
  const k = 0.18;
  const h = clamp01(0.5 + (0.5 * (d2 - d1)) / k);
  return d2 + (d1 - d2) * h - k * h * (1 - h);
}

function normalize3(x, y, z) {
  const n = Math.sqrt(x * x + y * y + z * z);
  return [x / n, y / n, z / n];
}

const LIGHT = normalize3(-0.45, -0.6, 0.66);
const HALF = normalize3(LIGHT[0], LIGHT[1], LIGHT[2] + 1);

function renderSample(spec, width, height) {
  const { skin, scene } = spec;
  const out = new Uint8ClampedArray(width * height * 4);
  const R = Math.min(width, height) * scene.scale;
  const cx = width * scene.cx;
  const cy = height * scene.cy;
  const tl = Math.sqrt(scene.tilt[0] * scene.tilt[0] + scene.tilt[1] * scene.tilt[1]);
  const cos = scene.tilt[0] / tl;
  const sin = scene.tilt[1] / tl;
  const detail = clamp01((R - 30) / 170);
  const eps = 0.002;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      const v = (py + 0.5) / height;
      const u = (px + 0.5) / width;
      const linen = (valueNoise(px * 0.35, py * 0.05, scene.seed + 90) - 0.5) * 6;
      const vignette = 1 - 0.18 * ((u - 0.5) * (u - 0.5) + (v - 0.45) * (v - 0.45)) * 4;
      let r = (238 - 26 * v + linen) * vignette;
      let g = (231 - 30 * v + linen) * vignette;
      let b = (216 - 36 * v + linen * 0.8) * vignette;

      const dx = (px + 0.5 - cx) / R;
      const dy = (py + 0.5 - cy) / R;
      const x = dx * cos + dy * sin;
      const y = -dx * sin + dy * cos;

      const sx = (x - 0.05) / 0.48;
      const sy = (y - 0.6) / 0.11;
      const shadow = 1 - 0.38 * (1 - smooth(0.2, 1, sx * sx + sy * sy));
      r *= shadow;
      g *= shadow;
      b *= shadow;

      const d = fruitDistance(x, y);
      const coverage = clamp01(0.5 - d * R);
      if (coverage > 0) {
        let gx = fruitDistance(x + eps, y) - fruitDistance(x - eps, y);
        let gy = fruitDistance(x, y + eps) - fruitDistance(x, y - eps);
        const gl = Math.sqrt(gx * gx + gy * gy) || 1;
        gx /= gl;
        gy /= gl;
        const s = clamp01(1 + d / 0.38);
        let nx = gx * s;
        let ny = gy * s;
        let nz = Math.sqrt(Math.max(0, 1 - s * s));

        const f = 31;
        const [pebbleHeight, pgx, pgy] = pebble((0.8 * x - 0.6 * y) * f, (0.6 * x + 0.8 * y) * f, scene.seed);
        const bumpK = 0.24 * skin.bump * detail;
        nx -= (0.8 * pgx + 0.6 * pgy) * bumpK;
        ny -= (-0.6 * pgx + 0.8 * pgy) * bumpK;
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx /= nl;
        ny /= nl;
        nz /= nl;

        const m = fbm(x * 4.6 + 7, y * 4.6 + 3, scene.seed + 11) * 0.75 + fbm(x * 11 + 2, y * 11 + 5, scene.seed + 13) * 0.25;
        const darkShare = skin.mottle >= 1 ? 1 : smooth(1.02 - skin.mottle * 1.1 - 0.05, 1.02 - skin.mottle * 1.1 + 0.05, m);
        const speck = (pebbleHeight - 0.35) * 0.2 * detail;
        let fr = skin.green[0] + (skin.dark[0] - skin.green[0]) * darkShare;
        let fg = skin.green[1] + (skin.dark[1] - skin.green[1]) * darkShare;
        let fb = skin.green[2] + (skin.dark[2] - skin.green[2]) * darkShare;

        const sdx = x;
        const sdy = y + 0.53;
        if (sdx * sdx + sdy * sdy < 0.045 * 0.045) {
          fr = 104;
          fg = 78;
          fb = 50;
        }

        const lambert = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
        const light = (0.34 + 0.8 * lambert) * (1 + speck);
        const h1 = Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]);
        const h2 = h1 * h1;
        const h4 = h2 * h2;
        const h8 = h4 * h4;
        const h16 = h8 * h8;
        const spec = skin.gloss * h16 * h16 * 230;
        fr = fr * light + spec;
        fg = fg * light + spec;
        fb = fb * light + spec;

        r += (fr - r) * coverage;
        g += (fg - g) * coverage;
        b += (fb - b) * coverage;
      }

      const grain = (hash(px, py, scene.seed + 7) - 0.5) * 2 * scene.noise * 255;
      const i = (py * width + px) * 4;
      out[i] = Math.round(r * scene.exposure * scene.cast[0] + grain);
      out[i + 1] = Math.round(g * scene.exposure * scene.cast[1] + grain);
      out[i + 2] = Math.round(b * scene.exposure * scene.cast[2] + grain);
      out[i + 3] = 255;
    }
  }
  return out;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(body));
  return Buffer.concat([len, body, c]);
}

function encodePng(width, height, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function cropCenterSquare(pixels, width, height, frac, outSize) {
  const side = Math.round(Math.min(width, height) * frac);
  const x0 = Math.floor((width - side) / 2);
  const y0 = Math.floor((height - side) / 2);
  const out = new Uint8ClampedArray(outSize * outSize * 4);
  for (let y = 0; y < outSize; y++) {
    const sy = y0 + Math.floor(((y + 0.5) / outSize) * side);
    for (let x = 0; x < outSize; x++) {
      const sx = x0 + Math.floor(((x + 0.5) / outSize) * side);
      const si = (sy * width + sx) * 4;
      const di = (y * outSize + x) * 4;
      out[di] = pixels[si];
      out[di + 1] = pixels[si + 1];
      out[di + 2] = pixels[si + 2];
      out[di + 3] = 255;
    }
  }
  return out;
}

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, "../public/samples");
mkdirSync(outDir, { recursive: true });

for (const spec of SAMPLES) {
  const w = 480;
  const h = 640;
  const pixels = renderSample(spec, w, h);
  writeFileSync(resolve(outDir, `${spec.id}.png`), encodePng(w, h, pixels));
  console.log(`wrote ${spec.id}.png (${w}x${h})`);
  if (spec.id === "ripe") {
    const cropped = cropCenterSquare(pixels, w, h, 0.8, 224);
    writeFileSync(resolve(outDir, "ripe-crop-224.png"), encodePng(224, 224, cropped));
    console.log("wrote ripe-crop-224.png (224x224)");
  }
}
