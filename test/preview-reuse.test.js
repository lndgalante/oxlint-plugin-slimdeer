// Shrinking or writing WebP/AVIF copies after --review reuses verified previews instead of running
// the engine again, and falls back to the engine if a preview is missing, altered, or a symlink.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cacheDir, convertKey, key, read, write } from "../src/cache.js";
import { convertImage } from "../src/convert.js";
import { compress } from "../src/engine.js";
import { finalBytes } from "../src/marker.js";
import { digest, readPreview } from "../src/previews.js";
import { shrink } from "../src/shrink.js";
import { board, oxlint, project, slimdeer } from "./helpers.js";

// CI keeps no previews of a check or a lint, and these tests run there too
delete process.env.CI;

const keptIn = (dir) => (existsSync(join(cacheDir(dir), "previews")) ? readdirSync(join(cacheDir(dir), "previews")).sort() : []);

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

test("--review shows what --check compressed in each package, without compressing it again", () => {
  const dir = project({ images: [], files: { "packages/a/package.json": "{}", "packages/a/a.png": board(1), "packages/b/package.json": "{}", "packages/b/b.png": board(2) } });
  const packages = ["a", "b"].map((name) => join(dir, "packages", name));
  const names = packages.map((folder, i) => `${key(readFileSync(join(folder, `${"ab"[i]}.png`)))}.png`);
  assert.equal(slimdeer(dir, "--check", "packages/a", "packages/b").status, 1);
  assert.deepEqual(packages.map(keptIn), names.map((name) => [name]));
  assert.deepEqual(keptIn(dir), []);
  const kept = packages.map((folder, i) => readFileSync(join(cacheDir(folder), "previews", names[i])));

  const review = slimdeer(dir, "--review", "packages/a", "packages/b");
  assert.equal(review.status, 0, review.stderr);
  // nothing was left to write
  assert.equal(review.stderr, "");
  assert.deepEqual(names.map((name) => readFileSync(join(cacheDir(dir), "review", name))), kept);
  // moved, not copied: one image takes its room once
  assert.deepEqual(packages.map(keptIn), [[], []]);
  assert.equal(slimdeer(dir, "packages/a/a.png", "packages/b/b.png").status, 0);
  assert.deepEqual(packages.map((folder, i) => readFileSync(join(folder, `${"ab"[i]}.png`))), kept);
});

test("a shrink right after --check writes what the check kept, then lets it go, and compresses anew if it was damaged", () => {
  const images = { "a.png": board(1), "b.png": board(2) };
  const dir = project({ images: [], files: images });
  assert.equal(slimdeer(dir, "--check").status, 1);
  const folder = join(cacheDir(dir), "previews");
  const [a, b] = Object.values(images).map((bytes) => ({ bytes, k: key(bytes), path: join(folder, `${key(bytes)}.png`) }));
  assert.deepEqual(readFileSync(a.path), finalBytes(a.bytes, compress(a.bytes)));
  // another image's shrink in its place, which only a reused preview could give
  const other = finalBytes(board(9), compress(board(9)));
  writeFileSync(a.path, other);
  write(cacheDir(dir), a.k, { ...read(cacheDir(dir), a.k), compressed: other.length, previewHash: digest(other) });
  writeFileSync(b.path, damage(readFileSync(b.path)));
  assert.equal(slimdeer(dir, "a.png", "b.png").status, 0);
  assert.deepEqual(readFileSync(join(dir, "a.png")), other);
  assert.deepEqual(readFileSync(join(dir, "b.png")), finalBytes(b.bytes, compress(b.bytes)));
  assert.deepEqual(keptIn(dir), []);
});

test("--review --flagged reuses what the lint compressed, whose digest a committed cache folder never holds", () => {
  const image = board(1);
  const dir = project({ images: [], files: { "public/a.png": image, "src/a.js": 'export const a = "/a.png";\n' } });
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify({ ...config, settings: { slimdeer: { cacheDir: ".slimdeer" } } }));
  assert.equal(oxlint(dir, "src").found.length, 1);
  assert.deepEqual(keptIn(dir), [`${key(image)}.png`]);
  assert.equal(read(join(dir, ".slimdeer"), key(image)).previewHash, undefined);
  const review = slimdeer(dir, "--review", "--flagged");
  assert.equal(review.status, 0, review.stderr);
  assert.equal(review.stderr, "");
});

test("--check --format keeps the copies it lists alone, for --review --format to show", () => {
  // the photo's copy saves too little beyond its shrink to be listed
  const dir = project({ images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  assert.equal(slimdeer(dir, "--check", "--format", "webp").status, 1);
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  assert.deepEqual(keptIn(dir), [`${convertKey(bytes, read(cacheDir(dir), key(bytes)).score, "webp")}.webp`]);
  const review = slimdeer(dir, "--review", "--format", "webp");
  assert.equal(review.status, 0, review.stderr);
  assert.doesNotMatch(review.stderr, /writing/);
});

test("--check keeps no preview in CI or through a link, and checks all the same where it can't write one", (t) => {
  const files = { "a.png": board(1) };
  const kept = [];
  for (const value of ["true", "false"]) {
    const ci = project({ images: [], files });
    process.env.CI = value;
    try {
      assert.equal(slimdeer(ci, "--check").status, 1);
    } finally {
      delete process.env.CI;
    }
    kept.push(keptIn(ci).length);
  }
  assert.deepEqual(kept, [0, 1]);

  const blocked = project({ images: [], files });
  mkdirSync(cacheDir(blocked), { recursive: true });
  writeFileSync(join(cacheDir(blocked), "previews"), "someone's file");
  const check = slimdeer(blocked, "--check");
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stdout, /^a\.png: could be/m);
  assert.equal(readFileSync(join(cacheDir(blocked), "previews"), "utf8"), "someone's file");

  const linked = project({ images: [], files });
  mkdirSync(cacheDir(linked), { recursive: true });
  mkdirSync(join(linked, "elsewhere"));
  try {
    symlinkSync(join(linked, "elsewhere"), join(cacheDir(linked), "previews"), "junction");
  } catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") return t.skip("no links here");
    throw error;
  }
  assert.equal(slimdeer(linked, "--check").status, 1);
  assert.deepEqual(readdirSync(join(linked, "elsewhere")), []);
});

