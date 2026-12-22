// --config (loading target, thresholds, exclude and cacheDir from an oxlint config), --init
// (printing tailored setup instructions without modifying files), and --jobs / SLIMDEER_JOBS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { workerLimit } from "../src/batch.js";
import { key } from "../src/cache.js";
import { loadConfig } from "../src/config.js";
import { initGuide, quickStart, writeInit } from "../src/setup.js";
import { board, eslint, names, oxlint, plugin, project, slimdeer } from "./helpers.js";

test("source link settings accept declared prefixes and components, never an external base URL", () => {
  const dir = project({ images: [] });
  const file = join(dir, ".oxlintrc.json");
  const configure = (documentation) => {
    writeFileSync(file, JSON.stringify({ settings: { slimdeer: { documentation, aliases: { "~/": "src/" } } } }));
    return loadConfig(file);
  };
  assert.deepEqual(configure({ basePath: "/docs", components: ["Image"] }).documentation, { basePath: "/docs", components: ["Image"], aliases: { "~/": "src/" } });
  for (const value of ["..", "//host/", "/../", "https://site/", "/bad?x"]) assert.throws(() => configure({ basePath: value }), /documentation\.basePath/);
  for (const value of ["Image", [42], ["*"]]) assert.throws(() => configure({ components: value }), /documentation\.components/);
});

test("loadConfig parses JSONC, relative extends, renamed jsPlugins and settings.slimdeer.cacheDir", () => {
  const dir = project({
    images: [],
    files: {
      "base.jsonc": `{
        // base rule options
        "rules": {
          "slimdeer/compressible-image": ["warn", {
            "target": 85,
            "minSavedBytes": 2048,
            "exclude": ["public/originals/**"],
          }],
        },
        "settings": { "slimdeer": { "cacheDir": ".slimdeer" } },
      }`,
      ".oxlintrc.json": `{
        "extends": ["./base"],
        "rules": {
          "slimdeer/compressible-image": ["error", {
            "minSavedPercent": 15,
            "exclude": ["fixtures/**"],
          }],
        },
      }`,
    },
  });
  const base = loadConfig(join(dir, "base.jsonc"));
  assert.deepEqual(base, {
    target: 85,
    minSavedBytes: 2048,
    exclude: ["public/originals/**"],
    cacheDir: ".slimdeer",
  });
  // Child config overrides rule entry and inherits settings.slimdeer.cacheDir.
  const child = loadConfig(join(dir, ".oxlintrc.json"));
  assert.deepEqual(child, {
    minSavedPercent: 15,
    exclude: ["fixtures/**"],
    cacheDir: ".slimdeer",
  });

  // Renamed plugin in jsPlugins is respected, including when a child config extends it and adds its own jsPlugins.
  const renamed = join(dir, "renamed.json");
  writeFileSync(renamed, JSON.stringify({
    jsPlugins: [{ name: "img", specifier: "oxlint-plugin-slimdeer" }],
    rules: { "img/compressible-image": ["warn", { target: 90, exclude: ["skip/**"] }] },
    settings: { img: { cacheDir: ".img-cache" } },
  }));
  assert.deepEqual(loadConfig(renamed), { target: 90, exclude: ["skip/**"], cacheDir: ".img-cache" });

  const childRenamed = join(dir, "child-renamed.json");
  writeFileSync(childRenamed, JSON.stringify({
    extends: ["./renamed.json"],
    jsPlugins: ["oxlint-plugin-other"],
  }));
  assert.deepEqual(loadConfig(childRenamed), { target: 90, exclude: ["skip/**"], cacheDir: ".img-cache" });

  // Invalid config files throw clear errors.
  assert.throws(() => loadConfig(join(dir, "missing.json")), /can't read config/);
  writeFileSync(join(dir, "bad.json"), "{ invalid");
  assert.throws(() => loadConfig(join(dir, "bad.json")), /invalid JSON/);
  writeFileSync(join(dir, "bad-target.json"), JSON.stringify({ rules: { "slimdeer/compressible-image": ["warn", { target: 150 }] } }));
  assert.throws(() => loadConfig(join(dir, "bad-target.json")), /target must be "auto" or a number from 0 to 100/);
});

test("--check --config applies oxlint options and lets explicit CLI flags override them", () => {
  const dir = project({
    images: [],
    files: {
      "public/keep.png": board(1),
      "public/skip.png": board(2),
      ".oxlintrc.json": JSON.stringify({
        rules: {
          "slimdeer/compressible-image": ["warn", {
            target: 85,
            minSavedBytes: 1000,
            exclude: ["public/skip.png"],
          }],
        },
        settings: { slimdeer: { cacheDir: ".slimdeer" } },
      }),
    },
  });

  const checked = slimdeer(dir, "--check", "--json", "--config", ".oxlintrc.json");
  assert.equal(checked.status, 1, checked.stderr);
  const report = JSON.parse(checked.stdout);
  assert.equal(report.options.target, 85);
  assert.equal(report.options.minSavedBytes, 1000);
  assert.deepEqual(report.options.exclude, ["public/skip.png"]);
  assert.equal(report.options.cacheDir, ".slimdeer");
  assert.deepEqual(report.images.map(({ file }) => file), ["public/keep.png"]);
  assert.equal(existsSync(join(dir, ".slimdeer", `${key(readFileSync(join(dir, "public/keep.png")), 85)}.json`)), true);

  // Explicit CLI flags override config target/thresholds and extend exclude.
  const overridden = slimdeer(dir, "--check", "--json", "--config", ".oxlintrc.json", "--target", "auto", "--exclude", "public/keep.png");
  assert.equal(overridden.status, 0, overridden.stderr);
  const report2 = JSON.parse(overridden.stdout);
  assert.equal(report2.options.target, "auto");
  assert.deepEqual(report2.options.exclude, ["public/skip.png", "public/keep.png"]);
  assert.equal(report2.images.length, 0);

  // Invalid combinations rejected with exit 2.
  assert.equal(slimdeer(dir, "public/keep.png", "--config", ".oxlintrc.json").status, 2);
  assert.equal(slimdeer(dir, "--review", "--flagged", "--config", ".oxlintrc.json").status, 2);
  assert.equal(slimdeer(dir, "--check", "--config", "does-not-exist.json").status, 2);
});

test("--init prints tailored setup instructions for oxlint, ESLint and Vite+ without modifying files", () => {
  const oxlintDir = project({ images: [], files: { "package.json": "{}" } });
  const oxlintOut = slimdeer(oxlintDir, "--init");
  assert.equal(oxlintOut.status, 0, oxlintOut.stderr);
  assert.match(oxlintOut.stdout, /oxlint-plugin-slimdeer setup \(oxlint\)/);
  assert.match(oxlintOut.stdout, /jsPlugins/);
  assert.match(oxlintOut.stdout, /npx oxlint/);

  const eslintDir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { eslint: "^10.0.0" } }) } });
  assert.match(initGuide(eslintDir, {}), /oxlint-plugin-slimdeer setup \(ESLint\)/);
  assert.match(initGuide(eslintDir, {}), /slimdeer\.configs\.recommended/);
  assert.match(initGuide(eslintDir, {}), /npx eslint \./);

  const viteDir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { "vite-plus": "^1.7.0" } }) } });
  mkdirSync(join(viteDir, "src"), { recursive: true });
  writeFileSync(join(viteDir, "vite.config.ts"), "export default {};\n");
  const viteText = initGuide(viteDir, {});
  assert.match(viteText, /oxlint-plugin-slimdeer setup \(Vite\+\)/);
  assert.match(viteText, /vp install -D oxlint-plugin-slimdeer/);
  assert.match(viteText, /vite\.config\.ts/);
  assert.match(viteText, /vp lint/);

  const biomePkgDir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { "@biomejs/biome": "^2.0.0" } }) } });
  assert.match(initGuide(biomePkgDir, {}), /oxlint-plugin-slimdeer setup \(Biome\)/);
  assert.match(initGuide(biomePkgDir, {}), /"check:images": "oxlint-plugin-slimdeer --check"/);
  assert.match(quickStart(biomePkgDir, {}), /#quick-start-with-biome$/);

  const biomeFileDir = project({ images: [], files: { "package.json": "{}", "biome.jsonc": "// biome\n{}\n" } });
  assert.match(initGuide(biomeFileDir, {}), /oxlint-plugin-slimdeer setup \(Biome\)/);

  // Combining --init with other flags (except --write) fails with exit 2.
  assert.equal(slimdeer(oxlintDir, "--init", "--check").status, 2);
  assert.equal(slimdeer(oxlintDir, "--write").status, 2);
  assert.equal(slimdeer(oxlintDir, "init").status, 2);
  assert.match(slimdeer(oxlintDir, "init").stderr, /did you mean --init\?/);
});

