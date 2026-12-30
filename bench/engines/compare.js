import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { build, SIZES } from "../app.js";
import { fetchImages } from "../fetch.js";
import { cacheDir, read, reportable, saves } from "../../src/cache.js";
import { THRESHOLDS, RULE } from "../../src/options.js";
import { dimensions, kind } from "../../src/images.js";
import { previewName } from "../../src/previews.js";
import { extendedApp, extendedImages } from "./extended.js";
import { baselineMeta, digest, engineNames, hash, here, manifest, provenance, root, stage, zeroMeta } from "./lab.js";
import { trialApp, trialImages } from "./trials.js";

const { values } = parseArgs({ options: {
  production: { type: "boolean" }, ftlc: { type: "boolean" }, baseline: { type: "string" }, zero: { type: "string" },
  size: { type: "string", default: "small" }, runs: { type: "string", default: "3" },
  target: { type: "string", default: "both" }, jobs: { type: "string", default: "8" },
  json: { type: "string" }, resume: { type: "boolean" }, help: { type: "boolean" },
} });
if (values.help) {
  console.log("npm run bench:engines -- [--size small|medium|large|trials|extended] [--runs 3] [--target both|all|auto|70|80|90|100|auto,70,80,90,100] [--baseline <rev[,rev]>] [--zero <dir>] [--jobs 8] [--json file] [--resume]");
  console.log("Use bench:blood for Blood vs Slimdeer alone, or bench:pilots for the original prototype comparison.");
  process.exit(0);
}
const { size, production = false, ftlc = false, baseline = null, zero = null } = values;
assert.ok(production || !ftlc, "Use --production --ftlc to include the FTLC pilot alongside the shipped Blood engine");
assert.ok(production || !baseline, "Use --production --baseline <rev> to include a historical Blood checkout");
assert.ok(production || !zero, "Use --production --zero <dir> to include the experimental Zerolang engine");
const baselineRefs = baseline ? baseline.split(",").map((part) => part.trim()).filter(Boolean) : [];
assert.ok(!baseline || baselineRefs.length > 0, "Empty --baseline");
const primaryBaseline = baselineRefs.length ? baselineMeta(baselineRefs.at(-1)) : null;
const historical = baselineRefs.slice(0, -1).map((ref) => baselineMeta(ref));
const zerolang = zero ? zeroMeta(zero) : null;
const names = engineNames(production, ftlc, primaryBaseline, historical, zerolang);
assert.ok(!values.resume || values.json, "--resume needs --json with an incomplete run");
const runs = Number(values.runs);
const jobs = Number(values.jobs);
assert.ok(size === "trials" || size === "extended" || Object.hasOwn(SIZES, size), "Unknown app size");
assert.ok(Number.isSafeInteger(runs) && runs > 0 && Number.isSafeInteger(jobs) && jobs > 0, "Positive integer runs and jobs required");

