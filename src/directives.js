// The comments in a linted file that turn rules off or on again: where this rule is off, and which
// directives name it, by the name the config gives it or by its old one (compat.js).
import { NO_INLINE_CONFIG } from "./linter.js";
import { RULE } from "./options.js";

// a comment that turns rules off or on again: ESLint ignores oxlint-* comments, while oxlint honors both
const ESLINT_DIRECTIVE = /^\s*eslint-(disable-next-line|disable-line|disable|enable)\b(.*)$/s;
const ANY_DIRECTIVE = /^\s*(?:oxlint|eslint)-(disable-next-line|disable-line|disable|enable)\b(.*)$/s;

/**
 * Whether a comment turns this rule off at a source position: `oxlint-` or `eslint-disable-next-line` above it,
 * `-disable-line` on it, or a `-disable` block around it, for this rule (`id`, as the config names
 * the plugin, or any name in `also`) or for all rules. Nowhere when the linter `ignores` such comments.
 * With `markup`, the HTML comments of a Vue or Svelte file under ESLint count too.
 */
export function disabledAt(source, id, { ignores = NO_INLINE_CONFIG, also = [], markup = true } = {}) {
  if (ignores) return () => false;
  const names = [id, RULE, ...also];
  const lines = new Set();
  const blocks = [];
  // an HTML comment ends only what an HTML comment began, and a script's only what a script's did
  for (const comments of [source.getAllComments(), markup && isESLint(source) ? markupComments(source) : []]) {
    let open = null;
    for (const { kind, rules, comment } of directives(source, comments)) {
      if (rules.length && !rules.some((rule) => names.includes(rule))) continue;
      if (kind === "disable-next-line") lines.add(comment.loc.end.line + 1);
      else if (kind === "disable-line") lines.add(comment.loc.start.line);
      else if (kind === "disable") open ??= comment.loc.start;
      else if (open !== null) {
        blocks.push([open, comment.loc.start]);
        open = null;
      }
    }
    if (open !== null) blocks.push([open, null]);
  }
  const compare = (a, b) => a.line - b.line || a.column - b.column;
  return (at) => lines.has(at.line) || blocks.some(([from, to]) => compare(from, at) <= 0 && (!to || compare(at, to) < 0));
}

/** Whether ESLint reads the file `source`, rather than oxlint. */
export function isESLint(source) {
  return typeof source.getInlineConfigNodes === "function";
}

/** Which of a file's `comments` turn rules off or on again, as { kind, rules, comment }: `rules` empty for all of them. */
export function directives(source, comments = source.getAllComments()) {
  const eslint = isESLint(source);
  const pattern = eslint ? ESLINT_DIRECTIVE : ANY_DIRECTIVE;
  return comments.flatMap((comment) => {
    const directive = pattern.exec(comment.value);
    if (!directive) return [];
    const [, kind, rest] = directive;
    // ESLint reads -disable and -enable in block comments only, oxlint in // comments too
    if (eslint && comment.type === "Line" && (kind === "disable" || kind === "enable")) return [];
    return [{ kind, rules: rest.split("--")[0].split(",").map((rule) => rule.trim()).filter(Boolean), comment }];
  });
}

/**
 * The HTML comments of a Vue or Svelte file, which its parser leaves out of getAllComments(), with the
 * reach its ESLint plugin gives them: one in a script doesn't count, and none holds past the end of a
 * Vue file's block or the start of a Svelte file's script, so an eslint-enable is added there.
 */
function markupComments(source) {
  const { isSvelte, getDocumentFragment } = source.parserServices ?? {};
  const fragment = getDocumentFragment?.();
  const within = ({ range }, blocks) => blocks.some((block) => block.range[0] < range[0] && range[1] < block.range[1]);
  let comments = [];
  let ends = [];
  if (isSvelte) {
    const scripts = source.ast.body.filter(({ type }) => type === "SvelteScriptElement");
    const found = [...source.text.matchAll(/<!--(.*?)-->/gs)].map(({ 0: text, 1: value, index }) => ({ value, range: [index, index + text.length] }));
    comments = found.filter((comment) => !within(comment, scripts));
    ends = scripts.map(({ startTag }) => startTag.range[1]);
  } else if (fragment) {
    const blocks = fragment.children.filter(({ type }) => type === "VElement");
    comments = fragment.comments.filter((comment) => !within(comment, blocks.filter(({ name }) => name !== "template")));
    ends = blocks.map(({ range }) => range[1]);
  }
  return [...comments, ...ends.map((end) => ({ value: "eslint-enable", range: [end, end] }))]
    .sort((a, b) => a.range[0] - b.range[0])
    .map(({ value, range: [start, end] }) => ({ type: "Block", value, loc: { start: source.getLocFromIndex(start), end: source.getLocFromIndex(end) } }));
}
