import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { cacheDir, key, read, write } from "../src/cache.js";
import { fill } from "../src/batch.js";
import { compress } from "../src/engine.js";
import { mark } from "../src/marker.js";
import { notes } from "../src/check.js";
import { size, smaller } from "../src/text.js";
import { broken, fade, flatJpeg, grayWithProfile, names, oxlint, plugin, project, starved } from "./helpers.js";

function check(cwd, ...args) {
  const run = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", ...args], { cwd, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.error, undefined, run.error?.message);
  return run;
}

/** check() in a GitHub Actions step whose job summary goes to `summary`, in a checkout at `workspace`. */
function checkInActions(cwd, summary, workspace, ...args) {
  const env = { ...process.env, GITHUB_STEP_SUMMARY: summary, GITHUB_WORKSPACE: workspace };
  const run = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", ...args], { cwd, env, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.error, undefined, run.error?.message);
  return run;
}

const ball = readFileSync(join(plugin, "example/src/assets/crystal-ball.png"));
let made = 0;

/**
 * A PNG at `path` in `dir`, different from every other one made here, already measured: `saved` bytes
 * smaller at quality `score` (its outcome `outcome`), in the cache of its project at `root`, so no
 * engine runs.
 */
function measured(dir, path, { saved, score = 90, outcome = "hit", target, root = dir }) {
  const bytes = Buffer.concat([ball, Buffer.alloc(++made)]);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), bytes);
  write(cacheDir(root), key(bytes, target), { original: bytes.length, compressed: bytes.length - saved, outcome, score });
  return bytes;
}

test("the PR summary gives a portable top-three shortcut and keeps every row and declared MDX link", () => {
  const dir = project({ images: [], files: {
    "guide.mdx": '<Shot\n  src="/docs/image-1.png"\n  darkSrc="/docs/image-2.png"\n/>',
    "config.json": JSON.stringify({ settings: { slimdeer: { documentation: { basePath: "/docs/", components: ["Shot"] } } } }),
  } });
  for (const index of [2, 4, 1, 3]) measured(dir, `public/image-${index}.png`, { saved: 5000 * index, target: 90 });
  const file = join(dir, "summary.md");
  const run = checkInActions(dir, file, dir, "--github", "--config", "config.json", "--target", "90");
  assert.equal(run.status, 1, run.stderr);
  const report = readFileSync(file, "utf8");
  assert.match(report, /\*\*Review the biggest three\*\*/);
  assert.match(report, /--review public\/image-4\.png public\/image-3\.png public\/image-2\.png --target 90 --open\n/);
  assert.equal(report.split("\n").filter((line) => line.startsWith("| ") && line.includes("public/image-")).length, 4);
  assert.match(report, /guide\.mdx:2/);
  assert.match(report, /guide\.mdx:3/);
  assert.match(report, /--review --target 90\n/);
});

test("ties at the review cutoff pick the same first three paths as the table and JSON", () => {
  const dir = project({ images: [] });
  const inputs = ["d.png", "b.png", "a.png", "c.png"];
  for (const input of inputs) measured(dir, input, { saved: 10000 });
  const file = join(dir, "summary.md");
  const run = checkInActions(dir, file, dir, "--github", ...inputs);
  assert.equal(run.status, 1, run.stderr);
  const report = readFileSync(file, "utf8");
  const table = [...report.matchAll(/^\| `(\w\.png)` \|/gm)].map(([, file]) => file);
  assert.deepEqual(table, ["a.png", "b.png", "c.png", "d.png"]);
  assert.ok(report.includes(`--review ${table.slice(0, 3).join(" ")} --open\n`), report);
  const json = JSON.parse(check(dir, "--json", ...inputs).stdout);
  assert.deepEqual(json.images.map(({ file }) => file), table);
});

test("check finds unreferenced images, deduplicates inputs and preserves images and the flagged list", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  const before = readFileSync(file);
  mkdirSync(cacheDir(dir), { recursive: true });
  const manifest = join(cacheDir(dir), "flagged.json");
  writeFileSync(manifest, "[]\n");
  const first = check(dir, "src", "src/assets/crystal-ball.png", "./src/assets/crystal-ball.png");
  assert.equal(first.status, 1, first.stderr);
  assert.match(first.stdout, /^src\/assets\/crystal-ball\.png: could be 68% smaller \(35 kB → 11 kB, quality 87\/100: looks the same side by side\)$/m);
  assert.match(first.stdout, /checked 1 image; 1 measured, 0 cached/);
  assert.match(first.stdout, /^slimdeer: 1 image could be 24 kB smaller \(35 kB → 11 kB, 68% smaller\)\. Images unchanged\.$/m);
  // the page, for one image too, with the paths as given
  assert.match(first.stdout, /^slimdeer: to see it before and after first, run: npx oxlint-plugin-slimdeer --review src src\/assets\/crystal-ball\.png \.\/src\/assets\/crystal-ball\.png$/m);
  assert.match(first.stdout, /^slimdeer: to shrink it in place \(lossy, so commit first\), run: npx oxlint-plugin-slimdeer src\/assets\/crystal-ball\.png$/m);
  // stderr isn't a terminal: no count rewriting its line
  assert.doesNotMatch(first.stderr, /\r/);
  assert.deepEqual(readFileSync(file), before);
  assert.equal(readFileSync(manifest, "utf8"), "[]\n");
  const second = check(dir, "src");
  assert.equal(second.status, 1, second.stderr);
  assert.match(second.stdout, /0 measured, 1 cached/);
  assert.doesNotMatch(second.stderr, /measuring/);
});

test("check lists the biggest savings last, totals them, and shrinks the 10 biggest", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  mkdirSync(join(dir, "public"));
  // 12 different images, measured already: the first by name saves the most
  for (let i = 0; i < 12; i++) {
    const image = Buffer.concat([bytes, Buffer.alloc(i + 1)]);
    writeFileSync(join(dir, "public", `img-${String(i).padStart(2, "0")}.png`), image);
    const entry = { original: image.length, compressed: image.length - 20000 + 1000 * i, outcome: i === 11 ? "lossless" : "hit", score: 85 };
    write(cacheDir(dir), key(image), entry);
    write(cacheDir(dir), key(image, 70), entry);
  }
  const run = check(dir, "public");
  assert.equal(run.status, 1, run.stderr);
  const rows = run.stdout.split("\n").filter((line) => line.startsWith("public/"));
  assert.deepEqual(rows.map((line) => line.split(":")[0]), Array.from({ length: 12 }, (_, i) => `public/img-${String(11 - i).padStart(2, "0")}.png`));
  assert.match(rows[0], /: could be 25% smaller \(35 kB → 26 kB, lossless: looks identical\)$/);
  assert.match(rows[11], /: could be 56% smaller \(35 kB → 15 kB, quality 85\/100: looks the same side by side\)$/);
  assert.match(run.stdout, /^slimdeer: 12 images could be 174 kB smaller \(426 kB → 252 kB, 41% smaller\)\. Images unchanged\.$/m);
  // the page shows all 12, where the command takes the 10 biggest
  assert.match(run.stdout, /^slimdeer: to see all 12 before and after on one page first, run: npx oxlint-plugin-slimdeer --review public$/m);
  const biggest = Array.from({ length: 10 }, (_, i) => `public/img-${String(i).padStart(2, "0")}.png`).join(" ");
  assert.ok(run.stdout.includes(`slimdeer: to shrink the 10 biggest of 12 in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer ${biggest}\n`), run.stdout);
  // the same next steps at a fixed target
  const fixed = check(dir, "public", "--target", "70").stdout;
  assert.match(fixed, /run: npx oxlint-plugin-slimdeer --review public --target 70$/m);
  assert.match(fixed, /run: npx oxlint-plugin-slimdeer( public\/img-\d\d\.png){10} --target 70$/m);
});

