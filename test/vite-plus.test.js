// Under Vite+: `vp lint` and `vp exec` set VP_USER_AGENT for what they run, and the commands the
// lint, the command and the review page print then start with `vp exec`, as npm can refuse npx in a
// Vite+ app.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { cacheDir } from "../src/cache.js";
import { reviewCommand, runner, shrinkCommand } from "../src/text.js";
import { plugin, project } from "./helpers.js";

/** A script of this package run in `dir` as Vite+ 1.7.0 runs one, in a GitHub Actions step whose job summary is summary.md there. */
function underVp(dir, script, ...args) {
  const env = { ...process.env, VP_USER_AGENT: "vp/1.7.0", GITHUB_STEP_SUMMARY: join(dir, "summary.md") };
  return spawnSync(process.execPath, [join(plugin, script), ...args], { cwd: dir, encoding: "utf8", timeout: 300_000, env });
}

test("a printed command starts with vp exec only when Vite+ started the process", (t) => {
  assert.equal(runner({}), "npx oxlint-plugin-slimdeer");
  assert.equal(runner({ VP_USER_AGENT: "vp/1.7.0" }), "vp exec oxlint-plugin-slimdeer");
  assert.equal(runner({ VP_USER_AGENT: "" }), "npx oxlint-plugin-slimdeer");
  assert.equal(runner({ npm_config_user_agent: "pnpm/10.0.0 npm/? node/v24.0.0 darwin arm64" }), "npx oxlint-plugin-slimdeer");

  process.env.VP_USER_AGENT = "vp/1.7.0";
  t.after(() => delete process.env.VP_USER_AGENT);
  assert.equal(shrinkCommand(["public/hero.png"], 87, "linux").text, "vp exec oxlint-plugin-slimdeer public/hero.png --target 87");
  assert.deepEqual(reviewCommand([], { format: "webp" }, "win32"), { text: "vp exec oxlint-plugin-slimdeer --review --format webp", shell: "" });
  // a path PowerShell has to quote still runs node on the script itself, with no runner
  const quoted = shrinkCommand(["public/my hero.png"], undefined, "win32");
  assert.equal(quoted.shell, " in PowerShell");
  assert.match(quoted.text, /^& .+ 'public\/my hero\.png'$/);
});

