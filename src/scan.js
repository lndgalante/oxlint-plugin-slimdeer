// Every PNG and JPEG in a project, to measure them all in one parallel batch on a run's first file
// (later references then find them cached), and the other files the summary searches for images no
// linted code names. Folders are skipped by name, not by reading .gitignore: dot folders,
// dependencies, build output, and test output such as visual-regression snapshots, which are images
// too but never shipped. A folder with its own package.json is another project (one that only says
// how its files load is not: project.js), with its own cache, and is left to it, unless the caller
// walks every project below a folder (--check).
import { lstatSync, readdirSync, realpathSync, statSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import { EXTENSIONS } from "./images.js";
import { CASELESS, physical } from "./paths.js";
import { ownProject } from "./project.js";

// skipped wherever they are: dependencies, and the test output test runners keep beside each test
const SKIP = new Set(["node_modules", "__snapshots__", "__screenshots__", "__image_snapshots__", "__fixtures__"]);
// Skipped only in a project's own folder, where tools write their output and third-party code, or in
// its public/, where Laravel and Symfony build into build/ and Laravel copies its packages' files into
// vendor/. Deeper, like src/assets/vendor, they hold the project's own images.
const OUTPUT = new Set(["dist", "build", "out", "coverage", "target", "vendor", "test-results", "playwright-report", "storybook-static", "cypress"]);
const patterns = new Map();

/** Split a CLI glob at its first wildcard so directory walks and Git snapshots match the same paths. */
export function inputGlob(input) {
  const parts = (process.platform === "win32" ? input.replaceAll("\\", "/") : input).split("/");
  const at = parts.findIndex((part) => /[*?]/.test(part));
  if (at < 0) return null;
  const base = parts.slice(0, at).join("/");
  const folder = base ? (process.platform === "win32" && /^[a-z]:$/i.test(base) ? `${base}/` : base) : at > 0 ? "/" : ".";
  const rest = parts.slice(at);
  const match = glob(rest.join("/"), false);
  // A directory cannot satisfy the last file segment. Once ** is reached, some
  // descendant can still match at any depth.
  const segments = rest.map((part) => {
    const cross = part.indexOf("**");
    return { cross: cross >= 0, name: glob(cross < 0 ? part : part.slice(0, cross) + "*", false) };
  });
  return {
    folder,
    matches: (path) => match.test(path.split(sep).join("/")),
    descend(path) {
      for (const [i, part] of path.split(sep).entries()) {
        if (!segments[i]?.name.test(part)) return false;
        if (segments[i].cross) return true;
        if (i === segments.length - 1) return false;
      }
      return true;
    },
  };
}

/** Even a dangling link with a wildcard in its name is an explicit path. */
export function diskGlob(input, path) {
  const pattern = inputGlob(input);
  if (!pattern || process.platform === "win32") return pattern;
  return lstatSync(path, { throwIfNoEntry: false }) ? null : pattern;
}

/** Whether a root-relative file or directory matches an exclusion, including its descendants. */
export function excluded(root, file, exclude = []) {
  if (exclude.length === 0) return false;
  const path = relative(root, file).split(sep).join("/");
  return exclude.some((pattern) => {
    if (!patterns.has(pattern)) patterns.set(pattern, glob(pattern));
    const match = patterns.get(pattern);
    return match.test(path) || match.test(`${path}/`);
  });
}

/**
 * Whether --exclude leaves a named path out: matched from its project's root, as the rule's option
 * is, or from the folder the check runs in, as it was typed; as spelled or as it is on disk, as the
 * rule does (a link, another letter case).
 */
export function off(exclude, path, root, cwd) {
  if (exclude.length === 0) return false;
  const real = physical(path);
  return [root, cwd].some((anchor) => excluded(anchor, path, exclude) || excluded(physical(anchor), real, exclude));
}

/**
 * Skip inferred paths only. An explicit file or starting folder bypasses its own name. With `github`,
 * a .github folder stays in: the commands check the images the repository's page shows (a README
 * screenshot, the social preview), which no linted code names.
 */
export function skipEntry(name, directory, topLevel, github = false) {
  if (github && directory && name === ".github") return false;
  return name.startsWith(".") || (directory && (SKIP.has(name) || (topLevel && OUTPUT.has(name)) || name.endsWith("-snapshots")));
}

/** Project images above `minSize`, with projectFiles()'s options. */
export function projectImages(root, minSize = 0, exclude = [], options = {}) {
  return projectFiles(root, EXTENSIONS, minSize, Infinity, exclude, options);
}

/**
 * The project's files with one of `extensions`, from `minSize` to `maxSize` bytes. Exclusions match a
 * path from options.base, or from options.top too when given; options.github walks .github folders
 * too (skipEntry()); options.first stops at the first file found; options.onError reports failures. A
 * folder with its own package.json is left out, or with options.nested walked too, its own folder then
 * anchoring exclusions in place of base, as each project's exclusions start at its own folder.
 */
export function projectFiles(root, extensions, minSize = 0, maxSize = Infinity, exclude = [], { base = root, top, nested = false, scope, github = false, first = false, onError = () => {} } = {}) {
  const found = [];
  const anchors = (from) => (top === undefined ? [from] : [from, top]);
  const out = (from, path) => anchors(from).some((anchor) => excluded(anchor, path, exclude));
  const real = new Map(); // each anchor as the filesystem spells it, read once a link needs it
  // A linked file is also left out when an exclusion matches where it leads, as the rule's own check
  // does (rule.js): else a command printed for it would rewrite an excluded file.
  const leadsOut = (from, path) => {
    if (exclude.length === 0) return false;
    try {
      const target = realpathSync.native(path);
      return anchors(from).some((anchor) => {
        if (!real.has(anchor)) real.set(anchor, physical(anchor));
        return excluded(real.get(anchor), target, exclude);
      });
    } catch {
      // a broken link: reported when its size is read
      return false;
    }
  };
  const walk = (dir, from) => {
    if (out(from, dir)) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch (error) {
      onError(dir, error);
      return;
    }
    if (dir !== root && entries.some((entry) => entry.name === "package.json" && entry.isFile()) && ownProject(dir)) {
      if (!nested) return;
      from = dir;
    }
    const topLevel = dir === from || dir === join(from, "public");
    for (const entry of entries) {
      if (first && found.length) return;
      if (skipEntry(entry.name, entry.isDirectory(), topLevel, github)) continue;
      const path = join(dir, entry.name);
      if (out(from, path)) continue;
      if (entry.isDirectory()) {
        if (!scope || scope.descend(relative(root, path))) walk(path, from);
      } else if ((entry.isFile() || entry.isSymbolicLink()) && extensions.includes(extname(entry.name).toLowerCase())) {
        if (scope && !scope.matches(relative(root, path))) continue;
        if (entry.isSymbolicLink() && leadsOut(from, path)) continue;
        const bytes = size(path, onError);
        if (bytes >= minSize && bytes <= maxSize) found.push(path);
      }
    }
  };
  walk(root, base);
  return found;
}

/**
 * Small path globs: * and ? stay in one segment; ** crosses directory boundaries. Where the filesystem
 * doesn't tell letter case apart, nor does an exclusion (nor does .gitignore): "public/originals"
 * leaves out the folder public/Originals.
 */
function glob(pattern, descendants = true) {
  const trimmed = descendants ? pattern.replace(/\\/g, "/").replace(/\/+$/g, "") : pattern;
  if (trimmed === "." || /^(?:\.\/)+\.?$/.test(trimmed)) return /^/;
  const path = trimmed.replace(/^(?:\.\/)+|^\/+/g, "");
  if (!path) return /(?!)/;
  let source = "";
  for (let i = 0; i < path.length; i++) {
    const char = path[i];
    if (char === "*" && path[i + 1] === "*") {
      i++;
      if (path[i + 1] === "/") {
        source += "(?:[^/]+/)*";
        i++;
      } else source += ".*";
    } else if (char === "*") source += "[^/]*";
    else if (char === "?") source += "[^/]";
    else source += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}${descendants ? "(?:/|$)" : "$"}`, CASELESS ? "is" : "s");
}

function size(path, onError) {
  try {
    const stat = statSync(path);
    // Include linked files, but never recurse through directory links or read special files.
    return stat.isFile() ? stat.size : -1;
  } catch (error) {
    onError(path, error);
    return -1;
  }
}
