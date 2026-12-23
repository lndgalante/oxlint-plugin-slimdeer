// The same rule under ESLint: CI runs this with the newest ESLint and with 9.0, which
// ignores meta.defaultOptions.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { cacheDir, key, write } from "../src/cache.js";
import { disabledAt } from "../src/directives.js";
import { readFlagged } from "../src/flagged.js";
import { board, eslint, eslintSummary, flatJpeg, handled, names, oxlint, plugin, slimdeer, project, tight } from "./helpers.js";

test("ESLint gives the same warnings as oxlint, and waits for a cold cache the same way", () => {
  const dir = project();
  const first = eslint(dir, "src");
  assert.deepEqual(names(first), ["crystal-ball.png", "diagram.png", "hero.png", "photo.jpg"]);
  assert.match(first.stderr, /^slimdeer: measured 5 images in /m);
  assert.deepEqual(names(oxlint(dir)), names(first));
});

test("configs.recommended turns the rule on for the files the rest of the config lints", () => {
  const files = {
    "eslint.config.js": `import slimdeer from ${JSON.stringify(pathToFileURL(join(plugin, "src", "index.js")).href)};
export default [{ files: ["**/*.{js,jsx}"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } }, slimdeer.configs.recommended];
`,
    // configs.recommended has no `files`, so ESLint skips this file, which the config can't parse
    "src/sizes.ts": "export const width: number = 320;\n",
  };
  const dir = project({ files });
  assert.deepEqual(names(eslint(dir, "src")), ["crystal-ball.png", "diagram.png", "hero.png", "photo.jpg"]);
});

test("a CommonJS config can require() the plugin", () => {
  // eslint.config.cjs, or eslint.config.js in a package without "type": "module"
  assert.equal(createRequire(import.meta.url)("../src/index.js").default.meta.name, "slimdeer");
});

test("the rule's description states its default thresholds, as the README does", () => {
  const rule = createRequire(import.meta.url)("../src/index.js").default.rules["compressible-image"];
  const [{ minSavedBytes, minSavedPercent }] = rule.meta.defaultOptions;
  // what editors and rule listings show: the thresholds a warning goes by
  assert.equal(rule.meta.docs.description, `Flag PNGs and JPEGs that slimdeer would make at least ${minSavedBytes / 1024} KiB and ${minSavedPercent}% smaller at about the same visual quality`);
  assert.ok(readFileSync(join(plugin, "README.md"), "utf8").includes(`could be at least ${minSavedBytes / 1024} KiB and ${minSavedPercent}% smaller at about the same visual quality`));
});

