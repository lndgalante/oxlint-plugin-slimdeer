// What --check and --review measure: every PNG and JPEG under the paths given, in every package
// there, with the lint's engine and cache on one pool, without changing an image; with a format, each
// one's WebP or AVIF copy too. check.js says what this finds.
import { readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fillAll, fillConversions } from "./batch.js";
import { cacheDir, convertKey, floored, key, read, readFirst, reportable, write } from "./cache.js";
import { oldCacheLines } from "./compat.js";
import { baseOf, equalTarget, FORMATS, leftOut, MARKED, sibling, there } from "./convert.js";
import { copyOf } from "./copies.js";
import { kind, unsupported } from "./images.js";
import { knownFailure } from "./known.js";
import { marked as isMarked } from "./marker.js";
import { THRESHOLDS } from "./options.js";
import { physical, within } from "./paths.js";
import { keptPreviews, previewName } from "./previews.js";
import { convertLine, progressLine, startLine } from "./progress.js";
import { dependencies, projectRoot } from "./project.js";
import { diskGlob, excluded, off, projectImages } from "./scan.js";
import { cached as inCache } from "./shrink.js";
import { pathFrom, plain, printable } from "./text.js";

// An image a failed cache folder kept from being measured: its message says why in full (for JSON,
// the job summary, the review page); the lines name the reason once, above.
const NOT_MEASURED = "not measured: ";

/**
 * What a check finds under `inputs`, printing nothing on stdout: on stderr only the measuring count,
 * and why measuring failed, if it did.
 * Resolves { rows, declined, missed, known, stored, errors, counts, builds }:
 * - rows: [{ file, path, root, target, original, compressed, outcome, score }], the images that clear
 *   both thresholds, smallest saving first; `path` is from `cwd`, `root` the image's project;
 * - declined: [{ file, path, original, score }], images the automatic target turned down, as nothing
 *   it found looks better than visibly different (engine.js), and that would otherwise be listed;
 * - missed: [{ file, path, original, score }], the other images for which no smaller file reaches the
 *   target (a target given, mostly), with the best score found;
 * - known: [{ file, path, bug, target }], the images a known bug of slimdeer's engine keeps
 *   from being measured at `target` (known.js knownBug()), in the order found: not errors, as slimdeer
 *   just can't make them smaller, and counted as measured or cached;
 * - stored: [{ file, path, reason }], files in a slimdeer cache folder (shrink.js cached()), a kept
 *   original most likely, as a find or an explicit path reaches them: nobody's image to shrink, so
 *   neither measured nor listed, and counted as skipped;
 * - errors: [{ file, path, message }], what couldn't be checked, in the order found, each also given
 *   to `onError` then, if given;
 * - counts: { checked, measured, cached, skipped, packages };
 * - builds: [{ path, images }], Gatsby build folders left out, and how many images they hold.
 * An error that running it again may clear names `again`, the run to repeat (--review's, say).
 * With `previewDir` (a folder the caller made, not a link), measuring saves each marked shrink that
 * clears both thresholds there, named by its cache key and extension. With `format`, it saves each
 * copy that reaches its target. With `keep`, it saves those it will list in each package's own cache
 * folder instead (previews.js keptPreviews()), for the review or the shrink that comes next.
 * For a flagged review, `expected` maps each file to the lint's { key, target } when its list has a key.
 * The review may ask for another target, but must still read the bytes the lint flagged.
 * A staged run reads each image from `index`. Workers use the snapshot path when the working
 * copy differs. Reports, exclusions and cache folders always use the image's project path.
 * `missing` are the paths given to a Git mode that name nothing, on disk or in Git (git.js): each is
 * an error, the one it is without a Git mode.
 *
 * With `format` ("webp", "avif"), each image is then measured as that format at its equal target
 * (convert.js), the results kept in its project's local cache folder alone. Resolves { format, rows, notWorthIt,
 * leftOut, missed, declined, known, stored, errors, counts, builds }, the last six as without `format`, except
 * that an image whose copy this run measured counts as measured, and `known` has the copies a known bug
 * keeps from being measured too, each with its `format` and its copy's target:
 * - rows: [{ file, path, root, type, target, equal, original, compressed, score, sameFormat, base,
 *   output, outputExists, preview }], the copies smaller than their base by both thresholds, the
 *   smallest saving beyond it first. `type` is the image's own ("png", "jpeg"), `target` the one
 *   given, `equal` the copy's (equalTarget()), `compressed` and `score` the copy's, `sameFormat`
 *   { compressed, outcome, score } the image's own shrink, mark included, `base` what the image weighs
 *   shrunk in place (that shrink's size when it's smaller, else its own), `output` the sibling's full
 *   path, `outputExists` whether anything is there, `preview` its path in previewDir, else null (one
 *   read from the cache may not be there);
 * - notWorthIt: [{ file, path, root, type, original, compressed, score, sameFormat, base }], the other
 *   copies that reach their target;
 * - leftOut: [{ file, path, kind, reason }], images not measured as `format`, as leftOut() says (the
 *   command's own output only when big enough to list), or turned down by the engine in its own words
 *   (kind "refused");
 * - missed: [{ file, path, type, original, score, equal }], images for which no copy reaches `equal`,
 *   with the best score found.
 * slimdeer's own output without the mark (cache.js "output") is in none of them, as without `format`.
 */
