// Engine regressions and verification against the decoded, final bytes.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { verifier } from "../bench/engines/verify.js";
import { fill } from "../src/batch.js";
import { compile, instantiate } from "../src/blood.js";
import { cacheDir, key, read, write } from "../src/cache.js";
import { compress, convert, trapped } from "../src/engine.js";
import { dimensions, kind, pngChunks } from "../src/images.js";
import { animate, board, broken, chunk, fade, flatJpeg, gradient, noisy, plugin, project, starved } from "./helpers.js";

const { verify, pixels } = verifier();

/**
 * A `width` × `height` PNG with an alpha channel, opaque but for the pixel `clear` ([x, y]), if given:
 * RGBA (`type` 6) or gray and alpha (4), `depth` bits a sample, each row filtered with `filter` (0 to
 * 4, as PNG numbers them), in Adam7's passes when `interlaced`, deflated at `level`.
 */
function alpha({ width = 9, height = 7, type = 6, depth = 8, clear, filter = 4, interlaced = false, level = 6 } = {}) {
  const samples = type === 6 ? 4 : 2;
  const size = depth / 8;
  const pixel = samples * size;
  const top = 2 ** depth - 1;
  const passes = interlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const rows = [];
  for (const [x0, y0, dx, dy] of passes) {
    let above = null;
    for (let y = y0; y < height; y += dy) {
      const xs = [];
      for (let x = x0; x < width; x += dx) xs.push(x);
      if (xs.length === 0) break;
      const raw = Buffer.alloc(xs.length * pixel);
      xs.forEach((x, i) => {
        for (let s = 0; s < samples; s++) {
          const value = s < samples - 1 ? (x * 37 + y * 101 + s * 59) % (top + 1) : clear && x === clear[0] && y === clear[1] ? 0 : top;
          if (size === 1) raw[i * pixel + s] = value;
          else raw.writeUInt16BE(value, i * pixel + 2 * s);
        }
      });
      // filtered as an encoder does, from the bytes before filtering
      const out = Buffer.alloc(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const left = i >= pixel ? raw[i - pixel] : 0;
        const up = above ? above[i] : 0;
        const corner = above && i >= pixel ? above[i - pixel] : 0;
        const p = left + up - corner;
        const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner;
        out[i] = raw[i] - [0, left, up, (left + up) >> 1, paeth][filter];
      }
      rows.push(Buffer.from([filter]), out);
      above = raw;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, type, 0, 0, interlaced ? 1 : 0], 8);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows), { level })), chunk("IEND", Buffer.alloc(0))]);
}

test("all PNG filters, grayscale and RGBA alpha, 8 and 16 bits, with and without Adam7", () => {
  for (const filter of [0, 1, 2, 3, 4]) {
    for (const [type, depth, interlaced] of [[6, 8, false], [6, 16, false], [4, 8, false], [4, 16, true], [6, 8, true]]) {
      for (const clear of [undefined, [8, 6], [3, 5]]) {
        const input = alpha({ filter, type, depth, interlaced, clear });
        const output = compress(input, 100).output;
        const decoded = pixels(output);
        assert.equal(decoded.length, 9 * 7 * 4);
        for (let i = 0; i < 9 * 7; i++) {
          assert.equal(decoded[4 * i + 3], clear && i === clear[0] + 9 * clear[1] ? 0 : 255);
        }
        assert.ok(verify(input, output) > 99.99);
      }
    }
  }
});

test("the flat JPEG search stops at quality 1 and the transparent ramp compresses without a trap", () => {
  for (const [input, type] of [[flatJpeg(), "jpeg"], [fade(), "png"]]) {
    for (const target of [undefined, 0, 70, 85, 100]) {
      const { output, outcome, score } = compress(input, target);
      assert.equal(kind(output), type);
      assert.ok(output.length < input.length);
      assert.notEqual(outcome, "miss");
      assert.ok(score >= (target ?? 70));
      assert.ok(Math.abs(verify(input, output) - score) <= 0.00051);
      assert.equal(trapped(), false);
    }
  }
  const ramp = compress(fade());
  assert.equal(ramp.outcome, "lossless");
  assert.deepEqual(pixels(ramp.output), pixels(fade()));
  assert.equal(convert(fade(), "webp", 85).outcome, "hit");
  assert.equal(trapped(), false);
});

test("old permanent failures are remeasured, then the new successful entries are shared", async () => {
  const dir = project({ images: [], files: { "flat.jpg": flatJpeg(), "fade.png": fade() } });
  const files = ["flat.jpg", "fade.png"].map((name) => join(dir, name));
  const cache = cacheDir(dir);
  const request = { dir: cache, target: 85, files };
  for (const file of files) {
    const id = key(readFileSync(file), 85);
    write(cache, id, { skipped: "previous engine failed", failed: true, known: file.endsWith(".jpg") ? "flat" : "fade" });
    assert.equal(read(cache, id), null);
  }
  const first = await fill(request);
  assert.deepEqual([first.computed, first.failed, first.skipped], [2, 0, 0]);
  for (const file of files) {
    const input = readFileSync(file);
    const entry = read(cache, key(input, 85));
    assert.ok(entry.compressed < input.length && entry.score >= 85);
  }
  const again = await fill(request);
  assert.deepEqual([again.cached, again.computed, again.failed], [2, 0, 0]);
});

