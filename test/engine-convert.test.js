// convert(): the engine's WebP and AVIF files, the images it turns down, and its panics.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { convert } from "../src/engine.js";
import { animate, fade, gradient, plugin, project } from "./helpers.js";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const png = gradient(32);

test("WebP and AVIF come out as files of their format", () => {
  const webp = Buffer.from(convert(png, "webp", 80).output);
  assert.equal(webp.toString("latin1", 0, 4), "RIFF");
  assert.equal(webp.toString("latin1", 8, 12), "WEBP");
  const avif = Buffer.from(convert(png, "avif", 80).output);
  assert.equal(avif.toString("latin1", 4, 12), "ftypavif");
});

test("a WebP is a hit exactly when its score reaches the target asked for", () => {
  // the gradient reaches 50 as WebP, not 80
  assert.deepEqual([50, 80].map((target) => convert(png, "webp", target).outcome), ["hit", "miss"]);
  // heart.png's palette scores 87.608, which its lossless WebP keeps; the engine reports the target as 87.61
  const heart = convert(readFileSync(join(plugin, "example", "src", "assets", "heart.png")), "webp", 87.608);
  assert.deepEqual([heart.outcome, heart.mode, heart.score, heart.target], ["hit", "lossless", 87.608, 87.61]);
});

test("an AVIF is a hit exactly when its score, as reported, reaches the target asked for", () => {
  // the engine's own outcome compares the score before its report rounds it to 3 decimals: it calls
  // the first file a miss at 92.649, and the third a hit at 89.5374
  const at = (side, target) => {
    const { outcome, score } = convert(gradient(side), "avif", target);
    return [outcome, score];
  };
  assert.deepEqual(at(20, 92.649), ["hit", 92.649]);
  assert.deepEqual(at(20, 92.65), ["miss", 92.649]);
  assert.deepEqual(at(24, 89.537), ["hit", 89.537]);
  assert.deepEqual(at(24, 89.5374), ["miss", 89.537]);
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

test("a panic is reported as the engine stopping, and leaves the engine trapped", () => {
  // in a process of its own: a panic leaves the thread's engine holding memory it can't free
  const dir = project({ images: [], files: { "fade.png": fade() } });
  const script = `import { readFileSync } from "node:fs";
import { convert, trapped } from ${JSON.stringify(pathToFileURL(join(plugin, "src", "engine.js")).href)};
try {
  convert(readFileSync(${JSON.stringify(join(dir, "fade.png"))}), "webp", 70);
} catch (error) {
  console.log(JSON.stringify({ message: error.message, refused: error.refused, known: error.known, trapped: trapped() }));
}
`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const message = "slimdeer couldn't write this image as WebP: the engine stopped on this image (out of memory or a bug)";
  // a known bug of the engine (known.js), which the lines then say plainly
  assert.deepEqual(JSON.parse(run.stdout), { message, known: "fade", trapped: true });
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
  const message = "slimdeer couldn't write this image as WebP: WebP encoding failed: out of memory (1); it is tried again on the next run, and if it stops again, please report it at https://github.com/heydeer/slimdeer/issues";
  assert.deepEqual(JSON.parse(run.stdout), { message, refused: false });
});
