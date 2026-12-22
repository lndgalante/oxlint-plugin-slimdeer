// The command, npx oxlint-plugin-slimdeer.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs, { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { cacheDir } from "../src/cache.js";
import { flaggedList } from "../src/flagged.js";
import { mark, marked } from "../src/marker.js";
import { save } from "../src/shrink.js";
import { board, fade, flatJpeg, handled, oxlintSummary, plugin, slimdeer, project } from "./helpers.js";

test("--flagged keeps the lint's key when an export lands after the list is checked", () => {
  const file = "product.png";
  const original = Buffer.concat([readFileSync(join(plugin, "example/src/assets/crystal-ball.png")), Buffer.from([0])]);
  const replacement = readFileSync(join(plugin, "example/public/unused-fire.png"));
  const dir = project({ images: [], files: { [file]: original, "app.js": 'export default "./product.png";' } });
  oxlintSummary(dir);

  // Publish the next export after the chosen read, as a design tool could do.
  writeFileSync(join(dir, "export.cjs"), `const fs = require("node:fs");
const image = fs.realpathSync("product.png");
const read = fs.readFileSync;
let left = Number(process.env.SWAP_AFTER);
fs.readFileSync = function (path, ...args) {
  const bytes = read(path, ...args);
  if (path === image && --left === 0 && fs.existsSync("next.png")) fs.renameSync("next.png", image);
  return bytes;
};
require("node:module").syncBuiltinESMExports();`);
  const swap = (args, next, after = 1) => {
    writeFileSync(join(dir, file), original);
    writeFileSync(join(dir, "next.png"), next);
    return spawnSync(process.execPath, ["--require", "./export.cjs", join(plugin, "bin/slimdeer.js"), ...args], { cwd: dir, env: { ...process.env, SWAP_AFTER: String(after) }, encoding: "utf8" });
  };
  for (const args of [["--flagged"], ["--review", "--flagged"]]) {
    const run = swap([...args, "--target", "80"], replacement);
    const review = args.includes("--review");
    assert.equal(run.status, review ? 2 : 1, run.stdout + run.stderr);
    assert.match(run.stderr, review ? /changed while checking; run --review --flagged again/ : /changed since the last lint here; left as is/);
    assert.deepEqual(readFileSync(join(dir, file)), replacement);
    assert.equal(existsSync(join(cacheDir(dir), "review/index.html")), false);
    const done = mark(original);
    const again = swap(args, done);
    assert.equal(again.status, 0, again.stderr);
    assert.deepEqual(readFileSync(join(dir, file)), done);
  }
  // A different last byte after IEND keeps the input and its compressed preview the same size.
  // Replace it after measurement's final read, just before the review prepares its card.
  const sameSize = Buffer.from(original);
  sameSize[sameSize.length - 1] = 1;
  const late = swap(["--review", "--flagged"], sameSize, 3);
  assert.equal(late.status, 2, late.stdout + late.stderr);
  assert.match(late.stderr, /changed while reviewing; run --review --flagged again/);
  assert.equal(existsSync(join(cacheDir(dir), "review/index.html")), false);

  // A cached conversion still needs a worker to write its preview. Swap while the job is queued.
  writeFileSync(join(dir, file), original);
  const check = slimdeer(dir, "--check", "--format", "webp", file);
  assert.equal(check.status, 1, check.stdout + check.stderr);
  rmSync(join(cacheDir(dir), "previews"), { recursive: true, force: true }); // the one the check kept
  const copy = swap(["--review", "--flagged", "--format", "webp"], sameSize, 4);
  assert.equal(copy.status, 2, copy.stdout + copy.stderr);
  assert.match(copy.stderr, /changed while reviewing; run --review --flagged --format webp again/);
  assert.equal(existsSync(join(cacheDir(dir), "review/index.html")), false);

  writeFileSync(join(dir, file), original);
  const fresh = slimdeer(dir, "--flagged", "--target", "80");
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.equal(marked(readFileSync(join(dir, file))), true);

  const list = JSON.parse(readFileSync(flaggedList(dir), "utf8"));
  delete list.images[0].key;
  writeFileSync(flaggedList(dir), JSON.stringify(list));
  const legacy = swap(["--flagged"], replacement);
  assert.equal(legacy.status, 1, legacy.stdout + legacy.stderr);
  assert.deepEqual(readFileSync(join(dir, file)), replacement);
  assert.equal(slimdeer(dir, "--flagged").status, 0);
  assert.equal(marked(readFileSync(join(dir, file))), true);
});

test("makes several images smaller in place, and marks them", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  const run = slimdeer(dir, "src/assets/crystal-ball.png", "public/photo.jpg");
  assert.equal(run.status, 0, run.stderr);
  // several images run in parallel, so lines come in the order they finish
  assert.match(run.stdout, /^\[[12]\/2\] src\/assets\/crystal-ball\.png: 35 kB → 11 kB \(68% smaller, quality 87\/100: looks the same side by side\)$/m);
  assert.match(run.stdout, /^\[[12]\/2\] public\/photo\.jpg: 235 kB → 85 kB \(64% smaller, quality 76\/100: looks close, with differences you might spot side by side\)$/m);
  // a temporary folder is in no repository, so each original is kept; and no lint ran here, so the
  // line names none
  assert.match(run.stderr, /^slimdeer: 2 images, 271 kB → 96 kB \(174 kB smaller\); kept 2 originals in node_modules\/\.cache\/slimdeer\/originals\.$/m);
  assert.equal(marked(readFileSync(join(dir, "public/photo.jpg"))), true);
  assert.match(slimdeer(dir, "public/photo.jpg").stdout, /^public\/photo\.jpg: already shrunk by this command; left as is$/m);
});

test("-o writes elsewhere and leaves the image alone", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const before = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  const run = slimdeer(dir, "src/assets/crystal-ball.png", "-o", "smaller.png");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^src\/assets\/crystal-ball\.png → smaller\.png: 35 kB → 11 kB /m);
  assert.deepEqual(readFileSync(join(dir, "src/assets/crystal-ball.png")), before);
  assert.equal(marked(readFileSync(join(dir, "smaller.png"))), true);
});