test("a printed command names the package whose command the project has installed, never the bare slimdeer", () => {
  const bin = (dir, ...names) => {
    mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
    for (const name of names) writeFileSync(join(dir, "node_modules", ".bin", name), "");
  };
  // pnpm links only a project's own dependencies' commands: the ESLint wrapper's two
  const wrapper = project({ images: [] });
  bin(wrapper, "eslint-plugin-slimdeer", "slimdeer");
  bin(join(wrapper, "packages", "app"), "oxlint-plugin-slimdeer");
  mkdirSync(join(wrapper, "packages", "site"), { recursive: true });
  assert.equal(runner({}, wrapper), "npx eslint-plugin-slimdeer");
  // npx looks from the folder up, as in a package of a workspace whose root has the wrapper
  assert.equal(runner({}, join(wrapper, "packages", "site")), "npx eslint-plugin-slimdeer");
  assert.equal(runner({ VP_USER_AGENT: "vp/1.7.0" }, wrapper), "vp exec eslint-plugin-slimdeer");
  // the plugin's own command first, nearest first
  assert.equal(runner({}, join(wrapper, "packages", "app")), "npx oxlint-plugin-slimdeer");
  const both = project({ images: [] });
  bin(both, "eslint-plugin-slimdeer", "oxlint-plugin-slimdeer");
  assert.equal(runner({}, both), "npx oxlint-plugin-slimdeer");
  // npx slimdeer would fetch whatever package takes that name on npm
  const bare = project({ images: [] });
  bin(bare, "slimdeer");
  assert.equal(runner({}, bare), "npx oxlint-plugin-slimdeer");

  // what a lint in the wrapper's project prints
  const files = { "src/App.jsx": 'export const a = <img src="/hero.png" />;\n' };
  const dir = project({ files, images: ["public/hero.png"] });
  bin(dir, "eslint-plugin-slimdeer", "slimdeer");
  const lint = spawnSync(process.execPath, [join(plugin, "node_modules", "oxlint", "bin", "oxlint"), "--format", "unix"], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(lint.status, 0, lint.stderr);
  assert.match(lint.stdout, /\. Run: npx eslint-plugin-slimdeer public\/hero\.png \[Warning/);
  assert.match(lint.stderr, /, run: npx eslint-plugin-slimdeer --flagged --lint-id [a-f0-9]{24}$/m);
  assert.doesNotMatch(lint.stdout + lint.stderr, /oxlint-plugin-slimdeer |npx slimdeer/);
});

test("a lint and the command run by Vite+ print commands that start with vp exec", () => {
  const files = { "src/App.jsx": 'export const a = <img src="/hero.png" />;\nexport const b = <img src="/photo.jpg" />;\n' };
  const dir = project({ files, images: ["public/hero.png", "public/photo.jpg"] });
  const none = underVp(dir, "bin/slimdeer.js", "--flagged");
  assert.equal(none.stderr, "oxlint-plugin-slimdeer: no list of flagged images here: lint in this folder first (vp lint, or eslint without --cache); if a lint here flagged no image, there is nothing to do\n");

  const lint = underVp(dir, "node_modules/oxlint/bin/oxlint", "--format", "unix");
  assert.equal(lint.status, 0, lint.stderr);
  assert.match(lint.stdout, /\. Run: vp exec oxlint-plugin-slimdeer public\/hero\.png \[Warning/);
  // the photo, below quality 80, gives the review first, the same way
  assert.match(lint.stdout, /\. Lossy, so see it first: vp exec oxlint-plugin-slimdeer --review public\/photo\.jpg; then, to shrink it, run: vp exec oxlint-plugin-slimdeer public\/photo\.jpg \[Warning/);
  assert.match(lint.stderr, /, run: vp exec oxlint-plugin-slimdeer --review --flagged --lint-id [a-f0-9]{24}$/m);
  assert.match(lint.stderr, /, run: vp exec oxlint-plugin-slimdeer --flagged --lint-id [a-f0-9]{24}$/m);
  assert.doesNotMatch(lint.stdout + lint.stderr, /npx/);

  const check = underVp(dir, "bin/slimdeer.js", "--check");
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stdout, /^slimdeer: to see both before and after on one page first \(1 below quality 80\), run: vp exec oxlint-plugin-slimdeer --review$/m);
  assert.match(check.stdout, /, run: vp exec oxlint-plugin-slimdeer public\/hero\.png public\/photo\.jpg$/m);
  assert.doesNotMatch(check.stdout + check.stderr, /npx/);

  // the lint's job summary, then --check's
  const summary = readFileSync(join(dir, "summary.md"), "utf8");
  const id = lint.stderr.match(/--lint-id ([a-f0-9]{24})/)[1];
  for (const command of [`--review --flagged --lint-id ${id}`, `--flagged --lint-id ${id}`, "--review", "public/hero.png public/photo.jpg"]) {
    assert.ok(summary.includes(`\n\`\`\`\nvp exec oxlint-plugin-slimdeer ${command}\n\`\`\`\n`), command);
  }
  assert.doesNotMatch(summary, /npx/);

  const mistake = underVp(dir, "bin/slimdeer.js", "--flagged", "--format", "webp");
  assert.equal(mistake.status, 2);
  assert.match(mistake.stderr, /review them first with vp exec oxlint-plugin-slimdeer --review --flagged --format webp, and run the command the page gives\nRun vp exec oxlint-plugin-slimdeer --help to see every option\.\n$/);

  const review = underVp(dir, "bin/slimdeer.js", "--review", "--flagged");
  assert.equal(review.status, 0, review.stderr);
  const page = readFileSync(join(cacheDir(dir), "review", "index.html"), "utf8");
  assert.ok(page.includes('"plain":"vp exec oxlint-plugin-slimdeer"'), "the page's commands start with vp exec");
  assert.doesNotMatch(page, /npx oxlint-plugin-slimdeer/);
});

test("run bare by Vite+, the command starts each line with vp exec, in columns, and links Vite+'s quick start", () => {
  const dir = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { "vite-plus": "^1.7.0" } }) } });
  const run = underVp(dir, "bin/slimdeer.js");
  assert.equal(run.status, 2);
  assert.ok(run.stderr.includes(`
  vp exec oxlint-plugin-slimdeer --review --open   show each image before and after, on a page
  vp exec oxlint-plugin-slimdeer --check           list them here
  vp exec oxlint-plugin-slimdeer IMAGE...          shrink images in place (lossy)
  vp exec oxlint-plugin-slimdeer --help            every option

The lint rule, for your editor and pull requests:
https://github.com/lndgalante/oxlint-plugin-slimdeer#quick-start-with-vite
`), run.stderr);
  assert.doesNotMatch(run.stderr, /npx/);
  // a workspace package, whose own package.json names no vite-plus: still Vite+'s, like its commands
  const workspace = project({ images: [], files: { "package.json": JSON.stringify({ name: "web", private: true }) } });
  assert.match(underVp(workspace, "bin/slimdeer.js").stderr, /\n {2}vp exec oxlint-plugin-slimdeer --check {11}list them here\n[\s\S]*\nhttps:\/\/github\.com\/lndgalante\/oxlint-plugin-slimdeer#quick-start-with-vite\n$/);
  const typo = underVp(dir, "bin/slimdeer.js", "--chek");
  assert.equal(typo.stderr, "oxlint-plugin-slimdeer: unknown option --chek; did you mean --check?\nRun vp exec oxlint-plugin-slimdeer --help to see every option.\n");
});
