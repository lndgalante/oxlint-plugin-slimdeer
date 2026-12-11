// slimdeer, HeyDeer's engine (engine/), started on first use: one instance per thread.
import { readFileSync } from "node:fs";
import { compress as compressPng, compress_avif as compressAvif, compress_jpeg as compressJpeg, compress_webp as compressWebp, initSync } from "../engine/slimdeer_wasm.js";
import { belowFloor, FLOOR } from "./cache.js";
import { kind } from "./images.js";
import { knownBug } from "./known.js";

let started = false;
let compiled = null;
// A panic skips the engine's cleanup, so what it held for that image stays allocated for good
let panicked = false;

// What a line says when the engine stops on an image: a trap, which the wasm build words "unreachable"
// for a panic and for memory it couldn't get alike, or libwebp's out of memory. The batch tries such an
// image once more on a fresh engine, and keeps the failure for that run alone (batch.js, cache.js read())
const AGAIN = "; it is tried again on the next run, and if it stops again, please report it at https://github.com/heydeer/slimdeer/issues";

/**
 * slimdeer's file for a PNG or JPEG, its outcome ("hit", "miss" when no file reaches the target,
 * "exact", "lossless", or "original" when nothing smaller does) and its SSIMULACRA2 score. The
 * automatic target settles for no less than FLOOR: an image it would make visibly different is
 * compressed again at FLOOR, and is a miss if nothing reaches it. Throws an engine failure, with
 * `known` set when it is a known bug of the engine (known.js).
 */
export function compress(bytes, target) {
  const result = run(bytes, target);
  if (target !== undefined || !belowFloor(result)) return result;
  try {
    const retry = run(bytes, FLOOR);
    // the engine's hits at FLOOR score FLOOR or more today; one that still rounds below would read
    // "visibly different" too
    return belowFloor(retry) ? { ...retry, outcome: "miss" } : retry;
  } catch {
    // the engine can fail at a target it handles automatically (a fade to transparent: known.js)
    return { ...result, outcome: "miss" };
  }
}

/**
 * The image (a PNG or JPEG) as WebP or AVIF ("webp", "avif") at `target`, a score the caller always
 * gives: no floor and no retry. { output, outcome, score, target (as the engine rounded it, to 2
 * decimals), mode (WebP's "lossy" or "lossless", never shown as "lossless"; AVIF has none) }. Either
 * format is a hit when its score, as reported (to 3 decimals), reaches `target`, not the rounded one
 * the engine reports: WebP reports no outcome, and AVIF's compares the score before the report rounds
 * it, so it could call a file that shows the very score asked a miss. A PNG that eXIf turns comes out
 * unturned, so callers leave such PNGs out. Throws an Error with `refused` set when the engine turns
 * the image down (its own words), and a bug error, as compress() does, on a panic.
 */
export function convert(bytes, format, target) {
  if (format !== "webp" && format !== "avif") throw new TypeError(`convert() writes "webp" or "avif", not ${format}`);
  // the engine's search never ends at a NaN target
  if (!Number.isFinite(target)) throw new TypeError(`convert() needs a target score, not ${target}`);
  start();
  let out;
  try {
    out = format === "webp" ? compressWebp(bytes, target) : compressAvif(bytes, target);
  } catch (error) {
    const lead = `slimdeer couldn't write this image as ${format === "webp" ? "WebP" : "AVIF"}`;
    if (panic(error)) throw failure(`${lead}: ${stopped(error)}`, bytes, target);
    // the engine turns an image down with a plain Error in its own words; anything else is a mistake in the call
    if (error.constructor !== Error) throw error;
    // but memory the encoder couldn't get (libwebp says so) may be that moment's: a failure, not its answer
    if (/out of memory/i.test(error.message)) throw failure(`${lead}: ${error.message}${AGAIN}`, bytes, target);
    throw Object.assign(new Error(error.message), { refused: true });
  }
  const { output, report } = take(out, format);
  return { output, outcome: report.score >= target ? "hit" : "miss", score: report.score, target: report.target, mode: report.mode };
}

/** Whether this thread's engine has panicked: it then holds memory it can't free (worker.js). */
export function trapped() {
  return panicked;
}

/** Compiles the WebAssembly.Module once per coordinator thread so workers can share it via workerData. */
export function wasmModule() {
  compiled ??= new WebAssembly.Module(readFileSync(new URL("../engine/slimdeer_wasm_bg.wasm", import.meta.url)));
  return compiled;
}

/** Adopts a precompiled WebAssembly.Module passed via workerData so worker startup skips disk read and compilation. */
export function setWasmModule(mod) {
  if (mod instanceof WebAssembly.Module) compiled = mod;
}

function start() {
  if (started) return;
  initSync({ module: wasmModule() });
  started = true;
}

/**
 * An engine failure as an Error with `message`, and `known` naming the known bug it is, if it is one
 * (known.js): the batch keeps that in the failure's cache entry, and the lines say it plainly.
 */
function failure(message, bytes, target) {
  const known = knownBug(message, bytes, target);
  // kept for good, a known bug isn't tried again
  return Object.assign(new Error(known ? message.replace(AGAIN, "") : message), known && { known });
}

function run(bytes, target) {
  start();
  const type = kind(bytes) === "jpeg" ? "jpeg" : "png";
  let out;
  try {
    out = type === "jpeg" ? compressJpeg(bytes, target) : compressPng(bytes, target);
  } catch (error) {
    throw failure(`slimdeer couldn't compress this image: ${panic(error) ? stopped(error) : error.message}`, bytes, target);
  }
  const { output, report } = take(out, type);
  return { output, outcome: report.outcome, score: report.score };
}

/**
 * Whether `error` is the engine panicking or running out of memory, which both surface as a bare
 * "unreachable": noted, as the engine then holds memory it can't free (trapped()).
 */
function panic(error) {
  if (!(error instanceof WebAssembly.RuntimeError)) return false;
  panicked = true;
  return true;
}

/** What a line says of the trap `error`: what happened, with the wasm's own words unless they are "unreachable", and what's next. */
function stopped(error) {
  return `the engine stopped on this image (out of memory or a bug${error.message === "unreachable" ? "" : `: ${error.message}`})${AGAIN}`;
}

/** The file in `out` (its getter named by the format: "png", "jpeg", "webp", "avif") and its parsed report, with `out` freed. */
function take(out, format) {
  try {
    // each getter copies out of the engine's memory, so each is read once
    return { output: out[format], report: JSON.parse(out.report) };
  } finally {
    out.free();
  }
}