test("-o naming a folder asks for a file before compressing anything", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const before = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  mkdirSync(join(dir, "out"));
  const run = slimdeer(dir, "src/assets/crystal-ball.png", "-o", "out");
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^oxlint-plugin-slimdeer: -o out is a folder: give the file to write, like -o out[\\/]crystal-ball\.png$/m);
  assert.deepEqual(readdirSync(join(dir, "out")), []);
  // the image's own folder: the same name would write over it, so no example
  const own = slimdeer(dir, "src/assets/crystal-ball.png", "-o", "src/assets/");
  assert.equal(own.status, 2);
  assert.match(own.stderr, /^oxlint-plugin-slimdeer: -o src\/assets\/ is a folder: give the file to write$/m);
  // the same folder spelled in another case, or through a link, is still the image's own
  const spellings = [existsSync(join(dir, "SRC/Assets")) ? "SRC/Assets" : null];
  try {
    symlinkSync(join(dir, "src/assets"), join(dir, "assets-link"), "junction");
    spellings.push("assets-link");
  } catch (error) {
    if (process.platform !== "win32") throw error;
  }
  for (const folder of spellings.filter(Boolean)) {
    assert.match(slimdeer(dir, "src/assets/crystal-ball.png", "-o", folder).stderr, new RegExp(`^oxlint-plugin-slimdeer: -o ${folder} is a folder: give the file to write$`, "m"));
  }
  assert.deepEqual(readFileSync(join(dir, "src/assets/crystal-ball.png")), before);
  // an example to paste, quoted
  mkdirSync(join(dir, "my out"));
  assert.match(slimdeer(dir, "src/assets/crystal-ball.png", "-o", "my out").stderr, /^oxlint-plugin-slimdeer: -o my out is a folder: give the file to write, like -o 'my out\/crystal-ball\.png'$/m);
});

test("-o naming the image itself, in another spelling or through a link, writes nothing", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const before = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  // another letter case is the same file on macOS and Windows
  const spellings = ["./src/assets/crystal-ball.png", existsSync(join(dir, "src/assets/Crystal-Ball.PNG")) ? "src/assets/Crystal-Ball.PNG" : null];
  try {
    symlinkSync(join(dir, "src/assets/crystal-ball.png"), join(dir, "ball-link.png"));
    spellings.push("ball-link.png");
  } catch (error) {
    if (process.platform !== "win32") throw error;
  }
  for (const out of spellings.filter(Boolean)) {
    const run = slimdeer(dir, "src/assets/crystal-ball.png", "-o", out);
    assert.equal(run.status, 2, `-o ${out}: ${run.stdout}`);
    assert.match(run.stderr, new RegExp(`^oxlint-plugin-slimdeer: -o ${out.replaceAll(".", "\\.")} is src/assets/crystal-ball\\.png itself: give another name, or leave out -o to shrink it in place$`, "m"));
  }
  assert.deepEqual(readFileSync(join(dir, "src/assets/crystal-ball.png")), before);
});

test("a target it can't reach leaves the file as it was", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const before = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  const run = slimdeer(dir, "src/assets/crystal-ball.png", "--target", "95");
  assert.equal(run.status, 0);
  assert.match(run.stdout, /no smaller file reaches --target 95 \(the best reaches quality 88\/100\); left as is$/m);
  assert.deepEqual(readFileSync(join(dir, "src/assets/crystal-ball.png")), before);
});

test("the best quality a missed target names is below that target", () => {
  // diagram.png's best at --target 91 scores 90.51, which rounded would be the very target it missed
  const dir = project({ images: ["src/assets/diagram.png"] });
  const run = slimdeer(dir, "src/assets/diagram.png", "--target", "91", "-o", "diagram.preview.png");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /: no smaller file reaches --target 91 \(the best reaches quality 90\/100\); copied as is$/m);
});

test("a file it can't shrink stays as it was, unmarked", () => {
  const dir = project({ images: ["src/assets/heart.png"] });
  const before = readFileSync(join(dir, "src/assets/heart.png"));
  const run = slimdeer(dir, "src/assets/heart.png");
  assert.equal(run.status, 0);
  assert.match(run.stdout, /slimdeer can't make it smaller; left as is$/m);
  assert.deepEqual(readFileSync(join(dir, "src/assets/heart.png")), before);
  assert.equal(marked(before), false);
});

test("a read-only image is left as it is", (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0) return t.skip("read-only means nothing to root, and Windows refuses on its own");
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  const before = readFileSync(file);
  chmodSync(file, 0o444);
  const run = slimdeer(dir, "src/assets/crystal-ball.png");
  assert.equal(run.status, 1, run.stdout);
  assert.match(run.stderr, /^src\/assets\/crystal-ball\.png: permission denied$/m);
  assert.deepEqual(readFileSync(file), before);
});

test("a read-only image is left as it is where access() lets every write through, as it does for root", { skip: process.platform === "win32" }, (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  const before = readFileSync(file);
  chmodSync(file, 0o444);
  // root's access(), in Docker and CI containers
  t.mock.method(fs, "accessSync", () => {});
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  assert.throws(() => save(file, Buffer.from("smaller")), { code: "EACCES", message: "permission denied" });
  assert.deepEqual(readFileSync(file), before);
});

test("an -o file that can't be written is named, not the image", (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0) return t.skip("read-only means nothing to root, and Windows refuses on its own");
  const dir = project({ images: ["src/assets/crystal-ball.png", "src/assets/heart.png"], files: { "kept.png": "an older preview" } });
  const locked = join(dir, "locked");
  mkdirSync(locked);
  chmodSync(locked, 0o555);
  t.after(() => chmodSync(locked, 0o755));
  chmodSync(join(dir, "kept.png"), 0o444);
  // a shrink, an image copied as is (heart.png), a copy in another format, and a read-only file
  for (const [image, out] of [["crystal-ball.png", "locked/out.png"], ["heart.png", "locked/out.png"], ["crystal-ball.png", "locked/out.webp"], ["crystal-ball.png", "kept.png"]]) {
    const run = slimdeer(dir, `src/assets/${image}`, "-o", out);
    assert.equal(run.status, 1, run.stdout);
    assert.equal(run.stderr, `src/assets/${image}: can't write ${out}: permission denied\n`);
  }
  assert.deepEqual(readdirSync(locked), []);
  assert.equal(readFileSync(join(dir, "kept.png"), "utf8"), "an older preview");
});

