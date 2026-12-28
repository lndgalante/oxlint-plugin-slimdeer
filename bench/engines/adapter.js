// Drop-in synchronous wasm-bindgen surface for the two benchmark builds.
// The plugin still owns worker scheduling, quality-floor retries, metadata,
// marking, cache keys and lint thresholds. There is no fallback compressor.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

let instance;
const outcomes = ["original", "hit", "miss", "exact", "lossless"];
const view = (wasm, pointer, length) => new Uint8Array(wasm.memory.buffer, Number(pointer) >>> 0, length);

export function codecs() {
  const module = new WebAssembly.Module(readFileSync(new URL("./codecs.wasm", import.meta.url)));
  const c = new WebAssembly.Instance(module).exports;
  function check(value) {
    if (c.error_len()) throw new Error(new TextDecoder().decode(view(c, c.error(), c.error_len())));
    return value;
  }
  function open(bytes, copy = 0) {
    c.reset();
    view(c, c.input(bytes.length), bytes.length).set(bytes);
    return check(c.decode(copy));
  }
  function verify(bytes, output) {
    open(bytes);
    try {
      view(c, c.verification_buffer(output.length), output.length).set(output);
      return check(c.verify(output.length));
    } finally {
      c.reset();
    }
  }
  return { c, check, open, verify };
}

export function initSync({ module, profile }) {
  if (instance) return;
  const { c, check, open } = codecs();
  let wasm, report, colors, evaluations;
  const env = {
    sd_score(palette, n, indices, count) {
      if (n < 1 || n > 256 || count !== c.count()) throw new RangeError("Invalid palette or index count");
      colors = n;
      evaluations++;
      view(c, c.palette(), 4 * n).set(view(wasm, palette, 4 * n));
      view(c, c.indices(), count).set(view(wasm, indices, count));
      return check(c.score_png(n));
    },
    sd_encode: () => c.encode_png(colors),
    sd_trial(q) {
      evaluations++;
      return check(c.trial(q));
    },
    sd_size: c.size,
    sd_save: c.save,
    sd_optimize: (original) => check(c.optimize(original)),
    sd_result(code, target, score) {
      if (!outcomes[code] || !Number.isFinite(score) || !Number.isFinite(target)) throw new RangeError("Invalid engine result");
      report = { outcome: outcomes[code], score: +score.toFixed(3), target: +target.toFixed(2), evals: evaluations };
    },
  };
  // The standalone benchmark also estimates time inside the guest. Charge
  // all host callbacks (including pixel copies) to the shared side. Plugin
  // runs pay for neither these wrappers nor the extra clock reads.
  let hostMs = 0;
  if (profile) {
    for (const [name, fn] of Object.entries(env)) {
      env[name] = (...args) => {
        const start = performance.now();
        const value = fn(...args);
        hostMs += performance.now() - start;
        return value;
      };
    }
  }
  // FTLC's reactor uses the WASI allocator. No arguments, environment or
  // filesystem are passed to the guest. Blood's module is freestanding.
  const wasi = WebAssembly.Module.imports(module).some((i) => i.module === "wasi_snapshot_preview1")
    ? new (createRequire(import.meta.url)("node:wasi").WASI)({ version: "preview1" })
    : null;
  const guest = new WebAssembly.Instance(module, { env, ...wasi?.getImportObject() });
  wasm = guest.exports;
  if (wasi) wasi.initialize(guest);
  else wasm.__wasm_call_ctors?.();

  instance = (bytes, target, format) => {
    if (target !== undefined && !(Number.isFinite(target) && target >= 0 && target <= 100)) throw new RangeError("Invalid quality");
    evaluations = 0;
    report = undefined;
    let ptr;
    const copy = format === "webp" ? 2 : format === "avif" ? 4 : 0;
    let length = 0;
    try {
      const mode = open(bytes, copy);
      if (!mode) length = c.count() * 4;
      // FTLC wasm32-wasi uses i64 for pointers and size_t at the ABI boundary.
      ptr = wasi ? wasm.malloc(BigInt(length || 4)) : wasm.blood_alloc(length || 4, 16);
      if (!ptr) throw new Error("Out of memory allocating pixels");
      if (length) view(wasm, ptr, length).set(view(c, c.pixels(), length));
      const width = c.width();
      const height = c.height();
      hostMs = 0;
      const start = profile && performance.now();
      wasm.sd_run(ptr, length / 4, width, height, bytes.length, target ?? -1, mode);
      if (profile) profile.coreMs += performance.now() - start - hostMs;
      if (!report) throw new Error("Engine stopped without a result");
      if (format === "webp") report.mode = report.outcome === "exact" ? "lossless" : "lossy";
      const output = report.outcome === "original" ? Uint8Array.from(bytes) : view(c, c.output(), c.output_len()).slice();
      if (!output.length || (!copy && output.length > bytes.length)) throw new RangeError("Invalid engine output size");
      return { [format]: output, report: JSON.stringify(report), free() {} };
    } finally {
      if (ptr) {
        if (wasi) wasm.free(ptr);
        else wasm.blood_free(ptr, length || 4);
      }
      c.reset();
    }
  };
}

export function compress(bytes, target) {
  return instance(bytes, target, "png");
}
export function compress_jpeg(bytes, target) {
  return instance(bytes, target, "jpeg");
}
export function compress_webp(bytes, target) {
  return instance(bytes, target, "webp");
}
export function compress_avif(bytes, target) {
  return instance(bytes, target, "avif");
}
