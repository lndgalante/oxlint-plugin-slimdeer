// One process per engine per round. Only the synchronous in-memory call,
// copying out the result, parsing the report and freeing it are timed.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { FLOOR, reportable } from "../../src/cache.js";
import { kind } from "../../src/images.js";
import { THRESHOLDS } from "../../src/options.js";
import { hash, root } from "./lab.js";

const { name, plugin, production, verifier, target, files } = JSON.parse(readFileSync(0, "utf8"));
const isBlood = production && (name === "blood" || name === "baseline" || name.startsWith("baseline-") || name === "zerolang");
const legacy = !isBlood;
const profile = legacy && name !== "slimdeer" ? { coreMs: 0 } : null;
let engine, current, legacyModule, bloodModules, bloodApi;
if (legacy) {
  engine = await import(pathToFileURL(join(plugin, "engine/slimdeer_wasm.js")));
  legacyModule = new WebAssembly.Module(readFileSync(join(plugin, "engine/slimdeer_wasm_bg.wasm")));
} else {
  bloodApi = await import(pathToFileURL(join(plugin, "src/blood.js")));
  bloodModules = bloodApi.compile();
}
function initEngine() {
  if (legacy) engine.initSync({ module: legacyModule, profile });
  else current = bloodApi.instantiate(bloodModules);
}
initEngine();
const { finalBytes: pluginFinalBytes } = await import(pathToFileURL(join(plugin, "src/marker.js")));
const inputs = files.map((file) => readFileSync(file));
const quality = target === "auto" ? undefined : target;
const belowFloor = ({ outcome, score }) => legacy && outcome === "hit" && Math.round(score) < FLOOR;

function run(bytes, request) {
  const type = kind(bytes);
  const start = performance.now();
  try {
    if (current) {
      const { output, ...report } = current(bytes, request, type);
      return { output, report, ms: performance.now() - start };
    }
    const compress = type === "jpeg" ? engine.compress_jpeg : engine.compress;
    const out = compress(bytes, request);
    const output = out[type];
    const report = JSON.parse(out.report);
    out.free();
    return { output, report, ms: performance.now() - start };
  } catch (err) {
    const ms = performance.now() - start;
    // Recover from a trapped WASM instance so later images run cleanly.
    initEngine();
    return { output: null, report: null, ms, error: String(err?.message || err) };
  }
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
const rows = outputs.map(({ output, report, ms, error }, i) => {
  const input = inputs[i];
  if (error) {
    return {
      ms: +ms.toFixed(3), bytes: input.length, sha256: hash(input), outcome: "error",
      target: quality ?? 0, score: 0, evaluations: 0, error, plugin: { failed: true },
    };
  }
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
    // Slimdeer 0.3.1 accepts PNG hits within 0.5 points of target; Blood and FTLC enforce target strictly.
    const slack = name === "slimdeer" ? 0.50051 : 0.00051;
    if (outcome === "hit") assert.ok(score >= quality - slack, files[i] + " below target");
  }
  const row = { ms: +ms.toFixed(3), bytes: output.length, sha256: hash(output), outcome,
    target: report.target, score: +score.toFixed(3), evaluations: report.evals ?? report.tries };
  // Predict what the plugin must cache. Account for its automatic floor
  // and for the metadata and mark it adds. This second call isn't timed.
  const candidate = quality === undefined && belowFloor(report) ? run(input, FLOOR) : { output, report };
  if (candidate.error) {
    row.plugin = { failed: true };
    return row;
  }
  const expected = candidate.report;
  const final = pluginFinalBytes(input, { output: candidate.output, outcome: expected.outcome });
  row.plugin = {
    compressed: final.length,
    outcome: quality === undefined && belowFloor(expected) ? "miss" : expected.outcome,
    score: expected.score,
  };
  if (reportable({ original: input.length, ...row.plugin }, THRESHOLDS)) row.plugin.previewHash = hash(final);
  return row;
});
console.log(JSON.stringify({ rows, engineRss, coreMs }));