export async function measureAll(inputs, options = {}) {
  // Carry digests from worker replies into this review only. A committed measurement cache stays
  // identical whether it was filled by a lint, a check or a review.
  const settings = { ...options, rendered: options.previewDir && (options.review || options.expected) ? new Map() : undefined };
  // each default where an option is missing, or given as undefined
  for (const [name, value] of Object.entries({ cwd: process.cwd(), ...THRESHOLDS, exclude: [], again: "--check", review: false })) settings[name] ??= value;
  settings.cwd = resolve(settings.cwd);
  const mode = settings.format ? copies(settings) : shrinks(settings);
  // measuring writes the previews of the images' own shrinks; a copy's are written as it's measured
  const found = await measureImages(inputs, { ...settings, previewDir: settings.format ? undefined : settings.previewDir, keep: settings.keep && !settings.format, saving: !settings.format }, mode.sort);
  return mode.result(found);
}

/**
 * What --check lists without a format, as measureAll() resolves it: each image measured goes to
 * `sort(image)`, and `result(found)` gives the lists, the images that save the most last.
 */
function shrinks({ target, minSavedBytes, minSavedPercent, expected, index, review, rendered }) {
  const thresholds = { minSavedBytes, minSavedPercent };
  const rows = [];
  const declined = [];
  const missed = [];
  return {
    sort({ file, path, root, original, entry, k }) {
      if (floored(entry, target)) {
        // named when the floor alone keeps it off the list, as the lint counts them (cache.js); one
        // whose best would save too little goes unlisted at any target
        if (floored(entry, target, thresholds)) declined.push({ file, path, original, score: entry.score });
      } else if (entry.outcome === "miss") {
        // it would go unlisted without a word, as one the floor's line sent to a lower target can
        missed.push({ file, path, original, score: entry.score });
      }
      if (!reportable(entry, thresholds)) return;
      rows.push({ file, path, root, target, original: entry.original, compressed: entry.compressed, outcome: entry.outcome, score: entry.score, ...((expected || index || review) && { key: k }), ...(rendered?.has(k) && { previewHash: rendered.get(k) }) });
    },
    result({ known, stored, errors, counts, builds }) {
      // smallest saving first, so the biggest end up next to the totals, where a long output ends
      rows.sort((a, b) => a.original - a.compressed - (b.original - b.compressed));
      return { rows, declined, missed, known, stored, errors, counts, builds };
    },
  };
}

/**
 * What --check lists with a format, as measureAll() resolves it: each image measured goes to
 * `sort(image, bytes)`, which picks the ones to measure as that format, and `result(found)` measures
 * them (measureCopies()) and gives the lists.
 */
