import { describe, expect, it } from 'vitest';
import { encodeQr, formatInfoBits, qrSvgPath, type QrMatrix } from './qrCode';

// Independent GF(256) syndrome check and round-trip ISO/IEC 18004 decoder to prove generated
// QR codes are genuinely scannable, not decorative grids.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255]!;
}

function gfMul(a: number, b: number): number {
  return a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsSyndromeZero(codeword: Uint8Array, ecCount: number): boolean {
  for (let i = 0; i < ecCount; i++) {
    const root = GF_EXP[i]!;
    let acc = 0;
    for (let j = 0; j < codeword.length; j++) acc = gfMul(acc, root) ^ codeword[j]!;
    if (acc !== 0) return false;
  }
  return true;
}

const ALIGN: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
};

const BLOCKS_M: Record<number, { ec: number; blocks: [number, number][] }> = {
  1: { ec: 10, blocks: [[1, 16]] },
  2: { ec: 16, blocks: [[1, 28]] },
  3: { ec: 26, blocks: [[1, 44]] },
  4: { ec: 18, blocks: [[2, 32]] },
  5: { ec: 24, blocks: [[2, 43]] },
  6: { ec: 16, blocks: [[4, 27]] },
  7: { ec: 18, blocks: [[4, 31]] },
  8: { ec: 22, blocks: [[2, 38], [2, 39]] },
};

function maskBit(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0: return ((r + c) & 1) === 0;
    case 1: return (r & 1) === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return ((Math.floor(r / 2) + Math.floor(c / 3)) & 1) === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return ((((r * c) % 2) + ((r * c) % 3)) & 1) === 0;
    default: return ((((r + c) % 2) + ((r * c) % 3)) & 1) === 0;
  }
}

function decodeQrMatrix(qr: QrMatrix): string {
  const n = qr.size;
  const get = (r: number, c: number) => qr.modules[r * n + c]!;

  // Read both copies of format info and verify they match an EC-M code.
  const coords1: [number, number][] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  let fmt1 = 0;
  for (const [r, c] of coords1) fmt1 = (fmt1 << 1) | get(r, c);
  let fmt2 = 0;
  for (let i = 0; i < 7; i++) fmt2 = (fmt2 << 1) | get(n - 1 - i, 8);
  for (let i = 0; i < 8; i++) fmt2 = (fmt2 << 1) | get(8, n - 8 + i);
  expect(fmt1).toBe(fmt2);

  const unmaskedFmt = fmt1 ^ 0x5412;
  const ecLevel = (unmaskedFmt >>> 13) & 3;
  const mask = (unmaskedFmt >>> 10) & 7;
  expect(ecLevel).toBe(0b00); // Level M
  expect(fmt1).toBe(formatInfoBits(mask));

  // Mark function modules to skip while reading zig-zag bitstream.
  const fn = new Uint8Array(n * n);
  const markRect = (r0: number, c0: number, r1: number, c1: number) => {
    for (let r = Math.max(0, r0); r <= Math.min(n - 1, r1); r++) {
      for (let c = Math.max(0, c0); c <= Math.min(n - 1, c1); c++) fn[r * n + c] = 1;
    }
  };
  markRect(0, 0, 8, 8);
  markRect(0, n - 8, 8, n - 1);
  markRect(n - 8, 0, n - 1, 8);
  for (let i = 0; i < n; i++) {
    fn[6 * n + i] = 1;
    fn[i * n + 6] = 1;
  }
  for (const ar of ALIGN[qr.version]!) {
    for (const ac of ALIGN[qr.version]!) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) continue;
      markRect(ar - 2, ac - 2, ar + 2, ac + 2);
    }
  }
  if (qr.version >= 7) {
    markRect(0, n - 11, 5, n - 9);
    markRect(n - 11, 0, n - 9, 5);
  }

  // Extract raw bits and unmask.
  const bits: number[] = [];
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc;
        if (fn[r * n + c]) continue;
        bits.push(get(r, c) ^ (maskBit(mask, r, c) ? 1 : 0));
      }
    }
    upward = !upward;
  }

  const info = BLOCKS_M[qr.version]!;
  const blockSpecs: number[] = [];
  for (const [count, cw] of info.blocks) for (let i = 0; i < count; i++) blockSpecs.push(cw);
  const totalCw = blockSpecs.reduce((a, b) => a + b + info.ec, 0);
  const allCw = new Uint8Array(totalCw);
  for (let i = 0; i < totalCw; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b]!;
    allCw[i] = v;
  }

  // De-interleave data and EC blocks, verifying every RS syndrome is zero.
  const dataBlocks = blockSpecs.map((len) => new Uint8Array(len));
  const ecBlocks = blockSpecs.map(() => new Uint8Array(info.ec));
  const maxData = Math.max(...blockSpecs);
  let pos = 0;
  for (let i = 0; i < maxData; i++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (i < dataBlocks[b]!.length) dataBlocks[b]![i] = allCw[pos++]!;
    }
  }
  for (let i = 0; i < info.ec; i++) {
    for (let b = 0; b < ecBlocks.length; b++) ecBlocks[b]![i] = allCw[pos++]!;
  }
  for (let b = 0; b < dataBlocks.length; b++) {
    const full = new Uint8Array(dataBlocks[b]!.length + info.ec);
    full.set(dataBlocks[b]!, 0);
    full.set(ecBlocks[b]!, dataBlocks[b]!.length);
    expect(rsSyndromeZero(full, info.ec), `RS block ${b} syndrome`).toBe(true);
  }

  // Concatenate data bits and parse Byte mode payload.
  const dataBits: number[] = [];
  for (const block of dataBlocks) {
    for (const byte of block) for (let b = 7; b >= 0; b--) dataBits.push((byte >>> b) & 1);
  }
  let p = 0;
  const read = (k: number) => {
    let v = 0;
    for (let i = 0; i < k; i++) v = (v << 1) | dataBits[p++]!;
    return v;
  };
  expect(read(4)).toBe(0b0100); // Byte mode
  const len = read(8);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = read(8);
  return new TextDecoder().decode(out);
}