test("a Git LFS pointer is named as one, as --check names it, with how to fetch it", () => {
  const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 509372\n";
  const dir = project({ images: [], files: { "public/hero.png": pointer, "public/photo.jpg": pointer } });
  const line = "public/hero.png: a Git LFS pointer, not the image itself";
  // shrunk here, written as a copy, written to -o as a copy or a shrink
  for (const args of [["public/hero.png"], ["--format", "webp", "public/hero.png"], ["public/hero.png", "-o", "hero.webp"], ["public/hero.png", "-o", "out.png"]]) {
    assert.equal(slimdeer(dir, ...args).stderr.split("\n")[0], `${line}; git lfs pull fetches it`, args.join(" "));
  }
  // checked, where a line of its own says how
  assert.equal(slimdeer(dir, "--check", "public/hero.png").stderr.split("\n")[0], line);
  // and on the pool's engines
  assert.match(slimdeer(dir, "public/hero.png", "public/photo.jpg").stderr, /^\[[12]\/2\] public\/photo\.jpg: a Git LFS pointer, not the image itself; git lfs pull fetches it$/m);
});

test("with -o, an image it leaves as it was is copied, and the line says so", () => {
  const dir = project({ images: ["src/assets/heart.png"] });
  const run = slimdeer(dir, "src/assets/heart.png", "-o", "heart.preview.png");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^src\/assets\/heart\.png → heart\.preview\.png: slimdeer can't make it smaller; copied as is$/m);
  assert.deepEqual(readFileSync(join(dir, "heart.preview.png")), readFileSync(join(dir, "src/assets/heart.png")));
});

