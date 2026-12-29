// Deterministic, offline extended corpus covering unseen large photographs,
// smooth gradients (8-bit and 16-bit), transparent artwork, UI screenshots,
// multi-frame APNG animations and difficult edge cases.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { digest, hash, here, root } from "./lab.js";

const DIR = join(root, "bench/.images/extended");
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

function encodePng(width, height, colorType, pixels, { depth = 8, level = 6, interlace = 0, extra = [] } = {}) {
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 1;
  const sampleBytes = bpp * (depth >> 3);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([depth, colorType, 0, 0, interlace], 8);
  let raw;
  if (!interlace) {
    const stride = width * sampleBytes;
    raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
      raw[y * (stride + 1)] = 0;
      pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    }
  } else {
    // Adam7 pass starting offsets and steps.
    const passes = [
      [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8],
      [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
    ];
    const parts = [];
    for (const [x0, y0, dx, dy] of passes) {
      const pw = Math.ceil((width - x0) / dx);
      const ph = Math.ceil((height - y0) / dy);
      if (pw <= 0 || ph <= 0) continue;
      const rowBytes = pw * sampleBytes;
      const buf = Buffer.alloc((rowBytes + 1) * ph);
      for (let py = 0; py < ph; py++) {
        const sy = y0 + py * dy;
        let dst = py * (rowBytes + 1) + 1;
        for (let px = 0; px < pw; px++) {
          const sx = x0 + px * dx;
          const src = (sy * width + sx) * sampleBytes;
          for (let k = 0; k < sampleBytes; k++) buf[dst++] = pixels[src + k];
        }
      }
      parts.push(buf);
    }
    raw = Buffer.concat(parts);
  }
  return Buffer.concat([SIG, chunk("IHDR", ihdr), ...extra, chunk("IDAT", deflateSync(raw, { level })), chunk("IEND", Buffer.alloc(0))]);
}

function encodeApng(width, height, colorType, frames, delays) {
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, colorType, 0, 0, 0], 8);
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length, 0);
  actl.writeUInt32BE(0, 4);
  const parts = [SIG, chunk("IHDR", ihdr), chunk("acTL", actl)];
  let seq = 0;
  for (let i = 0; i < frames.length; i++) {
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
      frames[i].copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
    }
    const z = deflateSync(raw, { level: 6 });
    const fctl = Buffer.alloc(26);
    fctl.writeUInt32BE(seq++, 0);
    fctl.writeUInt32BE(width, 4);
    fctl.writeUInt32BE(height, 8);
    fctl.writeUInt16BE(delays[i][0], 20);
    fctl.writeUInt16BE(delays[i][1], 22);
    fctl[24] = 0; // dispose none
    fctl[25] = 0; // blend source
    parts.push(chunk("fcTL", fctl));
    if (i === 0) {
      parts.push(chunk("IDAT", z));
    } else {
      const fdat = Buffer.alloc(4 + z.length);
      fdat.writeUInt32BE(seq++, 0);
      z.copy(fdat, 4);
      parts.push(chunk("fdAT", fdat));
    }
  }
  parts.push(chunk("IEND", Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// Standard Annex K baseline JPEG encoder (8x8 FDCT + canonical Huffman).
const ZIGZAG = [
  0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5,
  12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
  35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51,
  58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
];
const STD_LUMA_Q = [
  16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55,
  14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
  18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92,
  49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
];
const STD_CHROMA_Q = [
  17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99,
  24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
  99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
];
const DC_LUMA_BITS = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
const DC_LUMA_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const DC_CHROMA_BITS = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
const DC_CHROMA_VALS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const AC_LUMA_BITS = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125];
const AC_LUMA_VALS = [
  0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07,
  0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0,
  0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
  0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49,
  0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69,
  0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
  0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7,
  0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5,
  0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
  0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];
const AC_CHROMA_BITS = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119];
const AC_CHROMA_VALS = [
  0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71,
  0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0,
  0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
  0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48,
  0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68,
  0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
  0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5,
  0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3,
  0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
  0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8,
  0xf9, 0xfa,
];

function buildHuff(bits, vals) {
  const codes = new Int32Array(256);
  const lens = new Uint8Array(256);
  let code = 0;
  let k = 0;
  for (let len = 1; len <= 16; len++) {
    for (let i = 0; i < bits[len - 1]; i++) {
      const sym = vals[k++];
      codes[sym] = code++;
      lens[sym] = len;
    }
    code <<= 1;
  }
  return { codes, lens };
}

const HUFF = {
  dcY: buildHuff(DC_LUMA_BITS, DC_LUMA_VALS),
  dcC: buildHuff(DC_CHROMA_BITS, DC_CHROMA_VALS),
  acY: buildHuff(AC_LUMA_BITS, AC_LUMA_VALS),
  acC: buildHuff(AC_CHROMA_BITS, AC_CHROMA_VALS),
};

// Precomputed 8x8 orthonormal DCT cosine basis (scaled by 0.5 * c(u) * cos(...)).
const COS = new Float64Array(64);
for (let u = 0; u < 8; u++) {
  const alpha = u === 0 ? Math.SQRT1_2 : 1;
  for (let x = 0; x < 8; x++) {
    COS[u * 8 + x] = 0.5 * alpha * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  }
}

function scaleQ(base, quality) {
  const s = quality < 50 ? Math.floor(5000 / quality) : 200 - quality * 2;
  const out = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const v = Math.floor((base[i] * s + 50) / 100);
    out[i] = Math.max(1, Math.min(255, v));
  }
  return out;
}