test("what --check keeps stays under its limit, the oldest going first", () => {
  const dir = project({ images: [], files: { "a.png": board(1) } });
  const folder = join(cacheDir(dir), "previews");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${"0".repeat(64)}.png`), Buffer.alloc(200_000));
  utimesSync(join(folder, `${"0".repeat(64)}.png`), 1, 1);
  writeFileSync(join(folder, "notes.txt"), Buffer.alloc(200_000));
  process.env.SLIMDEER_PREVIEW_BYTES = "200000";
  try {
    assert.equal(slimdeer(dir, "--check").status, 1);
  } finally {
    delete process.env.SLIMDEER_PREVIEW_BYTES;
  }
  // a file slimdeer didn't write is never deleted
  assert.deepEqual(keptIn(dir), [`${key(board(1))}.png`, "notes.txt"].sort());
});

test("a batch keeps the previews near their limit as it goes, not only once it ends", () => {
  const dir = project({ images: [] });
  const script = `
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { wrote } from ${JSON.stringify(new URL("../src/previews.js", import.meta.url).href)};
mkdirSync("previews");
let most = 0;
for (let i = 0; i < 30; i++) {
  writeFileSync(join("previews", String(i).padStart(64, "0") + ".png"), Buffer.alloc(1000));
  wrote("previews", 1000);
  most = Math.max(most, readdirSync("previews").length);
}
console.log(most);`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: dir, encoding: "utf8", env: { ...process.env, SLIMDEER_PREVIEW_BYTES: "10000" } });
  assert.equal(run.stdout.trim(), "10", run.stderr);
});

test("a committed cache folder refilled from the local one still knows slimdeer's own unmarked output", () => {
  const image = board(1);
  const output = Buffer.from(compress(image).output);
  const dir = project({ images: [], files: { "public/a.png": image, "src/a.js": 'export const a = "/a.png";\n' } });
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify({ ...config, settings: { slimdeer: { cacheDir: ".slimdeer" } } }));
  assert.equal(oxlint(dir, "src").found.length, 1);
  rmSync(join(dir, ".slimdeer"), { recursive: true });
  assert.equal(oxlint(dir, "src").found.length, 1);
  assert.deepEqual(read(cacheDir(dir), key(output)), { original: output.length, outcome: "output" });
});

/** The words of the command the review page in `dir` gives, after the package's name. */
function copied(dir) {
  const html = readFileSync(join(cacheDir(dir), "review", "index.html"), "utf8");
  return /aria-label="Command">npx oxlint-plugin-slimdeer ([^<]+)<\/pre>/.exec(html)[1].split(" ");
}

test("a copied command run again finishes what a failure left, and still refuses an image changed since", () => {
  const dir = project({ images: [], files: { "a.png": board(1), "b.png": board(2) } });
  assert.equal(slimdeer(dir, "--review").status, 0);
  const command = copied(dir);
  const b = join(dir, "b.png");
  chmodSync(b, 0o444);
  assert.equal(slimdeer(dir, ...command).status, 1);
  chmodSync(b, 0o644);
  const shrunk = readFileSync(join(dir, "a.png"));
  const again = slimdeer(dir, ...command);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /a\.png: already shrunk by this command; left as is$/m);
  assert.match(again.stdout, /b\.png: .* smaller/);
  assert.deepEqual(readFileSync(join(dir, "a.png")), shrunk);

  // another image's shrink in its place isn't the one reviewed
  writeFileSync(join(dir, "a.png"), readFileSync(b));
  const swapped = slimdeer(dir, ...command);
  assert.equal(swapped.status, 2);
  assert.match(swapped.stderr, /a\.png: changed since review/);
});

test("a copied --format command that leaves an image out exits 1", () => {
  const dir = project({ images: [], files: { "app/icon.png": readFileSync(new URL("../example/src/assets/crystal-ball.png", import.meta.url)) } });
  assert.equal(slimdeer(dir, "--review", "--format", "webp").status, 0);
  // Next.js serves this one by its name, which the project didn't use at the review
  writeFileSync(join(dir, "package.json"), '{"dependencies":{"next":"16"}}');
  const run = slimdeer(dir, ...copied(dir));
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /^app\/icon\.png: not written: Next\.js serves/m);
  assert.equal(existsSync(join(dir, "app/icon.webp")), false);
  assert.equal(slimdeer(dir, "--format", "webp", "app/icon.png").status, 0);
});
