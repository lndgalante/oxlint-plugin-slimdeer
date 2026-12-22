import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fill } from "../src/batch.js";
import { cacheDir, convertKey, earlierKey, ENGINE, fileKey, key, legacyKey, read, reportable, RUN, write } from "../src/cache.js";
import { compress } from "../src/engine.js";
import { keepMetadata, mark } from "../src/marker.js";
import { board, cutPhoto, eslint, heights, oxlint, oxlintSummary, slimdeer, project, withDiagram } from "./helpers.js";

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
  assert.equal(JSON.parse(result.stdout).totals.saved, 30715);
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

test("0.5.0's automatic results carry over where the quality floor changes nothing", async () => {
  const dir = project({ images: ["src/assets/heart.png", "public/unused-fire.png"] });
  const cache = join(dir, "cache");
  const [heart, fire] = ["src/assets/heart.png", "public/unused-fire.png"].map((file) => readFileSync(join(dir, file)));
  // as 0.5.0 left them: a measurement with the time it took, and the mark of the command's own output
  write(cache, legacyKey(heart), { original: heart.length, compressed: 400, outcome: "hit", score: 86.9, ms: 726 });
  write(cache, legacyKey(fire), { original: fire.length, outcome: "output" });
  const result = await fill({ dir: cache, files: ["src/assets/heart.png", "public/unused-fire.png"].map((file) => join(dir, file)) });
  assert.deepEqual([result.computed, result.cached], [0, 2]);
  assert.deepEqual(read(cache, key(heart)), { original: heart.length, compressed: 400, outcome: "hit", score: 86.9 });
  assert.deepEqual(read(cache, key(fire)), { original: fire.length, outcome: "output" });
});

test("0.6.9's results carry over at any target, but for a PNG whose color or density chunks a shrink now keeps", async () => {
  // crystal-ball.png has sRGB, gAMA and pHYs; heart.png none of them
  const dir = project({ images: ["src/assets/heart.png", "src/assets/crystal-ball.png"] });
  const cache = join(dir, "cache");
  const files = ["src/assets/heart.png", "src/assets/crystal-ball.png"].map((file) => join(dir, file));
  const [heart, ball] = files.map((file) => readFileSync(file));
  for (const target of [undefined, 80]) {
    // as 0.6.9 left them, under cache format 3: the ball's shrink without the chunks it now keeps
    write(cache, earlierKey(heart, target), { original: heart.length, compressed: 400, outcome: "hit", score: 86.9 });
    write(cache, earlierKey(ball, target), { original: ball.length, compressed: 11145, outcome: "hit", score: 86.895 });
    const result = await fill({ dir: cache, target, files });
    assert.deepEqual([result.computed, result.cached], [1, 1], `target ${target}`);
    assert.deepEqual(read(cache, key(heart, target)), { original: heart.length, compressed: 400, outcome: "hit", score: 86.9 });
    // measured again, its chunks in the size now
    assert.equal(read(cache, key(ball, target)).compressed, mark(keepMetadata(ball, compress(ball, target).output)).length, `target ${target}`);
  }
});

test("0.7.0's results stand at any target, but for a PNG whose diagram a shrink now keeps", async () => {
  const flow = withDiagram(board());
  const dir = project({ images: ["src/assets/crystal-ball.png"], files: { "flow.png": flow } });
  const cache = join(dir, "cache");
  const files = ["src/assets/crystal-ball.png", "flow.png"].map((file) => join(dir, file));
  const ball = readFileSync(files[0]);
  for (const target of [undefined, 80]) {
    // as 0.7.0 left them, under cache format 4: the diagram's shrink without the diagram
    const earlier = (bytes) => createHash("sha256").update(bytes).update(`\0${ENGINE}\0${target ?? "auto70"}\0${4}`).digest("hex");
    const measured = { original: ball.length, compressed: 11179, outcome: "hit", score: 86.895 };
    write(cache, earlier(ball), measured);
    // and as 0.6.9 and 0.5.0 left the diagram's
    for (const k of [earlier(flow), earlierKey(flow, target), legacyKey(flow)]) write(cache, k, { original: flow.length, compressed: 128, outcome: "hit", score: 90 });
    const result = await fill({ dir: cache, target, files });
    assert.deepEqual([result.computed, result.cached], [1, 1], `target ${target}`);
    assert.deepEqual(read(cache, key(ball, target)), measured);
    assert.equal(read(cache, key(flow, target)).compressed, mark(keepMetadata(flow, compress(flow, target).output)).length, `target ${target}`);
    assert.ok(read(cache, key(flow, target)).compressed > 1000);
  }
});

