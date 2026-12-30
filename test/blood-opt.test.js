// Differential, randomized, strip-parity and boundary tests for the optimized Blood engine.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";
import { verifier } from "../bench/engines/verify.js";
import { compile, instantiate } from "../src/blood.js";
import { dimensions, kind } from "../src/images.js";
import { animate, board, chunk, fade, gradient, noisy, plugin, shadow, starved, tight, withProfile } from "./helpers.js";

const { verify } = verifier();
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function makePng(width, height, rgbaFn, { level = 0, alpha = true } = {}) {
  const bpp = alpha ? 4 : 3;
  const stride = width * bpp + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = rgbaFn(x, y);
      const off = y * stride + 1 + x * bpp;
      raw[off] = r & 255;
      raw[off + 1] = g & 255;
      raw[off + 2] = b & 255;
      if (alpha) raw[off + 3] = a & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, alpha ? 6 : 2], 8);
  return Buffer.concat([SIG, chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level })), chunk("IEND", Buffer.alloc(0))]);
}

function makeMultiFrameApng(frames, width, height) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 6], 8);
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length, 0);
  actl.writeUInt32BE(0, 4);
  const parts = [SIG, chunk("IHDR", ihdr), chunk("acTL", actl)];
  let seq = 0;
  for (let f = 0; f < frames.length; f++) {
    const fctl = Buffer.alloc(26);
    fctl.writeUInt32BE(seq++, 0);
    fctl.writeUInt32BE(width, 4);
    fctl.writeUInt32BE(height, 8);
    fctl.writeUInt16BE(f + 1, 20);
    fctl.writeUInt16BE(20, 22);
    parts.push(chunk("fcTL", fctl));
    const idat = deflateSync(frames[f], { level: 1 });
    if (f === 0) parts.push(chunk("IDAT", idat));
    else {
      const num = Buffer.alloc(4);
      num.writeUInt32BE(seq++, 0);
      parts.push(chunk("fdAT", Buffer.concat([num, idat])));
    }
  }
  return Buffer.concat([...parts, chunk("IEND", Buffer.alloc(0))]);
}

function makeRawFrame(width, height, rgbaFn) {
  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = rgbaFn(x, y);
      const off = y * stride + 1 + x * 4;
      raw[off] = r & 255;
      raw[off + 1] = g & 255;
      raw[off + 2] = b & 255;
      raw[off + 3] = a & 255;
    }
  }
  return raw;
}

