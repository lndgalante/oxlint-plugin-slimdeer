// Time a new local consumer of the packed CLI. Do not include registry or network latency.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const npm = process.env.npm_execpath;
assert.ok(npm && /npm-cli\.[cm]?js$/.test(npm), "Run with npm run bench:startup");
const flags = ["--offline", "--ignore-scripts", "--no-audit", "--no-fund"];
const work = mkdtempSync(join(tmpdir(), "slimdeer-startup-"));

function run(cwd, args, expected = 0) {
  const start = performance.now();
  const result = spawnSync(process.execPath, args, { cwd, encoding: "utf8" });
  const ms = Math.round(performance.now() - start);
  if (result.error) throw result.error;
  assert.equal(result.status, expected, result.stderr + result.stdout);
  return { ms, stdout: result.stdout };
}

try {
  const pack = run(root, [npm, ...flags, "--cache", join(work, "pack-cache"), "pack", "--json", "--pack-destination", work]);
  const [{ filename, size, unpackedSize, name, version }] = JSON.parse(pack.stdout);
  const original = join(root, "example/src/assets/diagram.png");
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const app = join(work, `run-${i}`);
    mkdirSync(app);
    writeFileSync(join(app, "package.json"), '{"private":true}\n');
    copyFileSync(original, join(app, "diagram.png"));
    const args = [npm, ...flags, "--cache", join(work, `empty-cache-${i}`)];
    const install = run(app, [...args, "install", "--package-lock=false", join(work, filename)]);
    const cli = [...args, "exec", "--no", "--", name];
    const check = [...cli, "--check", "--json", "diagram.png", "--target", "90"];
    const first = run(app, check, 1);
    const warm = run(app, check, 1);
    const cold = JSON.parse(first.stdout);
    const cached = JSON.parse(warm.stdout);
    assert.equal(cold.counts.measured, 1);
    assert.equal(cached.counts.cached, 1);
    assert.deepEqual(cold.images, cached.images);
    const review = run(app, [...cli, "--review", "diagram.png", "--target", "90"]);
    assert.match(readFileSync(join(app, "node_modules/.cache/slimdeer/review/index.html"), "utf8"), /--reviewed [a-f0-9]{32} diagram\.png --target 90/);
    assert.deepEqual(readFileSync(join(app, "diagram.png")), readFileSync(original));
    runs.push({ install: install.ms, firstCheck: first.ms, installAndCheck: install.ms + first.ms, cachedCheck: warm.ms, review: review.ms });
  }
  const median = Object.fromEntries(Object.keys(runs[0]).map((key) => [key, runs.map((run) => run[key]).sort((a, b) => a - b)[1]]));
  console.log(JSON.stringify({ version, node: process.version, platform: process.platform, arch: process.arch, size, unpackedSize, runs, median }, null, 2));
} finally {
  rmSync(work, { recursive: true, force: true });
}
