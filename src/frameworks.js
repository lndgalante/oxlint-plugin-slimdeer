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
    // unoptimized serves the file as it is, and so may a loader of its own or spread props
    serves: (attribute) => attribute.type === "JSXAttribute" && attribute.name.name !== "loader" && (attribute.name.name !== "unoptimized" || isFalse(attribute.value)),
    config: { files: ["next.config.js", "next.config.mjs", "next.config.cjs", "next.config.ts", "next.config.mts"], off: /\b(?:unoptimized|loaderFile)\b/ },
  },
  {
    name: "astro:assets",
    modules: new Set(["astro:assets"]),
    exports: new Set(["Image", "Picture"]),
    serves: (attribute) => attribute.type === "JSXAttribute",
    config: { files: ["astro.config.mjs", "astro.config.js", "astro.config.ts", "astro.config.mts", "astro.config.cjs"], off: /\bpassthroughImageService\b/ },
  },
  {
    name: "@nuxt/image",
    modules: new Set(["@nuxt/image", "#components"]),
    exports: new Set(["NuxtImg", "NuxtPicture"]),
    serves: (attribute) => attribute.type === "JSXAttribute" && !(attribute.name.name === "provider" && isString(attribute.value, "none")),
    // Nuxt registers its components for every file: a project that depends on it renders them unimported
    global: "@nuxt/image",
  },
];

/**
 * The image components one linted file (`context`) imports, for a project that depends on
 * `depends`, with its framework configs looked for in `folders`, nearest first: `ImportDeclaration`
 * notes each import, and `reencoded(found)` says which of the images `found` ([{ node, file, frames }])
 * a framework re-encodes, as a Map of their physical paths to its name ("next/image", "astro:assets",
 * "@nuxt/image"): those whose every mention in the file goes through that framework's component,
 * where its nearest config doesn't turn re-encoding off.
 */
export function optimizers(context, depends, folders) {
  const bound = new Map(OPTIMIZERS.map((optimizer) => [optimizer, new Map()])); // local name -> its import's identifier
  const globals = new Set(OPTIMIZERS.filter(({ global }) => global && depends.has(global)));

  // the nearest variable that holds a value named as the JSX tag `tag`, or null
  const binding = (tag) => {
    for (let scope = context.sourceCode.getScope(tag); scope; scope = scope.upper) {
      const variable = scope.set.get(tag.name);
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
  // which optimizer's component takes `node` as its whole `src` prop, if it re-encodes it, else null
  const element = (node) => {
    const attribute = node.parent?.type === "JSXExpressionContainer" ? node.parent.parent : node.parent;
    if (attribute?.type !== "JSXAttribute" || attribute.name.name !== "src") return null;
    const { name, attributes } = attribute.parent;
    const optimizer = OPTIMIZERS.find((each) => renders(name, each));
    return optimizer && attributes.every(optimizer.serves) ? optimizer.name : null;
  };
  // which optimizer renders every use of `node`, a string or the import it is the source of, or null
  const rendered = (node) => {
    if (node.parent?.type !== "ImportDeclaration") return element(node);
    const uses = context.sourceCode.getDeclaredVariables(node.parent).flatMap((variable) => variable.references);
    if (uses.length === 0) return null;
    const first = element(uses[0].identifier);
    return first && uses.every((use) => element(use.identifier) === first) ? first : null;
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
      }
    },
    reencoded(found) {
      if (globals.size === 0 && [...bound.values()].every((imports) => imports.size === 0)) return new Map();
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