test("ESLint takes the rule's options", () => {
  const dir = project({ files: { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' }, options: { target: 70, minSavedPercent: 50 }, images: ["src/assets/crystal-ball.png"] });
  const [found] = eslint(dir, "src").found;
  // below 80: the review first, with the target and the threshold that differs from the default
  assert.match(found.message, / \(quality 7\d\/100\)\. Lossy, so see it first: npx oxlint-plugin-slimdeer --review src\/assets\/crystal-ball\.png --min-saved-percent 50 --target 70; then, to shrink it, run: npx oxlint-plugin-slimdeer src\/assets\/crystal-ball\.png --target 70$/);
});

test("with vue-eslint-parser, an image a Vue template names gets its warning, once, where the file first names it", () => {
  const vueParser = pathToFileURL(join(plugin, "node_modules", "vue-eslint-parser", "dist", "index.cjs")).href;
  const files = {
    "eslint.config.js": `import vueParser from ${JSON.stringify(vueParser)};
import slimdeer from ${JSON.stringify(pathToFileURL(join(plugin, "src", "index.js")).href)};
export default [{ files: ["**/*.vue"], languageOptions: { parser: vueParser } }, slimdeer.configs.recommended];
`,
    "src/Only.vue": '<script setup>\nconst x = 1;\n</script>\n\n<template>\n  <img src="/hero.png" />\n</template>\n',
    "src/Both.vue": '<script setup>\nconst y = "/photo.jpg";\n</script>\n\n<template>\n  <img src="/photo.jpg" />\n</template>\n',
  };
  const dir = project({ files, images: ["public/hero.png", "public/photo.jpg"], options: { measure: "never" } });
  for (const name of ["hero.png", "photo.jpg"]) {
    const bytes = readFileSync(join(dir, "public", name));
    write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 1000, outcome: "hit", score: 88 });
  }
  const run = spawnSync(process.execPath, [join(plugin, "node_modules", "eslint", "bin", "eslint.js"), "--format", "json", "src"], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const found = Object.fromEntries(JSON.parse(run.stdout).map(({ filePath, messages }) => [basename(filePath), messages.map(({ message, line, column }) => [message.split(" ")[0], line, column])]));
  // the template's image, which the parser walks after the script, and the script's mention, which comes first in the file
  assert.deepEqual(found, { "Both.vue": [["photo.jpg", 2, 11]], "Only.vue": [["hero.png", 6, 12]] });
});

test("ESLint owns suppression so used disable comments are not reported as unused", () => {
  const dir = project({
    files: { "src/App.jsx": '// eslint-disable-next-line slimdeer/compressible-image\nexport const hero = "/hero.png";\n' },
    images: ["public/hero.png"],
  });
  const run = spawnSync(process.execPath, [join(plugin, "node_modules/eslint/bin/eslint.js"), "--format", "json", "--report-unused-disable-directives", "src"], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(run.status, 0, run.stdout || run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).flatMap(({ messages }) => messages), []);
  const unsuppressed = eslint(dir, "--no-inline-config", "src");
  assert.deepEqual(names(unsuppressed), ["hero.png"]);
  assert.match(unsuppressed.found[0].message, /quality \d+\/100/);
  // the warning shows, but the comment still says to keep the image, so --flagged leaves it alone
  assert.deepEqual(readFlagged(dir) ?? [], []);
});

test("a comment that hides a failure to measure isn't called unused, so --fix keeps it", () => {
  const files = { "src/App.jsx": '/* eslint-disable slimdeer/compressible-image */\nexport const hero = "/hero.png";\n', blocked: "" };
  const dir = project({ files, images: ["public/hero.png"] });
  const config = readFileSync(join(dir, "eslint.config.js"), "utf8");
  writeFileSync(join(dir, "eslint.config.js"), config.replace("plugins:", 'settings: { slimdeer: { cacheDir: "blocked" } },\n  plugins:'));
  const run = spawnSync(process.execPath, [join(plugin, "node_modules/eslint/bin/eslint.js"), "--format", "json", "--report-unused-disable-directives", "--fix", "src"], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.deepEqual(JSON.parse(run.stdout).flatMap(({ messages }) => messages), []);
  assert.equal(readFileSync(join(dir, "src/App.jsx"), "utf8"), files["src/App.jsx"]);
  // the lint still fails, and says why
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /^slimdeer: this lint is incomplete, with 1 image not measured yet, so it fails/m);
});

test("eslint --fix keeps a comment above an image not measured yet, and the error its first pass gave", () => {
  const above = '// eslint-disable-next-line slimdeer/compressible-image\nexport const hero = "/hero.png";\n';
  const files = { "src/0.js": 'export const photo = "/photo.jpg"\n', "src/1.js": above, blocked: "" };
  const fix = (dir) => spawnSync(process.execPath, [join(plugin, "node_modules/eslint/bin/eslint.js"), "--format", "json", "--fix", "src"], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  const fresh = project({ files, images: ["public/hero.png", "public/photo.jpg"], options: { measure: "never" } });
  assert.equal(fix(fresh).status, 0);
  assert.equal(readFileSync(join(fresh, "src/1.js"), "utf8"), above);

  const dir = project({ files, images: ["public/hero.png", "public/photo.jpg"] });
  const config = readFileSync(join(dir, "eslint.config.js"), "utf8");
  writeFileSync(join(dir, "eslint.config.js"), config.replace("plugins:", 'settings: { slimdeer: { cacheDir: "blocked" } },\n  plugins:').replace('["warn",', '["error",').replace("rules: {", "rules: { semi: 2,"));
  const run = fix(dir);
  // the added semicolon had the file linted again
  assert.equal(readFileSync(join(dir, "src/0.js"), "utf8"), 'export const photo = "/photo.jpg";\n');
  assert.equal(readFileSync(join(dir, "src/1.js"), "utf8"), above);
  assert.equal(run.status, 1, run.stderr);
  assert.match(JSON.parse(run.stdout).flatMap(({ messages }) => messages)[0].message, /^slimdeer could not finish measuring images/);
});

/** A project whose src/App.vue is `lines`, linted with vue-eslint-parser, with heavy public/ images a.png to d.png. */
function vueProject(lines, options = {}) {
  const vueParser = pathToFileURL(join(plugin, "node_modules", "vue-eslint-parser", "dist", "index.cjs")).href;
  const files = {
    "eslint.config.js": `import vueParser from ${JSON.stringify(vueParser)};
import slimdeer from ${JSON.stringify(pathToFileURL(join(plugin, "src", "index.js")).href)};
export default [{ files: ["**/*.vue"], languageOptions: { parser: vueParser }, plugins: { slimdeer }, rules: { "slimdeer/compressible-image": ["warn", ${JSON.stringify(options)}] } }];
`,
    "src/App.vue": [...lines, ""].join("\n"),
  };
  ["a", "b", "c", "d"].forEach((name, i) => (files[`public/${name}.png`] = board(i)));
  return project({ files, images: [] });
}

test("a comment in a Vue template's markup keeps its images out of --flagged, apart from the script's comments", () => {
  const flagged = (...lines) => {
    const dir = vueProject(lines);
    eslint(dir, "src");
    return (readFlagged(dir) ?? []).map(({ file }) => basename(file)).sort();
  };
  const off = "eslint-disable slimdeer/compressible-image";
  const on = "eslint-enable slimdeer/compressible-image";
  assert.deepEqual(flagged("<template>", "  <!-- eslint-disable-next-line slimdeer/compressible-image -->", '  <img src="/a.png" />', '  <img src="/b.png" />', "</template>"), ["b.png"]);
  // each kind of comment ends only what its own kind began
  assert.deepEqual(flagged("<template>", `  <!-- ${off} -->`, '  <img src="/a.png" />', `  <!-- ${on} -->`, '  <img src="/b.png" />', "</template>", "<script setup>", `/* ${off} */`, 'const c = "/c.png";', "</script>"), ["b.png"]);
  assert.deepEqual(flagged("<script setup>", `/* ${off} */`, 'const c = "/c.png";', "</script>", "<template>", `  <!-- ${on} -->`, '  <img src="/a.png" />', "</template>"), []);
  // eslint-plugin-vue ends one at the end of its block, and reads none in a script
  assert.deepEqual(flagged("<template>", `  <!-- ${off} -->`, '  <img src="/a.png" />', "</template>", "<script setup>", 'const c = "/c.png";', "</script>"), ["c.png"]);
  assert.deepEqual(flagged("<script setup>", `const text = "<!-- ${off} -->";`, 'const c = "/c.png";', "</script>"), ["c.png"]);
});

test("a comment in Svelte's markup counts until a script starts, and one in a script doesn't", () => {
  const text = "<!-- eslint-disable -->\n<img>\n<script>\n<!-- eslint-disable -->\n</script>\n<!-- eslint-disable-line -->";
  const starts = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)];
  const getLocFromIndex = (index) => {
    const line = starts.findLastIndex((start) => start <= index);
    return { line: line + 1, column: index - starts[line] };
  };
  const [open, close] = [text.indexOf("<script>"), text.indexOf("</script>") + 9];
  const script = { type: "SvelteScriptElement", range: [open, close], startTag: { range: [open, open + 8] } };
  const off = disabledAt({ text, getLocFromIndex, getAllComments: () => [], getInlineConfigNodes() {}, ast: { body: [script] }, parserServices: { isSvelte: true } }, "slimdeer/compressible-image");
  assert.deepEqual([2, 4, 5, 6].map((line) => off({ line, column: 0 })), [true, false, false, true]);
});

test("an image not measured yet is reported only where a comment of the code's own hides it", () => {
  const lines = ["<template>", "  <!-- eslint-disable-next-line slimdeer/compressible-image -->", '  <img src="/a.png" />', "</template>"];
  assert.deepEqual(eslint(vueProject(lines, { measure: "never" }), "src").found, []);
  // a config that ignores comments shows it, so it says what it means
  const dir = project({ files: { "src/a.js": '// eslint-disable-next-line slimdeer/compressible-image\nexport const a = "/a.png";\n', "public/a.png": board(1) }, images: [], options: { measure: "never" } });
  const config = readFileSync(join(dir, "eslint.config.js"), "utf8");
  writeFileSync(join(dir, "eslint.config.js"), config.replace("plugins:", "linterOptions: { noInlineConfig: true },\n  plugins:"));
  assert.deepEqual(eslint(dir, "src").found.map(({ message }) => message), ["a.png isn't measured yet, so this comment may still be needed."]);
});

test("a problem measuring is reported once in a file, and not again by the next lint of the same process", () => {
  const files = { "src/a.js": 'export const a = "/a.png";\n', "public/a.png": board(1), blocked: "" };
  const dir = project({ files, images: [] });
  const config = readFileSync(join(dir, "eslint.config.js"), "utf8");
  writeFileSync(join(dir, "eslint.config.js"), config.replace("plugins:", 'settings: { slimdeer: { cacheDir: "blocked" } },\n  plugins:'));
  const script = `import { ESLint } from ${JSON.stringify(pathToFileURL(join(plugin, "node_modules/eslint/lib/api.js")).href)};
const eslint = new ESLint();
const counts = [];
for (let i = 0; i < 2; i++) counts.push((await eslint.lintFiles("src")).flatMap(({ messages }) => messages).filter(({ message }) => /could not finish/.test(message)).length);
console.log(counts.join());`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(run.stdout.trim(), "1,0", run.stderr);

  // oxlint lints each script of a Vue file by itself
  const blocks = project({ files: { "src/App.vue": '<script>\nexport const a = "/a.png";\n</script>\n<script setup>\nconst b = "/a.png";\n</script>\n', "public/a.png": board(1), blocked: "" }, images: [] });
  const oxlintrc = JSON.parse(readFileSync(join(blocks, ".oxlintrc.json"), "utf8"));
  writeFileSync(join(blocks, ".oxlintrc.json"), JSON.stringify({ ...oxlintrc, settings: { slimdeer: { cacheDir: "blocked" } } }));
  assert.equal(oxlint(blocks, "src").found.filter(({ message }) => /could not finish/.test(message)).length, 1);
});

test("a constant folder of a Vue file's script is one in its template too", () => {
  const dir = vueProject(["<script setup>", 'const IMG = "/img";', 'const SITE = "https://example.com";', "</script>", "<template>", '  <img :src="`${IMG}/a.png`" />', '  <img :src="`${SITE}/b.png`" />', "</template>"]);
  assert.deepEqual(names(eslint(dir, "src")), ["b.png"]);
});

test("block directives keep exactly the enabled references on their boundary lines in --flagged", () => {
  const bytes = readFileSync(join(plugin, "example/src/assets/crystal-ball.png"));
  const files = Object.fromEntries(["before", "inside", "repeat", "after"].map((name) => [`public/${name}.png`, bytes]));
  const off = "/* eslint-disable slimdeer/compressible-image */";
  const on = "/* eslint-enable slimdeer/compressible-image */";
  files["src/app.js"] = [
    `export const photos = ["/before.png", ${off} "/inside.png", "/repeat.png", ${on} "/repeat.png"];`,
    off,
    `export const more = ["/inside.png", ${on} "/after.png"];`,
  ].join("\n");
  const dir = project({ files, images: [], options: { measure: "never", scan: "referenced" } });
  write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 10000, outcome: "hit", score: 85 });
  for (const lint of [oxlint, eslint]) {
    const expected = ["after.png", "before.png", "repeat.png"];
    assert.deepEqual(names(lint(dir, "src")), expected, lint.name);
    assert.deepEqual(readFlagged(dir).map(({ file }) => basename(file)).sort(), expected, lint.name);
  }
});

