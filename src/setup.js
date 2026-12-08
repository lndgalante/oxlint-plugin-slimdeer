// The way from the command to the lint rule: the README's quick start for the project the command
// runs in, and the line that offers it to a person at a terminal after a run that found or shrank
// images.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { compileFunction } from "node:vm";
import { OLD_PACKAGE } from "./compat.js";
import { readFlagged } from "./flagged.js";
import { RULE } from "./options.js";
import { manifest, object, projectRoot } from "./project.js";
import { projectFiles } from "./scan.js";
import { pathFrom, runner, underVitePlus } from "./text.js";
import { parseJsonc } from "./tsconfig.js";

const README = "https://github.com/lndgalante/oxlint-plugin-slimdeer";
// a project that depends on any of these has the rule: the package's name, its ESLint alias, and its name before 0.6.0
const PACKAGES = ["oxlint-plugin-slimdeer", "eslint-plugin-slimdeer", OLD_PACKAGE];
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
  let root = null;
  try {
    const dir = resolve(cwd ?? process.cwd());
    names = readPackage(dir)?.names;
    root = projectRoot(dir, null);
  } catch {
    // run in a folder deleted from under the shell: no package.json to go by
  }
  return link(names ?? new Set(), env, root);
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
  const home = projectRoot(resolve(cwd), null);
  for (let root = home; root !== null && dirname(root) !== root;) {
    root = projectRoot(dirname(root), null);
    const above = root === null ? null : readPackage(root)?.names;
    if (above && PACKAGES.some((name) => above.has(name))) return null;
  }
  if (linted ?? (readFlagged(cwd) !== null)) return null;
  return `slimdeer: for editor warnings on the next heavy image, run ${runner(env)} --init. ${link(names, env, home)}`;
}

/** Prints ruleLine() on stderr, where there is one. */
export function offerRule(options) {
  const line = ruleLine(options);
  if (line) console.error(line);
}

/**
 * Tailored setup instructions for the project in `cwd` (`--init`): detects Vite+, ESLint, Biome or
 * oxlint and prints the install and config snippet without modifying any project files.
 */
export function initGuide(cwd = process.cwd(), env = process.env) {
  const dir = resolve(cwd);
  const root = projectRoot(dir, dir);
  const pkg = readPackage(dir);
  const names = pkg?.names ?? new Set();
  const tool = detectTool(names, env, root);
  const pm = detectPackageManager(root);
  const installed = isInstalled(dir, names);
  const lines = [];

  if (tool === "biome") {
    lines.push("oxlint-plugin-slimdeer setup (Biome)");
    if (!installed) lines.push("", "1. Install:", `   ${pm.addDev("oxlint-plugin-slimdeer")}`);
    const step = installed ? 1 : 2;
    lines.push(
      "",
      `${step}. Add an image check script to package.json (Biome doesn't lint image files directly):`,
      '   "scripts": {',
      '     "check:images": "oxlint-plugin-slimdeer --check"',
      "   }",
      "",
      `${step + 1}. Check images locally or on pull requests:`,
      `   ${pm.run("check:images")}`,
      `   ${pm.exec('oxlint-plugin-slimdeer --check --since "origin/main"')}`,
    );
    return lines.join("\n");
  }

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
    if (!installed) lines.push("", "1. Install:", `   ${pm.addDev("oxlint-plugin-slimdeer")}`);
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
      `   ${pm.exec("eslint .")}`,
    );
    return lines.join("\n");
  }

  const hasOxlint = hasDependency(dir, names, "oxlint");
  const config = [".oxlintrc.json", ".oxlintrc.jsonc"].find((file) => existsSync(join(root, file))) ?? ".oxlintrc.json";
  const hasConfig = existsSync(join(root, config));
  lines.push("oxlint-plugin-slimdeer setup (oxlint)");
  if (!installed || !hasOxlint) {
    lines.push("", "1. Install:");
    if (!hasOxlint) lines.push(`   ${pm.addExact("oxlint")}`);
    if (!installed) lines.push(`   ${pm.addDev("oxlint-plugin-slimdeer")}`);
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
    `   ${pm.exec("oxlint")}`,
  );
  return lines.join("\n");
}

