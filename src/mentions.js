// Where a project names an image, found in each file's text as it is, with no parsing: the file the
// lint's summary points at for an image no warning does (summary.js), the lines the command lists once
// it has written a copy, so each can be pointed at the new file (copies.js), and what --check --json
// gives agents.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { CASELESS, within } from "./paths.js";
import { mtimeOf, projectRoot } from "./project.js";
import { projectFiles } from "./scan.js";
import { pathFrom } from "./text.js";

// Files the linter doesn't read but that use images, most telling first: styles, pages and
// templates, then content and data. Markdown comes last, and only "mentions" an image: a README
// that names one may just be describing it.
const PAGES = [".css", ".scss", ".sass", ".less", ".styl", ".html", ".htm", ".vue", ".svelte", ".astro", ".mdx", ".json", ".webmanifest", ".xml", ".yml", ".yaml"];
export const DOCS = [".md"];
// JS and TS that names an image the rule didn't report: a file this run didn't lint (one file,
// lint-staged, a parse error, an ignore pattern), or a path the rule doesn't resolve (bare, built at
// runtime, another package's)
export const SOURCES = [".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts"];
export const ORDER = [...PAGES, ...SOURCES, ...DOCS];
const PAGE_BYTES = 1e6; // bigger ones are build output or lockfiles, not where people name images
const WIDTH = 100; // characters of a line shown, so a minified file's line stays one line

/**
 * Every line that names `image`, an image of the project at `root`, by a path (from its own file, from
 * the root, or "/x" from one of `publicDirs`, as written or URL-encoded), or, when no line does, by its
 * name alone: [{ file, line, text, markdown }], `file` absolute, `line` from 1, `text` trimmed, tabs
 * as spaces, and cut to 100 characters, and `markdown` for Markdown files, which come after all the
 * others, each kind by file path. The lines are looked for in the project of the folder `cwd` when it
 * holds `root` (a monorepo's root holds its packages), else in `root`'s, packages inside it included.
 * Give `image` and `root` the same spelling (both from resolve(), say), or the paths won't match.
 */
export function mentions(image, root, publicDirs = ["public", "static"], cwd = process.cwd()) {
  const { names, paths } = spellings(image, root, publicDirs);
  const pages = pagesIn(scopeOf(root, cwd), true).filter(({ folded }) => names.some((name) => folded.includes(name)));
  const byPath = pages.flatMap((page) => lines(page, paths(page.path), holdsPath));
  return byPath.length ? byPath : pages.flatMap((page) => lines(page, names, holds));
}

/**
 * The most telling file that names `image`, the path of one in the project folders `roots` (its own
 * first), as mentions() looks for its lines, packages inside each left to themselves: by its path
 * first, then by its name alone; in each project in turn; or null.
 */
export function namedIn(image, roots, publicDirs = []) {
  for (const root of new Set(roots)) {
    const { names, paths } = spellings(image, root, publicDirs);
    const pages = pagesIn(root, false).filter(({ folded }) => names.some((name) => folded.includes(name)));
    const page =
      pages.find(({ path, folded }) => paths(path).some((spelling) => holdsPath(folded, spelling))) ??
      pages.find(({ folded }) => names.some((name) => holds(folded, name)));
    if (page) return page.path;
  }
  return null;
}

/**
 * How a file may name `image`, from the project at `root`: `names`, its name alone, and `paths(page)`,
 * the paths that lead to it from the file `page`, from the root, or "/x" from one of `publicDirs`.
 * Each as written and URL-encoded, and where letter case doesn't count in file names (code may name
 * hero.png HERO.PNG), folded, as pagesIn()'s text is: before any path is made from them, so SRC/ASSETS
 * typed for src/assets still leads from src/.
 */
function spellings(image, root, publicDirs) {
  const fold = (text) => (CASELESS ? text.toLowerCase() : text);
  const forms = (list) => [...new Set(list.flatMap((form) => [form, encodeURI(form)]).map(fold))];
  const [path, home] = [fold(image), fold(root)];
  return {
    // every path ends in the name, so only files that hold it need a closer look
    names: forms([basename(path)]),
    paths: (page) => forms([
      pathFrom(fold(dirname(page)), path),
      pathFrom(home, path),
      ...publicDirs.map((dir) => `/${pathFrom(join(home, dir), path)}`).filter((form) => !form.startsWith("/..")),
    ]),
  };
}

