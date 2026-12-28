// convert(): the engine's WebP and AVIF files, the images it turns down, and its panics.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { convert, trapped } from "../src/engine.js";
import { animate, fade, gradient, plugin } from "./helpers.js";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = gradient(32);

test("WebP and AVIF come out as files of their format", () => {
  const webp = Buffer.from(convert(png, "webp", 80).output);
  assert.equal(webp.toString("latin1", 0, 4), "RIFF");
  assert.equal(webp.toString("latin1", 8, 12), "WEBP");
  const avif = Buffer.from(convert(png, "avif", 80).output);
  assert.equal(avif.toString("latin1", 4, 12), "ftypavif");
});

test("lossless WebP rescues smooth PNG gradients, JPEG copies can still miss a high target", () => {
  for (const target of [50, 80, 100]) {
    const result = convert(png, "webp", target);
    assert.deepEqual([result.outcome, result.mode, result.score, result.target], ["hit", "lossless", 100, target]);
  }
  const photo = readFileSync(join(plugin, "example/public/photo.jpg"));
  const copy = convert(photo, "webp", 100);
  assert.equal(copy.mode, "lossy");
  assert.ok(copy.score < 100 && copy.outcome === "miss");
});

test("an AVIF is a hit exactly when its score, as reported, reaches the target asked for", () => {
  // One 10-bit setting first misses at quality 100 but hits at 99.
  // Even an extra 0.0004 in the request must turn that hit into a miss.
  const at = (side, target) => {
    const { outcome, score } = convert(gradient(side), "avif", target);
    return [outcome, score];
  };
  assert.deepEqual(at(20, 92.649), ["hit", 92.649]);
  assert.deepEqual(at(20, 92.6494), ["miss", 92.649]);
  assert.deepEqual(at(20, 92.65), ["miss", 92.649]);
  assert.deepEqual(at(24, 92.532), ["hit", 92.532]);
  assert.deepEqual(at(24, 92.5324), ["miss", 92.532]);
});

test("an animated PNG is turned down in the engine's words", () => {
  for (const [format, name] of [["webp", "WebP"], ["avif", "AVIF"]]) {
    assert.throws(() => convert(animate(png), format, 80), { refused: true, message: `animated PNGs can't be written as ${name} yet` });
  }
});

test("a caller's mistake is a TypeError, not the engine turning the image down", () => {
  for (const format of ["WEBP", "png", undefined]) assert.throws(() => convert(png, format, 80), TypeError);
  // the engine turns the bare signature down at once: without the check, these fail rather than hang
  // as a NaN target does on a real image
  for (const target of [NaN, Infinity, undefined, "80"]) assert.throws(() => convert(SIGNATURE, "webp", target), TypeError);
  for (const bytes of [undefined, null]) assert.throws(() => convert(bytes, "webp", 80), (error) => error instanceof TypeError && error.refused === undefined);
  assert.throws(() => convert(SIGNATURE, "avif", 80), { refused: true, message: "unexpected end of file" });
});

test("converting a PNG fading to transparent leaves the engine ready for another image", () => {
  const before = convert(png, "webp", 70);
  const copy = convert(fade(), "webp", 70);
  assert.ok(copy.score >= 70 && copy.output.length < fade().length);
  assert.equal(trapped(), false);
  assert.deepEqual(convert(png, "webp", 70), before);
});

test("an encoder short of memory is a failure the next run tries again, not the engine turning the image down", () => {
  const script = `import { readFileSync } from "node:fs";
import { convert } from ${JSON.stringify(pathToFileURL(join(plugin, "src", "engine.js")).href)};
try {
  convert(readFileSync(${JSON.stringify(join(plugin, "example", "public", "photo.jpg"))}), "webp", 80);
} catch (error) {
  console.log(JSON.stringify({ message: error.message, refused: error.refused ?? false }));
}
`;
  // 100 pages of 64 KiB: libwebp's own allocation fails, where more stop the engine (helpers.js starved())
  const run = spawnSync(process.execPath, ["--wasm-max-mem-pages=100", "--input-type=module", "-e", script], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const message = "slimdeer couldn't write this image as WebP: the engine stopped on this image (out of memory or a bug); it is tried again on the next run, and if it stops again, please report it at https://github.com/lndgalante/oxlint-plugin-slimdeer/issues";
  assert.deepEqual(JSON.parse(run.stdout), { message, refused: false });
});