function encodeJpeg(width, height, samples, { gray = false, quality = 96, appSegments = [] } = {}) {
  const qY = scaleQ(STD_LUMA_Q, quality);
  const qC = scaleQ(STD_CHROMA_Q, quality);
  const invQY = Float64Array.from(qY, (v) => 1 / v);
  const invQC = Float64Array.from(qC, (v) => 1 / v);
  const qYZig = Uint8Array.from(ZIGZAG, (idx) => qY[idx]);
  const qCZig = Uint8Array.from(ZIGZAG, (idx) => qC[idx]);

  const seg = (marker, payload) => {
    const out = Buffer.alloc(4 + payload.length);
    out[0] = 0xff;
    out[1] = marker;
    out.writeUInt16BE(payload.length + 2, 2);
    Buffer.from(payload).copy(out, 4);
    return out;
  };

  const parts = [
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    ...appSegments,
    seg(0xdb, [0, ...qYZig]),
    ...(gray ? [] : [seg(0xdb, [1, ...qCZig])]),
    seg(0xc0, gray
      ? [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]
      : [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    seg(0xc4, [0x00, ...DC_LUMA_BITS, ...DC_LUMA_VALS]),
    seg(0xc4, [0x10, ...AC_LUMA_BITS, ...AC_LUMA_VALS]),
    ...(gray ? [] : [
      seg(0xc4, [0x01, ...DC_CHROMA_BITS, ...DC_CHROMA_VALS]),
      seg(0xc4, [0x11, ...AC_CHROMA_BITS, ...AC_CHROMA_VALS]),
    ]),
    seg(0xda, gray ? [1, 1, 0x00, 0, 63, 0] : [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]),
  ];

  // Entropy-coded scan data with automatic buffer growth.
  let cap = Math.max(65536, width * height);
  let scan = Buffer.allocUnsafe(cap);
  let pos = 0;
  let bitBuf = 0;
  let bitCount = 0;
  const grow = () => {
    cap *= 2;
    const next = Buffer.allocUnsafe(cap);
    scan.copy(next, 0, 0, pos);
    scan = next;
  };
  const putBits = (code, len) => {
    bitBuf = (bitBuf << len) | (code & ((1 << len) - 1));
    bitCount += len;
    while (bitCount >= 8) {
      bitCount -= 8;
      const b = (bitBuf >>> bitCount) & 0xff;
      if (pos + 2 >= cap) grow();
      scan[pos++] = b;
      if (b === 0xff) scan[pos++] = 0x00;
    }
  };

  const block = new Float64Array(64);
  const tmp = new Float64Array(64);
  const coeff = new Int32Array(64);
  const encodeBlock = (invQ, dcHuff, acHuff, prevDc) => {
    // Separable 2D FDCT: rows then columns.
    for (let r = 0; r < 8; r++) {
      const ro = r * 8;
      for (let u = 0; u < 8; u++) {
        const co = u * 8;
        let s = 0;
        for (let x = 0; x < 8; x++) s += block[ro + x] * COS[co + x];
        tmp[ro + u] = s;
      }
    }
    for (let u = 0; u < 8; u++) {
      for (let v = 0; v < 8; v++) {
        const co = v * 8;
        let s = 0;
        for (let y = 0; y < 8; y++) s += tmp[y * 8 + u] * COS[co + y];
        const idx = v * 8 + u;
        coeff[idx] = Math.round(s * invQ[idx]);
      }
    }
    const dc = coeff[0];
    const diff = dc - prevDc;
    const ad = diff < 0 ? -diff : diff;
    const cat = ad === 0 ? 0 : 32 - Math.clz32(ad);
    putBits(dcHuff.codes[cat], dcHuff.lens[cat]);
    if (cat) putBits(diff > 0 ? diff : diff + (1 << cat) - 1, cat);
    let zeros = 0;
    for (let k = 1; k < 64; k++) {
      const val = coeff[ZIGZAG[k]];
      if (val === 0) {
        zeros++;
        continue;
      }
      while (zeros >= 16) {
        putBits(acHuff.codes[0xf0], acHuff.lens[0xf0]);
        zeros -= 16;
      }
      const av = val < 0 ? -val : val;
      const c = 32 - Math.clz32(av);
      const sym = (zeros << 4) | c;
      putBits(acHuff.codes[sym], acHuff.lens[sym]);
      putBits(val > 0 ? val : val + (1 << c) - 1, c);
      zeros = 0;
    }
    if (zeros > 0) putBits(acHuff.codes[0x00], acHuff.lens[0x00]);
    return dc;
  };

  let prevY = 0;
  let prevCb = 0;
  let prevCr = 0;
  if (gray) {
    for (let by = 0; by < height; by += 8) {
      for (let bx = 0; bx < width; bx += 8) {
        for (let y = 0; y < 8; y++) {
          const sy = Math.min(height - 1, by + y) * width;
          for (let x = 0; x < 8; x++) {
            block[y * 8 + x] = samples[sy + Math.min(width - 1, bx + x)] - 128;
          }
        }
        prevY = encodeBlock(invQY, HUFF.dcY, HUFF.acY, prevY);
      }
    }
  } else {
    for (let by = 0; by < height; by += 16) {
      for (let bx = 0; bx < width; bx += 16) {
        // 4 luma blocks (2x2)
        for (let subY = 0; subY < 16; subY += 8) {
          for (let subX = 0; subX < 16; subX += 8) {
            for (let y = 0; y < 8; y++) {
              const sy = Math.min(height - 1, by + subY + y);
              for (let x = 0; x < 8; x++) {
                const sx = Math.min(width - 1, bx + subX + x);
                const o = (sy * width + sx) * 3;
                block[y * 8 + x] = 0.299 * samples[o] + 0.587 * samples[o + 1] + 0.114 * samples[o + 2] - 128;
              }
            }
            prevY = encodeBlock(invQY, HUFF.dcY, HUFF.acY, prevY);
          }
        }
        // Cb block (2x2 box averaged)
        for (let y = 0; y < 8; y++) {
          const y0 = Math.min(height - 1, by + y * 2);
          const y1 = Math.min(height - 1, by + y * 2 + 1);
          for (let x = 0; x < 8; x++) {
            const x0 = Math.min(width - 1, bx + x * 2);
            const x1 = Math.min(width - 1, bx + x * 2 + 1);
            const o00 = (y0 * width + x0) * 3;
            const o01 = (y0 * width + x1) * 3;
            const o10 = (y1 * width + x0) * 3;
            const o11 = (y1 * width + x1) * 3;
            const r = (samples[o00] + samples[o01] + samples[o10] + samples[o11]) * 0.25;
            const g = (samples[o00 + 1] + samples[o01 + 1] + samples[o10 + 1] + samples[o11 + 1]) * 0.25;
            const b = (samples[o00 + 2] + samples[o01 + 2] + samples[o10 + 2] + samples[o11 + 2]) * 0.25;
            block[y * 8 + x] = -0.168736 * r - 0.331264 * g + 0.5 * b;
          }
        }
        prevCb = encodeBlock(invQC, HUFF.dcC, HUFF.acC, prevCb);
        // Cr block (2x2 box averaged)
        for (let y = 0; y < 8; y++) {
          const y0 = Math.min(height - 1, by + y * 2);
          const y1 = Math.min(height - 1, by + y * 2 + 1);
          for (let x = 0; x < 8; x++) {
            const x0 = Math.min(width - 1, bx + x * 2);
            const x1 = Math.min(width - 1, bx + x * 2 + 1);
            const o00 = (y0 * width + x0) * 3;
            const o01 = (y0 * width + x1) * 3;
            const o10 = (y1 * width + x0) * 3;
            const o11 = (y1 * width + x1) * 3;
            const r = (samples[o00] + samples[o01] + samples[o10] + samples[o11]) * 0.25;
            const g = (samples[o00 + 1] + samples[o01 + 1] + samples[o10 + 1] + samples[o11 + 1]) * 0.25;
            const b = (samples[o00 + 2] + samples[o01 + 2] + samples[o10 + 2] + samples[o11 + 2]) * 0.25;
            block[y * 8 + x] = 0.5 * r - 0.418688 * g - 0.081312 * b;
          }
        }
        prevCr = encodeBlock(invQC, HUFF.dcC, HUFF.acC, prevCr);
      }
    }
  }
  if (bitCount > 0) putBits((1 << (8 - bitCount)) - 1, 8 - bitCount);
  parts.push(scan.subarray(0, pos), Buffer.from([0xff, 0xd9]));
  return Buffer.concat(parts);
}

// Fast deterministic value noise and fBm for natural photographic texture.
function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function noise2(x, y, seed) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y, seed, octaves = 4) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2(x * freq, y * freq, seed + o * 17);
    freq *= 2.03;
    amp *= 0.5;
  }
  return sum;
}
const clamp = (v) => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));

