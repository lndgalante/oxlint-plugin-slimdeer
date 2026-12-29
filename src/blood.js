// The coordinator shares immutable, compiled code. Each worker owns two
// separate memories. Only byte buffers and scalar values cross between them.
import { readFileSync } from "node:fs";
import { FLOOR } from "./cache.js";
import { dimensions, kind, sizeLimit } from "./images.js";

const outcomes = ["original", "hit", "miss", "exact", "lossless"];
const decoder = new TextDecoder();

export function compile() {
  const load = (file) => new WebAssembly.Module(readFileSync(new URL("../engine/" + file, import.meta.url)));
  return { blood: load("blood.wasm"), codecs: load("codecs.wasm") };
}

// memory.grow can detach a previous ArrayBuffer at any call, including
// allocating a destination. Always fetch the buffer after getting the pointer.
function view(instance, pointer, length) {
  return new Uint8Array(instance.memory.buffer, pointer >>> 0, length);
}

export function instantiate(modules) {
  const c = new WebAssembly.Instance(modules.codecs).exports;
  let report, colors;
  let stopped = false;

  function check(value) {
    const length = c.error_len();
    if (length) throw new Error(decoder.decode(view(c, c.error(), length)));
    if (!Number.isFinite(value)) throw new RangeError("invalid codec result");
    return value;
  }

  // Compare like with like. The cache, the writer and a subsequent
  // conversion all see scores to three decimal places.
  const scoreOf = (value) => +check(value).toFixed(3);
  const env = {
    sd_score(palette, n, indices, count) {
      if (n < 1 || n > 256 || count !== c.count()) throw new RangeError("invalid palette or index count");
      colors = n;
      view(c, c.palette(), 4 * n).set(view(b, palette, 4 * n));
      view(c, c.indices(), count).set(view(b, indices, count));
      return scoreOf(c.score_png(n));
    },
    sd_encode(palette, n, indices, count) {
      if (n) {
        if (n < 1 || n > 256 || count !== c.count()) throw new RangeError("invalid palette or index count");
        colors = n;
        view(c, c.palette(), 4 * n).set(view(b, palette, 4 * n));
        view(c, c.indices(), count).set(view(b, indices, count));
      }
      return check(c.encode_png(colors));
    },
    sd_trial: (quality, setting) => scoreOf(c.trial(quality, setting)),
    sd_minimum: () => c.minimum(),
    sd_size: c.size,
    sd_save: c.save,
    sd_optimize: (original) => check(c.optimize(original)),
    sd_result(code, target, score, vp8l) {
      if (report || !outcomes[code] || !Number.isFinite(score) || score > 100 || !(target >= 0 && target <= 100)) throw new RangeError("invalid engine report");
      report = { outcome: outcomes[code], score, target: +target.toFixed(2) };
      if (vp8l) report.mode = "lossless";
    },
  };
  const b = new WebAssembly.Instance(modules.blood, { env }).exports;
  b.__wasm_call_ctors();

  return (bytes, target, format) => {
    if (stopped) throw new WebAssembly.RuntimeError("engine instance must be replaced");
    if (!(bytes instanceof Uint8Array)) throw new TypeError("expected image bytes");
    if (target !== undefined && !(Number.isFinite(target) && target >= 0 && target <= 100)) throw new TypeError("invalid target score");
    if (!["png", "jpeg", "webp", "avif"].includes(format)) throw new TypeError("invalid image format");
    const copy = format === "webp" ? 2 : format === "avif" ? 4 : 0;
    if (copy && target === undefined) throw new TypeError("conversion requires a target score");
    const type = kind(bytes);
    const limit = type && sizeLimit(...dimensions(bytes, type));
    if (limit) throw new Error(limit);
    if (bytes.length > 0x7fffffff) throw new Error("image file too large");
    report = undefined;
    colors = 0;
    let pointer, length;
    let searching = false;
    try {
      view(c, c.input(bytes.length), bytes.length).set(bytes);
      const mode = check(c.decode(copy));
      const count = c.count();
      const width = c.width();
      const height = c.height();
      const frames = count / (width * height);
      const indexed = mode === 0 || mode === 2;
      if (mode !== copy + Number(type === "jpeg") || width <= 0 || height <= 0 ||
        !Number.isInteger(frames) || (indexed ? frames < 1 : frames !== 0) || sizeLimit(width, height, frames)) {
        throw new RangeError("invalid decoded dimensions or format");
      }
      length = count * 4;
      pointer = b.blood_alloc(length || 4, 16);
      if (!pointer) throw new RangeError("out of memory allocating pixels");
      if (count) view(b, pointer, length).set(view(c, c.pixels(), length));
      searching = true;
      b.sd_run(pointer, count, width, height, bytes.length, target ?? -1, mode, FLOOR);
      searching = false;
      if (!report) throw new RangeError("engine returned no report");
      if (report.outcome === "hit" && report.score < (target ?? FLOOR)) throw new RangeError("engine missed the quality target");
      const output = report.outcome === "original" ? Uint8Array.from(bytes) : view(c, c.output(), c.output_len()).slice();
      if (!output.length || (!copy && output.length > bytes.length)) throw new RangeError("invalid engine output size");
      if (!copy && kind(output) !== type) throw new RangeError("engine changed the file format");
      if (format === "webp") report.mode ??= "lossy";
      return { ...report, output };
    } catch (error) {
      // An exception in a callback unwinds the guest without running its
      // destructors. Discard both instances and let the pool retry once.
      stopped = searching || error instanceof WebAssembly.RuntimeError;
      if (searching && !(error instanceof WebAssembly.RuntimeError)) throw new WebAssembly.RuntimeError(error.message, { cause: error });
      throw error;
    } finally {
      if (!stopped) {
        if (pointer) b.blood_free(pointer, length || 4);
        c.reset();
      }
    }
  };
}