test("a // eslint-disable turns the rule off for oxlint, which honors it, and not for ESLint, which doesn't", () => {
  const files = {
    "src/off.js": '// eslint-disable slimdeer/compressible-image\nexport const hero = "/hero.png";\n',
    // a -line comment counts in either kind of comment
    "src/line.js": 'export const photo = "/photo.jpg"; /* eslint-disable-line slimdeer/compressible-image */\n',
  };
  const dir = project({ files, images: ["public/hero.png", "public/photo.jpg"], options: { measure: "never", scan: "referenced" } });
  for (const name of ["hero.png", "photo.jpg"]) {
    const bytes = readFileSync(join(dir, "public", name));
    write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 1000, outcome: "hit", score: 88 });
  }
  assert.deepEqual(names(oxlint(dir, "src")), []);
  assert.deepEqual(readFlagged(dir) ?? [], []);
  assert.deepEqual(names(eslint(dir, "src")), ["hero.png"]);
  // the warning ESLint shows is one --flagged shrinks
  assert.deepEqual(readFlagged(dir).map(({ file }) => basename(file)), ["hero.png"]);
});

test("repeated references reuse a warm result for one lint of a file", () => {
  const dir = project({ images: ["public/photo.jpg"], options: { scan: "referenced" } });
  const bytes = readFileSync(join(dir, "public/photo.jpg"));
  const k = key(bytes);
  write(cacheDir(dir), k, { original: bytes.length, compressed: 10000, outcome: "hit", score: 85 });
  const script = `import { ESLint } from ${JSON.stringify(pathToFileURL(join(plugin, "node_modules", "eslint", "lib", "api.js")).href)};
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
const lint = new ESLint();
const read = fs.readFileSync;
let reads = 0;
fs.readFileSync = (file, ...args) => {
  if (typeof file === "string" && file.endsWith(${JSON.stringify(k + ".json")})) reads++;
  return read(file, ...args);
};
syncBuiltinESMExports();
async function check(count) {
  reads = 0;
  const [result] = await lint.lintText("export default [" + Array(count).fill('"/photo.jpg"').join(",") + "]");
  return { reads, warnings: result.warningCount };
}
const one = await check(1);
const many = await check(100);
const entry = { original: ${bytes.length}, compressed: ${bytes.length}, outcome: "original", score: 100 };
fs.writeFileSync(${JSON.stringify(join(cacheDir(dir), k + ".json"))}, JSON.stringify(entry));
console.log(JSON.stringify([one, many, await check(1)]));
`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const [one, many, refreshed] = JSON.parse(run.stdout);
  assert.ok(one.reads > 0);
  assert.equal(one.warnings, 1);
  assert.deepEqual(many, one);
  assert.equal(refreshed.warnings, 0);
});