test("--init --write creates or updates oxlint, ESLint and Biome configs safely without clobbering JSONC comments", () => {
  // 1. Fresh oxlint config creation + pure-JSON merge
  const oxDir = project({ images: [], files: { "package.json": "{}" } });
  unlinkSync(join(oxDir, ".oxlintrc.json"));
  const created = slimdeer(oxDir, "--init", "--write");
  assert.equal(created.status, 0, created.stderr);
  assert.match(created.stdout, /Created \.oxlintrc\.json/);
  assert.deepEqual(JSON.parse(readFileSync(join(oxDir, ".oxlintrc.json"), "utf8")), {
    jsPlugins: ["oxlint-plugin-slimdeer"],
    rules: { "slimdeer/compressible-image": "warn" },
  });

  writeFileSync(join(oxDir, ".oxlintrc.json"), JSON.stringify({ rules: { "no-debugger": "error" } }));
  const merged = slimdeer(oxDir, "--init", "--write");
  assert.equal(merged.status, 0, merged.stderr);
  assert.match(merged.stdout, /Updated \.oxlintrc\.json/);
  assert.deepEqual(JSON.parse(readFileSync(join(oxDir, ".oxlintrc.json"), "utf8")), {
    jsPlugins: ["oxlint-plugin-slimdeer"],
    rules: { "no-debugger": "error", "slimdeer/compressible-image": "warn" },
  });

  // 2. JSONC with comments is preserved untouched
  unlinkSync(join(oxDir, ".oxlintrc.json"));
  const jsonc = '// keep this comment\n{\n  "rules": {}\n}\n';
  writeFileSync(join(oxDir, ".oxlintrc.jsonc"), jsonc);
  const preserved = writeInit(oxDir, {});
  assert.equal(preserved.done, false);
  assert.match(preserved.text, /^Nothing written: \.oxlintrc\.jsonc has comments or trailing commas, which rewriting it would drop\. To set it up by hand:\n\noxlint-plugin-slimdeer setup \(oxlint\)/);
  assert.equal(readFileSync(join(oxDir, ".oxlintrc.jsonc"), "utf8"), jsonc);

  // 3. ESLint config creation (.mjs and .cjs)
  const esMjsDir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { eslint: "^10.0.0" } }) } });
  unlinkSync(join(esMjsDir, "eslint.config.js"));
  assert.match(writeInit(esMjsDir, {}).text, /Created eslint\.config\.mjs/);
  assert.match(readFileSync(join(esMjsDir, "eslint.config.mjs"), "utf8"), /export default \[\n  slimdeer\.configs\.recommended,\n\];/);

  const esCjsDir = project({ images: [], files: { "package.json": JSON.stringify({ type: "commonjs", devDependencies: { eslint: "^10.0.0" } }) } });
  unlinkSync(join(esCjsDir, "eslint.config.js"));
  assert.match(writeInit(esCjsDir, {}).text, /Created eslint\.config\.cjs/);
  assert.match(readFileSync(join(esCjsDir, "eslint.config.cjs"), "utf8"), /module\.exports = \[\n  slimdeer\.configs\.recommended,\n\];/);

  // 4. Biome package.json script addition
  const biomeDir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { "@biomejs/biome": "^2.0.0" } }, null, 2) } });
  assert.match(writeInit(biomeDir, {}).text, /Added "check:images" script to package\.json/);
  assert.equal(JSON.parse(readFileSync(join(biomeDir, "package.json"), "utf8")).scripts["check:images"], "oxlint-plugin-slimdeer --check");

  // 5. React / JSX ESLint project gets JSX parserOptions automatically and lints .jsx files
  const reactEsDir = project({
    images: [],
    files: {
      "package.json": JSON.stringify({ dependencies: { react: "^19.0.0" }, devDependencies: { eslint: "^10.0.0" } }),
      "public/hero.png": board(1),
      "src/App.jsx": 'export const App = () => <img src="/hero.png" alt="" />;\n',
    },
  });
  unlinkSync(join(reactEsDir, "eslint.config.js"));
  mkdirSync(join(reactEsDir, "node_modules"));
  symlinkSync(plugin, join(reactEsDir, "node_modules", "oxlint-plugin-slimdeer"), "junction");
  assert.match(writeInit(reactEsDir, {}).text, /Created eslint\.config\.mjs/);
  assert.match(readFileSync(join(reactEsDir, "eslint.config.mjs"), "utf8"), /ecmaFeatures: \{ jsx: true \}/);
  assert.deepEqual(names(eslint(reactEsDir, "src")), ["hero.png"]);

  // 6. --init --skill copies the bundled SKILL.md into .agents/skills/oxlint-plugin-slimdeer/SKILL.md
  const skillOut = slimdeer(oxDir, "--init", "--skill");
  assert.equal(skillOut.status, 0, skillOut.stderr);
  assert.match(skillOut.stdout, /Installed agent skill to \.agents\/skills\/oxlint-plugin-slimdeer\/SKILL\.md/);
  const installedSkill = readFileSync(join(oxDir, ".agents/skills/oxlint-plugin-slimdeer/SKILL.md"), "utf8");
  assert.equal(installedSkill, readFileSync(join(plugin, "skills/oxlint-plugin-slimdeer/SKILL.md"), "utf8"));
  const secondSkill = slimdeer(oxDir, "--init", "--skill");
  assert.equal(secondSkill.status, 0);
  assert.match(secondSkill.stdout, /already up to date/);
  mkdirSync(join(oxDir, ".claude"), { recursive: true });
  const claudeSkill = slimdeer(oxDir, "--init", "--skill");
  assert.equal(claudeSkill.status, 0, claudeSkill.stderr);
  assert.match(claudeSkill.stdout, /\.claude\/skills\/oxlint-plugin-slimdeer\/SKILL\.md/);
  assert.equal(readFileSync(join(oxDir, ".claude/skills/oxlint-plugin-slimdeer/SKILL.md"), "utf8"), installedSkill);
  assert.equal(slimdeer(oxDir, "--skill").status, 2);

  // 7. Package manager (pnpm, bun, yarn) and workspace root tool inheritance
  const pnpmWorkspace = project({
    images: [],
    files: {
      "package.json": JSON.stringify({ workspaces: ["packages/*"], devDependencies: { eslint: "^10.0.0" } }),
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n",
      "packages/app/package.json": "{}",
    },
  });
  const wsGuide = initGuide(join(pnpmWorkspace, "packages/app"), {});
  assert.match(wsGuide, /oxlint-plugin-slimdeer setup \(ESLint\)/);
  assert.match(wsGuide, /pnpm add -D oxlint-plugin-slimdeer/);
  assert.match(wsGuide, /pnpm exec eslint \./);

  const bunDir = project({ images: [], files: { "package.json": "{}", "bun.lock": "{}" } });
  const bunGuide = initGuide(bunDir, {});
  assert.match(bunGuide, /bun add -d --exact oxlint/);
  assert.match(bunGuide, /bunx oxlint/);
});