function p3AppSegments() {
  const xyz = (x) => {
    const data = Buffer.alloc(20);
    data.write("XYZ ", 0, "latin1");
    data.writeInt32BE(Math.round(x * 65536), 8);
    return data;
  };
  const tags = {
    desc: Buffer.concat([Buffer.from("mluc"), Buffer.from("Display P3", "utf16le").swap16()]),
    rXYZ: xyz(0.515),
    gXYZ: xyz(0.292),
  };
  const table = Buffer.alloc(4 + 12 * 3);
  table.writeUInt32BE(3, 0);
  let off = 128 + table.length;
  Object.entries(tags).forEach(([tag, data], i) => {
    table.write(tag, 4 + 12 * i, "latin1");
    table.writeUInt32BE(off, 8 + 12 * i);
    table.writeUInt32BE(data.length, 12 + 12 * i);
    off += data.length;
  });
  const icc = Buffer.concat([Buffer.alloc(128), table, ...Object.values(tags)]);
  const iccSeg = Buffer.concat([Buffer.from([0xff, 0xe2, 0, 0]), Buffer.from("ICC_PROFILE\0\x01\x01", "latin1"), icc]);
  iccSeg.writeUInt16BE(iccSeg.length - 2, 2);
  // Minimal EXIF APP1 with Orientation = 6 (90 deg CW).
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  const exifPayload = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const exifSeg = Buffer.alloc(4 + exifPayload.length);
  exifSeg[0] = 0xff;
  exifSeg[1] = 0xe1;
  exifSeg.writeUInt16BE(exifPayload.length + 2, 2);
  exifPayload.copy(exifSeg, 4);
  return [exifSeg, iccSeg];
}

// 1. Large landscape photograph (2400x1600 JPEG Q96).
function photoLandscape() {
  const [w, h] = [2400, 1600];
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const ridge1 = 0.42 + 0.08 * Math.sin(nx * 5.2) + 0.05 * fbm(nx * 6, 0.5, 11, 4);
      const ridge2 = 0.56 + 0.06 * Math.cos(nx * 7.8 + 1.1) + 0.04 * fbm(nx * 10, 1.3, 29, 4);
      const grain = (hash2(x, y, 71) - 0.5) * 7;
      let r, g, b;
      if (ny < ridge1) {
        const cloud = Math.max(0, fbm(nx * 7 + 0.3, ny * 11, 5, 4) - 0.48) * 2.4;
        const sun = Math.exp(-((nx - 0.72) ** 2 * 14 + (ny - 0.22) ** 2 * 24));
        r = 46 + ny * 165 + sun * 130 + cloud * 95;
        g = 88 + ny * 125 + sun * 95 + cloud * 90;
        b = 158 + ny * 60 + sun * 30 + cloud * 85;
      } else if (ny < ridge2) {
        const rock = fbm(nx * 28, ny * 28, 43, 4);
        const snow = Math.max(0, (ridge1 + 0.08 - ny) * 10 + rock * 0.7 - 0.45);
        r = 58 + rock * 56 + snow * 125;
        g = 66 + rock * 52 + snow * 125;
        b = 86 + rock * 48 + snow * 130;
      } else if (ny < 0.78) {
        const foliage = fbm(nx * 64, ny * 64, 83, 4);
        const needles = hash2(x >> 1, y >> 1, 97) * 28;
        r = 26 + foliage * 48 + needles * 0.5;
        g = 52 + foliage * 72 + needles;
        b = 30 + foliage * 34 + needles * 0.3;
      } else {
        const ripple = Math.sin((ny - 0.78) * 220 + fbm(nx * 18, ny * 40, 131, 3) * 6) * 14;
        const t = (ny - 0.78) / 0.22;
        r = 36 + (1 - t) * 70 + ripple;
        g = 62 + (1 - t) * 65 + ripple;
        b = 98 + (1 - t) * 58 + ripple;
      }
      const o = (y * w + x) * 3;
      rgb[o] = clamp(r + grain);
      rgb[o + 1] = clamp(g + grain);
      rgb[o + 2] = clamp(b + grain);
    }
  }
  return encodeJpeg(w, h, rgb, { quality: 96 });
}

