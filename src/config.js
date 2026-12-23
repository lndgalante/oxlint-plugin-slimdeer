// Reads slimdeer's rule options and cacheDir from an oxlint config file (.oxlintrc.json / .jsonc),
// following relative `extends` chains, so `--check --config` and `--review --config` use the same
// target, thresholds, exclusions and cache folder as the lint rule.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import { OLD_RULE, OLD_SETTINGS } from "./compat.js";
import { must, RULE, valid } from "./options.js";
import { object } from "./project.js";
import { plain } from "./text.js";
import { parseJsonc } from "./tsconfig.js";

const PACKAGE = "oxlint-plugin-slimdeer";
// the rule's options the command takes too, in the order a config's mistakes are named
const SHARED = ["target", "minSavedBytes", "minSavedPercent", "exclude"];

/**
 * Loads `{ target, minSavedBytes, minSavedPercent, exclude, cacheDir }` from an oxlint JSON/JSONC
 * config file at `file`. Only keys set in the config (or its relative `extends` chain) are present.
 * An option the rule wouldn't take throws, naming the file. With `warn`, a function that says a
 * warning, a parent from a package that isn't installed is left out instead of throwing.
 */
export function loadConfig(file, warn) {
  const full = resolve(file);
  const merged = readChain(full, new Set(), undefined, warn);
  const pluginName = renamedPlugin(merged.jsPlugins) ?? "slimdeer";
  const ruleNames = [...new Set([`${pluginName}/compressible-image`, RULE, OLD_RULE])];
  const rules = object(merged.rules) ?? {};
  const entry = ruleNames.map((name) => rules[name]).find((value) => value !== undefined);
  const options = (Array.isArray(entry) && object(entry[1])) || {};

  const out = {};
  for (const name of SHARED) {
    if (!(name in options)) continue;
    const value = options[name];
    if (!valid(name, value)) throw new Error(`${file}: ${name} must be ${must(name)}`);
    out[name] = name === "target" && value === "auto" ? undefined : name === "exclude" ? [...value] : value;
  }
  const settings = object(merged.settings) ?? {};
  const own = object(settings[pluginName] ?? settings.slimdeer ?? settings[OLD_SETTINGS]);
  if (typeof own?.cacheDir === "string" && own.cacheDir.trim()) out.cacheDir = own.cacheDir;
  // These options only affect links in the GitHub summary. Keep them separate from
  // measurements so CLI-generated review commands work without the config file.
  const docs = own?.documentation;
  if (docs != null) {
    if (!object(docs)) throw new Error(`${file}: documentation must be an object`);
    const { basePath, components } = docs;
    if (basePath !== undefined && (typeof basePath !== "string" || !/^\/[\w./-]*$/.test(basePath) || basePath.includes("//") || basePath.split("/").some((part) => part === "." || part === ".."))) {
      throw new Error(`${file}: documentation.basePath must be a site path like /docs/`);
    }
    if (components !== undefined && (!Array.isArray(components) || !components.every((item) => typeof item === "string" && /^[A-Z][\w.]*$/.test(item)))) {
      throw new Error(`${file}: documentation.components must list MDX component names like ["Screenshot"]`);
    }
    out.documentation = { basePath, components };
  }
  if (own?.aliases != null || own?.publicDirs != null) {
    const strings = (list) => Array.isArray(list) && list.every((item) => typeof item === "string");
    const aliases = object(own.aliases);
    const links = out.documentation ??= {};
    if (aliases && Object.values(aliases).every((value) => typeof value === "string" || strings(value))) links.aliases = aliases;
    if (strings(own.publicDirs)) links.publicDirs = own.publicDirs;
  }
  return out;
}

/** Merges a config and its relative `extends` chain; later entries win. */
function readChain(file, seen, config = parseConfig(file), warn) {
  const path = realpathSync(file);
  if (seen.has(path)) throw new Error(`circular extends in ${file}`);
  seen.add(path);
  let base = {};
  const extended = typeof config.extends === "string" ? [config.extends] : Array.isArray(config.extends) ? config.extends : [];
  for (const spec of extended) {
    // oxlint takes a name with a file extension for a path, from the config's folder, with no ./ needed
    if (typeof spec !== "string" || !(spec.startsWith(".") || isAbsolute(spec) || /\.jsonc?$/.test(spec))) continue;
    const target = resolveExtends(dirname(file), spec);
    const installed = /^(?:.*[\\/])?node_modules[\\/](?:@[^\\/]+[\\/])?[^\\/]+/.exec(spec)?.[0];
    if (!target && warn && installed && !existsSync(resolve(dirname(file), installed))) {
      warn(`${file}: ${spec} isn't installed, so the check runs without its options (install dependencies before this step to use them)`);
      continue;
    }
    if (!target) throw new Error(`${file}: cannot resolve extended config ${spec}`);
    base = merge(base, readChain(target, new Set(seen), undefined, warn));
  }
  return merge(base, config);
}

function merge(base, own) {
  const plugins = [...(Array.isArray(base.jsPlugins) ? base.jsPlugins : []), ...(Array.isArray(own.jsPlugins) ? own.jsPlugins : [])];
  return {
    jsPlugins: plugins.length ? plugins : (own.jsPlugins ?? base.jsPlugins),
    rules: { ...object(base.rules), ...object(own.rules) },
    settings: mergeSettings(base.settings, own.settings),
  };
}

function mergeSettings(base, own) {
  if (!object(base)) return own;
  if (!object(own)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(own)) out[key] = object(value) && object(out[key]) ? { ...out[key], ...value } : value;
  return out;
}

/** Setup must not register a plugin a parent already named, or shadow its rule options. */
export function oxlintSetup(file, config) {
  const { jsPlugins, rules } = config ? readChain(file, new Set(), config) : {};
  const alias = renamedPlugin(jsPlugins);
  const rule = alias ? `${alias}/compressible-image` : RULE;
  const hasPlugin = Array.isArray(jsPlugins) && jsPlugins.some((entry) => entry === PACKAGE || object(entry)?.specifier === PACKAGE);
  return { rule, hasPlugin, setting: rules?.[rule] };
}

function renamedPlugin(jsPlugins) {
  if (!Array.isArray(jsPlugins)) return null;
  for (let i = jsPlugins.length - 1; i >= 0; i--) {
    const plugin = jsPlugins[i];
    if (object(plugin) && plugin.specifier === PACKAGE && typeof plugin.name === "string" && plugin.name) return plugin.name;
  }
  return null;
}

function resolveExtends(dir, spec) {
  const raw = resolve(dir, spec);
  for (const candidate of [raw, `${raw}.json`, `${raw}.jsonc`]) {
    try {
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // try next candidate
    }
  }
  return null;
}

function parseConfig(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    throw new Error(`can't read config ${file}: ${plain(error)}`);
  }
  let parsed;
  try {
    parsed = parseJsonc(text);
  } catch (error) {
    throw new Error(`invalid JSON in ${file}: ${error.message}`);
  }
  if (!object(parsed)) throw new Error(`${file}: config must be a JSON object`);
  return parsed;
}