function copies({ format, target, minSavedBytes, minSavedPercent, previewDir, keep, again, jobs, index, review, rendered }) {
  const left = []; // the images not measured as that format, and why
  const declined = [];
  const copies = []; // the images to measure as that format
  return {
    sort({ file, input, path, root, local, original, entry }, bytes) {
      // before any conversion: one turned by eXIf would be measured unturned (engine.js)
      const why = leftOut(bytes, file, format, root, index?.dependencies);
      if (why) left.push({ file, path, ...why });
      else if (floored(entry, target, { minSavedBytes, minSavedPercent })) declined.push({ file, path, original, score: entry.score });
      else {
        // none for a miss at the automatic target: nothing reached the floor, so there is no quality to match
        const equal = equalTarget(target, entry);
        const sameFormat = { compressed: entry.compressed, outcome: entry.outcome, score: entry.score };
        if (equal !== null) copies.push({ file, input, path, root, local, type: kind(bytes), original, equal, k: convertKey(bytes, equal, format), sameFormat });
      }
    },
    async result({ marked, known, stored, errors, counts, builds, cached, error }) {
      const found = await measureCopies(copies, { format, target, minSavedBytes, minSavedPercent, previewDir, keep, again, jobs, rendered, index: review ? undefined : index }, error);
      // an image counts as measured when this run measured its own result or its copy; a copy another
      // run measured while this one waited for the lock is read from the cache, so it counts as cached,
      // as an image's own result does then
      for (const file of found.measured) {
        if (!cached.delete(file)) continue;
        counts.cached--;
        counts.measured++;
      }
      // converting the command's output would be a second lossy pass
      const shrunk = marked.map(({ file, path }) => ({ file, path, ...MARKED }));
      return { format, rows: found.rows, notWorthIt: found.notWorthIt, leftOut: [...shrunk, ...left, ...found.refused], missed: found.missed, declined, known: [...known, ...found.known], stored, errors, counts, builds };
    },
  };
}

/**
 * Every image under `inputs` measured, what the cache lacks on one pool, with what goes for every
 * check: an image changed while checking, one slimdeer fails on, or an invalid entry is an error; a
 * known bug of the engine is that image's result; slimdeer's own output without the mark (cache.js
 * "output") goes nowhere, as the lint takes it as done. Every other image goes to `sort(image, bytes)`:
 * { file, input (the path its bytes were read from), path (from `cwd`), root, local (its project's
 * local cache folder), original, entry, k }. With `saving`, the measuring count says what the images
 * could save. Resolves { marked, known, stored, errors, counts, builds, cached, error }: `marked`, the
 * command's own output big enough to list ([{ file, path }]), `cached`, the images counted as
 * cached, as read, and `error(file, reason)`, which notes another error.
 */
