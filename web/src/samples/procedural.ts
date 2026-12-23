/**
 * Procedurally drawn Hass avocado sample images for the "Try a sample" gallery.
 *
 * These are computer-generated ILLUSTRATIONS, drawn pixel by pixel from the numbers below.
 * They are not photos, contain no third-party material, and are not training or evaluation
 * data: they exist so a visitor without an avocado (or a camera) can watch RipeCheck's real
 * on-device pipeline run. Each sample's `drawnAs` is what the drawing was made to depict,
 * never a prediction.
 *
 * Deterministic everywhere: only +, −, ×, ÷, sqrt, floor and 32-bit integer hashing are
 * used (no Math.random, sin, exp or pow), so every JavaScript engine draws the same bytes.
 */

export type SampleId = 'firm' | 'breaking' | 'ripe' | 'overripe' | 'dim-off-centre';
type Rgb = readonly [number, number, number];

export interface SampleSpec {
  id: SampleId;
  /** Short gallery label. */
  title: string;
  /** What the illustration was drawn to depict: the drawing's label, not a prediction. */
  drawnAs: string;
  /** One-line description shown under the gallery thumbnail's accessible name. */
  hint: string;
  skin: {
    /** Unripe green and ripe purple-black skin colours (sRGB). */
    green: Rgb;
    dark: Rgb;
    /** Share of the skin covered by dark patches, 0–1. */
    mottle: number;
    /** Specular highlight strength (fresh fruit is glossy, old fruit dull). */
    gloss: number;
    /** Pebbly-skin bump strength. */
    bump: number;
    /** Wrinkling and a soft dent (overripe). */
    wrinkle: number;
  };
  scene: {
    /** Fruit centre as a share of width/height, and size as a share of the short side. */
    cx: number;
    cy: number;
    scale: number;
    /** Rotation as an (unnormalised) direction vector, to avoid trigonometry. */
    tilt: readonly [number, number];
    /** Overall exposure and per-channel colour cast (1 = neutral daylight). */
    exposure: number;
    cast: Rgb;
    /** Sensor noise amplitude, 0–1 of full scale. */
    noise: number;
    seed: number;
  };
}

/** Portrait, like a phone photo. The app's default crop is the centred 80% square. */
export const SAMPLE_SIZE = { width: 600, height: 800 } as const;

export const SAMPLES: readonly SampleSpec[] = [
  {
    id: 'firm',
    title: 'Firm',
    drawnAs: 'Firm, stage 1 of 4 (unripe)',
    hint: 'Bright green and glossy',
    skin: { green: [86, 136, 50], dark: [56, 92, 36], mottle: 0.04, gloss: 0.55, bump: 1, wrinkle: 0 },
    scene: { cx: 0.5, cy: 0.5, scale: 0.6, tilt: [1, -0.12], exposure: 1, cast: [1, 1, 1], noise: 0.012, seed: 11 },
  },
  {
    id: 'breaking',
    title: 'Breaking',
    drawnAs: 'Breaking, stage 2 of 4 (almost ready)',
    hint: 'Green with dark patches',
    skin: { green: [80, 122, 46], dark: [66, 44, 50], mottle: 0.45, gloss: 0.4, bump: 1, wrinkle: 0 },
    scene: { cx: 0.5, cy: 0.5, scale: 0.6, tilt: [1, 0.1], exposure: 1, cast: [1, 1, 1], noise: 0.012, seed: 23 },
  },
  {
    id: 'ripe',
    title: 'Ripe',
    drawnAs: 'Ripe, stage 3 of 4 (ready to eat)',
    hint: 'Dark purple, a little gloss',
    skin: { green: [70, 88, 42], dark: [50, 33, 38], mottle: 0.86, gloss: 0.24, bump: 1, wrinkle: 0 },
    scene: { cx: 0.5, cy: 0.5, scale: 0.6, tilt: [1, -0.05], exposure: 1, cast: [1, 1, 1], noise: 0.012, seed: 37 },
  },
  {
    id: 'overripe',
    title: 'Overripe',
    drawnAs: 'Overripe, stage 4 of 4 (past its best)',
    hint: 'Near black, dull and wrinkled',
    skin: { green: [46, 38, 32], dark: [30, 23, 25], mottle: 1, gloss: 0.05, bump: 0.8, wrinkle: 1 },
    scene: { cx: 0.5, cy: 0.5, scale: 0.6, tilt: [1, 0.14], exposure: 1, cast: [1, 1, 1], noise: 0.012, seed: 41 },
  },
  {
    id: 'dim-off-centre',
    title: 'Dim & off-centre',
    drawnAs: 'Ripe, stage 3 of 4, in a badly lit, badly framed photo',
    hint: 'Too dark, fruit outside the square',
    skin: { green: [70, 88, 42], dark: [50, 33, 38], mottle: 0.8, gloss: 0.24, bump: 1, wrinkle: 0 },
    scene: { cx: 0.76, cy: 0.7, scale: 0.46, tilt: [1, 0.3], exposure: 0.24, cast: [1.18, 0.96, 0.66], noise: 0.03, seed: 53 },
  },
];