function parseTargets(spec) {
  if (spec === "both") return ["auto", 80];
  if (spec === "all") return ["auto", 70, 80, 90, 100];
  const parsed = spec.split(",").map((part) => {
    const token = part.trim();
    if (token === "auto") return "auto";
    const num = Number(token);
    assert.ok(Number.isFinite(num) && num >= 0 && num <= 100, "Invalid target: " + token);
    return num;
  });
  assert.ok(parsed.length > 0 && new Set(parsed).size === parsed.length, "Duplicate or empty targets");
  return parsed;
}
const targets = parseTargets(values.target);
const version = (path) => JSON.parse(readFileSync(join(root, path, "package.json"))).version;
const result = {
  date: new Date().toISOString(), size, runs, jobs, cpu: cpus()[0]?.model, cores: cpus().length, memory: totalmem(),
  os: platform() + " " + release() + " " + process.arch, node: process.version, oxlint: version("node_modules/oxlint"),
  plugin: version("."), reference: provenance.files["slimdeer_wasm_bg.wasm"], build: manifest(production, ftlc),
  production, ftlc, ...(primaryBaseline ? { baseline: primaryBaseline } : {}),
  ...(historical.length ? { historical } : {}), ...(zerolang ? { zerolang } : {}),
  pluginSource: hash(readdirSync(join(root, "src")).filter((name) => name.endsWith(".js")).sort()
    .map((file) => file + ":" + digest(join(root, "src", file))).join("\n")),
  harness: Object.fromEntries(["../app.js", "compare.js", "standalone.js", "lab.js", "trials.js", "extended.js", "legacy.js", "verify.js"].map((file) => [file, digest(join(here, file))])),
  targets, baselineMs: [], images: [], results: [],
};
const images = size === "trials" ? trialImages() : size === "extended" ? extendedImages() : await fetchImages();
const scratch = mkdtempSync(join(tmpdir(), "slimdeer-engines-"));
const cwd = join(scratch, "app");
const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return +((sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2).toFixed(3);
};
const percentile = (xs, p) => {
  const sorted = [...xs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return +sorted[Math.max(0, idx)].toFixed(3);
};
const sum = (xs, get) => xs.reduce((n, x, index) => n + get(x, index), 0);
const log = (message) => console.error("engines: " + message);
try {
  const plugins = stage(scratch, production, ftlc, primaryBaseline, { historical, zeroDir: zero, zerolang });
  const app = size === "trials" ? trialApp(cwd, images) : size === "extended" ? extendedApp(cwd, images) : build(cwd, images, SIZES[size]);
  const config = JSON.parse(readFileSync(join(cwd, ".oxlintrc.json")));
  const original = readFileSync(app.changed);
  const corpus = readdirSync(cwd, { recursive: true }).filter((f) => /\.(png|jpe?g)$/.test(f) && !f.includes("tiny/")).sort();
  assert.equal(corpus.length, app.measurable);
  const files = corpus.map((file) => join(cwd, file));
  const inputs = files.map((file) => readFileSync(file));
  result.images = inputs.map((bytes) => {
    const sha256 = hash(bytes);
    const image = images.find((entry) => entry.sha256 === sha256);
    assert.ok(image, "Image missing from pinned manifest");
    return image.name;
  });
  result.components = app.files;
  result.inputSizes = inputs.map((b) => b.length);
  result.inputBytes = sum(inputs, (b) => b.length);
  result.imagePixels = inputs.map((b) => {
    const [w, h, f] = dimensions(b, kind(b));
    return w * h * f;
  });
  result.inputPixels = sum(result.imagePixels, (n) => n);
  result.inputHash = hash(inputs.map(hash).join(""));
  result.changed = { image: result.images[files.indexOf(app.changed)], replacement: digest(app.replacement) };
  if (values.resume) resume();
  const cache = {};
  for (const name of names) cache[name] = await import(pathToFileURL(join(plugins[name], "src/cache.js")));
  assert.equal(new Set(names.map((name) => cache[name].ENGINE)).size, names.length);
  log(`${size}, ${app.files} components, ${files.length} measured images, ${result.inputBytes} bytes, ${(result.inputPixels / 1e6).toFixed(2)} MP, ${jobs} worker limit`);
  if (!values.resume) save({ ...result, complete: false });
  for (let round = 0; round < runs; round++) {
    if (round === result.baselineMs.length) result.baselineMs.push(lint(0, true).ms);
    // Rotate first place. Each timed sample gets a fresh engine process
    // and its own empty plugin cache, including when repeating a target.
    for (const target of targets) {
      for (let i = 0; i < names.length; i++) {
        const name = names[(i + round) % names.length];
        const prior = result.results.find((r) => r.name === name && r.target === target);
        if (prior && prior.samples.length > round) continue;
        assert.equal(prior?.samples.length ?? 0, round);
        log(`${round + 1}/${runs} ${name} @ ${target}, standalone`);
        const plugin = plugins[name];
        const request = { name, plugin, production, verifier: plugins.blood, target, files };
        const { rows: raw, engineRss, coreMs } = JSON.parse(command([join(here, "standalone.js")], JSON.stringify(request)).stdout);
        assert.equal(raw.length, files.length);
        const engineMs = +sum(raw, (row) => row.ms).toFixed(3);
        if (name === "ftlc" || (!production && name === "blood")) assert.ok(coreMs > 0 && coreMs < engineMs);
        log(`${name} @ ${target}, ${engineMs} ms. Checking cold, cached and changed-image Oxlint`);
        config.jsPlugins = [join(plugin, "src/index.js")];
        config.rules[RULE] = ["warn", { target }];
        writeFileSync(join(cwd, ".oxlintrc.json"), JSON.stringify(config));
        rmSync(cacheDir(cwd), { recursive: true, force: true });
        const expectedFails = raw.filter((r) => r.plugin.failed).length;
        const cold = lint(app.measurable - expectedFails);
        const warm = lint(0);
        assert.equal(warm.warnings, cold.warnings);
        if (target !== 100 && expectedFails === 0) assert.ok(cold.warnings > 0);
        // Validate every cold measurement, even for unreferenced files.
        const entries = inputs.map((input, index) => {
          const key = cache[name].key(input, target === "auto" ? undefined : target);
          const entry = read(cacheDir(cwd), key);
          if (raw[index].plugin.failed) {
            const rawEntry = JSON.parse(readFileSync(join(cacheDir(cwd), `${key}.json`), "utf8"));
            assert.equal(rawEntry.failed, true, result.images[index]);
            return rawEntry;
          }
          assert.deepEqual(entry, { original: input.length, ...raw[index].plugin }, result.images[index]);
          if (entry.previewHash) {
            const preview = join(cacheDir(cwd), "previews", previewName(key, kind(input)));
            assert.equal(hash(readFileSync(preview)), entry.previewHash);
          }
          return entry;
        });
        copyFileSync(app.replacement, app.changed);
        const changed = lint(1);
        writeFileSync(app.changed, original);
        const usable = entries.filter((entry) => !entry.failed && reportable(entry, THRESHOLDS));
        const sample = { engineMs, coreMs, engineRss, coldMs: cold.ms, warmMs: warm.ms, changedMs: changed.ms, coldRss: cold.rss };
        const data = raw.map(({ ms, ...rest }) => ({ ...rest, times: [ms] }));
        if (prior) {
          assert.equal(prior.warnings, cold.warnings);
          data.forEach(({ times, ...row }, j) => {
            const { times: previous, ...expected } = prior.data[j];
            assert.deepEqual(row, expected, "Nondeterministic output for " + result.images[j]);
            previous.push(times[0]);
          });
          prior.samples.push(sample);
        } else {
          const hits = raw.filter((r) => saves(r.outcome));
          result.results.push({ name, target, warnings: cold.warnings, eligible: usable.length,
            pluginSaved: sum(usable, (e) => e.original - e.compressed), rawUsable: hits.length,
            rawSaved: sum(raw, (r, j) => saves(r.outcome) ? inputs[j].length - r.bytes : 0),
            outputBytes: sum(raw, (r) => r.bytes),
            misses: raw.filter((r) => r.outcome === "miss").length,
            failures: raw.filter((r) => r.outcome === "error").length,
            medianQuality: hits.length ? median(hits.map((r) => r.score)) : null,
            meanQuality: hits.length ? +(sum(hits, (r) => r.score) / hits.length).toFixed(3) : null,
            minHitQuality: hits.length ? +Math.min(...hits.map((r) => r.score)).toFixed(3) : null,
            samples: [sample], data });
        }
        log(`${name} @ ${target}, cold ${cold.ms} ms, cached ${warm.ms} ms, changed ${changed.ms} ms, ${cold.warnings} warnings`);
        save({ ...result, complete: false });
      }
      if (production) continue;
      const [blood, ftlcRow] = ["blood", "ftlc"].map((name) => result.results.find((r) => r.name === name && r.target === target));
      const outputs = (rows) => rows.map(({ times: _times, ...row }) => row);
      assert.deepEqual(outputs(blood.data), outputs(ftlcRow.data), "Blood and FTLC disagree");
    }
  }
  console.log("Oxlint alone (ms):", median(result.baselineMs));
  const summary = result.results.map((r) => {
    const mid = (key) => r.samples.some((s) => s[key] == null) ? null : median(r.samples.map((s) => s[key]));
    const max = (key) => r.samples.some((s) => s[key] == null) ? null : percentile(r.samples.map((s) => s[key]), 100);
    const standaloneMs = mid("engineMs");
    const coldMs = mid("coldMs");
    const perImage = r.data.map((d) => median(d.times));
    return {
      engine: r.name, target: r.target,
      standaloneMs, standaloneMaxMs: max("engineMs"),
      imageP50Ms: median(perImage), imageP95Ms: percentile(perImage, 95), imageMaxMs: percentile(perImage, 100),
      throughputMPs: +((result.inputPixels / 1e6) / (standaloneMs / 1000)).toFixed(2),
      throughputMiBs: +((result.inputBytes / 1048576) / (standaloneMs / 1000)).toFixed(2),
      coreMs: mid("coreMs"),
      engineRss: mid("engineRss"), engineMaxRss: max("engineRss"),
      coldMs, coldMaxMs: max("coldMs"),
      coldThroughputMPs: +((result.inputPixels / 1e6) / (coldMs / 1000)).toFixed(2),
      cachedMs: mid("warmMs"), changedMs: mid("changedMs"),
      coldRss: mid("coldRss"), coldMaxRss: max("coldRss"),
      score: r.medianQuality, meanScore: r.meanQuality, minHitScore: r.minHitQuality,
      misses: r.misses, failures: r.failures, eligible: r.eligible,
      saved: r.pluginSaved, rawSaved: r.rawSaved, outputBytes: r.outputBytes, warnings: r.warnings,
    };
  });
  console.table(summary.map(({ engine, target, standaloneMs, coldMs, throughputMPs, engineRss, coldRss, score, misses, saved, warnings }) => ({
    engine, target, standaloneMs, coldMs, throughputMPs,
    engineMiB: Math.round(engineRss / 1048576), coldMiB: coldRss ? Math.round(coldRss / 1048576) : null,
    score, misses, saved, warnings,
  })));
  save({ ...result, complete: true, summary });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

function save(snapshot) {
  if (!values.json) return;
  // Never replace a good checkpoint with a partially written sample.
  const part = values.json + "." + process.pid + ".tmp";
  writeFileSync(part, JSON.stringify(snapshot, null, snapshot.complete ? 2 : 0) + "\n");
  renameSync(part, values.json);
}

function resume() {
  const previous = JSON.parse(readFileSync(values.json));
  assert.equal(previous.complete, false, "Expected an incomplete checkpoint");
  const { date, results, baselineMs, harness, ...settings } = result;
  previous.targets ??= [...new Set(previous.results.map((r) => r.target))];
  for (const [key, value] of Object.entries(settings)) {
    assert.deepEqual(previous[key], value, "Cannot resume with a different " + key);
  }
  for (const file of Object.keys(harness)) {
    if (file !== "compare.js") assert.equal(previous.harness[file], harness[file], "Changed benchmark dependency " + file);
  }
  // Check the rotating schedule before launching any processes. Every
  // recorded image must have exactly one time per finished sample.
  const count = sum(previous.results, (row) => row.samples.length);
  const width = names.length * targets.length;
  assert.ok(count <= runs * width);
  assert.equal(previous.baselineMs.length, Math.ceil(count / width));
  for (let i = 0; i < count; i++) {
    const round = Math.floor(i / width);
    const row = previous.results[Math.floor((i % width) / names.length) * names.length + (i + round) % names.length];
    assert.equal(row.name, names[(i + round) % names.length]);
    assert.equal(row.target, targets[Math.floor((i % width) / names.length)]);
    assert.ok(row.samples[round]);
    assert.equal(row.data.length, result.images.length);
    for (const image of row.data) assert.equal(image.times.length, row.samples.length);
  }
  if (previous.harness["compare.js"] !== harness["compare.js"]) log("Runner revision changed. Keeping both hashes in the result.");
  result.resumed = [...(previous.resumed ?? []), { date, afterSamples: count, previousRunner: previous.harness["compare.js"] }];
  result.date = previous.date;
  results.push(...previous.results);
  baselineMs.push(...previous.baselineMs);
  log(`Resuming after ${count} of ${runs * width} samples`);
}

function command(args, input, timer = []) {
  const env = { ...process.env, CI: "false", SLIMDEER_JOBS: String(jobs), SLIMDEER_PREVIEW_BYTES: "100000000" };
  delete env.GITHUB_STEP_SUMMARY;
  delete env.GITHUB_WORKSPACE;
  const start = performance.now();
  const child = spawnSync(timer.length ? "/usr/bin/time" : process.execPath, timer.length ? [...timer, process.execPath, ...args] : args,
    { cwd, env, input, encoding: "utf8", timeout: 30 * 60 * 1000, maxBuffer: 32e6 });
  const ms = +(performance.now() - start).toFixed(3);
  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stderr + child.stdout.slice(0, 1000));
  return { ms, stdout: child.stdout, stderr: child.stderr };
}

function lint(expected, base = false) {
  const timer = existsSync("/usr/bin/time") ? ({ darwin: ["-l"], linux: ["-v"] }[platform()] ?? []) : [];
  const config = base ? ".oxlintrc.base.json" : ".oxlintrc.json";
  const { ms, stdout, stderr } = command([join(root, "node_modules/oxlint/bin/oxlint"), "-c", config, "-f", "json"], undefined, timer);
  const measured = [...stderr.matchAll(/measured (\d+) images? in/g)].reduce((n, match) => n + Number(match[1]), 0);
  assert.equal(measured, expected, stderr);
  const warnings = JSON.parse(stdout).diagnostics.filter((d) => d.code === "slimdeer(compressible-image)").length;
  const mac = /(\d+)\s+maximum resident set size/.exec(stderr);
  const linux = /Maximum resident set size \(kbytes\): (\d+)/.exec(stderr);
  return { ms, warnings, rss: mac ? +mac[1] : linux ? +linux[1] * 1024 : null };
}
