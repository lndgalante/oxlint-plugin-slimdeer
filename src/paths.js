// Paths as the filesystem has them: a file's own spelling, and whether one path is in a folder.
import { realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

// macOS and Windows don't tell letter case apart in file names: there, Logo.png is logo.png
export const CASELESS = process.platform === "darwin" || process.platform === "win32";

/**
 * A path as the filesystem spells it (links resolved, its own letter case and Unicode form: code may
 * name Logo.png as logo.png where the filesystem doesn't tell them apart), or as given if it can't be read.
 */
export function physical(path) {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

/** Whether `path` is the folder `folder` or in it, at any depth. Both as spelled: neither is resolved on disk. */
export function within(folder, path) {
  const rest = relative(folder, path);
  return rest === "" || (rest !== ".." && !rest.startsWith(`..${sep}`) && !isAbsolute(rest));
}

/** Whether `path` is in the folder `folder`, at any depth, and not the folder itself. */
export function inside(folder, path) {
  return relative(folder, path) !== "" && within(folder, path);
}

/** `files` with each file once, where code spells it in another case or Unicode form than the disk (macOS, Windows). */
export function distinct(files) {
  const paths = new Set();
  return files.filter((file) => {
    const path = physical(file);
    if (paths.has(path)) return false;
    paths.add(path);
    return true;
  });
}
