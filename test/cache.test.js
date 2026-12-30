import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fill } from "../src/batch.js";
import { cacheDir, convertKey, ENGINE, fileKey, key, read, reportable, RUN, write } from "../src/cache.js";
import { compress, convert } from "../src/engine.js";
import { keepMetadata, mark } from "../src/marker.js";
import { board, cutPhoto, eslint, heights, noisy, oxlint, oxlintSummary, previousKey, slimdeer, project, turn, withDiagram } from "./helpers.js";

test("cache readers reject invalid values and mismatched sizes, formats, targets and outcomes", () => {
  const dir = cacheDir(project({ images: [] }));
  const expected = { original: 100 };
  const own = { original: 100, compressed: 60, outcome: "hit", score: 87.35 };
  const copy = { ...own, format: "webp", target: 87.35 };
  const cached = (value, request = expected) => {
    write(dir, "value", value);
    return read(dir, "value", request);
  };
  assert.deepEqual(cached(own), own);
  const miss = { ...own, outcome: "miss", score: -1 };
  assert.deepEqual(cached(miss), miss);
  for (const invalid of [
    {}, [], "x", { ...own, original: 101 }, { ...own, compressed: 2.5 }, { ...own, compressed: -1 },
    { ...own, outcome: "unknown" }, { ...own, score: null }, { ...own, score: 101 }, { ...own, score: -1 }, { ...own, skipped: true },
    { original: 100, skipped: "unsupported", score: 90 }, { original: 100, skipped: "unsupported", compressed: 12 },
    { original: 101, outcome: "output" }, { skipped: "" }, { skipped: "no", failed: true, known: "other" }, copy,
  ]) assert.equal(cached(invalid), null, JSON.stringify(invalid));
  for (const format of ["webp", "avif"]) {
    const request = { format, original: 100, target: 87.346 };
    const valid = { ...copy, format };
    assert.deepEqual(cached(valid, request), valid);
    for (const value of [
      {}, own, { ...valid, target: 85 }, { ...valid, format: "jpg" }, { ...valid, original: 99 },
      { ...valid, outcome: "original" }, { ...valid, score: 87.345 }, { ...valid, outcome: "miss" },
    ]) {
      assert.equal(cached(value, request), null);
    }
  }
});

test("a parseable broken measurement cannot suppress warnings or turn a WebP check green", () => {
  const file = "src/assets/crystal-ball.png";
  const dir = project({ images: [file], files: { "src/a.js": 'import "./assets/crystal-ball.png";' } });
  const bytes = readFileSync(join(dir, file));
  const cache = cacheDir(dir);
  for (const lint of [eslint, oxlint]) {
    write(cache, key(bytes), {});
    assert.equal(lint(dir, "src").found.length, 1);
    assert.equal(read(cache, key(bytes)).original, bytes.length);
  }
  const target = read(cache, key(bytes)).score;
  write(cache, convertKey(bytes, target, "webp"), {});
  const result = slimdeer(dir, "--check", "--json", "--format", "webp");
  assert.equal(result.status, 1, result.stderr);
  const copy = convert(bytes, "webp", target);
  assert.equal(JSON.parse(result.stdout).totals.saved, bytes.length - copy.output.length);
  assert.equal(read(cache, convertKey(bytes, target, "webp")).compressed, copy.output.length);
});

test("a miss or a result missing its original orientation cannot suppress another input", async () => {
  const target = 60;
  const missed = noisy();
  const miss = compress(missed, target);
  assert.equal(miss.outcome, "miss");
  const plain = Buffer.from(compress(board(), target).output);
  const rotated = turn(plain, 6);
  // Before restoring eXIf, the optimized image is identical to plain.
  assert.deepEqual(Buffer.from(compress(rotated, target).output), plain);
  const dir = project({ images: [], files: { "missed.png": missed, "plain.png": plain, "rotated.png": rotated } });
  const files = ["missed.png", "plain.png", "rotated.png"].map((name) => join(dir, name));
  for (const workers of [1, 2]) {
    const cache = join(dir, "cache-" + workers);
    const request = { dir: cache, files, target, workers };
    assert.equal((await fill(request)).computed, 3);
    assert.equal(read(cache, key(missed, target)).outcome, "miss");
    assert.equal(read(cache, key(miss.output, target)), null);
    assert.equal((await fill(request)).cached, 3);
  }
});