// 2. Large photographic PNG (2048x1365): bokeh circles + sharp botanical detail.
function photoMacroPng() {
  const [w, h] = [2048, 1365];
  const rgb = Buffer.allocUnsafe(w * h * 3);
  const bokeh = [
    [0.18, 0.24, 0.12, 230, 190, 80], [0.82, 0.19, 0.14, 120, 210, 140],
    [0.74, 0.72, 0.11, 240, 130, 150], [0.25, 0.78, 0.15, 90, 165, 220],
    [0.52, 0.16, 0.09, 250, 230, 140],
  ];
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const bg = fbm(nx * 5, ny * 5, 19, 3);
      let r = 24 + bg * 44;
      let g = 46 + bg * 68;
      let b = 30 + bg * 40;
      for (const [cx, cy, rad, br, bgc, bb] of bokeh) {
        const d = Math.hypot(nx - cx, (ny - cy) * (h / w));
        if (d < rad) {
          const wgt = Math.pow(1 - d / rad, 0.6) * 0.55;
          r += br * wgt;
          g += bgc * wgt;
          b += bb * wgt;
        }
      }
      // Foreground sharp flower petals around center.
      const dx = nx - 0.5;
      const dy = (ny - 0.52) * (h / w);
      const dist = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const petal = 0.24 + 0.075 * Math.cos(ang * 7) + 0.015 * Math.sin(ang * 21);
      if (dist < petal) {
        const vein = Math.sin(ang * 42 + dist * 24) * 14 + fbm(nx * 50, ny * 50, 61, 3) * 24;
        const core = Math.exp(-dist * dist * 160);
        r = 212 - dist * 170 + vein + core * 45;
        g = 52 + dist * 70 + vein * 0.4 + core * 165;
        b = 98 + dist * 95 + vein * 0.5 - core * 70;
      }
      const grain = (hash2(x, y, 211) - 0.5) * 6;
      const o = (y * w + x) * 3;
      rgb[o] = clamp(r + grain);
      rgb[o + 1] = clamp(g + grain);
      rgb[o + 2] = clamp(b + grain);
    }
  }
  return encodePng(w, h, 2, rgb, { level: 6 });
}

// 3. Large Display P3 + EXIF photograph (1920x1280 JPEG Q96).
function photoP3Exif() {
  const [w, h] = [1920, 1280];
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const n = fbm(nx * 14, ny * 14, 157, 4);
      const wave = Math.sin(nx * 24 + ny * 9 + n * 5) * 0.5 + 0.5;
      const glow = Math.exp(-((nx - 0.35) ** 2 + (ny - 0.42) ** 2) * 5);
      const grain = (hash2(x, y, 307) - 0.5) * 5;
      const o = (y * w + x) * 3;
      rgb[o] = clamp(32 + nx * 165 + glow * 110 + n * 48 + grain);
      rgb[o + 1] = clamp(24 + (1 - ny) * 135 + wave * 42 + n * 38 + grain);
      rgb[o + 2] = clamp(76 + ny * 145 + (1 - nx) * 64 + grain);
    }
  }
  return encodeJpeg(w, h, rgb, { quality: 96, appSegments: p3AppSegments() });
}

// 4. Smooth 24-bit sky gradient (1600x900 PNG).
function gradientSky() {
  const [w, h] = [1600, 900];
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let y = 0; y < h; y++) {
    const ny = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const nx = x / (w - 1);
      const sun = Math.exp(-((nx - 0.65) ** 2 * 4.5 + (ny - 0.68) ** 2 * 9));
      const o = (y * w + x) * 3;
      rgb[o] = clamp(18 + ny * 188 + sun * 82);
      rgb[o + 1] = clamp(28 + Math.pow(ny, 1.35) * 142 + sun * 94);
      rgb[o + 2] = clamp(78 + Math.sin(ny * Math.PI) * 96 + (1 - nx) * 28 + sun * 30);
    }
  }
  return encodePng(w, h, 2, rgb, { level: 6 });
}

// 5. Smooth RGBA mesh gradient fading to transparent (1024x1024 PNG).
function gradientAlpha() {
  const [w, h] = [1024, 1024];
  const rgba = Buffer.allocUnsafe(w * h * 4);
  for (let y = 0; y < h; y++) {
    const dy = (y / (h - 1)) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const dx = (x / (w - 1)) * 2 - 1;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const a = r >= 0.96 ? 0 : Math.pow(Math.max(0, 1 - r / 0.96), 0.75);
      const o = (y * w + x) * 4;
      rgba[o] = clamp(128 + 124 * Math.cos(ang));
      rgba[o + 1] = clamp(128 + 124 * Math.cos(ang - 2.094));
      rgba[o + 2] = clamp(128 + 124 * Math.cos(ang + 2.094));
      rgba[o + 3] = clamp(a * 255);
    }
  }
  return encodePng(w, h, 6, rgba, { level: 6 });
}

// 6. Smooth 16-bit RGB gradient (1024x512 16-bit PNG).
function gradient16Bit() {
  const [w, h] = [1024, 512];
  const buf = Buffer.allocUnsafe(w * h * 6);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 6;
      const r = Math.round((x / (w - 1)) * 65535);
      const g = Math.round((y / (h - 1)) * 65535);
      const b = Math.round(((x + y) / (w + h - 2)) * 65535);
      buf.writeUInt16BE(r, o);
      buf.writeUInt16BE(g, o + 2);
      buf.writeUInt16BE(b, o + 4);
    }
  }
  return encodePng(w, h, 2, buf, { depth: 16, level: 6 });
}

