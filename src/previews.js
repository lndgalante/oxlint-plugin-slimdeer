// The review's previews (review.js): each the very file the command would write, in the review folder
// of the project the command runs in, named by the cache key of what it shows, so a shrink or a copy
// written after a review takes its bytes instead of compressing again (shrink.js, convert.js).
import { lstatSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { cacheDir } from "./cache.js";
import { physical, within } from "./paths.js";
import { projectRoot } from "./project.js";

const EXTENSIONS = { png: ".png", jpeg: ".jpg", webp: ".webp", avif: ".avif" };
// What a review writes in its folder, and so all it ever deletes there: the page, each preview by its
// cache key, the original of an image shrunk from the served page by its SHA-256 (review-server.js),
// and the temporary files those are written through (the page's own, save()'s in shrink.js)
const OURS = /^(?:index\.html(?:\.\d+\.tmp)?|(?:before-)?[0-9a-f]{64}\.(?:png|jpg|webp|avif)|\.(?:before-)?[0-9a-f]{64}\.(?:png|jpg|webp|avif)\.\d+\.[0-9a-z]*\.tmp)$/;

/** The review folder of the project at `root`: in its local cache folder, never a --cache-dir, which a team may commit. */
export function reviewFolder(root) {
  return join(cacheDir(root), "review");
}

/** Whether a file named `name` in the review folder is one a review writes, which it may delete. */
export function ours(name) {
  return OURS.test(name);
}

/**
 * The first link on the way from the folder `root` down to `path`, `path` included, or undefined. A
 * part that isn't there yet ends the walk: what mkdir makes there is a folder. lstat calls a Windows
 * junction a link too.
 */
export function firstLink(root, path) {
  const rest = relative(root, path);
  if (rest === "" || !within(root, path)) return undefined;
  let at = root;
  for (const part of rest.split(sep)) {
    at = join(at, part);
    try {
      if (lstatSync(at).isSymbolicLink()) return at;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The project folder an image at `file` belongs to for a review that runs in the project at `root`:
 * that project, or for an image given from outside it, the image's own (its nearest package.json, else
 * its folder).
 */
export function homeOf(file, root) {
  const path = resolve(file);
  if (within(root, path)) return root;
  return projectRoot(dirname(path), dirname(path));
}

/**
 * How the image at `file` is linked, for the review that runs in the project at `root`: null when no
 * part of its path is a link; else { outside }, whether the file the link leads to is outside the
 * image's project (homeOf()), as the disk sees both.
 */
export function linked(file, root) {
  const home = homeOf(file, root);
  if (firstLink(home, resolve(file)) === undefined) return null;
  return { outside: !within(physical(home), physical(resolve(file))) };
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
