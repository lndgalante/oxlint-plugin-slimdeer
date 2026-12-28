// The programmatic API, oxlint-plugin-slimdeer/api (docs/api.md): the command's shrink for bytes in memory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { pathToFileURL } from "node:url";
import { close, compress, marked } from "../src/api.js";
import { compress as engine } from "../src/engine.js";
import { keepMetadata, mark } from "../src/marker.js";
import { checker, flatJpeg, heights, noisy, plugin, project, shadow, slimdeer, starved, withDiagram } from "./helpers.js";

const fixture = (path) => readFileSync(join(plugin, "example", path));
// sRGB, gAMA and pHYs, which the command keeps
const ball = fixture("src/assets/crystal-ball.png");

after(close);

test("compress() resolves the file the command would write, with its outcome and score", async () => {
  const result = await compress(ball, { target: 80 });
  const shrunk = engine(ball, 80);
  const file = mark(keepMetadata(ball, shrunk.output));
  assert.deepEqual(result, { output: file, type: "png", outcome: "hit", score: shrunk.score, original: ball.length, compressed: file.length });
  assert.ok(Buffer.isBuffer(result.output));
  assert.equal(marked(result.output), true);
  // given back, it's left as it is: another lossy pass would only make it worse
  const again = await compress(result.output);
  assert.deepEqual([again.outcome, again.score, again.output], ["marked", 100, result.output]);
  // unmarked, as a tool that marks files its own way wants it
  const unmarked = await compress(ball, { target: 80, mark: false });
  assert.deepEqual(unmarked.output, keepMetadata(ball, shrunk.output));
  assert.equal(marked(unmarked.output), false);
});

test("on a miss, compress() resolves the best file the engine found, below the target, with its score", async () => {
  const result = await compress(noisy(), { target: 95 });
  assert.equal(result.outcome, "miss");
  assert.ok(result.score < 95 && result.compressed < result.original, `${result.score}: ${result.compressed}`);
  assert.equal(marked(result.output), true);
});

test("an image slimdeer can't make smaller comes back as it is", async () => {
  const heart = fixture("src/assets/heart.png");
  const result = await compress(new Uint8Array(heart));
  assert.deepEqual([result.outcome, result.score, result.compressed], ["original", 100, heart.length]);
  assert.deepEqual(result.output, heart);
  // nor one that is nearly all diagram, which the file keeps
  const flow = withDiagram(checker(), 50_000);
  const kept = await compress(flow);
  assert.deepEqual([kept.outcome, kept.compressed], ["original", flow.length]);
});

test("a shrink that keeps every pixel scores 100, and one of a 16-bit PNG, cut to 8 bits, isn't called exact", async () => {
  const [soft, map] = [shadow(), heights()];
  assert.equal(engine(soft, 100).score, 100);
  const exact = await compress(soft, { target: 100 });
  assert.deepEqual([exact.outcome, exact.score], ["exact", 100]);
  const cut = await compress(map);
  assert.deepEqual([cut.outcome, map[24], cut.output[24]], ["hit", 16, 8]);
  // the command says the same
  const dir = project({ images: [], files: { "soft.png": soft, "map.png": map } });
  const run = (image) => slimdeer(dir, image, "-o", `out-${image}`, "--target", "100", "--json");
  const { outcome, score } = JSON.parse(run("soft.png").stdout);
  assert.deepEqual([outcome, score], ["exact", 100]);
  const said = run("map.png");
  assert.equal(JSON.parse(said.stdout).outcome, "hit");
  assert.match(said.stderr, /^map\.png → out-map\.png: .* smaller, quality \d+\/100: looks identical, 8 bits a channel instead of 16\)$/m);
  assert.doesNotMatch(slimdeer(dir, "--check", "map.png").stdout, /lossless/);
});

