// A project as the rule and the command take it: the folder of the nearest package.json, what that
// package.json depends on, and the project's own files, read again when they change, as an editor's
// language server runs for hours.
import { readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";

const roots = new Map(); // `${dir}\0${fallback}` -> its project's folder
const reads = new Map(); // project file -> { mtimeMs, value }
const names = new WeakMap(); // a package.json read -> the names it depends on
// Next.js serves these from app/ by file name alone
const NEXT_METADATA = /^(?:src[\\/])?app[\\/](?:.+[\\/])?(?:opengraph-image|twitter-image|icon|apple-icon)\d*\.(?:png|jpe?g)$/i;

/** The nearest directory with a package.json, from `dir` up; `fallback` if none has one. */
export function projectRoot(dir, fallback) {
  const key = `${dir}\0${fallback}`;
  if (!roots.has(key)) {
    const parent = dirname(dir);
    let packageHere = false;
    try {
      packageHere = statSync(join(dir, "package.json")).isFile();
    } catch {
      // A folder without a readable package.json belongs to its parent's project.
    }
    roots.set(key, packageHere ? dir : parent === dir ? fallback : projectRoot(parent, fallback));
  }
  return roots.get(key);
}

/** What `parse` makes of a project file's text (null if there's none), read again when it changes. */
export function readProject(path, parse) {
  const mtimeMs = mtimeOf(path);
  const memo = reads.get(path);
  if (memo && memo.mtimeMs === mtimeMs) return memo.value;
  let text = null;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    // none, or unreadable: as if there were none
  }
  const value = parse(text);
  reads.set(path, { mtimeMs, value });
  return value;
}

/** The project's package.json as an object; null without one, or for one that isn't a JSON object. */
export function manifest(root) {
  return readProject(join(root, "package.json"), (text) => {
    try {
      return object(JSON.parse(text));
    } catch {
      return null;
    }
  });
}

/**
 * The names the project at `root` depends on, in dependencies or devDependencies: what its build and
 * its code use. Empty for a folder without a package.json (the linter's own folder stands in for one).
 */
export function dependencies(root) {
  const pkg = manifest(root);
  if (!pkg) return new Set();
  if (!names.has(pkg)) names.set(pkg, new Set(["dependencies", "devDependencies"].flatMap((field) => Object.keys(object(pkg[field]) ?? {}))));
  return names.get(pkg);
}

/** A Next.js app/ metadata image (opengraph-image.png, icon.png), in a project that depends on next. */
export function nextMetadata(file, root) {
  return NEXT_METADATA.test(relative(root, file)) && dependencies(root).has("next");
}

/** When `path` last changed, or -1 if it isn't there. */
export function mtimeOf(path) {
  try {
    return statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? -1;
  } catch {
    return -1;
  }
}

/** `value` if it is a plain object (not null, not an array), else null. */
export function object(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : null;
}
