// oxlint-plugin-slimdeer/api (docs/api.md): the command's shrink for bytes in memory, for scripts and
// tools that write images themselves. Every call in a process goes to one slimdeer engine in a worker
// thread of its own (worker.js): the WebAssembly is compiled and warmed once, a call never blocks the
// event loop, and an engine that stops on an image is replaced, as the pool replaces one (batch.js).
import { wasmModule } from "./engine.js";
import { kind } from "./images.js";
import { marked as carriesMark } from "./marker.js";
import { valid } from "./options.js";
import { startWorker } from "./threads.js";

let engine = null; // the worker thread, started by the first call
let last = Promise.resolve(); // the call before: one at a time, in the order they're made

/**
 * `input`, a PNG or JPEG, as slimdeer would write it at `target` (a SSIMULACRA2 score from 0 to 100,
 * or "auto"), marked unless `mark` is false: { output, type, outcome, score, original, compressed }.
 * On a miss, `output` is the best file the engine found, which scores below the target; when slimdeer
 * can't make the file smaller, or `input` carries the mark already, it is `input` itself. Rejects
 * with a TypeError for arguments it can't take, and an Error for an image slimdeer turns down or
 * fails on, with `known` naming a known bug of the engine (known.js).
 */
export async function compress(input, { target = "auto", mark = true } = {}) {
  if (!(input instanceof Uint8Array)) throw new TypeError("compress() takes the image's bytes as a Uint8Array or Buffer");
  if (!valid("target", target)) throw new TypeError(`compress()'s target must be "auto" or a number from 0 to 100, not ${target}`);
  if (typeof mark !== "boolean") throw new TypeError(`compress()'s mark must be true or false, not ${mark}`);
  const type = kind(input);
  if (!type) throw new Error("not a PNG or JPEG");
  // a copy: the caller may change or transfer its buffer while an earlier call holds the engine
  const message = { bytes: new Uint8Array(input), target: target === "auto" ? undefined : target, mark };
  const call = last.then(() => attempt(message));
  last = call.catch(() => {});
  const { output, outcome, score } = await call;
  const file = Buffer.from(output.buffer, output.byteOffset, output.byteLength);
  return { output: file, type, outcome, score, original: input.length, compressed: file.length };
}

/** Whether `bytes` carry slimdeer's mark, unchanged since it was written: the command's own output, or compress()'s. */
export function marked(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new TypeError("marked() takes the image's bytes as a Uint8Array or Buffer");
  return carriesMark(bytes);
}

/** Stops the engine's thread, giving back the memory it holds; a call in flight is rejected, and the next call starts another. */
export async function close() {
  const worker = engine;
  engine = null;
  await worker?.terminate();
}

/**
 * The engine's answer to `message`. An engine that stopped on the image (out of memory or a bug)
 * holds what it used for good: it is replaced, and the image tried once more on a fresh one before the
 * failure counts, as the pool tries it (batch.js).
 */
async function attempt(message, again = false) {
  const reply = await ask(message);
  if (reply.trapped) await close();
  if (!reply.error) return reply;
  if (reply.trapped && !again) return attempt(message, true);
  throw Object.assign(new Error(reply.error), reply.known && { known: reply.known });
}

/** Sends `message` to the engine, started if need be, and resolves its reply; rejects if the engine exits first. */
function ask(message) {
  engine ??= startWorker(new URL("./worker.js", import.meta.url), { workerData: { wasmModule: wasmModule() } });
  const worker = engine;
  return new Promise((resolve, reject) => {
    const settle = (fn) => (value) => {
      worker.off("message", onMessage).off("error", onError).off("exit", onExit);
      // an idle engine doesn't keep the process running; close() frees its memory
      worker.unref();
      fn(value);
    };
    const onMessage = settle(resolve);
    const onError = settle((error) => {
      if (engine === worker) engine = null;
      reject(error);
    });
    const onExit = settle((code) => {
      // close() lets go of the engine before it stops it
      const closed = engine !== worker;
      if (!closed) engine = null;
      reject(new Error(closed ? "close() stopped slimdeer's engine before it answered" : `slimdeer's engine exited (${code})`));
    });
    worker.ref();
    worker.on("message", onMessage).on("error", onError).on("exit", onExit);
    worker.postMessage(message);
  });
}