/** Whether `text` holds `path` whole, not as the end of a longer name (my-logo.png for logo.png). */
function holds(text, path) {
  for (let at = text.indexOf(path); at >= 0; at = text.indexOf(path, at + 1)) {
    if (at === 0 || !/[\w.-]/.test(text[at - 1])) return true;
  }
  return false;
}

/**
 * Whether `text` names a file by `spelling`, a path from the file or the project: a bare name only
 * alone, or after "/" or "./" that start a path, as "img/hero.png" names another hero.png.
 */
function holdsPath(text, spelling) {
  if (spelling.includes("/")) return holds(text, spelling);
  for (let at = text.indexOf(spelling); at >= 0; at = text.indexOf(spelling, at + 1)) {
    const start = at >= 2 && text.startsWith("./", at - 2) ? at - 2 : text[at - 1] === "/" ? at - 1 : at;
    if (start === 0 || !/[\w./-]/.test(text[start - 1])) return true;
  }
  return false;
}

/** The lines of `page` ({ path, text, folded }) where `test(line, spelling)` finds one of `spellings`. */
function lines({ path, text, folded }, spellings, test) {
  const markdown = extname(path).toLowerCase() === ".md";
  const shown = text.split("\n");
  // a "\r\n" line keeps its "\r" until it's trimmed, so the numbers are the same
  return folded.split("\n").flatMap((line, i) => (spellings.some((spelling) => test(line, spelling)) ? [{ file: path, line: i + 1, text: cut(shown[i].trim().replace(/\t+/g, " ")), markdown }] : []));
}

/** Where to look, from the folder `cwd`, for the lines that name an image of the project at `root`: see mentions(). */
function scopeOf(root, cwd) {
  // with no package.json above `cwd`, it holds no project but `root`'s
  const here = projectRoot(cwd, root);
  return within(here, root) ? here : root;
}

const MAX_SCOPES = 4;
const MAX_CACHED_FILES = 500;
const pages = new Map(); // `${folder}\0${nested}` -> { at, list }
const fileCache = new Map(); // path -> { mtimeMs, text, folded }

/**
 * The files under `folder` that may name images, with `nested` the packages inside it too: in ORDER,
 * then by path, as the walk's order is the file system's, which differs; each with its text, and that
 * text `folded` where letter case doesn't count in file names. Bounded and refreshed on file edits.
 */
function pagesIn(folder, nested) {
  const key = `${folder}\0${nested}`;
  const now = Date.now();
  const cached = pages.get(key);
  if (cached && now - cached.at < 250) return cached.list;
  if (!pages.has(key) && pages.size >= MAX_SCOPES) pages.delete(pages.keys().next().value);
  const rank = (path) => ORDER.indexOf(extname(path).toLowerCase());
  const files = projectFiles(folder, ORDER, 0, PAGE_BYTES, [], { nested }).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const list = files.flatMap((path) => {
    const mtimeMs = mtimeOf(path);
    if (mtimeMs < 0) return [];
    const prev = fileCache.get(path);
    if (prev && prev.mtimeMs === mtimeMs) return [prev];
    try {
      const text = readFileSync(path, "utf8");
      const entry = { path, mtimeMs, text, folded: CASELESS ? text.toLowerCase() : text };
      if (!fileCache.has(path) && fileCache.size >= MAX_CACHED_FILES) fileCache.delete(fileCache.keys().next().value);
      fileCache.set(path, entry);
      return [entry];
    } catch {
      return [];
    }
  });
  pages.set(key, { at: Date.now(), list });
  return list;
}

/** `text` at most WIDTH characters long, its last one "…" when it was longer. */
function cut(text) {
  const chars = Array.from(text);
  return chars.length > WIDTH ? `${chars.slice(0, WIDTH - 1).join("")}…` : text;
}

/**
 * First explicit documentation or stylesheet reference to each reported image in this checkout.
 * A PR link needs a resolved path. The basename fallback used by mentions() could point reviewers
 * to another package. Scan the source files once for the entire table, with a bounded read budget.
 */
