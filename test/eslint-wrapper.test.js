import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const wrapper = join(root, "packages", "eslint-plugin-slimdeer");

function npmCli() {
  const set = process.env.npm_execpath;
  if (set && /npm-cli\.[cm]?js$/.test(set)) return set;
  const home = dirname(process.execPath);
  const found = [join(home, "node_modules", "npm", "bin", "npm-cli.js"), join(home, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"), join(home, "npm")].find(existsSync);
  const cli = found && realpathSync(found);
  return cli && /npm-cli\.[cm]?js$/.test(cli) ? cli : undefined;
}

test("eslint-plugin-slimdeer stays in version lockstep and packs only its thin entry files", (t) => {
  const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const wrapPkg = JSON.parse(readFileSync(join(wrapper, "package.json"), "utf8"));
  assert.equal(wrapPkg.version, rootPkg.version);
  assert.equal(wrapPkg.dependencies["oxlint-plugin-slimdeer"], rootPkg.version);
  assert.deepEqual(wrapPkg.bin, { "eslint-plugin-slimdeer": "bin.js", slimdeer: "bin.js" });
  assert.match(readFileSync(join(wrapper, "bin.js"), "utf8"), /^#!\/usr\/bin\/env node\r?\n/);

  const cli = npmCli();
  if (!cli) return t.skip("npm's script was not found next to this node");
  const cache = mkdtempSync(join(tmpdir(), "slimdeer-eslint-wrap-"));
  try {
    const run = spawnSync(process.execPath, [cli, "--cache", join(cache, "npm-cache"), "--offline", "--ignore-scripts", "--no-audit", "--no-fund", "pack", "--dry-run", "--json"], {
      cwd: wrapper,
      encoding: "utf8",
      timeout: 120_000,
    });
    assert.equal(run.status, 0, `${run.error ?? ""}${run.stderr}`);
    const [packed] = JSON.parse(run.stdout);
    assert.deepEqual(packed.files.map((file) => file.path).sort(), ["LICENSE", "README.md", "bin.js", "index.d.ts", "index.js", "package.json"]);
  } finally {
    rmSync(cache, { recursive: true, force: true });
  }
});

test("eslint-plugin-slimdeer re-exports the ESLint rule, configs.recommended, and CLI shim", () => {
  const app = mkdtempSync(join(tmpdir(), "slimdeer-eslint-consumer-"));
  try {
    mkdirSync(join(app, "node_modules"), { recursive: true });
    mkdirSync(join(app, "src"), { recursive: true });
    symlinkSync(root, join(app, "node_modules", "oxlint-plugin-slimdeer"), "dir");
    cpSync(wrapper, join(app, "node_modules", "eslint-plugin-slimdeer"), { recursive: true });
    const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    writeFileSync(join(app, "package.json"), JSON.stringify({ private: true, type: "module", devDependencies: { "eslint-plugin-slimdeer": rootPkg.version } }));
    const ver = spawnSync(process.execPath, [join(app, "node_modules", "eslint-plugin-slimdeer", "bin.js"), "--version"], { cwd: app, encoding: "utf8" });
    assert.equal(ver.status, 0, ver.stderr);
    assert.equal(ver.stdout.trim(), rootPkg.version);

    copyFileSync(join(root, "example", "src", "assets", "crystal-ball.png"), join(app, "src", "crystal-ball.png"));
    writeFileSync(join(app, "src", "app.js"), 'export const img = "./crystal-ball.png";\n');
    writeFileSync(join(app, "eslint.config.mjs"), 'import slimdeer from "eslint-plugin-slimdeer";\nexport default [slimdeer.configs.recommended];\n');

    // Warm the cache via the wrapper CLI, then verify ESLint reports the compressible-image warning.
    const check = spawnSync(process.execPath, [join(app, "node_modules", "eslint-plugin-slimdeer", "bin.js"), "--check", "src"], { cwd: app, encoding: "utf8", timeout: 120_000 });
    assert.equal(check.status, 1, check.stderr);

    const lint = spawnSync(process.execPath, [join(root, "node_modules", "eslint", "bin", "eslint.js"), "--format", "json", "src"], { cwd: app, encoding: "utf8", timeout: 120_000 });
    assert.equal(lint.status, 0, lint.stderr);
    const warnings = JSON.parse(lint.stdout).flatMap((f) => f.messages).filter((m) => m.ruleId === "slimdeer/compressible-image");
    assert.equal(warnings.length, 1);
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
});