// Alpha-over compositing helper for artwork & UI screenshots.
function blendOver(rgba, w, h, x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= w || y >= h || a <= 0) return;
  const o = (y * w + x) * 4;
  const sa = Math.min(1, a);
  const da = rgba[o + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  rgba[o] = clamp((r * sa + rgba[o] * da * (1 - sa)) / outA);
  rgba[o + 1] = clamp((g * sa + rgba[o + 1] * da * (1 - sa)) / outA);
  rgba[o + 2] = clamp((b * sa + rgba[o + 2] * da * (1 - sa)) / outA);
  rgba[o + 3] = clamp(outA * 255);
}

function drawRoundedCard(rgba, w, h, x0, y0, cw, ch, rad, colorFn, shadow = true) {
  const pad = shadow ? 28 : 2;
  const minY = Math.max(0, Math.floor(y0 - pad));
  const maxY = Math.min(h - 1, Math.ceil(y0 + ch + pad));
  const minX = Math.max(0, Math.floor(x0 - pad));
  const maxX = Math.min(w - 1, Math.ceil(x0 + cw + pad));
  const rx = cw / 2 - rad;
  const ry = ch / 2 - rad;
  const cx = x0 + cw / 2;
  const cy = y0 + ch / 2;
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const qx = Math.abs(x - cx) - rx;
      const qy = Math.abs(y - cy) - ry;
      const dist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
      if (shadow && dist > -2 && dist < 24) {
        const sdx = Math.abs(x - cx) - rx;
        const sdy = Math.abs(y - (cy + 8)) - ry;
        const sdist = Math.hypot(Math.max(sdx, 0), Math.max(sdy, 0)) + Math.min(Math.max(sdx, sdy), 0) - rad;
        if (sdist < 22) {
          const sa = Math.exp(-Math.max(0, sdist) * Math.max(0, sdist) / 140) * 0.28;
          blendOver(rgba, w, h, x, y, 8, 12, 24, sa);
        }
      }
      if (dist < 1) {
        const cov = Math.min(1, Math.max(0, 0.5 - dist));
        const [r, g, b, a] = colorFn((x - x0) / cw, (y - y0) / ch);
        blendOver(rgba, w, h, x, y, r, g, b, a * cov);
      }
    }
  }
}

// 7. Transparent glass UI artwork (1024x1024 RGBA PNG).
function artworkGlassUi() {
  const [w, h] = [1024, 1024];
  const rgba = Buffer.alloc(w * h * 4);
  drawRoundedCard(rgba, w, h, 96, 128, 560, 420, 40, (u, v) => [48 + u * 80, 96 + v * 90, 232 - u * 40, 0.88]);
  drawRoundedCard(rgba, w, h, 368, 320, 560, 460, 44, (u, v) => [238 - v * 40, 96 + u * 110, 140 + v * 80, 0.78]);
  drawRoundedCard(rgba, w, h, 210, 520, 480, 340, 36, (u, v) => [246, 250, 255, 0.72 - v * 0.2 + u * 0.1]);
  // Anti-aliased luminous ring badge.
  for (let y = 160; y < 440; y++) {
    for (let x = 640; x < 920; x++) {
      const d = Math.hypot(x - 780, y - 300);
      const ring = Math.abs(d - 88);
      if (ring < 18) {
        const a = Math.max(0, 1 - ring / 18);
        blendOver(rgba, w, h, x, y, 255, 220, 110, a * 0.92);
      }
    }
  }
  return encodePng(w, h, 6, rgba, { level: 6 });
}

// 8. Transparent icon sprite sheet (1024x512 RGBA PNG, 32 shaded badges).
function artworkSprites() {
  const [w, h] = [1024, 512];
  const rgba = Buffer.alloc(w * h * 4);
  for (let gy = 0; gy < 4; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      const idx = gy * 8 + gx;
      const cx = gx * 128 + 64;
      const cy = gy * 128 + 64;
      const hue = (idx / 32) * Math.PI * 2;
      const br = 128 + 115 * Math.cos(hue);
      const bg = 128 + 115 * Math.cos(hue - 2.094);
      const bb = 128 + 115 * Math.cos(hue + 2.094);
      for (let y = cy - 56; y <= cy + 56; y++) {
        for (let x = cx - 56; x <= cx + 56; x++) {
          const dx = (x - cx) / 42;
          const dy = (y - cy) / 42;
          const ang = Math.atan2(dy, dx);
          const sides = 3 + (idx % 5);
          const shape = Math.hypot(dx, dy) / (0.85 + 0.14 * Math.cos(ang * sides));
          if (shape < 1.28) {
            const spec = Math.exp(-((dx + 0.35) ** 2 + (dy + 0.35) ** 2) * 3.5);
            const cov = shape < 0.96 ? 1 : Math.max(0, (1.28 - shape) / 0.32) * 0.45;
            blendOver(rgba, w, h, x, y, br * (0.7 + 0.4 * (1 - dy)) + spec * 120,
              bg * (0.7 + 0.4 * (1 - dy)) + spec * 120, bb * (0.7 + 0.4 * (1 - dy)) + spec * 120, cov);
          }
        }
      }
    }
  }
  return encodePng(w, h, 6, rgba, { level: 6 });
}