test("ESLint loads the config printed by --init and warns on a referenced image", () => {
  for (const [config, type, existing] of [
    ["eslint.config.cjs", "module", "module.exports = [];"],
    ["eslint.config.js", "commonjs", "module.exports = [];"],
    ["eslint.config.js", "module", "export default [];"],
    ["eslint.config.js", undefined, "const config = []; export{config as default};"],
    ["eslint.config.js", undefined, "module.exports = [];"],
    ["eslint.config.mjs", "commonjs", "export default [];"],
    ["eslint.config.cjs", "commonjs", null],
    ["eslint.config.mjs", "module", null],
  ]) {
    const dir = project({
      images: [],
      files: {
        "package.json": JSON.stringify({ type, devDependencies: { eslint: "^10.0.0" } }),
        "public/hero.png": board(),
        "src/app.js": 'export const hero = "/hero.png";',
      },
    });
    unlinkSync(join(dir, "eslint.config.js"));
    if (existing) writeFileSync(join(dir, config), existing);
    mkdirSync(join(dir, "node_modules"));
    symlinkSync(plugin, join(dir, "node_modules", "oxlint-plugin-slimdeer"), "junction");

    const guide = slimdeer(dir, "--init");
    assert.equal(guide.status, 0, guide.stderr);
    const snippet = guide.stdout.match(/(?:Merge into|Create) (eslint\.config\.\w+):\n([\s\S]+?)\n\n\d+\. Lint/);
    assert.ok(snippet, guide.stdout);
    assert.equal(snippet[1], config);
    if (config.endsWith(".cjs") || existing?.startsWith("module.exports")) assert.match(snippet[2], /module\.exports/);
    else assert.match(snippet[2], /export default/);
    writeFileSync(join(dir, config), snippet[2]);
    assert.deepEqual(names(eslint(dir, "src/app.js")), ["hero.png"]);
  }
});

