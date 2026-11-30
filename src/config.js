// Reads slimdeer's rule options and cacheDir from an oxlint config file (.oxlintrc.json / .jsonc),
// following relative `extends` chains, so `--check --config` and `--review --config` use the same
// target, thresholds, exclusions and cache folder as the lint rule.
import { readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { OLD_RULE, OLD_SETTINGS } from "./compat.js";
import { plain } from "./shrink.js";
import { parseJsonc } from "./tsconfig.js";

const RULE = "slimdeer/compressible-image";
const PACKAGE = "oxlint-plugin-slimdeer";

/**
 * Loads `{ target, minSavedBytes, minSavedPercent, exclude, cacheDir }` from an oxlint JSON/JSONC
 * config file at `file`. Only keys set in the config (or its relative `extends` chain) are present.
 */
export function loadConfig(file) {
  const full = resolve(file);
  const merged = readChain(full, new Set());
  const pluginName = renamedPlugin(merged.jsPlugins) ?? "slimdeer";
  const ruleNames = [...new Set([`${pluginName}/compressible-image`, RULE, OLD_RULE])];
  const rules = merged.rules && typeof merged.rules === "object" && !Array.isArray(merged.rules) ? merged.rules : {};
  const entry = ruleNames.map((name) => rules[name]).find((value) => value !== undefined);
  const rawOptions = Array.isArray(entry) && entry.length >= 2 && entry[1] && typeof entry[1] === "object" && !Array.isArray(entry[1]) ? entry[1] : {};

  const out = {};
  if ("target" in rawOptions) {
    const value = rawOptions.target;
    if (value === "auto") out.target = undefined;
    else if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100) out.target = value;
    else throw new Error(`${file}: target must be "auto" or a number from 0 to 100`);
  }
  if ("minSavedBytes" in rawOptions) {
    const value = rawOptions.minSavedBytes;
    if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw new Error(`${file}: minSavedBytes must be a nonnegative integer`);
    out.minSavedBytes = value;
  }
  if ("minSavedPercent" in rawOptions) {
    const value = rawOptions.minSavedPercent;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) throw new Error(`${file}: minSavedPercent must be a number from 0 to 100`);
    out.minSavedPercent = value;
  }
  if ("exclude" in rawOptions) {
    const value = rawOptions.exclude;
    if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.trim().length > 0)) throw new Error(`${file}: exclude must be an array of non-empty strings`);
    out.exclude = [...value];
  }

  const settings = merged.settings && typeof merged.settings === "object" && !Array.isArray(merged.settings) ? merged.settings : {};
  const pluginSettings = settings[pluginName] ?? settings.slimdeer ?? settings[OLD_SETTINGS];
  if (pluginSettings && typeof pluginSettings === "object" && !Array.isArray(pluginSettings) && typeof pluginSettings.cacheDir === "string" && pluginSettings.cacheDir.trim()) {
    out.cacheDir = pluginSettings.cacheDir;
  }
  return out;
}

/** Merges a config and its relative `extends` chain; later entries win. */
function readChain(file, seen) {
  if (seen.has(file)) return {};
  seen.add(file);
  const config = parseConfig(file);
  let base = {};
  const extended = typeof config.extends === "string" ? [config.extends] : Array.isArray(config.extends) ? config.extends : [];
  for (const spec of extended) {
    if (typeof spec !== "string" || (!spec.startsWith(".") && !spec.startsWith("/"))) continue;
    const target = resolveExtends(dirname(file), spec);
    if (target) base = merge(base, readChain(target, new Set(seen)));
  }
  return merge(base, config);
}

function merge(base, own) {
  const object = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : null);
  return {
    jsPlugins: own.jsPlugins ?? base.jsPlugins,
    rules: { ...object(base.rules), ...object(own.rules) },
    settings: mergeSettings(base.settings, own.settings),
  };
}

function mergeSettings(base, own) {
  if (!base || typeof base !== "object" || Array.isArray(base)) return own;
  if (!own || typeof own !== "object" || Array.isArray(own)) return base;
  const out = { ...base };
  for (const [key, value] of Object.entries(own)) {
    if (value && typeof value === "object" && !Array.isArray(value) && out[key] && typeof out[key] === "object" && !Array.isArray(out[key])) {
      out[key] = { ...out[key], ...value };
    } else out[key] = value;
  }
  return out;
}

function renamedPlugin(jsPlugins) {
  if (!Array.isArray(jsPlugins)) return null;
  for (const plugin of jsPlugins) {
    if (plugin && typeof plugin === "object" && plugin.specifier === PACKAGE && typeof plugin.name === "string" && plugin.name) return plugin.name;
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
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file}: config must be a JSON object`);
  return parsed;
}
