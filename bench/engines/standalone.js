// One process per engine per round. Only the synchronous in-memory call,
// copying out the result, parsing the report and freeing it are timed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { FLOOR, reportable } from "../../src/cache.js";
import { kind } from "../../src/images.js";
import { finalBytes } from "../../src/marker.js";
import { THRESHOLDS } from "../../src/options.js";
import { hash, root } from "./lab.js";

const { name, plugin, production, verifier, target, files } = JSON.parse(readFileSync(0, "utf8"));
const legacy = !production || name !== "blood";
const profile = legacy && name !== "slimdeer" ? { coreMs: 0 } : null;
let engine, current;
if (legacy) {
  engine = await import(pathToFileURL(join(plugin, "engine/slimdeer_wasm.js")));
  const module = new WebAssembly.Module(readFileSync(join(plugin, "engine/slimdeer_wasm_bg.wasm")));
  engine.initSync({ module, profile });
} else {
  const { compile, instantiate } = await import("../../src/blood.js");
  current = instantiate(compile());
}
const inputs = files.map((file) => readFileSync(file));
const quality = target === "auto" ? undefined : target;
const belowFloor = ({ outcome, score }) => legacy && outcome === "hit" && Math.round(score) < FLOOR;

function run(bytes, request) {
  const type = kind(bytes);
  if (current) {
    const start = performance.now();
    const { output, ...report } = current(bytes, request, type);
    return { output, report, ms: performance.now() - start };
  }
  const compress = type === "jpeg" ? engine.compress_jpeg : engine.compress;
  const start = performance.now();
  const out = compress(bytes, request);
  const output = out[type];
  const report = JSON.parse(out.report);
  out.free();
  const ms = performance.now() - start;
  return { output, report, ms };
}

for (const file of ["src/assets/crystal-ball.png", "public/photo.jpg"]) {
  run(readFileSync(join(root, "example", file)), 80);
}
if (profile) profile.coreMs = 0;
const outputs = inputs.map((bytes) => run(bytes, quality));
const engineRss = process.resourceUsage().maxRSS * 1024;
const coreMs = profile ? +profile.coreMs.toFixed(3) : null;

// No decoding, verification, hashing or plugin policy work between calls.
const { verify } = production
  ? (await import("./verify.js")).verifier()
  : (await import(pathToFileURL(join(verifier, "engine/slimdeer_wasm.js")))).codecs();
const rows = outputs.map(({ output, report, ms }, i) => {
  const input = inputs[i];
  assert.equal(kind(output), kind(input));
  assert.ok(output.length && output.length <= input.length);
  const score = verify(input, output);
  const { outcome } = report;
  assert.ok(Number.isFinite(score));
  if (outcome === "original") assert.ok(input.equals(output));
  if (["original", "exact", "lossless"].includes(outcome)) assert.ok(score > 99.99);
  else assert.ok(Math.abs(score - report.score) <= 0.00051, files[i] + " score mismatch " + score + " vs " + report.score);
  if (!legacy && quality === undefined && outcome === "hit") assert.ok(report.score >= FLOOR, files[i] + " below floor");
  if (quality !== undefined) {
    assert.equal(report.target, +quality.toFixed(2));
    if (outcome === "hit") assert.ok(score >= quality - 0.00051, files[i] + " below target");
  }
  const row = { ms: +ms.toFixed(3), bytes: output.length, sha256: hash(output), outcome,
    target: report.target, score: +score.toFixed(3), evaluations: report.evals ?? report.tries };
  // Predict what the plugin must cache. Account for its automatic floor
  // and for the metadata and mark it adds. This second call isn't timed.
  const candidate = quality === undefined && belowFloor(report) ? run(input, FLOOR) : { output, report };
  const expected = candidate.report;
  const final = finalBytes(input, { output: candidate.output, outcome: expected.outcome });
  row.plugin = {
    compressed: final.length,
    outcome: quality === undefined && belowFloor(expected) ? "miss" : expected.outcome,
    score: expected.score,
  };
  if (reportable({ original: input.length, ...row.plugin }, THRESHOLDS)) row.plugin.previewHash = hash(final);
  return row;
});
console.log(JSON.stringify({ rows, engineRss, coreMs }));
