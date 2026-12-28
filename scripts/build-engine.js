import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { artifacts, manifest, pins, root, shipped, sources } from "./engine/manifest.js";

const args = process.argv.slice(2);
if (args.includes("--help")) {
  console.log("usage: node scripts/build-engine.js [--output NEW_DIRECTORY | --install]\nRequires Docker with linux/amd64 support. Builds twice, then compares with engine/. Only --install replaces the shipped files and updates the cache identity.");
  process.exit(0);
}
const install = args.length === 1 && args[0] === "--install";
assert.ok(install || args.length === 0 || (args.length === 2 && args[0] === "--output"), "use --install, --output NEW_DIRECTORY or no arguments");
const { blood, slimdeer } = pins;
const inputs = sources();
assert.match(slimdeer.revision, /^[a-f0-9]{40}$/);
for (const digest of [blood.sha256, slimdeer.sha256, slimdeer.cargoLockSha256]) assert.match(digest, /^[a-f0-9]{64}$/);
const output = args[0] === "--output" ? resolve(args[1]) : mkdtempSync(join(tmpdir(), "slimdeer-engine-"));
if (args[0] === "--output") mkdirSync(output);
const tag = "slimdeer-blood:local";
run([
  "build", "--platform", "linux/amd64", "--tag", tag, "--iidfile", join(output, "image"),
  "--build-arg", "BLOOD_VERSION=" + blood.version,
  "--build-arg", "BLOOD_SHA256=" + blood.sha256,
  "--build-arg", "SOURCE_REVISION=" + slimdeer.revision,
  "--build-arg", "SOURCE_SHA256=" + slimdeer.sha256,
  "--build-arg", "CARGO_LOCK_SHA256=" + slimdeer.cargoLockSha256,
  join(root, "scripts/engine"),
]);
const image = readFileSync(join(output, "image"), "utf8").trim();
assert.match(image, /^sha256:[a-f0-9]{64}$/);
function build(name) {
  const folder = join(output, name);
  mkdirSync(folder);
  run(["run", "--rm", "--platform", "linux/amd64", "--network", "none", "--mount", `type=bind,source=${folder},target=/output`, image, "/build-" + name]);
  return manifest(folder);
}
const first = build("first");
const second = build("second");
writeFileSync(join(output, "results.json"), JSON.stringify({ first, second }, null, 2) + "\n");
console.log("Builds and comparison in " + output);
assert.deepEqual(first.sources, inputs, "build inputs changed during compilation");
assert.deepEqual(second, first, "clean builds differ, inspect results.json");
if (install) {
  const cache = join(root, "src/cache.js");
  const source = readFileSync(cache, "utf8");
  const identity = /export const ENGINE = "[a-f0-9]{16}";/;
  assert.match(source, identity);
  for (const file of artifacts) copyFileSync(join(output, "first", file), join(shipped, file));
  writeFileSync(join(shipped, "provenance.json"), JSON.stringify(first, null, 2) + "\n");
  writeFileSync(cache, source.replace(identity, `export const ENGINE = "${first.outputIdentity}";`));
}
assert.deepEqual(first, manifest(shipped), "repeatable builds differ from the shipped engine");
await import("./check-engine.js");

function run(args) {
  const result = spawnSync("docker", args, { encoding: "utf8", maxBuffer: 32e6, timeout: 30 * 60 * 1000 });
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  if (result.error || result.status !== 0) {
    const tail = `${result.error?.message ?? ""}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`.slice(-4000);
    if (process.env.GITHUB_ACTIONS) console.log(`::error title=Engine ${args[0]} failed::${tail.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A")}`);
    if (result.error) throw result.error;
  }
  assert.equal(result.status, 0, `docker ${args[0]} failed`);
}
