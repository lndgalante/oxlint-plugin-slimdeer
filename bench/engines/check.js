// Explicit, offline tests after npm run build:engines. No toolchains or
// generated modules are required by the regular npm test suite.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { deflateSync } from "node:zlib";
import { animate, board, broken, chunk, fade, flatJpeg, gradient, heights, oxlint, shadow, tight, withDiagram, withProfile } from "../../test/helpers.js";
import { dimensions, kind, pngChunk } from "../../src/images.js";
import { finalBytes, marked } from "../../src/marker.js";
import { hash, names, root, stage } from "./lab.js";

const dir = mkdtempSync(join(tmpdir(), "slimdeer-engines-test-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const plugins = { ...stage(dir), production: root };
const load = (name, file) => import(pathToFileURL(join(plugins[name], file)));
const image = (file) => readFileSync(join(root, "example", file));
const { compress: reference } = await load("slimdeer", "src/engine.js");
const photo = image("public/photo.jpg");
const icon = image("src/assets/crystal-ball.png");
const { c, open, verify } = (await load("blood", "engine/slimdeer_wasm.js")).codecs();
const engines = await Promise.all(names.slice(1).map((name) => load(name, "src/engine.js")));

function compare(input, target) {
  const before = hash(input);
  const [a, b] = engines.map((e) => e.compress(input, target));
  assert.equal(hash(input), before);
  assert.equal(a.outcome, b.outcome);
  assert.equal(a.score, b.score);
  assert.equal(hash(a.output), hash(b.output));
  assert.equal(kind(a.output), kind(input));
  assert.ok(a.output.length <= input.length);
  assert.deepEqual(dimensions(a.output, kind(input)), dimensions(input, kind(input)));
  if (a.outcome === "original") assert.ok(input.equals(a.output));
  if (a.outcome === "hit") assert.ok(a.score >= (target ?? 69.5));
  if (a.outcome === "miss") assert.ok(a.score < (target ?? 70));
  const measured = verify(input, a.output);
  assert.ok(Math.abs(a.score - measured) < 0.00051, "reported " + a.score + ", measured " + measured);
  return a;
}

test("both searches emit the same decodable files at automatic and explicit targets", () => {
  for (const target of [undefined, 80]) {
    const png = compare(icon, target);
    assert.equal(png.outcome, "hit");
    assert.equal(png.output[25], 3);
    assert.ok(pngChunk(png.output, "tRNS"));
    const jpeg = compare(photo, target);
    assert.equal(jpeg.outcome, "hit");
    assert.equal(hash(jpeg.output), hash(reference(photo, target).output));
  }
});

test("exact palettes, hard targets, transparent pixels and already-small files", () => {
  assert.equal(compare(board(), 100).outcome, "exact");
  assert.equal(compare(gradient(96), 100).outcome, "miss");
  assert.equal(compare(image("src/assets/heart.png")).outcome, "original");
  compare(gradient(64), 0);
  compare(shadow(), 80.25);
  compare(tight(), 95);
  compare(fade(), 85);
  compare(heights(), 80);
  compare(flatJpeg(128, 96));
});

test("dithering to zero alpha works with no reserved transparent entry", () => {
  // Six faint pixels share one histogram bin. Diffusing the first one's
  // error makes the second's adjusted alpha zero. The last palette entry
  // is an unrelated opaque color because the input has no zero alpha.
  const header = Buffer.alloc(13);
  header.writeUInt32BE(128, 0);
  header.writeUInt32BE(128, 4);
  header.set([8, 6], 8);
  const raw = Buffer.alloc(513 * 128);
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      const rgba = y === 0 && x < 6 ? [128, 128, 128, x < 2 ? 1 : 15] : [x * 2, y * 2, 128, 255];
      raw.set(rgba, 513 * y + 1 + 4 * x);
    }
  }
  const input = Buffer.concat([icon.subarray(0, 8), chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
  const result = compare(input, 40);
  assert.equal(result.outcome, "hit");
  open(result.output);
  const pixels = new Uint8Array(c.memory.buffer, c.pixels(), 24);
  for (let i = 3; i < pixels.length; i += 4) assert.ok(pixels[i] < 32, "alpha " + pixels[i]);
  c.reset();
});

test("retains APNG frames and delays when frames differ", () => {
  const a = animate(board());
  const pos = a.indexOf("fdAT") - 4;
  const other = board(100);
  const data = other.indexOf("IDAT");
  const frame = chunk("fdAT", Buffer.concat([Buffer.from([0, 0, 0, 2]), other.subarray(data + 4, data + 4 + other.readUInt32BE(data - 4))]));
  const input = Buffer.concat([a.subarray(0, pos), frame, a.subarray(pos + 12 + a.readUInt32BE(pos))]);
  const { output } = compare(input, 90);
  assert.ok(output.length < input.length);
  assert.equal(dimensions(output, "png")[2], 2);
  assert.deepEqual(pngChunk(output, "fcTL")?.subarray(20, 24), Uint8Array.from([0, 1, 0, 10]));
});

test("WebP and AVIF copies use the requested target and retain JPEG color profiles", () => {
  const p3 = withProfile(flatJpeg(128, 96), "Display P3");
  for (const format of ["webp", "avif"]) {
    for (const bytes of [board(), gradient(32), p3]) {
      const [a, b] = engines.map((engine) => engine.convert(bytes, format, 80));
      assert.deepEqual(a, b);
      assert.equal(a.target, 80);
      assert.equal(a.outcome, "hit");
      assert.ok(a.score >= 80);
      const output = Buffer.from(a.output);
      if (format === "webp") {
        assert.equal(output.toString("ascii", 8, 12), "WEBP");
        assert.equal(a.mode, bytes === p3 ? "lossy" : "lossless");
      } else {
        assert.equal(output.toString("ascii", 4, 12), "ftypavif");
      }
      if (bytes === p3) assert.ok(output.includes(Buffer.from("Display P3", "utf16le").swap16()));
    }
    for (const engine of engines) assert.throws(() => engine.convert(animate(board()), format, 80), { refused: true });
  }
});

test("local CLIs can write copies without changing the input", () => {
  const cwd = mkdtempSync(join(dir, "cli-"));
  writeFileSync(join(cwd, "package.json"), "{}");
  const bytes = board();
  writeFileSync(join(cwd, "board.png"), bytes);
  for (const format of ["webp", "avif"]) {
    const expected = Buffer.from(engines[0].convert(bytes, format, 80).output);
    for (const name of names.slice(1)) {
      const file = name + "." + format;
      const result = spawnSync(process.execPath, [join(plugins[name], "bin/slimdeer.js"), "board.png", "-o", file, "--target", "80"],
        { cwd, encoding: "utf8", timeout: 60000 });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(readFileSync(join(cwd, file)), expected);
      assert.deepEqual(readFileSync(join(cwd, "board.png")), bytes);
    }
  }
});

test("metadata and markers in the real plugin worker, recovery after a damaged image", async () => {
  for (const name of names.slice(1)) {
    const api = await load(name, "src/api.js");
    try {
      await assert.rejects(api.compress(broken()), /damaged|read/);
      await assert.rejects(api.compress(icon, { target: NaN }), TypeError);
      for (const input of [withDiagram(board()), withProfile(photo, "Display P3")]) {
        const { output, outcome } = await api.compress(input, { target: 80 });
        assert.ok(marked(output));
        assert.ok(output.length < input.length);
        assert.deepEqual(output, Buffer.from(finalBytes(input, engines[0].compress(input, 80))));
        if (kind(input) === "jpeg") assert.ok(output.includes("ICC_PROFILE"));
        else assert.ok(output.includes("mxfile"));
        assert.notEqual(outcome, "miss");
        assert.equal((await api.compress(output)).outcome, "marked");
      }
    } finally {
      await api.close();
    }
  }
});

test("switching engines in one Oxlint project never reuses another engine's cache", () => {
  const cwd = mkdtempSync(join(dir, "app-"));
  writeFileSync(join(cwd, "package.json"), "{}");
  writeFileSync(join(cwd, "logo.png"), board());
  writeFileSync(join(cwd, "index.js"), 'import logo from "./logo.png"; export { logo };');
  for (const name of Object.keys(plugins)) {
    writeFileSync(join(cwd, ".oxlintrc.json"), JSON.stringify({
      jsPlugins: [join(plugins[name], "src/index.js")], rules: { "slimdeer/compressible-image": "warn" },
    }));
    for (const cold of [true, false]) {
      const { found, stderr } = oxlint(cwd);
      assert.equal(stderr.includes("measured 1 image in"), cold, stderr);
      assert.equal(found.length, 1);
    }
  }
});

test("the matching CLI writes exactly the image flagged by Oxlint at its configured target", async () => {
  const referenceHash = hash(finalBytes(icon, reference(icon, 80)));
  for (const name of [...names.slice(1), "production"]) {
    const { compress } = await load(name, "src/engine.js");
    const expected = Buffer.from(finalBytes(icon, compress(icon, 80)));
    assert.ok(marked(expected));
    assert.notEqual(hash(expected), referenceHash);
    const cwd = mkdtempSync(join(dir, "flagged-"));
    writeFileSync(join(cwd, "package.json"), "{}");
    writeFileSync(join(cwd, "icon.png"), icon);
    writeFileSync(join(cwd, "index.js"), 'import icon from "./icon.png"; export { icon };');
    writeFileSync(join(cwd, ".oxlintrc.json"), JSON.stringify({
      jsPlugins: [join(plugins[name], "src/index.js")], rules: { "slimdeer/compressible-image": ["warn", { target: 80 }] },
    }));
    assert.equal(oxlint(cwd).found.length, 1);
    const { readFlagged } = await load(name, "src/flagged.js");
    const list = readFlagged(cwd);
    assert.equal(list?.length, 1);
    assert.equal(list[0].target, 80);
    assert.ok(!list[0].changed);
    assert.deepEqual(readFileSync(join(cwd, "icon.png")), icon);
    const result = spawnSync(process.execPath, [join(plugins[name], "bin/slimdeer.js"), "--flagged"],
      { cwd, encoding: "utf8", timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(readFileSync(join(cwd, "icon.png")), expected);
    assert.equal(oxlint(cwd).found.length, 0);
  }
});