test("workerLimit and --jobs respect explicit worker counts and SLIMDEER_JOBS", () => {
  assert.equal(workerLimit(2, 0, {}), 2);
  assert.equal(workerLimit(undefined, 0, { SLIMDEER_JOBS: "3" }), 3);
  assert.equal(workerLimit(1, 0, { SLIMDEER_JOBS: "4" }), 1);
  // Invalid env values fall back to the default cap.
  assert.ok(workerLimit(undefined, 0, { SLIMDEER_JOBS: "0" }) >= 1);
  assert.ok(workerLimit(undefined, 0, { SLIMDEER_JOBS: "abc" }) >= 1);

  const dir = project({ images: [], files: { "a.png": board(1), "b.png": board(2) } });
  assert.equal(slimdeer(dir, "--check", "--jobs", "1").status, 1);
  assert.equal(slimdeer(dir, "--check", "--jobs", "0").status, 2);
  assert.equal(slimdeer(dir, "--check", "--jobs", "abc").status, 2);
  assert.equal(slimdeer(dir, "--jobs=2", "a.png", "b.png").status, 0);
});

test("--init --write in a workspace package merges into the config above it, which a new one there would replace", () => {
  const dir = project({
    images: [],
    files: {
      "package.json": JSON.stringify({ private: true, workspaces: ["packages/*"], devDependencies: { oxlint: "1.90.0" } }),
      ".oxlintrc.json": JSON.stringify({ rules: { "no-debugger": "error" } }, null, 2),
      "packages/web/package.json": JSON.stringify({ name: "web" }),
    },
  });
  const web = join(dir, "packages/web");
  const run = slimdeer(web, "--init", "--write");
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /^Updated \.\.\/\.\.\/\.oxlintrc\.json with slimdeer\/compressible-image\./);
  assert.ok(!existsSync(join(web, ".oxlintrc.json")));
  assert.deepEqual(JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8")), {
    rules: { "no-debugger": "error", "slimdeer/compressible-image": "warn" },
    jsPlugins: ["oxlint-plugin-slimdeer"],
  });
  assert.match(slimdeer(web, "--init").stdout, /Merge into \.\.\/\.\.\/\.oxlintrc\.json/);
  // already there: nothing to do, and it says so first
  const again = slimdeer(web, "--init", "--write");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Nothing written: \.\.\/\.\.\/\.oxlintrc\.json already configures slimdeer\/compressible-image\./);

  // ESLint's config is code: nothing is written, in the package or above, and the guide names it
  const eslintDir = project({
    images: [],
    files: {
      "package.json": JSON.stringify({ private: true, type: "module", workspaces: ["packages/*"], devDependencies: { eslint: "10.14.0" } }),
      "packages/web/package.json": JSON.stringify({ name: "web" }),
    },
  });
  unlinkSync(join(eslintDir, ".oxlintrc.json"));
  const config = "export default [{ rules: { \"no-debugger\": \"error\" } }];\n";
  writeFileSync(join(eslintDir, "eslint.config.js"), config);
  const manual = slimdeer(join(eslintDir, "packages/web"), "--init", "--write");
  assert.equal(manual.status, 1, manual.stderr);
  assert.match(manual.stdout, /^Nothing written: \.\.\/\.\.\/eslint\.config\.js is code, which --write doesn't edit/);
  assert.match(manual.stdout, /Merge into \.\.\/\.\.\/eslint\.config\.js:/);
  assert.deepEqual(readdirSync(join(eslintDir, "packages/web")), ["package.json"]);
  assert.equal(readFileSync(join(eslintDir, "eslint.config.js"), "utf8"), config);
});

