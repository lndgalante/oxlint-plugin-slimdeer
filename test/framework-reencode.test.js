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
  assert.match(aWarn[0].message, /Here @nuxt\/image re-encodes it for visitors/);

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
        defineTemplateBodyVisitor(templateVisitor, scriptVisitor) {
          return {
            run() {
              templateVisitor.VLiteral(vLit);
              scriptVisitor["Program:exit"]();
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
