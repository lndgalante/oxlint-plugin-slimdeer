// A PR source link must be an explicit, unambiguous local reference. Never execute MDX.
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { CASELESS, within } from "./paths.js";
import { projectRoot } from "./project.js";
import { projectFiles } from "./scan.js";
import { configAliases } from "./tsconfig.js";

const PAGE_BYTES = 1e6;
const MAX_TAG = 16 * 1024;

/**
 * First explicit documentation or stylesheet reference to each reported image in this checkout.
 * A PR link needs a resolved path. The basename fallback used by mentions() could point reviewers
 * to another package. Scan the source files once for the entire table, with a bounded read budget.
 */
export function documentationUses(files, cwd, { aliases, basePath = "/", components = [], publicDirs = ["public", "static"] } = {}) {
  const prefix = basePath.endsWith("/") ? basePath : basePath + "/";
  const configured = new Set(components);
  const mappings = new Map();
  const found = new Map();
  if (!files.length) return found;
  const fold = (path) => CASELESS ? path.toLowerCase() : path;
  const wanted = new Map(files.filter((file) => file && within(cwd, file)).map((file) => [fold(file), file]));
  if (!wanted.size) return found;
  const sources = projectFiles(cwd, [".md", ".mdx", ".css"], 0, PAGE_BYTES, [], { nested: true, github: true }).sort();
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
    for (const { url, line } of references(text, type, configured)) {
      let path;
      try {
        path = decodeURIComponent(url.split(/[?#]/, 1)[0]);
      } catch {
        continue;
      }
      if (!/\.(?:png|apng|jpe?g)$/i.test(path) || /^(?:\/\/|[a-z][\w+.-]*:)|[\\\0]/i.test(path)) continue;
      let candidates;
      if (path.startsWith("/")) {
        const url = path.startsWith(prefix) ? path.slice(prefix.length) : path.slice(1);
        if (url.startsWith("/") || url.split("/").includes("..")) continue;
        candidates = ["", ...publicDirs].map((dir) => join(root, dir, url)).filter((file) => within(root, file));
      } else {
        candidates = [resolve(folder, path)];
        if (!path.startsWith("./") && !path.startsWith("../")) {
          // No implicit ~/ or @/ fallback here. Only a project's own declaration can
          // turn an alias into a PR link. Ambiguous alternatives stay unlinked.
          if (!mappings.has(root)) {
            const map = aliases ?? configAliases(root) ?? {};
            mappings.set(root, Object.entries(map).filter(([name]) => name).sort(([a], [b]) => b.length - a.length));
          }
          const mapping = mappings.get(root).find(([name]) => path.startsWith(name));
          if (mapping) {
            const [name, dirs] = mapping;
            const paths = [].concat(dirs).map((dir) => resolve(root, dir, path.slice(name.length)));
            if (paths.some((file) => !within(root, file))) continue;
            candidates.push(...paths);
          }
        }
      }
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
function* references(text, type, configured) {
  let tag;
  const lines = text.split("\n");
  let fence;
  let endComment;
  for (const [i, raw] of lines.entries()) {
    if (!endComment && type !== ".css") {
      const marker = /^ {0,3}(`{3,}|~{3,})/.exec(raw)?.[1];
      if (marker && !fence) fence = marker;
      else if (fence && marker?.startsWith(fence)) fence = undefined;
      if (fence || marker) {
        tag = undefined;
        continue;
      }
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
    const line = i + 1;
    if (type === ".css") {
      for (const match of visible.matchAll(/\burl\(\s*(?:"([^"]+)"|'([^']+)'|([^\s()"']+))\s*\)/gi)) {
        yield { url: match[1] ?? match[2] ?? match[3], line };
      }
      continue;
    }
    const source = visible.replace(/`[^`]*`/g, "");
    if (type === ".mdx" && /^\s*export\s+(?:const|let|var)\b/.test(source)) {
      tag = undefined;
      continue;
    }
    // Keep just the current opening tag. Do not borrow attributes from another
    // element, or carry an unclosed tag across a code fence or an entire page.
    let rest = source;
    while (rest || tag) {
      if (!tag) {
        const open = /<([A-Za-z][\w.]*)(?=\s|\/?>|$)/.exec(rest);
        if (!open) break;
        const name = open[1];
        const recognized = name === "img" || name === "Image" || (type === ".mdx" && configured.has(name));
        const before = rest.slice(0, open.index);
        tag = { line, text: "", name, active: recognized && before.lastIndexOf("{") <= before.lastIndexOf("}") };
        rest = rest.slice(open.index + open[0].length);
      }
      const stop = rest.search(/[<>]/);
      tag.text += stop < 0 ? rest + "\n" : rest.slice(0, stop);
      if (tag.text.length > MAX_TAG || line - tag.line > 64) tag = undefined;
      if (stop < 0) break;
      if (rest[stop] === ">" && tag?.active) yield* props(tag, type === ".mdx" && configured.has(tag.name));
      tag = undefined;
      rest = rest.slice(stop + (rest[stop] === ">" ? 1 : 0));
    }
    if (!/\.(?:png|apng|jpe?g)/i.test(source)) continue;
    for (const match of source.matchAll(/!\[[^[\]]*\]\(\s*(?:<([^<>]+)>|((?:[^\s()]|\([^\s()]*\))+))(?:\s+["'][^"']*["'])?\s*\)/g)) {
      yield { url: match[1] ?? match[2], line };
    }
    if (type === ".mdx") {
      const imported = /^\s*import\s+\w+\s+from\s+["']([^"']+)["']/.exec(source);
      if (imported) yield { url: imported[1], line };
    }
  }
}

/** A small, anchored grammar. Only quoted attributes and a configured pair of
 * light/dark literals are links. Never search for "src" inside another value. */
function props({ text, line }, pairs) {
  const attr = /\s+([\w:.-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|\{(\{[^{}]*\}|[^{}]*)\}))?/y;
  const values = [];
  const seen = new Set();
  const at = (offset) => line + text.slice(0, offset).split("\n").length - 1;
  let end = 0;
  while (end < text.length) {
    attr.lastIndex = end;
    const match = attr.exec(text);
    if (!match) break;
    end = attr.lastIndex;
    const [, name, double, single, expression] = match;
    if (!["src", "darkSrc", "lightSrc"].includes(name)) continue;
    if (seen.has(name)) return [];
    seen.add(name);
    const url = double ?? single;
    if (url) values.push({ url, line: at(end - url.length - 1) });
    else if (pairs && name === "src" && expression?.startsWith("{")) {
      const pair = /^\{\s*(light|dark)\s*:\s*(['"])([^'"\n]+)\2\s*,\s*(light|dark)\s*:\s*(['"])([^'"\n]+)\5\s*,?\s*}$/.exec(expression);
      if (!pair || pair[1] === pair[4]) continue;
      const start = end - expression.length - 1;
      values.push({ url: pair[3], line: at(start + expression.indexOf(pair[3])) });
      values.push({ url: pair[6], line: at(start + expression.lastIndexOf(pair[6])) });
    }
  }
  return /^\/?$/.test(text.slice(end).trim()) ? values : [];
}