test("lintText without a filename resolves images from ESLint's cwd", () => {
  const dir = project({ images: ["public/hero.png"] });
  const script = `import { ESLint } from ${JSON.stringify(pathToFileURL(join(plugin, "node_modules", "eslint", "lib", "api.js")).href)};
const results = await new ESLint({ cwd: ${JSON.stringify(dir)} }).lintText('export const hero = "/hero.png";');
console.log(JSON.stringify(results.flatMap((result) => result.messages)));
`;
  const scriptFile = join(dir, "lint.mjs");
  writeFileSync(scriptFile, script);
  const run = spawnSync(process.execPath, [scriptFile], { cwd: plugin, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.status, 0, run.stderr);
  assert.ok(JSON.parse(run.stdout).some(({ message }) => message.startsWith("hero.png could be")), run.stdout);
});

test("a tool calling ESLint's Node API waits, and an editor's language server doesn't", () => {
  const dir = project();
  // the same few lines, as a one-off script and as ESLint's language server would run them
  const script = `import { ESLint } from ${JSON.stringify(pathToFileURL(join(plugin, "node_modules", "eslint", "lib", "api.js")).href)};
const results = await new ESLint({ cwd: process.argv[2] }).lintFiles(["src"]);
console.log(results.flatMap((r) => r.messages).filter((m) => m.ruleId === "slimdeer/compressible-image").length);
`;
  const run = (name) => {
    writeFileSync(join(dir, name), script);
    const result = spawnSync(process.execPath, [join(dir, name), dir], { encoding: "utf8", timeout: 300_000 });
    assert.equal(result.status, 0, result.stderr);
    return Number(result.stdout.trim());
  };
  assert.equal(run("eslintServer.mjs"), 0, "the editor's first lint doesn't wait");
  assert.equal(run("lint.mjs"), 4, "a one-off run waits for the measuring");
});

const eslintVersion = JSON.parse(readFileSync(join(plugin, "node_modules", "eslint", "package.json"), "utf8")).version;
const [major, minor] = eslintVersion.split(".").map(Number);

test("ESLint --concurrency: one summary, and --flagged still has the list", { skip: major < 9 || (major === 9 && minor < 34) }, () => {
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`src/F${i}.jsx`, `import a from "./assets/crystal-ball.png";\nexport const b = "/photo.jpg";\n`]));
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  const stderr = eslintSummary(dir, "--concurrency", "2", "src");
  assert.equal(stderr.match(/flagged images? .*could be/g)?.length, 1, stderr);
  assert.match(stderr, /^slimdeer: 2 flagged images \(16 warnings\) could be/m);
  assert.deepEqual(handled(slimdeer(dir, "--flagged").stdout).sort(), ["public/photo.jpg", "src/assets/crystal-ball.png"]);
});