test("errors name the file, say why, and the others still get done", () => {
  const dir = project({ files: { "fade.png": fade() }, images: ["src/assets/crystal-ball.png"] });
  const run = slimdeer(dir, "missing.png", "fade.png", "src/assets/crystal-ball.png", "--target", "90");
  assert.equal(run.status, 1);
  assert.match(run.stderr, /^\[1\/3\] missing\.png: no such file or folder$/m);
  // the engine's panic on it is a known bug (known.js)
  assert.match(run.stderr, /^\[[23]\/3\] fade\.png: slimdeer 0\.3\.1 fails on this PNG's fade to transparent at --target 90 /m);
  assert.deepEqual(handled(run.stdout), ["src/assets/crystal-ball.png"]);
});

test("an image a known bug of the engine fails on is left as it is, with the report, and the command exits 1", () => {
  const dir = project({ files: { "public/flat.jpg": flatJpeg(), "src/assets/fade.png": fade() }, images: ["src/assets/crystal-ball.png"] });
  const images = ["public/flat.jpg", "src/assets/fade.png"].map((path) => ({ path, before: readFileSync(join(dir, path)) }));
  const flat = "slimdeer 0.3.1 can't shrink a flat-color JPEG (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/10)";
  const fading = "slimdeer 0.3.1 fails on this PNG's fade to transparent at --target 85 (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/9)";
  // asked to shrink an image it couldn't, as for one slimdeer turns down
  const one = slimdeer(dir, "public/flat.jpg");
  assert.equal(one.status, 1, one.stderr);
  assert.deepEqual([one.stdout, one.stderr], ["", `public/flat.jpg: ${flat}; left as is\n`]);
  // -o writes nothing: no file a script could take for slimdeer's
  const preview = slimdeer(dir, "src/assets/fade.png", "-o", "fade.preview.png", "--target", "85");
  assert.equal(preview.status, 1, preview.stderr);
  assert.equal(preview.stderr, `src/assets/fade.png: ${fading}; nothing written\n`);
  assert.equal(existsSync(join(dir, "fade.preview.png")), false);
  // on the pool, the others still get done
  const several = slimdeer(dir, "public/flat.jpg", "src/assets/fade.png", "src/assets/crystal-ball.png", "--target", "85");
  assert.equal(several.status, 1, several.stderr);
  assert.match(several.stderr, new RegExp(`^\\[[123]/3\\] public/flat\\.jpg: ${flat.replace(/[.()]/g, "\\$&")}; left as is$`, "m"));
  assert.match(several.stderr, new RegExp(`^\\[[123]/3\\] src/assets/fade\\.png: ${fading.replace(/[.()]/g, "\\$&")}; left as is$`, "m"));
  assert.doesNotMatch(several.stderr, /please report it/);
  assert.deepEqual(handled(several.stdout), ["src/assets/crystal-ball.png"]);
  // byte for byte, with no original kept for either: nothing was written over them
  for (const { path, before } of images) assert.deepEqual(readFileSync(join(dir, path)), before, path);
  const kept = join(cacheDir(dir), "originals");
  assert.deepEqual(existsSync(kept) ? readdirSync(kept).filter((name) => name !== "index.jsonl").flatMap((folder) => readdirSync(join(kept, folder))) : [], ["crystal-ball.png"]);
});

test("-o --json prints one JSON document of what it wrote, and its lines on stderr", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png", "src/assets/heart.png"], files: { "other.png": board(1), "fade.png": fade() } });
  const { version } = JSON.parse(readFileSync(join(plugin, "package.json"), "utf8"));
  const document = (run) => {
    assert.equal(run.stdout.split("\n").length, 2, run.stdout);
    return JSON.parse(run.stdout);
  };
  const shrunk = slimdeer(dir, "src/assets/crystal-ball.png", "-o", "out.png", "--json");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  const result = document(shrunk);
  const original = readFileSync(join(dir, "src/assets/crystal-ball.png")).length;
  assert.deepEqual(result, { schema: 1, version, input: "src/assets/crystal-ball.png", output: "out.png", outcome: "hit", score: result.score, original, compressed: readFileSync(join(dir, "out.png")).length, copiedAsIs: false, kept: null, error: null });
  assert.ok(result.score >= 70);
  assert.match(shrunk.stderr, /^src\/assets\/crystal-ball\.png → out\.png: 35 kB → /m);
  // an image slimdeer can't make smaller is copied as it is
  const heart = readFileSync(join(dir, "src/assets/heart.png")).length;
  const copied = document(slimdeer(dir, "src/assets/heart.png", "-o", "heart.png", "--json"));
  assert.deepEqual([copied.outcome, copied.score, copied.original, copied.compressed, copied.copiedAsIs], ["original", 100, heart, heart, true]);
  // over a file git can't restore: the copy it kept, from here
  const over = slimdeer(dir, "src/assets/crystal-ball.png", "-o", "other.png", "--json");
  assert.equal(over.status, 0, over.stderr);
  assert.match(document(over).kept, /^node_modules\/\.cache\/slimdeer\/originals\/[0-9a-f]{16}\/other\.png$/);
  assert.match(over.stderr, /^slimdeer: git can't restore other\.png /m);
  // and why it wrote nothing
  const failed = slimdeer(dir, "fade.png", "-o", "fade.out.png", "--target", "85", "--json");
  assert.equal(failed.status, 1, failed.stderr);
  const error = "slimdeer 0.3.1 fails on this PNG's fade to transparent at --target 85 (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/9); nothing written";
  assert.deepEqual(document(failed), { schema: 1, version, input: "fade.png", output: "fade.out.png", outcome: null, score: null, original: null, compressed: null, copiedAsIs: false, kept: null, error });
});

test("a write clears what writes cut short left in its folder, once stale, by the names slimdeer gives them alone", () => {
  const dir = project({ images: ["src/assets/heart.png"] });
  const folder = join(dir, "public");
  const stale = new Date(Date.now() - 3_600_000);
  const leave = (name, files) => {
    const path = join(folder, name);
    if (files) {
      mkdirSync(path, { recursive: true });
      for (const file of files) writeFileSync(join(path, file), "left");
    } else writeFileSync(path, "left");
    return path;
  };
  mkdirSync(folder, { recursive: true });
  // save()'s temporary files, and the folder a WebP or AVIF copy is written in (convert.js)
  for (const path of [leave(".hero.png.123.k2j4h5.tmp"), leave(".hero.webp.9.a.tmp"), leave(".slimdeer-Ab12Cd", ["hero.webp"]), leave(".slimdeer-Ef34Gh", []), leave(".team.png.1.b.tmp"), leave(".notes.txt.1.a.tmp"), leave("hero.png.1.a.tmp"), leave(".slimdeer-Zz99Yy", ["hero.png"]), leave(".slimdeer-cache", [])]) utimesSync(path, stale, stale);
  // one another run may be writing now
  leave(".logo.png.4.c.tmp");
  const run = slimdeer(dir, "src/assets/heart.png", "-o", "public/heart.png");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(readdirSync(folder).sort(), [".logo.png.4.c.tmp", ".notes.txt.1.a.tmp", ".slimdeer-Zz99Yy", ".slimdeer-cache", "heart.png", "hero.png.1.a.tmp"]);
});

test("arguments are checked: a mistake is one line, and where the help is", () => {
  const { version } = JSON.parse(readFileSync(join(plugin, "package.json"), "utf8"));
  assert.equal(slimdeer(plugin, "--version").stdout.trim(), version);
  assert.match(slimdeer(plugin, "--help").stdout, /^usage: oxlint-plugin-slimdeer IMAGE\.\.\./);
  const cases = [
    [["a.png", "--target", "200"], "--target must be auto or a number from 0 to 100, not 200"],
    [["a.png", "b.png", "-o", "c.png"], "-o takes one image; without it, each image is written in place"],
    [["a.png", "--frobnicate"], "unknown option --frobnicate"],
    [["--target", "80"], "no image given"],
  ];
  for (const [args, message] of cases) {
    const run = slimdeer(plugin, ...args);
    assert.equal(run.status, 2);
    // the mistake stays on screen: no usage after it
    assert.equal(run.stderr, `oxlint-plugin-slimdeer: ${message}\nRun npx oxlint-plugin-slimdeer --help to see every option.\n`);
  }
});

test("run bare, it says what it does, where to start, and where the lint rule is, on stderr", () => {
  const { version } = JSON.parse(readFileSync(join(plugin, "package.json"), "utf8"));
  const dir = project({ images: [] });
  const none = slimdeer(dir);
  assert.equal(none.status, 2);
  assert.equal(none.stdout, "");
  assert.equal(none.stderr, `oxlint-plugin-slimdeer ${version}
Finds PNGs and JPEGs that could be at least 4 KiB and 10% smaller at about the same visual
quality. It changes no image until you run a shrink command.

  npx oxlint-plugin-slimdeer --review --open   show each image before and after, on a page
  npx oxlint-plugin-slimdeer --check           list them here
  npx oxlint-plugin-slimdeer IMAGE...          shrink images in place (lossy)
  npx oxlint-plugin-slimdeer --help            every option

The lint rule, for your editor and pull requests:
https://github.com/lndgalante/oxlint-plugin-slimdeer#quick-start-with-oxlint
`);
  // the quick start that fits the project
  writeFileSync(join(dir, "package.json"), JSON.stringify({ devDependencies: { eslint: "^10.0.0" } }));
  assert.match(slimdeer(dir).stderr, /\nhttps:\/\/github\.com\/lndgalante\/oxlint-plugin-slimdeer#quick-start-with-eslint\n$/);
  // in a folder deleted from under the shell, with no package.json to go by: oxlint's (Windows can't
  // delete a folder a process is in)
  if (process.platform === "win32") return;
  const gone = join(dir, "gone");
  mkdirSync(gone);
  const deleted = spawnSync("sh", ["-c", 'cd "$1" && rmdir "$1" && exec "$2" "$3"', "sh", gone, process.execPath, join(plugin, "bin", "slimdeer.js")], { encoding: "utf8", timeout: 60_000 });
  assert.equal(deleted.status, 2, deleted.stderr);
  assert.equal(deleted.stderr, none.stderr);
});

test("an unknown option close to a known one, and --dry-run, say which was meant", () => {
  const cases = [
    [["--chek"], "unknown option --chek; did you mean --check?"],
    // two letters swapped are one edit
    [["--chekc"], "unknown option --chekc; did you mean --check?"],
    [["-check"], "unknown option -check; did you mean --check?"],
    [["--Review"], "unknown option --Review; did you mean --review?"],
    [["a.png", "--taget=80"], "unknown option --taget=80; did you mean --target?"],
    [["--check", "--min-saved-byte", "1"], "unknown option --min-saved-byte; did you mean --min-saved-bytes?"],
    [["--check", "--fromat", "webp"], "unknown option --fromat; did you mean --format?"],
    [["--check", "--cachedir", "x"], "unknown option --cachedir; did you mean --cache-dir?"],
    [["--check", "--excludes", "x"], "unknown option --excludes; did you mean --exclude?"],
    [["--flaged"], "unknown option --flaged; did you mean --flagged?"],
    [["--versoin"], "unknown option --versoin; did you mean --version?"],
    [["--dry-run"], "unknown option --dry-run; did you mean --check? It measures and changes no image."],
    [["public/hero.png", "--dryrun"], "unknown option --dryrun; did you mean --check? It measures and changes no image."],
    // with an option that --check can't be combined with, or that already changes no image
    [["--flagged", "--dry-run"], "unknown option --dry-run; did you mean --review --flagged? It shows what the lint flagged and changes no image."],
    [["--dry-run", "--flagged", "--target", "80"], "unknown option --dry-run; did you mean --review --flagged? It shows what the lint flagged and changes no image."],
    [["public/hero.png", "-o", "preview.png", "--dry-run"], "unknown option --dry-run; leave it out: with -o, only OUT is written, and the image stays as it is"],
    [["--check", "--dry-run"], "unknown option --dry-run; leave it out: --check changes no image"],
    [["--dry-run", "--review", "public"], "unknown option --dry-run; leave it out: --review changes no image"],
    // after --, each is a path
    [["--dry-run", "--", "--check"], "unknown option --dry-run; did you mean --check? It measures and changes no image."],
    // more than two edits from any, or a short option, which every short typo is near
    [["--frobnicate"], "unknown option --frobnicate"],
    [["--check", "--min-saved-percentage", "5"], "unknown option --min-saved-percentage"],
    [["-x"], "unknown option -x"],
  ];
  for (const [args, message] of cases) {
    const run = slimdeer(plugin, ...args);
    assert.equal(run.status, 2, args.join(" "));
    assert.equal(run.stderr, `oxlint-plugin-slimdeer: ${message}\nRun npx oxlint-plugin-slimdeer --help to see every option.\n`, args.join(" "));
  }
});

test("an option typed without its dashes is a mistake, unless a file has that name", () => {
  const dir = project({ images: [], files: { "a.png": board(1) } });
  for (const word of ["check", "review", "flagged", "help", "version", "open", "json", "format", "target"]) {
    // before any work: a.png, named first, isn't shrunk
    const run = slimdeer(dir, "a.png", word);
    assert.equal(run.status, 2, word);
    assert.equal(run.stderr, `oxlint-plugin-slimdeer: ${word} is not a file here; did you mean --${word}?\nRun npx oxlint-plugin-slimdeer --help to see every option.\n`, word);
  }
  assert.deepEqual(readFileSync(join(dir, "a.png")), board(1));
  assert.equal(slimdeer(dir, "target", "80").stderr.split("\n")[0], "oxlint-plugin-slimdeer: target is not a file here; did you mean --target?");
  // with its option given, the word is a path, missing as any other
  const again = slimdeer(dir, "--check", "check");
  assert.equal(again.status, 2);
  assert.equal(again.stderr, "check: no such file or folder\n");
  // after --, each is a path, as before
  assert.match(slimdeer(dir, "--", "check").stderr, /^check: no such file or folder$/m);
  // a file of that name is used as one: shrunk, or checked
  writeFileSync(join(dir, "check"), board(2));
  mkdirSync(join(dir, "review"));
  writeFileSync(join(dir, "review", "b.png"), board(3));
  const checked = slimdeer(dir, "--check", "review");
  assert.equal(checked.status, 1, checked.stderr);
  assert.match(checked.stdout, /^review\/b\.png: could be /m);
  const shrunk = slimdeer(dir, "check");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.match(shrunk.stdout, /^check: 12 kB → \d+ B /m);
  assert.equal(marked(readFileSync(join(dir, "check"))), true);
});

/** A pattern for the line the command prints for the mistake `message`, word for word. */
function mistake(message) {
  return new RegExp(`^oxlint-plugin-slimdeer: ${message.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m");
}

test("an option's value can follow an = sign", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const before = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  const run = slimdeer(dir, "--check", "src", "--target=95", "--min-saved-bytes=1000", "--min-saved-percent=0", "--exclude=public/**", "--cache-dir=.slimdeer");
  assert.equal(run.status, 0, run.stderr);
  // the values took: measured at 95 into .slimdeer, where nothing reaches 95
  assert.match(run.stdout, /^slimdeer: checked 1 image; 1 measured, 0 cached, 0 skipped \(already optimized or below 1\.0 kB\), 0 errors\.$/m);
  assert.equal(readdirSync(join(dir, ".slimdeer")).length > 0, true);
  // = keeps the checks a value gets the other way, and an option without a value says so
  const cases = [
    [["a.png", "--target="], "--target needs a value"],
    [["a.png", "--target=200"], "--target must be auto or a number from 0 to 100, not 200"],
    [["--check", "--exclude="], "--exclude needs a value"],
    // the same words for an empty value the other way, as a script's unset variable gives it (-o "$OUT")
    [["--check", "--exclude", " "], "--exclude needs a value"],
    [["a.png", "-o", ""], "-o needs a value"],
    [["a.png", "--target", ""], "--target needs a value"],
    [["--check", "--min-saved-bytes", ""], "--min-saved-bytes needs a value"],
    [["--check", "--min-saved-percent=101"], "--min-saved-percent must be a number from 0 to 100, not 101"],
    [["--check=src"], "--check takes no value"],
    [["--check", "--json=true"], "--json takes no value"],
    [["a.png", "--frobnicate=1"], "unknown option --frobnicate=1"],
  ];
  for (const [args, message] of cases) assert.match(slimdeer(dir, ...args).stderr, mistake(message), args.join(" "));
  assert.equal(slimdeer(dir, "src/assets/crystal-ball.png", "--target=auto", "-o", "out.png").status, 0);
  assert.deepEqual(readFileSync(join(dir, "src/assets/crystal-ball.png")), before);
});

test("--json, --review and --open go only with what they belong to", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const before = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  const cases = [
    [["src/assets/crystal-ball.png", "--json"], "--json requires --check or -o"],
    [["--flagged", "--json"], "--json requires --check or -o"],
    [["src/assets/crystal-ball.png", "-o", "x.webp", "--json"], "--json goes with -o and a PNG or JPEG OUT, not WebP"],
    [["--review", "--check"], "--review cannot be combined with --check, -o or --json"],
    [["--review", "--json"], "--review cannot be combined with --check, -o or --json"],
    [["--review", "src/assets/crystal-ball.png", "-o", "x.png"], "--review cannot be combined with --check, -o or --json"],
    [["--check", "--open"], "--open requires --review"],
    [["src/assets/crystal-ball.png", "--open"], "--open requires --review"],
    [["src/assets/crystal-ball.png", "--exclude", "public"], "--min-saved-bytes, --min-saved-percent, --exclude and --cache-dir require --check or --review"],
    // --review --flagged shows what the lint chose, by the lint's own thresholds and exclusions
    [["--review", "--flagged", "--check"], "--review cannot be combined with --check, -o or --json"],
    [["--review", "--flagged", "--json"], "--review cannot be combined with --check, -o or --json"],
    [["--flagged", "--review", "-o", "x.png"], "--review cannot be combined with --check, -o or --json"],
    [["--review", "--flagged", "src/assets/crystal-ball.png"], "--flagged takes no images and no -o"],
    [["--review", "--flagged", "--exclude", "public"], "--review --flagged cannot be combined with --exclude, --min-saved-bytes or --min-saved-percent"],
    [["--review", "--flagged", "--min-saved-bytes=100"], "--review --flagged cannot be combined with --exclude, --min-saved-bytes or --min-saved-percent"],
    [["--review", "--flagged", "--min-saved-percent", "5"], "--review --flagged cannot be combined with --exclude, --min-saved-bytes or --min-saved-percent"],
  ];
  for (const [args, message] of cases) {
    const run = slimdeer(dir, ...args);
    assert.equal(run.status, 2, args.join(" "));
    assert.match(run.stderr, mistake(message), args.join(" "));
  }
  assert.deepEqual(readFileSync(join(dir, "src/assets/crystal-ball.png")), before);
});

test("the help covers every mode and option in 100 columns", () => {
  const help = slimdeer(plugin, "--help").stdout;
  for (const option of ["--check", "--json", "--review", "--open", "--flagged", "--reviewed", "--lint-id", "--init --ci", "-o OUT", "--target", "--min-saved-bytes", "--min-saved-percent", "--exclude", "--cache-dir", "--target=80"]) assert.ok(help.includes(option), option);
  assert.match(help, /looks about the\s+same/);
  assert.match(help, /warms the lint's cache/);
  assert.match(help, /Images git can't restore are copied to node_modules\/\.cache\/slimdeer\/originals first,\nwhere they stay until node_modules is deleted \(npm ci deletes it\)\./);
  // -o replaces what is at OUT, as cp does, after a copy of one git can't restore
  assert.match(help, /-o OUT +write to OUT, over any file there/);
  // an image slimdeer can't measure for a known bug of its engine isn't one the check couldn't check,
  // nor the review, which exits 2 where the check would
  assert.match(help, /couldn't be checked \(known engine bugs aside\)\./);
  assert.match(help, /\n--review exits 0 when it wrote the page or found nothing to review, and 2 where --check would,\n/);
  // a page that ticks every image would offer to shrink what the rule's exclude keeps
  assert.match(help, /\nLike --check, it reads no linter configuration; with --flagged, it shows what the lint flagged\.\n/);
  // a usage line names every option its mode takes, so the longest runs past 100 columns
  assert.ok(help.split("\n").every((line) => line.length <= 100 || line.startsWith("       oxlint-plugin-slimdeer --review --flagged ")), help);
  assert.ok(help.split("\n").length <= 55);
});

/** The command's run in `cwd` with its stdout closed before it writes (with `both`, its stderr too), as `| head -1` closes it early. */
async function cutShort(cwd, args, { both = false } = {}) {
  const child = spawn(process.execPath, [join(plugin, "bin", "slimdeer.js"), ...args], { cwd, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.destroy();
  let stderr = "";
  if (both) child.stderr.destroy();
  else child.stderr.on("data", (chunk) => (stderr += chunk));
  const [status] = await once(child, "close");
  return { status, stderr };
}

test("a reader that stops reading stops the printing, not the work", async () => {
  const dir = project({ images: ["src/assets/crystal-ball.png", "public/photo.jpg", "public/unused-fire.png"] });
  const images = ["src/assets/crystal-ball.png", "public/photo.jpg", "public/unused-fire.png"];
  const run = await cutShort(dir, images);
  assert.equal(run.status, 0, run.stderr);
  assert.doesNotMatch(run.stderr, /EPIPE|Unhandled/);
  // every image shrunk, and the total said where it can still be read
  for (const image of images) assert.equal(marked(readFileSync(join(dir, image))), true, image);
  assert.match(run.stderr, /^slimdeer: 3 images, .* smaller\); kept 3 originals in node_modules\/\.cache\/slimdeer\/originals\.$/m);
  // --check, with both streams gone: the exit code still tells, and the cache is warm
  const other = project({ images: ["src/assets/crystal-ball.png"] });
  assert.equal((await cutShort(other, ["--check"], { both: true })).status, 1);
  assert.match(slimdeer(other, "--check").stdout, /1 cached/);
});

test("the same image named twice is shrunk once", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const run = slimdeer(dir, "src/assets/crystal-ball.png", "./src/assets/crystal-ball.png");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(handled(run.stdout), ["src/assets/crystal-ball.png"]);
});

test("the same image named in another letter case is shrunk once", (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  if (!existsSync(join(dir, "src/assets/Crystal-Ball.png"))) return t.skip("this file system tells letter case apart");
  const run = slimdeer(dir, "src/assets/crystal-ball.png", "src/assets/Crystal-Ball.png");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(handled(run.stdout), ["src/assets/crystal-ball.png"]);
});

test("check options reject mistakes before changing an image", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = "src/assets/crystal-ball.png";
  const before = readFileSync(join(dir, file));
  const cases = [
    ["--check", file, "-o", "preview.png"],
    ["--check", "--flagged"],
    ["--check", "--min-saved-bytes", "-1"],
    ["--check", "--min-saved-bytes", "0.5"],
    ["--check", "--min-saved-percent", "101"],
    ["--check", "--min-saved-percent", "NaN"],
    ["--check", "--exclude", ""],
    ["--check", "--cache-dir"],
    [file, "--exclude", "public"],
    [file, "--min-saved-bytes", "4096"],
    [file, "--cache-dir", ".slimdeer"],
    [file, "-o", "--check"],
  ];
  for (const args of cases) {
    const run = slimdeer(dir, ...args);
    assert.equal(run.status, 2, `${args.join(" ")}\n${run.stderr}`);
    assert.match(run.stderr, /^oxlint-plugin-slimdeer: .*\nRun npx oxlint-plugin-slimdeer --help to see every option\.\n$/);
  }
  assert.deepEqual(readFileSync(join(dir, file)), before);
});

test("-- accepts image names starting with a hyphen", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  writeFileSync(join(dir, "-image.png"), readFileSync(join(dir, "src/assets/crystal-ball.png")));
  const run = slimdeer(dir, "--", "-image.png");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(marked(readFileSync(join(dir, "-image.png"))), true);
});

test("shrinking through a symlink preserves the link and updates its target once", (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const source = join(dir, "src/assets/crystal-ball.png");
  const link = join(dir, "linked.png");
  try {
    symlinkSync(source, link);
  } catch (error) {
    if (process.platform === "win32" && error.code === "EPERM") return t.skip("symlinks require Windows Developer Mode");
    throw error;
  }
  const run = slimdeer(dir, "linked.png", "src/assets/crystal-ball.png");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(handled(run.stdout), ["linked.png"]);
  assert.equal(lstatSync(link).isSymbolicLink(), true);
  assert.equal(marked(readFileSync(source)), true);
});

test("a closed stderr while another lint holds the lock changes nothing but the printing", async () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const lock = join(cacheDir(dir), "measuring.lock");
  mkdirSync(cacheDir(dir), { recursive: true });
  // another live process holds it (this one), so the check says it waits, to a stderr that's gone
  writeFileSync(lock, `${process.pid} 0`);
  const run = cutShort(dir, ["--check"], { both: true });
  // then lets it go: the check measures, as it would have with stderr open
  const release = setTimeout(() => rmSync(lock, { force: true }), 1500);
  const { status } = await run;
  clearTimeout(release);
  assert.equal(status, 1);
  assert.match(slimdeer(dir, "--check").stdout, /1 cached/);
});

// Windows refuses control characters in file names
test("a file name's control characters reach no line the command or the lint prints", { skip: process.platform === "win32" }, () => {
  // an escape sequence that would turn the terminal red, a bell, and a line break
  const odd = "public/a\x1b[31mred\x07\nline.png";
  const shown = "public/a\uFFFD[31mred\uFFFD\uFFFDline.png";
  const bad = "public/b\x1b\x07\n.png";
  const code = 'export const bad = "/b\\x1b\\x07\\n.png";\nexport const odd = "/a\\x1b[31mred\\x07\\nline.png";\n';
  const dir = project({ images: ["src/assets/crystal-ball.png", "public/photo.jpg"], files: { [bad]: "not an image ".repeat(400), "src/App.jsx": code } });
  copyFileSync(join(dir, "src/assets/crystal-ball.png"), join(dir, odd));
  // whole lines, each control character one U+FFFD, and the name on the line it's on
  const clean = (run, ...names) => {
    const out = `${run.stdout}${run.stderr}`;
    assert.doesNotMatch(out.replaceAll("\n", ""), /\p{Cc}/u, out);
    for (const name of names) assert.ok(out.split("\n").some((line) => line.includes(name)), `${name} in\n${out}`);
    return out;
  };
  // in a command, each name as a POSIX shell reads it back: a U+FFFD there would name another file
  const typed = "public/a$'\\x1b''[31mred'$'\\x07\\x0a'line.png";
  // --check's rows, error, note and commands
  const check = slimdeer(dir, "--check", "public");
  assert.equal(check.status, 2);
  const checked = clean(check, `${shown}: could be`, "public/b\uFFFD\uFFFD\uFFFD.png: not a PNG or JPEG", "--exclude public/b$'\\x1b\\x07\\x0a'.png");
  const shrink = checked.match(/^slimdeer: to shrink them in place .*?, run: npx oxlint-plugin-slimdeer (.*)$/m)[1];
  assert.equal(shrink, `public/photo.jpg ${typed}`);
  // the review's lines and errors
  clean(slimdeer(dir, "--review", "public"), "public/b\uFFFD\uFFFD\uFFFD.png: not a PNG or JPEG", "slimdeer: 1 file named like an image");
  // the lint's warning for an image so named, with its command, and its line for an image it skips
  const lint = spawnSync(process.execPath, [join(plugin, "node_modules", "oxlint", "bin", "oxlint"), "--format", "unix"], { cwd: dir, encoding: "utf8" });
  assert.equal(lint.status, 0, lint.stderr);
  clean(lint, "a\uFFFD[31mred\uFFFD\uFFFDline.png could be", `Run: npx oxlint-plugin-slimdeer ${typed}`, "slimdeer: skipped public/b\uFFFD\uFFFD\uFFFD.png: not a PNG or JPEG");
  // the shrink's lines: several (from the command --check printed, as a shell runs it), one, and one that fails
  const printed = spawnSync("bash", ["-c", `"$0" "$1" ${shrink}`, process.execPath, join(plugin, "bin", "slimdeer.js")], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(printed.status, 0, printed.stderr);
  clean(printed, `${shown}: 35 kB`);
  clean(slimdeer(dir, odd), `${shown}: already shrunk by this command; left as is`);
  clean(slimdeer(dir, bad), "public/b\uFFFD\uFFFD\uFFFD.png: not a PNG or JPEG");
  // and a mistake in the arguments
  clean(slimdeer(dir, odd, "--frobnicate\x1b"), "unknown option --frobnicate\uFFFD");
});

test("an error nothing expected exits 2 in one line, never 1, and with --json as a JSON document on stdout", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [], files: { "public/hero.png": board() } });
  const bin = join(plugin, "bin", "slimdeer.js");
  // stdin a folder (--stdin < public): Node's own crash printed a stack and exited 1, "images found"
  const folder = fs.openSync(join(dir, "public"), "r");
  const stdin = spawnSync(process.execPath, [bin, "--check", "--json", "--stdin"], { cwd: dir, stdio: [folder, "pipe", "pipe"], encoding: "utf8" });
  fs.closeSync(folder);
  assert.equal(stdin.status, 2, stdin.stderr);
  assert.deepEqual(JSON.parse(stdin.stdout), { schema: 1, error: "--stdin couldn't read stdin: it is a folder, not a list of paths (pipe them in, one per line or NUL-separated)" });
  assert.equal(stdin.stderr, `oxlint-plugin-slimdeer: ${JSON.parse(stdin.stdout).error}\n`);
  // a throw no code here catches: in the run, and in a callback once it's under way
  const crash = (code, ...args) => spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(code)}`, bin, ...args], { cwd: dir, encoding: "utf8", timeout: 60_000 });
  const thrown = crash("process.cwd = () => { throw new Error('boom'); };", "--flagged");
  assert.equal(thrown.status, 2, thrown.stderr);
  assert.equal(thrown.stderr, "oxlint-plugin-slimdeer: boom\n");
  const later = crash(`const on = process.on;
process.on = function (name, listener) {
  if (name === "uncaughtException") setImmediate(() => { throw new Error("late"); });
  return on.call(this, name, listener);
};`, "--check", "--json", "public");
  assert.equal(later.status, 2, later.stderr);
  assert.deepEqual(JSON.parse(later.stdout), { schema: 1, error: "late" });
  assert.match(later.stderr, /^oxlint-plugin-slimdeer: late\n$/m);
  assert.doesNotMatch(later.stderr, /^\s+at /m);
});

