// Engine regressions and verification against the decoded, final bytes.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { verifier } from "../bench/engines/verify.js";
import { fill } from "../src/batch.js";
import { compile, instantiate } from "../src/blood.js";
import { cacheDir, key, read, write } from "../src/cache.js";
import { compress, convert, setWasmModule, trapped } from "../src/engine.js";
import { dimensions, kind, pngChunks, unsupported } from "../src/images.js";
import { shrinkImages } from "../src/shrinks.js";
import { animate, board, broken, chunk, cutPhoto, fade, flatJpeg, gradient, noisy, plugin, project, starved, withProfile } from "./helpers.js";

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

test("a JPEG of one color and a transparent ramp compress without a trap", () => {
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

/** codecs.wasm with the scorer's 14 (its color conversion multiplies by it) replaced by `value`: other scores, as an emulator's fault gives. */
function faulty(value) {
  const file = readFileSync(join(plugin, "engine/codecs.wasm"));
  const four = (number) => Buffer.from(Float32Array.of(number, number, number, number).buffer);
  const at = file.indexOf(four(14));
  assert.ok(at > 0, "the scorer's constant is there");
  four(value).copy(file, at);
  return { ...compile(), codecs: new WebAssembly.Module(file) };
}

test("on a machine that computes other scores, nothing is measured, written or cached, and the run ends saying so", async (t) => {
  const modules = faulty(15);
  assert.throws(() => instantiate(modules), (error) => error.broken && /computes wrong image scores here, so slimdeer stopped before using them/.test(error.message));
  const dir = project({ images: ["src/assets/crystal-ball.png"], files: { "flat.png": board() } });
  const cache = cacheDir(dir);
  const files = ["src/assets/crystal-ball.png", "flat.png"].map((file) => join(dir, file));
  setWasmModule(modules);
  try {
    // once for the run, not as each image's own failure, which the next run would try again
    await assert.rejects(fill({ files, dir: cache }), /computes wrong image scores here/);
    const output = join(dir, "out.png");
    const said = t.mock.method(console, "log", () => {});
    t.mock.method(console, "error", () => {});
    assert.equal(await shrinkImages([{ input: files[1] }], { output, workers: 1, json: true }), 1);
    assert.match(JSON.parse(said.mock.calls[0].arguments[0]).error, /computes wrong image scores here/);
    assert.equal(existsSync(output), false);
  } finally {
    setWasmModule(compile());
  }
  for (const file of files) assert.equal(read(cache, key(readFileSync(file))), null);
  const after = await fill({ files, dir: cache });
  assert.deepEqual([after.computed, after.failed], [2, 0]);
});

test("the scores are checked again after each image, by when V8 may have replaced the scorer's code", (t) => {
  const { Instance } = WebAssembly;
  let checks = 0;
  t.mock.method(WebAssembly, "Instance", function (module, imports) {
    const { exports } = new Instance(module, imports);
    if (!exports.self_check) return { exports };
    // right before the first image and after it, wrong after the second
    return { exports: { ...exports, self_check: () => ++checks <= 2 ? exports.self_check() : -1012.6 } };
  });
  const run = instantiate(compile());
  assert.ok(run(board(), 80, "png").output.length);
  assert.equal(checks, 2);
  assert.throws(() => run(board(), 80, "png"), (error) => error.broken && !(error instanceof WebAssembly.RuntimeError));
});

test("a score that isn't a number never becomes a perfect one", () => {
  const { self_check: check } = new WebAssembly.Instance(faulty(NaN).codecs).exports;
  assert.ok(Number.isNaN(check()));
});

test("an APNG's own default image doesn't count toward its size limit, as the header's check has it", () => {
  const u32 = (...values) => Buffer.concat(values.map((value) => Buffer.from([value >>> 24, value >>> 16, value >>> 8, value])));
  const frames = 14;
  const [width, height] = [1920, 1080];
  const idat = deflateSync(Buffer.alloc((width + 1) * height), { level: 1 });
  const animation = (poster) => {
    let sequence = 0;
    const parts = [board().subarray(0, 8), chunk("IHDR", Buffer.concat([u32(width, height), Buffer.from([8, 0, 0, 0, 0])])), chunk("acTL", u32(frames, 0))];
    if (poster) parts.push(chunk("IDAT", idat));
    for (let i = 0; i < frames; i++) {
      parts.push(chunk("fcTL", Buffer.concat([u32(sequence++, width, height, 0, 0), Buffer.from([0, 1, 0, 10, 0, 0])])));
      parts.push(poster || i ? chunk("fdAT", Buffer.concat([u32(sequence++), idat])) : chunk("IDAT", idat));
    }
    return Buffer.concat([...parts, chunk("IEND", Buffer.alloc(0))]);
  };
  // only decoded: compressing 31 MP takes half a minute
  const codecs = new WebAssembly.Instance(compile().codecs).exports;
  for (const poster of [false, true]) {
    const input = animation(poster);
    assert.equal(unsupported(input), null);
    const at = codecs.input(input.length);
    new Uint8Array(codecs.memory.buffer, at, input.length).set(input);
    codecs.decode(0);
    assert.equal(codecs.error_len(), 0);
    assert.equal(codecs.count(), width * height * (frames + Number(poster)));
    codecs.reset();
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

test("extreme dimensions, thin strips and odd sizes score accurately across opaque and alpha PNGs", () => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const synth = (w, h, withAlpha) => {
    const hdr = Buffer.alloc(13);
    hdr.writeUInt32BE(w, 0);
    hdr.writeUInt32BE(h, 4);
    hdr.set([8, withAlpha ? 6 : 2], 8);
    const bpp = withAlpha ? 4 : 3;
    const raw = Buffer.alloc((w * bpp + 1) * h);
    let seed = 12345;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const o = y * (w * bpp + 1) + 1 + x * bpp;
        raw[o] = ((x * 251) / Math.max(1, w) + (seed >>> 28)) & 255;
        raw[o + 1] = ((y * 251) / Math.max(1, h) + ((seed >>> 24) & 15)) & 255;
        raw[o + 2] = ((x + y) * 3 + ((seed >>> 20) & 31)) & 255;
        if (withAlpha) raw[o + 3] = (x + y) % 5 === 0 ? 0 : (x * 7 + y * 11) % 256;
      }
    }
    return Buffer.concat([sig, chunk("IHDR", hdr), chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
  };
  for (const [w, h] of [[1, 1], [1, 300], [300, 1], [3, 5], [7, 11], [8, 8], [15, 15], [63, 65], [255, 255], [257, 257]]) {
    for (const withAlpha of [false, true]) {
      const input = synth(w, h, withAlpha);
      for (const target of [undefined, 70, 80, 90, 100]) {
        const res = compress(input, target);
        assert.equal(kind(res.output), "png");
        assert.ok(res.output.length > 0 && res.output.length <= input.length);
        assert.deepEqual(dimensions(res.output, "png"), [w, h, 1]);
        const checked = verify(input, res.output);
        if (["hit", "miss"].includes(res.outcome)) {
          assert.ok(Math.abs(checked - res.score) <= 0.00051, `${w}x${h} alpha=${withAlpha} @ ${target}: ${res.score} vs ${checked}`);
        } else {
          assert.ok(checked > 99.99);
        }
        if (res.outcome === "hit") assert.ok(checked >= (target ?? 70) - 0.00051);
        assert.equal(trapped(), false);
      }
    }
  }
});

test("malformed PNG, JPEG and APNG inputs fail cleanly without trapping or corrupting subsequent jobs", () => {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const zeroIhdr = Buffer.alloc(13);
  zeroIhdr.set([8, 2], 8);
  const zeroPng = Buffer.concat([sig, chunk("IHDR", zeroIhdr), chunk("IDAT", deflateSync(Buffer.alloc(1))), chunk("IEND", Buffer.alloc(0))]);
  const badActl = Buffer.alloc(8);
  const zeroFramesApng = Buffer.concat([board().subarray(0, 33), chunk("acTL", badActl), board().subarray(33)]);
  const cmykJpeg = Buffer.from([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x14, 0x08, 0x00, 0x08, 0x00, 0x08, 0x04,
    1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 4, 0x11, 0, 0xff, 0xd9,
  ]);
  const run = instantiate(compile());
  const goodPng = board();
  const goodJpeg = readFileSync(join(plugin, "example/public/photo.jpg"));
  const expectedPng = run(goodPng, 80, "png");
  const expectedJpeg = run(goodJpeg, 80, "jpeg");
  for (const [bad, fmt] of [
    [Buffer.alloc(0), "png"],
    [Buffer.from("not an image"), "png"],
    [sig, "png"],
    [broken(), "png"],
    [zeroPng, "png"],
    [zeroFramesApng, "png"],
    [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x02]), "jpeg"],
    [Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x05, 0x08, 0x00, 0x01]), "jpeg"],
    [cmykJpeg, "jpeg"],
  ]) {
    assert.throws(() => run(bad, 80, fmt), Error);
  }
  assert.throws(() => compress(cutPhoto(0.2), 80), Error);
  // Same instance must still produce identical outputs after rejecting every malformed input.
  assert.deepEqual(run(goodPng, 80, "png"), expectedPng);
  assert.deepEqual(run(goodJpeg, 80, "jpeg"), expectedJpeg);
});

