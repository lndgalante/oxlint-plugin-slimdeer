// Only the experiment uses these builds. Nothing in the published plugin
// reads an environment variable, imports this directory or changes its cache.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const here = fileURLToPath(new URL(".", import.meta.url));
export const root = fileURLToPath(new URL("../../", import.meta.url));
export const build = join(root, "bench/node_modules/.engines");
export const names = ["slimdeer", "blood", "ftlc"];
const reference = join(here, "reference");
export const provenance = JSON.parse(readFileSync(join(reference, "provenance.json")));
export const hash = (data) => createHash("sha256").update(data).digest("hex");
export const digest = (file) => hash(readFileSync(file));

export function sources() {
  return Object.fromEntries(["build.js", "codecs.rs", "webp.rs", "avif.rs", "adapter.js", "ftlc.c", "blood/package.blood",
    "blood/palette.blood", "blood/remap.blood", "blood/search.blood"].map((file) => [file, digest(join(here, file))]));
}

export function manifest(production = false, ftlc = false) {
  for (const [file, sha] of Object.entries(provenance.files)) {
    const dir = file === "THIRD_PARTY_LICENSES.txt" ? join(root, "engine") : reference;
    assert.equal(digest(join(dir, file)), sha, file);
  }
  if (production) {
    const current = JSON.parse(readFileSync(join(root, "engine/provenance.json")));
    for (const [file, sha] of Object.entries(current.files)) assert.equal(digest(join(root, "engine", file)), sha, file);
    for (const [file, sha] of Object.entries(current.runtime)) assert.equal(digest(join(root, file)), sha, file);
    return ftlc ? { ...current, pilot: manifest() } : current;
  }
  const record = JSON.parse(readFileSync(join(build, "build.json")));
  assert.deepEqual(sources(), record.sources, "Sources changed. Run npm run build:engines");
  for (const [file, sha] of Object.entries(record.modules)) assert.equal(digest(join(build, file)), sha, file);
  return record;
}

export function baselineMeta(ref) {
  const commit = execFileSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], { cwd: root, encoding: "utf8" }).trim();
  const current = JSON.parse(execFileSync("git", ["show", `${commit}:engine/provenance.json`], { cwd: root, encoding: "utf8" }));
  return { ref, commit, short: commit.slice(0, 7), outputIdentity: current.outputIdentity, files: current.files, runtime: current.runtime };
}

export function zeroMeta(zeroDir) {
  const dir = resolve(zeroDir);
  const record = JSON.parse(readFileSync(join(dir, "build.json"), "utf8"));
  for (const [file, sha] of Object.entries(record.modules)) assert.equal(digest(join(dir, file)), sha, "zerolang " + file);
  const runtime = Object.fromEntries(["adapter.js", "strips.js"].map((file) => {
    const sha = digest(join(dir, file));
    assert.equal(sha, record.sources[file], "zerolang " + file);
    return [file, sha];
  }));
  const codecs = join(dir, "../../engine/codecs.wasm");
  assert.equal(digest(codecs), record.codecs, "zerolang codecs.wasm");
  const outputIdentity = hash([record.modules["pixels.wasm"], record.modules["search.wasm"], record.codecs,
    runtime["adapter.js"], runtime["strips.js"]].join(":")).slice(0, 16);
  return { version: record.version, outputIdentity, codecs: record.codecs, modules: record.modules, sources: runtime };
}

export function engineNames(production = false, ftlc = false, baseline = null, historical = null, zerolang = null) {
  if (!production) return names;
  const list = ["slimdeer"];
  for (const item of historical ?? []) list.push("baseline-" + item.short);
  if (baseline) list.push("baseline");
  list.push("blood");
  if (ftlc) list.push("ftlc");
  if (zerolang) list.push("zerolang");
  return list;
}

function patchIdentity(dir, identity) {
  const cache = join(dir, "src/cache.js");
  const source = readFileSync(cache, "utf8");
  const before = /export const ENGINE = "[a-f0-9]{16}";/;
  assert.match(source, before);
  writeFileSync(cache, source.replace(before, 'export const ENGINE = "' + identity + '";'));
}

