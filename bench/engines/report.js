// A self-contained comparison. No image files, toolchains or server needed.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reportable, saves } from "../../src/cache.js";
import { THRESHOLDS } from "../../src/options.js";
import { build, here, names } from "./lab.js";

const sum = (xs) => xs.reduce((total, n) => total + n, 0);
function median(xs) {
  const sorted = xs.toSorted((a, b) => a - b);
  return +((sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2).toFixed(3);
}

// Check the aggregates against the per-file and per-round measurements,
// including when loading someone else's run without building the engines.
function verify(run, row, total) {
  assert.equal(row.samples.length, run.runs);
  assert.equal(row.data.length, run.images.length);
  for (const [i, image] of row.data.entries()) {
    assert.equal(image.times.length, run.runs);
    assert.ok(image.times.every((ms) => Number.isFinite(ms) && ms > 0));
    assert.ok(Number.isFinite(image.score) && image.score <= 100);
    assert.ok(image.bytes > 0 && image.bytes <= run.inputSizes[i]);
    const eligible = reportable({ original: run.inputSizes[i], ...image.plugin }, THRESHOLDS);
    assert.equal(eligible, Boolean(image.plugin.previewHash));
  }
  for (const [i, sample] of row.samples.entries()) {
    assert.equal(+sum(row.data.map((d) => d.times[i])).toFixed(3), sample.engineMs);
  }
  for (const [key, field] of [["standaloneMs", "engineMs"], ["coldMs", "coldMs"], ["cachedMs", "warmMs"], ["changedMs", "changedMs"]]) {
    assert.equal(total[key], median(row.samples.map((sample) => sample[field])));
  }
  for (const key of ["engineRss", "coldRss", "coreMs"]) {
    const values = row.samples.map((sample) => sample[key]);
    assert.equal(total[key], values.includes(null) ? null : median(values));
  }
  assert.equal(row.warnings, total.warnings);
  assert.equal(row.eligible, total.eligible);
  assert.equal(row.pluginSaved, total.saved);
  assert.equal(row.misses, total.misses);
  assert.equal(row.misses, row.data.filter((d) => d.outcome === "miss").length);
  assert.equal(row.medianQuality, total.score);
  const accepted = row.data.filter((d) => saves(d.outcome));
  assert.equal(row.rawUsable, accepted.length);
  assert.equal(total.score, median(accepted.map((d) => d.score)));
  assert.equal(total.eligible, row.data.filter((d) => d.plugin.previewHash).length);
  assert.equal(row.rawSaved, sum(row.data.map((d, i) => saves(d.outcome) ? run.inputSizes[i] - d.bytes : 0)));
  assert.equal(total.saved, sum(row.data.map((d, i) => d.plugin.previewHash ? run.inputSizes[i] - d.plugin.compressed : 0)));
}

const args = process.argv.slice(2);
const pilot = args.length === 1 && args[0] === "--pilot";
const defaults = pilot ? ["results", "trials", "large"] : ["production", "production-trials", "production-large"];
const files = args.length && !pilot ? args : defaults.map((name) => join(here, name + ".json"));
const runs = files.map((file) => {
  const run = JSON.parse(readFileSync(file));
  assert.ok(run.complete && run.inputSizes?.length === run.images.length, "Expected a complete engine benchmark in " + file);
  assert.equal(run.inputBytes, sum(run.inputSizes));
  assert.equal(run.baselineMs.length, run.runs);
  const expected = run.production && !run.ftlc ? names.slice(0, 2) : names;
  assert.equal(run.results.length, run.targets.length * expected.length);
  assert.equal(run.summary.length, run.results.length);
  for (const target of run.targets) {
    const rows = run.results.filter((r) => r.target === target);
    const totals = run.summary.filter((r) => r.target === target);
    assert.deepEqual(rows.map((r) => r.name), expected);
    assert.deepEqual(totals.map((r) => r.engine), expected);
    rows.forEach((row, i) => verify(run, row, totals[i]));
  }
  return run;
});

if (!args.length) {
  // The large project adds two camera originals to the medium corpus.
  // A different input order and worker schedule must not change a file.
  const outputs = new Map();
  for (const run of runs) {
    assert.ok(run.production && run.ftlc);
    for (const key of ["build", "reference", "harness", "pluginSource"]) assert.deepEqual(run[key], runs[0][key]);
    for (const { name, target, data } of run.results) {
      data.forEach(({ times: _times, ...output }, i) => {
        const key = [name, target, run.images[i]].join("/");
        if (outputs.has(key)) assert.deepEqual(output, outputs.get(key), "Inconsistent result for " + key);
        outputs.set(key, output);
      });
    }
  }
}

mkdirSync(build, { recursive: true });
const file = join(build, "report.html");
const template = readFileSync(join(here, "report.template.html"), "utf8");
const json = JSON.stringify(runs).replaceAll("<", "\\u003c");
writeFileSync(file, template.replace("<!--runs-->", () => json));
console.log(file);
