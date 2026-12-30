import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../..", import.meta.url));
export const shipped = join(root, "engine");
export const pins = JSON.parse(readFileSync(new URL("pins.json", import.meta.url), "utf8"));
export const artifacts = ["blood.wasm", "codecs.wasm", "BLOOD_LICENSE.txt", "THIRD_PARTY_LICENSES.txt"];
const hash = (value) => createHash("sha256").update(value).digest("hex");
const files = (dir, list) => Object.fromEntries(list.map((path) => [path, hash(readFileSync(join(dir, path)))]));

export function sources() {
  const dir = join(root, "scripts/engine");
  const inputs = ["Dockerfile", "install-tools.sh", "build.sh", "pins.json"];
  for (const name of ["blood", "codecs"]) {
    for (const file of readdirSync(join(dir, name)).sort()) inputs.push(name + "/" + file);
  }
  return files(dir, inputs);
}

// This is also the allowlist for the host capabilities available to the
// search. Neither module has access to WASI, the filesystem or a clock.
export function manifest(directory) {
  const wasm = (name) => new WebAssembly.Module(readFileSync(join(directory, name)));
  const blood = wasm("blood.wasm");
  const codecs = wasm("codecs.wasm");
  const callbacks = ["sd_encode", "sd_load_indices", "sd_load_pixels", "sd_minimum", "sd_optimize", "sd_result", "sd_save", "sd_score", "sd_size", "sd_store_indices", "sd_trial"];
  const imports = WebAssembly.Module.imports(blood).map(({ module, name, kind }) => [module, name, kind]);
  assert.deepEqual(imports.sort(), callbacks.map((name) => ["env", name, "function"]));
  assert.deepEqual(WebAssembly.Module.imports(codecs), []);
  for (const [module, functions] of [
    [blood, ["__wasm_call_ctors", "blood_alloc", "blood_free", "sd_run"]],
    [codecs, ["count", "decode", "encode_png", "error", "error_len", "height", "indices", "input", "minimum", "optimize", "output",
      "output_len", "palette", "pixels", "reset", "save", "score_png", "self_check", "size", "trial", "verification_buffer", "verify", "width"]],
  ]) {
    const exports = new Map(WebAssembly.Module.exports(module).map(({ name, kind }) => [name, kind]));
    assert.equal(exports.get("memory"), "memory");
    for (const name of functions) assert.equal(exports.get(name), "function", "missing engine export " + name);
  }
  const binaries = files(directory, artifacts);
  const runtime = files(root, ["src/blood.js", "src/engine.js"]);
  const outputIdentity = hash([binaries["blood.wasm"], binaries["codecs.wasm"], ...Object.values(runtime)].join("\n")).slice(0, 16);
  return {
    ...pins,
    build: { platform: "linux/amd64", target: "wasm32-unknown-unknown", cleanBuilds: 2 },
    sources: sources(), runtime, files: binaries, outputIdentity,
  };
}