// the line a run ends with when it measured images and flags none
const VERDICT = /^slimdeer: .*, so (?:it isn't|none is) flagged$/m;

// The floor's line, a comment that keeps an image and --quiet are oxlint's tests (rule.test.js): the
// summary that prints the line or leaves it out is the same under ESLint.
test("ESLint ends a lint that measured images and flags none saying so, once, as oxlint does", () => {
  // each saves about 1.2 kB, too little for a warning
  const files = { "src/App.jsx": 'import logo from "./assets/logo.png";\n', "src/assets/logo.png": tight(1), "public/other.png": tight(2) };
  const dir = project({ files, images: [] });
  assert.match(eslintSummary(dir, "src"), /^slimdeer: none of the 2 images measured could be at least 4 KiB and 10% smaller, so none is flagged$/m);
  assert.doesNotMatch(eslintSummary(dir, "src"), VERDICT);
  // a format other programs read leaves it out
  const json = eslint(project({ files, images: [] }), "src");
  assert.match(json.stderr, /^slimdeer: measured 2 images in /m);
  assert.doesNotMatch(json.stderr, VERDICT);
  // and so does an image that clears the thresholds
  const heavy = { ...files, "src/App.jsx": 'import logo from "./assets/logo.png";\nimport board from "./assets/board.png";\n', "src/assets/board.png": board() };
  const flagged = eslintSummary(project({ files: heavy, images: [] }), "src");
  assert.match(flagged, /^slimdeer: 1 flagged image could be /m);
  assert.doesNotMatch(flagged, VERDICT);
});

test("ESLint --concurrency: what each thread measured adds up in one line", { skip: major < 9 || (major === 9 && minor < 34) }, () => {
  // each file names an image of its own, which the thread that lints it measures
  const files = {};
  for (let i = 0; i < 8; i++) Object.assign(files, { [`src/F${i}.jsx`]: `import image from "./assets/i${i}.png";\n`, [`src/assets/i${i}.png`]: tight(i + 1) });
  const dir = project({ files, images: [], options: { scan: "referenced" } });
  const stderr = eslintSummary(dir, "--concurrency", "2", "src");
  assert.equal(stderr.match(new RegExp(VERDICT, "gm"))?.length, 1, stderr);
  assert.match(stderr, /^slimdeer: none of the 8 images measured could be at least 4 KiB and 10% smaller, so none is flagged$/m);
  assert.doesNotMatch(eslintSummary(dir, "--concurrency", "2", "src"), VERDICT);
});

test("ESLint --concurrency: a known bug of the engine is named once a run, however many threads name the image", { skip: major < 9 || (major === 9 && minor < 34) }, () => {
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`src/F${i}.jsx`, 'export const flat = "/flat.jpg";\n']));
  const dir = project({ files: { ...files, "public/flat.jpg": flatJpeg() }, images: [] });
  const line = `slimdeer: public/flat.jpg: slimdeer 0.3.1 can't measure a flat-color JPEG (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/10). To stop seeing this, add "public/flat.jpg" to the rule's "exclude" option`;
  for (const run of ["measured", "read from the cache"]) {
    const stderr = eslintSummary(dir, "--concurrency", "4", "src");
    assert.equal(stderr.split("\n").filter((each) => each === line).length, 1, `${run}\n${stderr}`);
  }
});