export function documentationUses(files, cwd) {
  const found = new Map();
  if (!files.length) return found;
  const fold = (path) => CASELESS ? path.toLowerCase() : path;
  const wanted = new Map(files.filter((file) => file && within(cwd, file)).map((file) => [fold(file), file]));
  if (!wanted.size) return found;
  const sources = projectFiles(cwd, [".md", ".mdx", ".css"], 0, PAGE_BYTES, [], { nested: true }).sort();
  let remaining = 24 * 1024 * 1024;
  for (const file of sources) {
    if (found.size === wanted.size || remaining <= 0) break;
    let text;
    try {
      const stat = lstatSync(file);
      if (!stat.isFile() || stat.size > remaining) continue;
      remaining -= stat.size;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const folder = dirname(file);
    const project = projectRoot(folder, cwd);
    const root = within(cwd, project) ? project : cwd;
    const type = extname(file).toLowerCase();
    for (const { url, line } of references(text, type)) {
      let path;
      try {
        path = decodeURIComponent(url.split(/[?#]/, 1)[0]);
      } catch {
        continue;
      }
      if (!/\.(?:png|apng|jpe?g)$/i.test(path) || /^(?:\/\/|[a-z][\w+.-]*:)|[\\\0]/i.test(path)) continue;
      const candidates = path.startsWith("/")
        ? [root, join(root, "public"), join(root, "static")].map((base) => join(base, path)).filter((candidate) => within(root, candidate))
        : [resolve(folder, path)];
      const image = candidates.map((candidate) => wanted.get(fold(candidate))).find(Boolean);
      if (!image || found.has(image)) continue;
      // A root URL might point to a file from more than one public directory.
      if (candidates.some((candidate) => fold(candidate) !== fold(image) && existsSync(candidate))) continue;
      found.set(image, { file, line });
    }
  }
  return found;
}

/** Static local URLs only. Skip examples in code fences and dynamic MDX expressions. */
function* references(text, type) {
  const lines = text.split("\n");
  let fence;
  let endComment;
  for (const [i, raw] of lines.entries()) {
    if (!endComment && type !== ".css") {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
      if (marker && !fence) fence = marker;
      else if (fence && marker?.startsWith(fence)) fence = undefined;
      if (fence || marker) continue;
    }
    // Keep line numbers stable through multiline comments. Skip static examples in an
    // HTML comment, an MDX expression comment, or an inactive CSS declaration.
    let start = 0;
    let visible = "";
    for (;;) {
      if (endComment) {
        const close = raw.indexOf(endComment, start);
        if (close < 0) break;
        start = close + endComment.length;
        endComment = undefined;
      }
      const open = (type === ".css" ? /\/\*/ : /<!--|\{\/\*/).exec(raw.slice(start));
      if (!open) {
        visible += raw.slice(start);
        break;
      }
      visible += raw.slice(start, start + open.index);
      start += open.index + open[0].length;
      endComment = open[0] === "<!--" ? "-->" : type === ".css" ? "*/" : "*/}";
    }
    if (!/\.(?:png|apng|jpe?g)/i.test(visible)) continue;
    const line = i + 1;
    if (type === ".css") {
      for (const match of visible.matchAll(/\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)"']+))\s*\)/gi)) {
        yield { url: match[1] ?? match[2] ?? match[3], line };
      }
      continue;
    }
    const source = visible.replace(/`[^`]*`/g, "");
    for (const match of source.matchAll(/!\[[^[\]]*\]\(\s*(?:<([^>]+)>|([^\s()]*(?:\([^\s()]*\)[^\s()]*)*))(?:\s+["'][^"']*["'])?\s*\)/g)) {
      yield { url: match[1] ?? match[2], line };
    }
    for (const match of source.matchAll(/<(?:img|Image)\b[^<>]*?\ssrc\s*=\s*["']([^"']+)["']/g)) yield { url: match[1], line };
    if (type === ".mdx") {
      const imported = /^\s*import\s+\w+\s+from\s+["'](\.{1,2}\/[^"']+)["']/.exec(source);
      if (imported) yield { url: imported[1], line };
    }
  }
}
