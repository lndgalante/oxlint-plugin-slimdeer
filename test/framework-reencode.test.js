// Astro (astro:assets) and Nuxt (@nuxt/image) re-encoding notes across .astro, .vue, getImage(), and JSX.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cacheDir, key, write } from "../src/cache.js";
import rule from "../src/rule.js";
import { board, oxlint, project } from "./helpers.js";

function cachedProject({ files, deps = {} }) {
  const img = board(1);
  const dir = project({
    images: [],
    options: { measure: "never" },
    files: {
      "package.json": JSON.stringify({ dependencies: deps }),
      "public/hero.png": img,
      "src/assets/hero.png": img,
      ...files,
    },
  });
  write(cacheDir(dir), key(img), { original: img.length, compressed: 1000, outcome: "hit", score: 88 });
  return dir;
}

test("astro:assets Image, Picture (.astro + JSX) and getImage() note re-encoding, while public/ strings do not", () => {
  const astroPage = `---
import { Image } from "astro:assets";
import hero from "../assets/hero.png";
---
<Image src={hero} alt="Imported" />
`;
  const getImgTs = `
import { getImage } from "astro:assets";
import hero from "./assets/hero.png";
export const optimized = await getImage({ src: hero, width: 600 });
`;
  const jsxFile = `
import { Image, Picture } from "astro:assets";
import hero from "./assets/hero.png";
export const A = () => <Image src={hero} alt="" />;
export const B = () => <Picture src="/hero.png" alt="" />;
`;
  const dir = cachedProject({
    files: {
      "src/pages/index.astro": astroPage,
      "src/endpoint.ts": getImgTs,
      "src/App.jsx": jsxFile,
    },
    deps: { astro: "^5.0.0" },
  });

  // Real .astro page: imported asset passed to <Image src={hero} /> gets the note.
  const astroWarn = oxlint(dir, "src/pages/index.astro").found;
  assert.equal(astroWarn.length, 1);
  assert.match(astroWarn[0].message, /Here astro:assets re-encodes it for visitors, so shrinking it saves repository and build size\./);

  // getImage({ src: hero }) in .ts gets the note.
  const tsWarn = oxlint(dir, "src/endpoint.ts").found;
  assert.equal(tsWarn.length, 1);
  assert.match(tsWarn[0].message, /Here astro:assets re-encodes it for visitors/);

  // In JSX: imported hero gets the note, whereas public/ "/hero.png" string does NOT (Astro serves public/ raw).
  const jsxWarns = oxlint(dir, "src/App.jsx").found;
  assert.equal(jsxWarns.length, 2);
  const importedWarn = jsxWarns.find((w) => w.message.includes("src/assets/hero.png"));
  const publicWarn = jsxWarns.find((w) => w.message.includes("public/hero.png"));
  assert.match(importedWarn.message, /Here astro:assets re-encodes it for visitors/);
  assert.doesNotMatch(publicWarn.message, /astro:assets re-encodes/);

  // passthroughImageService disables the note everywhere.
  writeFileSync(join(dir, "astro.config.mjs"), "export default { image: { service: passthroughImageService() } };\n");
  for (const w of oxlint(dir).found) assert.doesNotMatch(w.message, /astro:assets re-encodes/);
});

