// Optional contract probes for the December 13 review. No downloads, ports or changes to the checkout.
// Run after npm ci. --strict exits 1 for open observations. Harness or control failures always fail.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { key } from "../../../src/cache.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const plugin = "oxlint-plugin-slimdeer";
const rule = "slimdeer/compressible-image";
const sample = (path) => readFileSync(join(root, "example", path));
const ball = sample("src/assets/crystal-ball.png");
const diagram = sample("src/assets/diagram.png");
const photo = sample("public/photo.jpg");
const cache = "node_modules/.cache/slimdeer/";
const list = cache + "flagged.json";
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(GIT_|GITHUB_|SLIMDEER_|ESLINT_|NODE_OPTIONS$|VITE_PLUS_)/.test(k)));
Object.assign(env, { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file", CI: "true" });
const scratch = mkdtempSync(join(tmpdir(), "slimdeer-audit-"));
let cwd;
let observations = 0;
let checks = 0;
function check(label, ok, evidence) {
  checks++;
  if (!ok) observations++;
  console.log(ok ? "PASS" : "REVIEW", label, JSON.stringify(evidence));
}
function run(tool, ...args) {
  const result = spawnSync(tool, args, { cwd, env, encoding: "utf8", timeout: 120_000 });
  if (result.error) throw result.error;
  assert.notEqual(result.status, null, result.stderr);
  return result;
}
function expect(result, status) {
  assert.equal(result.status, status, result.stdout + result.stderr);
  return result;
}
const cli = (...args) => run(process.execPath, join(root, "bin/slimdeer.js"), ...args);
const es = () => run(process.execPath, join(root, "node_modules/eslint/bin/eslint.js"), "app.js");
const ox = () => run(process.execPath, join(root, "node_modules/oxlint/bin/oxlint"), "app.js");
const git = (...args) => expect(run("git", "-c", "user.name=Audit", "-c", "user.email=audit@example.invalid", ...args), 0).stdout.trim();
const read = (path) => readFileSync(join(cwd, path));
const size = (path) => statSync(join(cwd, path)).size;
const flagged = () => existsSync(join(cwd, list)) ? JSON.parse(read(list)).images.map(({ file }) => file) : [];
function put(path, data) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), typeof data === "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data));
}
function project(name, options = {}, settings = {}) {
  cwd = join(scratch, name);
  put("package.json", { type: "module", private: true, devDependencies: { eslint: "*", [plugin]: "*" } });
  put(".gitignore", "node_modules/\n");
  put("app.js", 'export default "./a.png";\n');
  put("a.png", ball);
  const config = { rules: { [rule]: ["error", options] }, settings };
  put("eslint.config.mjs", 'import p from "' + plugin + '"; export default [{plugins:{slimdeer:p}, ...' + JSON.stringify(config) + "}];\n");
  put(".oxlintrc.json", { jsPlugins: [plugin], ...config });
}
function commit() {
  git("add", "-A");
  git("commit", "-qm", "fixture");
}
function init() {
  git("init", "-q");
  commit();
}