/**
 * Applies the detected configuration on disk (`--init --write`): creates or merges `.oxlintrc.json`,
 * creates `eslint.config.mjs`/`eslint.config.cjs` (with JSX parsing when JSX is present), or adds
 * `check:images` to `package.json` for Biome. Never overwrites invalid configs or custom JS configs.
 */
export function writeInit(cwd = process.cwd(), env = process.env) {
  const dir = resolve(cwd);
  const root = projectRoot(dir, dir);
  const pkg = readPackage(dir);
  const names = pkg?.names ?? new Set();
  const tool = detectTool(names, env, root);
  const pm = detectPackageManager(root);
  const installed = isInstalled(dir, names);

  if (tool === "oxlint") {
    const config = [".oxlintrc.json", ".oxlintrc.jsonc"].find((file) => existsSync(join(root, file))) ?? ".oxlintrc.json";
    const full = join(root, config);
    const hasOxlint = hasDependency(dir, names, "oxlint");
    const missingPkgs = [...(!hasOxlint ? [pm.exactFlag, "oxlint"] : []), ...(!installed ? ["oxlint-plugin-slimdeer"] : [])].filter(Boolean);
    const installHint = missingPkgs.length
      ? `\nNext, install: ${pm.addDev(missingPkgs.join(" "))}`
      : `\nRun: ${pm.exec("oxlint")}`;
    if (!existsSync(full)) {
      const created = { jsPlugins: ["oxlint-plugin-slimdeer"], rules: { [RULE]: "warn" } };
      writeFileSync(full, `${JSON.stringify(created, null, 2)}\n`);
      return `Created ${config} with ${RULE}.${installHint}`;
    }
    const raw = readFileSync(full, "utf8");
    const parsed = object(parseJsonc(raw));
    if (!parsed) throw new Error(`${config} is not a JSON object; left untouched`);
    const plugins = Array.isArray(parsed.jsPlugins) ? [...parsed.jsPlugins] : [];
    const hasPlugin = plugins.some((entry) => entry === "oxlint-plugin-slimdeer" || (object(entry) && entry.specifier === "oxlint-plugin-slimdeer"));
    const rules = { ...object(parsed.rules) };
    if (hasPlugin && rules[RULE] !== undefined) return `${config} already configures ${RULE}.${installHint}`;
    if (!hasPlugin) plugins.push("oxlint-plugin-slimdeer");
    if (rules[RULE] === undefined) rules[RULE] = "warn";
    // Only rewrite pure JSON; leave JSONC files with comments untouched so formatting stays intact.
    if (!isPlainJson(raw)) return `${config} contains comments, so it was left untouched to preserve formatting:\n\n${initGuide(cwd, env)}`;
    const updated = { ...parsed, jsPlugins: plugins, rules };
    writeFileSync(full, `${JSON.stringify(updated, null, 2)}\n`);
    return `Updated ${config} with ${RULE}.${installHint}`;
  }

  if (tool === "eslint") {
    const existing = ["js", "mjs", "cjs", "ts", "mts", "cts"].map((ext) => `eslint.config.${ext}`).find((file) => existsSync(join(root, file)));
    const installHint = !installed ? `\nNext, install: ${pm.addDev("oxlint-plugin-slimdeer")}` : `\nRun: ${pm.exec("eslint .")}`;
    if (!existing) {
      const target = pkg?.type === "commonjs" ? "eslint.config.cjs" : "eslint.config.mjs";
      const jsxEntry = projectUsesJsx(root, names)
        ? '  { files: ["**/*.{js,mjs,cjs,jsx}"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },\n'
        : "";
      const tsFiles = projectFiles(root, [".ts", ".tsx", ".mts", ".cts"], 0, Infinity);
      const tsHint = tsFiles.length ? "\nNote: TypeScript files detected; add typescript-eslint's parser so ESLint lints .ts/.tsx files too." : "";
      const content = target.endsWith(".cjs")
        ? `const slimdeer = require("oxlint-plugin-slimdeer").default;\n\nmodule.exports = [\n${jsxEntry}  slimdeer.configs.recommended,\n];\n`
        : `import slimdeer from "oxlint-plugin-slimdeer";\n\nexport default [\n${jsxEntry}  slimdeer.configs.recommended,\n];\n`;
      writeFileSync(join(root, target), content);
      return `Created ${target} with slimdeer.configs.recommended.${installHint}${tsHint}`;
    }
    const text = readFileSync(join(root, existing), "utf8");
    if (text.includes("oxlint-plugin-slimdeer") || text.includes("eslint-plugin-slimdeer")) return `${existing} already references slimdeer.${installHint}`;
    return `${existing} already exists; merge manually so custom config helpers stay intact:\n\n${initGuide(cwd, env)}`;
  }

  if (tool === "biome") {
    const pkgPath = join(root, "package.json");
    if (existsSync(pkgPath)) {
      const raw = readFileSync(pkgPath, "utf8");
      const parsed = object(JSON.parse(raw));
      if (parsed) {
        parsed.scripts = { ...object(parsed.scripts) };
        if (!parsed.scripts["check:images"]) {
          const indent = /^(\s+)"/m.exec(raw)?.[1] ?? "  ";
          parsed.scripts["check:images"] = "oxlint-plugin-slimdeer --check";
          writeFileSync(pkgPath, `${JSON.stringify(parsed, null, indent)}\n`);
          return `Added "check:images" script to package.json.${!installed ? `\nNext, install: ${pm.addDev("oxlint-plugin-slimdeer")}` : `\nRun: ${pm.run("check:images")}`}`;
        }
        return `package.json already defines "check:images".`;
      }
    }
  }

  return initGuide(cwd, env);
}