async function measureImages(inputs, { cwd, target, minSavedBytes, minSavedPercent, exclude, cacheDir: customCacheDir, onError, again, previewDir, keep, expected, jobs, index, missing = [], review, saving, rendered, source }, sort) {
  const errors = [];
  const failed = new Set();
  const realCwd = physical(cwd);
  const shownFromCwd = (file) => (within(cwd, file) ? pathFrom(cwd, file) : pathFrom(realCwd, within(realCwd, file) ? file : physical(file)));
  const error = (file, reason) => {
    if (failed.has(file)) return;
    failed.add(file);
    const item = { file, path: shownFromCwd(file) || ".", message: plain(reason) };
    errors.push(item);
    // before the measuring count starts, or after it's cleared: never on its line
    onError?.(item);
  };
  // first, as a mistyped path shouldn't wait
  collect(missing, cwd, exclude, error, false, undefined, true);
  const { files, builds } = collect(inputs, cwd, exclude, error, expected !== undefined, index, !source);
  const counts = { checked: files.size, measured: 0, cached: 0, skipped: 0, packages: new Set([...files.values()].map(({ root }) => root)).size };
  const cached = new Set(); // the images counted as cached
  const groups = new Map(); // project root -> its cache folders and its images
  const marked = []; // the command's own output, big enough to list
  const stored = [];

  for (const { file, root } of files.values()) {
    // shrink() refuses these in place, so a line that offered it would lead nowhere, and a check that
    // listed one would stay at 1 until someone deleted the only copy of an original
    const reason = inCache(file, !index);
    if (reason) {
      counts.skipped++;
      stored.push({ file, path: shownFromCwd(file), reason });
      continue;
    }
    try {
      const { input, bytes } = index ? index.read(file, review) : { input: file, bytes: readFileSync(file) };
      const lint = expected?.get(file);
      const shrunk = isMarked(bytes);
      if (lint && !shrunk && key(bytes, lint.target) !== lint.key) {
        error(file, `changed while checking; run ${again} again`);
        continue;
      }
      // an image too small to save minSavedBytes, or already shrunk by the command, needs nothing more,
      // whatever slimdeer would make of it; a file that isn't a PNG or JPEG is an error at any size
      if (shrunk || (bytes.length < minSavedBytes && kind(bytes))) {
        counts.skipped++;
        // an image too small goes unlisted anyway
        if (shrunk && bytes.length >= minSavedBytes) marked.push({ file, path: shownFromCwd(file) });
        continue;
      }
      const why = unsupported(bytes);
      if (why) {
        error(file, why);
        continue;
      }
      const local = cacheDir(root);
      const dir = customCacheDir ? resolve(root, customCacheDir) : local;
      const k = lint && target === lint.target ? lint.key : key(bytes, target);
      const invalid = (folder) => {
        throw new Error(`invalid measurement in ${shownFromCwd(folder)}; remove that cache entry and run ${again} again`);
      };
      const entry = readFirst(k, { original: bytes.length, invalid }, dir, local);
      // a failure kept from an earlier run counts as the error it is, not also as cached; a known bug
      // of the engine is that image's result
      if (entry && (!entry.skipped || knownFailure(entry, bytes, target))) {
        counts.cached++;
        cached.add(input);
      }
      const group = groups.get(root) ?? { dir, local, images: [] };
      group.images.push({ file, input, k, original: bytes.length, entry });
      groups.set(root, group);
    } catch (cause) {
      error(file, cause);
    }
  }
  await measure(groups, { target, minSavedBytes, minSavedPercent, previewDir, keep, jobs, saving, rendered }, counts, cached);

  const known = [];
  // the cache folders a "measuring failed" line named (batch()), which packages may share
  const named = new Set([...groups.values()].filter(({ failure }) => failure).map(({ dir }) => dir));
  for (const [root, { dir, local, images, failure }] of groups) {
    for (const image of images) {
      const { file, input, k, original } = image;
      try {
        const bytes = readFileSync(input);
        // A file changed during measurement must not receive a stale clean result.
        if (key(bytes, target) !== k) {
          error(file, `changed while checking; run ${again} again`);
          continue;
        }
        const entry = image.entry ?? readFirst(k, { original }, dir, local);
        if (!entry) {
          error(file, failure ? `${NOT_MEASURED}${failure.message ?? failure}` : `could not measure this image; run ${again} again`);
          continue;
        }
        // --cache-dir can prepare a committed cache from results already measured locally. A folder
        // that can't take them is the error, named once (unless the batch named it already), and
        // the image is still listed: its result is known.
        const share = (result) => {
          if (dir === local || read(dir, k, { original })) return;
          try {
            write(dir, k, result);
          } catch (cause) {
            // EEXIST or ENOTDIR: a file where the folder, or one it is in, would go
            const why = cause.code === "EEXIST" || cause.code === "ENOTDIR" ? "a file is in the way" : plain(cause);
            if (!named.has(dir)) error(dir, `can't write this cache folder: ${why}`);
          }
        };
        if (entry.skipped) {
          const bug = knownFailure(entry, bytes, target);
          if (!bug) {
            error(file, entry.skipped);
            continue;
          }
          // the same on every machine, unlike other failures (out of memory), so a committed folder
          // gets it too, for the lint to name (rule.js), marked, as an entry 0.6.4 wrote isn't
          share({ ...entry, known: bug });
          known.push({ file, path: shownFromCwd(file), bug, target });
          continue;
        }
        share(entry);
        // slimdeer's own output, which the lint takes as done: it has no shrink to match, and
        // converting it would be a second lossy pass
        if (entry.outcome === "output") continue;
        sort({ file, input, path: shownFromCwd(file), root, local, original, entry, k }, bytes);
      } catch (cause) {
        error(file, cause);
      }
    }
  }
  return { marked, known, stored, errors, counts, builds, cached, error };
}