test("eslint --cache: one notice instead of a summary, and the previous selection is invalidated", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n', "src/util.js": "export const util = 1;\n" };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  assert.match(eslintSummary(dir, "src"), /^slimdeer: 1 flagged image could be/m);
  assert.equal(readFlagged(dir).length, 1);
  const said = (stderr) => stderr.split("\n").filter((line) => line.startsWith("slimdeer:"));
  const notice = ["slimdeer: with eslint --cache, warnings can be stale and there is no summary; run without --cache before using --flagged."];
  assert.deepEqual(said(eslintSummary(dir, "--cache", "src")), notice);
  // ESLint replays App.jsx's warning, and runs the rule on util.js alone
  writeFileSync(join(dir, "src/util.js"), "export const util = 2;\n");
  assert.deepEqual(said(eslintSummary(dir, "--cache", "src")), notice);
  // nothing changed: ESLint replays every file without running the rule at all
  assert.deepEqual(said(eslintSummary(dir, "--cache", "src")), notice);
  assert.equal(readFlagged(dir), null);
  // --cache-location alone doesn't turn the cache on
  writeFileSync(join(dir, "src/util.js"), "export const util = 3;\n");
  assert.match(eslintSummary(dir, "--cache-location", join(dir, "lint.cache"), "src"), /^slimdeer: 1 flagged image could be/m);
});

