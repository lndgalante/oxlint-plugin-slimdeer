// A first lint, with nothing in the cache, with two installed versions of the plugin: what changes for
// a project that upgrades. Unlike compare.js, it runs each package as npm installs it.
//   node bench/engines/release.js OLD NEW [--size medium,trials,large] [--runs 3] [--json file]
// OLD and NEW are folders where oxlint-plugin-slimdeer and oxlint are installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { cpus, platform, release, tmpdir, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build, SIZES } from "../app.js";
import { fetchImages } from "../fetch.js";
import { cacheDir } from "../../src/cache.js";
import { RULE } from "../../src/options.js";
import { trialApp, trialImages } from "./trials.js";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { size: { type: "string", default: "medium,trials,large" }, runs: { type: "string", default: "3" }, json: { type: "string" } } });
assert.equal(positionals.length, 2, "Name the folders with the old and the new version installed");
assert.equal(platform(), "darwin", "Reads peak memory from macOS's /usr/bin/time -l");
const versions = positionals.map((folder) => {
  const modules = resolve(folder, "node_modules");
  const { version } = JSON.parse(readFileSync(join(modules, "oxlint-plugin-slimdeer/package.json"), "utf8"));
  return { version, modules, oxlint: JSON.parse(readFileSync(join(modules, "oxlint/package.json"), "utf8")).version };
});
const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const total = (list, get) => list.reduce((sum, item) => sum + get(item), 0);

const result = { date: new Date().toISOString(), cpu: cpus()[0].model, cores: cpus().length, memory: totalmem(), os: `${platform()} ${release()} ${process.arch}`, node: process.version, versions: versions.map(({ version, oxlint }) => ({ version, oxlint })), apps: [] };
for (const size of values.size.split(",")) {
  const images = size === "trials" ? trialImages() : (await fetchImages()).map((image) => ({ ...image, bytes: statSync(image.path).size }));
  const folder = mkdtempSync(join(tmpdir(), "slimdeer-release-"));
  try {
    const app = size === "trials" ? trialApp(folder, images) : build(folder, images, SIZES[size]);
    const samples = [];
    for (let run = 0; run < Number(values.runs); run++) {
      // take turns at going first
      for (const each of run % 2 ? [...versions].reverse() : versions) samples.push({ version: each.version, run, ...lint(folder, each, images) });
    }
    result.apps.push({ size, components: app.files, images: app.measurable, samples });
    for (const { version } of versions) {
      const own = samples.filter((sample) => sample.version === version);
      const { entries, warnings } = own[0];
      assert.equal(entries.length, app.measurable);
      const original = total(entries, (entry) => entry.original);
      const saved = total(entries, (entry) => (["miss", "original"].includes(entry.outcome) ? 0 : entry.original - entry.compressed));
      console.log(`${size} ${version}: ${(median(own.map((sample) => sample.ms)) / 1000).toFixed(2)} s, ${(median(own.map((sample) => sample.rss)) / 2 ** 30).toFixed(2)} GiB, ${warnings} warnings, ${((100 * saved) / original).toFixed(1)}% smaller, mean score ${(total(entries, (entry) => entry.score) / entries.length).toFixed(1)}`);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
if (values.json) writeFileSync(values.json, JSON.stringify(result, null, 1) + "\n");

/** One lint of `folder`: how long it took, its peak memory, and each image's result with when it was written. */
function lint(folder, { modules }, images) {
  const config = join(folder, ".oxlintrc.json");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), jsPlugins: [join(modules, "oxlint-plugin-slimdeer/src/index.js")], rules: { [RULE]: "warn" } }));
  rmSync(cacheDir(folder), { recursive: true, force: true });
  // the plugin says less when an agent runs the lint, and keeps no previews in CI
  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  const start = Date.now();
  const began = performance.now();
  const run = spawnSync("/usr/bin/time", ["-l", process.execPath, join(modules, "oxlint/bin/oxlint"), "-f", "unix"], { cwd: folder, env, encoding: "utf8", maxBuffer: 256e6 });
  const ms = Math.round(performance.now() - began);
  assert.ok(run.status <= 1, run.stderr);
  const entries = [];
  for (const name of readdirSync(cacheDir(folder))) {
    if (!/^[0-9a-f]{64}\.json$/.test(name)) continue;
    const path = join(cacheDir(folder), name);
    const { original, compressed, outcome, score } = JSON.parse(readFileSync(path, "utf8"));
    // a result also gets an entry that names the image it would write
    if (outcome === "output" || original === undefined) continue;
    entries.push({ image: images.find((image) => (image.bytes ?? statSync(image.path).size) === original)?.name, original, compressed, outcome, score, at: Math.round(statSync(path).birthtimeMs - start) });
  }
  return { ms, rss: Number(/(\d+)\s+maximum resident set size/.exec(run.stderr)[1]), warnings: run.stdout.match(/slimdeer\(compressible-image\)/g)?.length ?? 0, entries: entries.sort((a, b) => a.at - b.at) };
}
