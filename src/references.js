// Which image files a string in the linted code names: a path from the file, "/x" from a public dir,
// an alias, a linked package, each candidate of a srcSet, each url() of a style; with Metro, each variant it serves.
import { readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { physical, within } from "./paths.js";
import { manifest, mtimeOf, projectRoot } from "./project.js";
import { skipEntry } from "./scan.js";

const IMAGE = /\.(png|apng|jpe?g)$/i;
const REMOTE = /^[a-z][a-z0-9+.-]*:|^\/\//i;
// a CSS url() argument, quoted or not: background: url("/bg.png") center / cover
const URL_ARGUMENT = /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"'()]+))\s*\)/gi;
// an HTML srcSet descriptor: a width ("400w") or pixel density ("1.5x")
const DESCRIPTOR = /^(?:\d+w|(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?x)$/i;

/**
 * The image files a path in the linted file `from`, of the project at `root`, names, as find(path)
 * gives them, [] if none: as written, or else as a browser reads it ("/my%20photo.png"). "/x" is
 * looked for in `publicDirs` from the file's own folder up to the root's, nearest first, as an app's
 * public dir comes first in a workspace whose one package.json serves many apps (Nx); `aliases` are
 * path prefixes and the folders they stand for; with `metro`, a file comes with the variants Metro,
 * React Native's bundler, serves for it.
 */
export function finder(from, root, { publicDirs, aliases, exact, metro }) {
  let served; // the public dirs on disk, read on first use
  const servedDirs = () => (served ??= [...between(dirname(from), root), root].flatMap((folder) => publicDirs.map((name) => join(folder, name))).filter(isDirectory));
  const where = { from, root, servedDirs, aliases, exact, variants: metro ? metroVariants : null };
  return (path) => {
    const files = locate(path, where);
    return files.length || !path.includes("%") ? files : locate(decoded(path), where);
  };
}

/**
 * As finder(), for an import of another package in the workspace of the linted file `from`:
 * "@acme/assets/logo.png", where node_modules/@acme/assets is a link to packages/assets. None for a
 * package installed in node_modules, or linked from outside the workspace: its images aren't this
 * project's to shrink.
 */
export function linkedFinder(from) {
  return (path) => {
    if (/^[./#~]/.test(path)) return [];
    const folders = above(dirname(from));
    const holder = folders.find((folder) => isFile(join(folder, "node_modules", path)));
    if (!holder) return [];
    const real = physical(join(holder, "node_modules", path));
    if (real.split(sep).includes("node_modules")) return [];
    // nor what the package builds (dist/), as its next build overwrites it: the project scan skips it too
    const home = projectRoot(dirname(real), dirname(real));
    const skipped = (name, i, folders) => skipEntry(name, true, i === 0 || (i === 1 && folders[0] === "public"));
    if (relative(home, dirname(real)).split(sep).some(skipped)) return [];
    // spelled from the folder as the linter has it, which may be through a link itself
    const file = resolve(holder, relative(physical(holder), real));
    return folders.some((folder) => within(folder, file) && isWorkspace(folder)) ? [file] : [];
  };
}

/**
 * The image files a string in the code names, as [{ file, part }]: the string itself (part null),
 * else a srcSet's candidates, else a style's url()s, each with the text that names it. `find` gives
 * the files a path names (more than one for Metro's variants).
 */
export function imagesIn(text, find) {
  const trimmed = text.trim();
  const whole = strip(trimmed);
  // A whole path first, as file names can hold spaces and commas ("Screenshot … at 10.12.33.png"),
  // with its query or hash; but a srcSet whose first candidate has one goes on after it.
  const files = usable(whole) && !/[\s,]/.test(trimmed.slice(whole.length)) ? find(whole) : [];
  if (files.length) return files.map((file) => ({ file, part: null }));
  const candidates = srcSet(text).flatMap(({ part, offset }) => filesOf(part, find, offset));
  return candidates.length ? candidates : urlsIn(text, find);
}

/** A srcSet URL runs to the next ASCII whitespace. Commas inside it belong to the URL. */
function srcSet(text) {
  const parts = [];
  const urls = /[^,\t\n\f\r ][^\t\n\f\r ]*/g;
  for (let match; (match = urls.exec(text));) {
    let endURL = urls.lastIndex;
    while (text[endURL - 1] === ",") endURL--;
    const part = text.slice(match.index, endURL);
    parts.push({ part, offset: match.index });
    if (endURL < urls.lastIndex) continue;
    const comma = text.indexOf(",", urls.lastIndex);
    const end = comma < 0 ? text.length : comma;
    const descriptor = text.slice(urls.lastIndex, end).trim();
    if (descriptor && !DESCRIPTOR.test(descriptor)) return [];
    urls.lastIndex = end;
  }
  return parts;
}

/** The image files the CSS url()s in a text name, as imagesIn() gives them: background: url("/bg.png"). */
export function urlsIn(text, find) {
  return [...text.matchAll(URL_ARGUMENT)]
    .map((match) => match[1] ?? match[2] ?? match[3])
    .flatMap((part) => filesOf(part, find));
}

/** The image files one `part` of a text names, as imagesIn() gives them; none if it can't name a local image. */
function filesOf(part, find, offset) {
  const path = strip(part);
  return usable(path) ? find(path).map((file) => ({ file, part, offset })) : [];
}

/** A path without its query or hash; a leading # is a subpath import ("#assets/x.png"), not a hash. */
function strip(path) {
  const at = path.slice(1).search(/[?#]/) + 1;
  // text that goes on after a line break is no query
  return at === 0 || /[\n\r\u2028\u2029]/.test(path.slice(at)) ? path : path.slice(0, at);
}

/** Whether a path may name a local image: a PNG or JPEG name, with no scheme. */
function usable(path) {
  return IMAGE.test(path) && !REMOTE.test(path);
}

/**
 * The files a path in `from` names, or []: relative to the file; or "/x" in a public dir, the file's
 * own and those above it first (`servedDirs()`), then in the root itself; or through an alias. With
 * `variants`, a file comes with its variants on disk, and names them even when it doesn't exist itself.
 */
function locate(path, { from, root, servedDirs, aliases, exact, variants }) {
  const tries = [];
  if (path.startsWith("./") || path.startsWith("../")) tries.push(resolve(dirname(from), path));
  else if (path.startsWith("/")) tries.push(...servedDirs().map((dir) => join(dir, path)), join(root, path));
  else {
    const prefix = Object.keys(aliases).filter((prefix) => exact?.has(prefix) ? path === prefix : path.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
    if (prefix !== undefined) {
      // a folder from the root, or an absolute one, as an ESLint config may resolve it
      for (const target of [].concat(aliases[prefix])) tries.push(join(resolve(root, target), path.slice(prefix.length)));
    }
  }
  for (const file of tries) {
    const files = (variants ? [file, ...variants(file)] : [file]).filter(isFile);
    if (files.length) return files;
  }
  return [];
}

/** The folders from `dir` up to `root`, nearest first, without `root`; none if `dir` isn't inside it. */
export function between(dir, root) {
  const folders = above(dir);
  // -1 for a file linted from outside the project
  return folders.slice(0, Math.max(0, folders.indexOf(root)));
}

/** The folders from `dir` up to the filesystem's root, nearest first. */
function above(dir) {
  const parent = dirname(dir);
  return parent === dir ? [dir] : [dir, ...above(parent)];
}

/**
 * The files Metro, React Native's bundler, serves for an image besides the file itself, by scale and
 * platform: logo@2x.png, logo@3x.png, logo.ios.png, logo@2x.android.png for logo.png.
 */
function metroVariants(file) {
  const name = basename(file);
  return (metroGroups(dirname(file)).get(name) ?? []).filter((entry) => entry !== name).map((entry) => join(dirname(file), entry));
}

// a file name as Metro reads it: the name code requires, then a scale and a platform before its extension
const METRO_NAME = /^(.+?)(?:@\d+(?:\.\d+)?x)?(?:\.(?:ios|android|native|web))?(\.[^.]+)$/;
const listings = new Map(); // folder -> { mtimeMs, groups }

/**
 * A folder's files by the name code requires them by (logo.png for logo@2x.ios.png), sorted: read
 * once, and again when the folder changes, as an app names hundreds of images in one folder.
 */
function metroGroups(dir) {
  const mtimeMs = mtimeOf(dir);
  const memo = listings.get(dir);
  if (memo && memo.mtimeMs === mtimeMs) return memo.groups;
  const groups = new Map();
  let entries = [];
  try {
    entries = readdirSync(dir).sort();
  } catch {
    // no such folder: no variants
  }
  for (const entry of entries) {
    const match = METRO_NAME.exec(entry);
    if (!match) continue;
    const group = groups.get(match[1] + match[2]) ?? [];
    group.push(entry);
    groups.set(match[1] + match[2], group);
  }
  listings.set(dir, { mtimeMs, groups });
  return groups;
}

/** `path` with its %-escapes decoded, as a browser or server reads a URL; as it is if one is malformed. */
function decoded(path) {
  try {
    // keep encoded path separators (%2F, %5C) from turning into folders
    return path.replace(/(?:%(?!2f|5c)[0-9a-f]{2})+/gi, decodeURIComponent);
  } catch {
    return path;
  }
}

/** Whether `folder` is where npm, Yarn, Bun or pnpm keep a workspace's settings. */
function isWorkspace(folder) {
  return Boolean(manifest(folder)?.workspaces) || isFile(join(folder, "pnpm-workspace.yaml"));
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path) {
  try {
    // no exception for a folder that isn't there, as most files have no public dir beside them
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}
