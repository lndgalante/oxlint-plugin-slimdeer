// The review's previews (review.js): each the very file the command would write, in the review folder
// of the project the command runs in, named by the cache key of what it shows, so a shrink or a copy
// written after a review takes its bytes instead of compressing again (shrink.js, convert.js).
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { cacheDir } from "./cache.js";
import { physical } from "./paths.js";

const EXTENSIONS = { png: ".png", jpeg: ".jpg", webp: ".webp", avif: ".avif" };

/** The review folder of the project at `root`: in its local cache folder, never a --cache-dir, which a team may commit. */
export function reviewFolder(root) {
  return join(cacheDir(root), "review");
}

/** A preview's file name: the cache key `k` of what it shows, with the extension of its `type` ("png", "jpeg", "webp", "avif"). */
export function previewName(k, type) {
  return `${k}${EXTENSIONS[type]}`;
}

/**
 * The bytes of the preview named `name` in the review folder of one of the cache `folders`, the first
 * that holds a file of its own (not a link) of `size` bytes that `fits(bytes)`, other than `output`,
 * the file about to be written; else null.
 */
export function findPreview(folders, name, size, fits, output) {
  const out = physical(output);
  for (const folder of folders) {
    const file = join(folder, "review", name);
    if (physical(file) === out) continue;
    try {
      const stat = lstatSync(file);
      if (stat.isSymbolicLink() || !stat.isFile() || stat.size !== size) continue;
      const bytes = readFileSync(file);
      if (bytes.length === size && fits(bytes)) return bytes;
    } catch {
      // missing or unreadable: try the next folder
    }
  }
  return null;
}
