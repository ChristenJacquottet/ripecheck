/**
 * Minimal, zero-dependency ISO/IEC 18004 QR Code encoder (Byte mode, Error Correction
 * Level M, Versions 1–8, supporting up to 152 UTF-8 bytes) rendered as crisp inline SVG.
 * Deterministic, offline, and CSP-safe (no inline styles, no remote fetches).
 */

interface VersionSpec {
  readonly version: number;
  readonly size: number;
  readonly totalCodewords: number;
  readonly ecPerBlock: number;
  readonly blocks: readonly (readonly [count: number, dataCodewords: number])[];
  readonly align: readonly number[];
}

/** ISO/IEC 18004 Table 9 parameters for Error Correction Level M, Versions 1–8. */
const VERSIONS_M: readonly VersionSpec[] = [
  { version: 1, size: 21, totalCodewords: 26, ecPerBlock: 10, blocks: [[1, 16]], align: [] },
  { version: 2, size: 25, totalCodewords: 44, ecPerBlock: 16, blocks: [[1, 28]], align: [6, 18] },
  { version: 3, size: 29, totalCodewords: 70, ecPerBlock: 26, blocks: [[1, 44]], align: [6, 22] },
  { version: 4, size: 33, totalCodewords: 100, ecPerBlock: 18, blocks: [[2, 32]], align: [6, 26] },
  { version: 5, size: 37, totalCodewords: 134, ecPerBlock: 24, blocks: [[2, 43]], align: [6, 30] },
  { version: 6, size: 41, totalCodewords: 172, ecPerBlock: 16, blocks: [[4, 27]], align: [6, 34] },
  { version: 7, size: 45, totalCodewords: 196, ecPerBlock: 18, blocks: [[4, 31]], align: [6, 22, 38] },
  { version: 8, size: 49, totalCodewords: 242, ecPerBlock: 22, blocks: [[2, 38], [2, 39]], align: [6, 24, 42] },
];

export interface QrMatrix {
  readonly version: number;
  readonly size: number;
  /** Row-major boolean modules (`1` = dark, `0` = light). */
  readonly modules: Uint8Array;
}

// ---- GF(256) arithmetic (primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 = 0x11D) ----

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
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a]! + GF_LOG[b]!]!;
}

function rsGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i]!;
    for (let j = 0; j < poly.length; j++) {
      next[j]! ^= poly[j]!;
      next[j + 1]! ^= gfMul(poly[j]!, root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = rsGenerator(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i]! ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ecCount - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < ecCount; j++) {
        rem[j]! ^= gfMul(gen[j + 1]!, factor);
      }
    }
  }
  return rem;
}

// ---- BCH(15,5) format info and BCH(18,6) version info ----

/** Format info bits for EC Level M (indicator 00) and mask pattern 0–7. */
export function formatInfoBits(mask: number): number {
  const data = (0b00 << 3) | (mask & 7);
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

/** Version info bits for Version >= 7. */
function versionInfoBits(version: number): number {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function totalDataCodewords(spec: VersionSpec): number {
  return spec.blocks.reduce((sum, [count, cw]) => sum + count * cw, 0);
}

function encodeDataCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const capacity = totalDataCodewords(spec);
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  // Byte mode (0100), 8-bit length (versions 1–9), payload bytes
  pushBits(0b0100, 4);
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  // Terminator (up to 4 zero bits)
  const capBits = capacity * 8;
  const term = Math.min(4, capBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  // Pad to byte boundary
  while (bits.length % 8 !== 0) bits.push(0);

  const out = new Uint8Array(capacity);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b]!;
    out[i] = v;
  }
  const pad = [0xec, 0x11];
  for (let i = byteCount; i < capacity; i++) out[i] = pad[(i - byteCount) & 1]!;
  return out;
}