// 9. Exact-palette transparent logo artwork (800x600 RGBA PNG, <= 40 unique colors).
function artworkLogoExact() {
  const [w, h] = [800, 600];
  const rgba = Buffer.alloc(w * h * 4);
  const palette = [
    [0, 0, 0, 0], [20, 32, 62, 255], [38, 92, 198, 255], [66, 152, 240, 255],
    [244, 108, 66, 255], [250, 178, 56, 255], [242, 246, 252, 255], [20, 32, 62, 128],
    [38, 92, 198, 160], [66, 152, 240, 96], [244, 108, 66, 160], [250, 178, 56, 192],
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - 400;
      const dy = y - 300;
      const r = Math.hypot(dx, dy);
      let c = 0;
      if (r < 220) {
        if (r > 210) c = 7;
        else if (r > 192) c = 1;
        else if (Math.abs(dx) < 28 && dy > -140 && dy < 140) c = 6;
        else if (Math.abs(dy) < 28 && dx > -140 && dx < 140) c = 6;
        else if (dx < 0 && dy < 0) c = r < 110 ? 3 : 2;
        else if (dx >= 0 && dy < 0) c = r < 110 ? 5 : 4;
        else if (dx < 0 && dy >= 0) c = r < 110 ? 2 : 8;
        else c = r < 110 ? 4 : 11;
      } else if (r < 236 && ((x + y) & 7) < 4) {
        c = 9;
      }
      const o = (y * w + x) * 4;
      const p = palette[c];
      rgba[o] = p[0];
      rgba[o + 1] = p[1];
      rgba[o + 2] = p[2];
      rgba[o + 3] = p[3];
    }
  }
  return encodePng(w, h, 6, rgba, { level: 1 });
}

// Crisp bitmap glyph block helper for UI screenshots.
function drawFakeText(rgba, w, h, x0, y0, chars, scale, color, seed) {
  for (let c = 0; c < chars; c++) {
    const bits = Math.floor(hash2(c, seed, 409) * 0x7fffffff);
    if ((bits & 15) === 0) continue; // word space
    const cx = x0 + c * 6 * scale;
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 4; gx++) {
        if (((bits >>> ((gy * 4 + gx) % 28)) & 1) === 0) continue;
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            blendOver(rgba, w, h, cx + gx * scale + sx, y0 + gy * scale + sy, color[0], color[1], color[2], color[3] ?? 1);
          }
        }
      }
    }
  }
}

function fillRect(rgba, w, h, x0, y0, rw, rh, r, g, b, a = 1) {
  const minY = Math.max(0, y0);
  const maxY = Math.min(h, y0 + rh);
  const minX = Math.max(0, x0);
  const maxX = Math.min(w, x0 + rw);
  for (let y = minY; y < maxY; y++) {
    for (let x = minX; x < maxX; x++) blendOver(rgba, w, h, x, y, r, g, b, a);
  }
}

// 10. High-DPI dark IDE screenshot (1920x1080 PNG).
function screenshotIde() {
  const [w, h] = [1920, 1080];
  const rgba = Buffer.alloc(w * h * 4);
  fillRect(rgba, w, h, 0, 0, w, h, 24, 27, 34);
  fillRect(rgba, w, h, 0, 0, w, 44, 18, 20, 26); // top bar
  fillRect(rgba, w, h, 0, 44, 280, h - 72, 20, 23, 30); // sidebar
  fillRect(rgba, w, h, 280, 44, w - 280, 38, 28, 32, 41); // tabs
  fillRect(rgba, w, h, 280, 44, 220, 38, 38, 44, 56); // active tab
  fillRect(rgba, w, h, 0, h - 28, w, 28, 34, 96, 188); // status bar
  // Sidebar items
  for (let i = 0; i < 24; i++) {
    drawFakeText(rgba, w, h, 28 + (i % 3) * 14, 68 + i * 36, 12 + (i % 7), 2, [168, 178, 196], i + 10);
  }
  // Syntax-highlighted editor lines + minimap
  const syntax = [
    [198, 120, 221], [97, 175, 239], [152, 195, 121],
    [229, 192, 123], [224, 108, 117], [171, 178, 191], [86, 182, 194],
  ];
  for (let line = 0; line < 36; line++) {
    const y = 104 + line * 25;
    drawFakeText(rgba, w, h, 304, y, 3, 2, [92, 100, 116], line + 90);
    let x = 368 + ((line * 5) % 4) * 28;
    for (let tok = 0; tok < 6; tok++) {
      const len = 4 + ((line * 7 + tok * 3) % 12);
      const col = syntax[(line + tok * 2) % syntax.length];
      drawFakeText(rgba, w, h, x, y, len, 2, col, line * 31 + tok);
      fillRect(rgba, w, h, w - 160 + ((x - 368) >> 3), y, len * 2, 4, col[0], col[1], col[2], 0.55);
      x += (len + 2) * 12;
      if (x > w - 240) break;
    }
  }
  // Floating command palette overlay with soft shadow
  drawRoundedCard(rgba, w, h, 640, 160, 640, 280, 14, (u, v) => [34 + u * 8, 39 + v * 8, 50, 0.96]);
  for (let i = 0; i < 6; i++) {
    drawFakeText(rgba, w, h, 676, 196 + i * 38, 32, 2, i === 0 ? [240, 244, 250] : [164, 174, 190], 700 + i);
  }
  // Drop opaque alpha channel to RGB PNG like real OS screenshots.
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  return encodePng(w, h, 2, rgb, { level: 6 });
}

// 11. Light-mode documentation screenshot (1440x900 PNG).
function screenshotDocs() {
  const [w, h] = [1440, 900];
  const rgba = Buffer.alloc(w * h * 4);
  fillRect(rgba, w, h, 0, 0, w, h, 252, 253, 255);
  fillRect(rgba, w, h, 0, 0, w, 64, 245, 247, 251);
  fillRect(rgba, w, h, 0, 63, w, 1, 222, 228, 238);
  fillRect(rgba, w, h, 0, 64, 260, h - 64, 248, 250, 253);
  fillRect(rgba, w, h, 260, 64, 1, h - 64, 224, 230, 240);
  // Hero callout banner with subtle gradient
  drawRoundedCard(rgba, w, h, 320, 108, 980, 148, 12, (u, v) => [234 + u * 14, 242 + v * 8, 254, 1], false);
  drawFakeText(rgba, w, h, 356, 136, 26, 3, [22, 52, 118], 101);
  drawFakeText(rgba, w, h, 356, 186, 56, 2, [58, 76, 110], 102);
  // Body paragraphs and code card
  for (let i = 0; i < 9; i++) {
    drawFakeText(rgba, w, h, 324, 296 + i * 32, 68 - (i % 3) * 14, 2, [44, 52, 68], 200 + i);
  }
  drawRoundedCard(rgba, w, h, 320, 608, 980, 220, 10, (u, v) => [24 + u * 12, 30 + v * 12, 42, 1]);
  for (let i = 0; i < 6; i++) {
    drawFakeText(rgba, w, h, 352, 640 + i * 28, 48, 2, [196, 224, 252], 300 + i);
  }
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  return encodePng(w, h, 2, rgb, { level: 6 });
}

