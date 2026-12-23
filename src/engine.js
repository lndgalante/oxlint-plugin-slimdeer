// slimdeer, HeyDeer's engine (engine/), started on first use: one instance per thread.
import { readFileSync } from "node:fs";
import { compress as compressPng, compress_avif as compressAvif, compress_jpeg as compressJpeg, compress_webp as compressWebp, initSync } from "../engine/slimdeer_wasm.js";
import { belowFloor, FLOOR } from "./cache.js";
import { deep, kind, unended } from "./images.js";
import { knownBug } from "./known.js";

let started = false;
let compiled = null;
// A panic skips the engine's cleanup, so what it held for that image stays allocated for good
let panicked = false;
// Image data for the decoder to read on into where a JPEG's own ends early (cutShort())
const FILLER = Buffer.concat([Buffer.alloc(256, Buffer.from([0x5a, 0x33, 0xc6, 0x19, 0xa5, 0x6b])), Buffer.from([0xff, 0xd9])]);

// What a line says when the engine stops on an image: a trap, which the wasm build words "unreachable"
// for a panic and for memory it couldn't get alike, or libwebp's out of memory. The batch tries such an
// image once more on a fresh engine, and keeps the failure for that run alone (batch.js, cache.js read())
const AGAIN = "; it is tried again on the next run, and if it stops again, please report it at https://github.com/heydeer/slimdeer/issues";

/**
 * slimdeer's file for a PNG or JPEG, its outcome ("hit", "miss" when no file reaches the target,
 * "exact", "lossless", or "original" when nothing smaller does) and its SSIMULACRA2 score. The
 * automatic target settles for no less than FLOOR: an image it would make visibly different is
 * compressed again at FLOOR, and is a miss if nothing reaches it. Throws an engine failure, with
 * `known` set when it is a known bug of the engine (known.js), or `refused` when the image is one it
 * can't read, on any machine and at any target.
 */
export function compress(bytes, target) {
  const result = run(bytes, target);
  if (cutShort(bytes, result, target)) throw refusal("a damaged JPEG (cut short, so part of the picture is missing)");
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
    throw refusal(error.message);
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

/** An image the engine turns down, as it would every time: batch.js keeps the reason. */
function refusal(message) {
  return Object.assign(new Error(message), { refused: true });
}

/**
 * Whether the JPEG `bytes`, which the engine made `result` of at `target`, lacks part of its picture.
 * The engine fills that part with gray and says nothing. A JPEG with no end marker may still be
 * complete: with more data after it, only one cut short comes out as another picture.
 */
function cutShort(bytes, { output, outcome }, target) {
  if (outcome === "original" || !unended(bytes)) return false;
  // half an end marker is a 0xFF, which would make a marker of the first byte added; so would padding
  let end = bytes.length;
  while (bytes[end - 1] === 0xff) end--;
  const data = bytes.subarray(0, end);
  try {
    return !Buffer.from(run(Buffer.concat([data, FILLER]), target).output).equals(output);
  } catch (error) {
    // the decoder read the filler as image data and stopped on it
    if (error.refused) return true;
    throw error;
  }
}

function run(bytes, target) {
  start();
  const type = kind(bytes) === "jpeg" ? "jpeg" : "png";
  let out;
  try {
    out = type === "jpeg" ? compressJpeg(bytes, target) : compressPng(bytes, target);
  } catch (error) {
    const failed = failure(`slimdeer couldn't compress this image: ${panic(error) ? stopped(error) : error.message}`, bytes, target);
    // as in convert(): a plain Error is the engine's answer to these bytes, but for memory it couldn't get
    if (failed.known || error.constructor !== Error || /memory/i.test(error.message)) throw failed;
    throw refusal(`slimdeer can't read this image, which may be damaged: ${error.message.replace("not a JPEG slimdeer can read: ", "")}`);
  }
  const { output, report } = take(out, type);
  // a copy exact at 8 bits a channel isn't one of 16; its score is that of the search, which may have
  // fallen short of the target that the copy itself reaches
  if (report.outcome === "exact" && deep(bytes)) return { output, outcome: "hit", score: Math.max(report.score, target ?? FLOOR) };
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