function stageCommit(scratch, name, meta) {
  const dir = join(scratch, name);
  mkdirSync(dir, { recursive: true });
  const archive = execFileSync("git", ["archive", "--format=tar", meta.commit, "engine", "src", "bin", "skills", "package.json", "LICENSE"],
    { cwd: root, maxBuffer: 64e6 });
  execFileSync("tar", ["-xf", "-", "-C", dir], { input: archive });
  for (const [file, sha] of Object.entries(meta.files)) assert.equal(digest(join(dir, "engine", file)), sha, name + " " + file);
  for (const [file, sha] of Object.entries(meta.runtime)) assert.equal(digest(join(dir, file)), sha, name + " " + file);
  return dir;
}

// Give each run its own plugin copies. The worker and rule see exactly the
// same imports as usual, and a cache cannot pass for another engine's cache.
export function stage(scratch, production = false, ftlc = false, baseline = null, extra = {}) {
  const record = manifest(production, ftlc);
  const modules = record.pilot?.modules ?? record.modules;
  const paths = production ? { blood: root } : {};
  const historical = extra.historical ?? [];
  if (baseline || historical.length) assert.ok(production, "--baseline requires --production");
  for (const meta of historical) paths["baseline-" + meta.short] = stageCommit(scratch, "baseline-" + meta.short, meta);
  if (baseline) {
    const meta = typeof baseline === "string" ? baselineMeta(baseline) : baseline;
    paths.baseline = stageCommit(scratch, "baseline", meta);
  }
  if (extra.zeroDir) {
    assert.ok(production, "--zero requires --production");
    const sourceDir = resolve(extra.zeroDir);
    const meta = extra.zerolang ?? zeroMeta(sourceDir);
    const dir = join(scratch, "zerolang");
    const engine = join(dir, "engine");
    const zero = join(dir, "bench/zerolang");
    mkdirSync(engine, { recursive: true });
    mkdirSync(zero, { recursive: true });
    for (const folder of ["src", "bin", "skills"]) cpSync(join(root, folder), join(dir, folder), { recursive: true });
    copyFileSync(join(root, "package.json"), join(dir, "package.json"));
    copyFileSync(join(root, "LICENSE"), join(dir, "LICENSE"));
    copyFileSync(join(root, "engine/THIRD_PARTY_LICENSES.txt"), join(engine, "THIRD_PARTY_LICENSES.txt"));
    copyFileSync(join(sourceDir, "../../engine/codecs.wasm"), join(engine, "codecs.wasm"));
    for (const file of ["pixels.wasm", "search.wasm", "adapter.js", "strips.js"]) copyFileSync(join(sourceDir, file), join(zero, file));
    writeFileSync(join(dir, "src/blood.js"), 'export { compile, instantiate } from "../bench/zerolang/adapter.js";\n');
    patchIdentity(dir, meta.outputIdentity);
    paths.zerolang = dir;
  }
  for (const name of names) {
    if (production && (name === "blood" || (name === "ftlc" && !ftlc))) continue;
    const dir = join(scratch, name);
    const engine = join(dir, "engine");
    mkdirSync(engine, { recursive: true });
    for (const folder of ["src", "bin", "skills"]) cpSync(join(root, folder), join(dir, folder), { recursive: true });
    copyFileSync(join(root, "package.json"), join(dir, "package.json"));
    copyFileSync(join(root, "LICENSE"), join(dir, "LICENSE"));
    copyFileSync(join(root, "engine/THIRD_PARTY_LICENSES.txt"), join(engine, "THIRD_PARTY_LICENSES.txt"));
    copyFileSync(join(here, "legacy.js"), join(dir, "src/blood.js"));
    let identity = provenance.outputIdentity;
    if (name === "slimdeer") {
      for (const file of ["slimdeer_wasm.js", "slimdeer_wasm_bg.wasm"]) copyFileSync(join(reference, file), join(engine, file));
    } else {
      copyFileSync(join(here, "adapter.js"), join(engine, "slimdeer_wasm.js"));
      copyFileSync(join(build, name + ".wasm"), join(engine, "slimdeer_wasm_bg.wasm"));
      copyFileSync(join(build, "codecs.wasm"), join(engine, "codecs.wasm"));
      identity = hash([modules[name + ".wasm"], modules["codecs.wasm"], digest(join(here, "adapter.js"))].join(":")).slice(0, 16);
    }
    patchIdentity(dir, identity);
    paths[name] = dir;
  }
  return paths;
}
