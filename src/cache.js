// Results by content: slimdeer writes the same bytes for the same input everywhere, so an image's
// saving only changes when its bytes, the engine or the target do. One small JSON file per entry,
// so parallel lint threads and batch workers never write the same file twice over.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deep, dimensions, kind, separateScans, unended } from "./images.js";
import { holdsDiagram, losesProfile, marked } from "./marker.js";

const keys = new Map(); // image path -> file metadata and content key, so images aren't re-read on every keystroke

// Which engine output the entries describe: the first 16 hex digits of the SHA-256 of the build whose
// PNG and JPEG bytes they were measured from. 0.1.0 to 0.5.0 shipped that build; 0.6.0's engine
// (slimdeer 0.3.1) writes the same PNG and JPEG bytes, so those results carry over. Conversions
// (convertKey) name it too. An engine that writes any other PNG, JPEG, WebP or AVIF file needs the
// new wasm's first 16 hex digits here and in engine/provenance.json, and every image is then measured
// again: test/engine-output.test.js checks a sample, and engine/README.md says how to compare more.
export const ENGINE = "ad2351d25459d45c";

export function cacheDir(cwd) {
  return join(cwd, "node_modules", ".cache", "slimdeer");
}

const IGNORED = new Set(); // the default cache folders given a .gitignore by this process
const GITIGNORE = "# oxlint-plugin-slimdeer's local cache, review page and kept originals, which stay out of git\n*\n";

/**
 * Makes the folder `dir`. When it is a package's default cache folder (cacheDir()) or inside one, that
 * cache folder also gets a .gitignore that ignores all of it, unless it has one, so git status doesn't
 * list node_modules/ in a repository that doesn't ignore it (a project without package.json running
 * npx). A folder a team may commit (cacheDir, --cache-dir) gets none.
 */
export function makeDir(dir) {
  const made = mkdirSync(dir, { recursive: true });
  const top = localCache(dir);
  if (top === undefined) return;
  // once a process, unless that folder was just made again (node_modules deleted under an editor)
  if (IGNORED.has(top) && (made === undefined || made.length > top.length)) return;
  IGNORED.add(top);
  try {
    writeFileSync(join(top, ".gitignore"), GITIGNORE, { flag: "wx" });
  } catch {
    // one there already stays as it is; a folder that can't take it fails the write that follows
  }
}

/** The default cache folder (cacheDir()) that `path` is, or is in, or undefined: the innermost, if it's in several. */
export function localCache(path) {
  return /^(.*[/\\]node_modules[/\\]\.cache[/\\]slimdeer)(?:[/\\]|$)/.exec(resolve(path))?.[1];
}

// What an entry holds: a change measures everything again, but what batch.js carries over. 2 added
// the score; 3 skips grayscale PNGs with a color profile, and counts the eXIf a turned PNG now keeps;
// 4 counts the sRGB, gAMA, cHRM and pHYs chunks a PNG now keeps (marker.js keepMetadata()), so
// results under 3 carry over for every other image. WebP and AVIF copies are as they were under 3.
// 5 is the format of the images whose results 0.7.0 got otherwise (changed()): its results stand for
// every other image, so nothing has to carry them over.
const FORMAT = 4;
const CHANGED_FORMAT = 5;
const COPY_FORMAT = 3;

// The lowest quality the automatic target settles for: below it the warning would say "visibly
// different" (looks() in text.js), so engine.js compresses such an image again at FLOOR. The
// automatic target's key names it, so changing it measures those results again.
export const FLOOR = 70;

/** The cache key of an image's bytes for a given target (undefined: automatic quality, at least FLOOR). */
export function key(bytes, target) {
  return hash(bytes, target ?? `auto${FLOOR}`, changed(bytes) ? CHANGED_FORMAT : FORMAT);
}

/**
 * Whether what 0.7.0 and earlier measured for an image no longer holds: a shrink now keeps a PNG's
 * diagram and more JPEGs' color profile (marker.js), is never exact for a PNG with 16 bits a channel,
 * and turns down a JPEG cut short, which has no end marker (engine.js), or one it misreads (images.js).
 */