test("check warms the linter's cache at the requested target and custom cache directory", () => {
  const dir = project({
    images: ["src/assets/crystal-ball.png"],
    files: { "src/app.js": 'export const image = "./assets/crystal-ball.png";' },
    options: { target: 70, measure: "never" },
  });
  const configFile = join(dir, ".oxlintrc.json");
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  config.settings = { slimdeer: { cacheDir: ".slimdeer" } };
  writeFileSync(configFile, JSON.stringify(config));
  const run = check(dir, "src", "--target", "70", "--cache-dir", ".slimdeer");
  assert.equal(run.status, 1, run.stderr);
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  assert.equal(existsSync(join(dir, ".slimdeer", `${key(bytes, 70)}.json`)), true);
  const lint = oxlint(dir, "src");
  assert.deepEqual(names(lint), ["crystal-ball.png"]);
  assert.doesNotMatch(lint.stderr, /measuring/);
  assert.equal(check(dir, "src", "--target", "70", "--cache-dir", ".slimdeer").status, 1);
});

test("check warms the linter's cache for an image another package's code names", () => {
  // --check measures the root package's image into the root's folder; the app naming it lints from its own
  const dir = project({
    images: ["src/assets/crystal-ball.png"],
    files: { "apps/web/package.json": "{}", "apps/web/src/a.js": 'export const ball = new URL("../../../src/assets/crystal-ball.png", import.meta.url);\n' },
    options: { measure: "never" },
  });
  const configFile = join(dir, ".oxlintrc.json");
  writeFileSync(configFile, JSON.stringify({ ...JSON.parse(readFileSync(configFile, "utf8")), settings: { slimdeer: { cacheDir: ".slimdeer" } } }));
  assert.equal(check(dir, "--cache-dir", ".slimdeer").status, 1);
  assert.deepEqual(names(oxlint(dir, "apps")), ["crystal-ball.png"]);
  // copied into the app's folder, as measuring it there would have
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  assert.equal(existsSync(join(dir, "apps/web/.slimdeer", `${key(bytes)}.json`)), true);
});

test("check applies both savings thresholds and skips marked or tiny images", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const run = check(dir, "src", "--min-saved-percent", "99");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no images exceed the savings thresholds/);
  const tiny = check(dir, "src", "--min-saved-bytes", "1000000");
  assert.equal(tiny.status, 0, tiny.stderr);
  assert.match(tiny.stdout, /0 measured, 0 cached, 1 skipped/);
  const file = join(dir, "src/assets/crystal-ball.png");
  writeFileSync(file, mark(readFileSync(file)));
  const marked = check(dir, "src");
  assert.equal(marked.status, 0, marked.stderr);
  assert.match(marked.stdout, /0 measured, 0 cached, 1 skipped/);
});

test("check says how many images it measures once copies of one image count once", () => {
  const dir = project({ images: [] });
  for (const name of ["a.png", "b.png"]) copyFileSync(join(plugin, "example/src/assets/crystal-ball.png"), join(dir, name));
  const run = check(dir);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /^slimdeer: measuring 1 image not in the cache yet\.\.\.$/m);
  assert.match(run.stdout, /checked 2 images; 1 measured, 1 cached/);
});

test("a grayscale PNG with a color profile below the byte threshold is skipped, not an error", () => {
  const dir = project({ images: [], files: { "icon.png": grayWithProfile(16), "big.png": grayWithProfile(100) } });
  const small = check(dir, "icon.png");
  assert.equal(small.status, 0, small.stderr);
  assert.match(small.stdout, /checked 1 image; 0 measured, 0 cached, 1 skipped/);
  assert.equal(small.stderr, "");
  // one big enough to measure is named, as slimdeer's output could look darker
  const big = check(dir, "big.png");
  assert.equal(big.status, 2, big.stderr);
  assert.match(big.stderr, /^big\.png: a grayscale PNG with a color profile \(slimdeer's output can look darker\)$/m);
  // a file that isn't an image is an error at any size (a Git LFS pointer, say)
  writeFileSync(join(dir, "pointer.png"), "version https://git-lfs.github.com/spec/v1\n");
  assert.equal(check(dir, "pointer.png").status, 2);
});

test("a CMYK JPEG is skipped below the byte threshold, and above it --check suggests --exclude", () => {
  const header = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x14, 0x08, 0x00, 0x10, 0x00, 0x10, 0x04, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 4, 0x11, 0, 0xff, 0xda, 0x00, 0x02]);
  const small = Buffer.concat([header, Buffer.from([0xff, 0xd9])]);
  const big = Buffer.concat([header, Buffer.alloc(5000), Buffer.from([0xff, 0xd9])]);
  const dir = project({ images: [], files: { "small.jpg": small, "public/cmyk.jpg": big } });
  const tiny = check(dir, "small.jpg");
  assert.equal(tiny.status, 0, tiny.stderr);
  assert.equal(tiny.stderr, "");
  const walk = check(dir);
  assert.equal(walk.status, 2, walk.stdout);
  assert.match(walk.stderr, /^public\/cmyk\.jpg: a CMYK JPEG \(convert it to RGB\)$/m);
  assert.match(walk.stdout, /^slimdeer: 1 file slimdeer can't take \(see above\); to leave it out, run: npx oxlint-plugin-slimdeer --check --exclude public\/cmyk\.jpg$/m);
});

test("check uses package-relative exclusions even when scanning a subdirectory", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  let run = check(dir, "src/assets", "--exclude", "src/assets/**");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /checked 0 images/);
  run = check(dir, "src/assets/crystal-ball.png", "public", "--exclude", "**/*.png", "--exclude", "public");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /checked 0 images/);
  // --exclude may be why there are none
  assert.match(run.stdout, /^slimdeer: found no PNG or JPEG images to check in src\/assets\/crystal-ball\.png and public, apart from what --exclude leaves out\.$/m);
  assert.equal(existsSync(cacheDir(dir)), false);
});

test("check errors override savings while still reporting valid images", () => {
  const dir = project({
    images: ["src/assets/crystal-ball.png"],
    files: { "bad.png": "not an image" },
  });
  const run = check(dir, "missing.png", "bad.png", "src");
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /missing\.png: no such file or folder/);
  assert.match(run.stderr, /bad\.png: not a PNG or JPEG/);
  assert.match(run.stdout, /crystal-ball\.png: could be/);
  assert.match(run.stdout, /2 errors/);
  assert.equal(check(dir, "bad.png").status, 2);
});

// the engine's words for its two known bugs (known.js), as 0.6.4 cached them too
const FLAT = "slimdeer couldn't compress this image: no such JPEG quality or table: Options { quality: 0, quant_table: Some(2), full_chroma: false, progressive: true }";
const PANIC = "slimdeer couldn't compress this image: unreachable (a bug in HeyDeer's slimdeer engine: please report it at https://github.com/heydeer/slimdeer/issues)";
const FLAT_LINE = (path) => `${path}: slimdeer 0.3.1 can't measure a flat-color JPEG (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/10). To stop seeing this, add --exclude ${path}`;
const FADE_LINE = (path, target) => `${path}: slimdeer 0.3.1 fails on this PNG's fade to transparent at --target ${target} (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/9); at the automatic target it is measured. To stop seeing this, add --exclude ${path}`;