/**
 * Measures what the cache lacks, every project's images on one pool (one count, no engine idle while
 * another project's last image finishes), each in its own project's cache folders under its own lock.
 * Notes on each group why it couldn't be measured, if so, and adds to `cached` the images the batch
 * counted as cached.
 */
async function measure(groups, { target, minSavedBytes, minSavedPercent, previewDir, keep, jobs, saving, rendered }, counts, cached) {
  const requests = new Map(); // request -> its group: fillAll() names a request it left out
  for (const group of groups.values()) {
    const pending = group.images.filter((image) => !image.entry);
    if (pending.length) requests.set({ dir: group.dir, failures: group.local, target, files: pending.map(({ input }) => input), minSavedBytes, minSavedPercent, ...(previewDir !== undefined && { previewDir, rendered }), ...(keep && { keep: keptPreviews(group.local) }), ...(jobs !== undefined && { workers: jobs }) }, group);
  }
  if (requests.size === 0) return;
  // the batch says it once it holds the locks, counting copies of one image once and leaving out what
  // another lint measured meanwhile (a closed stderr loses the line, nothing else: progress.js), after
  // any old cache folder beside the ones the results go into (compat.js)
  const count = progressLine();
  // the images the batch measured, or found measured on their turn
  const finished = new Set();
  const progress = (done, total, info) => {
    finished.add(info.file);
    // a check of copies is after what they save, not what shrinking in place would: its count leaves that out
    count(done, total, saving ? info : {});
  };
  const result = await batch(requests, fillAll, (total, folders, large) => {
    oldCacheLines(folders, process.cwd());
    startLine(total, large);
  }, progress);
  counts.measured += result?.computed ?? 0;
  counts.cached += result?.cached ?? 0;
  if (!result) return;
  // the batch counts the others as cached: measured by another run while this one waited for the
  // lock, carried over from 0.5.0, or copies of one image
  for (const [request] of requests) {
    if (result.errors.has(request)) continue;
    for (const file of request.files) if (!finished.has(file)) cached.add(file);
  }
}

/**
 * What copies() measures, with `format`: each of `copies` as that format at its equal
 * target, what the local cache folders lack on one pool and one count, then sorts them into
 * { rows, notWorthIt, refused, missed, known }, as measureAll() resolves them, `refused` for its
 * leftOut, and `measured`, the images whose copy this run measured. A committed cache folder never
 * gets these: the lint doesn't read them.
 */