export function changed(bytes) {
  return holdsDiagram(bytes) || losesProfile(bytes) || deep(bytes) || unended(bytes) || separateScans(bytes);
}

/** The key 0.6.0 to 0.6.9 gave an image's bytes at `target`, under FORMAT 3: batch.js carries over what 4 doesn't change. */
export function earlierKey(bytes, target) {
  return hash(bytes, target ?? `auto${FLOOR}`, 3);
}

/** The key 0.5.0 gave an image's bytes at the automatic target, before FLOOR: batch.js carries over what FLOOR doesn't change. */
export function legacyKey(bytes) {
  return hash(bytes, "auto", 3);
}

/** The cache key of an image's bytes as WebP or AVIF (`format`) at `target`, a resolved score. */
export function convertKey(bytes, target, format) {
  return createHash("sha256").update(bytes).update(`\0${ENGINE}\0${target}\0${COPY_FORMAT}\0${format}`).digest("hex");
}

function hash(bytes, target, format) {
  return createHash("sha256").update(bytes).update(`\0${ENGINE}\0${target}\0${format}`).digest("hex");
}

/** Whether a result is a saving that would look visibly different: under FLOOR as people see the score, rounded. */
export function belowFloor({ outcome, score }) {
  return outcome === "hit" && Math.round(score) < FLOOR;
}

// This process, which a failure entry names (batch.js): its pid, and when it started, as a container
// gives the next run the same pid. Its threads share both.
export const RUN = `${process.pid}@${Math.round(performance.timeOrigin)}`;

/**
 * The entry for the cache key `k` in `dir`, as entryKind() tells them apart, or null if not cached yet.
 * slimdeer failing on an image, but for a known bug of its engine (known.js), counts for the run that
 * saw it alone: it may be that machine's or that moment's (out of memory), and the next run tries the
 * image again.
 */
export function read(dir, k, expected) {
  let entry;
  try {
    entry = JSON.parse(readFileSync(join(dir, `${k}.json`), "utf8"));
  } catch {
    return null;
  }
  if (!usable(entry, expected)) {
    expected?.invalid?.(dir);
    return null;
  }
  // Failures other than known engine bugs expire after one run.
  if (entry.failed && !entry.known && entry.run !== RUN) return null;
  delete entry.ms; // 0.5.0's machine-specific timing
  return entry;
}

/** A parseable file is not necessarily a measurement. Failed entries can lack a source length. */
function usable(entry, expected) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
  const { format, original, outcome, failed, skipped, known, target } = entry;
  if (format !== undefined && format !== "webp" && format !== "avif") return false;
  if (expected && format !== expected.format) return false;
  if (failed !== undefined && failed !== true) return false;
  if (known !== undefined && (!failed || !["flat", "fade"].includes(known))) return false;
  if (skipped !== undefined || failed) {
    if (typeof skipped !== "string" || !skipped.trim() || outcome !== undefined) return false;
    if (entry.compressed !== undefined || entry.score !== undefined || target !== undefined) return false;
    if (failed && original === undefined) return true;
    return Number.isSafeInteger(original) && original >= 0 && (!expected || original === expected.original);
  }
  if (!valid(entry, expected?.original ?? original)) return false;
  if (!format) return target === undefined;
  // The conversion key uses the requested quality, while the codec reports it to two decimals.
  return (outcome === "hit" || outcome === "miss") && Number.isFinite(target) && target >= 0 && target <= 100 &&
    (expected?.target === undefined || (Math.abs(target - expected.target) <= 0.005001 &&
      (outcome === "hit") === (entry.score >= expected.target)));
}

/** The first valid entry in these folders that matches the input and conversion, if any. */
export function readFirst(k, expected, ...dirs) {
  for (const dir of new Set(dirs)) {
    const entry = read(dir, k, expected);
    if (entry) return entry;
  }
  return null;
}

/**
 * What a cache entry is, or null for none:
 * - "measured": { original, compressed, outcome, score }, compressed counting the mark the command adds
 *   and what it keeps (marker.js keepMetadata());
 * - "output": { original, outcome: "output" }, bytes the command writes, which need no measuring;
 * - "skipped": { original, skipped }, an image slimdeer turns down, `skipped` saying why;
 * - "failed": { skipped, failed: true }, slimdeer failing on it, in its words, with `known` if that is
 *   a known bug of its engine (known.js), else the `run` it counts for (RUN, read()).
 */
