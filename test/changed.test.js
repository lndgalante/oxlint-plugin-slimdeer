// --staged, --since REF, and --stdin for scoping --check and --review to changed or piped paths.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { board, plugin, project, slimdeer } from "./helpers.js";

function git(cwd, ...args) {
  const run = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  assert.equal(run.status, 0, `git ${args.join(" ")}\n${run.stderr}`);
  return run.stdout;
}

function initRepo(dir) {
  git(dir, "init", "-b", "main");
  git(dir, "add", "-A");
  git(dir, "commit", "-m", "initial");
}

test("--check --staged checks only staged PNGs and JPEGs, and exits 0 when none are staged", () => {
  const dir = project({ images: [], files: { "a.png": board(1), "b.png": board(2) } });
  initRepo(dir);

  // Nothing staged: exits 0 cleanly, valid schema 1 JSON too.
  const empty = slimdeer(dir, "--check", "--staged");
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /found no PNG or JPEG images to check in staged changes/);
  const emptyJson = slimdeer(dir, "--check", "--staged", "--json");
  assert.equal(emptyJson.status, 0, emptyJson.stderr);
  const parsedEmpty = JSON.parse(emptyJson.stdout);
  assert.equal(parsedEmpty.schema, 1);
  assert.equal(parsedEmpty.counts.checked, 0);
  assert.deepEqual(parsedEmpty.images, []);

  // Stage one new image and leave another unstaged: only the staged image is checked.
  writeFileSync(join(dir, "staged.png"), board(3));
  writeFileSync(join(dir, "unstaged.png"), board(4));
  writeFileSync(join(dir, "readme.txt"), "hello\n");
  git(dir, "add", "staged.png", "readme.txt");

  const run = slimdeer(dir, "--check", "--staged", "--json");
  assert.equal(run.status, 1, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.counts.checked, 1);
  assert.deepEqual(report.images.map(({ file }) => file), ["staged.png"]);

  // --review --staged works too.
  const rev = slimdeer(dir, "--review", "--staged");
  assert.equal(rev.status, 0, rev.stderr);
  assert.match(rev.stdout, /1 image could be /);
});

test("--check --since REF checks only PNGs and JPEGs added or modified since REF", () => {
  const dir = project({ images: [], files: { "old.png": board(1) } });
  initRepo(dir);

  // Create a feature branch, add an image and commit it, plus a local modification.
  git(dir, "checkout", "-b", "feature");
  writeFileSync(join(dir, "added.png"), board(2));
  git(dir, "add", "added.png");
  git(dir, "commit", "-m", "add image");

  // Also advance main with an unrelated image; merge-base keeps it out of --since main.
  git(dir, "checkout", "main");
  writeFileSync(join(dir, "main-only.png"), board(3));
  git(dir, "add", "main-only.png");
  git(dir, "commit", "-m", "main image");
  git(dir, "checkout", "feature");

  const run = slimdeer(dir, "--check", "--since", "main", "--json");
  assert.equal(run.status, 1, run.stderr);
  const report = JSON.parse(run.stdout);
  assert.equal(report.counts.checked, 1);
  assert.deepEqual(report.images.map(({ file }) => file), ["added.png"]);

  // Unknown ref exits 2 with a clear error.
  const bad = slimdeer(dir, "--check", "--since", "no-such-ref");
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /unknown git revision no-such-ref/);
});

test("--check --stdin reads newline- or NUL-separated paths from stdin", () => {
  const dir = project({ images: [], files: { "one.png": board(1), "two.png": board(2), "three.png": board(3) } });

  const lines = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", "--stdin", "--json"], {
    cwd: dir,
    input: "one.png\n\nthree.png\n",
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(lines.status, 1, lines.stderr);
  assert.deepEqual(JSON.parse(lines.stdout).images.map(({ file }) => file).sort(), ["one.png", "three.png"]);

  const nul = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", "--stdin", "--json"], {
    cwd: dir,
    input: "two.png\0",
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(nul.status, 1, nul.stderr);
  assert.deepEqual(JSON.parse(nul.stdout).images.map(({ file }) => file), ["two.png"]);

  const empty = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", "--stdin"], {
    cwd: dir,
    input: "\n  \n",
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(empty.status, 0, empty.stderr);
  assert.match(empty.stdout, /found no PNG or JPEG images to check in stdin/);

  // Invalid combinations rejected with exit 2.
  assert.equal(slimdeer(dir, "--check", "--staged", "--since", "HEAD").status, 2);
  assert.equal(slimdeer(dir, "--check", "--staged", "one.png").status, 2);
  assert.equal(slimdeer(dir, "--staged").status, 2);
  assert.equal(slimdeer(dir, "--review", "--flagged", "--staged").status, 2);
});