test("eslint --fix lints a file again, and its warning stays the full one", () => {
  const files = {
    "src/App.jsx": 'var x = 1;\nexport const a = ["./assets/crystal-ball.png", x];\n',
    "eslint.config.js": `import slimdeer from ${JSON.stringify(pathToFileURL(join(plugin, "src", "index.js")).href)};
export default [{ files: ["**/*.jsx"], plugins: { slimdeer }, rules: { "no-var": "error", "slimdeer/compressible-image": "warn" } }];
`,
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  const [found] = eslint(dir, "--fix", "src").found;
  assert.match(found.message, /and look .* \(quality \d+\/100\)/);
  assert.match(eslintSummary(dir, "src"), /^slimdeer: 1 flagged image could be/m);
});

test("oxlint-disable comments do not desynchronize ESLint warnings, summary, or flagged.json", () => {
  const dir = project({
    files: {
      "src/App.jsx": [
        "// oxlint-disable-next-line slimdeer/compressible-image",
        'export const first = "/hero.png";',
        'export const second = "/hero.png";',
        "",
      ].join("\n"),
    },
    images: ["public/hero.png"],
  });
  // ESLint ignores oxlint-disable comments, so the first reference warns once (not twice) and stays in --flagged.
  const run = eslint(dir, "src");
  assert.equal(run.found.length, 1, JSON.stringify(run.found));
  assert.deepEqual(readFlagged(dir)?.map(({ file }) => basename(file)), ["hero.png"]);
  assert.match(eslintSummary(dir, "src"), /^slimdeer: 1 flagged image could be /m);
});

test('unreferenced: "flag" adds CSS/unreferenced images to --flagged and "error" exits non-zero', () => {
  const flagDir = project({
    files: { "src/App.jsx": "export const ok = 1;\n" },
    images: ["public/hero.png"],
    options: { unreferenced: "flag" },
  });
  assert.deepEqual(names(oxlint(flagDir)), []);
  assert.deepEqual(readFlagged(flagDir)?.map(({ file }) => basename(file)), ["hero.png"]);

  const errDir = project({
    files: { "src/App.jsx": "export const ok = 1;\n" },
    images: ["public/hero.png"],
    options: { unreferenced: "error" },
  });
  const oxRun = spawnSync(process.execPath, [join(plugin, "node_modules/oxlint/bin/oxlint"), "--format", "unix"], { cwd: errDir, encoding: "utf8", timeout: 300_000 });
  assert.equal(oxRun.status, 1, oxRun.stderr);
  assert.match(oxRun.stderr, /no warnings, but 1 image could be .* smaller/);
  assert.deepEqual(readFlagged(errDir)?.map(({ file }) => basename(file)), ["hero.png"]);

  const esRun = spawnSync(process.execPath, [join(plugin, "node_modules/eslint/bin/eslint.js"), "src"], { cwd: errDir, encoding: "utf8", timeout: 300_000 });
  assert.equal(esRun.status, 1, esRun.stderr);
});

function runEslint(dir, ...args) {
  return spawnSync(process.execPath, [join(plugin, "node_modules/eslint/bin/eslint.js"), "-f", "json", ...args], { cwd: dir, encoding: "utf8", timeout: 90_000 });
}

test("unreferenced gates and the highest qualifying target survive file order and worker order", () => {
  const dir = project({ images: [], files: {
    "a.js": "export const a = 1;",
    "b.js": "export const b = 2;",
    "asset.png": board(1),
  } });
  const url = pathToFileURL(join(plugin, "src/index.js")).href;
  const config = (target) => `import p from ${JSON.stringify(url)};
export default [{ plugins: { slimdeer: p } },
  { files: ["a.js"], rules: { "slimdeer/compressible-image": ["warn", { unreferenced: "error", target: 80 }] } },
  { files: ["b.js"], rules: { "slimdeer/compressible-image": ["warn", { unreferenced: "summary", target: ${target} }] } },
];`;
  for (const target of [80, 90]) {
    writeFileSync(join(dir, "eslint.config.js"), config(target));
    const orders = [["a.js", "b.js"], ["b.js", "a.js"]];
    if (major >= 10 || minor >= 34) orders.push(["--concurrency", "2", "b.js", "a.js"]);
    for (const args of orders) {
      const result = runEslint(dir, ...args);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /1 unreferenced image/);
      assert.deepEqual(readFlagged(dir).map(({ file, target }) => [basename(file), target]), [["asset.png", target]]);
    }
  }
});