test("@nuxt/image NuxtImg and NuxtPicture work in .vue SFCs, Vue template ASTs, and JSX unless provider='none'", () => {
  const vueSfc = `<script setup>
import hero from "./assets/hero.png";
const raw = "/hero.png";
</script>
<template>
  <NuxtImg :src="hero" alt="" />
</template>
`;
  const dir = cachedProject({
    files: {
      "src/App.vue": vueSfc,
      "src/A.jsx": 'export const A = () => <NuxtImg src="/hero.png" alt="" />;\n',
      "src/B.jsx": 'export const B = () => <NuxtImg src="/hero.png" provider="none" alt="" />;\n',
    },
    deps: { "@nuxt/image": "^1.0.0" },
  });

  // Real .vue SFC in oxlint: `hero` passed to `<NuxtImg :src="hero" />` gets the note; unused `raw` string does not.
  const vueWarns = oxlint(dir, "src/App.vue").found;
  assert.equal(vueWarns.length, 2);
  assert.match(vueWarns.find((w) => w.message.includes("src/assets/hero.png")).message, /Here @nuxt\/image re-encodes it for visitors/);
  assert.doesNotMatch(vueWarns.find((w) => w.message.includes("public/hero.png")).message, /@nuxt\/image re-encodes/);

  const aWarn = oxlint(dir, "src/A.jsx").found;
  assert.equal(aWarn.length, 1);
  assert.match(aWarn[0].message, /Here @nuxt\/image re-encodes it for visitors, so shrinking it saves repository and build size\. With no format or size set, <NuxtImg> can still send a PNG, and then visitors download less too\. Run/);

  const bWarn = oxlint(dir, "src/B.jsx").found;
  assert.equal(bWarn.length, 1);
  assert.doesNotMatch(bWarn[0].message, /@nuxt\/image re-encodes/);

  // nuxt.config.ts with provider: "none" disables the note.
  writeFileSync(join(dir, "nuxt.config.ts"), 'export default defineNuxtConfig({ image: { provider: "none" } });\n');
  assert.doesNotMatch(oxlint(dir, "src/App.vue").found[0].message, /@nuxt\/image re-encodes/);

  // vue-eslint-parser defineTemplateBodyVisitor integration for <template><NuxtImg src="/hero.png" /></template>.
  const vueParserDir = cachedProject({ files: {}, deps: { "@nuxt/image": "^1.0.0" } });
  const reported = [];
  const vElement = { type: "VElement", rawName: "NuxtImg" };
  const vStartTag = { type: "VStartTag", parent: vElement, attributes: [] };
  const vAttr = { type: "VAttribute", directive: false, key: { name: "src" }, parent: vStartTag };
  const vLit = { type: "VLiteral", value: "/hero.png", loc: { start: { line: 2, column: 12 }, end: { line: 2, column: 23 } }, range: [12, 23], parent: vAttr };
  vStartTag.attributes.push(vAttr);

  const visitors = rule.create({
    id: "slimdeer/compressible-image",
    options: [{ measure: "never" }],
    settings: {},
    cwd: vueParserDir,
    filename: join(vueParserDir, "src/Page.vue"),
    sourceCode: {
      text: '<template>\n  <NuxtImg src="/hero.png" />\n</template>\n',
      ast: { type: "Program" },
      getAllComments: () => [],
      getText: () => '"/hero.png"',
      getLocFromIndex: () => ({ line: 2, column: 12 }),
      getScope: () => ({ set: new Map(), upper: null }),
      getDeclaredVariables: () => [],
      parserServices: {
        // as vue-eslint-parser does: the template is walked when the script's trigger node is, by
        // default at its Program:exit, after the script's own handler (test/eslint.test.js runs the real one)
        defineTemplateBodyVisitor(templateVisitor, scriptVisitor, { templateBodyTriggerSelector = "Program:exit" } = {}) {
          return {
            run() {
              if (templateBodyTriggerSelector === "Program") templateVisitor.VLiteral(vLit);
              scriptVisitor["Program:exit"]();
              if (templateBodyTriggerSelector === "Program:exit") templateVisitor.VLiteral(vLit);
            },
          };
        },
      },
    },
    report: (item) => reported.push(item),
  });
  visitors.run();
  assert.equal(reported.length, 1);
  assert.match(reported[0].data.note, /Here @nuxt\/image re-encodes it for visitors/);
});

test("vite-imagetools queries, @sveltejs/enhanced-img, Vue 3.4 :src shorthand, and package.json#imports work", () => {
  const vueShorthand = `<script setup>
import src from "#assets/hero.png";
</script>
<template>
  <NuxtImg :src alt="" />
</template>
`;
  const svelteFile = `<script>
  import hero from "./assets/hero.png";
  import byQuery from "./assets/hero.png?enhanced";
  export const q = byQuery;
</script>
<enhanced:img src={hero} alt="Hero" />
`;
  const imagetoolsFile = `
import transformed from "#assets/hero.png?w=800&format=webp";
import exactLogo from "#logo.png";
export { transformed, exactLogo };
`;
  const img2 = board(2);
  const dir = cachedProject({
    files: {
      "package.json": JSON.stringify({
        dependencies: { "@nuxt/image": "^1.0.0", "vite-imagetools": "^7.0.0", "@sveltejs/enhanced-img": "^0.4.0" },
        imports: { "#assets/*": "./src/assets/*", "#logo.png": "./public/logo.png" },
      }),
      "public/logo.png": img2,
      "src/Shorthand.vue": vueShorthand,
      "src/Page.svelte": svelteFile,
      "src/imagetools.js": imagetoolsFile,
    },
  });
  write(cacheDir(dir), key(img2), { original: img2.length, compressed: 1000, outcome: "hit", score: 88 });

  // Vue 3.4 :src shorthand + #assets/* package.json subpath import
  const vueWarns = oxlint(dir, "src/Shorthand.vue").found;
  assert.equal(vueWarns.length, 1);
  assert.match(vueWarns[0].message, /Here @nuxt\/image re-encodes it for visitors/);

  // Svelte <enhanced:img src={hero} /> and ?enhanced query import
  const svelteWarns = oxlint(dir, "src/Page.svelte").found;
  assert.equal(svelteWarns.length, 1);
  assert.match(svelteWarns[0].message, /Here @sveltejs\/enhanced-img re-encodes it for visitors/);

  // vite-imagetools ?w=800&format=webp notes re-encoding, while plain #logo exact subpath import does not
  const itWarns = oxlint(dir, "src/imagetools.js").found;
  assert.equal(itWarns.length, 2);
  assert.match(itWarns.find((w) => w.message.startsWith("hero.png")).message, /Here vite-imagetools re-encodes it for visitors/);
  assert.doesNotMatch(itWarns.find((w) => w.message.startsWith("logo.png")).message, /re-encodes it for visitors/);
});

