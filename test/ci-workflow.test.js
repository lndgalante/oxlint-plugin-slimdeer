import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { delimiter, join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { board, plugin, project, slimdeer } from "./helpers.js";

test("action.yml keeps one current bot comment, and leaves other people's alone", { skip: process.platform === "win32" }, async () => {
  const step = readFileSync(join(plugin, "action.yml"), "utf8").replaceAll("\r\n", "\n").split("- name: Update sticky PR comment\n")[1];
  assert.match(step, /!cancelled\(\) &&/);
  assert.match(step, /steps\.slimdeer\.outputs\.code != ''/);
  assert.match(step, /pull_request\.head\.repo\.full_name == github\.repository/);
  assert.match(step, /CHECK_CODE: \$\{\{ steps\.slimdeer\.outputs\.code \}\}/);

  const cwd = project({ images: [], files: { "public/hero.png": board(), "clean/note.txt": "" } });
  const theirs = { id: 1, body: "<!-- slimdeer-pr-check -->", user: { login: "some-user" } };
  const comments = [theirs];
  const check = (INPUT_PATHS) => runAction(cwd, { INPUT_PATHS }, comments);
  const found = await check("public");
  assert.deepEqual(found.calls, ["create"]);
  assert.match(found.comment, /hero\.png/);
  assert.deepEqual((await check("public")).calls, ["update"]);
  const incomplete = await check("missing");
  assert.deepEqual(incomplete.calls, ["update"]);
  assert.match(incomplete.comment, /could not finish/);
  assert.doesNotMatch(incomplete.comment, /hero\.png/);
  assert.deepEqual((await check("clean")).calls, ["delete"]);
  assert.deepEqual((await check("clean")).calls, []);
  assert.deepEqual(comments, [theirs]);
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
  // the commit checked out, not GITHUB_SHA: under pull_request_target that is the base branch's
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).stdout.trim();
  assert.ok(report.includes(`https://github.com/org/site/blob/${head}/docs/try%20%28this%29.mdx#L3`), report);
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

const noJq = process.platform === "win32" || spawnSync("jq", ["--version"]).error;
test("retry-ci.yml starts a run again only when every job that didn't pass never got a runner", { skip: noJq && "needs bash and jq" }, () => {
  const workflow = readFileSync(join(plugin, ".github/workflows/retry-ci.yml"), "utf8").replaceAll("\r\n", "\n");
  assert.match(workflow, /conclusion == 'failure' && github\.event\.workflow_run\.run_attempt < 3\n/);
  assert.deepEqual(workflow.match(/^ +[a-z-]+: (?:read|write)$/gm), ["      actions: write"]);
  assert.doesNotMatch(workflow, /uses:|secrets\./);
  const script = workflow.split("        run: |\n")[1].replace(/^ {10}/gm, "");

  // gh, answering with JOBS through the script's own --jq filter, and only printing a POST
  const cwd = project({ images: [], files: { "bin/gh": `#!/bin/bash
for arg; do
  if [ "$arg" = POST ]; then echo "$*"; exit; fi
  last=$arg
done
echo "$JOBS" | jq -r "$last"
` } });
  chmodSync(join(cwd, "bin/gh"), 0o755);
  const job = (conclusion, runner_id = 1000) => ({ conclusion, runner_id });
  const passed = job("success");
  const never = job("cancelled", 0);
  const cases = [
    [[passed, never], true],
    [[never, never, job("skipped", 0)], true],
    [[passed, never, job("failure")], false],
    [[passed, never, job("timed_out")], false],
    [[passed, job("cancelled")], false],
    [[passed], false],
  ];
  for (const [jobs, again] of cases) {
    const env = { ...process.env, PATH: `${join(cwd, "bin")}${delimiter}${process.env.PATH}`, JOBS: JSON.stringify({ jobs }), GITHUB_REPOSITORY: "org/site", RUN: "42", ATTEMPT: "1" };
    const step = spawnSync("bash", ["-e", "-c", script], { encoding: "utf8", env });
    assert.equal(step.status, 0, step.stderr);
    assert.equal(step.stdout.includes("-X POST repos/org/site/actions/runs/42/rerun-failed-jobs"), again, JSON.stringify(jobs));
  }
});

// action.yml's check run as GitHub runs it, on every image in `cwd` unless `more` says otherwise, then
// its comment step on what the check left and the pull request's `comments`: how the step ended, its
// output, its ::error lines, what it did to the comments, and the bot's comment after it.
async function runAction(cwd, more = {}, comments = []) {
  const action = readFileSync(join(plugin, "action.yml"), "utf8");
  const script = action.split("      run: |\n")[1].split("\n\n    - name: Update sticky PR comment")[0].replace(/^ {8}/gm, "");
  const temp = join(cwd, ".runner");
  mkdirSync(temp, { recursive: true });
  const output = join(temp, "output");
  writeFileSync(output, "");
  if (!("GITHUB_STEP_SUMMARY" in more)) writeFileSync(join(temp, "summary.md"), "");
  const env = {
    ...process.env,
    GITHUB_ACTION_PATH: plugin,
    GITHUB_WORKSPACE: cwd,
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: join(temp, "summary.md"),
    RUNNER_TEMP: temp,
    INPUT_SINCE: "all",
    INPUT_FAIL_ON_FINDINGS: "false",
    CHECK_INPUTS: ".||",
    ...more,
  };
  const step = spawnSync("/bin/bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", script], { cwd, encoding: "utf8", env });
  const code = readFileSync(output, "utf8").trim();
  const bot = { login: "github-actions[bot]" };
  const calls = [];
  const issues = {
    listComments() {},
    createComment({ body }) {
      calls.push("create");
      comments.push({ id: 2, body, user: bot });
    },
    updateComment({ comment_id, body }) {
      calls.push("update");
      comments.find((comment) => comment.id === comment_id).body = body;
    },
    deleteComment({ comment_id }) {
      calls.push("delete");
      comments.splice(comments.findIndex((comment) => comment.id === comment_id), 1);
    },
  };
  await runInNewContext(`(async () => {\n${action.split("        script: |\n")[1]}\n})()`, {
    require: createRequire(import.meta.url),
    process: { env: { ...env, CHECK_CODE: code.replace("code=", "") } },
    context: { repo: { owner: "org", repo: "site" }, issue: { number: 1 }, runId: 42 },
    github: { rest: { issues }, paginate: async () => comments },
  });
  return { ...step, code, errors: step.stdout.match(/^::error [^\n]*/gm) ?? [], calls, comment: comments.find((comment) => comment.user.login === bot.login)?.body };
}

test("action.yml reads the history of a checkout another user owns, as in a container job", { skip: process.platform === "win32" }, async () => {
  const cwd = project({ images: [], files: { "site/public/old.png": board(1) } });
  const site = join(cwd, "site");
  const git = (...args) => {
    const res = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: site, encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
    return res.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "Base");
  git("checkout", "-qb", "pr");
  writeFileSync(join(site, "text.md"), "text");
  git("add", "-A");
  git("commit", "-qm", "Only text");
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "pr", "-m", "Merge pr into main");
  // git's own switch to act as if another user owned it, with none of this machine's exceptions
  const env = {
    GIT_TEST_ASSUME_DIFFERENT_OWNER: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(cwd, "none"),
    GITHUB_WORKSPACE: cwd, // checked out in a subfolder of it
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_BASE_REF: "main",
    GITHUB_SHA: git("rev-parse", "HEAD"),
    INPUT_SINCE: "",
  };
  // the job's own git settings stay
  for (const own of [{}, { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.quotePath", GIT_CONFIG_VALUE_0: "true" }]) {
    const run = await runAction(site, { ...env, ...own });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.code, "code=0");
    assert.doesNotMatch(run.stdout, /^::/m);
  }
  // a git before 2.38, which takes no such exception from the environment
  const real = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  mkdirSync(join(cwd, "bin"));
  writeFileSync(join(cwd, "bin/git"), `#!/bin/sh\nunset GIT_CONFIG_COUNT\nexec "${real}" "$@"\n`);
  chmodSync(join(cwd, "bin/git"), 0o755);
  const old = await runAction(site, { ...env, PATH: `${join(cwd, "bin")}${delimiter}${process.env.PATH}` });
  assert.equal(old.code, "code=1", old.stderr);
  const refused = /^::warning title=slimdeer::git won't read this checkout, which another user owns \(in a step before this one, run: git config --global --add safe\.directory \S+\); checking all/m;
  assert.match(old.stdout, refused);
  const pushed = await runAction(site, { ...env, PATH: `${join(cwd, "bin")}${delimiter}${process.env.PATH}`, GITHUB_EVENT_NAME: "push", GITHUB_BASE_REF: "", EVENT_BEFORE: git("rev-parse", "HEAD^1") });
  assert.match(pushed.stdout, refused);
  assert.doesNotMatch(pushed.stdout, /No commit before this push/);
});

test("action.yml runs nothing from a bare repository's files that a pull request commits in a folder", { skip: process.platform === "win32" }, async () => {
  const cwd = project({ images: [], files: { "docs/HEAD": "ref: refs/heads/main\n", "docs/objects/.keep": "", "docs/refs/heads/.keep": "", "docs/note.txt": "" } });
  const planted = join(cwd, "planted");
  const git = (dir, ...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  git(cwd, "init", "-q", "-b", "main");
  writeFileSync(join(cwd, "docs/config"), `[core]\n\trepositoryformatversion = 0\n\tbare = true\n[protocol "ext"]\n\tallow = always\n[remote "origin"]\n\turl = "ext::sh -c touch% ${planted}"\n`);
  // what the config does when git obeys it
  git(join(cwd, "docs"), "-c", "safe.bareRepository=all", "fetch", "-q", "origin", "main");
  assert.equal(existsSync(planted), true);
  unlinkSync(planted);
  const env = { GITHUB_EVENT_NAME: "pull_request", GITHUB_BASE_REF: "main", GITHUB_SHA: "0".repeat(40), INPUT_SINCE: "" };
  // a git before 2.38, which has neither setting
  const real = spawnSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  mkdirSync(join(cwd, "bin"));
  writeFileSync(join(cwd, "bin/git"), `#!/bin/sh\nunset GIT_CONFIG_COUNT\nexec "${real}" "$@"\n`);
  chmodSync(join(cwd, "bin/git"), 0o755);
  const old = { PATH: `${join(cwd, "bin")}${delimiter}${process.env.PATH}` };
  mkdirSync(join(cwd, "docs/deep"));
  for (const more of [{}, { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1" }, old]) {
    for (const folder of ["docs", "docs/deep"]) {
      await runAction(join(cwd, folder), { ...env, ...more });
      assert.equal(existsSync(planted), false, `${folder} ${Object.keys(more)}`);
    }
  }
});

test("action.yml checks without the options of a config package that isn't installed, and says so", { skip: process.platform === "win32" }, async () => {
  const cwd = project({ images: [], files: { "public/note.txt": "" } });
  const check = async (parent) => {
    writeFileSync(join(cwd, "shared.json"), JSON.stringify({ extends: [parent] }));
    return runAction(cwd, { INPUT_CONFIG: "shared.json" });
  };
  const run = await check("./node_modules/@acme/config/oxlint.json");
  assert.equal(run.code, "code=0", run.stderr);
  assert.match(run.stdout, /^::warning title=slimdeer::\S*shared\.json: \.\/node_modules\/@acme\/config\/oxlint\.json isn't installed, so the check runs without its options \(install dependencies/m);
  // a file of the project's own is a mistake to fix
  assert.equal((await check("./missing.json")).code, "code=2");
  // so is one an installed package doesn't have
  mkdirSync(join(cwd, "node_modules/@acme/config"), { recursive: true });
  assert.equal((await check("./node_modules/@acme/config/oxlnt.json")).code, "code=2");
  rmSync(join(cwd, "node_modules/@acme"), { recursive: true });
  // and outside the Action, one of a package that isn't installed too
  await check("./node_modules/@acme/config/oxlint.json");
  assert.match(slimdeer(cwd, "--check", "--config", "shared.json").stderr, /cannot resolve extended config/);
});

test("two uses of action.yml on one pull request keep a comment each", async () => {
  const action = readFileSync(join(plugin, "action.yml"), "utf8").replaceAll("\r\n", "\n");
  const temp = project({ images: [] });
  const comments = [];
  let id = 0;
  const issues = {
    listComments() {},
    createComment: ({ body }) => comments.push({ id: ++id, body, user: { login: "github-actions[bot]" } }),
    updateComment: ({ comment_id, body }) => { comments.find((comment) => comment.id === comment_id).body = body; },
    deleteComment: ({ comment_id }) => comments.splice(comments.findIndex((comment) => comment.id === comment_id), 1),
  };
  const use = async (code, inputs = {}) => {
    const given = { "working-directory": ".", paths: "", format: "", ...inputs };
    const CHECK_INPUTS = /^ +CHECK_INPUTS: (.+)$/m.exec(action)[1].replace(/\$\{\{ inputs\.([\w-]+) \}\}/g, (_, name) => given[name]);
    await runInNewContext(`(async () => {\n${action.split("        script: |\n")[1]}\n})()`, {
      require: createRequire(import.meta.url),
      process: { env: { RUNNER_TEMP: temp, CHECK_CODE: String(code), CHECK_INPUTS } },
      context: { repo: { owner: "org", repo: "site" }, issue: { number: 1 }, runId: 42 },
      github: { rest: { issues }, paginate: async () => comments },
    });
  };
  const uses = [{}, { "working-directory": "apps/docs" }, { paths: "a -->\nb" }, { format: "webp" }];
  for (const inputs of uses) await use(1, inputs);
  assert.equal(new Set(comments.map(({ body }) => body.split("\n")[0])).size, 4);
  for (const { body } of comments) assert.match(body, /^<!-- slimdeer-pr-check [0-9a-f]{12} -->\n/);
  await use(0, { "working-directory": "apps/web" });
  assert.equal(comments.length, 4);
  await use(1, uses[1]);
  assert.equal(comments.length, 4);
  await use(0, uses[1]);
  assert.deepEqual(comments.map((comment) => comment.id), [1, 3, 4]);

  // the one comment 0.7.0 kept for all of them: the first use takes it over, whatever its inputs
  const before = () => comments.splice(0, Infinity, { id: 9, body: "<!-- slimdeer-pr-check -->\n\nHeavy images were found.", user: { login: "github-actions[bot]" } });
  before();
  await use(1, uses[1]);
  await use(1);
  assert.equal(comments.length, 2);
  assert.equal(comments[0].id, 9);
  assert.match(comments[0].body, /^<!-- slimdeer-pr-check [0-9a-f]{12} -->\n/);
  before();
  await use(0, uses[2]);
  assert.deepEqual(comments, []);
});

test("action.yml fails on a path that isn't there, and passes the ones a pull request deletes", { skip: process.platform === "win32" }, async () => {
  const cwd = project({ images: [], files: { "docs/a.png": board(1), "my images/b.png": board(2), "old/c.png": board(3) } });
  const git = (...args) => {
    const res = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" });
    assert.equal(res.status, 0, res.stderr);
  };
  git("init", "-q");
  git("add", "-A");
  git("commit", "-qm", "Base");
  git("rm", "-rq", "my images", "old");
  git("commit", "-qm", "Remove two folders");
  const run = (paths, since = "HEAD^..HEAD") => runAction(cwd, { INPUT_PATHS: paths, INPUT_SINCE: since });
  for (const paths of ["docs", "docs old", "docs\nmy images\n", "my images", "docs/*.png old/*.png"]) {
    for (const since of ["HEAD^..HEAD", "HEAD^"]) {
      const passed = await run(paths, since);
      assert.equal(passed.status, 0, `${JSON.stringify(paths)} ${since}\n${passed.stderr}`);
      assert.equal(passed.code, "code=0");
    }
  }
  for (const [paths, wrong, why = "no such file or folder"] of [["dosc", "dosc"], ["docs dosc", "dosc"], ["docs\nmy imagse\n", "my imagse"], ["docs/*.{png,jpg}", "docs/*.{png%2Cjpg}", "no PNG or JPEG image matches this pattern"]]) {
    const failed = await run(paths);
    assert.equal(failed.status, 2, `${JSON.stringify(paths)}\n${failed.stdout}`);
    assert.equal(failed.code, "code=2");
    // the path alone, with nothing about a check that didn't finish
    assert.deepEqual(failed.errors, [`::error file=${wrong},title=slimdeer::${why}`]);
  }
});

test("action.yml never takes a crash for a finding: it fails with code 2 and says the check didn't finish", { skip: process.platform === "win32" }, async () => {
  const cwd = project({ images: [], files: { "public/hero.png": board() } });
  const tools = project({
    images: [],
    files: {
      // what an old Node says of src/images.js's crc32, and exits 1
      "unloadable/package.json": '{"type":"module"}',
      "unloadable/bin/slimdeer.js": 'import { crc99 } from "node:zlib";\ncrc99();\n',
      // an error after the first annotation, which the command itself catches
      "throws.cjs": `const { write } = process.stdout;
process.stdout.write = function (chunk, ...rest) {
  const written = write.call(this, chunk, ...rest);
  if (String(chunk).startsWith("::warning ")) throw new Error("stopped halfway");
  return written;
};`,
      // out of memory, say, once the annotations and the job summary are written
      "killed.cjs": `const fs = require("node:fs");
const append = fs.appendFileSync;
fs.appendFileSync = (file, ...rest) => {
  append(file, ...rest);
  if (file === process.env.GITHUB_STEP_SUMMARY) process.kill(process.pid, "SIGKILL");
};
require("node:module").syncBuiltinESMExports();`,
    },
  });
  const crashes = [
    [{ GITHUB_ACTION_PATH: join(tools, "unloadable") }, 1, 0],
    [{ NODE_OPTIONS: `--require "${join(tools, "throws.cjs")}"` }, 2, 1],
    [{ NODE_OPTIONS: `--require "${join(tools, "killed.cjs")}"` }, 137, 1],
  ];
  for (const [env, exited, warnings] of crashes) {
    for (const fail of ["false", "true"]) {
      const run = await runAction(cwd, { ...env, INPUT_FAIL_ON_FINDINGS: fail });
      assert.equal(run.status, 2, run.stderr || run.stdout);
      assert.equal(run.code, "code=2");
      assert.equal(run.stdout.match(/^::warning file=public\/hero\.png,/gm)?.length ?? 0, warnings);
      assert.equal(run.errors.length, 1, run.stdout);
      assert.ok(run.errors[0].startsWith(`::error title=slimdeer::The image check didn't finish (node exited with ${exited})`), run.errors[0]);
      assert.match(run.comment, /The image check could not finish\./);
      assert.doesNotMatch(run.comment, /hero\.png|Heavy images/);
    }
  }
  // a check that finished with an image it couldn't read says which, and nothing of a crash
  writeFileSync(join(cwd, "public/bad.png"), "not an image");
  const incomplete = await runAction(cwd);
  assert.equal(incomplete.status, 2, incomplete.stderr || incomplete.stdout);
  assert.equal(incomplete.code, "code=2");
  assert.deepEqual(incomplete.errors, ["::error file=public/bad.png,title=slimdeer::not a PNG or JPEG"]);
  assert.match(incomplete.comment, /could not finish[^]*hero\.png/);
});

test("action.yml takes a finding for one even where the job summary can't hold it", { skip: process.platform === "win32" }, async () => {
  const cwd = project({ images: [], files: { "public/hero.png": board(), "readonly.md": "", "full.md": "x".repeat(1024 * 1024 - 10) } });
  chmodSync(join(cwd, "readonly.md"), 0o444);
  for (const summary of [undefined, join(cwd, "readonly.md"), join(cwd, "full.md")]) {
    const run = await runAction(cwd, { GITHUB_STEP_SUMMARY: summary });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    assert.equal(run.code, "code=1");
    assert.deepEqual(run.errors, []);
    assert.match(run.stdout, /^::warning file=public\/hero\.png,/m);
    assert.doesNotMatch(run.comment, /could not finish/);
  }
});

test("action.yml names a Node too old for slimdeer when the check crashes, by package.json's engines", { skip: process.platform === "win32" }, async () => {
  const { engines } = JSON.parse(readFileSync(join(plugin, "package.json"), "utf8"));
  assert.ok(readFileSync(join(plugin, "action.yml"), "utf8").includes(`# package.json's engines: ${engines.node}\n`));
  const cwd = project({ images: [], files: { "bin/node": '#!/bin/sh\nif [ "$1" = -v ]; then echo "$FAKE_NODE"; exit; fi\nexit 1\n' } });
  chmodSync(join(cwd, "bin/node"), 0o755);
  const old = { "v18.20.8": true, "v20.18.3": true, "v20.19.0": false, "v21.7.3": true, "v22.11.0": true, "v22.12.0": false, "v26.0.0": false, "": false };
  for (const [version, named] of Object.entries(old)) {
    const run = await runAction(cwd, { FAKE_NODE: version, PATH: `${join(cwd, "bin")}${delimiter}${process.env.PATH}` });
    assert.equal(run.status, 2, run.stderr || run.stdout);
    assert.equal(run.errors.length, 1, run.stdout);
    const hint = ` It ran on Node ${version.slice(1)}, older than slimdeer supports (20.19+ or 22.12+): unless the log gives another cause, use actions/setup-node with node-version: 24 before this step.`;
    assert.equal(run.errors[0].endsWith(hint), named, `${version}: ${run.errors[0]}`);
    assert.equal(run.errors[0].includes("setup-node"), named, `${version}: ${run.errors[0]}`);
  }
});

test("for action.yml alone, a check that got to its end adds 100 to its exit code", () => {
  const cwd = project({ images: [], files: { "clean/note.txt": "", "public/hero.png": board(), "bad/bad.png": "not an image" } });
  const status = (env, ...args) => spawnSync(process.execPath, [join(plugin, "bin", "slimdeer.js"), "--check", ...args], { cwd, encoding: "utf8", env: { ...process.env, ...env } }).status;
  const runs = [["clean", 0], ["public", 1], ["bad", 2]];
  for (const [folder, code] of runs) {
    assert.equal(status({}, "--github", folder), code);
    assert.equal(status({ SLIMDEER_ACTION: "true" }, folder), code);
    assert.equal(status({ SLIMDEER_ACTION: "true" }, "--github", folder), 100 + code);
  }
  assert.equal(status({ SLIMDEER_ACTION: "true" }, "--github", "--target", "200"), 2);
});