// 12. Analytics chart screenshot (1280x720 PNG).
function screenshotChart() {
  const [w, h] = [1280, 720];
  const rgba = Buffer.alloc(w * h * 4);
  fillRect(rgba, w, h, 0, 0, w, h, 246, 248, 252);
  for (let k = 0; k < 4; k++) {
    drawRoundedCard(rgba, w, h, 40 + k * 304, 32, 284, 124, 12, () => [255, 255, 255, 1]);
    drawFakeText(rgba, w, h, 64 + k * 304, 58, 12, 2, [104, 116, 136], 500 + k);
    drawFakeText(rgba, w, h, 64 + k * 304, 96, 8, 3, [24, 34, 54], 510 + k);
  }
  drawRoundedCard(rgba, w, h, 40, 184, 1200, 496, 14, () => [255, 255, 255, 1]);
  // Grid lines
  for (let gy = 240; gy <= 620; gy += 64) fillRect(rgba, w, h, 96, gy, 1088, 1, 228, 233, 242);
  // Three anti-aliased data series with translucent area fill
  const series = [
    [[37, 99, 235], (t) => 560 - 260 * Math.pow(t, 0.7) - 36 * Math.sin(t * 11)],
    [[16, 185, 129], (t) => 590 - 210 * t - 28 * Math.cos(t * 9 + 1)],
    [[239, 68, 68], (t) => 500 - 110 * Math.sin(t * 5) - 60 * t],
  ];
  for (const [col, fn] of series) {
    for (let x = 96; x < 1184; x++) {
      const cy = fn((x - 96) / 1088);
      for (let y = Math.floor(cy) - 4; y <= 620; y++) {
        const d = Math.abs(y - cy);
        if (d < 2.4) blendOver(rgba, w, h, x, y, col[0], col[1], col[2], Math.min(1, 1.4 - d * 0.55));
        else if (y > cy) blendOver(rgba, w, h, x, y, col[0], col[1], col[2], 0.08 * (1 - (y - cy) / 400));
      }
    }
  }
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  return encodePng(w, h, 2, rgb, { level: 6 });
}

// 13. Multi-frame RGBA APNG spinner (256x256 x 8 frames, varied delays).
function animSpinner() {
  const [w, h] = [256, 256];
  const frames = [];
  const delays = [[1, 20], [1, 18], [1, 16], [1, 14], [1, 16], [1, 18], [1, 20], [1, 12]];
  for (let f = 0; f < 8; f++) {
    const rgba = Buffer.alloc(w * h * 4);
    const phase = (f / 8) * Math.PI * 2;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - 128;
        const dy = y - 128;
        const r = Math.hypot(dx, dy);
        const ang = (Math.atan2(dy, dx) - phase + Math.PI * 4) % (Math.PI * 2);
        const ring = Math.abs(r - 78);
        if (ring < 18) {
          const arc = ang / (Math.PI * 2);
          const cov = Math.max(0, 1 - ring / 18) * Math.pow(arc, 1.4);
          blendOver(rgba, w, h, x, y, 56 + arc * 190, 142 + arc * 90, 248, cov);
        }
        if (r < 34) {
          const pulse = 0.65 + 0.3 * Math.sin(phase);
          blendOver(rgba, w, h, x, y, 240, 120, 90, Math.max(0, 1 - r / 34) * pulse);
        }
      }
    }
    frames.push(rgba);
  }
  return encodeApng(w, h, 6, frames, delays);
}

// 14. Multi-frame RGB APNG UI transition (640x360 x 4 frames, shared chrome).
function animSlides() {
  const [w, h] = [640, 360];
  const frames = [];
  const delays = [[3, 10], [1, 10], [2, 10], [4, 10]];
  for (let f = 0; f < 4; f++) {
    const rgba = Buffer.alloc(w * h * 4);
    fillRect(rgba, w, h, 0, 0, w, h, 244, 247, 252);
    fillRect(rgba, w, h, 0, 0, w, 48, 28, 36, 54);
    drawFakeText(rgba, w, h, 24, 16, 18, 2, [235, 242, 255], 801);
    const shift = f * 48;
    drawRoundedCard(rgba, w, h, 48 + shift, 84, 380, 224, 16, (u, v) => [
      54 + f * 42 + u * 80,
      118 + (3 - f) * 28 + v * 60,
      218 - f * 26,
      1,
    ]);
    drawFakeText(rgba, w, h, 76 + shift, 124, 22, 2, [250, 252, 255], 810 + f);
    const rgb = Buffer.allocUnsafe(w * h * 3);
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i];
      rgb[j + 1] = rgba[i + 1];
      rgb[j + 2] = rgba[i + 2];
    }
    frames.push(rgb);
  }
  return encodeApng(w, h, 2, frames, delays);
}

// 15. High-entropy noise texture (512x512 PNG).
function edgeNoise() {
  const [w, h] = [512, 512];
  const rgb = Buffer.allocUnsafe(w * h * 3);
  let state = 0x51a7f3c9;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const base = 128 + 48 * Math.sin(x * 0.04) * Math.cos(y * 0.04);
      const o = (y * w + x) * 3;
      for (let c = 0; c < 3; c++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        rgb[o + c] = clamp(base + ((state >>> 24) - 128) * 0.72);
      }
    }
  }
  return encodePng(w, h, 2, rgb, { level: 6 });
}

