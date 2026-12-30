// The coordinator shares immutable, compiled code. Each worker owns two
// separate memories. Only byte buffers and scalar values cross between them.
import { readFileSync } from "node:fs";
import { FLOOR } from "./cache.js";
import { dimensions, kind, sizeLimit } from "./images.js";

// The sum codecs.wasm's self_check() gives (ssim_stream.rs), the same on every machine that runs
// WebAssembly as it should. An emulator may not: Rosetta 2 once made the scorer call ruined images
// perfect.
const SELF_CHECK = 90.28840376166806;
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

// Stream pixels in bounded strips above 2 Mi pixels so blood.wasm stays
// strictly memory-bounded (~11-15 MiB) even on 30-40 MP PNGs and APNGs.
const STRIP_THRESHOLD = 2_097_152;
const STRIP_MAX_WIDTH = 1_048_576;

export function instantiate(modules, options = {}) {
  const stripThreshold = options.stripThreshold ?? STRIP_THRESHOLD;
  const c = new WebAssembly.Instance(modules.codecs).exports;
  let report, colors;
  let striped = false;
  let stopped = false;

  // Before the first image, and again after each one: V8 replaces the scorer's code with an optimized
  // version meanwhile. Takes under a millisecond by then.
  function trust() {
    if (c.self_check() !== SELF_CHECK) throw Object.assign(new Error(untrusted()), { broken: true });
  }

  function check(value) {
    const length = c.error_len();
    if (length) throw new Error(decoder.decode(view(c, c.error(), length)));
    if (!Number.isFinite(value)) throw new RangeError("invalid codec result");
    return value;
  }

  function checkRange(start, length) {
    const total = c.count();
    if (!striped || length <= 0 || start < 0 || start + length > total) {
      throw new RangeError("invalid strip transfer range");
    }
  }

  // Compare like with like. The cache, the writer and a subsequent
  // conversion all see scores to three decimal places.
  const scoreOf = (value) => +check(value).toFixed(3);
  const env = {
    sd_score(palette, n, indices, count) {
      if (n < 1 || n > 256 || (striped ? count !== 0 : count !== c.count())) throw new RangeError("invalid palette or index count");
      colors = n;
      view(c, c.palette(), 4 * n).set(view(b, palette, 4 * n));
      if (count > 0) view(c, c.indices(), count).set(view(b, indices, count));
      return scoreOf(c.score_png(n));
    },
    sd_encode(palette, n, indices, count) {
      if (n) {
        if (n < 1 || n > 256 || (striped ? count !== 0 : count !== c.count())) throw new RangeError("invalid palette or index count");
        colors = n;
        view(c, c.palette(), 4 * n).set(view(b, palette, 4 * n));
        if (count > 0) view(c, c.indices(), count).set(view(b, indices, count));
      }
      return check(c.encode_png(colors));
    },
    sd_load_pixels(dst, len, start) {
      checkRange(start, len);
      view(b, dst, len * 4).set(view(c, c.pixels() + start * 4, len * 4));
    },
    sd_load_indices(dst, len, start) {
      checkRange(start, len);
      view(b, dst, len).set(view(c, c.indices() + start, len));
    },
    sd_store_indices(src, len, start) {
      checkRange(start, len);
      view(c, c.indices() + start, len).set(view(b, src, len));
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
  trust();

  return (bytes, target, format) => {
    if (stopped) throw new WebAssembly.RuntimeError("engine instance must be replaced");
    if (!(bytes instanceof Uint8Array)) throw new TypeError("expected image bytes");
    if (target !== undefined && !(Number.isFinite(target) && target >= 0 && target <= 100)) throw new TypeError("invalid target score");
    if (!["png", "jpeg", "webp", "avif"].includes(format)) throw new TypeError("invalid image format");
    const copy = format === "webp" ? 2 : format === "avif" ? 4 : 0;
    if (copy && target === undefined) throw new TypeError("conversion requires a target score");
    const type = kind(bytes);
    const header = type ? dimensions(bytes, type) : [];
    const limit = type && sizeLimit(...header);
    if (limit) throw new Error(limit);
    if (bytes.length > 0x7fffffff) throw new Error("image file too large");
    report = undefined;
    colors = 0;
    striped = false;
    let pointer = 0, length = 0;
    let searching = false;
    try {
      view(c, c.input(bytes.length), bytes.length).set(bytes);
      const mode = check(c.decode(copy));
      const count = c.count();
      const width = c.width();
      const height = c.height();
      const images = count / (width * height);
      const indexed = mode === 0 || mode === 2;
      // The header passed the size limit above. An orientation may have turned the picture since, and
      // an APNG's separate default image comes along with its frames, which are all the limit counts.
      if (mode !== copy + Number(type === "jpeg") || width <= 0 || width * height !== header[0] * header[1] ||
        !Number.isInteger(images) || (indexed ? images < 1 || images > header[2] + 1 : images !== 0)) {
        throw new RangeError("invalid decoded dimensions or format");
      }
      striped = indexed && count > stripThreshold && width <= STRIP_MAX_WIDTH;
      if (!striped) {
        length = count * 4;
        pointer = b.blood_alloc(length || 4, 16);
        if (!pointer) throw new RangeError("out of memory allocating pixels");
        if (count) view(b, pointer, length).set(view(c, c.pixels(), length));
      }
      searching = true;
      b.sd_run(pointer, striped ? 0 : count, count, width, height, bytes.length, target ?? -1, mode, FLOOR);
      searching = false;
      trust();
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

/** Why this machine's scores can't be used, and what to do about it. */
function untrusted() {
  const advice = process.arch === "x64" ?
    "x64 Node can do that on an ARM machine, through an emulator like Rosetta 2 on Apple silicon: use the arm64 build of Node (or a linux/arm64 container)" :
    "please report it at https://github.com/lndgalante/oxlint-plugin-slimdeer/issues";
  return `Node ${process.version} (${process.platform} ${process.arch}) computes wrong image scores here, so slimdeer stopped before using them; ${advice}`;
}