test("ESLint setup verifies the generated starter but never treats comments or unused imports as proof", () => {
  const dir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { eslint: "^10" } }) } });
  unlinkSync(join(dir, ".oxlintrc.json"));
  unlinkSync(join(dir, "eslint.config.js"));
  const file = join(dir, "eslint.config.mjs");
  assert.equal(writeInit(dir, {}).done, true);
  assert.match(writeInit(dir, {}).text, /matches Slimdeer's starter config/);
  for (const text of ["// npm install eslint-plugin-slimdeer", 'import slimdeer from "oxlint-plugin-slimdeer";', 'throw new Error("never execute user config");']) {
    const contents = text + "\nexport default [{}];\n";
    writeFileSync(file, contents);
    const run = slimdeer(dir, "--init", "--write");
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, /--print-config src\/index\.js/);
    assert.match(run.stdout, /slimdeer\/compressible-image/);
    assert.doesNotMatch(run.stdout, /already references|already configures/);
    assert.equal(readFileSync(file, "utf8"), contents);
  }
});

test("--init --write leaves an old-style ESLint config alone, which a new eslint.config.mjs would switch off", () => {
  for (const [files, named] of [
    [{ ".eslintrc.json": JSON.stringify({ rules: { eqeqeq: "error" } }) }, /^Nothing written: \.eslintrc\.json is an old-style ESLint config/],
    [{}, /^Nothing written: package\.json's eslintConfig is an old-style ESLint config/],
  ]) {
    const eslintConfig = files[".eslintrc.json"] ? undefined : { rules: {} };
    const dir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { eslint: "9.39.0" }, eslintConfig }), ...files } });
    unlinkSync(join(dir, "eslint.config.js"));
    const run = slimdeer(dir, "--init", "--write");
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stdout, named);
    assert.match(run.stdout, /Move .* to a flat config first \(ESLint 9 reads no other/);
    assert.ok(!readdirSync(dir).some((name) => name.startsWith("eslint.config.")));
  }
});

test("--init --write keeps package.json's line ends and indent, and says when it wrote nothing", () => {
  const raw = '{\r\n    "name": "b",\r\n    "devDependencies": {\r\n        "@biomejs/biome": "2.0.0"\r\n    }\r\n}\r\n';
  const dir = project({ images: [], files: { "package.json": raw } });
  unlinkSync(join(dir, ".oxlintrc.json"));
  unlinkSync(join(dir, "eslint.config.js"));
  const run = slimdeer(dir, "--init", "--write");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(readFileSync(join(dir, "package.json"), "utf8"), '{\r\n    "name": "b",\r\n    "devDependencies": {\r\n        "@biomejs/biome": "2.0.0"\r\n    },\r\n    "scripts": {\r\n        "check:images": "oxlint-plugin-slimdeer --check"\r\n    }\r\n}\r\n');
  const again = slimdeer(dir, "--init", "--write");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /^Nothing written: package\.json already defines "check:images"\./);
  // and a tab-indented .oxlintrc.json stays tab-indented
  const tabs = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { oxlint: "1.90.0" } }), ".oxlintrc.json": '{\n\t"rules": {\n\t\t"eqeqeq": "error"\n\t}\n}\n' } });
  assert.equal(slimdeer(tabs, "--init", "--write").status, 0);
  assert.equal(readFileSync(join(tabs, ".oxlintrc.json"), "utf8"), '{\n\t"rules": {\n\t\t"eqeqeq": "error",\n\t\t"slimdeer/compressible-image": "warn"\n\t},\n\t"jsPlugins": ["oxlint-plugin-slimdeer"]\n}\n');
  // Vite+ keeps it in code: the guide, after the words a script can tell it by
  const vite = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { "vite-plus": "1.0.0" } }), "vite.config.ts": "export default {};\n" } });
  const guide = slimdeer(vite, "--init", "--write");
  assert.equal(guide.status, 1, guide.stderr);
  assert.match(guide.stdout, /^Nothing written: Vite\+ keeps its lint settings in vite\.config\.ts/);
});

test("--init --write adds its entries to .oxlintrc.json and leaves the rest of the file as it is", () => {
  const RULE = '"slimdeer/compressible-image": "warn"';
  const PLUGIN = '"jsPlugins": ["oxlint-plugin-slimdeer"]';
  const cases = [
    // as Vite's React TypeScript template ships it
    [`{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
`, (raw) => raw.replace("true }]\n  }\n}", `true }],\n    ${RULE}\n  },\n  ${PLUGIN}\n}`)],
    // brackets in a string, lists on one line, a byte order mark, CRLF, and no last line end
    ['\uFEFF{\r\n\t"rules": { "a}": "off" },\r\n\t"jsPlugins": ["x]"]\r\n}', (raw) => raw.replace('"off" }', `"off", ${RULE} }`).replace('"x]"]', '"x]", "oxlint-plugin-slimdeer"]')],
    ['{\n  "jsPlugins": [],\n  "rules": {}\n}\n', () => `{\n  "jsPlugins": ["oxlint-plugin-slimdeer"],\n  "rules": { ${RULE} }\n}\n`],
    ['{\n  "categories": {}\n}\n', () => `{\n  "categories": {},\n  ${PLUGIN},\n  "rules": { ${RULE} }\n}\n`],
    // of two rules lists, the last counts
    ['{\n  "rules": { "a": "off" },\n  "rules": { "b": "off" }\n}\n', (raw) => raw.replace('"b": "off" }\n', `"b": "off", ${RULE} },\n  ${PLUGIN}\n`)],
    // written again: one line, and rules that are no object
    ["{}", () => `{\n  "jsPlugins": [\n    "oxlint-plugin-slimdeer"\n  ],\n  "rules": { ${RULE} }\n}`],
    ['{\n  "rules": null\n}\n', () => `{\n  "rules": {\n    ${RULE}\n  },\n  "jsPlugins": [\n    "oxlint-plugin-slimdeer"\n  ]\n}\n`],
  ];
  for (const [raw, expected] of cases) {
    const dir = project({ images: [], files: { "package.json": '{"devDependencies":{"oxlint":"1.90.0"}}', ".oxlintrc.json": raw } });
    assert.match(writeInit(dir, {}).text, /^Updated \.oxlintrc\.json with slimdeer\/compressible-image\.\nNext, install: npm install --save-dev oxlint-plugin-slimdeer\nThen lint: npx oxlint\n/);
    assert.equal(readFileSync(join(dir, ".oxlintrc.json"), "utf8"), expected(raw));
  }
});

