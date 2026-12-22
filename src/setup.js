// The way from the command to the lint rule: the README's quick start for the project the command
// runs in, and the line that offers it to a person at a terminal after a run that found or shrank
// images.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { compileFunction } from "node:vm";
import { OLD_PACKAGE } from "./compat.js";
import { oxlintSetup } from "./config.js";
import { readFlagged } from "./flagged.js";
import { RULE } from "./options.js";
import { manifest, object, pinnedManager, projectRoot } from "./project.js";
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
// The files each linter reads its config from, in the order it looks for them in a folder: oxlint's
// JSON ones, which --write can merge into, then its code ones, which it doesn't edit, nor ESLint's.
const OXLINT_CONFIGS = [".oxlintrc.json", ".oxlintrc.jsonc", ...["ts", "mts", "cts", "js", "mjs", "cjs"].map((ext) => `oxlint.config.${ext}`)];
const ESLINT_CONFIGS = ["js", "mjs", "cjs", "ts", "mts", "cts"].map((ext) => `eslint.config.${ext}`);
// ESLint's old-style configs, which ESLint 8.57 and later stop reading where an eslint.config.* is
// found: --write creating one would switch them off (package.json's eslintConfig too)
const ESLINTRC = [".eslintrc.js", ".eslintrc.cjs", ".eslintrc.yaml", ".eslintrc.yml", ".eslintrc.json", ".eslintrc"];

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
 * root, whose lint covers its packages) depends on the plugin, where no lint left its list of flagged
 * images (`linted`), as a lint here runs the rule already, and where no GitHub workflow checks images.
 * In a repository with no package.json, the line offers that workflow instead.
 */
