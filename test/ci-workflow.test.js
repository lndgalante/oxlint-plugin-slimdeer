import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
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

  const cwd = project({ images: [], files: { "public/hero.png": board(), "docs/try (this).mdx": "# Try it\n\n![demo](/hero.png)" } });
  const git = (...args) => {
    const res = spawnSync("git", args, { cwd, encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
  };
  git("init", "-q");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "Base");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("add", "public/hero.png", "docs/try (this).mdx");
  git("-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", "commit", "-qm", "Add hero");

  const output = join(cwd, "github_output");
  const summary = join(cwd, "step_summary.md");
  const temp = join(cwd, "runner_temp");
  mkdirSync(temp);

  const baseEnv = {
    ...process.env,
    GITHUB_ACTION_PATH: plugin,
    GITHUB_WORKSPACE: cwd,
    GITHUB_SERVER_URL: "https://github.com",
    GITHUB_REPOSITORY: "org/site",
    GITHUB_SHA: "a".repeat(40),
    GITHUB_BASE_REF: "main",
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    RUNNER_TEMP: temp,
    INPUT_PATHS: "",
    INPUT_SINCE: "",
    INPUT_CONFIG: "",
    INPUT_TARGET: "",
    INPUT_MIN_SAVED_BYTES: "",
    INPUT_MIN_SAVED_PERCENT: "",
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
  const report = readFileSync(join(temp, "slimdeer.md"), "utf8");
  assert.match(report, /hero\.png/);
  assert.match(report, /\| Where \|/);
  assert.ok(report.includes(`https://github.com/org/site/blob/${"a".repeat(40)}/docs/try%20%28this%29.mdx#L3`), report);
  assert.ok(report.includes("docs/try (this).mdx:3"));

  writeFileSync(output, "");
  writeFileSync(summary, "");
  const nonBlocking = spawnSync("bash", ["-e", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { ...baseEnv, INPUT_FAIL_ON_FINDINGS: "false" },
  });
  assert.equal(nonBlocking.status, 0, nonBlocking.stderr || nonBlocking.stdout);
  assert.equal(readFileSync(output, "utf8").trim(), "code=1");

  // A team can explicitly reduce the number of findings without changing rule defaults.
  for (const thresholds of [{ INPUT_MIN_SAVED_BYTES: "32768" }, { INPUT_MIN_SAVED_PERCENT: "100" }]) {
    writeFileSync(output, "");
    const quiet = spawnSync("bash", ["-e", "-c", script], { cwd, encoding: "utf8", env: { ...baseEnv, ...thresholds } });
    assert.equal(quiet.status, 0, quiet.stderr || quiet.stdout);
    assert.equal(readFileSync(output, "utf8").trim(), "code=0");
  }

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
  // one process for every file: pre-commit would otherwise start several, each waiting on the same lock
  assert.match(hooks, /^  require_serial: true$/m);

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

test("action.yml checks what a pull request, a push or a merge group changed, from the commit actions/checkout fetches alone", { skip: process.platform === "win32" }, () => {
  const action = readFileSync(join(plugin, "action.yml"), "utf8");
  const script = action.split("      run: |\n")[1].split("\n\n    - name: Update sticky PR comment")[0].replace(/^ {8}/gm, "");
  const git = (cwd, ...args) => {
    const res = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
    assert.equal(res.status, 0, `git ${args.join(" ")}\n${res.stderr}`);
    return res.stdout.trim();
  };
  // the repository on GitHub: a PR adds pr.png; after GitHub made its merge commit, main changed hero.png
  const origin = project({ images: [], files: { "public/hero.png": board(1), "public/old.png": board(2) } });
  git(origin, "init", "-q", "-b", "main");
  git(origin, "add", "-A");
  git(origin, "commit", "-qm", "Base");
  const base = git(origin, "rev-parse", "HEAD");
  git(origin, "checkout", "-qb", "pr");
  writeFileSync(join(origin, "public/pr.png"), board(3));
  git(origin, "add", "-A");
  git(origin, "commit", "-qm", "Add pr.png");
  git(origin, "checkout", "-q", "main");
  git(origin, "merge", "-q", "--no-ff", "pr", "-m", "Merge pr into main");
  const merge = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/1/merge", merge);
  git(origin, "reset", "-q", "--hard", base);
  writeFileSync(join(origin, "public/hero.png"), board(4));
  git(origin, "commit", "-qam", "Change hero.png");

  // actions/checkout on pull_request: the merge commit alone, detached
  const pr = project({ images: [] });
  for (const name of readdirSync(pr)) unlinkSync(join(pr, name));
  git(pr, "init", "-q");
  git(pr, "remote", "add", "origin", `file://${origin}`);
  git(pr, "fetch", "-q", "--no-tags", "--depth=1", "origin", `+${merge}:refs/remotes/pull/1/merge`);
  git(pr, "checkout", "-q", merge);
  const temp = join(pr, ".runner");
  mkdirSync(temp);
  const env = (cwd, more) => ({
    ...process.env,
    GITHUB_ACTION_PATH: plugin,
    GITHUB_WORKSPACE: cwd,
    GITHUB_OUTPUT: join(temp, "output"),
    GITHUB_STEP_SUMMARY: join(temp, "summary.md"),
    RUNNER_TEMP: temp,
    GITHUB_BASE_REF: "",
    GITHUB_SHA: "",
    GITHUB_EVENT_NAME: "",
    EVENT_BEFORE: "",
    MERGE_GROUP_BASE: "",
    INPUT_PATHS: "",
    INPUT_SINCE: "",
    INPUT_CONFIG: "",
    INPUT_TARGET: "",
    INPUT_FORMAT: "",
    INPUT_EXCLUDE: "",
    INPUT_CACHE_DIR: "",
    INPUT_JOBS: "",
    INPUT_FAIL_ON_FINDINGS: "true",
    ...more,
  });
  const run = (cwd, more) => {
    writeFileSync(join(temp, "output"), "");
    writeFileSync(join(temp, "summary.md"), "");
    return spawnSync("/bin/bash", ["-e", "-c", script], { cwd, encoding: "utf8", env: env(cwd, more) });
  };
  const annotated = ({ stdout }) => [...stdout.matchAll(/^::warning file=([^,]+),/gm)].map(([, file]) => file).sort();

  const pull = run(pr, { GITHUB_EVENT_NAME: "pull_request", GITHUB_BASE_REF: "main", GITHUB_SHA: merge });
  assert.equal(pull.status, 1, pull.stderr || pull.stdout);
  // the PR's own image, not hero.png, which main changed after the PR branched
  assert.deepEqual(annotated(pull), ["public/pr.png"]);
  const job = readFileSync(join(temp, "summary.md"), "utf8");
  assert.match(job, /--review public\/pr\.png/);
  assert.doesNotMatch(job, /HEAD\^1/);
  assert.doesNotMatch(pull.stderr, /warning/);

  // actions/checkout on push: the pushed commit alone; github.event.before is the commit before it
  const push = project({ images: [] });
  for (const name of readdirSync(push)) unlinkSync(join(push, name));
  git(push, "init", "-q");
  git(push, "remote", "add", "origin", `file://${origin}`);
  git(push, "fetch", "-q", "--no-tags", "--depth=1", "origin", "+refs/heads/main:refs/remotes/origin/main");
  git(push, "checkout", "-q", "origin/main");
  mkdirSync(join(push, ".runner"));
  const pushed = run(push, { GITHUB_EVENT_NAME: "push", EVENT_BEFORE: base });
  assert.equal(pushed.status, 1, pushed.stderr || pushed.stdout);
  assert.deepEqual(annotated(pushed), ["public/hero.png"]);
  const queued = run(push, { GITHUB_EVENT_NAME: "merge_group", MERGE_GROUP_BASE: base });
  assert.equal(queued.status, 1, queued.stderr || queued.stdout);
  assert.deepEqual(annotated(queued), ["public/hero.png"]);
  // a new branch has no commit before it: every image, and a notice that says why
  const created = run(push, { GITHUB_EVENT_NAME: "push", EVENT_BEFORE: "0".repeat(40) });
  assert.equal(created.status, 1, created.stderr || created.stdout);
  assert.match(created.stdout, /^::notice title=slimdeer::No commit before this push to compare with/m);
  assert.deepEqual(annotated(created), ["public/hero.png", "public/old.png"]);

  // no node on the runner: one clear error, and the exit code the comment step reads
  writeFileSync(join(temp, "output"), "");
  const bare = spawnSync("/bin/bash", ["-e", "-c", script], { cwd: pr, encoding: "utf8", env: { ...env(pr, {}), PATH: temp } });
  assert.equal(bare.status, 2, bare.stderr || bare.stdout);
  assert.match(bare.stdout, /^::error title=slimdeer::node isn't on this runner's PATH/m);
  assert.equal(readFileSync(join(temp, "output"), "utf8").trim(), "code=2");
});

test("major Action tag promotion never rewinds a release during a re-run", { skip: process.platform !== "linux" && process.platform !== "darwin" }, () => {
  const workflow = readFileSync(join(plugin, ".github/workflows/release.yml"), "utf8");
  assert.match(workflow, /group: slimdeer-action-\$\{\{ needs.verify.outputs.major \}\}/);
  const step = workflow.split("      - name: Point the floating Action tag")[1].split("        run: |\n")[1].replace(/^ {10}/gm, "");
  // All API calls stay inside this stub. Write calls are printed to stderr, never sent.
  const stub = `
    gh() {
      case "$2" in
        */git/matching-refs/tags/*) if [ "$CURRENT" = "unavailable" ]; then return 1; fi; printf '%s' "$CURRENT" ;;
        */contents/package.json*) printf '{"version":"%s"}' "$VERSION" | base64 ;;
        -X) echo "$*" >&2 ;;
        *) return 2 ;;
      esac
    }
  `;
  const run = (tag, version, current = "old") => spawnSync("/bin/bash", ["-c", stub + step], {
    encoding: "utf8", env: { ...process.env, SHA: "new", RELEASE_TAG: tag, CURRENT: current, VERSION: version, GITHUB_REPOSITORY: "local/fixture" },
  });
  for (const args of [["v0.6.9", "0.6.10"], ["v0.6.10", "0.6.10"], ["v0.7.0-rc.1", "0.6.10"], ["v0.7.0", "0.7.0", "new"]]) {
    const result = run(...args);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
  }
  const promoted = run("v0.6.10", "0.6.9");
  assert.equal(promoted.status, 0, promoted.stderr);
  assert.match(promoted.stderr, /PATCH .*refs\/tags\/v0 .*force=false/);
  assert.match(run("v1.0.0", "", "").stderr, /POST .*refs .*ref=refs\/tags\/v1 /);
  for (const args of [["v0.6.10", "invalid"], ["v0.7.0", "1.0.0"], ["v0.7.0", "", "unavailable"]]) {
    const result = run(...args);
    assert.notEqual(result.status, 0, args.join(" "));
    assert.doesNotMatch(result.stderr, /PATCH|POST/);
  }
});
