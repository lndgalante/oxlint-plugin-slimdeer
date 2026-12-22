// Image paths a file builds at runtime, like `/icons/${id}.png`: no text names such an image whole, so
// the lint's summary looks for them before it says that nothing names one (mentions.js namedIn()).
// They're read from the text as it is, with no parsing. A hole in one is ${…} in a template literal,
// {…} in Svelte, {{ … }} in a template, #{…} in Sass, @{…} in Less, or what "+" puts between strings.
//
// A path that fits any image would hide the ones really unused, so it has to say enough:
// - its extension, written out: `/blog/${slug}` is a link, and `src/${file}` any file;
// - its folder: from its own file (./, ../), from the project or a public folder (/), or, where it
//   starts with a hole (${base}/icons/), an alias or a bare folder, by the name of one folder at least;
// - no other host: only a whole one in a hole, https://${host}/icons/, may be this site's.
import { join, sep } from "node:path";

const HOLE = "\0"; // stands for one in a path, as no file name holds it
const EXTENSION = /\.(?:a?png|jpe?g)(?![\w./-])/gi;
const EDGE = /[\s"'`(){}<>=,;:|&?!^+*\\]/; // what a path's own text doesn't hold
const BROKEN = /[)*\\]/; // the edges no path starts after: a call's end, a glob, a regular expression
const QUOTE = /["'`]/;
const STARTS = /[,;:=<>&|({[]/; // what comes before an expression "+" adds
const OPENS = { "}": "{", ")": "(", "]": "[" };
const WORD = /[\p{L}\p{N}]{3}/u; // the least text that tells one name from others

/** The image paths `text` builds at runtime that say enough of where they lead, as leadsTo() takes them. */
export function builtPaths(text) {
  const paths = new Set();
  let from = 0;
  for (const { 0: extension, index } of text.matchAll(EXTENSION)) {
    // back to the last one's end at most, so a text is read once, however it's written
    const path = pathBefore(text, index, from);
    if (path?.includes(HOLE)) paths.add(path.replace(/\0+/g, HOLE) + extension);
    from = index + extension.length;
  }
  return [...paths].map(lead).filter(Boolean);
}

/**
 * Whether `built`, one of builtPaths(), may lead to `image`: from `folder`, its own file's, or from one
 * of `site`, the folders the site's paths start at. A hole stands for any text within one name.
 */
export function leadsTo(built, image, folder, site) {
  const parts = image.split(sep);
  if (!fits(built.names.at(-1), parts.at(-1))) return false;
  const same = (names, path) => names.length === path.length && names.every((name, i) => fits(name, path[i]));
  if (!built.page && !built.site) return same(built.names, parts.slice(-built.names.length));
  return [...(built.page ? [folder] : []), ...(built.site ? site : [])].some((from) => same(join(from, built.path).split(sep), parts));
}

/** Whether `name` is `pattern`, with some text or none in place of each HOLE. */
function fits(pattern, name) {
  const [start, ...rest] = pattern.split(HOLE);
  if (!rest.length) return name === pattern;
  const end = rest.pop();
  let at = start.length;
  if (!name.startsWith(start)) return false;
  for (const text of rest) {
    const next = name.indexOf(text, at);
    if (next < 0) return false;
    at = next + text.length;
  }
  return name.length - end.length >= at && name.endsWith(end);
}

/**
 * Where `path`, HOLE for each one in it, leads: from its own file's folder (`page`), from the site's
 * folders (`site`), or with neither, from any folder. With `names`, its folders and its file, which
 * then end the image's path. Null if it says too little.
 */
function lead(path) {
  const host = /^\/\/[^/]*/.exec(path)?.[0];
  if (host && host !== `//${HOLE}`) return null;
  // ${base}/icons/, ${base}icons/ (Vite's BASE_URL ends in "/"), or an alias: @/icons/, $lib/icons/
  const base = host ?? /^(?:\0|[@~#$%][^/\0]*(?=\/))/.exec(path)?.[0] ?? "";
  const names = path.slice(base.length).split("/").filter((name) => !/^\.{0,2}$/.test(name));
  const folders = names.slice(0, -1);
  const file = names.at(-1);
  if (!file.includes(HOLE)) return null;
  const told = folders.some((name) => !name.includes(HOLE) || WORD.test(name));
  if (!base && /^\.{0,2}\//.test(path)) {
    if (folders.length && !told) return null;
    // a script's "./icons/" may be from the page it runs in, as "/icons/" is from the site
    return { path, names, page: path.startsWith("."), site: path.startsWith("/") || (told && path.startsWith("./")) };
  }
  if (told) return { path, names, page: false, site: false };
  // with no folder, the start of its name may tell: `logo-${theme}.png` beside its own file, or
  // `${base}/logo-${theme}.png` where the site starts; after an alias, it could be in any folder
  const alias = base && !base.endsWith(HOLE);
  if (alias || folders.length || !WORD.test(file.slice(0, file.lastIndexOf(HOLE)))) return null;
  return { path: file, names, page: !base, site: Boolean(base) };
}

/** The path that ends at `end` in `text`, a HOLE for each one in it, read back to `from` at most; null if it's no path. */
function pathBefore(text, end, from) {
  let path = "";
  let at = end;
  while (at > from) {
    let start = at;
    while (start > from && !EDGE.test(text[start - 1])) start--;
    path = text.slice(start, at) + path;
    if (start === from) break;
    const edge = text[start - 1];
    if (edge === "}") {
      const open = opening(text, start - 1, from);
      if (open < 0) return null;
      const marked = /[$#@]/.test(text[open - 1]);
      const inside = text.slice(open + 1, start - 1);
      // {hero,logo} is a glob's
      if (!marked && inside.includes(",") && !/[\s(]/.test(inside)) return null;
      path = HOLE + path;
      at = marked ? open - 1 : open;
    } else if (QUOTE.test(edge)) {
      const { string, hole } = addedTo(text, start - 1, from);
      if (hole) path = HOLE + path;
      if (string < 0) return path;
      at = string;
    } else return BROKEN.test(edge) ? null : path;
  }
  // the last path's end is no path's start
  return from === 0 ? path : null;
}

/**
 * What the string that opens at `quote` is added to with "+": where the string before it closes, or
 * -1 for none, and whether there's a `hole` between them: id, in "/icons/" + id + ".png".
 */
function addedTo(text, quote, from) {
  let hole = false;
  let plus = false; // whether a "+" is the last thing read
  for (let at = quote - 1; at >= from; at--) {
    const char = text[at];
    if (/\s/.test(char)) continue;
    if (char === "+") {
      plus = true;
      continue;
    }
    if (!plus && !hole) break;
    if (QUOTE.test(char)) return { string: plus ? at : -1, hole };
    if (STARTS.test(char) || (char === "?" && text[at + 1] !== ".")) break;
    if (OPENS[char]) at = opening(text, at, from);
    if (at < 0) break;
    hole = true;
    plus = false;
  }
  return { string: -1, hole };
}

/** Where the bracket that closes at `close` opens, or -1 if it doesn't from `from` on. */
function opening(text, close, from) {
  let depth = 0;
  for (let at = close; at >= from; at--) {
    if (text[at] === text[close]) depth++;
    else if (text[at] === OPENS[text[close]] && --depth === 0) return at;
  }
  return -1;
}
