// A project as the rule and the command take it: the folder of the nearest package.json, what that
// package.json depends on, and the project's own files, read again when they change, as an editor's
// language server runs for hours.
import { readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { EXTENSIONS } from "./images.js";
import { inside } from "./paths.js";

const nearestProject = projectFolders(packageKind);
const reads = new Map(); // project file -> { mtimeMs, value }
const names = new WeakMap(); // a package.json read -> the names it depends on
// Next.js serves these from app/ by file name alone
const NEXT_METADATA = /^(?:src[\\/])?app[\\/](?:.+[\\/])?(?:opengraph-image|twitter-image|icon|apple-icon)\d*\.(?:png|jpe?g)$/i;
// the fields of a package.json that only says how the files in its folder load, like {"type": "commonjs"}
const LOADING = new Set(["type", "sideEffects"]);

/**
 * The nearest directory with a package.json, from `dir` up; `fallback` if none has one. One that only
 * says how the files in its folder load ({"type": "commonjs"} in src/legacy) is no project of its own,
 * unless no folder above it has a package.json.
 */
export function projectRoot(dir, fallback) {
  return nearestProject(dir) ?? fallback;
}

/** Whether `dir` is a project's own folder, as projectRoot() finds them. */
export function ownProject(dir) {
  return nearestProject(dir) === dir;
}

/** Give each Git snapshot its own package boundaries and memoized parent lookups. */
export function projectFolders(kindOf) {
  const roots = new Map();
  return function nearest(dir) {
    if (!roots.has(dir)) {
      const parent = dirname(dir);
      const kind = kindOf(dir);
      if (kind === "project") roots.set(dir, dir);
      else roots.set(dir, (parent === dir ? null : nearest(parent)) ?? (kind ? dir : null));
    }
    return roots.get(dir);
  };
}

/** "project" for a folder with a package.json, "loading" for one whose package.json only says how its files load, else null. */
function packageKind(dir) {
  try {
    if (!statSync(join(dir, "package.json")).isFile()) return null;
  } catch {
    // A folder without a readable package.json belongs to its parent's project.
    return null;
  }
  return manifestKind(manifest(dir));
}

export function manifestKind(pkg) {
  const fields = Object.keys(pkg ?? {});
  return fields.length > 0 && fields.every((field) => LOADING.has(field)) ? "loading" : "project";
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
  return readProject(join(root, "package.json"), parseManifest);
}

export function parseManifest(text) {
  try {
    return object(JSON.parse(text));
  } catch {
    return null;
  }
}

/**
 * The package manager a project pins in `devEngines` where npm then refuses to run npx in `dir`
 * (EBADDEVENGINES), as in one `pnpm init` made; else null. npm goes by the nearest package.json, or the
 * one above it that has the workspaces.
 */
export function pinnedManager(dir) {
  let pkg = null;
  for (let folder = dir; ; folder = dirname(folder)) {
    const here = manifest(folder);
    if (here && (!pkg || here.workspaces !== undefined)) pkg = here;
    if (pkg?.workspaces !== undefined || dirname(folder) === folder) break;
  }
  const pinned = [pkg?.devEngines?.packageManager ?? []].flat();
  // npm takes any of several, and does what the last says when it is none of them
  if (pinned.some((manager) => manager?.name === "npm") || ["warn", "ignore"].includes(pinned.at(-1)?.onFail)) return null;
  return pinned[0]?.name ?? null;
}

/**
 * The names the project at `root` depends on, in dependencies or devDependencies: what its build and
 * its code use. Empty for a folder without a package.json (the linter's own folder stands in for one).
 */
export function dependencies(root) {
  return dependencyNames(manifest(root));
}

export function dependencyNames(pkg) {
  if (!pkg) return new Set();
  if (!names.has(pkg)) names.set(pkg, new Set(["dependencies", "devDependencies"].flatMap((field) => Object.keys(object(pkg[field]) ?? {}))));
  return names.get(pkg);
}

/** A Next.js app/ metadata image (opengraph-image.png, icon.png), in a project that depends on next. */
export function nextMetadata(file, root, depends = dependencies) {
  return NEXT_METADATA.test(relative(root, file)) && depends(root).has("next");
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

/**
 * Node.js `package.json#imports` subpath aliases (`#assets/*` -> `src/assets/`, `#logo.png` -> `public/logo.png`)
 * relative to `root`, or null if none are defined.
 */
export function packageImports(root, exact = new Set()) {
  const imports = object(manifest(root)?.imports);
  if (!imports) return null;
  const collectTargets = (entry) => {
    if (typeof entry === "string") return [entry];
    if (Array.isArray(entry)) return entry.flatMap(collectTargets);
    if (object(entry)) return Object.values(entry).flatMap(collectTargets);
    return [];
  };
  const aliases = {};
  for (const [pattern, raw] of Object.entries(imports)) {
    if (!pattern.startsWith("#")) continue;
    const wildcard = pattern.endsWith("*");
    if (!wildcard && pattern.includes("*")) continue;
    const prefix = wildcard ? pattern.slice(0, -1) : pattern;
    const choices = [...new Set(collectTargets(raw))];
    // Do not infer an extension from only one branch of a conditional import.
    if (!wildcard && !EXTENSIONS.includes(extname(prefix).toLowerCase()) && choices.length !== 1) continue;
    const targets = choices
      .filter((target) => typeof target === "string" && target.startsWith("./") && (wildcard ? target.endsWith("*") && !target.slice(0, -1).includes("*") : !target.includes("*")))
      .map((target) => {
        const stripped = wildcard ? target.slice(0, -1) : target;
        const rel = relative(root, resolve(root, stripped)).split(sep).join("/");
        return wildcard ? (rel ? `${rel}/` : "") : rel;
      });
    if (!targets.length) continue;
    if (!wildcard) {
      // Only a local, unambiguous image target can supply a missing extension.
      if (targets.some((path) => !EXTENSIONS.includes(extname(path).toLowerCase()) || !inside(root, resolve(root, path)))) continue;
      exact.add(prefix);
    }
    aliases[prefix] = targets.length === 1 ? targets[0] : targets;
  }
  return Object.keys(aliases).length ? aliases : null;
}
