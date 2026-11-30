// Making one image smaller on disk: what the command does to each image it's given, in its own
// thread for one image or on the pool's engines for several (worker.js).
import { createHash } from "node:crypto";
import { accessSync, chmodSync, closeSync, constants, fsyncSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { cacheDir, floored, key, localCache, makeDir } from "./cache.js";
import { compress } from "./engine.js";
import { refuse } from "./images.js";
import { keepOrientation, mark, marked } from "./marker.js";
import { physical, projectRoot } from "./scan.js";
import { looks, pathFrom, size, smaller } from "./text.js";

/**
 * Writes `input` made smaller to `output`, marked: { text } saying what happened, plus
 * { original, written } sizes when it wrote a smaller file. Throws when it can't read or compress, or
 * with `lint` ({ key, target }, an entry of a lint's list) when the image holds other bytes than the
 * ones that lint measured. Written in place, the image's bytes are first copied into its package's
 * local cache folder, unless they have the SHA-256 `committed` (git gives those back; git.js), and
 * { kept } is that copy's path.
 */
export function shrink(input, output, target, lint, committed) {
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
  if (output === input && refused) return { text: `${refused}; left as is` };
  const bytes = readFileSync(input);
  // -o's file that can't be written is named, or the line would blame the image, which is never written
  const put = (data) => {
    try {
      save(output, data);
    } catch (error) {
      throw output === input || !error.code ? error : new Error(`can't write ${named}: ${plain(error)}`);
    }
  };
  const unchanged = (note) => {
    if (output === input) return { text: `${note}; left as is` };
    // -o still writes its file, so a script always finds one; the line says it's a copy, or a
    // preview of the original would pass for slimdeer's result
    put(bytes);
    return { text: `${note}; copied as is` };
  };
  if (marked(bytes)) return unchanged("already shrunk by this command");
  // --flagged compares the list with the images as it starts (summary.js), but a long run leaves a
  // branch switch or an export time to land before an image's turn: these are the bytes it compresses
  if (lint?.key && key(bytes, lint.target) !== lint.key) throw new Error("changed since the last lint here; left as is (lint again to check it)");
  refuse(bytes);

  const { output: compressed, outcome, score } = compress(bytes, target);
  if (outcome === "miss") {
    // rounded down: a miss's best is below its target, and 90.5 shown as 91 would reach --target 91
    const best = `the best reaches quality ${Math.floor(score)}/100`;
    // the automatic target found only results that look visibly different (engine.js)
    if (floored({ outcome, score }, target)) return unchanged(`slimdeer can't make it smaller without a visible difference (${best})`);
    const wanted = target === undefined ? "the automatic quality" : `--target ${target}`;
    return unchanged(`no smaller file reaches ${wanted} (${best})`);
  }
  // the mark costs a few dozen bytes, more than slimdeer saves on some tiny files
  const result = outcome === "original" ? null : mark(keepOrientation(bytes, compressed));
  if (!result || result.length >= bytes.length) return unchanged("slimdeer can't make it smaller");
  // Compressing took seconds, and the image may have changed meanwhile (a re-export, a branch
  // switch): written in place, the old picture made smaller would replace the new one.
  if (output === input && !readFileSync(input).equals(bytes)) throw new Error("changed while shrinking; left as is");
  // checked as save() checks it, before the copy: an image that can't be written gets none
  if (output === input) writable(input);
  // the copy is named as the disk spells the image (Logo.png typed for logo.png)
  const kept = output === input ? keepOriginal(bytes, basename(physical(input)), originals, committed) : undefined;
  put(result);
  const quality = outcome === "hit" ? `quality ${Math.round(score)}/100: looks ${looks(score)}` : "lossless: looks identical";
  const text = `${size(bytes.length)} → ${size(result.length)} (${smaller(bytes.length, result.length)}% smaller, ${quality})`;
  return { text, original: bytes.length, written: result.length, ...(kept && { kept }) };
}

/**
 * Why the image at `path` is never shrunk in place, as its line says it, or undefined: it is in a
 * default cache folder or in its own package's. find and globs reach into node_modules: a kept original
 * shrunk in place would be its own copy, and gone with the image it was kept for, and nothing else in a
 * cache folder is anyone's image either. The lines that offer that shrink ask too (convert.js inPlace()),
 * and --check and --review leave such files out (measure.js).
 */
export function cached(path) {
  const disk = physical(resolve(path));
  const folder = [localCache(disk), physical(home(path))].find((dir) => dir !== undefined && inside(dir, disk));
  if (folder === undefined) return undefined;
  return inside(join(folder, "originals"), disk) ? KEPT : "in slimdeer's cache folder";
}

/** What cached() says of a kept original. */
export const KEPT = "a copy of an original this command kept";

/**
 * The local cache folder of the package the image at `path` is in, found as the lint finds it: never a
 * cacheDir or --cache-dir, which teams commit.
 */
function home(path) {
  return cacheDir(projectRoot(dirname(resolve(path)), process.cwd()));
}

/**
 * Copies `bytes`, the ones shrink() compressed and is about to replace, to <dir>/<first 16 hex digits
 * of their SHA-256>/<name>, whole, unless they have the SHA-256 `committed` or that copy holds them
 * already: its path, or undefined. Throws, so the image stays as it is, when it can't.
 */
function keepOriginal(bytes, name, dir, committed) {
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (hash === committed) return undefined;
  const path = join(dir, hash.slice(0, 16), name);
  try {
    if (readFileSync(path).equals(bytes)) return path;
  } catch {
    // not kept yet
  }
  try {
    makeDir(dirname(path));
    // on disk before the image is replaced: a crash right after would otherwise leave the shrunk image
    // and a copy whose bytes never reached the disk
    save(path, bytes, true);
  } catch (error) {
    // EEXIST or ENOTDIR: a file where the folder, or one it is in, would go
    const why = error.code === "EEXIST" || error.code === "ENOTDIR" ? "a file is in the way" : plain(error);
    throw new Error(`can't keep a copy of the original in ${pathFrom(process.cwd(), dir)} (${why}), so it's left as is`);
  }
  return path;
}

/** An error as one line a person can act on. */
export function plain(error) {
  if (error?.code === "ENOENT") return "no such file or folder";
  if (error?.code === "EACCES" || error?.code === "EPERM") return "permission denied";
  if (error?.code === "EISDIR") return "a folder, not an image";
  return String(error?.message ?? error);
}

/**
 * Writes a whole new file or nothing: the image is often written over itself. `durable`, it returns
 * once the file and its name are on disk.
 */
export function save(path, bytes, durable = false) {
  writable(path);
  // unique per writer: the pool's engines share the process, and one image may come twice
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  try {
    if (durable) {
      const fd = openSync(tmp, "w");
      try {
        writeFileSync(fd, bytes);
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
    } else writeFileSync(tmp, bytes);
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

/** Whether `path` is inside the folder `dir`. */
function inside(dir, path) {
  const rest = relative(dir, path);
  return rest !== "" && rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}
