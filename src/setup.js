// The way from the command to the lint rule: the README's quick start for the project the command
// runs in, and the line that offers it to a person at a terminal after a run that found or shrank
// images.
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { OLD_PACKAGE } from "./compat.js";
import { projectRoot } from "./scan.js";
import { readFlagged } from "./summary.js";
import { underVitePlus } from "./text.js";

const README = "https://github.com/lndgalante/oxlint-plugin-slimdeer";
// a project that depends on either has the rule: the package's name, and its name before 0.6.0
const PACKAGES = ["oxlint-plugin-slimdeer", OLD_PACKAGE];
const FIELDS = ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"];
// what coding agents set for the commands they run: some run them on a terminal of their own, and an
// agent told of the rule might add one nobody asked for. These are the names oxlint 1.90 reads for its
// agent format (with EDITOR naming devin, agent() below), less REPL_ID and Kiro's TERM_PROGRAM, which a
// person's own terminal in Replit or Kiro has too.
export const AGENTS = ["AI_AGENT", "CLAUDECODE", "CLAUDE_CODE", "CURSOR_AGENT", "GEMINI_CLI", "CODEX_SANDBOX", "CODEX_THREAD_ID", "COPILOT_CLI", "JUNIE_DATA", "JUNIE_SHIM_PATH", "OPENCODE"];

/**
 * The README's quick start for the project in `cwd`: Vite+'s where Vite+ runs the command or its
 * package.json depends on vite-plus, ESLint's where it has ESLint and not oxlint, else oxlint's.
 */
export function quickStart(cwd, env = process.env) {
  let names;
  try {
    names = dependencies(cwd ?? process.cwd());
  } catch {
    // run in a folder deleted from under the shell: no package.json to go by
  }
  return link(names ?? new Set(), env);
}

/**
 * The line that offers the lint rule after a run that listed or wrote at least one image, or null
 * where it isn't for: only a person at a terminal (`tty`, stdout or stderr is one; no CI and no coding
 * agent in `env`), in a project where neither the nearest package.json nor one above it (a workspace's
 * root, whose lint covers its packages) depends on the plugin, and where no lint left its list of
 * flagged images (`linted`), as a lint here runs the rule already.
 */
export function ruleLine({ cwd = process.cwd(), tty = Boolean(process.stdout.isTTY || process.stderr.isTTY), env = process.env, linted } = {}) {
  if (!tty || on(env.CI) || agent(env)) return null;
  const names = dependencies(cwd);
  if (!names || PACKAGES.some((name) => names.has(name))) return null;
  for (let root = projectRoot(resolve(cwd), null); root !== null && dirname(root) !== root;) {
    root = projectRoot(dirname(root), null);
    const above = root === null ? null : dependencies(root);
    if (above && PACKAGES.some((name) => above.has(name))) return null;
  }
  if (linted ?? (readFlagged(cwd) !== null)) return null;
  return `slimdeer: to get a warning on the line of code that names the next heavy image, add the lint rule: ${link(names, env)}`;
}

/** Prints ruleLine() on stderr, where there is one. */
export function offerRule(options) {
  const line = ruleLine(options);
  if (line) console.error(line);
}

/** Whether an environment variable is on: CI=false is how some scripts turn a CI mode off. */
function on(value) {
  return value !== undefined && value !== "" && value !== "false" && value !== "0";
}

/** Whether a coding agent runs the command, as its environment says. */
function agent(env) {
  return AGENTS.some((name) => on(env[name])) || (env.EDITOR ?? "").includes("devin");
}

function link(names, env) {
  // run by Vite+, the commands printed start with vp exec, and a workspace package may name no
  // vite-plus of its own
  const tool = underVitePlus(env) || names.has("vite-plus") ? "vite" : names.has("eslint") && !names.has("oxlint") ? "eslint" : "oxlint";
  // as GitHub makes a heading's anchor: "Quick start with Vite+" loses its +
  return `${README}#quick-start-with-${tool}`;
}

/**
 * The names the nearest package.json from `cwd` up depends on, in any of its dependency fields, and
 * its own name (this package's repository has the rule); null where there is none or it can't be read.
 */
function dependencies(cwd) {
  const root = projectRoot(resolve(cwd), null);
  if (root === null) return null;
  try {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    // not an object: what it depends on isn't known
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
    const names = FIELDS.flatMap((field) => (manifest[field] && typeof manifest[field] === "object" ? Object.keys(manifest[field]) : []));
    return new Set(typeof manifest.name === "string" ? [...names, manifest.name] : names);
  } catch {
    // unreadable, or not JSON
    return null;
  }
}