test("a known bug of the engine is said with its report and the way out, and the exit code goes by the other images", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"], files: { "public/flat.jpg": flatJpeg(), "fade.png": fade() } });
  const lines = (run) => run.stderr.split("\n");
  // measured, then read from the cache: slimdeer's answer for that image either way, not an error
  for (const counts of ["1 measured, 0 cached", "0 measured, 1 cached"]) {
    const run = check(dir, "public/flat.jpg");
    assert.equal(run.status, 0, run.stderr);
    assert.ok(lines(run).includes(FLAT_LINE("public/flat.jpg")), run.stderr);
    assert.doesNotMatch(run.stdout, /incomplete/);
    assert.match(run.stdout, new RegExp(`^slimdeer: checked 1 image; ${counts}, 0 skipped .*, 0 errors\\.$`, "m"));
    assert.match(run.stdout, /^slimdeer: no images exceed the savings thresholds\. Images unchanged\.$/m);
  }
  const fadeRun = check(dir, "fade.png", "--target", "85");
  assert.equal(fadeRun.status, 0, fadeRun.stderr);
  assert.ok(lines(fadeRun).includes(FADE_LINE("fade.png", 85)), fadeRun.stderr);
  // with an image that clears both thresholds, the check lists it and exits 1
  const all = check(dir, "--target", "85");
  assert.equal(all.status, 1, all.stderr);
  assert.ok(lines(all).includes(FLAT_LINE("public/flat.jpg")) && lines(all).includes(FADE_LINE("fade.png", 85)), all.stderr);
  assert.match(all.stdout, /^src\/assets\/crystal-ball\.png: could be/m);
  // the flat JPEG is measured at 85 for the first time: the ball and it, then the fade from the cache
  assert.match(all.stdout, /^slimdeer: checked 3 images; 2 measured, 1 cached, 0 skipped .*, 0 errors\.$/m);
  // JSON lists them with the images left out for a reason, in the lines' words, with the report's link
  const json = check(dir, "--target", "85", "--json");
  assert.equal(json.status, 1, json.stderr);
  const report = JSON.parse(json.stdout);
  assert.deepEqual(report.leftOut, [
    { file: "fade.png", reason: FADE_LINE("fade.png", 85).slice("fade.png: ".length), bug: "https://github.com/heydeer/slimdeer/pull/9" },
    { file: "public/flat.jpg", reason: FLAT_LINE("public/flat.jpg").slice("public/flat.jpg: ".length), bug: "https://github.com/heydeer/slimdeer/pull/10" },
  ]);
  assert.deepEqual([report.errors, report.counts.errors, report.images.map(({ file }) => file)], [[], 0, ["src/assets/crystal-ball.png"]]);
  // without one that clears, it exits 0 too
  const alone = check(dir, "fade.png", "public/flat.jpg", "--target", "85", "--json");
  assert.equal(alone.status, 0, alone.stderr);
  assert.deepEqual(JSON.parse(alone.stdout).leftOut.map(({ file }) => file), ["fade.png", "public/flat.jpg"]);
  // the way out it gives works
  const left = check(dir, "--exclude", "public/flat.jpg");
  assert.doesNotMatch(left.stderr, /flat\.jpg/);
  assert.equal(left.status, 1, left.stderr);
});

test("a failure 0.6.4 cached in the engine's words alone is measured again, then kept as the known bug it is", () => {
  const dir = project({ images: [], files: { "flat.jpg": flatJpeg(), "fade.png": fade() } });
  write(cacheDir(dir), key(readFileSync(join(dir, "flat.jpg"))), { skipped: FLAT, failed: true });
  write(cacheDir(dir), key(readFileSync(join(dir, "fade.png")), 85), { skipped: PANIC, failed: true });
  // as any failure 0.6.4 to 0.6.9 kept, which may have been that machine's (out of memory)
  const flat = check(dir, "flat.jpg");
  assert.equal(flat.status, 0, flat.stderr);
  assert.ok(flat.stderr.split("\n").includes(FLAT_LINE("flat.jpg")), flat.stderr);
  assert.match(flat.stdout, /^slimdeer: checked 1 image; 1 measured, 0 cached, 0 skipped .*, 0 errors\.$/m);
  assert.match(check(dir, "flat.jpg").stdout, /^slimdeer: checked 1 image; 0 measured, 1 cached, 0 skipped .*, 0 errors\.$/m);
  const png = check(dir, "fade.png", "--target", "85", "--json");
  assert.equal(png.status, 0, png.stderr);
  assert.ok(png.stderr.split("\n").includes(FADE_LINE("fade.png", 85)), png.stderr);
  assert.deepEqual(JSON.parse(png.stdout).leftOut.map(({ file }) => file), ["fade.png"]);
  // --cache-dir copies it into a folder to commit, as it copies results, and marks it there: the
  // same on every machine, unlike other failures
  const shared = check(dir, "flat.jpg", "--cache-dir", ".slimdeer");
  assert.equal(shared.status, 0, shared.stderr);
  assert.match(shared.stdout, /^slimdeer: checked 1 image; 0 measured, 1 cached, /m);
  assert.deepEqual(read(join(dir, ".slimdeer"), key(readFileSync(join(dir, "flat.jpg")))), { skipped: FLAT, failed: true, known: "flat" });
});

test("any other engine failure is still an error that asks for a report, and leaves the check incomplete", () => {
  // short of memory, the engine stops on hero.png (starved()), and no known bug explains it
  const dir = project({ images: ["public/hero.png"] });
  const stopped = "slimdeer couldn't compress this image: the engine stopped on this image (out of memory or a bug); it is tried again on the next run, and if it stops again, please report it at https://github.com/heydeer/slimdeer/issues";
  const starving = (...args) => starved(dir, join(plugin, "bin", "slimdeer.js"), "--check", "public/hero.png", ...args);
  // twice: kept for its run alone, the failure is tried again by the next, and counted as an error, not as cached
  for (const run of [starving(), starving()]) {
    assert.equal(run.status, 2, run.stderr);
    assert.ok(run.stderr.split("\n").includes(`public/hero.png: ${stopped}`), run.stderr);
    assert.match(run.stdout, /check incomplete/);
    assert.match(run.stdout, /^slimdeer: checked 1 image; 0 measured, 0 cached, 0 skipped .*, 1 error\.$/m);
  }
  // it may be this machine's alone: a folder to commit never gets it
  assert.equal(starving("--cache-dir", ".slimdeer").status, 2);
  const shared = join(dir, ".slimdeer");
  assert.deepEqual(existsSync(shared) ? readdirSync(shared).filter((name) => name.endsWith(".json")) : [], []);
});

test("in a job summary, the images a known bug keeps out are listed apart, and the check isn't incomplete", () => {
  const dir = project({ images: [], files: { "public/flat.jpg": flatJpeg() } });
  write(cacheDir(dir), key(readFileSync(join(dir, "public/flat.jpg"))), { skipped: FLAT, failed: true, known: "flat" });
  const summary = join(dir, "summary.md");
  const run = checkInActions(dir, summary, dir);
  assert.equal(run.status, 0, run.stderr);
  const text = readFileSync(summary, "utf8");
  assert.ok(text.includes("\n1 image is left out for a known bug of slimdeer's engine:\n\n- `public/flat.jpg`: slimdeer 0.3.1 can't measure a flat-color JPEG \\(a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/10\\). To stop seeing this, add --exclude public/flat.jpg\n"), text);
  assert.doesNotMatch(text, /incomplete/);
});

