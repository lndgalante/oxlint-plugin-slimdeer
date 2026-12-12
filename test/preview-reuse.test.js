// Shrinking or writing WebP/AVIF copies after --review reuses verified previews instead of running
// the engine again, and falls back to the engine if a preview is missing, altered, or a symlink.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cacheDir, convertKey, key, read } from "../src/cache.js";
import { convertImage } from "../src/convert.js";
import { digest, readPreview } from "../src/previews.js";
import { shrink } from "../src/shrink.js";
import { board, project, slimdeer } from "./helpers.js";

function damage(bytes) {
  const corrupted = Buffer.from(bytes);
  corrupted[Math.floor(bytes.length / 2)] ^= 1;
  return corrupted;
}

test("shrink reuses a verified --review preview byte for byte, and falls back if altered or symlinked", (t) => {
  const dir = project({ images: [], files: { "a.png": board(1), "b.png": board(2) } });
  const a = join(dir, "a.png");
  const b = join(dir, "b.png");
  const originalA = readFileSync(a);
  const originalB = readFileSync(b);

  // Run --review to generate previews and local cache entries.
  const reviewed = slimdeer(dir, "--review");
  assert.equal(reviewed.status, 0, reviewed.stderr);
  const reviewDir = join(cacheDir(dir), "review");
  const keyA = key(originalA);
  const keyB = key(originalB);
  const previewA = join(reviewDir, `${keyA}.png`);
  const previewB = join(reviewDir, `${keyB}.png`);
  const expectedA = readFileSync(previewA);
  const expectedB = readFileSync(previewB);

  // Shrinking a.png reuses the verified preview without changing the bytes produced.
  const entryA = read(cacheDir(dir), keyA);
  assert.equal(entryA.previewHash, digest(expectedA));
  assert.throws(() => shrink(a, a, undefined, undefined, undefined, { key: keyA }), /differs from preview/);
  assert.throws(() => shrink(a, a, undefined, undefined, undefined, { key: keyA, previewHash: digest(damage(expectedA)) }), /differs from preview/);
  assert.deepEqual(readFileSync(a), originalA);
  assert.equal(readPreview(previewA, expectedA.length, undefined), null);
  assert.deepEqual(readPreview(previewA, expectedA.length, entryA.previewHash), expectedA);
  const prevCwd = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(prevCwd));
  const shrunkA = shrink("a.png", "a.png");
  assert.equal(shrunkA.written, entryA.compressed);
  assert.deepEqual(readFileSync(a), expectedA);

  // The length, header and mark survive this change. The contents must still be verified.
  writeFileSync(previewB, damage(expectedB));
  assert.equal(readPreview(previewB, expectedB.length, digest(expectedB)), null);
  const shrunkB = shrink("b.png", "b.png");
  assert.equal(shrunkB.written, expectedB.length);
  assert.deepEqual(readFileSync(b), expectedB);

  // Symlinked preview is never trusted: falls back cleanly.
  const c = join(dir, "c.png");
  writeFileSync(c, originalA);
  const other = join(dir, "other.png");
  writeFileSync(other, expectedA);
  rmSync(previewA, { force: true });
  try {
    symlinkSync(other, previewA);
  } catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") return;
    throw error;
  }
  const shrunkC = shrink("c.png", "c.png");
  assert.deepEqual(readFileSync(c), expectedA);
  assert.equal(shrunkC.written, expectedA.length);
});

test("convertImage reuses a verified --review --format webp preview, and falls back when invalid", (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  const original = readFileSync(file);

  const reviewed = slimdeer(dir, "--review", "--format", "webp");
  assert.equal(reviewed.status, 0, reviewed.stderr);
  const reviewDir = join(cacheDir(dir), "review");
  const own = read(cacheDir(dir), key(original));
  const ck = convertKey(original, own.score, "webp");
  const previewPath = join(reviewDir, `${ck}.webp`);
  const expected = readFileSync(previewPath);
  assert.ok(readdirSync(reviewDir).includes(`${ck}.webp`));

  const prevCwd = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(prevCwd));

  const reviewedBytes = { key: key(original), previewHash: digest(damage(expected)) };
  assert.throws(() => convertImage(file, "blocked.webp", { format: "webp", mode: "sibling", reviewed: reviewedBytes }), /differs from preview/);
  assert.ok(!readdirSync(dir).includes("blocked.webp"));

  // Sibling write reuses the preview byte for byte.
  const written = convertImage("src/assets/crystal-ball.png", "src/assets/crystal-ball.webp", { format: "webp", mode: "sibling" });
  assert.equal(written.status, "written");
  assert.deepEqual(readFileSync(join(dir, "src/assets/crystal-ball.webp")), expected);

  // A one-bit edit keeps the WebP header and length.
  assert.equal(read(cacheDir(dir), ck).previewHash, digest(expected));
  writeFileSync(previewPath, damage(expected));
  const out = join(dir, "fallback.webp");
  mkdirSync(join(dir, "sub"), { recursive: true });
  copyFileSync(file, join(dir, "sub/ball.png"));
  const fallback = convertImage("sub/ball.png", out, { format: "webp", mode: "named" });
  assert.equal(fallback.status, "written");
  assert.deepEqual(readFileSync(out), expected);
});

test("shrink and convertImage reuse --review previews even when custom cacheDir / --cache-dir was used", (t) => {
  const dir = project({
    images: ["src/assets/crystal-ball.png"],
    files: {
      "public/a.png": board(1),
      "src/app.js": 'export const a = "/a.png";\n',
      ".oxlintrc.json": JSON.stringify({
        jsPlugins: [join(process.cwd(), "src/index.js")],
        rules: { "slimdeer/compressible-image": "warn" },
        settings: { slimdeer: { cacheDir: ".slimdeer" } },
      }),
    },
  });

  // Review with --cache-dir .slimdeer mirrors <key>.json into node_modules/.cache/slimdeer next to review/.
  const reviewed = slimdeer(dir, "--review", "public/a.png", "--cache-dir", ".slimdeer");
  assert.equal(reviewed.status, 0, reviewed.stderr);
  const origBytes = readFileSync(join(dir, "public/a.png"));
  const k = key(origBytes);
  assert.ok(read(cacheDir(dir), k), "local cache next to review/ holds the mirrored measurement");

  const prevCwd = process.cwd();
  process.chdir(dir);
  t.after(() => process.chdir(prevCwd));
  const previewBytes = readFileSync(join(cacheDir(dir), "review", `${k}.png`));
  const shrunk = shrink("public/a.png", "public/a.png");
  assert.equal(shrunk.written, previewBytes.length);
  assert.deepEqual(readFileSync(join(dir, "public/a.png")), previewBytes);

  // Same for --review --format webp --cache-dir .slimdeer.
  const reviewedWebp = slimdeer(dir, "--review", "src/assets/crystal-ball.png", "--format", "webp", "--cache-dir", ".slimdeer");
  assert.equal(reviewedWebp.status, 0, reviewedWebp.stderr);
  const ballBytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  const own = read(cacheDir(dir), key(ballBytes));
  assert.ok(own, "local cache mirrors same-format entry for copy reuse");
  const ck = convertKey(ballBytes, own.score, "webp");
  assert.ok(read(cacheDir(dir), ck), "local cache mirrors conversion entry for copy reuse");
});
