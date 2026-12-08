import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { board, plugin, project } from "./helpers.js";

test("the documented PR workflow gates on the CLI result and keeps one current bot comment", { skip: process.platform === "win32" }, async () => {
  const guide = readFileSync(join(plugin, "docs", "ci.md"), "utf8");
  const workflow = guide.split("# .github/workflows/images-comment.yml\n")[1].split("\n```")[0];
  const check = workflow.match(/run: \|\n((?: {10}[^\n]+\n)+)/)[1];
  const comment = workflow.split("          script: |\n")[1];
  assert.match(workflow, /!cancelled\(\) && steps\.slimdeer\.outputs\.code != ''/);
  assert.match(workflow, /CHECK_CODE: \$\{\{ steps\.slimdeer\.outputs\.code \}\}/);
  assert.match(workflow, /pull_request\.head\.repo\.full_name == github\.repository/);

  const cwd = project({ images: [], files: { "hero.png": board() } });
  const run = (cmd, args) => {
    const result = spawnSync(cmd, args, { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
  };
  run("git", ["init", "-q"]);
  run("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Base"]);
  run("git", ["update-ref", "refs/remotes/origin/main", "HEAD"]);
  run("git", ["add", "hero.png"]);

  const env = {
    ...process.env,
    NODE_BIN: process.execPath,
    SLIMDEER_BIN: join(plugin, "bin", "slimdeer.js"),
    GITHUB_WORKSPACE: cwd,
    GITHUB_BASE_REF: "main",
    GITHUB_OUTPUT: join(cwd, "output"),
    GITHUB_STEP_SUMMARY: join(cwd, "summary.md"),
    RUNNER_TEMP: join(cwd, "temp"),
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_REPOSITORY: "org/site",
  };
  mkdirSync(env.RUNNER_TEMP);
  const marker = "<!-- slimdeer-pr-check -->";
  const comments = [{ id: 1, body: marker, user: { login: "some-user" } }];
  const calls = [];
  const issues = {
    listComments() {},
    createComment({ body }) {
      calls.push("create");
      comments.push({ id: 2, body, user: { login: "github-actions[bot]" } });
    },
    updateComment({ comment_id, body }) {
      calls.push("update");
      comments.find(c => c.id === comment_id).body = body;
    },
    deleteComment({ comment_id }) {
      calls.push("delete");
      comments.splice(comments.findIndex(c => c.id === comment_id), 1);
    },
  };
  async function checkPR(code) {
    writeFileSync(env.GITHUB_OUTPUT, "");
    writeFileSync(env.GITHUB_STEP_SUMMARY, "");
    const localCLI = 'npx() { shift; "$NODE_BIN" "$SLIMDEER_BIN" "$@"; }\n';
    const result = spawnSync("bash", ["-e", "-c", localCLI + check], { cwd, encoding: "utf8", env });
    assert.equal(result.status, code, result.stderr || result.stdout);
    assert.equal(readFileSync(env.GITHUB_OUTPUT, "utf8").trim(), `code=${code}`);
    await runInNewContext(`(async () => {\n${comment}\n})()`, {
      require: createRequire(import.meta.url),
      process: { env: { ...env, CHECK_CODE: String(code) } },
      context: { repo: { owner: "org", repo: "site" }, issue: { number: 1 }, runId: 42 },
      github: { rest: { issues }, paginate: async () => comments },
    });
  }

  await checkPR(1);
  assert.match(comments[1].body, /hero\.png/);
  await checkPR(1);
  env.GITHUB_BASE_REF = "missing";
  await checkPR(2);
  assert.match(comments[1].body, /could not finish/);
  assert.doesNotMatch(comments[1].body, /hero\.png/);
  env.GITHUB_BASE_REF = "main";
  run("git", ["reset", "-q", "--", "hero.png"]);
  unlinkSync(join(cwd, "hero.png"));
  await checkPR(0);
  await checkPR(0);
  assert.deepEqual(calls, ["create", "update", "update", "delete"]);
  assert.deepEqual(comments.map(c => c.id), [1]);
});

test("root action.yml runs zero-install PR image checks, emits ::warning annotations, and respects fail-on-findings", { skip: process.platform === "win32" }, () => {
  const action = readFileSync(join(plugin, "action.yml"), "utf8");
  const desc = /^description:\s*"([^"]+)"/m.exec(action)?.[1] ?? "";
  assert.ok(desc.length > 0 && desc.length < 125, `GitHub Marketplace requires description < 125 chars, got ${desc.length}`);
  assert.match(action, /^branding:\n  icon: "image"\n  color: "green"/m);
  const script = action.split("      run: |\n")[1].split("\n\n    - name: Update sticky PR comment")[0].replace(/^ {8}/gm, "");

  const cwd = project({ images: [], files: { "public/hero.png": board() } });
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
  };
  git("init", "-q");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("add", "public/hero.png");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "Add hero");

  const output = join(cwd, "github_output");
  const summary = join(cwd, "step_summary.md");
  const temp = join(cwd, "runner_temp");
  mkdirSync(temp);

  const baseEnv = {
    ...process.env,
    GITHUB_ACTION_PATH: plugin,
    GITHUB_WORKSPACE: cwd,
    GITHUB_BASE_REF: "main",
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    RUNNER_TEMP: temp,
    INPUT_PATHS: "",
    INPUT_SINCE: "",
    INPUT_CONFIG: "",
    INPUT_TARGET: "",
    INPUT_FORMAT: "",
    INPUT_EXCLUDE: "",
    INPUT_CACHE_DIR: "",
    INPUT_JOBS: "",
    INPUT_FAIL_ON_FINDINGS: "true",
  };

  writeFileSync(output, "");
  writeFileSync(summary, "");
  const failing = spawnSync("bash", ["-e", "-c", script], { cwd, encoding: "utf8", env: baseEnv });
  assert.equal(failing.status, 1, failing.stderr || failing.stdout);
  assert.match(failing.stdout, /^::warning file=public\/hero\.png,title=slimdeer::/m);
  assert.equal(readFileSync(output, "utf8").trim(), "code=1");
  assert.match(readFileSync(join(temp, "slimdeer.md"), "utf8"), /hero\.png/);

  writeFileSync(output, "");
  writeFileSync(summary, "");
  const nonBlocking = spawnSync("bash", ["-e", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...baseEnv, INPUT_FAIL_ON_FINDINGS: "false" },
  });
  assert.equal(nonBlocking.status, 0, nonBlocking.stderr || nonBlocking.stdout);
  assert.equal(readFileSync(output, "utf8").trim(), "code=1");

  // Paths containing spaces and code=2 LFS pointer error reporting in slimdeer.md
  mkdirSync(join(cwd, "public/my photos"), { recursive: true });
  writeFileSync(join(cwd, "public/my photos/lfs.png"), "version https://git-lfs.github.com/spec/v1\noid sha256:00\nsize 9999\n");
  writeFileSync(output, "");
  writeFileSync(summary, "");
  const lfsRun = spawnSync("bash", ["-e", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...baseEnv, INPUT_SINCE: "all", INPUT_PATHS: "public/my photos" },
  });
  assert.equal(lfsRun.status, 2, lfsRun.stderr || lfsRun.stdout);
  assert.equal(readFileSync(output, "utf8").trim(), "code=2");
  assert.match(readFileSync(join(temp, "slimdeer.md"), "utf8"), /Git LFS pointer/);
});

test(".pre-commit-hooks.yaml entry resolves from PATH in external repos and handles leading-dash filenames", { skip: process.platform === "win32" }, () => {
  const hooks = readFileSync(join(plugin, ".pre-commit-hooks.yaml"), "utf8");
  const entry = /^\s*entry:\s*(.+)$/m.exec(hooks)?.[1]?.trim();
  assert.equal(entry, "oxlint-plugin-slimdeer --check --");

  const externalRepo = project({ images: [], files: { "-hero.png": board(1) } });
  const binDir = join(externalRepo, ".fake-node-env-bin");
  mkdirSync(binDir);
  const shim = join(binDir, "oxlint-plugin-slimdeer");
  symlinkSync(join(plugin, "bin", "slimdeer.js"), shim);
  chmodSync(join(plugin, "bin", "slimdeer.js"), 0o755);

  const cmd = [...entry.split(/\s+/), "-hero.png"];
  const res = spawnSync(cmd[0], cmd.slice(1), {
    cwd: externalRepo,
    encoding: "utf8",
    env: { ...process.env, PATH: `${binDir}${delimiter}${process.env.PATH}` },
  });
  assert.equal(res.status, 1, res.stderr || res.stdout);
  assert.match(res.stdout, /-hero\.png: could be /);
});