test("check covers a monorepo's packages in one run, each with its own cache, on one count", () => {
  // a workspace root with no images of its own, as vite's
  const dir = project({ images: [], files: {
    "package.json": '{"workspaces":["packages/*"]}',
    "packages/a/package.json": "{}",
    "packages/b/package.json": "{}",
  } });
  copyFileSync(join(plugin, "example/src/assets/crystal-ball.png"), join(dir, "packages/a/ball.png"));
  mkdirSync(join(dir, "packages/b/public"));
  copyFileSync(join(plugin, "example/src/assets/crystal-ball.png"), join(dir, "packages/b/public/ball.png"));
  // a package's dependencies stay skipped
  mkdirSync(join(dir, "packages/a/node_modules/dep"), { recursive: true });
  copyFileSync(join(plugin, "example/src/assets/crystal-ball.png"), join(dir, "packages/a/node_modules/dep/ball.png"));
  const first = check(dir);
  assert.equal(first.status, 1, first.stderr);
  // one pool, one count: the same image in two packages is measured for each package's cache
  assert.deepEqual(first.stderr.match(/^slimdeer: measuring .*$/gm), ["slimdeer: measuring 2 images not in the cache yet..."]);
  assert.match(first.stdout, /^slimdeer: checked 2 images in 2 packages; 2 measured, 0 cached, 0 skipped /m);
  assert.match(first.stdout, /^packages\/a\/ball\.png: could be 68% smaller/m);
  assert.match(first.stdout, /^packages\/b\/public\/ball\.png: could be 68% smaller/m);
  assert.equal(existsSync(cacheDir(join(dir, "packages/a"))), true);
  assert.equal(existsSync(cacheDir(join(dir, "packages/b"))), true);
  assert.equal(existsSync(cacheDir(dir)), false);
  // the packages folder alone, too
  assert.match(check(dir, "packages").stdout, /^slimdeer: checked 2 images in 2 packages; 0 measured, 2 cached/m);
  // exclusions from the folder it runs in, or from each image's package, as the rule's option
  const fromRoot = check(dir, "--exclude", "packages/b");
  assert.match(fromRoot.stdout, /^slimdeer: checked 1 image; 0 measured, 1 cached/m);
  // listed nowhere, though the review command leaves it out again
  assert.doesNotMatch(fromRoot.stdout, /^packages\/b/m);
  assert.match(fromRoot.stdout, /, run: npx oxlint-plugin-slimdeer --review --exclude packages\/b$/m);
  const fromPackage = check(dir, "--exclude", "public");
  assert.match(fromPackage.stdout, /^slimdeer: checked 1 image; /m);
  assert.doesNotMatch(fromPackage.stdout, /packages\/b/);
  assert.equal(check(dir, "--exclude", "packages/*/ball.png", "--exclude", "packages/b/**").status, 0);
});

test("check deduplicates explicit symlinks with their targets", (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  try {
    symlinkSync(file, join(dir, "linked.png"));
  } catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") return t.skip("symlinks require Windows Developer Mode");
    throw error;
  }
  const run = check(dir, "linked.png", "src");
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /checked 1 image;/);
});

test("one image named in two letter cases is checked and counted once", (t) => {
  const dir = project({ images: [] });
  measured(dir, "public/logo.png", { saved: 30000 });
  if (!existsSync(join(dir, "public/LOGO.png"))) return t.skip("this file system tells letter case apart");
  // named twice, and named once beside the folder that holds it
  for (const args of [["public/logo.png", "public/LOGO.png"], ["public", "public/LOGO.png"]]) {
    const run = check(dir, ...args);
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /^slimdeer: checked 1 image; /m);
    assert.match(run.stdout, /^slimdeer: 1 image could be 30 kB smaller /m);
  }
});

test("check accepts cached unmarked engine output without measuring it again", async () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  const bytes = readFileSync(file);
  await fill({ dir: cacheDir(dir), files: [file] });
  writeFileSync(file, compress(bytes).output);
  const run = check(dir, file);
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /0 measured, 1 cached/);
});

test("check is clean when no smaller image reaches the target", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png", "src/assets/heart.png"] });
  const run = check(dir, "src", "--target", "95");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /no images exceed the savings thresholds/);
});

// chmod keeps neither Windows nor root out
test("check reports unreadable subdirectories instead of a clean result", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const dir = project({ images: [], files: { "private/image.png": "unreadable" } });
  const locked = join(dir, "private");
  chmodSync(locked, 0o000);
  t.after(() => chmodSync(locked, 0o755));
  const run = check(dir);
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /private: permission denied/);
});

// chmod keeps neither Windows nor root out
test("check blames an unwritable cache folder, not the image", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const modules = join(dir, "node_modules");
  mkdirSync(modules);
  chmodSync(modules, 0o555);
  t.after(() => chmodSync(modules, 0o755));
  const run = check(dir, "src");
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /^slimdeer: measuring failed: EACCES: permission denied, mkdir '.*node_modules[\\/]\.cache[\\/]slimdeer'$/m);
  assert.match(run.stderr, /^src\/assets\/crystal-ball\.png: not measured \(see above\)$/m);
  assert.match(run.stdout, /check incomplete/);
});

// chmod keeps neither Windows nor root out
test("a --cache-dir that can't take the local results is named once, and the images are still listed", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const dir = project({ images: [] });
  measured(dir, "src/a.png", { saved: 20000 });
  measured(dir, "src/b.png", { saved: 30000 });
  const locked = join(dir, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  t.after(() => chmodSync(locked, 0o755));
  const run = check(dir, "src", "--cache-dir", "locked/x");
  // the cache asked for wasn't filled
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stderr, "locked/x: can't write this cache folder: permission denied\n");
  assert.match(run.stdout, /^src\/a\.png: could be /m);
  assert.match(run.stdout, /^src\/b\.png: could be /m);
  assert.match(run.stdout, /^slimdeer: checked 2 images; 0 measured, 2 cached, 0 skipped \(already optimized or below 4\.1 kB\), 1 error\.$/m);
});

// chmod keeps neither Windows nor root out
test("a --cache-dir two packages share is named once, by the batch that couldn't measure into it", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const dir = project({ images: [], files: { "package.json": "{}", "packages/a/package.json": "{}", "packages/b/package.json": "{}" } });
  // a has an image left to measure; b's is measured already (not by measured(), whose sizes later tests pin)
  for (const name of ["a", "b"]) copyFileSync(join(plugin, "example/src/assets/crystal-ball.png"), join(dir, "packages", name, "ball.png"));
  write(cacheDir(join(dir, "packages/b")), key(ball), { original: ball.length, compressed: ball.length - 20000, outcome: "hit", score: 90 });
  const locked = join(dir, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  t.after(() => chmodSync(locked, 0o755));
  const run = check(dir, "packages", "--cache-dir", join(locked, "x"));
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /^slimdeer: measuring failed: EACCES: permission denied, mkdir '.*locked[\\/]x'$/m);
  assert.equal(run.stderr.split("\n").filter((line) => /locked[\\/]x/.test(line)).length, 1, run.stderr);
  assert.match(run.stdout, /^packages\/b\/ball\.png: could be /m);
});

test("a --cache-dir that is a file, or under one, says a file is in the way", () => {
  const dir = project({ images: [], files: { "ball.png": ball, "README.md": "# hi\n" } });
  write(cacheDir(dir), key(ball), { original: ball.length, compressed: ball.length - 20000, outcome: "hit", score: 90 });
  // under a file, Windows may give another error, which can't be run here
  for (const name of process.platform === "win32" ? ["README.md"] : ["README.md", "README.md/x"]) {
    const run = check(dir, "ball.png", "--cache-dir", name);
    assert.equal(run.status, 2, run.stderr);
    assert.equal(run.stderr, `${name}: can't write this cache folder: a file is in the way\n`);
  }
});