async function measureCopies(copies, { format, target, minSavedBytes, minSavedPercent, previewDir, keep, again, jobs, rendered, index }, error) {
  const { name } = FORMATS[format];
  const preview = ({ k }) => (previewDir === undefined ? undefined : join(previewDir, previewName(k, format)));
  const requests = new Map(); // local cache folder -> its request, which notes why it failed, if it does
  for (const copy of copies) {
    copy.entry = read(copy.local, copy.k, { original: copy.original, format, target: copy.equal });
    if (copy.entry) continue;
    const request = requests.get(copy.local) ?? { failures: copy.local, format, jobs: [], rendered, ...(keep && { keep: keptPreviews(copy.local) }), ...(jobs !== undefined && { workers: jobs }) };
    const kept = request.keep && { out: join(request.keep, previewName(copy.k, format)), worth: { base: baseOf(copy.sameFormat, copy.original), minSavedBytes, minSavedPercent } };
    request.jobs.push({ file: copy.input, target: copy.equal, out: preview(copy), ...kept });
    requests.set(copy.local, request);
  }
  const measured = new Set();
  if (requests.size) {
    const count = progressLine(name);
    await batch(new Map([...requests.values()].map((request) => [request, request])), fillConversions, (total) => convertLine(total, name), (done, total, info) => {
      measured.add(info.file);
      count(done, total, info);
    });
  }

  const rows = [];
  const notWorthIt = [];
  const refused = [];
  const missed = [];
  const known = [];
  for (const copy of copies) {
    const { file, input, path, root, local, type, original, equal, k, sameFormat } = copy;
    try {
      const entry = copy.entry ?? read(local, k, { original, format, target: equal });
      if (!entry) {
        const { failure } = requests.get(local);
        error(file, convertKey(readFileSync(input), equal, format) !== k ? `changed while checking; run ${again} again` : failure ? `${NOT_MEASURED}${failure.message ?? failure}` : `could not measure this image; run ${again} again`);
        continue;
      }
      const bug = knownFailure(entry, entry.failed && readFileSync(input), equal);
      if (bug) known.push({ file, path, bug, target: equal, format });
      else if (entry.failed) error(file, entry.skipped);
      else if (entry.skipped) refused.push({ file, path, kind: "refused", reason: entry.skipped });
      else if (entry.outcome === "miss") missed.push({ file, path, type, original, score: entry.score, equal });
      else {
        const base = baseOf(sameFormat, original);
        const { compressed, score } = entry;
        if (reportable({ original: base, compressed, outcome: "hit" }, { minSavedBytes, minSavedPercent })) {
          // named after the image as its folder lists it, as --format names it (copies.js)
          const output = index ? sibling(file, format) : copyOf(file, format);
          const outputExists = index ? index.has(output) : there(output);
          rows.push({ file, path, root, type, target, equal, original, compressed, score, sameFormat, base, output, outputExists, preview: preview(copy) ?? null, ...(rendered?.has(k) && { previewHash: rendered.get(k) }) });
        } else notWorthIt.push({ file, path, root, type, original, compressed, score, sameFormat, base });
      }
    } catch (cause) {
      error(file, cause);
    }
  }
  // the smallest saving beyond the shrink first, so the biggest end up next to the totals
  rows.sort((a, b) => a.base - a.compressed - (b.base - b.compressed));
  return { rows, notWorthIt, refused, missed, known, measured };
}

/**
 * Runs `fill` (batch.js fillAll() or fillConversions()) on the requests `requests` maps, each to what
 * notes why it failed, if it does, with the measuring count (`progress`, progress.js progressLine())
 * on stderr after `onStart`'s line. Says each reason once. Resolves the batch's result, or null if it
 * rejected.
 */
async function batch(requests, fill, onStart, progress) {
  let started = false;
  let result = null;
  try {
    result = await fill([...requests.keys()], progress, (...args) => {
      started = true;
      onStart(...args);
    });
    for (const [request, cause] of result.errors) requests.get(request).failure = cause;
  } catch (cause) {
    // an engine died, or a cache folder failed once measuring had begun
    for (const holder of requests.values()) holder.failure = cause;
  }
  // on a terminal the count rewrites one line: clear it
  if (started && process.stderr.isTTY) process.stderr.write("\r\x1b[K");
  // once each and in full: a cache folder it can't write fails every image there, and only this names the folder
  const reasons = new Set([...requests.values()].filter(({ failure }) => failure).map(({ failure }) => failure.message ?? String(failure)));
  for (const reason of reasons) console.error(printable(`slimdeer: measuring failed: ${reason}`));
  return result;
}

/** Expand write patterns through the check's own walk. Explicit paths retain
 * their normal per-image handling. A failed walk aborts before any writes. */