test("JPEG baseline-to-progressive search preserves non-sRGB ICC, reports exact progressive scores and fits under 38.4 MiB", () => {
  const photo = readFileSync(join(plugin, "example/public/photo.jpg"));
  const p3 = withProfile(photo, "Display P3");
  for (const target of [undefined, 70, 80, 90]) {
    const res = compress(p3, target);
    assert.equal(kind(res.output), "jpeg");
    assert.ok(res.output.length < p3.length);
    assert.ok(Buffer.from(res.output).includes("ICC_PROFILE"), "non-sRGB ICC profile lost");
    assert.ok(Math.abs(verify(p3, res.output) - res.score) <= 0.00051);
    if (res.outcome === "hit") assert.ok(res.score >= (target ?? 70));
  }
  // Streaming + sparse reference cache keeps 768x512 JPEG and WebP well below starved()'s 38.4 MiB WASM cap.
  const script = `
    import assert from "node:assert/strict";
    import { readFileSync } from "node:fs";
    import { compile, instantiate } from "./src/blood.js";
    const run = instantiate(compile());
    const bytes = readFileSync("./example/public/photo.jpg");
    const j = run(bytes, 80, "jpeg");
    const w = run(bytes, 80, "webp");
    assert.equal(j.outcome, "hit");
    assert.equal(w.outcome, "hit");
    assert.ok(j.output.length < bytes.length && w.output.length < bytes.length);
  `;
  const starvedRun = starved(plugin, "--input-type=module", "-e", script);
  assert.equal(starvedRun.status, 0, starvedRun.stderr);
});

test("batch measurement is deterministic across different worker counts", async () => {
  const images = ["src/assets/crystal-ball.png", "src/assets/diagram.png", "public/photo.jpg", "public/unused-fire.png"];
  const runWith = async (workers) => {
    const dir = project({ images });
    const cache = cacheDir(dir);
    const files = images.map((f) => join(dir, f));
    const res = await fill({ dir: cache, target: 80, files, workers });
    assert.equal(res.failed, 0);
    return files.map((file) => read(cache, key(readFileSync(file), 80)));
  };
  const single = await runWith(1);
  const parallel = await runWith(4);
  assert.deepEqual(parallel, single);
});