test("bounded strip mode produces byte-identical outputs to resident mode across PNG, APNG and WebP", () => {
  const modules = compile();
  const resident = instantiate(modules, { stripThreshold: Infinity });
  const striped = instantiate(modules, { stripThreshold: 0 });

  // 3-frame differing APNG with transparent regions and repeated unchanged pixels
  const apng3 = makeMultiFrameApng([
    makeRawFrame(48, 36, (x, y) => [x * 5, y * 7, (x + y) * 3, (x + y) % 9 === 0 ? 0 : 255]),
    makeRawFrame(48, 36, (x, y) => (x < 24 ? [x * 5, y * 7, (x + y) * 3, (x + y) % 9 === 0 ? 0 : 255] : [255 - x * 4, y * 6, 180, 192])),
    makeRawFrame(48, 36, (x, y) => (y < 18 ? [x * 5, y * 7, (x + y) * 3, (x + y) % 9 === 0 ? 0 : 255] : [40, x * 5, 255 - y * 6, 255])),
  ], 48, 36);

  const hero = readFileSync(join(plugin, "example/public/hero.png"));
  const ball = readFileSync(join(plugin, "example/src/assets/crystal-ball.png"));
  const diagram = readFileSync(join(plugin, "example/src/assets/diagram.png"));

  const cases = [
    ["hero", hero, [undefined, 80, 90]],
    ["crystal-ball", ball, [undefined, 80, 100]],
    ["diagram", diagram, [undefined, 90]],
    ["board", board(), [undefined, 100]],
    ["tight", tight(), [undefined, 80]],
    ["fade", fade(), [undefined, 85]],
    ["shadow", shadow(), [undefined, 80]],
    ["noisy", noisy(64, 11), [undefined, 80, 100]],
    ["gradient", gradient(64), [undefined, 90]],
    ["apng-2f", animate(board()), [undefined, 90, 100]],
    ["apng-3f", apng3, [undefined, 80, 90]],
    ["thin-1x1", makePng(1, 1, () => [120, 45, 200, 255]), [undefined, 80]],
    ["thin-1x23", makePng(1, 23, (_, y) => [y * 11, 255 - y * 10, (y * 17) & 255, y % 4 === 0 ? 0 : 255]), [undefined, 80]],
    ["thin-23x1", makePng(23, 1, (x) => [x * 11, (x * 7) & 255, 255 - x * 9, 255]), [undefined, 80]],
    ["odd-37x19", makePng(37, 19, (x, y) => [(x * 7) & 255, (y * 13) & 255, ((x ^ y) * 19) & 255, 255], { alpha: false }), [undefined, 80, 90]],
  ];

  for (const [label, bytes, targets] of cases) {
    for (const target of targets) {
      const r = resident(bytes, target, "png");
      const s = striped(bytes, target, "png");
      assert.equal(s.outcome, r.outcome, `${label} @${target}: outcome`);
      assert.equal(s.score, r.score, `${label} @${target}: score`);
      assert.equal(s.target, r.target, `${label} @${target}: target`);
      assert.equal(sha(s.output), sha(r.output), `${label} @${target}: bytes differ between resident and strip`);
    }
  }

  // Also verify WebP conversion (mode 2) parity between resident and strip
  for (const [label, bytes, target] of [["crystal-ball", ball, 85], ["board", board(), 80], ["fade", fade(), 85]]) {
    const r = resident(bytes, target, "webp");
    const s = striped(bytes, target, "webp");
    assert.deepEqual({ ...s, output: sha(s.output) }, { ...r, output: sha(r.output) }, `${label} webp`);
  }
});

test("randomized palettes, equidistant tie-breaking, flat dithered runs and cache stamp wrap-around are exact and deterministic", () => {
  const modules = compile();
  const a = instantiate(modules, { stripThreshold: Infinity });
  const b = instantiate(modules, { stripThreshold: 0 });

  // 1. Symmetric equidistant color grid to stress lowest-index tie-breaking in SIMD nearest search
  const tieGrid = makePng(64, 48, (x, y) => {
    if (y < 8) return [128, 128, 128, 255]; // exact midpoint of symmetric pairs
    const band = (x >> 2) % 8;
    const levels = [0, 36, 72, 108, 148, 184, 220, 255];
    const v = levels[band];
    const w = levels[(y >> 2) % 8];
    return [v, w, 255 - v, 255];
  }, { alpha: false });

  // 2. Flat background interrupted by sharp gradient strips (exercises flat zero-error run fast path & exit)
  const flatDithered = makePng(96, 64, (x, y) => {
    if (y % 8 === 0 && x >= 12 && x < 84) return [(x * 3) & 255, (y * 4) & 255, ((x + y) * 2) & 255, 255];
    if (x < 48) return [245, 245, 245, 255];
    return [30, 34, 42, 255];
  }, { alpha: false });

  // 3. Partial SIMD chunk palette sizes (1, 2, 3, 5, 7, 17, 65, 255, 256 colors + >256)
  const paletteCounts = [1, 2, 3, 5, 7, 17, 65, 255, 256, 400];
  let seed = 0x5eed1234;
  const next = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0));
  const synthetic = [
    ["tie-grid", tieGrid],
    ["flat-dithered", flatDithered],
    ...paletteCounts.map((k) => {
      const cols = Array.from({ length: k }, () => [next() >>> 24, next() >>> 24, next() >>> 24, k === 17 && (next() & 7) === 0 ? 0 : 255]);
      return [`pal-${k}`, makePng(48, 40, (x, y) => cols[(x + y * 48) % k], { alpha: k === 17 })];
    }),
  ];

  // Run >20 compressions sequentially on the same engine instances so the 4-bit cache stamp wraps around (>= 16)
  for (let pass = 0; pass < 2; pass++) {
    for (const [label, bytes] of synthetic) {
      for (const target of [undefined, 80, 90]) {
        const r = a(bytes, target, "png");
        const s = b(bytes, target, "png");
        assert.equal(sha(r.output), sha(s.output), `${label} pass=${pass} @${target}`);
        assert.equal(r.outcome, s.outcome);
        assert.equal(r.score, s.score);
        assert.equal(kind(r.output), "png");
        assert.deepEqual(dimensions(r.output, "png"), dimensions(bytes, "png"));
        assert.ok(r.output.length <= bytes.length);
        const checked = verify(bytes, r.output);
        if (r.outcome === "hit" || r.outcome === "miss") {
          assert.ok(Math.abs(checked - r.score) <= 0.00051, `${label} @${target}: ${r.score} vs ${checked}`);
        } else {
          assert.ok(checked > 99.99, `${label} @${target}: lossless score ${checked}`);
        }
        if (r.outcome === "hit") assert.ok(r.score >= (target ?? 70));
      }
    }
  }
});

