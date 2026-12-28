// The plugin's benchmark. Builds a realistic app from real images (bench/images.json, downloaded once)
// and generated components, in a temporary folder, then times what people run:
//
// - oxlint without the plugin, for the baseline
// - the first run with it (every image measured)
// - later runs, and a run after one image changed
// - ESLint
// - an editor's first lint (which mustn't wait)
// - shrinking everything flagged
//
//   node bench/run.js [--size small|medium|large] [--scope-comparison] [--json results.json]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { readFlagged } from "../src/flagged.js";
import { marked } from "../src/marker.js";
import { count } from "../src/text.js";
import { build, SIZES } from "./app.js";
import { fetchImages } from "./fetch.js";

const plugin = fileURLToPath(new URL("..", import.meta.url));
const OXLINT = join(plugin, "node_modules", "oxlint", "bin", "oxlint");
const ESLINT = join(plugin, "node_modules", "eslint", "bin", "eslint.js");
const COMMAND = join(plugin, "bin", "slimdeer.js");

const args = process.argv.slice(2);
const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const size = option("--size", "medium");
if (!SIZES[size]) throw new Error(`--size is small, medium or large, not ${size}`);

const images = await fetchImages();
// outside this repo, whose .gitignore oxlint would follow
const compareScopes = args.includes("--scope-comparison");
const scratch = mkdtempSync(join(tmpdir(), "slimdeer-bench-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
const work = join(scratch, size);
const app = build(work, images, SIZES[size]);
const results = [];

console.log(`oxlint-plugin-slimdeer ${version(plugin)} benchmark, ${size}: ${app.files} files (${app.tsx} .tsx), ${app.images} images (${mb(app.bytes)})`);
console.log(`${cpus()[0]?.model ?? "?"}, ${cpus().length} cores, ${Math.round(totalmem() / 1e9)} GB, ${platform()} ${release()}, Node ${process.versions.node}, oxlint ${version(join(plugin, "node_modules", "oxlint"))}, ESLint ${version(join(plugin, "node_modules", "eslint"))}`);

record("oxlint, without the plugin", run(OXLINT, ["-c", ".oxlintrc.base.json", "-f", "unix"]));
if (compareScopes) scopes();
else standard();

console.log("");
console.log("| What | Time | Peak memory | |");
console.log("|---|---:|---:|---|");
for (const { what, ms, rss, about } of results) console.log(`| ${what} | ${seconds(ms)} | ${rss ? mb(rss) : "n/a"} | ${about} |`);
const json = option("--json");
if (json) writeFileSync(json, `${JSON.stringify({ size, scopeComparison: compareScopes, app, results }, null, 2)}\n`);

/** Exercise the usual lint, editor and compression workflows. */
function standard() {
  uncache();
  lintPair("oxlint + the plugin, first run", "oxlint + the plugin, later runs (median of 3)", ["-f", "unix"], app.measurable);
  copyFileSync(app.replacement, app.changed);
  const changed = run(OXLINT, ["-f", "unix"]);
  assert.equal(measured(changed), 1, "one changed image must be measured");
  record("oxlint + the plugin, after one image changed", changed);
  const eslint = run(ESLINT, ["src"]);
  assert.ok(warnings(eslint) > 0, "the ESLint run must report savings");
  assert.equal(measured(eslint), 0, "ESLint must use the cache");
  record("ESLint + the plugin, later run (.jsx files)", eslint);
  uncache();
  editor(warnings(eslint));
  // Lint the copy to create a manifest scoped to its own project.
  const copy = join(scratch, "flagged");
  cpSync(work, copy, { recursive: true });
  const lint = run(OXLINT, ["-f", "unix"], copy);
  assert.equal(warnings(lint), warnings(changed), "the copy must reproduce the lint");
  const flags = readFlagged(copy);
  assert.ok(flags?.length, "expected flagged images to shrink");
  const written = run(COMMAND, ["--flagged"], copy);
  for (const { file } of flags) assert.ok(marked(readFileSync(file)), `expected a completed shrink of ${file}`);
  record("npx oxlint-plugin-slimdeer --flagged", written, `shrank ${count(flags.length, "image")}`);
}

/** Compare scopes on the same corpus, with a fresh cache before each full or single-file lint. */
function scopes() {
  const config = JSON.parse(readFileSync(join(work, ".oxlintrc.json"), "utf8"));
  for (const scan of ["project", "referenced"]) {
    config.rules["slimdeer/compressible-image"] = ["warn", { scan }];
    const path = `.oxlintrc.${scan}.json`;
    writeFileSync(join(work, path), JSON.stringify(config));
    for (const [label, files] of [["full lint", []], ["one file", ["src/components/Card0.jsx"]]]) {
      const args = ["-c", path, "-f", "unix", ...files];
      uncache();
      const expected = scan === "project" ? app.measurable : files.length ? 2 : app.referenced;
      lintPair(`${scan}, ${label}, cold`, `${scan}, ${label}, cached (median of 3)`, args, expected);
    }
  }
}

/** Only compare runs that did the same work, including every sample behind a median. */
function lintPair(first, later, args, expected) {
  const cold = run(OXLINT, args);
  assert.equal(measured(cold), expected, `${first} skipped measurements`);
  const found = warnings(cold);
  assert.ok(found > 0, `${first} had no findings`);
  record(first, cold);
  const warm = Array.from({ length: 3 }, () => {
    const result = run(OXLINT, args);
    assert.equal(measured(result), 0, `${later} missed the cache`);
    assert.equal(warnings(result), found, `${later} changed the number of warnings`);
    return result;
  });
  record(later, median(warm));
}

/** Runs `script` with Node in the app (or `cwd`): { ms, rss, stdout, stderr }, rss null where it can't be read. */
function run(script, scriptArgs, cwd = work) {
  // peak memory from the system's time command; the plugin's worker threads are in the same process
  const timer = platform() === "darwin" ? ["-l"] : platform() === "linux" ? ["-v"] : null;
  const timed = timer && existsSync("/usr/bin/time");
  const [command, commandArgs] = timed ? ["/usr/bin/time", [...timer, process.execPath, script, ...scriptArgs]] : [process.execPath, [script, ...scriptArgs]];
  const start = performance.now();
  const result = spawnSync(command, commandArgs, { cwd, encoding: "utf8", maxBuffer: 256e6, timeout: 15 * 60 * 1000 });
  const ms = performance.now() - start;
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`bench: ${basename(script)} exited ${result.status}\n${result.stderr}`);
  let rss = null;
  const darwin = /(\d+)\s+maximum resident set size/.exec(result.stderr);
  const linux = /Maximum resident set size \(kbytes\): (\d+)/.exec(result.stderr);
  if (darwin) rss = Number(darwin[1]);
  else if (linux) rss = Number(linux[1]) * 1024;
  return { ms, rss, stdout: result.stdout, stderr: result.stderr };
}

/** Adds a run to the results, with what the plugin said it did. */
function record(what, result, about = said(result)) {
  const { ms, rss } = result;
  results.push({ what, ms, rss, about });
  process.stderr.write(`bench: ${what}: ${seconds(ms)}\n`);
}

/** An editor's first lint with nothing cached: how long it takes, and how long until all `expected` warnings show. */
function editor(expected) {
  const result = run(join(work, "eslintServer.mjs"), [work, `${expected}`]);
  const { first, warnings, ready, last } = JSON.parse(result.stdout);
  assert.equal(last, expected, "editor did not reach the CLI's count");
  record("ESLint's language server, first lint, nothing cached", { ...result, ms: first }, `${warnings} warnings at once, all ${expected} after ${seconds(ready)} (measured in the background)`);
}

function measured(result) {
  return [...result.stderr.matchAll(/measured (\d+) images? in/g)].reduce((sum, match) => sum + Number(match[1]), 0);
}

function said(result) {
  const checked = measured(result);
  const found = warnings(result);
  return [checked && `measured ${count(checked, "image")}`, found && count(found, "warning")].filter(Boolean).join(", ");
}

function warnings({ stdout, stderr }) {
  return (`${stdout}\n${stderr}`.match(/compressible-image/g) ?? []).length;
}

/** Removes the app's cache, as on a fresh clone. */
function uncache() {
  rmSync(join(work, "node_modules"), { recursive: true, force: true });
}

function median(runs) {
  return [...runs].sort((a, b) => a.ms - b.ms)[Math.floor(runs.length / 2)];
}

function version(dir) {
  try {
    return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).version;
  } catch {
    return "?";
  }
}

function seconds(ms) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

function mb(bytes) {
  return bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : `${(bytes / 1e9).toFixed(1)} GB`;
}
