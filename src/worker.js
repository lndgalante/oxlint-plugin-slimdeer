// One slimdeer engine per worker thread, doing what it's sent: { file, target } measures a file and
// reports sizes, the cache key of the bytes it actually read (the file may have changed since it was
// queued), and the key of its own output, so that file is recognized later if someone writes it to
// disk; { file, target, out, lint, committed } makes the file smaller on disk, as the command does (shrink.js).
// With a `format` ("webp", "avif"): { file, target, format } measures the file as that format, and
// { file, target, format, out, mode } writes it as the command does (convert.js). { bytes, target,
// mark } answers the API (api.js) for bytes sent along. A `refused` reply means the decoder turned the image down.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { convertKey, key, makeDir, reportable, saves, scoreOf } from "./cache.js";
import { convertImage } from "./convert.js";
import { compress, convert, setWasmModule, trapped } from "./engine.js";
import { kind, refuse } from "./images.js";
import { finalBytes, mark, marked } from "./marker.js";
import { digest, previewName } from "./previews.js";
import { save, shrink } from "./shrink.js";
import { plain } from "./text.js";

if (workerData?.wasmModule) setWasmModule(workerData.wasmModule);

parentPort.on("message", (message) => {
  const reply = answer(message);
  // an engine that panicked holds memory it can't free, and may fail images it would measure fine
  // otherwise: the pool replaces it (batch.js)
  parentPort.postMessage(trapped() ? { ...reply, trapped: true } : reply);
});

function answer({ file, bytes: sent, target, format, out, mode, lint, committed, reviewed, preview, mark: marking }) {
  if (sent !== undefined) return compressBytes(Buffer.from(sent.buffer, sent.byteOffset, sent.byteLength), target, marking);
  if (format !== undefined) return mode === undefined ? measureCopy(file, target, format, out, preview) : writeCopy(file, out, { format, target, mode, reviewed });
  if (out !== undefined) {
    try {
      return shrink(file, out, target, lint, committed, reviewed);
    } catch (error) {
      return failed({}, error);
    }
  }
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    return { input: null, error: plain(error) };
  }
  const input = key(bytes, target);
  try {
    const { output, outcome, score } = compress(bytes, target);
    // Cache only the unmarked bytes the API can actually write. A raw
    // candidate without its orientation or profile can be another input
    // in this same batch. A missed target is never a finished shrink.
    const kept = finalBytes(bytes, { output, outcome }, false);
    const final = outcome === "original" ? bytes : mark(kept);
    const result = { input, original: bytes.length, compressed: final.length, outcome, score };
    if (saves(outcome) && kept.length < bytes.length) {
      result.output = key(kept, target);
      result.outputSize = kept.length;
    }
    if (preview && reportable(result, preview)) {
      try {
        makeDir(preview.dir);
        save(join(preview.dir, previewName(input, kind(bytes))), final);
        result.previewHash = digest(final);
      } catch {
        // the measurement still stands; review() writes any preview that couldn't be saved here
      }
    }
    return result;
  } catch (error) {
    return failed({ input }, error);
  }
}

/**
 * The API's answer (api.js) for `bytes` at `target`: { output, outcome, score }, `output` being the
 * file the command would write, marked if `marking`; on a miss, the best file the engine found. The
 * image comes back as it is where the command would leave it so: "marked" for the command's own
 * output, which another lossy pass would only make worse, and "original" where slimdeer can't make
 * it smaller, the mark included. Else { error }, as failed() gives it.
 */
function compressBytes(bytes, target, marking) {
  try {
    if (marked(bytes)) return { output: bytes, outcome: "marked", score: 100 };
    refuse(bytes);
    const { output, outcome, score } = compress(bytes, target);
    // the image itself, which scores 100 against itself
    const original = { output: bytes, outcome: "original", score: 100 };
    if (outcome === "original") return original;
    const file = finalBytes(bytes, { output, outcome }, marking);
    // a miss is the caller's to judge, whatever its size
    return outcome !== "miss" && file.length >= bytes.length ? original : { output: file, outcome, score: scoreOf({ outcome, score }) };
  } catch (error) {
    return failed({}, error);
  }
}

function failed(reply, error) {
  // no image can be measured on this machine (blood.js trust()): end this worker, and the run with it
  if (error?.broken) throw error;
  return { ...reply, error: plain(error), ...(error?.refused && { refused: true }) };
}

/**
 * The file as `format` at `target`, a resolved score: { input (convertKey() of the bytes read), original,
 * compressed, outcome, score, target (as the engine reports it) }, or { input, error, refused }. A hit is
 * also written to `out`, if given (the review's previews); with `worth` ({ base, minSavedBytes,
 * minSavedPercent }, for one --check keeps), only if it beats `base` by both, its folder made then. If
 * writing fails, the measurement comes with the `error`.
 */
function measureCopy(file, target, format, out, worth) {
  let bytes;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    return { input: null, error: plain(error) };
  }
  const input = convertKey(bytes, target, format);
  let copy;
  try {
    copy = convert(bytes, format, target);
  } catch (error) {
    return failed({ input }, error);
  }
  const reply = { input, original: bytes.length, compressed: copy.output.length, outcome: copy.outcome, score: copy.score, target: copy.target };
  if (out === undefined || copy.outcome !== "hit") return reply;
  if (worth && !reportable({ ...reply, original: worth.base }, worth)) return reply;
  try {
    if (worth) makeDir(dirname(out));
    save(out, copy.output);
    reply.previewHash = digest(copy.output);
  } catch (error) {
    reply.error = plain(error);
  }
  return reply;
}

/** convertImage()'s result, or { error }. */
function writeCopy(file, out, options) {
  try {
    return convertImage(file, out, options);
  } catch (error) {
    return failed({}, error);
  }
}
