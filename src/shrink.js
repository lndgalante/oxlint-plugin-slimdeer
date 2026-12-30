// Make one image smaller on disk. The CLI sends each write through the worker pool (worker.js).
import { accessSync, chmodSync, closeSync, constants, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { cacheDir, floored, key, localCache, makeDir, readFirst, saves, valid } from "./cache.js";
import { compress } from "./engine.js";
import { deep, dimensions, kind, refuse } from "./images.js";
import { finalBytes, marked } from "./marker.js";
import { inside, physical } from "./paths.js";
import { projectRoot } from "./project.js";
import { assertPreview, assertReviewed, digest, dropPreview, findPreview, previewName } from "./previews.js";
import { looks, pathFrom, plain, size, smaller } from "./text.js";

/**
 * Writes `input` made smaller to `output`, marked: { text } saying what happened, with { outcome,
 * score } ("marked" for the command's own output, with no score; "original" where slimdeer can't make
 * it smaller, the mark included; else the engine's), and { original, written } sizes when it wrote a
 * smaller file. With -o (`output` another file), `copied` when it wrote the image as it is. Throws
 * when it can't read or compress, or with `lint` ({ key, target }, an entry of a lint's list) when the
 * image holds other bytes than the ones that lint measured. The file it writes over, the image in
 * place or what was at -o's OUT, is first copied into its package's local cache folder, unless git
 * gives its bytes back (their SHA-256 is `committed`; git.js) or, at OUT, it's the command's own
 * output or holds the image's or the new bytes: { kept } is that copy's path.
 */
export function shrink(input, output, target, lint, committed, reviewed) {
  const originals = join(home(input), "originals");
  const refused = cached(input);
  input = realpathSync(input);
  const named = output; // as given, for a line: realpath makes it absolute
  try {
    // Atomic replacement must update a symlink's target, preserving the link itself.
    output = realpathSync(output);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const inPlace = output === input;
  if (inPlace && refused) return { text: `${refused}; left as is` };
  if (!inPlace) protectOriginal(named);
  const bytes = readFileSync(input);
  assertReviewed(bytes, reviewed, input);
  // -o's file that can't be written is named, or the line would blame the image, which is never written
  const put = (data) => {
    try {
      // checked as save() checks it, before the copy of what's there: a file that can't be written gets none
      writable(output);
      const kept = inPlace ? keepOriginal(bytes, input, originals, committed) : keepReplaced(output, named, [bytes, data], committed);
      save(output, data);
      return kept;
    } catch (error) {
      throw inPlace || !error.code ? error : new Error(`can't write ${named}: ${plain(error)}`);
    }
  };
  const unchanged = (note, outcome, score = 100) => {
    if (inPlace) return { text: `${note}; left as is`, outcome, score, original: bytes.length };
    // -o still writes its file, so a script always finds one; the line says it's a copy, or a
    // preview of the original would pass for slimdeer's result
    const kept = put(bytes);
    return { text: `${note}; copied as is`, outcome, score, original: bytes.length, copied: true, ...(kept && { kept }) };
  };
  if (marked(bytes)) return unchanged("already shrunk by this command", "marked", null);
  // --flagged compares the list with the images as it starts (flagged.js), but a long run leaves a
  // branch switch or an export time to land before an image's turn: these are the bytes it compresses
  if (lint?.key && key(bytes, lint.target) !== lint.key) throw new Error("changed since the last lint here, or another version of the plugin made that lint; left as is (lint again to check it)");
  refuse(bytes);

  const folders = [...new Set([home(input), cacheDir(projectRoot(process.cwd(), process.cwd()))])];
  const reused = cachedPreview(bytes, target, folders, output);
  let result;
  let outcome;
  let score;
  if (reused) {
    ({ result, outcome, score } = reused);
  } else {
    const measured = compress(bytes, target);
    ({ outcome, score } = measured);
    if (outcome === "miss") {
      // rounded down: a miss's best is below its target, and 90.5 shown as 91 would reach --target 91
      const best = `the best reaches quality ${Math.floor(score)}/100`;
      // the automatic target found only results that look visibly different (engine.js)
      if (floored({ outcome, score }, target)) return unchanged(`slimdeer can't make it smaller without a visible difference (${best})`, outcome, score);
      const wanted = target === undefined ? "the automatic quality" : `--target ${target}`;
      return unchanged(`no smaller file reaches ${wanted} (${best})`, outcome, score);
    }
    // the mark costs a few dozen bytes, more than slimdeer saves on some tiny files
    result = finalBytes(bytes, measured);
  }
  if (!result || result.length >= bytes.length) return unchanged("slimdeer can't make it smaller", "original");
  // Compressing took seconds, and the image may have changed meanwhile (a re-export, a branch
  // switch): written in place, the old picture made smaller would replace the new one.
  if (inPlace && !readFileSync(input).equals(bytes)) throw new Error("changed while shrinking; left as is");
  assertPreview(result, reviewed);
  const kept = put(result);
  if (inPlace) dropPreview(folders, key(bytes, target), kind(bytes));
  let before;
  if (inPlace && reviewed?.before && !kept) {
    // Git has this original. Keep it for the served page in the worker that already read it.
    const path = join(reviewed.before, `before-${previewName(digest(bytes), kind(bytes))}`);
    try {
      save(path, bytes);
      before = path;
    } catch {
      // The saved image stands. The server will refuse to show it as the original.
    }
  }
  const quality = outcome === "hit" ? `quality ${Math.round(score)}/100: looks ${looks(score)}` : "lossless: looks identical";
  const depth = deep(bytes) && !deep(result) ? ", 8 bits a channel instead of 16" : "";
  const text = `${size(bytes.length)} → ${size(result.length)} (${smaller(bytes.length, result.length)}% smaller, ${quality}${depth})`;
  return { text, outcome, score, original: bytes.length, written: result.length, ...(before && { before }), ...(!inPlace && { previewHash: digest(result) }), ...(kept && { kept }) };
}

/**
 * Why the image at `path` is never shrunk in place, as its line says it, or undefined: it is in a
 * default cache folder or in its own package's. find and globs reach into node_modules: a kept original
 * shrunk in place would be its own copy, and gone with the image it was kept for, and nothing else in a
 * cache folder is anyone's image either. The lines that offer that shrink ask too (convert.js inPlace()),
 * and --check and --review leave such files out (measure.js).
 */
export function cached(path, followLinks = true) {
  const disk = followLinks ? physical(resolve(path)) : resolve(path);
  const folder = [localCache(disk), physical(home(path))].find((dir) => dir !== undefined && inside(dir, disk));
  if (folder === undefined) return undefined;
  return inside(join(folder, "originals"), disk) ? KEPT : "in slimdeer's cache folder";
}

/** What cached() says of a kept original. */
export const KEPT = "a copy of an original this command kept";

/** A named output must never replace the recovery copy, even through a link. */
export function protectOriginal(path) {
  const absolute = resolve(path);
  const destination = join(physical(dirname(absolute)), basename(absolute));
  if (cached(absolute, false) === KEPT || cached(destination) === KEPT) {
    throw new Error(`can't write ${path}: ${KEPT}`);
  }
}

/**
 * The local cache folder of the package the image at `path` is in, found as the lint finds it: never a
 * cacheDir or --cache-dir, which teams commit.
 */
function home(path) {
  return cacheDir(projectRoot(dirname(resolve(path)), process.cwd()));
}

/**
 * Copies `bytes`, the ones at `file` that shrink() is about to replace, to <dir>/<first 16 hex digits
 * of their SHA-256>/<file's name>, whole, unless they have the SHA-256 `committed`, and notes it in the
 * journal (journal()): the copy's path, or undefined. A copy that holds them already is kept as it is.
 * Throws, so the file stays as it is, when it can't; `what` names the file then.
 */
function keepOriginal(bytes, file, dir, committed, what = "the original") {
  const hash = digest(bytes);
  if (hash === committed) return undefined;
  // named as the disk spells the file (Logo.png typed for logo.png)
  const path = join(dir, hash.slice(0, 16), basename(physical(file)));
  if (physical(path) === physical(resolve(file))) throw new Error(`can't keep a copy of ${what}: the backup is the destination itself`);
  let there = false;
  try {
    there = readFileSync(path).equals(bytes);
  } catch {
    // not kept yet
  }
  try {
    makeDir(dirname(path));
    // on disk before the file is replaced: a crash right after would otherwise leave the shrunk image
    // and a copy whose bytes never reached the disk
    if (!there) save(path, bytes, true);
  } catch (error) {
    // EEXIST or ENOTDIR: a file where the folder, or one it is in, would go
    const why = error.code === "EEXIST" || error.code === "ENOTDIR" ? "a file is in the way" : plain(error);
    throw new Error(`can't keep a copy of ${what} in ${pathFrom(process.cwd(), dir)} (${why}), so it's left as is`);
  }
  journal(dir, physical(file), physical(path));
  return path;
}

/**
 * keepOriginal() for the file at `output`, -o's OUT as `named`, which shrink() is about to write
 * over: none for a new file, one the command wrote (marked), or one holding any of `spared` (the
 * image's bytes, or the new ones).
 */
function keepReplaced(output, named, spared, committed) {
  let bytes;
  try {
    bytes = readFileSync(output);
  } catch (error) {
    // Atomic rename only needs a writable directory, so an unreadable file still needs protection.
    if (error.code !== "ENOENT") throw error;
    return undefined;
  }
  if (marked(bytes) || spared.some((each) => each.equals(bytes))) return undefined;
  return keepOriginal(bytes, output, join(home(output), "originals"), committed, `the file at ${named}`);
}

/**
 * Notes in <dir>/index.jsonl, a JSON line each, that `copy` holds what was at `file` before the
 * command wrote over it, and when, so the way back doesn't hang on the line printed then. On disk
 * before the file is replaced; one that can't be written leaves that line and the copy to go by.
 */
function journal(dir, file, copy) {
  try {
    writeSynced(join(dir, "index.jsonl"), `${JSON.stringify({ time: new Date().toISOString(), image: file, copy })}\n`, "a");
  } catch {
    // the copy is there all the same
  }
}

// A write cut short (a crash, a kill) leaves save()'s temporary file next to the file it was
// writing, and a copy's write (convert.js) its folder: they go once a later run writes in that folder,
// only by the names slimdeer gives them, and only once stale, as another run may be writing now.
const TEMPORARY = /^\..+\.(?:a?png|jpe?g|webp|avif)\.\d+\.[0-9a-z]+\.tmp$/i;
const COPYING = /^\.slimdeer-[0-9A-Za-z]{6}$/;
const STALE_MS = 10 * 60_000;
const swept = new Set(); // the folders this thread looked in

/** Removes what writes cut short left in `folder` (TEMPORARY, COPYING) once stale, the first time this thread writes there. */
export function sweep(folder) {
  if (swept.has(folder)) return;
  swept.add(folder);
  let names;
  try {
    names = readdirSync(folder);
  } catch {
    return;
  }
  for (const name of names) {
    const temporary = TEMPORARY.test(name);
    if (!temporary && !COPYING.test(name)) continue;
    const path = join(folder, name);
    try {
      const stat = lstatSync(path);
      if (Date.now() - stat.mtimeMs < STALE_MS) continue;
      if (temporary ? stat.isFile() : stat.isDirectory() && copying(path)) rmSync(path, { recursive: true, force: true });
    } catch {
      // gone meanwhile, or not this user's to remove
    }
  }
}

/** Whether the folder at `path` holds what a copy's write leaves (convert.js exclusive()): nothing, or the one WebP or AVIF file. */
function copying(path) {
  const names = readdirSync(path);
  return names.length <= 1 && names.every((name) => /\.(?:webp|avif)$/i.test(name));
}

/**
 * Writes a whole new file or nothing: the image is often written over itself. `durable`, it returns
 * once the file and its name are on disk.
 */
export function save(path, bytes, durable = false) {
  writable(path);
  sweep(dirname(path));
  // unique per writer: the pool's engines share the process, and one image may come twice
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    if (durable) writeSynced(tmp, bytes, "w");
    else writeFileSync(tmp, bytes);
    try {
      chmodSync(tmp, statSync(path).mode & 0o7777);
    } catch {
      // a new file keeps the default mode
    }
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    if (error.code === "ENOENT") throw new Error(`can't write ${path}: its folder doesn't exist`);
    throw error;
  }
  // the new name, and the folder's own in its parent (a copy's folder is often new)
  if (durable) for (const dir of [dirname(path), dirname(dirname(path))]) syncFolder(dir);
}

/** Writes `data` to the file at `path`, opened with `flags` ("w", "a"), and returns once it's on disk. */
function writeSynced(path, data, flags) {
  const fd = openSync(path, flags);
  try {
    writeFileSync(fd, data);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** Flushes a folder's entries to disk, where the system can: Windows opens no folder to sync it. */
function syncFolder(dir) {
  if (process.platform === "win32") return;
  try {
    const fd = openSync(dir, "r");
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // a filesystem that can't sync a folder: the file itself is synced
  }
}

/** Throws as save() would fail to write `path`, before anything is written: a read-only file, or folder. */
function writable(path) {
  // save() renames a new file over it, which needs only the folder to be writable: a read-only image
  // (chmod 444, a Perforce workspace) is left as it is, as cp and eslint --fix leave a read-only file.
  try {
    accessSync(path, constants.W_OK);
    // access() lets root write anything (Docker, CI containers): a file with no write bit is read-only all the same
    if ((statSync(path).mode & 0o222) === 0) throw Object.assign(new Error("permission denied"), { code: "EACCES" });
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  // the new file goes next to it; a folder that doesn't exist is named by the write
  try {
    accessSync(dirname(path), constants.W_OK);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

/**
 * Reuses a verified preview written by `--review` for `bytes` at `target` so shrinking after a
 * review does not run the engine a second time. Returns null when no verified local preview matches.
 */
function cachedPreview(bytes, target, folders, output) {
  const type = kind(bytes);
  if (!type) return null;
  const k = key(bytes, target);
  const entry = readFirst(k, { original: bytes.length }, ...folders);
  if (!entry || !valid(entry, bytes.length) || !saves(entry.outcome) || entry.compressed >= bytes.length) return null;
  const [w1, h1, f1] = dimensions(bytes, type);
  // slimdeer's file for this image: marked, of its size, turned or not as keepMetadata() turns it
  const fits = (result) => {
    if (kind(result) !== type || !marked(result)) return false;
    const [w2, h2, f2] = dimensions(result, type);
    return f1 === f2 && ((w1 === w2 && h1 === h2) || (w1 === h2 && h1 === w2));
  };
  // none: compress anew
  const result = findPreview(folders, k, type, entry.compressed, output);
  return result && fits(result) ? { result, outcome: entry.outcome, score: entry.score } : null;
}