test("--init and --init --write name the pull request check, first where there is no linter, until a workflow has it", () => {
  const line = /^To catch heavy images on GitHub pull requests, .*:\n {3}npx oxlint-plugin-slimdeer --init --ci$/m;
  const manifests = [{ devDependencies: { oxlint: "*" } }, { devDependencies: { eslint: "*" } }, { devDependencies: { "vite-plus": "*" } }];
  for (const manifest of manifests) {
    const dir = project({ images: [], files: { "package.json": JSON.stringify(manifest) } });
    assert.match(initGuide(dir, {}), /^oxlint-plugin-slimdeer setup /);
    assert.match(initGuide(dir, {}), line);
    assert.equal(writeInit(dir, {}).text.split("--init --ci").length, 2);
  }
  const bare = project({ images: [], files: { "package.json": "{}", ".git/HEAD": "" } });
  unlinkSync(join(bare, ".oxlintrc.json"));
  assert.match(initGuide(bare, {}), /^This project has no oxlint or ESLint, so start with the check that needs neither\.\n\nTo catch heavy images [\s\S]+\n\noxlint-plugin-slimdeer setup \(oxlint\)\n/);
  assert.match(writeInit(bare, {}).text, line);
  // Biome's script checks every image already
  assert.doesNotMatch(initGuide(project({ images: [], files: { "package.json": '{"devDependencies":{"@biomejs/biome":"2"}}' } }), {}), /--init --ci/);
  assert.equal(slimdeer(bare, "--init", "--ci", "--write").status, 0);
  assert.match(initGuide(bare, {}), /^oxlint-plugin-slimdeer setup /);
  assert.doesNotMatch(initGuide(bare, {}) + writeInit(bare, {}).text, /--init --ci/);
});