try {
  const installed = join(scratch, "node_modules", plugin);
  for (const part of ["src", "engine", "bin", "package.json"]) cpSync(join(root, part), join(installed, part), { recursive: true });

  project("static", { scan: "referenced" });
  expect(es(), 1);
  expect(ox(), 1);
  assert.deepEqual(flagged(), ["a.png"]);
  expect(cli("--review", "--flagged"), 0);
  const html = read(cache + "review/index.html").toString();
  const command = html.match(/<pre id="command"[^>]*>([^<]*)<\/pre>/)?.[1];
  assert.ok(command, "inspect the new review command format");
  put("a.png", diagram);
  expect(cli("--flagged"), 1);
  assert.ok(read("a.png").equals(diagram), "the keyed write should reject changed bytes");
  // Only replay this exact simple command. Never pass generated HTML to a shell.
  assert.match(command, /^npx oxlint-plugin-slimdeer (?:--reviewed [a-f0-9]{32} )?a\.png$/);
  const copied = cli(...command.split(" ").slice(2));
  check("A1 static review binds the source", copied.status !== 0 && read("a.png").equals(diagram), { command, exit: copied.status, before: diagram.length, after: size("a.png") });

  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    project("stale", { scan: "referenced" });
    put("b.png", ball);
    expect(es(), 1);
    assert.deepEqual(flagged(), ["a.png"]);
    chmodSync(join(cwd, list), 0o444);
    put("app.js", 'export default "./b.png";\n');
    const lint = expect(es(), 1);
    assert.match(lint.stdout, /b\.png/);
    const files = flagged();
    const command = /npx oxlint-plugin-slimdeer (--flagged(?: --lint-id [a-f0-9]{24})?)$/m.exec(lint.stderr)?.[1];
    const suggested = Boolean(command);
    const result = suggested ? cli(...command.split(" ")) : { status: null };
    const correct = !suggested || (command.includes("--lint-id") && result.status === 0 && files.join() === "b.png" && size("b.png") < ball.length);
    check("A2 the second lint cannot lead to writing the first selection", read("a.png").equals(ball) && correct,
      { lint: "b.png", suggested, files, exit: result.status, a: size("a.png"), b: size("b.png") });
  } else console.log("SKIP A2 read-only mode needs non-root POSIX");

  project("unnamed", { unreferenced: "error" });
  put("b.png", ball);
  const both = expect(es(), 1);
  const files = flagged();
  const singular = /to shrink the flagged image in place/.test(both.stderr);
  check("A3 bulk command count includes unreferenced flags", files.length === 2 && !singular, { singular, files });

  project("blocked", { unreferenced: "error" }, { slimdeer: { cacheDir: "blocked" } });
  put("blocked", "not a directory");
  expect(cli("--check", "--cache-dir", "blocked"), 2);
  for (const lint of [es, ox]) {
    const result = lint();
    assert.match(result.stderr + result.stdout, /failed|incomplete|blocked/i);
    check("A4 " + lint.name + " reports an incomplete error-level lint", result.status === 1, { exit: result.status, cli: 2 });
  }

  project("invalid");
  const args = ["--check", "--format", "webp", "--json"];
  const warm = JSON.parse(expect(cli(...args), 1).stdout);
  const copy = readdirSync(join(cwd, cache)).find((n) => n.endsWith(".json") && JSON.parse(read(cache + n)).format === "webp");
  assert.ok(copy);
  put(cache + copy, {});
  const result = cli(...args);
  const after = JSON.parse(result.stdout);
  check("A5 invalid WebP cache is rejected or remeasured", result.status === 2 || (result.status === 1 && after.totals.saved === warm.totals.saved),
    { before: warm.totals.saved, after: after.totals?.saved, exit: result.status });
  for (const lint of [es, ox]) {
    put(cache + key(ball) + ".json", {});
    const control = cli("--check", "--json");
    const linted = lint();
    check("A5 " + lint.name + " rejects or remeasures an invalid PNG cache", linted.status === 1, { exit: linted.status, cli: control.status });
  }

  project("scope");
  init();
  const baseline = "tests/card.spec.ts-snapshots/chrome.png";
  put(baseline, ball);
  commit();
  const checkFiles = (...args) => {
    const result = cli("--check", "--json", ...args);
    assert.ok([0, 1].includes(result.status), result.stderr);
    return JSON.parse(result.stdout).images.map(({ file }) => file);
  };
  const full = checkFiles();
  const diff = checkFiles("--since", "HEAD^..HEAD");
  assert.ok(full.includes("a.png"));
  check("A6 default Git scope respects the snapshot policy", !diff.includes(baseline), { full, diff });

  if (process.platform !== "win32") {
    project("type-change");
    symlinkSync("a.png", join(cwd, "image.png"));
    init();
    unlinkSync(join(cwd, "image.png"));
    put("image.png", ball);
    commit();
    const single = checkFiles("--since", "HEAD^");
    const pair = checkFiles("--since", "HEAD^..HEAD");
    assert.deepEqual(pair, ["image.png"]);
    check("A7 a replacement regular file is measured in both Git modes", single.includes("image.png"), { single, pair });
  } else console.log("SKIP A7 POSIX symlink fixture");

  project("metadata");
  init();
  put("other/shot.png", ball);
  commit();
  const range = ["--since", "HEAD^..HEAD", "--exclude", "*.png"];
  const before = checkFiles(...range);
  assert.deepEqual(before, ["other/shot.png"]);
  put("other/package.json", { private: true });
  const edited = checkFiles(...range);
  check("A8 fixed-range exclusions ignore an untracked package boundary", edited.join() === before.join(), { before, edited });

  project("glob");
  put("public/a.png", ball);
  put("public/art.png/nested.jpg", photo);
  const glob = "public/*.png";
  const selected = checkFiles(glob);
  expect(cli(glob), 0);
  assert.ok(!read("public/a.png").equals(ball));
  check("A9 positive glob ends at the file", read("public/art.png/nested.jpg").equals(photo),
    { glob, selected, before: photo.length, after: size("public/art.png/nested.jpg") });

  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    project("inaccessible");
    put("public/tiny.png", sample("src/assets/heart.png"));
    put("public/private/a.png", ball);
    const folder = join(cwd, "public/private");
    chmodSync(folder, 0);
    try {
      const direct = expect(cli("--check", "--json", "public"), 2);
      const expanded = cli("--check", "--json", "public/**/*.png");
      check("A10 a quoted glob reports an unreadable subtree", expanded.status === direct.status,
        { direct: direct.status, glob: expanded.status, errors: JSON.parse(expanded.stdout).errors });
    } finally {
      chmodSync(folder, 0o755);
    }
  } else console.log("SKIP A10 permission fixture needs non-root POSIX");

  project("imports", { scan: "referenced" });
  put("package.json", { type: "module", imports: { "#logo": "./a.png" } });
  put("app.js", 'import logo from "#logo";\n');
  const alias = es();
  put("app.js", 'import logo from "./a.png";\n');
  const direct = expect(es(), 1);
  check("B1 exact extensionless package import has a diagnostic", alias.status === direct.status, { alias: alias.status, direct: direct.status });

  project("setup");
  unlinkSync(join(cwd, ".oxlintrc.json"));
  put("eslint.config.mjs", "// npm install eslint-plugin-slimdeer\nexport default [{}];\n");
  const setup = cli("--init", "--write");
  const verify = setup.status === 1 && setup.stdout.includes("--print-config") && read("eslint.config.mjs").toString().endsWith("export default [{}];\n");
  check("B2 a comment alone does not imply ESLint setup", verify, { message: setup.stdout.split("\n")[0], lint: es().status });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
console.log(observations + " open observations in " + checks + " checks.");
if (observations && process.argv.includes("--strict")) process.exitCode = 1;