test("a same-size replacement with preserved mtime gets a new content key", () => {
  const dir = project({ images: [] });
  const file = join(dir, "image.png");
  const replacement = join(dir, "replacement.png");
  const time = new Date("2020-01-01T00:00:00Z");
  writeFileSync(file, "before");
  utimesSync(file, time, time);
  const before = fileKey(file);
  assert.equal(fileKey(file), before);
  writeFileSync(replacement, "after!");
  utimesSync(replacement, time, time);
  renameSync(replacement, file);
  const after = fileKey(file);
  assert.notEqual(after.key, before.key);
  assert.equal(after.key, key(Buffer.from("after!")));
});

test("zero thresholds still require an actual saving", () => {
  const options = { minSavedBytes: 0, minSavedPercent: 0 };
  const entry = { original: 100, compressed: 100, outcome: "lossless" };
  assert.equal(reportable(entry, options), false);
  assert.equal(reportable({ ...entry, compressed: 101 }, options), false);
  assert.equal(reportable({ ...entry, compressed: 99 }, options), true);
});

test("percentage thresholds compare exact savings before display rounding", () => {
  const options = { minSavedBytes: 0, minSavedPercent: 10 };
  const entry = { original: 1000, compressed: 905, outcome: "hit" };
  assert.equal(reportable(entry, options), false);
  assert.equal(reportable({ ...entry, compressed: 900 }, options), true);
});

test("an entry holds only what slimdeer computes, so it is the same on every machine", async () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const file = join(dir, "src/assets/crystal-ball.png");
  await fill({ dir: join(dir, "cache"), files: [file] });
  // the file itself: read() leaves out the time 0.5.0 kept, so it couldn't tell
  const entry = JSON.parse(readFileSync(join(dir, "cache", `${key(readFileSync(file))}.json`), "utf8"));
  assert.deepEqual(Object.keys(entry), ["original", "compressed", "outcome", "score"]);
});

test("a result 0.5.0 measured goes into a cache folder set later without the time it took", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"], options: { target: 80 } });
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  const k = key(bytes, 80);
  const measured = { original: bytes.length, compressed: 6652, outcome: "hit", score: 80.08 };
  // as 0.5.0 left it, at a target whose key hasn't changed: with how long it took on that machine
  mkdirSync(cacheDir(dir), { recursive: true });
  writeFileSync(join(cacheDir(dir), `${k}.json`), JSON.stringify({ ...measured, ms: 838 }));
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { cacheDir: ".slimdeer" } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  const copied = () => JSON.parse(readFileSync(join(dir, ".slimdeer", `${k}.json`), "utf8"));
  assert.doesNotMatch(oxlintSummary(dir), /measur/);
  assert.deepEqual(copied(), measured);
  // and --check --cache-dir, which fills such a folder from what this machine measured
  rmSync(join(dir, ".slimdeer"), { recursive: true });
  assert.equal(slimdeer(dir, "--check", "src", "--target", "80", "--cache-dir", ".slimdeer").status, 1);
  assert.deepEqual(copied(), measured);
});

test("upgrading the engine remeasures old results and output keys once, including images with restored metadata", async () => {
  const dir = project({
    images: ["src/assets/heart.png", "src/assets/crystal-ball.png", "public/unused-fire.png"],
    files: { "flow.png": withDiagram(board()) },
  });
  const cache = join(dir, "cache");
  const files = ["src/assets/heart.png", "src/assets/crystal-ball.png", "public/unused-fire.png", "flow.png"].map((file) => join(dir, file));
  for (const target of [undefined, 80]) {
    const request = { dir: cache, target, files };
    for (const [i, file] of files.entries()) {
      const bytes = readFileSync(file);
      const stale = { original: bytes.length, compressed: 128, outcome: "hit", score: 86.895, ms: 726 };
      write(cache, previousKey(bytes, "auto", 3), stale);
      for (const version of [3, 4, 5]) {
        const entry = i === 2 ? { original: bytes.length, outcome: "output" } : stale;
        write(cache, previousKey(bytes, target, version), entry);
      }
    }
    const cold = await fill(request);
    assert.deepEqual([cold.computed, cold.cached, cold.failed], [files.length, 0, 0]);
    for (const file of files) {
      const bytes = readFileSync(file);
      const fresh = read(cache, key(bytes, target));
      const result = compress(bytes, target);
      const expected = result.outcome === "original" ? bytes : mark(keepMetadata(bytes, result.output));
      assert.equal(fresh.compressed, expected.length);
      assert.equal(fresh.score, result.score);
      assert.equal(fresh.outcome, result.outcome);
      if (file.endsWith("flow.png")) assert.ok(fresh.compressed > 1000);
    }
    const warm = await fill(request);
    assert.deepEqual([warm.computed, warm.cached, warm.failed], [0, files.length, 0]);
  }
});