// 16. Extreme 128:1 aspect ratio banner strip (2048x16 PNG, > 4 KiB).
function edgeStrip() {
  const [w, h] = [2048, 16];
  const rgb = Buffer.allocUnsafe(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const t = x / (w - 1);
      const notch = (x % 32) < 4 && y >= 4 && y <= 11 ? 70 : 0;
      const o = (y * w + x) * 3;
      rgb[o] = clamp(30 + t * 200 + notch);
      rgb[o + 1] = clamp(60 + Math.sin(t * Math.PI * 3) * 90 + (y / 15) * 60 + notch);
      rgb[o + 2] = clamp(210 - t * 150 + notch);
    }
  }
  return encodePng(w, h, 2, rgb, { level: 0 });
}

// 17. Grayscale photographic JPEG (1280x960 single-channel SOF0).
function edgeGrayJpeg() {
  const [w, h] = [1280, 960];
  const gray = Buffer.allocUnsafe(w * h);
  for (let y = 0; y < h; y++) {
    const ny = y / h;
    for (let x = 0; x < w; x++) {
      const nx = x / w;
      const radial = Math.exp(-((nx - 0.5) ** 2 + (ny - 0.45) ** 2) * 3.2);
      const tex = fbm(nx * 22, ny * 22, 503, 4);
      const stripes = Math.sin(nx * 44 + tex * 4) * 18;
      const grain = (hash2(x, y, 521) - 0.5) * 8;
      gray[y * w + x] = clamp(36 + radial * 150 + tex * 58 + stripes + grain);
    }
  }
  return encodeJpeg(w, h, gray, { gray: true, quality: 95 });
}

// 18. Adam7 interlaced RGBA PNG with draw.io text and EXIF metadata (800x600).
function edgeInterlaced() {
  const [w, h] = [800, 600];
  const rgba = Buffer.alloc(w * h * 4);
  drawRoundedCard(rgba, w, h, 60, 60, 680, 480, 28, (u, v) => [28 + u * 90, 64 + v * 110, 152 + u * 60, 0.94]);
  drawRoundedCard(rgba, w, h, 140, 130, 520, 340, 22, (u, v) => [246, 248, 254, 0.85 - v * 0.15 + u * 0.08]);
  for (let i = 0; i < 8; i++) {
    drawFakeText(rgba, w, h, 180, 174 + i * 32, 34, 2, [34, 52, 86], 910 + i);
  }
  const tiff = Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0]);
  const extra = [
    chunk("eXIf", tiff),
    chunk("tEXt", Buffer.from("mxfile\0%3Cmxfile%20host%3D%22extended%22%3E%3C/mxfile%3E", "latin1")),
  ];
  return encodePng(w, h, 6, rgba, { level: 6, interlace: 1, extra });
}

const GENERATORS = [
  ["photo-landscape-2400x1600.jpg", "large-photo", photoLandscape],
  ["photo-macro-2048x1365.png", "large-photo", photoMacroPng],
  ["photo-p3-exif-1920x1280.jpg", "large-photo", photoP3Exif],
  ["gradient-sky-1600x900.png", "gradient", gradientSky],
  ["gradient-alpha-1024x1024.png", "gradient", gradientAlpha],
  ["gradient-16bit-1024x512.png", "gradient", gradient16Bit],
  ["artwork-glass-ui-1024x1024.png", "transparent-art", artworkGlassUi],
  ["artwork-sprites-1024x512.png", "transparent-art", artworkSprites],
  ["artwork-logo-exact-800x600.png", "transparent-art", artworkLogoExact],
  ["screenshot-ide-1920x1080.png", "screenshot", screenshotIde],
  ["screenshot-docs-1440x900.png", "screenshot", screenshotDocs],
  ["screenshot-chart-1280x720.png", "screenshot", screenshotChart],
  ["anim-spinner-256x256x8.png", "animation", animSpinner],
  ["anim-slides-640x360x4.png", "animation", animSlides],
  ["edge-noise-512x512.png", "edge-case", edgeNoise],
  ["edge-strip-2048x16.png", "edge-case", edgeStrip],
  ["edge-gray-1280x960.jpg", "edge-case", edgeGrayJpeg],
  ["edge-interlaced-800x600.png", "edge-case", edgeInterlaced],
];

export function extendedImages() {
  mkdirSync(DIR, { recursive: true });
  const version = digest(join(here, "extended.js"));
  const stampFile = join(DIR, "manifest.json");
  if (existsSync(stampFile)) {
    const cached = JSON.parse(readFileSync(stampFile, "utf8"));
    if (cached.version === version && cached.entries.every((e) => existsSync(join(DIR, e.name)) && digest(join(DIR, e.name)) === e.sha256)) {
      return cached.entries.map((e) => ({ ...e, path: join(DIR, e.name) }));
    }
  }
  const entries = GENERATORS.map(([name, category, make]) => {
    const bytes = make();
    const path = join(DIR, name);
    writeFileSync(path, bytes);
    return { name, category, bytes: bytes.length, sha256: hash(bytes) };
  });
  writeFileSync(stampFile, JSON.stringify({ version, entries }, null, 2) + "\n");
  return entries.map((e) => ({ ...e, path: join(DIR, e.name) }));
}

export function extendedApp(cwd, images) {
  mkdirSync(join(cwd, "assets"), { recursive: true });
  let changed;
  images.forEach(({ path }, i) => {
    const file = "assets/" + basename(path);
    copyFileSync(path, join(cwd, file));
    if (!changed && file.endsWith(".png")) changed = join(cwd, file);
    writeFileSync(join(cwd, "View" + i + ".jsx"), `import image from "./${file}";\nexport default () => <img src={image} alt="" />;\n`);
  });
  writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}\n');
  for (const name of [".oxlintrc.json", ".oxlintrc.base.json"]) {
    writeFileSync(join(cwd, name), '{"plugins":["react","typescript","oxc"],"rules":{}}\n');
  }
  return { files: images.length, measurable: images.length, changed, replacement: join(root, "example/src/assets/crystal-ball.png") };
}