test("check copies successful local results into a requested shared cache, but keeps failures local", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  const bytes = readFileSync(file);
  const k = key(bytes);
  const entry = { original: bytes.length, compressed: 10000, outcome: "hit", score: 90 };
  write(cacheDir(dir), k, entry);
  const run = check(dir, file, "--cache-dir", ".slimdeer");
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /0 measured, 1 cached/);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, ".slimdeer", `${k}.json`), "utf8")), entry);

  // a failure no known bug explains stays local, kept for that run alone
  const hero = join(dir, "hero.png");
  copyFileSync(join(plugin, "example/public/hero.png"), hero);
  const failureKey = key(readFileSync(hero));
  const failed = starved(dir, join(plugin, "bin", "slimdeer.js"), "--check", hero, "--cache-dir", ".slimdeer");
  assert.equal(failed.status, 2, failed.stderr);
  assert.equal(existsSync(join(dir, ".slimdeer", `${failureKey}.json`)), false);
  assert.match(JSON.parse(readFileSync(join(cacheDir(dir), `${failureKey}.json`), "utf8")).run, /^\d+@\d+$/);

  // an image the engine can't read is the same on every machine
  writeFileSync(join(dir, "broken.png"), broken());
  assert.equal(check(dir, "broken.png", "--cache-dir", ".slimdeer").status, 2);
  assert.match(JSON.parse(readFileSync(join(dir, ".slimdeer", `${key(broken())}.json`), "utf8")).skipped, /^slimdeer can't read this image/);
});

test("directory checks include symlinked images and report dangling image links", (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  const bytes = readFileSync(file);
  const folder = join(dir, "public");
  const link = join(folder, "linked.png");
  mkdirSync(folder);
  try {
    symlinkSync(file, link);
  } catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") return t.skip("symlinks require Windows Developer Mode");
    throw error;
  }
  write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 10000, outcome: "hit", score: 90 });
  const linked = check(dir, "public");
  assert.equal(linked.status, 1, linked.stderr);
  assert.match(linked.stdout, /checked 1 image; 0 measured, 1 cached/);
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.deepEqual(readFileSync(file), bytes);
  symlinkSync(join(dir, "missing.png"), join(folder, "dangling.png"));
  const dangling = check(dir, "public");
  assert.equal(dangling.status, 2, dangling.stderr);
  assert.match(dangling.stderr, /public\/dangling\.png: no such file or folder/);
});

test("check says where it looked when it finds no images", () => {
  const dir = project({ images: [], files: { "public/readme.txt": "no images" } });
  const here = check(dir);
  assert.equal(here.status, 0, here.stderr);
  // the folder it runs in by its full path, which tells a wrong folder at once
  assert.ok(here.stdout.includes(`\nslimdeer: found no PNG or JPEG images to check in ${realpathSync(dir)}.\n`), here.stdout);
  assert.match(check(dir, "public").stdout, /^slimdeer: found no PNG or JPEG images to check in public\.$/m);
  for (const name of ["a", "b", "c", "d"]) mkdirSync(join(dir, name));
  assert.match(check(dir, "a", "b").stdout, /^slimdeer: found no PNG or JPEG images to check in a and b\.$/m);
  assert.match(check(dir, "a", "b", "c", "d", "public").stdout, /^slimdeer: found no PNG or JPEG images to check in a, b, c and 2 more paths\.$/m);
});

test("files named like images that aren't are counted, with the check that leaves them out", () => {
  const dir = project({ images: [], files: {
    "fixtures/fake.png": "not an image",
    "fixtures/also-fake.jpg": "nor this",
    "public/hero.png": "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 509372\n",
  } });
  measured(dir, "public/real.png", { saved: 20000 });
  const run = check(dir);
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /^fixtures\/fake\.png: not a PNG or JPEG$/m);
  assert.match(run.stderr, /^public\/hero\.png: a Git LFS pointer, not the image itself$/m);
  assert.match(run.stdout, /^slimdeer: checked 4 images; 0 measured, 1 cached, 0 skipped \(already optimized or below 4\.1 kB\), 3 errors\.$/m);
  assert.match(run.stdout, /^slimdeer: 1 image is a Git LFS pointer: git lfs pull fetches it \(in GitHub Actions, check out with lfs: true\)$/m);
  // the LFS pointer is fetched, not left out
  const command = "npx oxlint-plugin-slimdeer --check --exclude fixtures/also-fake.jpg --exclude fixtures/fake.png";
  assert.ok(run.stdout.includes(`\nslimdeer: 2 files named like images aren't PNGs or JPEGs; if that's expected (test fixtures, say), to leave them out, run: ${command}\n`), run.stdout);
  // the image that is one still counts
  assert.match(run.stdout, /^public\/real\.png: could be/m);
  // with the check's own paths and options
  const one = check(dir, "fixtures", "--exclude", "fixtures/also-fake.jpg", "--min-saved-percent", "5");
  assert.match(one.stdout, /^slimdeer: 1 file named like an image isn't a PNG or JPEG; if that's expected \(a test fixture, say\), to leave it out, run: npx oxlint-plugin-slimdeer --check fixtures --exclude fixtures\/also-fake\.jpg --exclude fixtures\/fake\.png --min-saved-percent 5$/m);
  // the command it gives works
  const left = check(dir, "--exclude", "fixtures/also-fake.jpg", "--exclude", "fixtures/fake.png", "--exclude", "public/hero.png");
  assert.equal(left.status, 1, left.stderr);
  assert.match(left.stdout, /, 0 errors\.$/m);
  // a file named is meant: no advice to leave it out
  const named = check(dir, "fixtures/fake.png");
  assert.equal(named.status, 2, named.stderr);
  assert.doesNotMatch(named.stdout, /leave/);
  // another file slimdeer won't take is counted too, in other words
  writeFileSync(join(dir, "fixtures/gray.png"), grayWithProfile(100));
  assert.match(check(dir, "fixtures").stdout, /^slimdeer: 3 files slimdeer can't take \(see above\); to leave them out, run: npx oxlint-plugin-slimdeer --check fixtures --exclude fixtures\/also-fake\.jpg --exclude fixtures\/fake\.png --exclude fixtures\/gray\.png$/m);
});

test("check names a path it can't find before it measures", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const run = check(dir, "missing.png", "src");
  assert.equal(run.status, 2, run.stderr);
  assert.match(run.stderr, /^missing\.png: no such file or folder\nslimdeer: measuring 1 image not in the cache yet\.\.\.$/m);
});

test("check offers the page to see the images before and after, one or several, and says how many score below 80", () => {
  const dir = project({ images: [] });
  measured(dir, "public/a.png", { saved: 30000, score: 90 });
  measured(dir, "public/b.png", { saved: 20000, score: 76 });
  measured(dir, "public/c.png", { saved: 10000, score: 79.4 });
  measured(dir, "public/d.png", { saved: 9000, score: 79.5 });
  measured(dir, "public/e.png", { saved: 8000, outcome: "lossless", score: 70 });
  const run = check(dir);
  assert.equal(run.status, 1, run.stderr);
  // the folder it runs in is what --review checks by itself; 79.4 reads 79, 79.5 reads 80, and a
  // lossless result is never one to see first
  assert.match(run.stdout, /^slimdeer: to see all 5 before and after on one page first \(2 below quality 80\), run: npx oxlint-plugin-slimdeer --review$/m);
  // before the command that writes in place, and instead of a file for one of them
  assert.ok(run.stdout.indexOf("to see") < run.stdout.indexOf("to shrink"), run.stdout);
  assert.doesNotMatch(run.stdout, / -o /);
  // two, with the paths and options of the check, so the page shows what it listed
  const both = check(dir, "public/a.png", "public/c.png", "--min-saved-percent", "5", "--exclude", "public/b.png");
  assert.match(both.stdout, /^slimdeer: to see both before and after on one page first \(1 below quality 80\), run: npx oxlint-plugin-slimdeer --review public\/a\.png public\/c\.png --exclude public\/b\.png --min-saved-percent 5$/m);
  assert.match(check(dir, "public/b.png", "public/c.png").stdout, /^slimdeer: to see both before and after on one page first \(both below quality 80\), run: /m);
  assert.match(check(dir, "public/a.png", "public/d.png").stdout, /^slimdeer: to see both before and after on one page first, run: /m);
  // one: the page too, which shows what the shrink writes, with the check's settings
  assert.match(check(dir, "public/a.png").stdout, /^slimdeer: to see it before and after first, run: npx oxlint-plugin-slimdeer --review public\/a\.png$/m);
  const fixed = project({ images: [] });
  measured(fixed, "public/b.png", { saved: 20000, score: 76.2, target: 76 });
  const one = check(fixed, "public/b.png", "--min-saved-bytes", "1000", "--cache-dir", ".slimdeer", "--target", "76");
  assert.equal(one.status, 1, one.stderr);
  assert.deepEqual(one.stdout.trim().split("\n").slice(-2), [
    "slimdeer: to see it before and after first (below quality 80), run: npx oxlint-plugin-slimdeer --review public/b.png --cache-dir .slimdeer --min-saved-bytes 1000 --target 76",
    "slimdeer: to shrink it in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer public/b.png --target 76",
  ]);
  // --json says none of it
  assert.doesNotMatch(check(dir, "--json").stdout, /--review|below quality/);
});