test("arguments it can't take are TypeErrors, an image it can't take an Error, and flat-color JPEGs work", async () => {
  for (const [input, options] of [["photo.png", undefined], [ball, { target: 101 }], [ball, { target: "high" }], [ball, { mark: "no" }]]) {
    await assert.rejects(compress(input, options), TypeError);
  }
  await assert.rejects(compress(Buffer.from("not an image")), { message: "not a PNG or JPEG" });
  const flat = await compress(flatJpeg());
  assert.ok(flat.compressed < flat.original && flat.score >= 70);
  // and the engine still answers the next call
  assert.equal((await compress(ball, { target: 80 })).outcome, "hit");
});

test("calls share one engine, one at a time, which doesn't keep the process running", () => {
  const api = JSON.stringify(pathToFileURL(join(plugin, "src", "api.js")).href);
  const file = JSON.stringify(join(plugin, "example", "src", "assets", "crystal-ball.png"));
  // no close(): the process ends when the calls are done
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { readFileSync } from "node:fs";
    import { Worker } from "node:worker_threads";
    import { close, compress } from ${api};
    const threads = new Set();
    let busy = 0;
    let most = 0;
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message) {
      threads.add(this.threadId);
      most = Math.max(most, ++busy);
      this.once("message", () => busy--);
      return postMessage.call(this, message);
    };
    const bytes = readFileSync(${file});
    const results = await Promise.all([70, 75, 80].map((target) => compress(bytes, { target })));
    // close() gives back its memory; the next call starts another
    await close();
    await compress(bytes, { target: 70 });
    console.log(JSON.stringify({ threads: threads.size, most, scores: results.map(({ score }) => Math.round(score)) }));`], { encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  const { threads, most, scores } = JSON.parse(run.stdout);
  assert.deepEqual([threads, most], [2, 1]);
  assert.ok(scores[0] >= 70 && scores[1] >= 75 && scores[2] >= 80, `${scores}`);
});

test("an engine that stops on an image is replaced, and the image tried once more on a fresh one", () => {
  // short of memory, the engine stops on hero.png (starved())
  const dir = project({ images: [] });
  writeFileSync(join(dir, "stop.mjs"), `
    import { readFileSync } from "node:fs";
    import { Worker } from "node:worker_threads";
    import { compress } from ${JSON.stringify(pathToFileURL(join(plugin, "src", "api.js")).href)};
    const threads = new Set();
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message) {
      threads.add(this.threadId);
      return postMessage.call(this, message);
    };
    const error = await compress(readFileSync(${JSON.stringify(join(plugin, "example", "public", "hero.png"))})).then(() => null, ({ message }) => message);
    const next = await compress(readFileSync(${JSON.stringify(join(plugin, "example", "src", "assets", "heart.png"))}));
    console.log(JSON.stringify({ threads: threads.size, error, next: next.outcome }));`);
  const run = starved(dir, join(dir, "stop.mjs"));
  assert.equal(run.status, 0, run.stderr);
  // the first engine, the one it was tried again on, and the next call's
  assert.deepEqual(JSON.parse(run.stdout), {
    threads: 3,
    error: "slimdeer couldn't compress this image: the engine stopped on this image (out of memory or a bug); it is tried again on the next run, and if it stops again, please report it at https://github.com/lndgalante/oxlint-plugin-slimdeer/issues",
    next: "original",
  });
});

test("transferring a submitted buffer preserves the input and its reported length", async () => {
  const bytes = new Uint8Array(ball);
  const pending = compress(bytes);
  structuredClone(bytes.buffer, { transfer: [bytes.buffer] });
  assert.equal(bytes.length, 0);
  const { original, output, compressed } = await pending;
  assert.equal(original, ball.length);
  assert.equal(compressed, output.length);
  assert.equal(marked(output), true);
});

test("close rejects work before startup and while active, including queued calls, and allows a fresh start", async () => {
  await close();
  const immediate = assert.rejects(compress(ball), /close\(\)/);
  await close();
  await immediate;
  const active = assert.rejects(compress(ball), /close\(\)/);
  const queued = assert.rejects(compress(ball), /close\(\)/);
  await new Promise((resolve) => setImmediate(resolve));
  const stopping = close();
  const next = compress(fixture("src/assets/heart.png"));
  await Promise.all([active, queued, stopping]);
  assert.equal((await next).outcome, "original");
});
