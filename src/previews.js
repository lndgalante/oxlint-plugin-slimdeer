// The review's previews (review.js): each the very file the command would write, in the review folder
// of the project the command runs in, named by the cache key of what it shows, so a shrink or a copy
// written after a review takes its bytes instead of compressing again (shrink.js, convert.js). A lint
// and --check keep what they compress for images worth listing the same way, in a folder beside it, for
// the review or the shrink they tell the reader to run.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { cacheDir, key, read } from "./cache.js";
import { kind } from "./images.js";
import { marked } from "./marker.js";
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

// What the previews a lint or --check keeps may weigh in each package, a few hundred screenshots'
// worth. The tests lower it with SLIMDEER_PREVIEW_BYTES.
const ROOM = Number(process.env.SLIMDEER_PREVIEW_BYTES) || 100e6;

/**
 * Where a lint or --check keeps previews, in the local cache folder `local`, or undefined where it
 * keeps none: in CI, where no one runs the next command, and where a link leads to that folder.
 */
export function keptPreviews(local) {
  if (!["", "0", "false", undefined].includes(process.env.CI)) return undefined;
  const folder = join(local, "previews");
  return firstLink(resolve(local, "../../.."), folder) ? undefined : folder;
}

/** Deletes the oldest previews in `folder` (keptPreviews()) beyond what they may weigh. */
export function prune(folder) {
  try {
    const files = readdirSync(folder).filter(ours).map((name) => {
      const { size, mtimeMs } = statSync(join(folder, name));
      return { name, size, mtimeMs };
    });
    let total = 0;
    for (const { name, size } of files.sort((a, b) => b.mtimeMs - a.mtimeMs)) {
      total += size;
      if (total > ROOM) rmSync(join(folder, name), { force: true });
    }
  } catch {
    // none kept, or another run is changing them: the next one looks again
  }
}

const added = new Map(); // folder (keptPreviews()) -> bytes written there since it was last pruned

/** Counts `bytes` a running batch wrote in `folder`, pruning it each time they reach a tenth of its room. */
export function wrote(folder, bytes) {
  const total = (added.get(folder) ?? 0) + bytes;
  added.set(folder, total < ROOM / 10 ? total : 0);
  if (total >= ROOM / 10) prune(folder);
}

/** Deletes the preview of `k` that a lint or --check kept in the local cache folders `locals`, once it's used. */
export function dropPreview(locals, k, type) {
  for (const local of locals) {
    const folder = keptPreviews(local);
    try {
      if (folder) rmSync(join(folder, previewName(k, type)), { force: true });
    } catch {
      // left for prune()
    }
  }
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

/** Hash the final file including preserved metadata and the mark. The input key alone cannot verify it. */
export function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A local preview must still match the bytes the engine rendered. Old measurements have no digest. */
export function readPreview(file, size, expected) {
  if (!expected) return null;
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size !== size) return null;
    const bytes = readFileSync(file);
    if (bytes.length === size && digest(bytes) === expected) return bytes;
  } catch {
    // Missing or unreadable: render it again.
  }
  return null;
}

/** Look up the digest beside each review, including one made at a workspace root, and what a lint or --check kept. */
export function findPreview(folders, k, type, size, output) {
  const out = physical(output);
  for (const folder of folders) {
    const previewHash = read(folder, k)?.previewHash;
    for (const place of ["review", "previews"]) {
      const file = join(folder, place, previewName(k, type));
      if (physical(file) === out) continue;
      const bytes = readPreview(file, size, previewHash);
      if (bytes) return bytes;
    }
  }
  return null;
}

// A copied command carries one fingerprint per path. Bind both the path shown and where it
// resolves, so even identical copies and retargeted links can't silently trade places.
// A conversion's preview has its own key (the resolved quality can differ from the CLI target).
function proof(file, location, ownKey, format, k, previewHash) {
  const id = digest(JSON.stringify([resolve(file), location, ownKey, format, k, previewHash])).slice(0, 32);
  return format ? `${k}-${id}` : id;
}

export function reviewProofs(files, ownKey, format, k, previewHash, locations) {
  return files.map((file, i) => proof(file, locations?.[i] ?? physical(resolve(file)), ownKey, format, k, previewHash));
}

/** Check the entire copied selection before scheduling writes. Each worker also checks its input and output. */
export function verifyReview(inputs, { reviewed, target, format }) {
  const ids = reviewed.split(".");
  if (inputs.length !== ids.length) throw new Error("selection changed since review; copy the command again");
  const root = projectRoot(process.cwd(), process.cwd());
  const folder = reviewFolder(root);
  const result = new Map();
  for (const [i, input] of inputs.entries()) {
    try {
      const id = ids[i];
      if (!(format ? /^[a-f0-9]{64}-[a-f0-9]{32}$/ : /^[a-f0-9]{32}$/).test(id)) throw new Error();
      const location = physical(resolve(input));
      if (!statSync(location).isFile()) throw new Error();
      const bytes = readFileSync(location);
      const ownKey = key(bytes, target);
      if (!format && marked(bytes) && shrunkAlready(folder, input, location, digest(bytes), id)) {
        // its line says so, and nothing is written (shrink.js)
        result.set(input, { key: ownKey, target, physical: location });
        continue;
      }
      const k = format ? id.slice(0, 64) : ownKey;
      const preview = join(folder, previewName(k, format ?? kind(bytes)));
      const stat = lstatSync(preview);
      if (!stat.isFile() || stat.size >= bytes.length || firstLink(root, preview)) throw new Error();
      const previewHash = digest(readFileSync(preview));
      if (proof(input, location, ownKey, format, k, previewHash) !== id) throw new Error();
      result.set(input, { key: ownKey, target, previewHash, physical: location });
    } catch {
      throw new Error(`${input}: changed since review or preview unavailable; run --review again`);
    }
  }
  return result;
}

/**
 * Whether an earlier run of the copied command wrote the file at `location`: its bytes, by their
 * `previewHash`, are the preview that `id` stands for. The original is gone, so its key comes from the
 * preview's name.
 */
function shrunkAlready(folder, input, location, previewHash, id) {
  return readdirSync(folder).some((name) => {
    const k = name.slice(0, 64);
    return proof(input, location, k, undefined, k, previewHash) === id;
  });
}

/** The key is always taken at the initial review target, even after a quality change. */
export function assertReviewed(bytes, reviewed, file) {
  if (reviewed && ((reviewed.physical && physical(resolve(file)) !== reviewed.physical) || key(bytes, reviewed.target) !== reviewed.key)) throw new Error("changed since review; run --review again");
}

/** A live Apply must also match the actual render seen on this card, even after regeneration. */
export function assertPreview(bytes, reviewed) {
  if (reviewed && digest(bytes) !== reviewed.previewHash) throw new Error("output differs from preview; run --review again");
}