export const SAMPLE_BY_ID: Readonly<Record<SampleId, SampleSpec>> = Object.fromEntries(SAMPLES.map((s) => [s.id, s])) as Record<SampleId, SampleSpec>;

export function isSampleId(value: unknown): value is SampleId {
  return typeof value === 'string' && Object.hasOwn(SAMPLE_BY_ID, value);
}

// ---- deterministic noise ---------------------------------------------------------------

function hash(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix | 0, 0x27d4eb2d) ^ Math.imul(iy | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed: number): number {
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

function fbm(x: number, y: number, seed: number): number {
  // Each octave is rotated (by an exact 3-4-5 rotation) so lattice artefacts do not line up.
  const x2 = 0.8 * x - 0.6 * y;
  const y2 = 0.6 * x + 0.8 * y;
  const x3 = 0.8 * x2 - 0.6 * y2;
  const y3 = 0.6 * x2 + 0.8 * y2;
  return (valueNoise(x, y, seed) * 4 + valueNoise(x2 * 2.03, y2 * 2.03, seed + 1) * 2 + valueNoise(x3 * 4.11, y3 * 4.11, seed + 2)) / 7;
}

/**
 * Pebbly skin: a dome around the nearest jittered point of a cell grid (a Worley-style
 * pattern). Returns the dome height 0–1 and its gradient, in grid units.
 */
function pebble(x: number, y: number, seed: number): [number, number, number] {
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

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0: number, e1: number, v: number) => {
  const t = clamp01((v - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

// ---- shape -----------------------------------------------------------------------------

/** Signed distance (in fruit radii) to a pear-shaped outline: two circles, smoothly joined. */
function fruitDistance(x: number, y: number): number {
  const d1 = Math.sqrt(x * x + (y - 0.17) * (y - 0.17)) - 0.42;
  const d2 = Math.sqrt(x * x + (y + 0.28) * (y + 0.28)) - 0.27;
  const k = 0.18;
  const h = clamp01(0.5 + (0.5 * (d2 - d1)) / k);
  return d2 + (d1 - d2) * h - k * h * (1 - h);
}

// Light from the upper left, slightly towards the viewer (unit vectors).
const LIGHT = normalize3(-0.45, -0.6, 0.66);
const HALF = normalize3(LIGHT[0], LIGHT[1], LIGHT[2] + 1);

function normalize3(x: number, y: number, z: number): [number, number, number] {
  const n = Math.sqrt(x * x + y * y + z * z);
  return [x / n, y / n, z / n];
}

/**
 * Draws `spec` at `width × height` and returns tightly packed RGBA bytes (alpha 255).
 * The fruit scales with the short side, so a thumbnail is the same picture, smaller.
 */
export function renderSample(spec: SampleSpec, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const { skin, scene } = spec;
  const out = new Uint8ClampedArray(width * height * 4);
  const R = Math.min(width, height) * scene.scale;
  const cx = width * scene.cx;
  const cy = height * scene.cy;
  const tl = Math.sqrt(scene.tilt[0] * scene.tilt[0] + scene.tilt[1] * scene.tilt[1]);
  const cos = scene.tilt[0] / tl;
  const sin = scene.tilt[1] / tl;
  // Fine texture fades out in small renders instead of aliasing into noise.
  const detail = clamp01((R - 30) / 170);
  const eps = 0.002;

  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      // Backdrop: a warm kitchen counter with a faint linen texture and a soft vignette.
      const v = (py + 0.5) / height;
      const u = (px + 0.5) / width;
      const linen = (valueNoise(px * 0.35, py * 0.05, scene.seed + 90) - 0.5) * 6;
      const vignette = 1 - 0.18 * ((u - 0.5) * (u - 0.5) + (v - 0.45) * (v - 0.45)) * 4;
      let r = (238 - 26 * v + linen) * vignette;
      let g = (231 - 30 * v + linen) * vignette;
      let b = (216 - 36 * v + linen * 0.8) * vignette;

      // Fruit-local coordinates, in fruit radii, rotated by the tilt.
      const dx = (px + 0.5 - cx) / R;
      const dy = (py + 0.5 - cy) / R;
      const x = dx * cos + dy * sin;
      const y = -dx * sin + dy * cos;

      // Contact shadow on the counter.
      const sx = (x - 0.05) / 0.48;
      const sy = (y - 0.6) / 0.11;
      const shadow = 1 - 0.38 * (1 - smooth(0.2, 1, sx * sx + sy * sy));
      r *= shadow;
      g *= shadow;
      b *= shadow;

      const d = fruitDistance(x, y);
      const coverage = clamp01(0.5 - d * R);
      if (coverage > 0) {
        // Outward gradient of the outline → a rounded, sphere-like surface normal.
        let gx = fruitDistance(x + eps, y) - fruitDistance(x - eps, y);
        let gy = fruitDistance(x, y + eps) - fruitDistance(x, y - eps);
        const gl = Math.sqrt(gx * gx + gy * gy) || 1;
        gx /= gl;
        gy /= gl;
        const s = clamp01(1 + d / 0.38);
        let nx = gx * s;
        let ny = gy * s;
        let nz = Math.sqrt(Math.max(0, 1 - s * s));

        // Pebbly Hass skin: small domes tilt the normal; overripe fruit also wrinkles.
        const f = 31;
        const [pebbleHeight, pgx, pgy] = pebble((0.8 * x - 0.6 * y) * f, (0.6 * x + 0.8 * y) * f, scene.seed);
        const bumpK = 0.24 * skin.bump * detail;
        // Rotate the gradient back into fruit coordinates.
        nx -= (0.8 * pgx + 0.6 * pgy) * bumpK;
        ny -= (-0.6 * pgx + 0.8 * pgy) * bumpK;
        let crease = 0;
        if (skin.wrinkle > 0) {
          const ridge = 1 - Math.abs(2 * valueNoise(x * 5 + y * 2, y * 9, scene.seed + 5) - 1);
          crease = skin.wrinkle * detail * ridge * ridge * ridge * 0.35;
          const ddx = (x - 0.12) / 0.2;
          const ddy = (y - 0.12) / 0.17;
          crease += skin.wrinkle * 0.3 * (1 - smooth(0.2, 1, ddx * ddx + ddy * ddy));
        }
        const nl = Math.sqrt(nx * nx + ny * ny + nz * nz);
        nx /= nl;
        ny /= nl;
        nz /= nl;

        // Colour: green skin with dark patches, more of them as the fruit ripens.
        const m = fbm(x * 4.6 + 7, y * 4.6 + 3, scene.seed + 11) * 0.75 + fbm(x * 11 + 2, y * 11 + 5, scene.seed + 13) * 0.25;
        const darkShare = skin.mottle >= 1 ? 1 : smooth(1.02 - skin.mottle * 1.1 - 0.05, 1.02 - skin.mottle * 1.1 + 0.05, m);
        const speck = (pebbleHeight - 0.35) * 0.2 * detail;
        let fr = skin.green[0] + (skin.dark[0] - skin.green[0]) * darkShare;
        let fg = skin.green[1] + (skin.dark[1] - skin.green[1]) * darkShare;
        let fb = skin.green[2] + (skin.dark[2] - skin.green[2]) * darkShare;

        // Stem cap at the top of the neck.
        const sdx = x;
        const sdy = y + 0.53;
        if (sdx * sdx + sdy * sdy < 0.045 * 0.045) {
          fr = 104;
          fg = 78;
          fb = 50;
        }

        const lambert = Math.max(0, nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
        const light = (0.34 + 0.8 * lambert) * (1 + speck) * (1 - crease);
        const h1 = Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]);
        const h2 = h1 * h1;
        const h4 = h2 * h2;
        const h8 = h4 * h4;
        const h16 = h8 * h8;
        const spec = skin.gloss * h16 * h16 * 230 * (1 - crease);
        fr = fr * light + spec;
        fg = fg * light + spec;
        fb = fb * light + spec;

        r += (fr - r) * coverage;
        g += (fg - g) * coverage;
        b += (fb - b) * coverage;
      }

      // Camera: exposure, white-balance cast and sensor noise.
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