export function ruleLine({ cwd = process.cwd(), tty = Boolean(process.stdout.isTTY || process.stderr.isTTY), env = process.env, linted } = {}) {
  if (!tty || on(env.CI) || agent(env)) return null;
  if (checkedInCi(resolve(cwd))) return null;
  const home = projectRoot(resolve(cwd), null);
  if (home === null) return gitRoot(resolve(cwd)) ? `slimdeer: to catch the next heavy image on GitHub pull requests, run ${runner(env)} --init --ci` : null;
  const names = readPackage(cwd)?.names;
  if (!names || PACKAGES.some((name) => names.has(name))) return null;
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

// Preview and write must agree about which package can load the plugin. A workspace config
// cannot rely on a dependency installed only in a child package.
function setupContext(cwd, env) {
  const dir = resolve(cwd);
  const root = projectRoot(dir, dir);
  const pkg = readPackage(dir);
  const names = pkg?.names ?? new Set();
  const tool = detectTool(names, env, root);
  const configs = tool === "eslint" ? ESLINT_CONFIGS : tool === "oxlint" ? OXLINT_CONFIGS : null;
  const found = configs && upward(dir, configIn(configs));
  const base = found ? projectRoot(dirname(found), dirname(found)) : root;
  const pm = detectPackageManager(base);
  const dependency = setupDependency(base, tool);
  const installed = Boolean(dependency);
  const installAt = base === root ? "" : ` in ${pathFrom(dir, base)}`;
  return { dir, root, pkg, names, tool, pm, found, dependency, installed, installAt };
}

/**
 * Tailored setup instructions for the project in `cwd` (`--init`), without modifying any project files:
 * the linter's (linterGuide()) and the pull request check, which comes first where there is no linter.
 */
export function initGuide(cwd = process.cwd(), env = process.env) {
  const context = setupContext(cwd, env);
  const { dir, names, tool, found } = context;
  const guide = linterGuide(context);
  const check = pullRequestCheck(context, env);
  if (!check) return guide;
  if (tool !== "oxlint" || found || hasDependency(dir, names, "oxlint")) return `${guide}\n\n${check}`;
  return `This project has no oxlint or ESLint, so start with the check that needs neither.\n\n${check}\n\nFor warnings in your editor too, add a linter:\n\n${guide}`;
}

/**
 * What tells of the check for the images a lint can't warn on, or null where a workflow has it already.
 * Biome's own setup is a check of every image.
 */
function pullRequestCheck({ dir, tool }, env) {
  if (tool === "biome" || checkedInCi(dir)) return null;
  return `To catch heavy images on GitHub pull requests, also those named in Markdown, CSS or templates, add the image check. This prints it, and with --write creates it:\n   ${runner(env, dir)} --init --ci`;
}

/** The install and config snippet for the linter setupContext() found: Vite+, ESLint, Biome or oxlint. */
function linterGuide({ dir, root, pkg, names, tool, pm, found, dependency, installed, installAt }) {
  const lines = [];

  if (tool === "biome") {
    lines.push("oxlint-plugin-slimdeer setup (Biome)");
    if (!installed) lines.push("", `1. Install${installAt}:`, ...pm.installPlugin);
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
    const config = viteConfig(root);
    lines.push("oxlint-plugin-slimdeer setup (Vite+)");
    if (!installed) lines.push("", `1. Install${installAt}:`, "   vp install -D oxlint-plugin-slimdeer");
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
    // the config that governs this folder, maybe a workspace's above it
    const specifier = dependency ?? "oxlint-plugin-slimdeer";
    const legacy = found ? null : upward(dir, legacyIn);
    const commonjs = usesCommonJS(found, found ? readPackage(dirname(found))?.type : pkg?.type);
    lines.push("oxlint-plugin-slimdeer setup (ESLint)");
    if (!installed) lines.push("", `1. Install${installAt}:`, ...pm.installPlugin);
    // ESLint 9 and later read only a flat config, and a new one would leave the old one unread
    const old = legacy && pathFrom(dir, legacy.file);
    const step = !legacy
      ? found ? `Merge into ${pathFrom(dir, found)}` : commonjs ? "Create eslint.config.cjs" : "Create eslint.config.mjs"
      : legacy.key
        ? `Move the ${legacy.key} in ${old} to a flat config first (ESLint 9 reads no other), then add to it`
        : `Move ${old} to a flat config first (ESLint 9 reads no other; ${pm.exec(`@eslint/migrate-config ${old}`)} does it), then add to it`;
    lines.push(
      "",
      `${installed ? "1" : "2"}. ${step}:`,
      commonjs ? `   const slimdeer = require("${specifier}").default;` : `   import slimdeer from "${specifier}";`,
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
  const config = found ? pathFrom(dir, found) : ".oxlintrc.json";
  const parsed = found && /\.jsonc?$/.test(found) ? jsonObject(readFileSync(found, "utf8"), parseJsonc) : null;
  const { rule, hasPlugin, setting } = oxlintSetup(found, parsed);
  lines.push("oxlint-plugin-slimdeer setup (oxlint)");
  if (!installed || !hasOxlint) {
    lines.push("", `1. Install${installAt}:`);
    if (!hasOxlint) lines.push(`   ${pm.addExact("oxlint")}`);
    if (!installed) lines.push(...pm.installPlugin);
  }
  const step = !installed || !hasOxlint ? 2 : 1;
  lines.push(
    "",
    `${step}. ${found ? `Merge into ${config} (${hasPlugin ? "keep the existing plugin" : "add under jsPlugins"} and use your existing rules object)` : `Create ${config}`}:`,
    "   {",
    ...(!hasPlugin ? ['     "jsPlugins": ["oxlint-plugin-slimdeer"],'] : []),
    `     "rules": { ${JSON.stringify(rule)}: ${JSON.stringify(setting ?? "warn")} }`,
    "   }",
    "",
    `${step + 1}. Lint:`,
    `   ${pm.exec("oxlint")}`,
  );
  return lines.join("\n");
}

/**
 * Applies the detected configuration on disk (`--init --write`): merges into the `.oxlintrc.json`
 * that governs `cwd` (a workspace's above it too) or creates one, creates `eslint.config.mjs`/`.cjs`
 * (with JSX parsing when JSX is present) where no ESLint config governs it, or adds `check:images` to
 * `package.json` for Biome. Returns { text, done }: done is false where it wrote nothing and a step is
 * left to do by hand (a config in code, with comments or not JSON, an old-style ESLint config), which
 * the text, starting "Nothing written:", says before the guide. It writes nothing it can't merge.
 */
export function writeInit(cwd = process.cwd(), env = process.env) {
  const context = setupContext(cwd, env);
  const { text, done } = writeLinter(context, cwd, env);
  // where a step is left, the guide in the text says it
  const check = done && pullRequestCheck(context, env);
  return { text: check ? `${text}\n\n${check}` : text, done };
}

function writeLinter({ dir, root, pkg, names, tool, pm, found, dependency, installed, installAt }, cwd, env) {
  const manual = (why) => ({ text: `Nothing written: ${why}. To set it up by hand:\n\n${initGuide(cwd, env)}`, done: false });

  if (tool === "oxlint") {
    // a config of its own here would replace the one that governs this folder (oxlint's nested configs)
    const full = found ?? join(root, ".oxlintrc.json");
    const shown = pathFrom(dir, full);
    const hasOxlint = hasDependency(dir, names, "oxlint");
    const missingPkgs = [...(!hasOxlint ? [pm.exactFlag, "oxlint"] : []), ...(!installed ? ["oxlint-plugin-slimdeer"] : [])].filter(Boolean);
    const installHint = missingPkgs.length
      ? `\nNext, install${installAt}: ${pm.addDev(missingPkgs.join(" "))}\nThen lint: ${pm.exec("oxlint")}`
      : `\nRun: ${pm.exec("oxlint")}`;
    if (!found) {
      const created = { jsPlugins: ["oxlint-plugin-slimdeer"], rules: { [RULE]: "warn" } };
      writeFileSync(full, `${JSON.stringify(created, null, 2)}\n`);
      return { text: `Created ${shown} with ${RULE}.${installHint}`, done: true };
    }
    if (!/\.jsonc?$/.test(full)) return manual(`${shown} is code, which --write doesn't edit`);
    const raw = readFileSync(full, "utf8");
    const parsed = jsonObject(raw, parseJsonc);
    if (!parsed) return manual(`${shown} is not a JSON object`);
    const { hasPlugin, rule, setting } = oxlintSetup(full, parsed);
    if (hasPlugin && setting !== undefined) return { text: `Nothing written: ${shown} already configures ${rule}.${installHint}`, done: true };
    // rewritten as JSON, a JSONC file's comments and trailing commas would go
    if (!jsonObject(raw, JSON.parse)) return manual(`${shown} has comments or trailing commas, which rewriting it would drop`);
    const list = Array.isArray(parsed.jsPlugins) ? parsed.jsPlugins : null;
    const rules = object(parsed.rules);
    // of a kind oxlint doesn't take, which the new ones replace
    const wrong = (!list && parsed.jsPlugins !== undefined) || (!rules && parsed.rules !== undefined);
    const add = wrong ? rewrite : insert;
    let text = raw;
    if (!hasPlugin) {
      const entry = '"oxlint-plugin-slimdeer"';
      parsed.jsPlugins = [...(list ?? []), "oxlint-plugin-slimdeer"];
      text = add(text, parsed, list ? entry : `"jsPlugins": [${entry}]`);
    }
    if (setting === undefined) {
      const entry = `${JSON.stringify(rule)}: "warn"`;
      parsed.rules = { ...rules, [rule]: "warn" };
      text = add(text, parsed, rules ? entry : `"rules": { ${entry} }`);
    }
    writeFileSync(full, text);
    return { text: `Updated ${shown} with ${rule}.${installHint}`, done: true };
  }

  if (tool === "eslint") {
    const specifier = dependency ?? "oxlint-plugin-slimdeer";
    const installHint = !installed ? `\nNext, install${installAt}: ${pm.addDev("oxlint-plugin-slimdeer")}\nThen lint: ${pm.exec("eslint .")}` : `\nRun: ${pm.exec("eslint .")}`;
    const legacy = !found && upward(dir, legacyIn);
    if (legacy) return manual(`${pathFrom(dir, legacy.file)}${legacy.key ? `'s ${legacy.key}` : ""} is an old-style ESLint config, which ESLint 8.57 and later stop reading once an eslint.config file is there`);
    const target = pkg?.type === "commonjs" ? "eslint.config.cjs" : "eslint.config.mjs";
    const jsxEntry = projectUsesJsx(root, names)
      ? '  { files: ["**/*.{js,mjs,cjs,jsx}"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },\n'
      : "";
    const content = target.endsWith(".cjs")
      ? `const slimdeer = require("${specifier}").default;\n\nmodule.exports = [\n${jsxEntry}  slimdeer.configs.recommended,\n];\n`
      : `import slimdeer from "${specifier}";\n\nexport default [\n${jsxEntry}  slimdeer.configs.recommended,\n];\n`;
    if (found) {
      const shown = pathFrom(dir, found);
      const verify = `\n\nVerify with ${pm.exec("eslint --print-config src/index.js")} using a file you lint in place of src/index.js. Look for ${RULE} at warning or error severity.`;
      if (found === join(root, target) && readFileSync(found, "utf8").replaceAll("\r\n", "\n") === content) {
        return { text: `Nothing written: ${shown} matches Slimdeer's starter config.${installHint}${verify}`, done: true };
      }
      const guide = manual(`${shown} is code, which --write doesn't edit. Check whether the rule is enabled before adding it`);
      return { ...guide, text: guide.text + verify };
    }
    const tsFiles = projectFiles(root, [".ts", ".tsx", ".mts", ".cts"], 0, Infinity);
    const tsHint = tsFiles.length ? "\nNote: TypeScript files detected. Add typescript-eslint's parser so ESLint lints .ts/.tsx files too." : "";
    writeFileSync(join(root, target), content);
    return { text: `Created ${pathFrom(dir, join(root, target))} with slimdeer.configs.recommended.${installHint}${tsHint}`, done: true };
  }

  if (tool === "biome") {
    const pkgPath = join(root, "package.json");
    if (!existsSync(pkgPath)) return manual("there is no package.json here to add the script to");
    const shown = pathFrom(dir, pkgPath);
    const raw = readFileSync(pkgPath, "utf8");
    const parsed = jsonObject(raw, JSON.parse);
    if (!parsed) return manual(`${shown} is not a JSON object`);
    parsed.scripts = { ...object(parsed.scripts) };
    if (parsed.scripts["check:images"]) return { text: `Nothing written: ${shown} already defines "check:images".`, done: true };
    parsed.scripts["check:images"] = "oxlint-plugin-slimdeer --check";
    writeFileSync(pkgPath, rewrite(raw, parsed));
    return { text: `Added "check:images" script to ${shown}.${!installed ? `\nNext, install${installAt}: ${pm.addDev("oxlint-plugin-slimdeer")}` : `\nRun: ${pm.run("check:images")}`}`, done: true };
  }

  return manual(`Vite+ keeps its lint settings in ${viteConfig(root)}, which is code --write doesn't edit`);
}

/** Print a complete, report-only pull request workflow, or install it without replacing another job. */
export function initCi(cwd = process.cwd(), write = false) {
  const workflow = readFileSync(new URL("./images.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");
  if (!write) return { text: workflow.trimEnd(), done: true };
  const dir = resolve(cwd);
  let folder = gitRoot(dir) ?? workspaceRoot(dir) ?? projectRoot(dir, dir);
  for (const part of [".github", "workflows"]) {
    folder = join(folder, part);
    try {
      mkdirSync(folder);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    if (!lstatSync(folder).isDirectory()) return { text: `Nothing written: ${pathFrom(dir, folder)} must be a directory of its own.`, done: false };
  }
  const file = join(folder, "images.yml");
  const existing = configIn(["images.yml", "images.yaml"])(folder);
  if (existing) {
    const shown = pathFrom(dir, existing);
    const same = lstatSync(existing).isFile() && readFileSync(existing, "utf8").replaceAll("\r\n", "\n") === workflow;
    return same ? { text: `Nothing written: ${shown} already contains the image check.`, done: true }
      : { text: `Nothing written: ${shown} already exists. Run --init --ci to see the workflow and merge it by hand.`, done: false };
  }
  writeFileSync(file, workflow, { flag: "wx" });
  return { text: `Created ${pathFrom(dir, file)}. Commit it to report image savings on pull requests. Findings leave the check green. An incomplete check fails.`, done: true };
}

/** The top of the git repository `dir` is in, or null. */
function gitRoot(dir) {
  const git = upward(dir, configIn([".git"]));
  return git && dirname(git);
}

/** Whether a GitHub workflow of the repository runs this package, as the Action or as a command. */
function checkedInCi(dir) {
  const folder = join(gitRoot(dir) ?? dir, ".github", "workflows");
  try {
    return readdirSync(folder).some((name) => /\.ya?ml$/.test(name) && readFileSync(join(folder, name), "utf8").includes("-plugin-slimdeer"));
  } catch {
    // no workflows, or none that can be read
    return false;
  }
}

/** The Vite config in `root`, or the name to create one under. */
function viteConfig(root) {
  return ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs"].find((file) => existsSync(join(root, file))) ?? "vite.config.ts";
}

/**
 * Copies the bundled `skills/oxlint-plugin-slimdeer/SKILL.md` into `.agents/skills/oxlint-plugin-slimdeer/SKILL.md`
 * in the project (or git/workspace) root so coding agents can use it on Node 20+ with zero external
 * installer, and into `.claude/skills/` too where the root has a `.claude` folder (Claude Code reads
 * skills there). A SKILL.md that differs from this one, edited maybe, is replaced only with `force`.
 * Returns { text, done }, as writeInit() does.
 */
export function writeSkill(cwd = process.cwd(), { force = false } = {}) {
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
  const kept = [];
  for (const dest of targets) {
    const shown = pathFrom(dir, dest) || ".agents/skills/oxlint-plugin-slimdeer/SKILL.md";
    const now = existsSync(dest) ? readFileSync(dest, "utf8") : null;
    if (now === content) current.push(shown);
    else if (now !== null && !force) kept.push(shown);
    else {
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, content);
      written.push(shown);
    }
  }
  const lines = [
    ...(written.length ? [`Installed agent skill to ${written.join(" and ")}.`] : []),
    ...(current.length ? [`The agent skill is already up to date at ${current.join(" and ")}.`] : []),
    ...kept.map((shown) => `${shown} differs from the SKILL.md this version brings (edited, or another version's), so it was left as it is; --init --skill --force replaces it.`),
  ];
  const text = lines.join("\n");
  return { text: written.length ? text : `Nothing written: ${text.replace(/^The /, "the ")}`, done: kept.length === 0 };
}

/**
 * `raw`, a JSON file's text, with `entry` added at the end of one of its lists so that it reads as
 * `value`, and the rest left as it is; else all of it written again (rewrite()), as a file on one line is.
 */
function insert(raw, value, entry) {
  const wanted = JSON.stringify(value);
  const lists = raw.trim().includes("\n") ? raw.matchAll(/[}\]]/g) : [];
  // only the end of the right list gives `value`, so no parser of our own has to find it
  for (const { 0: bracket, index } of lists) {
    const before = raw.slice(0, index).trimEnd();
    const gap = raw.slice(before.length, index);
    const empty = /[{[]$/.test(before);
    const close = /\r?\n[ \t]*$/.exec(gap)?.[0];
    const pad = bracket === "}" ? " " : "";
    const added = close ? `${empty ? "" : ","}${close}${indentOf(raw)}${entry}${close}` : empty ? `${pad}${entry}${pad}` : `, ${entry}${gap}`;
    const text = `${before}${added}${raw.slice(index)}`;
    if (JSON.stringify(jsonObject(text, JSON.parse)) === wanted) return text;
  }
  return rewrite(raw, value);
}

/** The indent of a JSON file's text: its first indented line's, of spaces or tabs alone, as \s would take a CRLF's \n along. */
function indentOf(raw) {
  return /^[ \t]+(?=\S)/m.exec(raw)?.[0] ?? "  ";
}

/**
 * `value` as JSON in place of `raw`, a JSON file's text, in its style: its byte order mark, its
 * indent, its line ends, and its last line end or none.
 */
function rewrite(raw, value) {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const eol = raw.includes("\r\n") ? "\r\n" : "\n";
  const end = raw.endsWith("\n") ? eol : "";
  return `${bom}${JSON.stringify(value, null, indentOf(raw)).replace(/\n/g, eol)}${end}`;
}

/** `raw`, a JSON file's text, as `parse` reads it past any byte order mark: an object, or null. */
function jsonObject(raw, parse) {
  try {
    return object(parse(raw.replace(/^\uFEFF/, "")));
  } catch {
    return null;
  }
}

/**
 * The first thing `find(folder)` gives for a folder from `dir` up to the highest whose lint config can
 * govern `dir`: the git repository's top, else the workspace's root, else the package's. Null if none.
 */
function upward(dir, find) {
  let top = workspaceRoot(dir) ?? projectRoot(dir, dir);
  for (let folder = dir; dirname(folder) !== folder; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) {
      top = folder;
      break;
    }
  }
  for (let folder = dir; ; folder = dirname(folder)) {
    const found = find(folder);
    if (found) return found;
    if (folder === top || dirname(folder) === folder) return null;
  }
}

/** A finder for upward(): the full path of the first of `names` in a folder. */
function configIn(names) {
  return (folder) => {
    const name = names.find((file) => existsSync(join(folder, file)));
    return name ? join(folder, name) : null;
  };
}

/** A finder for upward(): a folder's old-style ESLint config, { file } or package.json's { file, key }. */
function legacyIn(folder) {
  const file = configIn(ESLINTRC)(folder);
  if (file) return { file };
  return manifest(folder)?.eslintConfig === undefined ? null : { file: join(folder, "package.json"), key: "eslintConfig" };
}

/** Whether the ESLint config `file` (a full path, or none for one to create) is CommonJS, its package's `type` given. */
function usesCommonJS(file, type) {
  if (!file) return type === "commonjs";
  if (!file.endsWith("eslint.config.js")) return file.endsWith(".cjs") || file.endsWith(".cts");
  if (type) return type === "commonjs";
  // Node tries the CommonJS wrapper first in a typeless package. Only parse the config here.
  try {
    compileFunction(readFileSync(file, "utf8"), ["exports", "require", "module", "__filename", "__dirname"]);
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

// The config can import its own direct dependency or one from the workspace. With isolated
// installs the main plugin can be private to the ESLint wrapper.
function setupDependency(cwd, tool) {
  const candidates = tool === "eslint" ? ["oxlint-plugin-slimdeer", "eslint-plugin-slimdeer"] : ["oxlint-plugin-slimdeer"];
  const names = readPackage(cwd)?.names;
  const own = candidates.find((name) => names?.has(name));
  if (own) return own;
  const ws = workspaceRoot(cwd);
  const inherited = ws && readPackage(ws)?.names;
  return candidates.find((name) => inherited?.has(name));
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
    const name = typeof pmField === "string" ? pmField.split("@")[0] : pinnedManager(dir);
    if (Object.hasOwn(MANAGERS, name)) {
      kind = name;
      break;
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
  const add = kind === "pnpm" && existsSync(join(root, "pnpm-workspace.yaml")) ? `${pm.add} --workspace-root` : pm.add;
  return {
    exactFlag: pm.exactFlag,
    addDev: (pkgs) => `${add} ${pkgs}`,
    // the guide's lines for the plugin
    installPlugin: [
      `   ${add} oxlint-plugin-slimdeer`,
      ...(kind === "pnpm" ? ["   (pnpm 12 asks you to approve its `skills`: that is the skill for coding agents, not a script. The lint works without it.)"] : []),
    ],
    addExact: (pkg) => `${add} ${pm.exactFlag} ${pkg}`,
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