test("APNG keeps repeated frames, changed frames, each delay, the play count and a separate poster", () => {
  const base = animate(board());
  const chunks = [...pngChunks(base)];
  const signature = base.subarray(0, 8);
  const data = (type) => Buffer.from(chunks.find((c) => c.type === type).data);
  const alternate = [...pngChunks(board(100))].find((c) => c.type === "IDAT").data;
  for (const poster of [false, true]) {
    for (const changed of [false, true]) {
      let sequence = 0;
      const actl = data("acTL");
      actl.writeUInt32BE(3, 4);
      const parts = [signature, chunk("IHDR", data("IHDR")), chunk("acTL", actl)];
      if (poster) parts.push(chunk("IDAT", data("IDAT")));
      for (let i = 0; i < 2; i++) {
        const control = data("fcTL");
        control.writeUInt32BE(sequence++, 0);
        control.writeUInt16BE(i + 1, 20);
        parts.push(chunk("fcTL", control));
        if (poster || i) {
          const number = Buffer.alloc(4);
          number.writeUInt32BE(sequence++);
          parts.push(chunk("fdAT", Buffer.concat([number, changed && i ? alternate : data("IDAT")])));
        } else parts.push(chunk("IDAT", data("IDAT")));
      }
      const input = Buffer.concat([...parts, chunk("IEND", Buffer.alloc(0))]);
      const { output } = compress(input, 100);
      assert.ok(output.length < input.length);
      assert.deepEqual(dimensions(output, "png"), [64, 64, 2]);
      assert.deepEqual(pixels(input), pixels(output));
      // The verifier checks the delays, play count and poster flag too.
      assert.ok(verify(input, output) > 99.99);
    }
  }
});

test("the coordinator shares modules and each instance owns its own buffers", () => {
  const modules = compile();
  assert.ok(modules.blood instanceof WebAssembly.Module);
  assert.ok(modules.codecs instanceof WebAssembly.Module);
  const left = instantiate(modules);
  const right = instantiate(structuredClone(modules));
  const bytes = readFileSync(join(plugin, "example/src/assets/crystal-ball.png"));
  const original = Buffer.from(bytes);
  const first = left(bytes, 80, "png");
  const copy = Uint8Array.from(first.output);
  assert.throws(() => left(broken(), 80, "png"), Error);
  assert.throws(() => left([1], 80, "png"), TypeError);
  assert.throws(() => left(bytes, undefined, "avif"), /requires a target/);
  assert.throws(() => left(bytes, 80, "gif"), /invalid image format/);
  assert.throws(() => left(bytes, NaN, "png"), TypeError);
  assert.throws(() => left(bytes, 101, "png"), TypeError);
  assert.throws(() => right(bytes, -1, "png"), TypeError);
  const oversized = Buffer.from(bytes);
  oversized.writeUInt32BE(0x7fffffff, 16);
  assert.throws(() => left(oversized, 80, "png"), /too large/);
  left(gradient(384), 100, "png");
  assert.deepEqual(right(bytes, 80, "png"), first);
  assert.deepEqual(left(bytes, 80, "png"), first);
  assert.deepEqual(copy, first.output);
  assert.deepEqual(bytes, original);
});

test("a second palette can meet the target on flat art before the lossless fallback", () => {
  // Uneven color frequencies in 24 x 24 tiles, three pixels on a side.
  // Tempering the histogram alone scores 80.86. Preserving true counts
  // reaches 81 and fits in fewer bytes than the 1,921-byte lossless PNG.
  let state = 7;
  function next() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  }
  const colors = Array.from({ length: 512 }, () => [next() >>> 24, next() >>> 24, next() >>> 24]);
  const tiles = Array.from({ length: 24 * 24 }, () => colors[Math.floor(512 * (next() / 2 ** 32) ** 2)]);
  const raw = Buffer.alloc(217 * 72);
  for (let y = 0; y < 72; y++) {
    for (let x = 0; x < 72; x++) raw.set(tiles[Math.floor(y / 3) * 24 + Math.floor(x / 3)], y * 217 + 1 + x * 3);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(72, 0);
  header.writeUInt32BE(72, 4);
  header.set([8, 2], 8);
  const input = Buffer.concat([board().subarray(0, 8), chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
  const { outcome, score, output } = compress(input, 81);
  assert.equal(outcome, "hit");
  assert.ok(output.length < compress(input, 100).output.length);
  assert.ok(score >= 81);
  assert.ok(Math.abs(verify(input, output) - score) <= 0.00051);
});

test("one bounded pair of WASM memories reuses scratch space after hits, misses and refusals", () => {
  // A single full histogram needs over 3 MiB. Forty of them cannot fit
  // without reuse under starved()'s 37.5 MiB limit per WASM memory.
  const script = `
    import assert from "node:assert/strict";
    import { compile, instantiate } from "./src/blood.js";
    import { board, broken, flatJpeg, gradient, noisy } from "./test/helpers.js";
    const run = instantiate(compile());
    const inputs = [[noisy(), 100, "png"], [board(), undefined, "png"],
      [flatJpeg(64, 64), 70, "jpeg"], [gradient(32), 100, "webp"]];
    const expected = inputs.map(args => run(...args));
    assert.equal(expected[0].outcome, "miss");
    for (let n = 0; n < 40; n++) {
      assert.throws(() => run(broken(), 80, "png"), Error);
      inputs.forEach((args, i) => assert.deepEqual(run(...args), expected[i]));
    }
  `;
  const run = starved(plugin, "--input-type=module", "-e", script);
  assert.equal(run.status, 0, run.stderr);
});

test("mixed repeated jobs respect the floor and report scores for the final file", () => {
  for (const bytes of [noisy(), gradient(32), board(), fade(), noisy(32, 3)]) {
    for (const target of [undefined, 35.75, 80, 100]) {
      const { score, output, outcome } = compress(bytes, target);
      assert.ok(output.length <= bytes.length);
      if (outcome === "miss") assert.ok(score < (target ?? 70));
      else assert.ok(score >= (target ?? 70));
      assert.ok(Math.abs(verify(bytes, output) - score) <= 0.00051);
    }
  }
});
