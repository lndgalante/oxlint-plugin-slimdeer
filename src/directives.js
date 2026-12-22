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
 */
export function disabledAt(source, id, ignores = NO_INLINE_CONFIG, also = []) {
  if (ignores) return () => false;
  const names = [id, RULE, ...also];
  const lines = new Set();
  const blocks = [];
  let open = null;
  for (const { kind, rules, comment } of directives(source)) {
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
  const compare = (a, b) => a.line - b.line || a.column - b.column;
  return (at) => lines.has(at.line) || blocks.some(([from, to]) => compare(from, at) <= 0 && (!to || compare(at, to) < 0));
}

/** Whether ESLint reads the file `source`, rather than oxlint. */
export function isESLint(source) {
  return typeof source.getInlineConfigNodes === "function";
}

/** The comments in a file that turn rules off or on again, as { kind, rules, comment }: `rules` empty for all of them. */
export function directives(source) {
  const eslint = isESLint(source);
  const pattern = eslint ? ESLINT_DIRECTIVE : ANY_DIRECTIVE;
  return source.getAllComments().flatMap((comment) => {
    const directive = pattern.exec(comment.value);
    if (!directive) return [];
    const [, kind, rest] = directive;
    // ESLint reads -disable and -enable in block comments only, oxlint in // comments too
    if (eslint && comment.type === "Line" && (kind === "disable" || kind === "enable")) return [];
    return [{ kind, rules: rest.split("--")[0].split(",").map((rule) => rule.trim()).filter(Boolean), comment }];
  });
}
