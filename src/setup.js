// The way from the command to the lint rule: the README's quick start for the project the command
// runs in, and the line that offers it to a person at a terminal after a run that found or shrank
// images.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { compileFunction } from "node:vm";
import { OLD_PACKAGE } from "./compat.js";
import { projectRoot } from "./scan.js";
import { readFlagged } from "./summary.js";
import { runner, underVitePlus } from "./text.js";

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
    names = readPackage(cwd ?? process.cwd())?.names;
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
  const names = readPackage(cwd)?.names;
  if (!names || PACKAGES.some((name) => names.has(name))) return null;
  for (let root = projectRoot(resolve(cwd), null); root !== null && dirname(root) !== root;) {
    root = projectRoot(dirname(root), null);
    const above = root === null ? null : readPackage(root)?.names;
    if (above && PACKAGES.some((name) => above.has(name))) return null;
  }
  if (linted ?? (readFlagged(cwd) !== null)) return null;
  return `slimdeer: for editor warnings on the next heavy image, run ${runner(env)} --init. ${link(names, env)}`;
}

/** Prints ruleLine() on stderr, where there is one. */
export function offerRule(options) {
  const line = ruleLine(options);
  if (line) console.error(line);
}

/**
 * Tailored setup instructions for the project in `cwd` (`--init`): detects Vite+, ESLint or oxlint
 * and prints the install and config snippet without modifying any project files.
 */
export function initGuide(cwd = process.cwd(), env = process.env) {
  const dir = resolve(cwd);
  const root = projectRoot(dir, dir);
  const pkg = readPackage(dir);
  const names = pkg?.names ?? new Set();
  const tool = detectTool(names, env);
  const installed = PACKAGES.some((name) => names.has(name));
  const lines = [];

  if (tool === "vite") {
    const config = ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"].find((file) => existsSync(join(root, file))) ?? "vite.config.ts";
    lines.push("oxlint-plugin-slimdeer setup (Vite+)");
    if (!installed) lines.push("", "1. Install:", "   vp install -D oxlint-plugin-slimdeer");
    lines.push(
      "",
      `${installed ? "1" : "2"}. Add to the lint block of ${config}:`,
      "   lint: {",
      '     jsPlugins: ["oxlint-plugin-slimdeer"],',
      '     rules: { "slimdeer/compressible-image": "warn" },',
      "   },",
      "",
      `${installed ? "2" : "3"}. Lint:`,
      "   vp lint",
    );
    return lines.join("\n");
  }

  if (tool === "eslint") {
    const config = ["js", "mjs", "cjs", "ts", "mts", "cts"].map((ext) => `eslint.config.${ext}`).find((file) => existsSync(join(root, file)));
    const commonjs = usesCommonJS(root, config, pkg?.type);
    lines.push("oxlint-plugin-slimdeer setup (ESLint)");
    if (!installed) lines.push("", "1. Install:", "   npm install --save-dev oxlint-plugin-slimdeer");
    lines.push(
      "",
      `${installed ? "1" : "2"}. ${config ? `Merge into ${config}` : "Create eslint.config.mjs"}:`,
      commonjs ? '   const slimdeer = require("oxlint-plugin-slimdeer").default;' : '   import slimdeer from "oxlint-plugin-slimdeer";',
      "",
      commonjs ? "   module.exports = [" : "   export default [",
      "     // ...your config, which parses your JSX or TypeScript",
      "     slimdeer.configs.recommended,",
      "   ];",
      "",
      `${installed ? "2" : "3"}. Lint (without --cache):`,
      "   npx eslint .",
    );
    return lines.join("\n");
  }

  const hasOxlint = names.has("oxlint");
  const config = [".oxlintrc.json", ".oxlintrc.jsonc"].find((file) => existsSync(join(root, file))) ?? ".oxlintrc.json";
  const hasConfig = existsSync(join(root, config));
  lines.push("oxlint-plugin-slimdeer setup (oxlint)");
  if (!installed || !hasOxlint) {
    lines.push("", "1. Install:");
    if (!hasOxlint) lines.push("   npm install --save-dev --save-exact oxlint");
    if (!installed) lines.push("   npm install --save-dev oxlint-plugin-slimdeer");
  }
  const step = !installed || !hasOxlint ? 2 : 1;
  lines.push(
    "",
    `${step}. ${hasConfig ? `Merge into ${config} (add under jsPlugins and inside your existing rules)` : `Create ${config}`}:`,
    "   {",
    '     "jsPlugins": ["oxlint-plugin-slimdeer"],',
    '     "rules": { "slimdeer/compressible-image": "warn" }',
    "   }",
    "",
    `${step + 1}. Lint:`,
    "   npx oxlint",
  );
  return lines.join("\n");
}

function usesCommonJS(root, config, type) {
  if (config !== "eslint.config.js") return config?.endsWith(".cjs") || config?.endsWith(".cts");
  if (type) return type === "commonjs";
  // Node tries the CommonJS wrapper first in a typeless package. Only parse the config here.
  try {
    compileFunction(readFileSync(join(root, config), "utf8"), ["exports", "require", "module", "__filename", "__dirname"]);
    return true;
  } catch {
    return false;
  }
}

function detectTool(names, env) {
  return underVitePlus(env) || names.has("vite-plus") ? "vite" : names.has("eslint") && !names.has("oxlint") ? "eslint" : "oxlint";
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
  const tool = detectTool(names, env);
  // as GitHub makes a heading's anchor: "Quick start with Vite+" loses its +
  return `${README}#quick-start-with-${tool}`;
}

/**
 * Reads the nearest package's module type, name and dependencies. This package's own name counts
 * as a dependency because its repository already has the rule.
 */
function readPackage(cwd) {
  const root = projectRoot(resolve(cwd), null);
  if (root === null) return null;
  try {
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    // not an object: what it depends on isn't known
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
    const names = FIELDS.flatMap((field) => (manifest[field] && typeof manifest[field] === "object" ? Object.keys(manifest[field]) : []));
    if (typeof manifest.name === "string") names.push(manifest.name);
    return { type: manifest.type, names: new Set(names) };
  } catch {
    // unreadable, or not JSON
    return null;
  }
}