test("with --json, a mistake or an error that stops the run is a JSON document on stdout too", () => {
  const dir = project({ images: [], files: { "public/hero.png": board() } });
  const cases = [
    [["--check", "--json", "--target", "200"], "--target must be auto or a number from 0 to 100, not 200"],
    // seen before the mistake parse() stops at
    [["--check", "--target", "200", "--json"], "--target must be auto or a number from 0 to 100, not 200"],
    [["--check", "--json", "--config", "missing.json"], `can't read config ${join(realpathSync(dir), "missing.json")}: no such file or folder`],
    [["--json", "public/hero.png"], "--json requires --check or -o"],
  ];
  for (const [args, error] of cases) {
    const run = slimdeer(dir, ...args);
    assert.equal(run.status, 2, args.join(" "));
    assert.deepEqual(JSON.parse(run.stdout), { schema: 1, error }, args.join(" "));
    assert.match(run.stderr, mistake(error));
  }
  // without --json, stdout stays empty
  assert.equal(slimdeer(dir, "--check", "--target", "200").stdout, "");
});

test("a value option given twice is a mistake, --exclude aside, and -o takes an = sign too", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const image = "src/assets/crystal-ball.png";
  const before = readFileSync(join(dir, image));
  for (const [args, message] of [
    [["--check", "--target", "80", "--target=90"], "--target was given twice; give it once"],
    [[image, "-o", "a.png", "-o", "b.png"], "-o was given twice; give it once"],
    [["--check", "--cache-dir", "a", "--cache-dir", "b"], "--cache-dir was given twice; give it once"],
  ]) {
    const run = slimdeer(dir, ...args);
    assert.equal(run.status, 2, args.join(" "));
    assert.match(run.stderr, mistake(message));
  }
  assert.equal(slimdeer(dir, "--check", "--exclude", "public", "--exclude=src").status, 0);
  const out = slimdeer(dir, image, "-o=preview.png");
  assert.equal(out.status, 0, out.stderr);
  assert.ok(existsSync(join(dir, "preview.png")));
  assert.deepEqual(readFileSync(join(dir, image)), before);
});