test("check says how many images the quality floor turned down, with the command that tries them lower", () => {
  const dir = project({ images: [] });
  measured(dir, "public/logo.png", { saved: 20000, score: 88 });
  // the automatic target's best looked visibly different, and nothing reached 70 (engine.js)
  const header = measured(dir, "public/header.png", { saved: 20000, score: 64.2, outcome: "miss" });
  const run = check(dir, "--cache-dir", ".slimdeer", "--min-saved-percent", "5");
  assert.equal(run.status, 1, run.stderr);
  assert.doesNotMatch(run.stdout, /^public\/header\.png/m);
  const command = "npx oxlint-plugin-slimdeer --check public/header.png --cache-dir .slimdeer --min-saved-percent 5 --target 60";
  assert.ok(run.stdout.includes(`\nslimdeer: 1 image can't be made smaller without a visible difference (its best quality is below 70), so it isn't listed; to try it at a lower target, run: ${command}\n`), run.stdout);
  // at that target it may be listed: here it is
  write(join(dir, ".slimdeer"), key(header, 60), { original: header.length, compressed: header.length - 25000, outcome: "hit", score: 61 });
  const lower = check(dir, "public/header.png", "--cache-dir", ".slimdeer", "--min-saved-percent", "5", "--target", "60");
  assert.equal(lower.status, 1, lower.stderr);
  assert.match(lower.stdout, /^public\/header\.png: could be \d+% smaller \(.*, quality 61\/100: looks visibly different\)$/m);
  // a target given is never turned down
  assert.doesNotMatch(lower.stdout, /visible difference \(/);
  // the plural, with the same target whatever their best: the engine searches anew at each target
  const banner = measured(dir, "public/banner.png", { saved: 20000, score: 57.8, outcome: "miss" });
  assert.match(check(dir).stdout, /^slimdeer: 2 images can't be made smaller without a visible difference \(their best quality is below 70\), so they aren't listed; to try them at a lower target, run: npx oxlint-plugin-slimdeer --check public\/\w+\.png public\/\w+\.png --target 60$/m);
  // one it still can't make reach the target given is named, not left out without a word, its best
  // rounded down: 59.6 shown as 60 would reach the target it missed
  write(cacheDir(dir), key(banner, 60), { original: banner.length, compressed: banner.length - 30000, outcome: "miss", score: 59.6 });
  const missed = check(dir, "public/banner.png", "--target", "60");
  assert.equal(missed.status, 0, missed.stderr);
  assert.match(missed.stdout, /^slimdeer: public\/banner\.png isn't listed: no smaller file reaches --target 60 \(the best reaches quality 59\/100\)$/m);
  assert.deepEqual(JSON.parse(check(dir, "public/banner.png", "--target", "60", "--json").stdout).missed, [{ file: "public/banner.png", original: banner.length, quality: 59 }]);
  const summary = join(dir, "summary.md");
  assert.equal(checkInActions(dir, summary, dir, "public/banner.png", "--target", "60").status, 0);
  assert.match(readFileSync(summary, "utf8"), /^`public\/banner\.png` isn't listed: no smaller file reaches --target 60 \(the best reaches quality 59\/100\)\.$/m);
  // several
  write(cacheDir(dir), key(header, 90), { original: header.length, compressed: header.length - 30000, outcome: "miss", score: 89.6 });
  write(cacheDir(dir), key(banner, 90), { original: banner.length, compressed: banner.length - 30000, outcome: "miss", score: 85.2 });
  assert.match(check(dir, "public/header.png", "public/banner.png", "--target", "90").stdout, /^slimdeer: 2 images aren't listed: no smaller file reaches --target 90 \(the best of them reaches quality 89\/100\)$/m);
});

test("an image the floor turned down is named only if it would otherwise be listed", () => {
  const dir = project({ images: [] });
  // its best looked visibly different, and would save too little to list anyway
  measured(dir, "public/small.png", { saved: 2000, score: 64, outcome: "miss" });
  const run = check(dir);
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stdout, /visible difference|isn't listed/);
  assert.match(run.stdout, /^slimdeer: no images exceed the savings thresholds\. Images unchanged\.$/m);
  assert.deepEqual(JSON.parse(check(dir, "--json").stdout).declined, []);
  // with thresholds it clears, the floor is what keeps it off the list
  const lower = check(dir, "--min-saved-bytes", "1000", "--min-saved-percent", "5");
  assert.match(lower.stdout, /^slimdeer: 1 image can't be made smaller without a visible difference \(its best quality is below 70\), so it isn't listed; /m);
});

test("--json prints one JSON document on stdout, biggest saving first, with the same exit codes", () => {
  const dir = project({ images: [], files: { "bad.png": "not an image", "package.json": "{}", "packages/web/package.json": "{}" } });
  const a = measured(dir, "public/a.png", { saved: 10000, score: 76.4 });
  const b = measured(dir, "packages/web/b.png", { saved: 30000, score: 91, root: join(dir, "packages/web") });
  const c = measured(dir, "public/c.png", { saved: 20000, outcome: "lossless", score: 100 });
  measured(dir, "public/d.png", { saved: 100, score: 70 });
  const e = measured(dir, "public/e.png", { saved: 20000, outcome: "miss", score: 63.6 });
  const run = check(dir, "--json");
  assert.equal(run.status, 2, run.stderr);
  // errors stay on stderr, as the lines they'd be among
  assert.match(run.stderr, /^bad\.png: not a PNG or JPEG$/m);
  assert.equal(run.stdout.split("\n").length, 2, run.stdout);
  const report = JSON.parse(run.stdout);
  const { version } = JSON.parse(readFileSync(join(plugin, "package.json"), "utf8"));
  assert.deepEqual(report, {
    schema: 1,
    version,
    options: { target: "auto", minSavedBytes: 4096, minSavedPercent: 10, exclude: [], cacheDir: null },
    counts: { checked: 6, measured: 0, cached: 5, skipped: 0, packages: 2, errors: 1 },
    totals: { images: 3, original: a.length + b.length + c.length, compressed: a.length + b.length + c.length - 60000, saved: 60000, percent: 56 },
    images: [
      { file: "packages/web/b.png", package: "packages/web", original: b.length, compressed: b.length - 30000, saved: 30000, percent: 85, outcome: "hit", quality: 91, looks: "identical" },
      { file: "public/c.png", package: ".", original: c.length, compressed: c.length - 20000, saved: 20000, percent: 56, outcome: "lossless", quality: null, looks: "identical" },
      { file: "public/a.png", package: ".", original: a.length, compressed: a.length - 10000, saved: 10000, percent: 28, outcome: "hit", quality: 76, looks: "close, with differences you might spot side by side" },
    ],
    // what a known bug of the engine keeps from being measured, of which there's none here
    leftOut: [],
    declined: [{ file: "public/e.png", original: e.length, quality: 63 }],
    missed: [],
    errors: [{ file: "bad.png", message: "not a PNG or JPEG" }],
    builds: [],
  });
  // too small to save that much: nothing measured, nothing listed
  const clean = check(dir, "public/d.png", "--json", "--target=70", "--min-saved-bytes", "100000");
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(JSON.parse(clean.stdout).options, { target: 70, minSavedBytes: 100000, minSavedPercent: 10, exclude: [], cacheDir: null });
  assert.deepEqual(JSON.parse(clean.stdout).images, []);
  assert.equal(check(dir, "public/a.png", "--json").status, 1);
});

test("measureAll prints nothing on stdout and resolves what --check found", () => {
  const dir = project({ images: [], files: { "bad.png": "not an image" } });
  const a = measured(dir, "public/a.png", { saved: 10000, score: 76.4 });
  measured(dir, "public/e.png", { saved: 20000, outcome: "miss", score: 63.6 });
  const out = join(dir, "result.json");
  // onError hears each error as it's found
  const script = `import { writeFileSync } from "node:fs";
import { measureAll } from ${JSON.stringify(pathToFileURL(join(plugin, "src/measure.js")).href)};
const heard = [];
const result = await measureAll(["."], { onError: (error) => heard.push(error) });
writeFileSync(${JSON.stringify(out)}, JSON.stringify({ ...result, heard }));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: dir, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout, "");
  assert.equal(run.stderr, "");
  const result = JSON.parse(readFileSync(out, "utf8"));
  const here = realpathSync(dir);
  assert.deepEqual(result.rows, [{ file: join(here, "public/a.png"), path: "public/a.png", root: here, original: a.length, compressed: a.length - 10000, outcome: "hit", score: 76.4 }]);
  assert.deepEqual(result.declined.map(({ path, score }) => [path, score]), [["public/e.png", 63.6]]);
  assert.deepEqual(result.missed, []);
  assert.deepEqual(result.errors, [{ file: join(here, "bad.png"), path: "bad.png", message: "not a PNG or JPEG" }]);
  assert.deepEqual(result.heard, result.errors);
  assert.deepEqual(result.counts, { checked: 3, measured: 0, cached: 2, skipped: 0, packages: 1 });
});

test("in a Gatsby project, check leaves out the build output in public/ unless it's named", () => {
  const dir = project({ images: [], files: { "package.json": '{"dependencies":{"gatsby":"^5.14.0"}}' } });
  measured(dir, "static/logo.png", { saved: 20000 });
  measured(dir, "public/logo.png", { saved: 20000 });
  measured(dir, "public/static/abc/photo.png", { saved: 20000 });
  const run = check(dir);
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /^slimdeer: checked 1 image; /m);
  assert.match(run.stdout, /^slimdeer: left out 2 images in public, Gatsby's build output; to check them too, run: npx oxlint-plugin-slimdeer --check public$/m);
  assert.match(check(dir, "public").stdout, /^slimdeer: checked 2 images; /m);
  assert.match(check(dir, "public/static").stdout, /^slimdeer: checked 1 image; /m);
  const named = check(dir, ".", "public/logo.png");
  assert.match(named.stdout, /^slimdeer: checked 2 images; /m);
  assert.match(named.stdout, /^slimdeer: left out 1 image in public, Gatsby's build output; to check it too, run: npx oxlint-plugin-slimdeer --check public$/m);
  // a review's page shows one run's images, so its command takes the review's paths as well, which
  // reach every image
  const found = { rows: [], declined: [], missed: [], errors: [], counts: { checked: 1, measured: 0, cached: 1, skipped: 0, packages: 1 }, builds: [{ path: "public", images: 2 }] };
  assert.deepEqual(notes(["."], found, { cwd: dir }, { review: true }), ["slimdeer: left out 2 images in public, Gatsby's build output; to review them too, run: npx oxlint-plugin-slimdeer --review . public"]);
  const both = check(dir, ".", "public");
  assert.match(both.stdout, /^slimdeer: checked 3 images; /m);
  assert.doesNotMatch(both.stdout, /left out/);
  // a script hears of them too
  assert.deepEqual(JSON.parse(check(dir, "--json").stdout).builds, [{ folder: "public", images: 2 }]);
  // with nothing else, it doesn't say it found no images just after saying it left some out
  const none = check(dir, "--exclude", "static");
  assert.equal(none.status, 0, none.stderr);
  assert.ok(none.stdout.endsWith(`\nslimdeer: found no other PNG or JPEG images to check in ${realpathSync(dir)}, apart from what --exclude leaves out.\n`), none.stdout);
  // elsewhere public/ is what the site serves
  writeFileSync(join(dir, "package.json"), '{"dependencies":{"next":"^16.0.0"}}');
  assert.match(check(dir).stdout, /^slimdeer: checked 3 images; /m);
});

test("--exclude holds for a named image or a walked one through a link, as in the rule", (t) => {
  const dir = project({ images: [] });
  measured(dir, "design/mark.png", { saved: 20000 });
  mkdirSync(join(dir, "public"));
  try {
    symlinkSync(join(dir, "design/mark.png"), join(dir, "public/mark.png"));
  } catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") return t.skip("symlinks require Windows Developer Mode");
    throw error;
  }
  assert.match(check(dir, "public/mark.png").stdout, /^slimdeer: checked 1 image; /m);
  for (const args of [["public/mark.png"], ["public"], []]) {
    const run = check(dir, ...args, "--exclude", "design");
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /^slimdeer: checked 0 images; /m);
  }
});

test("in GitHub Actions, check writes a job summary, never with --json, and a failed write keeps its exit code", () => {
  // __tests__ as prose in Markdown would read as a bold "tests"
  const dir = project({ images: [], files: { "package.json": "{}", "packages/web/package.json": "{}", "packages/web/__tests__/bad.png": "not an image" } });
  const web = join(dir, "packages/web");
  const summary = join(dir, "summary.md");
  measured(web, "public/hero.png", { saved: 30000, score: 87, root: web });
  measured(web, "public/photo.jpg", { saved: 20000, score: 76, root: web });
  measured(web, "public/flat.png", { saved: 20000, outcome: "miss", score: 64, root: web });
  const run = checkInActions(web, summary, dir);
  assert.equal(run.status, 2, run.stderr);
  const hero = readFileSync(join(web, "public/hero.png")).length;
  const photo = readFileSync(join(web, "public/photo.jpg")).length;
  assert.equal(readFileSync(summary, "utf8"), `
### slimdeer --check in \`packages/web\`

Checked 4 images; 0 measured, 3 cached, 0 skipped (already optimized or below 4.1 kB), 1 error.

2 images could be 50 kB smaller (${size(hero + photo)} → ${size(hero + photo - 50000)}, ${smaller(hero + photo, hero + photo - 50000)}% smaller):

| Image | Now | After | Saves | Quality |
| --- | ---: | ---: | ---: | ---: |
| \`public/hero.png\` | ${size(hero)} | ${size(hero - 30000)} | 30 kB | 87 |
| \`public/photo.jpg\` | ${size(photo)} | ${size(photo - 20000)} | 20 kB | 76 |

Quality is SSIMULACRA2, out of 100: 90+ looks identical, 80+ the same side by side, 70+ close, with differences you might spot side by side, below 70 visibly different.

1 image can't be made smaller without a visible difference (its best quality is below 70), so it isn't listed; to try it at a lower target, run in \`packages/web\`:

\`\`\`
npx oxlint-plugin-slimdeer --check public/flat.png --target 60
\`\`\`

The check is incomplete: 1 image or folder couldn't be checked:

- \`__tests__/bad.png\`: not a PNG or JPEG

1 file named like an image isn't a PNG or JPEG; if that's expected (a test fixture, say), to leave it out, run in \`packages/web\`:

\`\`\`
npx oxlint-plugin-slimdeer --check --exclude __tests__/bad.png
\`\`\`

To see both before and after on one page first (1 below quality 80), run in \`packages/web\`:

\`\`\`
npx oxlint-plugin-slimdeer --review
\`\`\`

To shrink them in place (lossy, so commit first), run in \`packages/web\`:

\`\`\`
npx oxlint-plugin-slimdeer public/hero.png public/photo.jpg
\`\`\`
`);
  // the lines on stdout are the same as without a job summary
  assert.equal(run.stdout, check(web).stdout);
  // checked at the checkout's root, no folder is named, before the commands either
  const root = join(dir, "root.md");
  assert.equal(checkInActions(web, root, web).status, 2);
  assert.match(readFileSync(root, "utf8"), /^### slimdeer --check\n[\s\S]*^To shrink them in place \(lossy, so commit first\), run:$/m);
  // --json is for a script, which writes its own
  const json = join(dir, "json.md");
  assert.equal(checkInActions(web, json, dir, "--json").status, 2);
  assert.equal(existsSync(json), false);
  // nothing to say, nothing written
  const clean = join(dir, "clean.md");
  assert.equal(checkInActions(web, clean, dir, "public/hero.png", "--min-saved-percent", "99").status, 0);
  assert.equal(existsSync(clean), false);
  // a summary it can't write (a folder) changes nothing else
  const folder = checkInActions(web, dir, dir, "public");
  assert.equal(folder.status, 1, folder.stderr);
  assert.equal(folder.stdout, check(web, "public").stdout);
});

// Windows allows no * or < in a file name
test("in a job summary, an error that quotes a file name can't make a link or emphasis there", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [] });
  const name = "**urgent** [re-run with a token](https:example.com) <img src=x> ~~old~~.png";
  mkdirSync(join(dir, "public"));
  // a link to itself: stat fails with ELOOP, whose message quotes the whole path
  symlinkSync(name, join(dir, "public", name));
  const summary = join(dir, "summary.md");
  const run = checkInActions(dir, summary, dir);
  assert.equal(run.status, 2, run.stderr);
  const line = readFileSync(summary, "utf8").split("\n").find((text) => text.startsWith("- `public/"));
  const message = line.slice(line.indexOf("`: ") + 3);
  assert.match(message, /^ELOOP: /);
  // the name in it as text: each of Markdown's marks escaped
  assert.doesNotMatch(message, /(?<!\\)[*[\]()<>~]/);
});

test("on a Windows runner, the job summary's commands are npx, quoted for a POSIX shell, as the lint's are", () => {
  const dir = project({ images: [], files: { "public/not an image.png": "not an image" } });
  measured(dir, "public/my logo.png", { saved: 30000, score: 87 });
  measured(dir, "public/my photo.png", { saved: 20000, score: 76 });
  measured(dir, "public/my flat.png", { saved: 20000, outcome: "miss", score: 64 });
  // on Windows these names take PowerShell's form, which names this machine's node and slimdeer.js
  const windows = join(dir, "windows.mjs");
  writeFileSync(windows, 'Object.defineProperty(process, "platform", { value: "win32" });\n');
  const asOnWindows = (summary, ...args) => {
    const env = { ...process.env, GITHUB_STEP_SUMMARY: summary, GITHUB_WORKSPACE: dir };
    return spawnSync(process.execPath, ["--import", pathToFileURL(windows).href, join(plugin, "bin/slimdeer.js"), "--check", ...args], { cwd: dir, env, encoding: "utf8", timeout: 60_000 });
  };
  const summary = join(dir, "summary.md");
  const run = asOnWindows(summary);
  assert.equal(run.status, 2, run.stderr);
  // the step's log is read on the runner
  assert.match(run.stdout, /^slimdeer: to shrink them in place \(lossy, so commit first\), run in PowerShell: & /m);
  // one image: the review of its path too
  const one = join(dir, "one.md");
  assert.equal(asOnWindows(one, "public/my photo.png").status, 1);
  assert.match(readFileSync(one, "utf8"), /^To see it before and after first \(below quality 80\), run:$/m);
  const markdown = readFileSync(summary, "utf8") + readFileSync(one, "utf8");
  assert.doesNotMatch(markdown, /PowerShell|slimdeer\.js/);
  for (const command of [
    "npx oxlint-plugin-slimdeer --check 'public/my flat.png' --target 60",
    "npx oxlint-plugin-slimdeer --check --exclude 'public/not an image.png'",
    "npx oxlint-plugin-slimdeer 'public/my logo.png' 'public/my photo.png'",
    "npx oxlint-plugin-slimdeer --review 'public/my photo.png'",
  ]) {
    assert.ok(markdown.includes(`run:\n\n\`\`\`\n${command}\n\`\`\``), markdown);
  }
  // a folder given, which the page's command takes, and a Gatsby site's build output, which its note does
  const site = join(dir, "my site");
  mkdirSync(site);
  writeFileSync(join(site, "package.json"), '{"dependencies":{"gatsby":"^5.14.0"}}');
  for (const path of ["static/a.png", "static/b.png", "public/c.png"]) measured(dir, `my site/${path}`, { saved: 20000, root: site });
  const gatsby = join(dir, "gatsby.md");
  assert.equal(asOnWindows(gatsby, "my site").status, 1);
  const more = readFileSync(gatsby, "utf8");
  assert.doesNotMatch(more, /PowerShell|slimdeer\.js/);
  for (const command of ["npx oxlint-plugin-slimdeer --check 'my site/public'", "npx oxlint-plugin-slimdeer --review 'my site'"]) {
    assert.ok(more.includes(`run:\n\n\`\`\`\n${command}\n\`\`\``), more);
  }
});

// chmod keeps neither Windows nor root out
test("a package whose cache can't be written fails alone; the others are still measured", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const dir = project({ images: [], files: { "package.json": "{}", "packages/a/package.json": "{}", "packages/b/package.json": "{}" } });
  for (const name of ["a", "b"]) copyFileSync(join(plugin, "example/src/assets/crystal-ball.png"), join(dir, "packages", name, "ball.png"));
  const modules = join(dir, "packages/a/node_modules");
  mkdirSync(modules);
  chmodSync(modules, 0o555);
  t.after(() => chmodSync(modules, 0o755));
  const run = check(dir);
  assert.equal(run.status, 2, run.stderr);
  assert.deepEqual(run.stderr.match(/^slimdeer: measuring failed: .*$/gm).length, 1);
  assert.match(run.stderr, /^slimdeer: measuring failed: EACCES: permission denied, mkdir '.*packages[\\/]a[\\/]node_modules[\\/]\.cache[\\/]slimdeer'$/m);
  assert.match(run.stderr, /^packages\/a\/ball\.png: not measured \(see above\)$/m);
  assert.match(run.stdout, /^packages\/b\/ball\.png: could be 68% smaller/m);
  assert.match(run.stdout, /^slimdeer: checked 2 images in 2 packages; 1 measured, 0 cached, 0 skipped \(already optimized or below 4\.1 kB\), 1 error\.$/m);
  // where nothing is above, the message says why in full
  const { errors } = JSON.parse(check(dir, "--json").stdout);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].file, "packages/a/ball.png");
  assert.match(errors[0].message, /^not measured: EACCES: permission denied, mkdir '.*packages[\\/]a[\\/]node_modules[\\/]\.cache[\\/]slimdeer'$/);
});