function interleaveBlocks(data: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;
  let maxDataLen = 0;
  for (const [count, cw] of spec.blocks) {
    for (let i = 0; i < count; i++) {
      const slice = data.subarray(offset, offset + cw);
      offset += cw;
      dataBlocks.push(slice);
      ecBlocks.push(rsRemainder(slice, spec.ecPerBlock));
      if (cw > maxDataLen) maxDataLen = cw;
    }
  }
  const out = new Uint8Array(spec.totalCodewords);
  let pos = 0;
  for (let i = 0; i < maxDataLen; i++) {
    for (const block of dataBlocks) {
      if (i < block.length) out[pos++] = block[i]!;
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i++) {
    for (const ec of ecBlocks) out[pos++] = ec[i]!;
  }
  return out;
}

// ---- Matrix placement, masking, and penalty evaluation ----

function placeFunctionPatterns(spec: VersionSpec): { modules: Uint8Array; isFunction: Uint8Array } {
  const n = spec.size;
  const modules = new Uint8Array(n * n);
  const isFunction = new Uint8Array(n * n);
  const set = (r: number, c: number, dark: boolean) => {
    if (r < 0 || r >= n || c < 0 || c >= n) return;
    modules[r * n + c] = dark ? 1 : 0;
    isFunction[r * n + c] = 1;
  };

  // Finder patterns + 1-module separators
  const drawFinder = (top: number, left: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || r >= n || c < 0 || c >= n) continue;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        set(r, c, dist !== 2 && dist !== 4);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    const dark = (i & 1) === 0;
    set(6, i, dark);
    set(i, 6, dark);
  }

  // Alignment patterns
  for (const r of spec.align) {
    for (const c of spec.align) {
      const overlapsFinder = (r === 6 && c === 6) || (r === 6 && c === n - 7) || (r === n - 7 && c === 6);
      if (overlapsFinder) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          set(r + dr, c + dc, dist !== 1);
        }
      }
    }
  }

  // Reserve format info strips + fixed dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      set(8, i, false);
      set(i, 8, false);
    }
  }
  for (let i = 0; i < 8; i++) set(8, n - 1 - i, false);
  for (let i = 0; i < 7; i++) set(n - 1 - i, 8, false);
  set(4 * spec.version + 9, 8, true);

  // Version info strips (Version >= 7)
  if (spec.version >= 7) {
    const bits = versionInfoBits(spec.version);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = n - 11 + (i % 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  return { modules, isFunction };
}

function writeFormatInfo(modules: Uint8Array, n: number, mask: number): void {
  const bits = formatInfoBits(mask);
  const bit = (i: number) => ((bits >>> i) & 1) as 0 | 1;
  // Copy 1: around top-left finder
  const coords1: readonly (readonly [number, number])[] = [
    [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
    [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8],
  ];
  for (let i = 0; i < 15; i++) {
    const [r, c] = coords1[i]!;
    modules[r * n + c] = bit(14 - i);
  }
  // Copy 2: bottom-left vertical + top-right horizontal
  for (let i = 0; i < 7; i++) modules[(n - 1 - i) * n + 8] = bit(14 - i);
  for (let i = 0; i < 8; i++) modules[8 * n + (n - 8 + i)] = bit(7 - i);
}

function placeDataBits(modules: Uint8Array, isFunction: Uint8Array, n: number, codewords: Uint8Array): void {
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip vertical timing column
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc;
        const idx = r * n + c;
        if (isFunction[idx]) continue;
        let dark = 0;
        if (bitIdx < totalBits) {
          dark = (codewords[bitIdx >>> 3]! >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        modules[idx] = dark;
      }
    }
    upward = !upward;
  }
}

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

function penaltyScore(m: Uint8Array, n: number): number {
  let score = 0;
  // Rule 1: runs of 5+ same-coloured modules in rows/columns
  for (let r = 0; r < n; r++) {
    let runColor = m[r * n]!;
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      const v = m[r * n + c]!;
      if (v === runColor) runLen++;
      else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  for (let c = 0; c < n; c++) {
    let runColor = m[c]!;
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      const v = m[r * n + c]!;
      if (v === runColor) runLen++;
      else {
        if (runLen >= 5) score += 3 + (runLen - 5);
        runColor = v;
        runLen = 1;
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5);
  }
  // Rule 2: 2x2 uniform blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = m[r * n + c]!;
      if (v === m[r * n + c + 1] && v === m[(r + 1) * n + c] && v === m[(r + 1) * n + c + 1]) score += 3;
    }
  }
  // Rule 3: finder-like 1:1:3:1:1 patterns flanked by 4 light modules
  const matchFinder = (get: (i: number) => number) => {
    for (let i = 0; i <= n - 11; i++) {
      const a =
        get(i) === 1 && get(i + 1) === 0 && get(i + 2) === 1 && get(i + 3) === 1 && get(i + 4) === 1 &&
        get(i + 5) === 0 && get(i + 6) === 1 && get(i + 7) === 0 && get(i + 8) === 0 && get(i + 9) === 0 && get(i + 10) === 0;
      const b =
        get(i) === 0 && get(i + 1) === 0 && get(i + 2) === 0 && get(i + 3) === 0 && get(i + 4) === 1 &&
        get(i + 5) === 0 && get(i + 6) === 1 && get(i + 7) === 1 && get(i + 8) === 1 && get(i + 9) === 0 && get(i + 10) === 1;
      if (a || b) score += 40;
    }
  };
  for (let r = 0; r < n; r++) matchFinder((c) => m[r * n + c]!);
  for (let c = 0; c < n; c++) matchFinder((r) => m[r * n + c]!);
  // Rule 4: balance of dark modules vs 50%
  let dark = 0;
  for (let i = 0; i < m.length; i++) dark += m[i]!;
  const pct = (dark * 100) / m.length;
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

/** Encodes a UTF-8 string into an ISO/IEC 18004 QR Code matrix (EC Level M). */
export function encodeQr(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text);
  const spec = VERSIONS_M.find((v) => bytes.length <= totalDataCodewords(v) - 2);
  if (!spec) throw new RangeError(`QR payload too long (${bytes.length} bytes; max 152)`);

  const data = encodeDataCodewords(bytes, spec);
  const codewords = interleaveBlocks(data, spec);
  const { modules: base, isFunction } = placeFunctionPatterns(spec);
  placeDataBits(base, isFunction, spec.size, codewords);

  const n = spec.size;
  let bestMask = 0;
  let bestScore = Infinity;
  let bestModules = base;

  for (let mask = 0; mask < 8; mask++) {
    const candidate = base.slice();
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const idx = r * n + c;
        if (!isFunction[idx] && maskBit(mask, r, c)) candidate[idx]! ^= 1;
      }
    }
    writeFormatInfo(candidate, n, mask);
    const s = penaltyScore(candidate, n);
    if (s < bestScore) {
      bestScore = s;
      bestMask = mask;
      bestModules = candidate;
    }
  }
  void bestMask;
  return { version: spec.version, size: n, modules: bestModules };
}

/** Builds a single SVG `<path>` string for all dark modules (with quiet-zone offset). */
export function qrSvgPath(matrix: QrMatrix, quiet = 4): string {
  const n = matrix.size;
  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!matrix.modules[r * n + c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && matrix.modules[r * n + c]) c++;
      parts.push(`M${start + quiet} ${r + quiet}h${c - start}v1h-${c - start}z`);
    }
  }
  return parts.join('');
}