test("@sveltejs/enhanced-img alone runs vite-imagetools' directives, and says so of them", () => {
  const files = { "src/hero.js": 'export { default } from "./assets/hero.png?w=1200;2400&format=avif;webp;png&as=picture";\n' };
  const [warning] = oxlint(cachedProject({ files, deps: { "@sveltejs/enhanced-img": "^1.0.0" } })).found;
  assert.match(warning.message, /Here @sveltejs\/enhanced-img re-encodes it for visitors/);
  assert.doesNotMatch(oxlint(cachedProject({ files })).found[0].message, /re-encodes/);
});

test("Svelte markup under svelte-eslint-parser gets its warnings, with the note for <enhanced:img>", () => {
  const dir = cachedProject({ files: {}, deps: { "@sveltejs/enhanced-img": "^1.0.0" } });
  // the notes of the warnings for one attribute, as that parser gives it: its texts, null for a {tag}
  const notes = (tag, key, ...texts) => {
    const attribute = { type: "SvelteAttribute", key: { type: "SvelteName", name: key }, parent: { type: "SvelteStartTag", parent: { type: "SvelteElement", name: { type: "SvelteName", name: tag } } } };
    const at = { line: 1, column: 5 };
    attribute.value = texts.map((value) => ({ type: value === null ? "SvelteMustacheTag" : "SvelteLiteral", value, loc: { start: at, end: at }, range: [5, 5], parent: attribute }));
    const reported = [];
    const visitors = rule.create({
      id: "slimdeer/compressible-image",
      options: [{ measure: "never" }],
      settings: {},
      cwd: dir,
      filename: join(dir, "src/Page.svelte"),
      sourceCode: { text: ".png", ast: { type: "Program" }, getAllComments: () => [], getText: () => texts.join(""), getLocFromIndex: () => at },
      report: (item) => reported.push(item.data.note),
    });
    for (const node of attribute.value) if (node.type === "SvelteLiteral") visitors.SvelteLiteral(node);
    visitors["Program:exit"]();
    return reported;
  };
  assert.deepEqual(notes("img", "src", "/hero.png"), [""]);
  assert.deepEqual(notes("div", "style", "background: url(/hero.png); color: ", null), [""]);
  assert.deepEqual(notes("img", "src", null, "/hero.png"), [""]);
  assert.deepEqual(notes("img", "src", "/hero.png?v=", null), [""]);
  // built at runtime: public/hero.png is another image
  assert.deepEqual(notes("img", "src", "/img/", null, "/hero.png"), []);
  assert.deepEqual(notes("img", "src", null, "/", null, "/hero.png"), []);
  const [note] = notes("enhanced:img", "src", "./assets/hero.png?w=800");
  assert.match(note, /Here @sveltejs\/enhanced-img re-encodes it for visitors/);
});

test("only what Vite imports goes through vite-imagetools: a public/ path with a query is served as it is", () => {
  const dir = cachedProject({
    files: {
      "src/Public.jsx": 'export const A = () => <img src="/hero.png?w=800" />;\n',
      "src/imports.js": [
        'import a from "./assets/hero.png?w=800";',
        'export const b = new URL("./assets/hero.png?w=400&format=webp", import.meta.url);',
        'export const c = import("./assets/hero.png?w=200");',
        "export { a };",
        "",
      ].join("\n"),
    },
    deps: { "vite-imagetools": "^7.0.0" },
  });
  const [served] = oxlint(dir, "src/Public.jsx").found;
  assert.match(served.message, /^hero\.png could be/);
  assert.doesNotMatch(served.message, /re-encodes/);
  const imports = oxlint(dir, "src/imports.js").found;
  assert.equal(imports.length, 1);
  assert.match(imports[0].message, /Here vite-imagetools re-encodes it for visitors/);
});

test("a use the markup makes outside an optimizer, in a nested Vue <template> or beside the frontmatter's, drops the note", () => {
  const vue = (inner) => `<script setup>\nimport hero from "./assets/hero.png";\n</script>\n\n<template>\n  <div>\n    <template v-if="wide">\n      <NuxtImg :src="hero" />\n    </template>\n    ${inner}\n  </div>\n</template>\n`;
  const astro = (markup) => `---\nimport { Image, getImage } from "astro:assets";\nimport hero from "../assets/hero.png";\nconst og = await getImage({ src: hero });\n---\n<meta property="og:image" content={og.src} />\n${markup}\n`;
  const dir = cachedProject({
    files: {
      "src/Raw.vue": vue('<img :src="hero" />'),
      "src/Nuxt.vue": vue('<NuxtImg :src="hero" />'),
      "src/pages/raw.astro": astro('<img src={hero.src} alt="" />'),
      "src/pages/image.astro": astro('<Image src={hero} alt="" />'),
    },
    deps: { "@nuxt/image": "^1.0.0", astro: "^5.0.0" },
  });
  const note = (file) => {
    const [found] = oxlint(dir, file).found;
    assert.match(found.message, /^hero\.png could be/, file);
    return /re-encodes it for visitors/.test(found.message);
  };
  assert.equal(note("src/Raw.vue"), false);
  assert.equal(note("src/Nuxt.vue"), true);
  assert.equal(note("src/pages/raw.astro"), false);
  assert.equal(note("src/pages/image.astro"), true);
});
