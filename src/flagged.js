// The list a lint leaves of the images it flagged (summary.js), in the cache folder of the folder it
// ran in: what --flagged shrinks and --review --flagged shows, each image at the target the lint
// measured it at, so nobody copies paths from warnings one by one.
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { cacheDir, fileKey, makeDir } from "./cache.js";
import { physical, within } from "./paths.js";
import { pathFrom } from "./text.js";

/** The list a lint run from `cwd` leaves for --flagged. */
export function flaggedList(cwd) {
  return join(cacheDir(cwd), "flagged.json");
}

/**
 * The images the last lint run from `cwd` flagged, as [{ file, target, key, cacheDir, changed }] with
 * absolute paths (`cacheDir` only when the lint measured into another folder than the image's own
 * package's local one: its settings name one, or another package's code names the image; `changed`
 * only when the image changed since); null if no lint here left a usable list.
 */
export function readFlagged(cwd) {
  try {
    const list = JSON.parse(readFileSync(flaggedList(cwd), "utf8"));
    const here = physical(cwd);
    // node_modules/.cache travels with a copied project, and worktrees that link one node_modules
    // share it: a list another folder's lint left would have --flagged rewrite that folder's images.
    // A list from before 0.6.0 doesn't say where its lint ran, so it's never used.
    if (typeof list?.cwd !== "string" || !samePath(list.cwd, here) || !Array.isArray(list.images)) return null;
    const usable = (path) => typeof path === "string" && path !== "" && !path.includes("\0");
    if (!list.images.every((entry) =>
      entry && usable(entry.file) && (entry.cacheDir === undefined || usable(entry.cacheDir)) &&
      (entry.key === undefined || (typeof entry.key === "string" && /^[0-9a-f]{64}$/.test(entry.key))) &&
      (entry.target === undefined || (typeof entry.target === "number" && Number.isFinite(entry.target) && entry.target >= 0 && entry.target <= 100)),
    )) return null;
    // Paths from the folder the lint ran in, which may lead out of it ("../shared/logo.png"): the lint
    // here named those images, and its warnings showed them that way. Joined to the folder as
    // realpathSync spells it, links resolved but Windows short names (RUNNER~1) kept, so a path shown
    // from the folder as the shell spells it stays short.
    const base = realpathSync(cwd);
    return list.images.map(({ file, target, key, cacheDir }) => ({
      file: resolve(base, file),
      ...(target === undefined ? {} : { target }),
      ...(key === undefined ? {} : { key }),
      ...(cacheDir === undefined ? {} : { cacheDir: resolve(base, cacheDir) }),
      // The lint flagged the bytes it measured. Others there since (a branch switch, a new export,
      // another tool's pass) may be bytes it would leave alone: excluded, kept, or saving too little.
      ...(key === undefined || !changed(resolve(base, file), key, target) ? {} : { changed: true }),
    }));
  } catch {
    return null;
  }
}

/**
 * Whether `file` holds other bytes than those with the cache key `k` at `target`, and not ones
 * the command wrote (it leaves those as they are); one it can't read is said so when shrunk.
 */
function changed(file, k, target) {
  const image = fileKey(file, target);
  return image !== null && !image.marked && image.key !== k;
}

/**
 * Leaves the list of `images` ([path, { target, key, cacheDir }]) for a lint run from `cwd`, making
 * the cache folder it goes into only when `make`. Says nothing if it can't: without the list,
 * --flagged has nothing to read, and the lint's table still tells.
 */
export function writeFlagged(cwd, images, make) {
  const list = flaggedList(cwd);
  if (!make && !existsSync(dirname(list))) return;
  try {
    makeDir(dirname(list));
    writeFileSync(list, JSON.stringify(listing(cwd, images)));
  } catch {
    // as said
  }
}

/** The list --flagged reads: the folder the lint ran in, as the filesystem spells it, and each image from there. */
function listing(cwd, images) {
  const here = physical(cwd);
  const from = (file) => {
    const spelled = pathFrom(cwd, file);
    // below the folder, as its warning showed it (a linked public/brand stays public/brand)
    if (within(cwd, file)) return spelled;
    // out of it, from both ends as the filesystem spells them, so a link at cwd can't send ../ astray
    try {
      return pathFrom(here, realpathSync.native(file));
    } catch {
      // gone since it was measured
      return spelled;
    }
  };
  return {
    cwd: here,
    // with the key of the bytes measured, and the folder the lint measured each into, if not its
    // package's local one, where --review --flagged reads it
    images: images.map(([file, { target, key, cacheDir }]) => ({ file: from(file), target, key, cacheDir: cacheDir === undefined ? undefined : from(cacheDir) || "." })),
  };
}

/** Whether two physical paths are one folder: Windows doesn't tell letter case apart, drive letters included. */
function samePath(a, b) {
  return a === b || (process.platform === "win32" && a.toLowerCase() === b.toLowerCase());
}