test("slimdeer failing on an image counts for the run that saw it alone, including obsolete failure codes", () => {
  const cache = join(project({ images: [] }), "cache");
  const failure = { skipped: "slimdeer couldn't compress this image: the engine stopped on this image (out of memory or a bug)", failed: true };
  write(cache, "now", { ...failure, run: RUN });
  write(cache, "before", { ...failure, run: "1@1" });
  // as 0.6.9 and earlier kept one, for good
  write(cache, "old", failure);
  write(cache, "known", { ...failure, known: "fade" });
  assert.deepEqual(read(cache, "now"), { ...failure, run: RUN });
  assert.equal(read(cache, "before"), null);
  assert.equal(read(cache, "old"), null);
  assert.equal(read(cache, "known"), null);
});

test("0.5.0's automatic results that look visibly different are measured again", async () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const cache = join(dir, "cache");
  const file = join(dir, "src/assets/crystal-ball.png");
  const bytes = readFileSync(file);
  write(cache, previousKey(bytes, "auto", 3), { original: bytes.length, compressed: 5000, outcome: "hit", score: 61.2, ms: 700 });
  const result = await fill({ dir: cache, files: [file] });
  assert.equal(result.computed, 1);
  assert.ok(Math.round(read(cache, key(bytes)).score) >= 70);
});

test("0.5.0's entries that --check would call invalid are measured again, not carried over", async () => {
  const dir = project({ images: ["src/assets/crystal-ball.png", "public/unused-fire.png"] });
  const cache = join(dir, "cache");
  const files = ["src/assets/crystal-ball.png", "public/unused-fire.png"].map((file) => join(dir, file));
  const [ball, fire] = files.map((file) => readFileSync(file));
  // the size of other bytes, and a hit with no score
  write(cache, previousKey(ball, "auto", 3), { original: 1, compressed: 5, outcome: "hit", score: 86.9 });
  write(cache, previousKey(fire, "auto", 3), { original: fire.length, compressed: 100, outcome: "hit" });
  const result = await fill({ dir: cache, files });
  assert.deepEqual([result.computed, result.cached], [2, 0]);
  for (const bytes of [ball, fire]) {
    const entry = read(cache, key(bytes));
    assert.equal(entry.original, bytes.length);
    assert.ok(Number.isFinite(entry.score));
  }
});

test("the engine, target, automatic floor and metadata version participate in every key", () => {
  for (const bytes of [Buffer.from("image"), board(), withDiagram(board()), heights(), cutPhoto(1), cutPhoto()]) {
    for (const target of [0, 70, undefined]) {
      const expected = createHash("sha256").update(bytes).update(`\0${ENGINE}\0${target ?? "auto70"}\0${6}`).digest("hex");
      assert.equal(key(bytes, target), expected);
      assert.notEqual(key(bytes, target), previousKey(bytes, target, 6));
    }
  }
});

test("a WebP or AVIF result's key names the engine, the target asked for, the cache format and the image format", () => {
  const bytes = Buffer.from("image");
  // a change here measures every conversion again
  assert.equal(convertKey(bytes, 86.895, "webp"), "08447ca1ef15238e70e94d1bb963ccacc966daa2e9f11768d34d51ae8775acaf");
  assert.equal(convertKey(bytes, 86.895, "webp"), createHash("sha256").update(bytes).update(`\0${ENGINE}\0${86.895}\0${3}\0webp`).digest("hex"));
  // the target asked for, not the engine's rounded report of it; never a same-format key
  assert.notEqual(convertKey(bytes, 86.895, "webp"), convertKey(bytes, 86.89, "webp"));
  assert.notEqual(convertKey(bytes, 80, "webp"), convertKey(bytes, 80, "avif"));
  assert.notEqual(convertKey(bytes, 80, "webp"), key(bytes, 80));
});