export function entryKind(entry) {
  if (!entry) return null;
  if (entry.failed) return "failed";
  if (entry.skipped) return "skipped";
  return entry.outcome === "output" ? "output" : "measured";
}

/** Whether `entry` is a measurement as write() stores one, of an image of `original` bytes: one edited by hand may not be. */
export function valid(entry, original) {
  if (!Number.isSafeInteger(original) || original <= 0 || entry.original !== original) return false;
  if (entry.outcome === "output") return !entry.format && entry.compressed === undefined && entry.score === undefined;
  return ["hit", "miss", "exact", "lossless", "original"].includes(entry.outcome) &&
    (entry.outcome !== "hit" || entry.score >= 0) &&
    Number.isSafeInteger(entry.compressed) && entry.compressed > 0 && Number.isFinite(entry.score) && entry.score <= 100;
}

/**
 * Whether the quality floor turned an image down at the automatic target (engine.js): the best it
 * found looks visibly different. With `thresholds`, only one whose best would otherwise be reported,
 * the floor alone keeping it from a warning: what --check names, and the lint counts as it measures.
 */
export function floored(entry, target, thresholds) {
  if (target !== undefined || entry?.outcome !== "miss" || Math.round(entry.score) >= FLOOR) return false;
  return !thresholds || reportable({ ...entry, outcome: "hit" }, thresholds);
}

/** Whether an outcome is a file slimdeer would write: one that reached the target, or kept every pixel. */
export function saves(outcome) {
  return outcome === "hit" || outcome === "exact" || outcome === "lossless";
}

/** The score to give for a result: 100 when it kept every pixel, as the engine gives that of the lossy file it tried. */
export function scoreOf({ outcome, score }) {
  return outcome === "exact" || outcome === "lossless" ? 100 : score;
}

/** Whether an entry is a saving the rule reports: smaller at the target, by both thresholds. */
export function reportable(entry, { minSavedBytes, minSavedPercent }) {
  if (entryKind(entry) !== "measured" || !saves(entry.outcome)) return false;
  const saved = entry.original - entry.compressed;
  return saved > 0 && saved >= minSavedBytes && (100 * saved) / entry.original >= minSavedPercent;
}

/** An image's size, the cache key of its current bytes, whether the command wrote it and its frame count; null if it can't be read. */
export function fileKey(file, target) {
  try {
    const { size, mtimeMs, ctimeMs, dev, ino } = statSync(file);
    const memo = keys.get(file);
    // Copy tools can preserve mtime; an atomic replacement can also keep the same size.
    if (memo && memo.size === size && memo.mtimeMs === mtimeMs && memo.ctimeMs === ctimeMs && memo.dev === dev && memo.ino === ino && memo.target === target) return memo;
    const bytes = readFileSync(file);
    const frames = kind(bytes) === "png" ? dimensions(bytes, "png")[2] : 1;
    const image = { size, mtimeMs, ctimeMs, dev, ino, target, key: key(bytes, target), marked: marked(bytes), frames };
    keys.set(file, image);
    return image;
  } catch {
    return null;
  }
}

export function write(dir, k, entry) {
  // A review digest belongs to the local preview. Never copy it into a shared measurement cache.
  if (entry.previewHash && !localCache(dir)) {
    entry = { ...entry };
    delete entry.previewHash;
  }
  makeDir(dir);
  // written whole and renamed, so a reader never sees half an entry; formatted the way Prettier
  // would, so a committed cache folder passes `prettier --check`
  const path = join(dir, `${k}.json`);
  const tmp = join(dir, `${k}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`);
  writeFileSync(tmp, `${JSON.stringify(entry, null, 2)}\n`);
  try {
    renameSync(tmp, path);
  } catch (error) {
    // Windows won't replace a file another writer is replacing at that moment (packages sharing a
    // cache folder, say); an entry is named by its content, so that writer's is as good
    rmSync(tmp, { force: true });
    if (!existsSync(path)) throw error;
  }
}