test("ESLint bulk suppressions protect the flagged list across workers, aliases and custom paths", { skip: major < 9 || (major === 9 && minor < 24) }, () => {
  const url = pathToFileURL(join(plugin, "src/index.js")).href;
  for (const [name, options] of [["slimdeer", []], ["photos", ["--suppressions-location", "custom.json"]]]) {
    const rule = `${name}/compressible-image`;
    const image = board(1);
    const dir = project({ images: [], files: {
      "a.js": 'export default "./a.png";',
      "b.js": 'export default "./a.png";',
      "a.png": image,
      "eslint.config.js": `import p from ${JSON.stringify(url)};
export default [{ plugins: { ${name}: p }, rules: { "${rule}": ["error", { unreferenced: "flag" }] } }];`,
    } });
    const made = runEslint(dir, "a.js", "--suppress-rule", rule, ...options);
    assert.equal(made.status, 0, made.stderr);
    assert.deepEqual(readFlagged(dir), []);
    const lint = runEslint(dir, "a.js", ...(options.length ? ["--suppressions-location=custom.json"] : []));
    assert.equal(lint.status, 0, lint.stderr);
    const [result] = JSON.parse(lint.stdout);
    assert.equal(result.messages.length, 0);
    assert.equal(result.suppressedMessages[0].ruleId, rule);
    assert.deepEqual(readFlagged(dir), []);
    assert.equal(slimdeer(dir, "--flagged").status, 0);
    assert.deepEqual(readFileSync(join(dir, "a.png")), image);

    const concurrent = major >= 10 || minor >= 34 ? ["--concurrency", "2"] : [];
    const visible = runEslint(dir, "a.js", "b.js", ...options, ...concurrent);
    assert.equal(visible.status, 1, visible.stderr);
    assert.deepEqual(readFlagged(dir).map(({ file }) => basename(file)), ["a.png"]);

    // ESLint restores every report for the file when the rule exceeds its allowance.
    writeFileSync(join(dir, "b.png"), board(2));
    writeFileSync(join(dir, "a.js"), 'export default ["./a.png", "./b.png"];');
    const extra = runEslint(dir, "a.js", ...options);
    assert.equal(extra.status, 1, extra.stderr);
    assert.equal(JSON.parse(extra.stdout)[0].messages.length, 2);
    assert.deepEqual(readFlagged(dir).map(({ file }) => basename(file)).sort(), ["a.png", "b.png"]);
  }
});