test("--init says what pnpm 12 asks about the skill, only where pnpm installs the plugin", () => {
  const guide = (manifest) => initGuide(project({ images: [], files: { "package.json": JSON.stringify(manifest) } }), {});
  const asked = /pnpm add -D oxlint-plugin-slimdeer\n {3}\(pnpm 12 asks you to approve its `skills`: /;
  for (const tool of ["oxlint", "eslint", "@biomejs/biome"]) {
    assert.match(guide({ packageManager: "pnpm@12.30.1", devDependencies: { [tool]: "*" } }), asked);
    assert.doesNotMatch(guide({ devDependencies: { [tool]: "*" } }), /skills/);
  }
  assert.doesNotMatch(guide({ packageManager: "pnpm@12.30.1", devDependencies: { oxlint: "*", "oxlint-plugin-slimdeer": "*" } }), /skills/);
  assert.match(guide({ devEngines: { packageManager: { name: "bun" } }, devDependencies: { oxlint: "*" } }), /bun add -d oxlint-plugin-slimdeer/);
});

test("--init --skill never replaces a SKILL.md that differs from its own without --force", () => {
  const dir = project({ images: [], files: { "package.json": "{}" } });
  mkdirSync(join(dir, ".claude"));
  const bundled = readFileSync(join(plugin, "skills/oxlint-plugin-slimdeer/SKILL.md"), "utf8");
  const agents = join(dir, ".agents/skills/oxlint-plugin-slimdeer/SKILL.md");
  const claude = join(dir, ".claude/skills/oxlint-plugin-slimdeer/SKILL.md");
  const first = slimdeer(dir, "--init", "--skill");
  assert.equal(first.status, 0, first.stderr);
  assert.equal(first.stdout, "Installed agent skill to .agents/skills/oxlint-plugin-slimdeer/SKILL.md and .claude/skills/oxlint-plugin-slimdeer/SKILL.md.\n");
  writeFileSync(claude, `${bundled}\nOur own note.\n`);
  const kept = slimdeer(dir, "--init", "--skill");
  assert.equal(kept.status, 1, kept.stderr);
  assert.match(kept.stdout, /^Nothing written: the agent skill is already up to date at \.agents\/skills\/oxlint-plugin-slimdeer\/SKILL\.md\.\n\.claude\/skills\/oxlint-plugin-slimdeer\/SKILL\.md differs from the SKILL\.md this version brings/);
  assert.match(readFileSync(claude, "utf8"), /Our own note/);
  assert.equal(slimdeer(dir, "--init", "--force").status, 2);
  assert.equal(slimdeer(dir, "--check", "--force").status, 2);
  const forced = slimdeer(dir, "--init", "--skill", "--force");
  assert.equal(forced.status, 0, forced.stderr);
  assert.match(forced.stdout, /^Installed agent skill to \.claude\/skills\/oxlint-plugin-slimdeer\/SKILL\.md\./);
  assert.equal(readFileSync(claude, "utf8"), bundled);
  assert.equal(readFileSync(agents, "utf8"), bundled);
});

test("Oxlint setup reuses the configured alias and preserves an existing severity", () => {
  const plugins = [{ specifier: "oxlint-plugin-slimdeer", name: "photos" }];
  const dir = project({ images: [], files: {
    "package.json": JSON.stringify({ devDependencies: { oxlint: "*", "oxlint-plugin-slimdeer": "*" } }),
    ".oxlintrc.json": JSON.stringify({ jsPlugins: plugins, rules: {} }),
  } });
  const file = join(dir, ".oxlintrc.json");
  assert.match(initGuide(dir, {}), /photos\/compressible-image/);
  assert.equal(writeInit(dir, {}).done, true);
  const rules = { "photos/compressible-image": "warn" };
  assert.deepEqual(JSON.parse(readFileSync(file)), { jsPlugins: plugins, rules });
  rules["photos/compressible-image"] = ["error", { target: 87 }];
  const raw = JSON.stringify({ jsPlugins: plugins, rules });
  writeFileSync(file, raw);
  assert.match(writeInit(dir, {}).text, /already configures photos\/compressible-image/);
  assert.equal(readFileSync(file, "utf8"), raw);
  assert.equal(loadConfig(file).target, 87);
});

test("Oxlint setup reuses inherited plugins and leaves an inherited severity and target intact", () => {
  const jsPlugins = [{ name: "photos", specifier: "oxlint-plugin-slimdeer" }];
  const child = { extends: ["./base.json"] };
  const dir = project({ images: [], files: {
    "package.json": JSON.stringify({ type: "module", devDependencies: { oxlint: "*", "oxlint-plugin-slimdeer": "*" } }),
    ".oxlintrc.json": JSON.stringify(child),
    "base.json": JSON.stringify({ jsPlugins }),
    "app.js": 'export default "./shot.png";',
    "shot.png": board(),
  } });
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(plugin, join(dir, "node_modules/oxlint-plugin-slimdeer"), "junction");
  const file = join(dir, ".oxlintrc.json");
  const rule = "photos/compressible-image";
  const guide = initGuide(dir, {});
  assert.ok(guide.includes(rule));
  assert.doesNotMatch(guide, /"jsPlugins"/);
  assert.equal(writeInit(dir, {}).done, true);
  assert.deepEqual(JSON.parse(readFileSync(file)), { ...child, rules: { [rule]: "warn" } });
  assert.equal(oxlint(dir, "app.js").found.length, 1);

  writeFileSync(file, JSON.stringify(child));
  const setting = ["error", { target: 87 }];
  writeFileSync(join(dir, "base.json"), JSON.stringify({ jsPlugins, rules: { [rule]: setting } }));
  assert.ok(initGuide(dir, {}).includes(JSON.stringify(setting)));
  assert.match(writeInit(dir, {}).text, /already configures photos\/compressible-image/);
  assert.equal(readFileSync(file, "utf8"), JSON.stringify(child));
  assert.equal(loadConfig(file).target, 87);
});

test("setup tells a workspace package where to install a dependency missing from the config owner", () => {
  for (const tool of ["oxlint", "eslint"]) {
    const dir = project({ images: [], files: {
      "package.json": JSON.stringify({ devDependencies: { [tool]: "*" } }),
      "pnpm-workspace.yaml": "packages:\n  - packages/*\n",
      ".oxlintrc.json": "{}",
      "eslint.config.js": "export default [];",
      "packages/app/package.json": JSON.stringify({ devDependencies: { "oxlint-plugin-slimdeer": "*" } }),
    } });
    const sub = join(dir, "packages/app");
    const install = /[Ii]nstall in \.\.\/\.\.:\s+pnpm add -D --workspace-root oxlint-plugin-slimdeer/;
    assert.match(initGuide(sub, {}), install);
    assert.match(writeInit(sub, {}).text, install);
  }
});

test("ESLint setup imports the wrapper when it is the direct dependency of the config's package", () => {
  for (const type of ["module", "commonjs"]) {
    const dir = project({ images: [], files: {
      "package.json": JSON.stringify({ type, devDependencies: { eslint: "*", "eslint-plugin-slimdeer": "*" } }),
    } });
    unlinkSync(join(dir, "eslint.config.js"));
    const expected = type === "module" ? /import slimdeer from "eslint-plugin-slimdeer"/ : /require\("eslint-plugin-slimdeer"\)\.default/;
    assert.match(initGuide(dir, {}), expected);
    assert.equal(writeInit(dir, {}).done, true);
    const config = type === "module" ? "eslint.config.mjs" : "eslint.config.cjs";
    assert.match(readFileSync(join(dir, config), "utf8"), expected);
  }
  const dir = project({ images: [], files: {
    "package.json": JSON.stringify({ workspaces: ["packages/*"], devDependencies: { eslint: "*", "eslint-plugin-slimdeer": "*" } }),
    "packages/a/package.json": JSON.stringify({ name: "a", devDependencies: { "oxlint-plugin-slimdeer": "*" } }),
  } });
  assert.match(initGuide(join(dir, "packages/a"), {}), /from "eslint-plugin-slimdeer"/);
});

test("a missing or cyclic relative extends fails before measurements or review", () => {
  const dir = project({ images: [], files: {
    "app.json": '{"extends":["./base"]}',
    "base.jsonc": '{"extends":["./missing.json"]}',
  } });
  for (const mode of ["--check", "--review"]) {
    const run = slimdeer(dir, mode, "--config", "app.json");
    assert.equal(run.status, 2);
    assert.match(run.stderr, /base.jsonc.*cannot resolve extended config .*missing.json/);
  }
  writeFileSync(join(dir, "base.jsonc"), '{"extends":"./app.json"}');
  assert.throws(() => loadConfig(join(dir, "app.json")), /circular extends/);
});

test("an extends path needs no ./ in front, as in oxlint, and setup leaves what it sets alone", () => {
  const rule = ["error", { target: 87, minSavedBytes: 1000000 }];
  const child = JSON.stringify({ extends: ["configs/base.jsonc", "@acme/config"] });
  const dir = project({ images: [], files: {
    "package.json": JSON.stringify({ devDependencies: { oxlint: "*", "oxlint-plugin-slimdeer": "*" } }),
    "a.png": board(),
    ".oxlintrc.json": child,
    "configs/base.jsonc": JSON.stringify({ extends: ["more/rules.json"], jsPlugins: ["oxlint-plugin-slimdeer"] }),
    "configs/more/rules.json": JSON.stringify({ rules: { "slimdeer/compressible-image": rule } }),
  } });
  const file = join(dir, ".oxlintrc.json");
  assert.deepEqual(loadConfig(file), rule[1]);
  const check = slimdeer(dir, "--check", "--config", ".oxlintrc.json");
  assert.equal(check.status, 0, check.stdout + check.stderr);
  assert.match(writeInit(dir, {}).text, /already configures slimdeer\/compressible-image/);
  assert.equal(readFileSync(file, "utf8"), child);
  // a name that isn't there stops the check, as it stops oxlint
  writeFileSync(file, JSON.stringify({ extends: ["node_modules/gone/base.json"] }));
  const missing = slimdeer(dir, "--check", "--config", ".oxlintrc.json");
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /cannot resolve extended config node_modules\/gone\/base\.json/);
});