/**
 * Copies the bundled `skills/oxlint-plugin-slimdeer/SKILL.md` into `.agents/skills/oxlint-plugin-slimdeer/SKILL.md`
 * in the project (or git/workspace) root so coding agents can use it on Node 20+ with zero external installer.
 */
export function writeSkill(cwd = process.cwd()) {
  const dir = resolve(cwd);
  const home = workspaceRoot(dir) ?? projectRoot(dir, dir);
  const source = new URL("../skills/oxlint-plugin-slimdeer/SKILL.md", import.meta.url);
  const content = readFileSync(source, "utf8");
  const targets = [join(home, ".agents", "skills", "oxlint-plugin-slimdeer", "SKILL.md")];
  if (existsSync(join(home, ".claude"))) {
    targets.push(join(home, ".claude", "skills", "oxlint-plugin-slimdeer", "SKILL.md"));
  }
  const written = [];
  const current = [];
  for (const dest of targets) {
    const shown = pathFrom(dir, dest) || ".agents/skills/oxlint-plugin-slimdeer/SKILL.md";
    if (existsSync(dest) && readFileSync(dest, "utf8") === content) {
      current.push(shown);
    } else {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content);
      written.push(shown);
    }
  }
  if (written.length === 0) return `Agent skill is already up to date at ${current.join(" and ")}.`;
  return `Installed agent skill to ${written.join(" and ")}.`;
}

