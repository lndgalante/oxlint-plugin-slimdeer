// Fills the cache for a list of images, on a pool of worker threads (one wasm engine each, so all
// cores work even though the engine itself is single-threaded), within a memory budget, and measures
// them as WebP or AVIF. The command shrinks or converts several images on the same pool.
import { readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { availableParallelism, totalmem } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { threadId } from "node:worker_threads";
import { belowFloor, changed, convertKey, earlierKey, entryKind, floored, key, legacyKey, read, readFirst, reportable, RUN, valid, write } from "./cache.js";
import { wasmModule } from "./engine.js";
import { dimensions, kind, unsupported } from "./images.js";
import { marked, restores } from "./marker.js";
import { THRESHOLDS } from "./options.js";
import { physical } from "./paths.js";
import { prune, wrote } from "./previews.js";
import { say } from "./progress.js";
import { plain } from "./text.js";
import { startWorker } from "./threads.js";

const MAX_WORKERS = 8;
// Wasm memory never shrinks, so a worker that measured an image expected to peak above this is
// replaced rather than kept.
const BIG = 300e6;
// A lock its holder hasn't refreshed for this long was left by a batch that's gone, whatever pid it
// names: a container gives the next run the same pids. The tests shorten it with SLIMDEER_STALE_MS.
const STALE_MS = Number(process.env.SLIMDEER_STALE_MS) || 60_000;
// several times within STALE_MS, so a holder on a busy machine doesn't lose its lock
const HEARTBEAT_MS = STALE_MS / 6;

/**
 * Computes every file of `request` ({ dir, failures = dir, target, files, spare }) not cached yet,
 * into `dir`, what slimdeer fails on into `failures` but for a known bug of its engine (known.js):
 * { computed, cached, skipped, failed, declined, ms }, `computed` counting the images a known bug
 * keeps from being measured too, and `declined` the images computed that the quality floor alone
 * kept from being reported (cache.js floored(), by the request's minSavedBytes and minSavedPercent,
 * the rule's defaults if it has none). Once the batch holds the lock, `onStart(total, folders)` hears
 * how many images go to the engine, if any, and the folders their results go into, and
 * `progress(done, total, { saved, file, request })` then hears about each one finished: the bytes it
 * could save (0 unless they clear both), its path and its request. Copies of one image count as
 * cached. When `failed` is positive, `firstFailure` names one affected input and the reason. With
 * `keep` (previews.js keptPreviews()), it saves there the smaller file of each image that clears both
 * thresholds, and its digest in the entry in `failures`, for the review or the shrink that comes next.
 */
export async function fill(request, progress = () => {}, onStart = () => {}) {
  const { errors, ...result } = await fillAll([request], progress, onStart);
  if (errors.has(request)) throw errors.get(request);
  return result;
}

/**
 * fill() for several requests at once (one per project, each with its own cache folders), on one
 * pool, so no engine sits idle while another project's last images finish. Resolves the counts summed
 * over the requests, and `errors`: a Map from each request left out, because its cache can't be
 * written, to the reason. `onStart` and `progress` count the images of all of them. Rejects, as
 * fill() does, if an engine dies, or if a cache folder fails after its probe (a disk filling up).
 */
export async function fillAll(requests, progress = () => {}, onStart = () => {}) {
  // what slimdeer fails on goes into `dir` unless a request names another folder for it
  for (const request of requests) request.failures ??= request.dir;
  return locked(requests, (ready) => measure(ready, progress, onStart));
}

/**
 * Measures images as WebP or AVIF, for each request { failures, format, jobs: [{ file, target, out }] }:
 * the local cache folder, the format, and each image at a resolved target, with `out` where a hit's
 * file is written too (the review's previews, or with `keep`, as in fill(), those worth keeping by the
 * job's `worth`, as worker.js takes it). Skips what `failures` holds already, and writes
 * entries there alone, as a committed cache folder never holds them: { format, original, compressed,
 * outcome, score, target (as the engine reports it) }; { format, original, skipped } for an image the
 * engine turns down in its own words; { format, skipped, failed: true } when it fails, with `known`
 * naming a known bug of the engine (known.js), which counts as computed. Under each folder's lock
 * for copies, `onStart(total)` hears how many images go to the engine, if any, and
 * `progress(done, total, { file, request })` each one finished. Resolves and rejects as fillAll() does.
 */
export async function fillConversions(requests, progress = () => {}, onStart = () => {}) {
  // a lock of their own: a lint never waits on minutes of AVIF, and two runs still don't measure one copy twice
  return locked(requests, (ready) => convertAll(ready, progress, onStart), "converting");
}

/**
 * Runs `work` on the requests whose cache folders can be written, holding each folder's lock for
 * `what` (lock()): its counts, with `ms` and `errors`, a Map from each request left out to the reason.
 */
async function locked(requests, work, what) {
  const errors = new Map();
  const ready = requests.filter((request) => {
    try {
      probe(request);
      return true;
    } catch (error) {
      errors.set(request, error);
      return false;
    }
  });
  // each folder once however it's spelled (case, links, a trailing separator), and in one order
  // everywhere: two runs that need some of the same folders never each hold one the other waits for
  const folders = [...new Set(ready.map(({ failures }) => physical(resolve(failures))))].sort();
  const releases = [];
  try {
    for (const folder of folders) releases.push(await lock(folder, what));
    // `ms` is the measuring alone, not the wait for another batch
    const start = performance.now();
    const counts = await work(ready);
    for (const keep of new Set(ready.map((request) => request.keep))) if (keep) prune(keep);
    return { ...counts, ms: Math.round(performance.now() - start), errors };
  } finally {
    for (const release of releases) release();
  }
}

// A cache that can't be written fails here, before any image is compressed for nothing; each thread
// probes with its own file, as ESLint's --concurrency threads probe at once.
function probe({ dir, failures }) {
  const name = `probe-${process.pid}-${threadId}`;
  for (const folder of new Set([dir ?? failures, failures])) {
    write(folder, name, {});
    rmSync(join(folder, `${name}.json`), { force: true });
  }
}

/** fillAll() once it holds the locks: what's cached by then is skipped, the rest goes to one pool. */
async function measure(requests, progress, onStart) {
  const todo = [];
  const queued = new Set(); // each job's folders and key: copies of one image are measured once
  const counts = { computed: 0, cached: 0, skipped: 0, failed: 0, declined: 0 };
  const fail = (file, reason) => {
    counts.firstFailure ??= { file, reason };
    counts.failed++;
  };
  for (const request of requests) {
    const { dir, failures, target, previewDir = request.keep } = request;
    const preview = previewDir === undefined ? undefined : { dir: previewDir, ...thresholds(request) };
    for (const file of new Set(request.files)) {
      let bytes;
      try {
        bytes = readFileSync(file);
      } catch (error) {
        fail(file, plain(error));
        continue;
      }
      const k = key(bytes, target);
      const id = `${dir}\0${failures}\0${k}`;
      if (readFirst(k, { original: bytes.length }, dir, failures) || queued.has(id)) {
        counts.cached++;
        continue;
      }
      // the command's own output needs no engine, and no entry: the rule knows it by its mark
      if (marked(bytes)) {
        counts.skipped++;
        continue;
      }
      const why = unsupported(bytes);
      if (why) {
        write(dir, k, { original: bytes.length, skipped: why });
        counts.skipped++;
        continue;
      }
      if (carried(bytes, k, target, dir, failures)) {
        counts.cached++;
        continue;
      }
      queued.add(id);
      const type = kind(bytes);
      const [w, h, f] = type ? dimensions(bytes, type) : [0, 0, 1];
      todo.push({ request, file, k, size: bytes.length, pixels: w * h * f, peak: peakOf(bytes), message: { file, target, preview } });
    }
  }
  if (todo.length) {
    const biggest = todo.reduce((best, item) => (item.pixels > (best?.pixels ?? 0) ? item : best), null);
    const large = biggest && biggest.pixels >= 4e6 ? { name: basename(biggest.file), pixels: biggest.pixels } : undefined;
    onStart(todo.length, [...new Set(todo.map(({ request }) => request.dir))], large);
  }

  // a finished image's result, in its request's folders; returns what it could save
  const record = ({ request, k, file, size }, result) => {
    const { dir, failures } = request;
    // the file changed or went away after it was queued: cache nothing, the next lint measures it again
    if (result.input !== k) {
      fail(file, "the file changed during measurement");
      return 0;
    }
    if (result.refused) {
      // the same on any machine, as unsupported()'s reasons are
      write(dir, k, { original: size, skipped: result.error });
      counts.skipped++;
      return 0;
    }
    if (result.error) {
      // a known bug of the engine is slimdeer's answer for that image, as a miss is: measured again,
      // on any machine, it would fail again (known.js), so it goes where results go. Any other failure
      // counts for this run alone (cache.js read()), whose readers say why the image is missing.
      if (result.known) {
        write(dir, k, { skipped: result.error, failed: true, known: result.known });
        counts.computed++;
      } else {
        write(failures, k, { skipped: result.error, failed: true, run: RUN });
        fail(file, result.error);
      }
      return 0;
    }
    if (result.previewHash) request.rendered?.set(k, result.previewHash);
    counts.computed++;
    // only what slimdeer computes, the same on every machine, so a committed cache folder changes
    // only when a result does
    const entry = { original: result.original, compressed: result.compressed, outcome: result.outcome, score: result.score };
    // slimdeer writes these same bytes everywhere: if they land on disk, they're done (a JPEG would
    // otherwise lose about another fifth each time it's recompressed). Such a mark is never replaced.
    if (entryKind(read(dir, k, { original: result.original })) !== "output") {
      write(dir, k, entry);
      if (request.keep && result.previewHash) {
        write(failures, k, { ...entry, previewHash: result.previewHash });
        // the lint copies this entry to a committed folder that lost its own, so it needs the output's too
        if (result.output !== k) write(failures, result.output, { original: result.outputSize, outcome: "output" });
        wrote(request.keep, entry.compressed);
      }
    }
    if (result.output !== k) write(dir, result.output, { original: result.outputSize, outcome: "output" });
    if (floored(entry, request.target, thresholds(request))) counts.declined++;
    return saving(request, entry);
  };

  const total = todo.length;
  let finished = 0;
  const workers = requests.find((request) => request.workers !== undefined)?.workers;
  await pool(todo, {
    // the editor's batches leave it a core (sync.js)
    spare: Math.max(0, ...requests.map(({ spare = 0 }) => spare)),
    workers,
    // the same bytes may have been measured, or marked as the command's output, since the batch started
    skip: (job) => {
      const { dir, failures } = job.request;
      const entry = readFirst(job.k, { original: job.size }, dir, failures);
      if (!entry) return false;
      counts.cached++;
      progress(++finished, total, { saved: saving(job.request, entry), file: job.file, request: job.request });
      return true;
    },
    done: (job, result) => progress(++finished, total, { saved: record(job, result), file: job.file, request: job.request }),
  });
  return counts;
}

/** fillConversions() once it holds the locks: what's cached by then is skipped, the rest goes to one pool. */
async function convertAll(requests, progress, onStart) {
  const todo = [];
  const queued = new Set(); // each job's folder and key: copies of one image are measured once
  const counts = { computed: 0, cached: 0, skipped: 0, failed: 0 };
  for (const request of requests) {
    const { failures, format } = request;
    for (const { file, target, out, worth } of request.jobs) {
      let bytes;
      try {
        bytes = readFileSync(file);
      } catch {
        continue;
      }
      const k = convertKey(bytes, target, format);
      const id = `${failures}\0${k}`;
      if (read(failures, k, { original: bytes.length, target, format }) || queued.has(id)) {
        counts.cached++;
        continue;
      }
      queued.add(id);
      todo.push({ request, file, k, size: bytes.length, peak: peakOf(bytes, format), message: { file, target, format, out, preview: worth } });
    }
  }
  if (todo.length) onStart(todo.length);

  const record = ({ request: { failures, format, rendered, keep }, k, size }, result) => {
    // the file changed or went away after it was queued: cache nothing, the next run measures it again
    if (result.input !== k) {
      counts.failed++;
      return;
    }
    // measured, though writing a preview may have failed (worker.js): the review writes it again
    if (result.outcome !== undefined) {
      const { original, compressed, outcome, score, target } = result;
      if (result.previewHash) rendered?.set(k, result.previewHash);
      write(failures, k, { format, original, compressed, outcome, score, target, ...(keep && result.previewHash && { previewHash: result.previewHash }) });
      if (keep && result.previewHash) wrote(keep, compressed);
      counts.computed++;
    } else if (result.refused) {
      write(failures, k, { format, original: size, skipped: result.error });
      counts.skipped++;
    } else {
      // a panic, kept as fill() keeps one: for good when it's a known bug, else for this run alone
      write(failures, k, { format, skipped: result.error, failed: true, ...(result.known ? { known: result.known } : { run: RUN }) });
      counts[result.known ? "computed" : "failed"]++;
    }
  };

  const total = todo.length;
  let finished = 0;
  const workers = requests.find((request) => request.workers !== undefined)?.workers;
  await pool(todo, {
    workers,
    // one folder spelled two ways queues an image twice: the second finds the first's entry
    skip: (job) => {
      if (!read(job.request.failures, job.k, { original: job.size, format: job.message.format, target: job.message.target })) return false;
      counts.cached++;
      progress(++finished, total, { file: job.file, request: job.request });
      return true;
    },
    done: (job, result) => {
      record(job, result);
      progress(++finished, total, { file: job.file, request: job.request });
    },
  });
  return counts;
}

/** What `entry` could save, if that clears the request's thresholds; else 0. */
function saving(request, entry) {
  return reportable(entry, thresholds(request)) ? entry.original - entry.compressed : 0;
}

/** A request's thresholds, the rule's defaults if it has none. */
function thresholds({ minSavedBytes = THRESHOLDS.minSavedBytes, minSavedPercent = THRESHOLDS.minSavedPercent }) {
  return { minSavedBytes, minSavedPercent };
}

/**
 * Copies an earlier version's result for `bytes` at `target` to its key `k` now, where what changed
 * since changes nothing for this image, so an upgrade measures again only the images it changes: the
 * result 0.6.0 to 0.6.9 kept (cache.js FORMAT 3), unless the command now keeps chunks of this PNG
 * (marker.js restores()) or even 0.7.0's no longer holds (cache.js changed()); else, at the automatic
 * target, 0.5.0's, unless the quality floor (engine.js) turns it down. Whether it did. (A new engine leaves nothing to carry: remove it then.)
 */
function carried(bytes, k, target, dir, failures) {
  if (changed(bytes) || restores(bytes)) return false;
  let old = readFirst(earlierKey(bytes, target), { original: bytes.length }, dir, failures);
  if (!old && target === undefined) {
    old = readFirst(legacyKey(bytes), { original: bytes.length }, dir, failures);
    if (old && belowFloor(old)) return false;
  }
  // what --check would call an invalid measurement (measure.js) is measured again instead
  if (!old || !valid(old, bytes.length)) return false;
  const { original, compressed, outcome, score } = old;
  write(dir, k, outcome === "output" ? { original, outcome } : { original, compressed, outcome, score });
  return true;
}

/**
 * Runs `jobs` ({ peak, size, message }) on a pool of engines (worker.js), within the memory budget,
 * the largest file first after the smallest one. `done(job, reply)` gets each reply as it comes; a job
 * `skip(job)` turns down when its turn comes isn't sent; one an engine stops on is sent once more,
 * alone, before `done` hears of it. `spare` cores are left to the caller, which has other work;
 * `workers` (or `SLIMDEER_JOBS`) caps concurrency explicitly. Rejects, with every engine stopped, if
 * one fails or dies.
 */
export async function pool(jobs, { done, skip = () => false, spare = 0, workers } = {}) {
  // A file's size predicts its time best: the largest first, so the slowest image doesn't start
  // last, but the smallest before them, so the first result lands within a second. Without a size,
  // by expected memory.
  const todo = [...jobs].sort((a, b) => (b.size ?? b.peak) - (a.size ?? a.peak));
  if (todo.length > 1) todo.unshift(todo.pop());
  const limit = budget();
  const maxLanes = workerLimit(workers, spare);
  const lanes = Array.from({ length: Math.min(todo.length, maxLanes) }, () => ({ worker: null, held: 0, busy: false }));
  const waiting = [];
  const wake = () => waiting.splice(0).forEach((resolve) => resolve());
  let failure = null;

  // Wasm memory never shrinks: an engine is stopped to give back what it holds, which it holds until it's gone
  const retire = async (self) => {
    const worker = self.worker;
    if (!worker) return;
    await worker.terminate();
    self.worker = null;
    self.held = 0;
  };

  const lane = async (self) => {
    while (todo.length && !failure) {
      // the next image that fits next to what the other engines hold; anything, if none is busy
      const others = lanes.reduce((sum, l) => (l === self ? sum : sum + l.held), 0);
      const alone = !lanes.some((l) => l !== self && l.busy);
      const index = todo.findIndex((job) => alone || others + Math.max(self.held, job.peak) <= limit);
      if (index < 0) {
        if (self.worker) {
          // In this order an image with many pixels in a small file (a flat screenshot) can come
          // last: an idle engine frees what it holds before it waits, so that image never runs on top
          // of it. Then look again, as a wake() may have come meanwhile.
          await retire(self);
          continue;
        }
        await new Promise((resolve) => waiting.push(resolve));
        continue;
      }
      const [job] = todo.splice(index, 1);
      if (skip(job)) continue;
      self.busy = true;
      // a second try gets an engine that holds nothing yet
      if (job.again) await retire(self);
      self.held = Math.max(self.held, job.peak);
      self.worker ??= startWorker(new URL("./worker.js", import.meta.url), { workerData: { wasmModule: wasmModule() } });
      try {
        const reply = await ask(self.worker, job.message);
        // An engine that stops on an image (out of memory or a bug) may only have been short of memory
        // then, next to the others: tried once more, alone (no budget fits its peak) and on a fresh
        // engine, before its failure counts. A known bug's too: out of memory, a PNG that fades to
        // transparent stops as that bug does (known.js).
        if (reply.trapped && reply.error && !job.again) todo.unshift({ ...job, again: true, peak: Infinity });
        else done(job, reply);
        // a panicked engine keeps what that image used, and may fail the next ones (worker.js)
        if (job.peak > BIG || reply.trapped) await retire(self);
      } catch (error) {
        failure ??= error;
        // stop the other engines now rather than after their current image
        for (const l of lanes) l.worker?.terminate();
      } finally {
        self.busy = false;
        wake();
      }
    }
    // free this lane's wasm heap as soon as no jobs remain, rather than holding it while slower lanes finish
    await retire(self);
  };
  try {
    await Promise.all(lanes.map(lane));
  } finally {
    await Promise.all(lanes.map((l) => l.worker?.terminate()));
  }
  if (failure) throw failure;
}

/**
 * Run image writes through the same retry and worker lifecycle as measurements. A single job
 * needs no scheduling estimate, so only its worker reads the image. Return a pool failure or null.
 */
export async function eachImage(jobs, { done, format, workers }) {
  const work = [];
  for (const job of jobs) {
    if (jobs.length === 1) {
      work.push({ ...job, peak: Infinity });
      break;
    }
    let bytes;
    try {
      bytes = readFileSync(job.file);
    } catch (error) {
      done(job, { error: plain(error) });
      continue;
    }
    // the pool goes by file size, the best guess of an image's time
    work.push({ ...job, size: bytes.length, peak: peakOf(bytes, format) });
  }
  try {
    await pool(work, { workers, done });
    return null;
  } catch (error) {
    return error;
  }
}

// What each lock in a cache folder keeps to one batch at a time, as a batch waiting for it says
const HOLDERS = { measuring: "another lint measuring this project", converting: "another run measuring this project's images as WebP or AVIF" };

/**
 * Waits until no other batch measures in `folder`, then holds that until `release()`: ESLint's
 * --concurrency lints in several threads, and a command-line lint may start while an editor measures.
 * Whoever waits then finds most images cached. `what` is "measuring" (the images themselves) or
 * "converting" (as WebP or AVIF), each with a lock of its own.
 */
export async function lock(folder, what = "measuring") {
  const path = join(folder, `${what}.lock`);
  // the holder's pid and thread, so a process can remove the lock of a thread it stopped (sync.js)
  const mine = `${process.pid} ${threadId}`;
  let told = false;
  for (;;) {
    try {
      writeFileSync(path, mine, { flag: "wx" });
      // refreshed while held, so its age tells a live batch, however long, from one that's gone
      const beat = setInterval(() => {
        if (!refresh(path, mine)) clearInterval(beat);
      }, HEARTBEAT_MS).unref();
      return () => {
        clearInterval(beat);
        unlock(folder, threadId, what);
      };
    } catch (error) {
      // a folder where nothing can be locked: measure anyway
      if (error.code !== "EEXIST") return () => {};
    }
    // recursive: 0.3.0 locked with a folder
    if (abandoned(path)) rmSync(path, { recursive: true, force: true });
    else if (!told && foreign(path)) {
      told = true;
      // a lock nothing refreshes goes stale within STALE_MS (a minute): no one needs to delete it
      say(`slimdeer: waiting for ${HOLDERS[what]} (if none is running, this one goes on within a minute)\n`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Marks the lock at `path` as still held, while it holds `mine`: whether to keep doing so. */
function refresh(path, mine) {
  try {
    if (readFileSync(path, "utf8") !== mine) return false;
    const now = new Date();
    utimesSync(path, now, now);
  } catch (error) {
    // released; any other error, the next beat tries again
    return error.code !== "ENOENT";
  }
  return true;
}

/** Whether the batch holding the lock at `path` is gone: its process ended, or it stopped refreshing the lock. */
function abandoned(path) {
  try {
    if (Date.now() - statSync(path).mtimeMs > STALE_MS) return true;
    // empty while its holder writes it
    const pid = holder(path);
    if (pid) process.kill(pid, 0);
    return false;
  } catch (error) {
    // released meanwhile (ENOENT), or held by another user's process (EPERM)
    return error.code === "ESRCH";
  }
}

/**
 * Whether to say why nothing happens: another process holds the lock (an editor, an earlier lint, or
 * a lock a killed lint left), or this process's pid does but nothing here refreshes it, so it was left
 * by a process that had the same pid. This process's other threads (ESLint's --concurrency) are
 * waited for without a word.
 */
function foreign(path) {
  const pid = holder(path);
  if (pid === 0) return false;
  if (pid !== process.pid) return true;
  try {
    return Date.now() - statSync(path).mtimeMs > 2 * HEARTBEAT_MS;
  } catch {
    return false;
  }
}

/** The pid in the lock at `path`: 0 while its holder writes it, or once it's gone. */
function holder(path) {
  try {
    return Number(readFileSync(path, "utf8").split(" ")[0]);
  } catch {
    return 0;
  }
}

/**
 * Removes the lock for `what` in `folder` if this process's thread `thread` holds it: a batch's own
 * when it ends, or one a stopped thread left (sync.js), which this process would otherwise wait on
 * until it goes stale. Another batch's lock stays.
 */
export function unlock(folder, thread = threadId, what = "measuring") {
  const path = join(folder, `${what}.lock`);
  try {
    if (readFileSync(path, "utf8") === `${process.pid} ${thread}`) rmSync(path, { force: true });
  } catch {
    // released already
  }
}

/** An engine's expected peak memory for an image (by its header), written as `format` if given, for the pool's budget. */
export function peakOf(bytes, format) {
  const type = kind(bytes);
  const [width, height, frames] = type ? dimensions(bytes, type) : [0, 0, 1];
  const pixels = width * height * frames;
  // above every AVIF peak measured: 92 MB at 0.39 MP, 209 MB at 0.97, 388 MB at 2.43
  if (format === "avif") return 70e6 + pixels * 150;
  // below 8 MP, PNG quantization peaks higher (~163–179 B/px measured on 1.3–2.3 MP PNGs) than
  // JPEG (~108–114 B/px); above 8 MP slimdeer keeps a lean reference (~85 B/px), on ~50 MB base
  const perPixel = pixels < 8e6 ? (!format && type === "png" ? 180 : 125) : 85;
  return 50e6 + pixels * perPixel;
}

/** How many worker lanes the pool may start: explicit `workers`, `SLIMDEER_JOBS`, or cores less `spare` (capped at MAX_WORKERS). */
export function workerLimit(workers, spare = 0, env = process.env) {
  if (Number.isSafeInteger(workers) && workers >= 1) return workers;
  const fromEnv = env.SLIMDEER_JOBS;
  if (typeof fromEnv === "string" && /^[1-9]\d*$/.test(fromEnv.trim())) return Number(fromEnv.trim());
  return Math.min(MAX_WORKERS, Math.max(1, availableParallelism() - spare));
}

// A quarter of the memory there is (a container's limit if any), capped at 4 GB.
// One image always runs, however big.
function budget() {
  // Node reports no limit as 0, but on Linux where a cgroup sets none, as about 1.8e19
  const limit = process.constrainedMemory?.() ?? 0;
  const total = limit > 0 && limit < totalmem() ? limit : totalmem();
  return Math.min(total / 4, 4e9);
}

// The worker's answer to one message, or a rejection if it fails or exits first.
function ask(worker, message) {
  return new Promise((resolve, reject) => {
    const settle = (fn) => (value) => {
      worker.off("message", onMessage).off("error", onError).off("exit", onExit);
      fn(value);
    };
    const onMessage = settle(resolve);
    const onError = settle(reject);
    const onExit = settle((code) => reject(new Error(`engine exited (${code})`)));
    worker.on("message", onMessage).on("error", onError).on("exit", onExit);
    worker.postMessage(message);
  });
}

// `node src/batch.js` with { dir, target, files } as JSON on stdin (dir: the cache folder), for trying
// it outside a linter. Not a top-level await, which would keep a CommonJS config from require()-ing
// the plugin; a failure still ends the run with exit 1, as an unhandled rejection.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const request = JSON.parse(readFileSync(0, "utf8"));
  fill(request).then((result) => process.stdout.write(JSON.stringify(result)));
}