test("slimdeer failing on an image counts for the run that saw it alone, but for a known bug of its engine", () => {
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
  assert.deepEqual(read(cache, "known"), { ...failure, known: "fade" });
});

test("0.5.0's automatic results that look visibly different are measured again", async () => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const cache = join(dir, "cache");
  const file = join(dir, "src/assets/crystal-ball.png");
  const bytes = readFileSync(file);
  write(cache, legacyKey(bytes), { original: bytes.length, compressed: 5000, outcome: "hit", score: 61.2, ms: 700 });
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
  write(cache, legacyKey(ball), { original: 1, compressed: 5, outcome: "hit", score: 86.9 });
  write(cache, legacyKey(fire), { original: fire.length, compressed: 100, outcome: "hit" });
  const result = await fill({ dir: cache, files });
  assert.deepEqual([result.computed, result.cached], [2, 0]);
  for (const bytes of [ball, fire]) {
    const entry = read(cache, key(bytes));
    assert.equal(entry.original, bytes.length);
    assert.ok(Number.isFinite(entry.score));
  }
});

test("keys name cache format 4, or 5 where 0.7.0's result no longer holds, and the automatic target's names its floor; 0.5.0's and 0.6.9's keys named 3", () => {
  const bytes = Buffer.from("image");
  // the bytes, the engine, the target ("auto" for 0.5.0's automatic one) and the cache format
  const named = (target, format, image = bytes) => createHash("sha256").update(image).update(`\0${ENGINE}\0${target}\0${format}`).digest("hex");
  assert.equal(key(bytes, 70), named(70, 4));
  assert.equal(key(bytes, 0), named(0, 4));
  assert.equal(key(bytes), named("auto70", 4));
  assert.equal(key(board()), named("auto70", 4, board()));
  const diagram = withDiagram(board());
  assert.equal(key(diagram), named("auto70", 5, diagram));
  assert.equal(key(diagram, 70), named(70, 5, diagram));
  assert.equal(key(heights()), named("auto70", 5, heights()));
  // a JPEG with no end marker may be cut short
  assert.equal(key(cutPhoto(1)), named("auto70", 4, cutPhoto(1)));
  assert.equal(key(cutPhoto()), named("auto70", 5, cutPhoto()));
  assert.equal(earlierKey(bytes, 70), named(70, 3));
  assert.equal(earlierKey(bytes), named("auto70", 3));
  assert.equal(legacyKey(bytes), named("auto", 3));
});

test("a WebP or AVIF result's key names the engine, the target asked for, the cache format and the image format", () => {
  const bytes = Buffer.from("image");
  // a change here measures every conversion again
  assert.equal(convertKey(bytes, 86.895, "webp"), "7dfa595440dfd4d325519d5d231cf8bb4102ddec8dbcc421cbc5482ea7a779c4");
  assert.equal(convertKey(bytes, 86.895, "webp"), createHash("sha256").update(bytes).update(`\0${ENGINE}\0${86.895}\0${3}\0webp`).digest("hex"));
  // the target asked for, not the engine's rounded report of it; never a same-format key
  assert.notEqual(convertKey(bytes, 86.895, "webp"), convertKey(bytes, 86.89, "webp"));
  assert.notEqual(convertKey(bytes, 80, "webp"), convertKey(bytes, 80, "avif"));
  assert.notEqual(convertKey(bytes, 80, "webp"), key(bytes, 80));
});