function isPlainJson(text) {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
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

function detectTool(names, env, root = null) {
  if (underVitePlus(env) || names.has("vite-plus")) return "vite";
  const fromNames = (set, folder) => {
    if (set.has("vite-plus")) return "vite";
    if (set.has("eslint") && !set.has("oxlint")) return "eslint";
    if (set.has("oxlint")) return "oxlint";
    if (set.has("@biomejs/biome") || (folder && ["biome.json", "biome.jsonc"].some((file) => existsSync(join(folder, file))))) return "biome";
    return null;
  };
  const direct = fromNames(names, root);
  if (direct) return direct;
  const ws = root ? workspaceRoot(root) : null;
  if (ws && ws !== root) {
    const wsNames = readPackage(ws)?.names ?? new Set();
    const inherited = fromNames(wsNames, ws);
    if (inherited) return inherited;
  }
  return "oxlint";
}

function workspaceRoot(startDir) {
  for (let dir = projectRoot(resolve(startDir), null); dir !== null && dirname(dir) !== dir;) {
    const parent = projectRoot(dirname(dir), null);
    if (parent === null) break;
    const pkg = manifest(parent);
    if (pkg?.workspaces !== undefined || existsSync(join(parent, "pnpm-workspace.yaml"))) return parent;
    dir = parent;
  }
  return null;
}

function hasDependency(cwd, names, dep) {
  if (names.has(dep)) return true;
  const ws = workspaceRoot(cwd);
  return Boolean(ws && readPackage(ws)?.names.has(dep));
}

function isInstalled(cwd, names) {
  return PACKAGES.some((pkg) => hasDependency(cwd, names, pkg));
}

function projectUsesJsx(root, names) {
  if (["react", "preact", "solid-js", "@builder.io/qwik"].some((dep) => hasDependency(root, names, dep))) return true;
  return projectFiles(root, [".jsx"], 0, Infinity).length > 0;
}

const MANAGERS = {
  pnpm: { exactFlag: "--save-exact", add: "pnpm add -D", exec: "pnpm exec", run: "pnpm run" },
  bun: { exactFlag: "--exact", add: "bun add -d", exec: "bunx", run: "bun run" },
  yarn: { exactFlag: "--exact", add: "yarn add -D", exec: "yarn", run: "yarn" },
  npm: { exactFlag: "--save-exact", add: "npm install --save-dev", exec: "npx", run: "npm run" },
};

function detectPackageManager(root) {
  const dirs = [root];
  const ws = workspaceRoot(root);
  if (ws && ws !== root) dirs.push(ws);
  let kind = "npm";
  for (const dir of dirs) {
    const pmField = manifest(dir)?.packageManager;
    if (typeof pmField === "string") {
      const name = pmField.split("@")[0];
      if (name in MANAGERS) {
        kind = name;
        break;
      }
    }
    if (existsSync(join(dir, "pnpm-lock.yaml")) || existsSync(join(dir, "pnpm-workspace.yaml"))) {
      kind = "pnpm";
      break;
    }
    if (existsSync(join(dir, "bun.lock")) || existsSync(join(dir, "bun.lockb"))) {
      kind = "bun";
      break;
    }
    if (existsSync(join(dir, "yarn.lock"))) {
      kind = "yarn";
      break;
    }
    if (existsSync(join(dir, "package-lock.json"))) {
      kind = "npm";
      break;
    }
  }
  const pm = MANAGERS[kind];
  return {
    exactFlag: pm.exactFlag,
    addDev: (pkgs) => `${pm.add} ${pkgs}`,
    addExact: (pkg) => `${pm.add} ${pm.exactFlag} ${pkg}`,
    exec: (cmd) => `${pm.exec} ${cmd}`,
    run: (script) => `${pm.run} ${script}`,
  };
}

/** Whether an environment variable is on: CI=false is how some scripts turn a CI mode off. */
function on(value) {
  return value !== undefined && value !== "" && value !== "false" && value !== "0";
}

/** Whether a coding agent runs the command, as its environment says. */
function agent(env) {
  return AGENTS.some((name) => on(env[name])) || (env.EDITOR ?? "").includes("devin");
}

function link(names, env, root = null) {
  // run by Vite+, the commands printed start with vp exec, and a workspace package may name no
  // vite-plus of its own
  const tool = detectTool(names, env, root);
  // as GitHub makes a heading's anchor: "Quick start with Vite+" loses its +
  return `${README}#quick-start-with-${tool}`;
}

/**
 * Reads the nearest package's module type, name and dependencies. This package's own name counts
 * as a dependency because its repository already has the rule.
 */
function readPackage(cwd) {
  const root = projectRoot(resolve(cwd), null);
  // unreadable, not JSON, or not an object: what it depends on isn't known
  const pkg = root === null ? null : manifest(root);
  if (!pkg) return null;
  const names = FIELDS.flatMap((field) => (pkg[field] && typeof pkg[field] === "object" ? Object.keys(pkg[field]) : []));
  if (typeof pkg.name === "string") names.push(pkg.name);
  return { type: pkg.type, names: new Set(names) };
}