test("a glob the shell passed on as it is, quoted or on Windows, names the images it matches", () => {
  const dir = project({ images: ["src/assets/crystal-ball.png", "public/photo.jpg", "public/unused-fire.png"] });
  const run = slimdeer(dir, "--check", "--json", "public/*.png", "src/**/*.png");
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file).sort(), ["public/unused-fire.png", "src/assets/crystal-ball.png"]);
  // one that matches nothing is still a path that isn't there
  const none = slimdeer(dir, "--check", "public/*.gif");
  assert.equal(none.status, 2);
  assert.match(none.stderr, /^public\/\*\.gif: no PNG or JPEG image matches this pattern$/m);
  // with an --exclude too, unless what it leaves out is what the glob matched
  const excluding = slimdeer(dir, "--check", "public/*.gif", "--exclude", "src");
  assert.equal(excluding.status, 2);
  assert.match(excluding.stderr, /^public\/\*\.gif: no PNG or JPEG image matches this pattern$/m);
  const excluded = slimdeer(dir, "--check", "public/*.png", "--exclude", "public/unused-fire.png");
  assert.equal(excluded.status, 0, excluded.stderr);
  assert.match(excluded.stdout, /apart from what --exclude leaves out/);
  // and -o still takes one image, however many a glob names
  assert.match(slimdeer(dir, "public/*", "-o", "out.png").stderr, mistake("-o takes one image; without it, each image is written in place"));
});