describe('QR code encoder (ISO/IEC 18004)', () => {
  it('produces valid ISO Table C.1 format bits for Level M', () => {
    expect(formatInfoBits(0)).toBe(0x5412);
    expect(formatInfoBits(1)).toBe(0x5125);
  });

  it('round-trips URLs across Versions 1 through 8 with zero Reed-Solomon errors', () => {
    const cases = [
      'https://a.io/', // V1 (13 bytes)
      'https://ripecheck.app/', // V2 (22 bytes)
      'https://ripecheck-ashy.vercel.app/', // V3 (34 bytes — production scanner origin)
      'https://ripecheck-ashy.vercel.app/?desktop=0&from=handoff', // V4 (57 bytes, 2 blocks)
      'https://ripecheck-ashy.vercel.app/' + 'a'.repeat(45), // V5 (79 bytes)
      'https://ripecheck-ashy.vercel.app/' + 'b'.repeat(65), // V6 (99 bytes, 4 blocks)
      'https://ripecheck-ashy.vercel.app/' + 'c'.repeat(80), // V7 (114 bytes, version info)
      'https://ripecheck-ashy.vercel.app/' + 'd'.repeat(110), // V8 (144 bytes, mixed block lengths)
    ];
    for (const url of cases) {
      const qr = encodeQr(url);
      expect(qr.modules[4 * qr.version + 9 === qr.size ? 0 : (4 * qr.version + 9) * qr.size + 8]).toBe(1);
      expect(decodeQrMatrix(qr)).toBe(url);
      const path = qrSvgPath(qr, 4);
      expect(path.startsWith('M')).toBe(true);
    }
  });

  it('throws on payloads exceeding Version 8 Level M capacity', () => {
    expect(() => encodeQr('x'.repeat(200))).toThrow(RangeError);
  });
});
