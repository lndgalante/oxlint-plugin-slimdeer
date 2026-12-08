// Frameworks whose image component re-encodes an image for visitors: an image a linted file passes
// only to one, as its whole `src`, still gets its warning, but one that says shrinking it saves
// repository and build size rather than what visitors download. Each framework is a row here.
import { join } from "node:path";
import { physical } from "./paths.js";
import { readProject } from "./project.js";

const OPTIMIZERS = [
  {
    name: "next/image",
    modules: new Set(["next/image", "next/legacy/image", "next/future/image"]),
    // its default export, under any name
    exports: "default",
    strings: true,
    // unoptimized serves the file as it is, and so may a loader of its own or spread props
    serves: (attribute) => attribute.type === "JSXAttribute" && attribute.name.name !== "loader" && (attribute.name.name !== "unoptimized" || isFalse(attribute.value)),
    config: { files: ["next.config.js", "next.config.mjs", "next.config.cjs", "next.config.ts", "next.config.mts"], off: /\b(?:unoptimized|loaderFile)\b/ },
  },
  {
    name: "astro:assets",
    modules: new Set(["astro:assets"]),
    exports: new Set(["Image", "Picture"]),
    functions: new Set(["getImage"]),
    // Astro passes string paths (public/) through untouched; only imported assets are re-encoded.
    strings: false,
    serves: (attribute) => attribute.type === "JSXAttribute",
    config: { files: ["astro.config.mjs", "astro.config.js", "astro.config.ts", "astro.config.mts", "astro.config.cjs"], off: /\bpassthroughImageService\b/ },
  },
  {
    name: "@nuxt/image",
    modules: new Set(["@nuxt/image", "#components"]),
    exports: new Set(["NuxtImg", "NuxtPicture"]),
    vueTags: new Set(["NuxtImg", "NuxtPicture", "nuxt-img", "nuxt-picture"]),
    strings: true,
    serves: (attribute) => attribute.type === "JSXAttribute" && !(attribute.name.name === "provider" && isString(attribute.value, "none")),
    // Nuxt registers its components for every file: a project that depends on it renders them unimported
    global: "@nuxt/image",
    config: { files: ["nuxt.config.ts", "nuxt.config.js", "nuxt.config.mjs", "nuxt.config.mts"], off: /\bprovider\s*:\s*["']none["']/ },
  },
];

/**
 * The image components one linted file (`context`, at `from`) imports, for a project that depends on
 * `depends`, with its framework configs looked for in `folders`, nearest first: `ImportDeclaration`
 * notes each import, and `reencoded(found)` says which of the images `found` ([{ node, file, frames }])
 * a framework re-encodes, as a Map of their physical paths to its name ("next/image", "astro:assets",
 * "@nuxt/image"): those whose every mention in the file goes through that framework's component or
 * helper, where its nearest config doesn't turn re-encoding off.
 */
// vite-imagetools transform directives in import/URL queries (e.g. ./hero.png?w=800&format=webp or ?webp)
const IMAGETOOLS_QUERY = /\?(?:[^#]*&)?(?:w|h|width|height|format|as|quality|webp|avif|jpeg|jpg|png|picture|srcset)(?:[=&#]|$)/i;
// @sveltejs/enhanced-img query directive (e.g. ./hero.png?enhanced)
const ENHANCED_QUERY = /\?(?:[^#]*&)?enhanced(?:[=&#]|$)/;

export function optimizers(context, depends, folders, from = "") {
  const bound = new Map(OPTIMIZERS.map((optimizer) => [optimizer, new Map()])); // local tag -> import identifier
  const calls = new Map(OPTIMIZERS.map((optimizer) => [optimizer, new Map()])); // local fn -> import identifier
  const globals = new Set(OPTIMIZERS.filter(({ global }) => global && depends.has(global)));
  const hasImagetools = depends.has("vite-imagetools");
  const hasEnhancedImg = depends.has("@sveltejs/enhanced-img");
  const ext = from.endsWith(".astro") ? ".astro" : from.endsWith(".vue") ? ".vue" : from.endsWith(".svelte") ? ".svelte" : "";

  // the nearest variable that holds a value named as `name` at `at`, or null
  const binding = (at, name = at.name) => {
    for (let scope = context.sourceCode.getScope(at); scope; scope = scope.upper) {
      const variable = scope.set.get(name);
      if (variable && variable.isValueVariable !== false) return variable;
    }
    return null;
  };
  // whether the JSX tag `tag` is a component `optimizer` renders: imported from it, or one of its global ones not shadowed
  const renders = (tag, optimizer) => {
    if (tag.type !== "JSXIdentifier") return false;
    const imports = bound.get(optimizer);
    if (imports.has(tag.name) && !/^[a-z]/.test(tag.name)) return binding(tag)?.identifiers.includes(imports.get(tag.name)) ?? false;
    return globals.has(optimizer) && optimizer.exports.has(tag.name) && binding(tag) === null;
  };
  // which optimizer's JSX or Vue template component takes `node` as its whole `src` prop, else null
  const element = (node, fromImport) => {
    if (node.type === "VLiteral" || node.parent?.type === "VExpressionContainer") return vueElement(node, fromImport);
    const attribute = node.parent?.type === "JSXExpressionContainer" ? node.parent.parent : node.parent;
    if (attribute?.type !== "JSXAttribute" || attribute.name.name !== "src") return null;
    const { name, attributes } = attribute.parent;
    const optimizer = OPTIMIZERS.find((each) => (fromImport || each.strings) && renders(name, each));
    return optimizer && attributes.every(optimizer.serves) ? optimizer.name : null;
  };
  // which optimizer's Vue <template> element (vue-eslint-parser) takes `node` as its `src` prop, else null
  const vueElement = (node, fromImport) => {
    const attribute = node.parent?.type === "VExpressionContainer" ? node.parent.parent : node.parent;
    if (attribute?.type !== "VAttribute") return null;
    const isSrc = !attribute.directive ? attribute.key.name === "src" : attribute.key.name.name === "bind" && attribute.key.argument?.name === "src";
    if (!isSrc) return null;
    const tag = attribute.parent;
    if (tag?.type !== "VStartTag") return null;
    const rawName = tag.parent?.rawName ?? "";
    const optimizer = OPTIMIZERS.find((each) => {
      if (!fromImport && !each.strings) return false;
      if (bound.get(each).has(rawName)) return true;
      return globals.has(each) && each.vueTags?.has(rawName);
    });
    if (!optimizer) return null;
    const safe = tag.attributes.every((attr) => {
      if (attr.directive) return !(attr.key.name.name === "bind" && attr.key.argument === null);
      return !(attr.key.name === "provider" && attr.value?.value === "none");
    });
    return safe ? optimizer.name : null;
  };
  // which optimizer helper call (e.g. getImage({ src: hero })) takes `identifier`, else null
  const helperCall = (identifier) => {
    const prop = identifier.parent;
    if (prop?.type !== "Property" || prop.computed || prop.value !== identifier) return null;
    const keyName = prop.key.name ?? prop.key.value;
    if (keyName !== "src") return null;
    const obj = prop.parent;
    if (obj?.type !== "ObjectExpression" || !obj.properties.every((item) => item.type === "Property")) return null;
    const call = obj.parent;
    if (call?.type !== "CallExpression" || call.arguments[0] !== obj || call.callee.type !== "Identifier") return null;
    for (const [optimizer, fnMap] of calls) {
      if (fnMap.has(call.callee.name) && binding(call.callee)?.identifiers.includes(fnMap.get(call.callee.name))) return optimizer.name;
    }
    return null;
  };
  const queryOptimizer = (node) => {
    const raw = typeof node.value === "string" ? node.value : node.value?.cooked ?? node.value?.raw ?? "";
    if (!raw.includes("?")) return null;
    if (hasEnhancedImg && ENHANCED_QUERY.test(raw)) return "@sveltejs/enhanced-img";
    if (hasImagetools && IMAGETOOLS_QUERY.test(raw)) return "vite-imagetools";
    return null;
  };
  // which optimizer renders every use of `node`, a string or the import it is the source of, or null
  const rendered = (node) => {
    const byQuery = queryOptimizer(node);
    if (byQuery) return byQuery;
    if (node.parent?.type !== "ImportDeclaration") return element(node, false);
    const variables = context.sourceCode.getDeclaredVariables(node.parent);
    const uses = variables.flatMap((variable) => variable.references);
    if (uses.length === 0) {
      if (!ext || variables.length !== 1) return null;
      return sfcTemplateUse(from, ext, variables[0].name, bound, globals, hasEnhancedImg);
    }
    const kindOf = (id) => element(id, true) ?? helperCall(id);
    const first = kindOf(uses[0].identifier);
    return first && uses.every((use) => kindOf(use.identifier) === first) ? first : null;
  };

  return {
    ImportDeclaration(node) {
      const optimizer = node.importKind === "type" ? undefined : OPTIMIZERS.find(({ modules }) => modules.has(node.source.value));
      if (!optimizer) return;
      for (const specifier of node.specifiers) {
        if (specifier.importKind === "type") continue;
        const imported = specifier.imported?.name ?? specifier.imported?.value;
        const named = optimizer.exports === "default" ? specifier.type === "ImportDefaultSpecifier" || imported === "default" : specifier.type === "ImportSpecifier" && optimizer.exports.has(imported);
        if (named) bound.get(optimizer).set(specifier.local.name, specifier.local);
        if (specifier.type === "ImportSpecifier" && optimizer.functions?.has(imported)) {
          calls.get(optimizer).set(specifier.local.name, specifier.local);
        }
      }
    },
    reencoded(found) {
      const anyBound = [...bound.values(), ...calls.values()].some((map) => map.size > 0);
      if (globals.size === 0 && !anyBound && !hasImagetools && !hasEnhancedImg) return new Map();
      const every = new Map(); // image path -> the optimizer every mention so far goes through, or null
      for (const { node, file, frames } of found) {
        const path = physical(file);
        // Optimizers pass animated PNGs through unchanged.
        const name = frames === 1 ? rendered(node) : null;
        every.set(path, !every.has(path) || every.get(path) === name ? name : null);
      }
      const used = new Set(every.values());
      const off = new Set(OPTIMIZERS.filter(({ name, config }) => config && used.has(name) && configMentions(folders, config.files, config.off)).map(({ name }) => name));
      return new Map([...every].filter(([, name]) => name !== null && !off.has(name)));
    },
  };
}

/** Whether the nearest framework config in `folders` (nearest first) matches `pattern`. */
function configMentions(folders, names, pattern) {
  for (const dir of folders) {
    for (const name of names) {
      const mentions = readProject(join(dir, name), (text) => (text === null ? null : pattern.test(text)));
      if (mentions !== null) return mentions;
    }
  }
  return false;
}

/** Whether a JSX attribute's value is the literal false: unoptimized={false}. */
function isFalse(value) {
  return value?.type === "JSXExpressionContainer" && value.expression.type === "Literal" && value.expression.value === false;
}

/** Whether a JSX attribute's value is the string literal `expected` (provider="none" or provider={"none"}). */
function isString(value, expected) {
  const literal = value?.type === "JSXExpressionContainer" ? value.expression : value;
  return literal?.type === "Literal" && literal.value === expected;
}

const TAG = /<([A-Za-z][\w$:-]*)\b((?:"[^"]*"|'[^']*'|`[^`]*`|\{[^{}]*\}|[^>])*)>/g;

/**
 * When oxlint lints only the script/frontmatter block of an `.astro`, `.vue` or `.svelte` file, checks
 * the file's template body to see if every mention of `ident` is passed as `src` to an optimizer tag.
 */
function sfcTemplateUse(file, ext, ident, bound, globals, hasEnhancedImg = false) {
  if (ext === ".svelte" && !hasEnhancedImg) return null;
  const body = readProject(file, (text) => {
    if (text === null) return null;
    if (ext === ".astro") return text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").replace(/<!--[\s\S]*?-->/g, "");
    if (ext === ".svelte") return text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/<!--[\s\S]*?-->/g, "");
    return [...text.matchAll(/<template\b[^>]*>([\s\S]*?)<\/template>/gi)].map((m) => m[1]).join("\n").replace(/<!--[\s\S]*?-->/g, "");
  });
  if (!body) return null;
  const escaped = ident.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const total = [...body.matchAll(new RegExp(`(?<![.\\w$])${escaped}(?![\\w$])`, "g"))].length;
  if (total === 0) return null;

  let matched = 0;
  let foundName = null;
  for (const [, tagName, attrs] of body.matchAll(TAG)) {
    let optimizerName = null;
    if (ext === ".svelte") {
      if (tagName === "enhanced:img") optimizerName = "@sveltejs/enhanced-img";
    } else {
      const optimizer = OPTIMIZERS.find((each) => {
        if (ext === ".astro") return each.name === "astro:assets" && bound.get(each).has(tagName);
        if (each.name !== "@nuxt/image") return false;
        return bound.get(each).has(tagName) || (globals.has(each) && each.vueTags?.has(tagName));
      });
      optimizerName = optimizer?.name ?? null;
    }
    if (!optimizerName) continue;
    if (ext === ".astro" || ext === ".svelte") {
      if (/\{\s*\.\.\./.test(attrs)) continue;
      const hits = [...attrs.matchAll(new RegExp(`\\bsrc\\s*=\\s*\\{\\s*${escaped}\\s*\\}`, "g"))].length + (ident === "src" ? [...attrs.matchAll(/\{\s*src\s*\}/g)].length : 0);
      if (!hits) continue;
      matched += hits;
    } else {
      if (/\bv-bind\s*=\s*["']/.test(attrs) || /\bprovider\s*=\s*["']none["']/.test(attrs)) continue;
      const shorthand = ident === "src" ? [...attrs.matchAll(/(?:^|\s)(?::|v-bind:)src(?=\s|\/|>|$)/g)].length : 0;
      const hits = [...attrs.matchAll(new RegExp(`(?:^|\\s)(?::|v-bind:)src\\s*=\\s*(?:"\\s*${escaped}\\s*"|'\\s*${escaped}\\s*')`, "g"))].length + shorthand;
      if (!hits) continue;
      matched += hits;
    }
    foundName = foundName === null || foundName === optimizerName ? optimizerName : false;
  }
  return foundName && matched === total ? foundName : null;
}