test("lossless-first MISS fallback matches original-vs-candidate contract whether lossless shrinks or not", () => {
  const modules = compile();
  const run = instantiate(modules);
  // Stored-deflate 24-bit gradient: palette misses target 99, lossless shrinks original -> LOSSLESS
  const looseGrad = makePng(96, 96, (x, y) => [
    Math.round((x * 255) / 95),
    Math.round((y * 255) / 95),
    Math.round(((x + y) * 255) / 190),
    255,
  ], { level: 0, alpha: false });
  const resLoose = run(looseGrad, 99, "png");
  assert.equal(resLoose.outcome, "lossless");
  assert.equal(resLoose.score, 100);
  assert.ok(resLoose.output.length < looseGrad.length);
  assert.ok(verify(looseGrad, resLoose.output) > 99.99);

  // Incompressible random noise: palette misses target 99 and lossless cannot beat original -> MISS or ORIGINAL
  const looseNoisy = noisy(64, 99);
  const resNoisy = run(looseNoisy, 99, "png");
  assert.ok(["miss", "original"].includes(resNoisy.outcome));
  assert.ok(resNoisy.output.length <= looseNoisy.length);
  assert.ok(Math.abs(verify(looseNoisy, resNoisy.output) - resNoisy.score) <= 0.00051);
});

/** `png` (one IDAT chunk) with faults that viewers and slimdeer's decoder read past, and the lossless pass doesn't. */
function odd(png) {
  const start = png.indexOf("IDAT") - 4;
  const end = start + 12 + png.readUInt32BE(start);
  const data = png.subarray(start + 8, end - 4);
  const text = chunk("tEXt", Buffer.from("Comment\0made by hand"));
  text[text.length - 1] ^= 1;
  const adler = Buffer.from(data);
  adler[adler.length - 1] ^= 1;
  const long = deflateSync(Buffer.concat([inflateSync(data), Buffer.alloc(500)]), { level: 0 });
  const holding = (idat) => Buffer.concat([png.subarray(0, start), chunk("IDAT", idat), png.subarray(end)]);
  return {
    "a text chunk with a wrong checksum": Buffer.concat([png.subarray(0, start), text, png.subarray(start)]),
    "the same after the image data": Buffer.concat([png.subarray(0, end), text, png.subarray(end)]),
    "a wrong checksum inside the image data": holding(adler),
    "more rows than the picture": holding(long),
    "its last 4 bytes missing": png.subarray(0, png.length - 4),
  };
}

test("a PNG with faults only the lossless pass stops at keeps its palette result", () => {
  const run = instantiate(compile());
  const smooth = makePng(96, 96, (x, y) => [x * 2, y * 2, 128], { alpha: false });
  for (const [name, base] of Object.entries({ smooth, noisy: noisy(64, 7), flat: board() })) {
    for (const target of [undefined, 50, 99]) {
      const clean = run(base, target, "png");
      for (const [fault, input] of Object.entries(odd(base))) {
        const { outcome, output, score } = run(input, target, "png");
        const said = `${name} at ${target ?? "auto"}, ${fault}: ${outcome}`;
        assert.ok(["exact", "hit", "miss", "original"].includes(outcome), said);
        assert.ok(output.length <= input.length, said);
        // a clean file's lossless result has no counterpart here, any other stays
        if (["exact", "hit"].includes(clean.outcome)) assert.deepEqual([outcome, score, output.length], [clean.outcome, clean.score, clean.output.length], said);
        if (outcome === "original") assert.deepEqual(Buffer.from(output), Buffer.from(input), said);
      }
    }
  }
  const moving = animate(board());
  const input = odd(moving)["a text chunk with a wrong checksum"];
  assert.deepEqual(Buffer.from(run(input, 80, "png").output), Buffer.from(run(moving, 80, "png").output));
});