export function expandWrites(inputs, cwd = process.cwd()) {
  return inputs.flatMap((input) => {
    if (!diskGlob(input, resolve(cwd, input))) return [input];
    let failure;
    const report = (file, cause) => {
      failure ??= new Error(`${pathFrom(cwd, file)}: incomplete image search (${plain(cause)}); nothing written`);
    };
    const { files } = collect([input], cwd, [], report, false, undefined, true);
    if (failure) throw failure;
    if (!files.size) throw new Error(`${input}: no matching images; nothing written`);
    return [...files.values()].map(({ file }) => isAbsolute(input) ? file : pathFrom(cwd, file));
  });
}

/**
 * The images to check, by their physical path, each with its project's root (a folder with its own
 * package.json is a project of its own, with its own cache, as in the lint), and the images in
 * Gatsby build folders the walks left out.
 */
function collect(inputs, cwd, exclude, error, filesOnly, index, patterns) {
  const files = new Map();
  const built = new Map(); // physical path -> the Gatsby build folder it's in
  const add = (file, walked) => {
    try {
      // as the file system spells it, so logo.png and LOGO.png are one image on macOS and Windows, as
      // the command takes them (bin/slimdeer.js); realpathSync, unlike physical(), fails on a missing
      // file or a broken link
      const path = physical(realpathSync(file));
      if (files.has(path)) return;
      const root = projectRoot(dirname(file), cwd);
      // Gatsby builds into public/ copies of static/ and the images it makes, which the next build
      // overwrites, as the rule knows (rule.js): left out unless named, or a folder in it is
      const build = join(root, "public");
      if (walked && within(build, file) && !within(build, walked) && dependencies(root).has("gatsby")) built.set(path, build);
      else files.set(path, { file, root });
    } catch (cause) {
      error(file, cause);
    }
  };
  const realCwd = physical(cwd);
  for (const input of inputs) {
    const escapes = !isAbsolute(input) && (input === ".." || input.startsWith("../") || input.startsWith("..\\"));
    const path = resolve(escapes ? realCwd : cwd, input);
    if (index) {
      // A staged regular file can be missing, renamed, or a directory in the working tree.
      const root = (index.projectRoot ?? projectRoot)(dirname(path), escapes ? realCwd : cwd);
      if (![root, escapes ? realCwd : cwd].some((anchor) => excluded(anchor, path, exclude))) files.set(path, { file: path, root });
      continue;
    }
    try {
      const scope = patterns && !filesOnly && diskGlob(input, path);
      if (scope) {
        const folder = resolve(escapes ? realCwd : cwd, scope.folder);
        const base = projectRoot(folder, cwd);
        let failed = false;
        const onError = (file, cause) => {
          failed = true;
          error(file, cause);
        };
        const options = { base, top: cwd, scope, nested: true, github: true };
        const found = projectImages(folder, 0, exclude, { ...options, onError });
        // nothing found is a mistyped pattern, unless the exclusions left out what it matches
        if (!found.length && !failed && !(exclude.length && projectImages(folder, 0, [], options).length)) error(path, "no PNG or JPEG image matches this pattern");
        for (const file of found.sort()) add(file, folder);
        continue;
      }
      const stat = statSync(path);
      const root = projectRoot(stat.isDirectory() ? path : dirname(path), cwd);
      if (off(exclude, path, root, cwd)) continue;
      if (stat.isDirectory() && filesOnly) error(path, "a folder, not an image");
      else if (stat.isDirectory()) {
        const options = { base: root, top: cwd, nested: true, github: true, onError: error };
        for (const file of projectImages(path, 0, exclude, options).sort()) add(file, path);
      } else if (stat.isFile()) add(path);
      else error(path, "not a regular file or directory");
    } catch (cause) {
      error(path, cause);
    }
  }
  const builds = new Map(); // folder -> how many images were left out there
  for (const [path, build] of built) {
    if (!files.has(path)) builds.set(build, (builds.get(build) ?? 0) + 1);
  }
  return { files, builds: [...builds].map(([folder, images]) => ({ path: pathFrom(cwd, folder) || ".", images })) };
}

/** An error as the lines show it: a cache folder's reason once, on its "measuring failed" line. */
export function shortened(message) {
  return message.startsWith(NOT_MEASURED) ? "not measured (see above)" : message;
}
