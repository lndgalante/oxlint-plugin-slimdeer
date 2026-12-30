// The two freestanding WASM modules are compiled lazily, once per coordinator.
import { compile, instantiate } from "./blood.js";
import { deep, dimensions, kind, unended } from "./images.js";

let compiled, instance;
let panicked = false;
const AGAIN = "; it is tried again on the next run, and if it stops again, please report it at https://github.com/lndgalante/oxlint-plugin-slimdeer/issues";
const CUT = "a damaged JPEG (cut short, so part of the picture is missing)";
const FILLER = Buffer.concat([Buffer.alloc(256, Buffer.from([0x5a, 0x33, 0xc6, 0x19, 0xa5, 0x6b])), Buffer.from([0xff, 0xd9])]);

/** A failed instance may hold allocations it can't release. The pool retires the whole worker. */
export function trapped() {
  return panicked;
}

export function wasmModule() {
  return compiled ??= compile();
}

export function setWasmModule(modules) {
  compiled = modules;
  instance = undefined;
}

/** Return the actual bytes and score, including the best candidate on a miss. */
export function compress(bytes, target) {
  const result = run(bytes, target);
  if (cutShort(bytes, result, target)) throw refusal(CUT);
  return result;
}

/** Compare the reported score with the caller's unrounded target. */
export function convert(bytes, format, target) {
  if (format !== "webp" && format !== "avif") throw new TypeError(`convert() writes "webp" or "avif", not ${format}`);
  if (!Number.isFinite(target)) throw new TypeError(`convert() needs a target score, not ${target}`);
  // compress() turns such a JPEG down, but a copy at a target of its own may be all that's asked for
  if (cutShort(bytes)) throw refusal(CUT);
  const result = processImage(bytes, target, format);
  return { ...result, outcome: result.score >= target ? "hit" : "miss" };
}

function refusal(message) {
  return Object.assign(new Error(message), { refused: true });
}

function processImage(bytes, target, format) {
  const copy = format === "webp" || format === "avif";
  instance ??= instantiate(wasmModule());
  try {
    return instance(bytes, target, format);
  } catch (error) {
    if (error instanceof TypeError || error.broken) throw error;
    if (error.constructor === Error && !/out of memory/i.test(error.message)) {
      if (copy) throw refusal(error.message);
      throw refusal("slimdeer can't read this image, which may be damaged: " + error.message.replace("not a JPEG slimdeer can read: ", ""));
    }
    panicked = true;
    instance = undefined;
    const action = copy ? "write this image as " + (format === "webp" ? "WebP" : "AVIF") : "compress this image";
    const detail = error.message === "unreachable" || /out of memory/i.test(error.message) ? "" : ": " + error.message;
    throw new Error(`slimdeer couldn't ${action}: the engine stopped on this image (out of memory or a bug${detail})${AGAIN}`, { cause: error });
  }
}

function run(bytes, target) {
  const type = kind(bytes) === "jpeg" ? "jpeg" : "png";
  const { output, outcome, score } = processImage(bytes, target, type);
  // The palette search sees 8-bit channels. A 16-bit source can look
  // identical on that scale while still losing its low bits.
  if (outcome === "exact" && deep(bytes)) return { output, outcome: "hit", score };
  return { output, outcome, score };
}

/**
 * Whether the JPEG `bytes` lacks part of its picture. The engine fills that part with gray and says
 * nothing. A JPEG with no end marker may still be complete: with more data after it, only one cut
 * short comes out as another picture. `result` is what the engine made of it at `target`. Without
 * one, or where that is the image as it was, two rough copies in another format are compared: the
 * engine always makes one, however little is left of the file.
 */
function cutShort(bytes, result, target) {
  if (!unended(bytes)) return false;
  // half an end marker is a 0xFF, which would make a marker of the first byte added; so would padding
  let end = bytes.length;
  while (bytes[end - 1] === 0xff) end--;
  const longer = Buffer.concat([bytes.subarray(0, end), FILLER]);
  // WebP holds no more than 16383 pixels a side
  const format = Math.max(...dimensions(bytes, "jpeg")) > 16383 ? "avif" : "webp";
  const rough = !result || result.outcome === "original";
  const picture = (data) => (rough ? processImage(data, 0, format) : run(data, target));
  const { output } = rough ? picture(bytes) : result;
  try {
    return !Buffer.from(picture(longer).output).equals(output);
  } catch (error) {
    // the decoder read the filler as image data and stopped on it
    if (error.refused) return true;
    throw error;
  }
}