test("when the lossless pass can't read the original, it gives the original's size and leaves the candidate alone", () => {
  const codecs = new WebAssembly.Instance(compile().codecs).exports;
  const bytes = (at, length) => new Uint8Array(codecs.memory.buffer, at, length);
  const input = odd(board())["a text chunk with a wrong checksum"];
  const candidate = (first) => {
    const at = codecs.input(input.length);
    bytes(at, input.length).set(input);
    codecs.decode(0);
    const count = codecs.count();
    const pixels = Uint8Array.from(bytes(codecs.pixels(), count * 4));
    bytes(codecs.palette(), 8).set([10, 10, 10, 255, 250, 250, 250, 255]);
    bytes(codecs.indices(), count).set(Uint8Array.from({ length: count }, (_, i) => Number(pixels[i * 4] > 128)));
    codecs.encode_png(2);
    codecs.save();
    if (first) assert.equal(codecs.optimize(1), input.length);
    const size = codecs.optimize(0);
    codecs.save();
    assert.equal(codecs.error_len(), 0);
    const output = Buffer.from(bytes(codecs.output(), codecs.output_len()));
    assert.equal(output.length, size);
    codecs.reset();
    return output;
  };
  const output = candidate(true);
  assert.ok(output.length < 200);
  assert.deepEqual(output, candidate(false));
});

test("a JPEG's color profile doesn't change which quality is picked for it", () => {
  const run = instantiate(compile());
  const photo = readFileSync(join(plugin, "example/public/photo.jpg"));
  const profiled = withProfile(photo, "Display P3".padEnd(1800, " "));
  // both take the profile in one segment; the probes, written without it, once looked that much smaller
  const more = profiled.length - photo.length - 18;
  for (const target of [50, 60, 65, 80]) {
    const [plain, kept] = [photo, profiled].map((input) => run(input, target, "jpeg"));
    assert.deepEqual([kept.outcome, kept.score, kept.output.length], [plain.outcome, plain.score, plain.output.length + more]);
  }
});

test("large (>2 MP) PNG automatically uses bounded strips, matches resident output and stays under constrained memory", () => {
  // 1920x1200 = 2,304,000 pixels > STRIP_THRESHOLD (2,097,152)
  const big = makePng(1920, 1200, (x, y) => [
    ((x * 255) / 1920 + ((x ^ y) & 7)) & 255,
    ((y * 255) / 1200) & 255,
    (((x + y) * 127) / 3120) & 255,
    255,
  ], { level: 1, alpha: false });

  const modules = compile();
  const autoStrip = instantiate(modules);
  const resident = instantiate(modules, { stripThreshold: Infinity });
  const rStrip = autoStrip(big, 80, "png");
  const rRes = resident(big, 80, "png");
  assert.equal(rStrip.outcome, rRes.outcome);
  assert.equal(rStrip.score, rRes.score);
  assert.equal(sha(rStrip.output), sha(rRes.output));
  assert.ok(rStrip.output.length < big.length);

  // Also verify repeated forced-strip jobs stay cleanly within starved()'s 38.4 MiB WASM cap
  const script = `
    import assert from "node:assert/strict";
    import { compile, instantiate } from "./src/blood.js";
    import { animate, board, fade, noisy } from "./test/helpers.js";
    const run = instantiate(compile(), { stripThreshold: 0 });
    for (let i = 0; i < 15; i++) {
      for (const [img, t] of [[board(), 80], [fade(), 85], [noisy(64, 5), 90], [animate(board()), 100]]) {
        const res = run(img, t, "png");
        assert.ok(res.output.length > 0 && res.output.length <= img.length);
      }
    }
  `;
  const run = starved(plugin, "--input-type=module", "-e", script);
  assert.equal(run.status, 0, run.stderr);
});
