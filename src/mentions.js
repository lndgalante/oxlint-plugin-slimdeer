// Where a project names an image, found in each file's text as it is, with no parsing: the file the
// lint's summary points at for an image no warning does (summary.js), the lines the command lists once
// it has written a copy, so each can be pointed at the new file (copies.js), and what --check --json
// gives agents.
import { readFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { builtPaths, leadsTo } from "./built.js";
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
 * holds `root` (a monorepo's root holds its packages), else in `root`'s, packages inside it included,
 * and .github folders, whose README and templates show images too.
 * Give `image` and `root` the same spelling (both from resolve(), say), or the paths won't match.
 */
export function mentions(image, root, publicDirs = ["public", "static"], cwd = process.cwd()) {
  const { names, paths } = spellings(image, root, publicDirs);
  const pages = pagesIn(scopeOf(root, cwd), true).filter(({ folded }) => names.some((name) => folded.includes(name)));
  const byPath = pages.flatMap((page) => lines(page, paths(page.path), holdsPath));
  return byPath.length ? byPath : pages.flatMap((page) => lines(page, names, holds));
}

/**
 * For an image of the project at `root` that mentions() finds no line for: the first file it looks in
 * that may build the image's path at runtime (built.js), or undefined.
 */
export function builtBy(image, root, publicDirs = ["public", "static"], cwd = process.cwd()) {
  return builderOf(image, root, publicDirs, pagesIn(scopeOf(root, cwd), true))?.path;
}

/**
 * The most telling file that names `image`, the path of one in the project folders `roots` (its own
 * first), as mentions() looks for its lines, packages inside each left to themselves: by its path
 * first, then by its name alone; in each project in turn. When none does, the first that may build its
 * path at runtime (built.js), which Markdown can't. As { page, built }, or null.
 */
export function namedIn(image, roots, publicDirs = []) {
  let builder;
  for (const root of new Set(roots)) {
    const { names, paths } = spellings(image, root, publicDirs);
    const all = pagesIn(root, false);
    const pages = all.filter(({ folded }) => names.some((name) => folded.includes(name)));
    const page =
      pages.find(({ path, folded }) => paths(path).some((spelling) => holdsPath(folded, spelling))) ??
      pages.find(({ folded }) => names.some((name) => holds(folded, name)));
    if (page) return { page: page.path, built: false };
    builder ??= builderOf(image, roots[0], publicDirs, all);
  }
  return builder ? { page: builder.path, built: true } : null;
}

/** The first of `pages` that builds a path that may lead to `image`, of the project at `root`; not Markdown, which can't. */
function builderOf(image, root, publicDirs, pages) {
  const site = ["", ...publicDirs].map((dir) => fold(join(root, dir)));
  return pages.find((page) => {
    if (DOCS.includes(extname(page.path).toLowerCase())) return false;
    page.built ??= builtPaths(page.folded);
    return page.built.some((path) => leadsTo(path, fold(image), fold(dirname(page.path)), site));
  });
}

/** `text` as file names compare where letter case doesn't count in them, or as it is where it does. */
const fold = (text) => (CASELESS ? text.toLowerCase() : text);

/**
 * How a file may name `image`, from the project at `root`: `names`, its name alone, and `paths(page)`,
 * the paths that lead to it from the file `page`, from the root, or "/x" from one of `publicDirs`.
 * Each as written and URL-encoded, and where letter case doesn't count in file names (code may name
 * hero.png HERO.PNG), folded, as pagesIn()'s text is: before any path is made from them, so SRC/ASSETS
 * typed for src/assets still leads from src/.
 */
function spellings(image, root, publicDirs) {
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
const fileCache = new Map(); // path -> { mtimeMs, text, folded, built (builtPaths(), once builderOf() needs them) }

/**
 * The files under `folder` that may name images, with `nested` the packages inside it and .github
 * folders too, as the commands check images in both (the lint does in neither): in ORDER,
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
  const files = projectFiles(folder, ORDER, 0, PAGE_BYTES, [], { nested, github: nested }).sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
  const list = files.flatMap((path) => {
    const mtimeMs = mtimeOf(path);
    if (mtimeMs < 0) return [];
    const prev = fileCache.get(path);
    if (prev && prev.mtimeMs === mtimeMs) return [prev];
    try {
      const text = readFileSync(path, "utf8");
      const entry = { path, mtimeMs, text, folded: fold(text) };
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

export { documentationUses } from "./documentation.js";