test("--init --ci previews the same read-only PR workflow as the guides, and --write never replaces one", () => {
  const dir = project({ images: [], files: { "packages/site/package.json": "{}" } });
  mkdirSync(join(dir, ".git"));
  const cwd = join(dir, "packages/site");
  const original = readFileSync(join(dir, ".oxlintrc.json"));
  const preview = slimdeer(cwd, "--init", "--ci");
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(existsSync(join(dir, ".github")), false);
  assert.match(preview.stdout, /on: pull_request\npermissions:\n  contents: read/);
  assert.match(preview.stdout, /fail-on-findings: "false"/);
  assert.doesNotMatch(preview.stdout, /pull-requests: write|npm install|comment:|pull_request_target/);
  for (const file of ["README.md", "docs/ci.md", "docs/check-screenshots-in-pull-requests.md", "docs/frameworks.md"]) {
    const guide = readFileSync(join(plugin, file), "utf8").replaceAll("\r\n", "\n");
    assert.ok(guide.includes(preview.stdout), file);
  }
  // The separate site's patch carries the same workflow inside the visible code block.
  const patch = readFileSync(join(plugin, "docs/website/imagelint.dev.patch"), "utf8");
  const additions = patch.split(/\r?\n/).filter((line) => line.startsWith("+")).map((line) => line.slice(1)).join("\n");
  assert.ok(additions.includes(`<pre><code>${preview.stdout.trimEnd()}</code></pre>`));
  assert.equal(additions.split('href="https://lndgalante.github.io/oxlint-plugin-slimdeer/"').length - 1, 4);
  assert.doesNotMatch(additions, /\bnpx slimdeer\b|data-copy=|--skill --write/);
  for (const args of [["--ci"], ["--init", "--ci", "--force"], ["--init", "--ci", "--skill"], ["--init", "--ci", "--check"], ["--init", "--ci", "public"]]) {
    assert.equal(slimdeer(cwd, ...args).status, 2, args.join(" "));
  }
  const write = () => slimdeer(cwd, "--init", "--ci", "--write");
  assert.equal(write().status, 0);
  const file = join(dir, ".github/workflows/images.yml");
  assert.equal(readFileSync(file, "utf8"), preview.stdout);
  assert.match(write().stdout, /already contains/);
  writeFileSync(file, "custom workflow");
  assert.equal(write().status, 1);
  assert.equal(readFileSync(file, "utf8"), "custom workflow");
  assert.deepEqual(readFileSync(join(dir, ".oxlintrc.json")), original);

  const linked = project({ images: [] });
  const outside = project({ images: [] });
  symlinkSync(outside, join(linked, ".github"), "junction");
  assert.equal(slimdeer(linked, "--init", "--ci", "--write").status, 1);
  assert.equal(existsSync(join(outside, "workflows")), false);
});
