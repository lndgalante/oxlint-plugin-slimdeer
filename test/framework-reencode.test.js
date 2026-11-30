// Astro (astro:assets) and Nuxt (@nuxt/image) re-encoding notes in the lint rule.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cacheDir, key, write } from "../src/cache.js";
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

test("astro:assets Image and Picture get a re-encoding note unless passthroughImageService is configured", () => {
  const code = `
import { Image, Picture } from "astro:assets";
import hero from "./assets/hero.png";
export const A = () => <Image src={hero} alt="" />;
export const B = () => <Picture src="/hero.png" alt="" />;
`;
  const dir = cachedProject({ files: { "src/App.jsx": code }, deps: { astro: "^5.0.0" } });
  const warnings = oxlint(dir).found;
  assert.equal(warnings.length, 2);
  for (const w of warnings) assert.match(w.message, /Here astro:assets re-encodes it for visitors, so shrinking it saves repository and build size\./);

  // passthroughImageService disables the note.
  writeFileSync(join(dir, "astro.config.mjs"), "export default { image: { service: passthroughImageService() } };\n");
  for (const w of oxlint(dir).found) assert.doesNotMatch(w.message, /astro:assets re-encodes/);
});

test("@nuxt/image NuxtImg and NuxtPicture get a re-encoding note unless provider='none' or shadowed", () => {
  const dir = cachedProject({
    files: {
      "src/A.jsx": 'export const A = () => <NuxtImg src="/hero.png" alt="" />;\n',
      "src/B.jsx": 'export const B = () => <NuxtImg src="/hero.png" provider="none" alt="" />;\n',
    },
    deps: { "@nuxt/image": "^1.0.0" },
  });
  const aWarn = oxlint(dir, "src/A.jsx").found;
  assert.equal(aWarn.length, 1);
  assert.match(aWarn[0].message, /Here @nuxt\/image re-encodes it for visitors, so shrinking it saves repository and build size\./);

  const bWarn = oxlint(dir, "src/B.jsx").found;
  assert.equal(bWarn.length, 1);
  assert.doesNotMatch(bWarn[0].message, /@nuxt\/image re-encodes/);

  // Explicit import from @nuxt/image also works even without package.json dependency.
  const explicit = cachedProject({
    files: {
      "src/App.jsx": 'import { NuxtImg } from "@nuxt/image";\nexport const C = () => <NuxtImg src="/hero.png" alt="" />;\n',
    },
  });
  const cWarn = oxlint(explicit, "src/App.jsx").found;
  assert.equal(cWarn.length, 1);
  assert.match(cWarn[0].message, /Here @nuxt\/image re-encodes it for visitors/);
});
