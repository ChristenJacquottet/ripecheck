/**
 * Writes synthetic media for browser tests and README screenshots (gitignored output in
 * e2e/.generated/). Chromium plays the .y4m files as a fake webcam via
 * --use-file-for-fake-video-capture. Everything here is procedurally drawn — solid colours
 * and an avocado-like *illustration* — so it exercises software, never ripeness.
 *   npm run fixtures:camera
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { png } from './png.ts';

type Rgb = [number, number, number];
const outDir = new URL('../e2e/.generated/', import.meta.url);

/** Procedural illustration: a stylised fruit on a table. Not a photo, not training data. */
function illustration(width: number, height: number): Uint8Array {
  const px = new Uint8Array(width * height * 3);
  const cx = width / 2;
  const cy = height / 2 + height * 0.03;
  const rx = Math.min(width, height) * 0.27;
  const ry = rx * 1.3;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t = y / height;
      let c: Rgb = [236 - 30 * t, 228 - 34 * t, 208 - 40 * t]; // warm backdrop
      // soft shadow
      const sx = (x - cx - rx * 0.12) / (rx * 1.05);
      const sy = (y - cy - ry * 0.9) / (ry * 0.22);
      if (sx * sx + sy * sy < 1) c = c.map((v) => v * 0.82) as Rgb;
      // pear-ish body: ellipse narrowing towards the top
      const ny = (y - cy) / ry;
      const widthAt = rx * (0.78 + 0.22 * Math.min(1, Math.max(-1, ny + 0.2)));
      const nx = (x - cx) / widthAt;
      const d = nx * nx + ny * ny;
      if (d < 1) {
        const shade = 0.75 + 0.25 * (1 - Math.min(1, Math.hypot(nx + 0.35, ny + 0.35)));
        const speckle = ((x * 13 + y * 7) % 17) / 17 - 0.5;
        c = [(38 + 10 * speckle) * shade, (78 + 14 * speckle) * shade, (34 + 6 * speckle) * shade];
        if (Math.hypot(nx + 0.35, ny + 0.45) < 0.18) c = c.map((v) => v + 40) as Rgb; // highlight
      }
      // stem
      if (Math.abs(x - cx) < rx * 0.05 && y < cy - ry * 0.93 && y > cy - ry * 1.08) c = [92, 64, 40];
      px.set(c.map((v) => Math.round(Math.min(255, Math.max(0, v)))), (y * width + x) * 3);
    }
  }
  return px;
}

function solid(width: number, height: number, rgb: Rgb): Uint8Array {
  const px = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) px.set(rgb, i * 3);
  return px;
}

/** BT.601 limited-range RGB → I420 Y4M (what Chromium's fake capture expects). */
function y4m(width: number, height: number, rgb: Uint8Array, frames = 10): Buffer {
  const Y = Buffer.alloc(width * height);
  const U = Buffer.alloc((width / 2) * (height / 2));
  const V = Buffer.alloc((width / 2) * (height / 2));
  const clamp = (v: number) => Math.round(Math.min(255, Math.max(0, v)));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      Y[y * width + x] = clamp(16 + 0.257 * rgb[i]! + 0.504 * rgb[i + 1]! + 0.098 * rgb[i + 2]!);
    }
  }
  for (let y = 0; y < height / 2; y++) {
    for (let x = 0; x < width / 2; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) {
        const i = ((2 * y + dy) * width + 2 * x + dx) * 3;
        r += rgb[i]!;
        g += rgb[i + 1]!;
        b += rgb[i + 2]!;
      }
      [r, g, b] = [r / 4, g / 4, b / 4];
      U[y * (width / 2) + x] = clamp(128 - 0.148 * r - 0.291 * g + 0.439 * b);
      V[y * (width / 2) + x] = clamp(128 + 0.439 * r - 0.368 * g - 0.071 * b);
    }
  }
  const frame = Buffer.concat([Buffer.from('FRAME\n'), Y, U, V]);
  return Buffer.concat([Buffer.from(`YUV4MPEG2 W${width} H${height} F30:1 Ip A1:1 C420jpeg\n`), ...Array.from({ length: frames }, () => frame)]);
}

mkdirSync(outDir, { recursive: true });
const write = (name: string, data: Buffer) => {
  writeFileSync(new URL(name, outDir), data);
  console.log(`wrote e2e/.generated/${name}`);
};
write('green-scene.y4m', y4m(640, 480, solid(640, 480, [60, 150, 60])));
write('illustration.y4m', y4m(480, 640, illustration(480, 640)));
write('illustration.png', png(900, 1200, illustration(900, 1200)));
