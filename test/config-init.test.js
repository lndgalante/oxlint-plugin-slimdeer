// --config (loading target, thresholds, exclude and cacheDir from an oxlint config), --init
// (printing tailored setup instructions without modifying files), and --jobs / SLIMDEER_JOBS.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { workerLimit } from "../src/batch.js";
import { key } from "../src/cache.js";
import { loadConfig } from "../src/config.js";
import { initGuide, quickStart, writeInit } from "../src/setup.js";
import { board, eslint, names, plugin, project, slimdeer } from "./helpers.js";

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
  assert.match(preserved, /contains comments, so it was left untouched/);
  assert.equal(readFileSync(join(oxDir, ".oxlintrc.jsonc"), "utf8"), jsonc);

  // 3. ESLint config creation (.mjs and .cjs)
  const esMjsDir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { eslint: "^10.0.0" } }) } });
  unlinkSync(join(esMjsDir, "eslint.config.js"));
  assert.match(writeInit(esMjsDir, {}), /Created eslint\.config\.mjs/);
  assert.match(readFileSync(join(esMjsDir, "eslint.config.mjs"), "utf8"), /export default \[\n  slimdeer\.configs\.recommended,\n\];/);

  const esCjsDir = project({ images: [], files: { "package.json": JSON.stringify({ type: "commonjs", devDependencies: { eslint: "^10.0.0" } }) } });
  unlinkSync(join(esCjsDir, "eslint.config.js"));
  assert.match(writeInit(esCjsDir, {}), /Created eslint\.config\.cjs/);
  assert.match(readFileSync(join(esCjsDir, "eslint.config.cjs"), "utf8"), /module\.exports = \[\n  slimdeer\.configs\.recommended,\n\];/);

  // 4. Biome package.json script addition
  const biomeDir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { "@biomejs/biome": "^2.0.0" } }, null, 2) } });
  assert.match(writeInit(biomeDir, {}), /Added "check:images" script to package\.json/);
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
  assert.match(writeInit(reactEsDir, {}), /Created eslint\.config\.mjs/);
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
    ["eslint.config.mjs", "commonjs", null],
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
    if (existing?.startsWith("module.exports")) assert.match(snippet[2], /module\.exports/);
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
