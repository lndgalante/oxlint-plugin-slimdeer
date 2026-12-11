// Which linter runs the rule, and how, from its process: an editor's language server or a command,
// ESLint's own command, its output format, and the options that change what the rule may say.

/**
 * Whether an editor started this linter, from the process's arguments. Only the script's path inside
 * the package that ships it (after the last node_modules) counts, or else its file name: a project at
 * ~/code/yaml-language-server, or CI's checkout of it, still lints as a command. JetBrains IDEs run
 * ESLint in their js-language-service.js. Not by ELECTRON_RUN_AS_NODE: VS Code's ESLint server has it
 * (and its script's name), but so does a lint any extension starts, like a coding agent's, which
 * then has to wait for its warnings as a command does.
 */
export function editor(argv) {
  const script = (argv[1] ?? "").split(/[\\/]node_modules[\\/]/);
  const path = script.length > 1 ? script.at(-1) : script[0].split(/[\\/]/).at(-1);
  return argv.includes("--lsp") || /eslintServer|language-?serv(?:er|ice)|eslint_d/i.test(path);
}

/**
 * Whether ESLint's own command runs this lint: its script (eslint/bin/eslint.js), or the link to it in
 * node_modules/.bin; or one of its --concurrency threads, whose process.argv names their own script
 * (eslint/lib/eslint/worker.js), and which see no -f either.
 */
export function eslintCommand(argv) {
  return /(?:^|[\\/])(?:eslint[\\/]bin[\\/]eslint\.js|\.bin[\\/]eslint|eslint[\\/]lib[\\/]eslint[\\/]worker\.js)$/i.test(argv[1] ?? "");
}

/** The linter's output format, from its command line: `-f x`, `-fx`, `-f=x`, `--format x` or `--format=x`; undefined for its default. */
export function format(args = process.argv) {
  const at = args.findIndex((arg) => arg === "-f" || arg === "--format");
  if (at >= 0) return args[at + 1];
  return args.map((arg) => /^(?:--format=|-f=?)(.+)$/.exec(arg)?.[1]).find((value) => value !== undefined);
}

// Formats other programs read: a table on stderr would only get in the way.
const MACHINE = new Set(["json", "json-with-metadata", "checkstyle", "junit", "sarif", "gitlab"]);

/** Whether the lint's output is for people: no --quiet, and a format no program reads. */
export function forPeople(args = process.argv) {
  return !args.includes("--quiet") && !MACHINE.has(format(args));
}

/** Whether ESLint runs with --cache: the last of --cache, --cache=true, --no-cache and --cache=false wins. */
export function eslintCache(args = process.argv) {
  const flag = args.findLast((arg) => /^--(?:no-)?cache(?:=(?:true|false))?$/.test(arg));
  return flag === "--cache" || flag === "--cache=true";
}

// Editors lint on every keystroke, so there the rule measures in the background and reports on a
// later lint. Everywhere else it waits: a one-off run (the oxlint or eslint command, or a tool calling
// ESLint's Node API, like Nx or xo) would exit before a background batch finished. Neither linter
// has an API for this: it's how oxlint's language server (--lsp), ESLint's (the one VS Code, Zed
// and Neovim use, an Electron child in VS Code) and the eslint_d daemon that editors call start.
export const EDITOR = editor(process.argv);

// ESLint's --no-inline-config ignores disable comments, so they turn nothing off
export const NO_INLINE_CONFIG = process.argv.includes("--no-inline-config");

// A lint whose command line names no format may print oxlint's default output, which wraps a problem's
// text wider than WRAP, its lead ("  ⚠ slimdeer(compressible-image): ") included, after any space,
// hyphen or slash: its 400 columns less 2 (as measured in oxlint 1.90 and 1.93). A command it wraps
// can't be pasted whole. ESLint's own command never wraps one.
export const WRAP = 398;
export const MAY_WRAP = !EDITOR && !eslintCommand(process.argv) && [undefined, "default"].includes(format());
