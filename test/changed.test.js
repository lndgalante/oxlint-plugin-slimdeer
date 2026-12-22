// --staged, --since REF, and --stdin for scoping --check and --review to changed or piped paths.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { test } from "node:test";
import { cacheDir, convertKey, key, write } from "../src/cache.js";
import { changedImages } from "../src/git.js";
import { CASELESS } from "../src/paths.js";
import { board, checker, plugin, project, slimdeer } from "./helpers.js";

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

test("--staged measures the indexed bytes even after a rename or removal in the working tree", () => {
  const heavy = board();
  const small = checker();
  const dir = project({ images: [], files: { "pkg/package.json": "{}", "pkg/old.png": heavy } });
  initRepo(dir);
  git(dir, "mv", "pkg/old.png", "pkg/new [1].png");
  const file = join(dir, "pkg/new [1].png");
  const page = join(dir, "node_modules/.cache/slimdeer/review/index.html");
  assert.equal(slimdeer(dir, "--review", "--staged").status, 0);
  assert.ok(existsSync(page));
  writeFileSync(file, small);

  for (const missing of [false, true]) {
    if (missing) unlinkSync(file);
    const run = slimdeer(dir, "--check", "--staged", "--json");
    assert.equal(run.status, 1, run.stderr);
    const report = JSON.parse(run.stdout);
    assert.equal(report.counts.cached, 1);
    assert.deepEqual(report.images.map(({ file, package: pkg, original }) => [file, pkg, original]), [["pkg/new [1].png", "pkg", heavy.length]]);
    const review = slimdeer(dir, "--review", "--staged");
    assert.equal(review.status, 2, review.stderr);
    assert.match(review.stderr, /new \[1\]\.png: working copy differs from the staged image/);
    assert.ok(!existsSync(page));
    const excluded = slimdeer(dir, "--review", "--staged", "--exclude", "*.png");
    assert.equal(excluded.status, 0, excluded.stderr);
  }
  const nested = slimdeer(join(dir, "pkg"), "--check", "--staged", "--json");
  assert.equal(nested.status, 1, nested.stderr);
  assert.equal(JSON.parse(nested.stdout).images[0].file, "new [1].png");
  const lines = slimdeer(dir, "--check", "--staged");
  assert.match(lines.stdout, /--review --staged/);
  assert.doesNotMatch(lines.stdout, /to shrink .* in place/);
  const format = slimdeer(dir, "--check", "--staged", "--format", "webp", "--json");
  assert.notEqual(format.status, 2, format.stderr);
  assert.deepEqual(JSON.parse(format.stdout).counts, { checked: 1, measured: 1, cached: 0, skipped: 0, packages: 1, errors: 0 });
  const cachedFormat = slimdeer(dir, "--check", "--staged", "--format", "webp", "--json");
  assert.equal(JSON.parse(cachedFormat.stdout).counts.cached, 1);

  writeFileSync(file, small);
  git(dir, "add", "--", "pkg/new [1].png");
  writeFileSync(file, heavy);
  const clean = slimdeer(dir, "--check", "--staged", "--json");
  assert.equal(clean.status, 0, clean.stderr);
  assert.equal(JSON.parse(clean.stdout).counts.skipped, 1);
  assert.deepEqual(readFileSync(file), heavy);
});

test("mixed staged reviews preserve the index for repeat measurements and the selected paths for fixes", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  const declined = board(3);
  writeFileSync(join(dir, "declined.png"), declined);
  writeFileSync(join(dir, "ready.png"), board(1));
  writeFileSync(join(dir, "edited.png"), board(2));
  git(dir, "add", "declined.png", "ready.png", "edited.png");
  write(cacheDir(dir), key(declined), { original: declined.length, compressed: 150, outcome: "miss", score: 62 });
  writeFileSync(join(dir, "edited.png"), checker());

  const review = slimdeer(dir, "--review", "--staged");
  assert.equal(review.status, 2, review.stderr);
  assert.match(review.stderr, /edited\.png: working copy differs/);
  assert.match(review.stdout, /--check --staged declined\.png --target 60/);
  const html = readFileSync(join(cacheDir(dir), "review/index.html"), "utf8");
  assert.match(html, /--review --staged --format webp<\/code>/);
  assert.match(html, /--check --staged declined\.png --target 60<\/pre>/);
  const receipt = /aria-label="Command">npx oxlint-plugin-slimdeer --reviewed ([0-9a-f]{32}) ready\.png<\/pre>/.exec(html)?.[1];
  assert.ok(receipt);
  const replacement = board(4);
  writeFileSync(join(dir, "ready.png"), replacement);
  const changed = slimdeer(dir, "--reviewed", receipt, "ready.png");
  assert.equal(changed.status, 2);
  assert.deepEqual(readFileSync(join(dir, "ready.png")), replacement);
});

test("--check --staged --format checks whether the index contains the sibling copy", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  const bytes = board();
  write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 8000, outcome: "hit", score: 90 });
  write(cacheDir(dir), convertKey(bytes, 90, "webp"), { format: "webp", target: 90, original: bytes.length, compressed: 2000, outcome: "hit", score: 90 });
  writeFileSync(join(dir, "ball.png"), bytes);
  git(dir, "add", "ball.png");
  writeFileSync(join(dir, "later.png"), "intent to add");
  git(dir, "add", "-N", "later.png");
  writeFileSync(join(dir, "ball.webp"), "occupied");
  const check = () => slimdeer(dir, "--check", "--staged", "--format", "webp", "--json");
  const unstaged = check();
  assert.equal(unstaged.status, 1, unstaged.stderr);
  assert.deepEqual(JSON.parse(unstaged.stdout).images.map(({ output }) => output), ["ball.webp"]);
  git(dir, "add", "-N", "ball.webp");
  assert.equal(check().status, 1);
  writeFileSync(join(dir, "ball.webp"), "");
  git(dir, "add", "ball.webp");
  unlinkSync(join(dir, "ball.webp"));
  const staged = check();
  assert.equal(staged.status, 0, staged.stderr);
  assert.deepEqual(JSON.parse(staged.stdout).existing.map(({ output }) => output), ["ball.webp"]);
  git(dir, "restore", "--staged", "ball.png");
  git(dir, "commit", "-m", "empty sibling");
  git(dir, "add", "ball.png");
  assert.equal(check().status, 0);
  writeFileSync(join(dir, "ball.webp"), "modified");
  git(dir, "add", "ball.webp");
  assert.equal(check().status, 0);
  git(dir, "rm", "--cached", "-f", "ball.webp");
  assert.equal(check().status, 1);
});

test("--staged measures a checked-out LFS image only when it matches the staged pointer", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  const bytes = board(4);
  const hash = createHash("sha256").update(bytes).digest("hex");
  const file = join(dir, "lfs.png");
  writeFileSync(file, `version https://git-lfs.github.com/spec/v1\noid sha256:${hash}\nsize ${bytes.length}\n`);
  git(dir, "add", "lfs.png");
  writeFileSync(file, bytes);
  const run = slimdeer(dir, "--check", "--staged", "--json");
  assert.equal(run.status, 1, run.stderr);
  assert.equal(JSON.parse(run.stdout).images[0].original, bytes.length);
  writeFileSync(file, board(5));
  const wrong = slimdeer(dir, "--check", "--staged", "--json");
  assert.equal(wrong.status, 2, wrong.stderr);
  assert.match(JSON.parse(wrong.stdout).errors[0].message, /Git LFS pointer/);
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

test("--check --stdin reads newline- or NUL-separated paths from stdin and preserves spaces in filenames", () => {
  const dir = project({ images: [], files: { "one.png": board(1), "two.png": board(2), "three.png": board(3), " spaced.png": board(4) } });

  const lines = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", "--stdin", "--json"], {
    cwd: dir,
    input: "one.png\n\n spaced.png\nthree.png\n",
    encoding: "utf8",
    timeout: 60_000,
  });
  assert.equal(lines.status, 1, lines.stderr);
  assert.deepEqual(JSON.parse(lines.stdout).images.map(({ file }) => file).sort(), [" spaced.png", "one.png", "three.png"]);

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
  assert.equal(slimdeer(dir, "--check", "--stdin", "one.png").status, 2);
  assert.equal(slimdeer(dir, "--staged").status, 2);
  assert.equal(slimdeer(dir, "--review", "--flagged", "--staged").status, 2);
  for (const bare of ["staged", "since", "serve", "write"]) {
    assert.match(slimdeer(dir, bare).stderr, new RegExp(`did you mean --${bare}\\?`));
  }
});

test("--staged and --since scope to cwd by default in monorepos and accept optional [PATH...] filters", () => {
  const dir = project({
    images: [],
    files: {
      "packages/a/package.json": "{}",
      "packages/b/package.json": "{}",
    },
  });
  initRepo(dir);

  git(dir, "checkout", "-b", "feature");
  writeFileSync(join(dir, "packages/a/a.png"), board(1));
  writeFileSync(join(dir, "packages/b/b.png"), board(2));
  git(dir, "add", "packages/a/a.png", "packages/b/b.png");

  // Running inside packages/a scopes --staged to packages/a by default (ignores sibling packages/b).
  const stagedSub = slimdeer(join(dir, "packages/a"), "--check", "--staged", "--json");
  assert.equal(stagedSub.status, 1, stagedSub.stderr);
  assert.deepEqual(JSON.parse(stagedSub.stdout).images.map(({ file }) => file), ["a.png"]);

  // Explicit [PATH...] filters work with --staged from root.
  const stagedFiltered = slimdeer(dir, "--check", "--staged", "--json", "packages/b");
  assert.equal(stagedFiltered.status, 1, stagedFiltered.stderr);
  assert.deepEqual(JSON.parse(stagedFiltered.stdout).images.map(({ file }) => file), ["packages/b/b.png"]);
  const hint = slimdeer(dir, "--check", "--staged", "packages/b");
  assert.match(hint.stdout, /--review --staged packages\/b/);

  git(dir, "commit", "-m", "add package images");

  // Running inside packages/a scopes --since main to packages/a by default.
  const sinceSub = slimdeer(join(dir, "packages/a"), "--check", "--since", "main", "--json");
  assert.equal(sinceSub.status, 1, sinceSub.stderr);
  assert.deepEqual(JSON.parse(sinceSub.stdout).images.map(({ file }) => file), ["a.png"]);

  // Explicit [PATH...] filters work with --since from root, and follow-up commands preserve them.
  const sinceFiltered = slimdeer(dir, "--check", "--since", "main", "packages/b");
  assert.equal(sinceFiltered.status, 1, sinceFiltered.stderr);
  assert.match(sinceFiltered.stdout, /packages\/b\/b\.png/);
  assert.match(sinceFiltered.stdout, /--review packages\/b --since main/);
});

test("--check --github emits GitHub Actions ::warning annotations and --format github suggests --github", () => {
  const dir = project({ images: [], files: { "public/hero.png": board(1) } });
  const run = slimdeer(dir, "--check", "--github");
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stdout, /^::warning file=public\/hero\.png,title=slimdeer::hero\.png: could be /m);

  const wrongFlag = slimdeer(dir, "--check", "--format", "github");
  assert.equal(wrongFlag.status, 2);
  assert.match(wrongFlag.stderr, /for GitHub Actions annotations, pass --github/);
});

test("--staged resolves parent/sibling paths accurately even when cwd is a symlink", async () => {
  const dir = project({
    images: [],
    files: {
      "packages/a/package.json": "{}",
      "packages/b/package.json": "{}",
    },
  });
  initRepo(dir);
  writeFileSync(join(dir, "packages/b/hero.png"), board(2));
  git(dir, "add", "packages/b/hero.png");

  const outer = project({ images: [] });
  mkdirSync(join(outer, "links"), { recursive: true });
  const linkCwd = join(outer, "links", "app-a");
  symlinkSync(join(dir, "packages/a"), linkCwd, "junction");

  const { changedImages } = await import("../src/git.js");
  const { measureAll } = await import("../src/measure.js");
  const found = changedImages(linkCwd, { staged: true, inputs: [".."] });
  assert.equal(found.error, undefined);
  assert.deepEqual(found.files, ["../b/hero.png"]);
  try {
    const measured = await measureAll(found.files, { cwd: linkCwd, index: found.index });
    assert.equal(measured.errors.length, 0, JSON.stringify(measured.errors));
    assert.deepEqual(measured.rows.map((r) => r.path), ["../b/hero.png"]);
  } finally {
    found.index?.close();
  }
});

test("a full path through a link above the repository names the same images in every Git mode", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [], files: { "public/a.png": board(1), "public/b.png": board(2), "src/c.png": board(3) } });
  git(dir, "init", "-b", "main");
  git(dir, "commit", "--allow-empty", "-m", "empty");
  git(dir, "add", "-A");
  const link = join(project({ images: [] }), "linked");
  symlinkSync(dir, link);
  const files = (mode, ...paths) => {
    const run = slimdeer(dir, "--check", "--json", ...mode, ...paths);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    return JSON.parse(run.stdout).images.map(({ file }) => file).sort();
  };
  const all = (mode) => {
    assert.deepEqual(files(mode, join(link, "public")), ["public/a.png", "public/b.png"], mode.join(" "));
    assert.deepEqual(files(mode, join(link, "public/a.png")), ["public/a.png"], mode.join(" "));
    assert.deepEqual(files(mode, join(link, "public/*.png")), ["public/a.png", "public/b.png"], mode.join(" "));
  };
  all(["--staged"]);
  git(dir, "commit", "-m", "images");
  all(["--since", "HEAD^"]);
  // the commit's names count, whatever took their place on disk
  unlinkSync(join(dir, "public/a.png"));
  symlinkSync("../src/c.png", join(dir, "public/a.png"));
  all(["--since", "HEAD^..HEAD"]);
});

test("Git snapshots keep package roots relative to an aliased working directory", async () => {
  const dir = project({ images: [], files: { "pkg/package.json": JSON.stringify({ dependencies: { next: "*" } }) } });
  initRepo(dir);
  mkdirSync(join(dir, "pkg/app"));
  writeFileSync(join(dir, "pkg/app/icon.png"), board(1));
  writeFileSync(join(dir, "logo.png"), board(2));
  git(dir, "add", "-A");
  const alias = join(project({ images: [] }), "checkout");
  symlinkSync(dir, alias, "junction");
  const { changedImages } = await import("../src/git.js");
  const { nextMetadata } = await import("../src/project.js");
  for (const mode of [{ staged: true }, { since: "HEAD^..HEAD" }]) {
    if (mode.since) git(dir, "commit", "-m", "images");
    const { files, index, error } = changedImages(alias, mode);
    assert.equal(error, undefined);
    try {
      assert.deepEqual(files, ["logo.png", "pkg/app/icon.png"]);
      assert.equal(index.projectRoot(alias), alias);
      const pkg = index.projectRoot(join(alias, "pkg/app"));
      assert.equal(pkg, join(alias, "pkg"));
      assert.ok(nextMetadata(join(alias, "pkg/app/icon.png"), pkg, index.dependencies));
    } finally {
      index.close();
    }
    // Starting inside app/ still needs the parent package, not the one in
    // the unrelated directory containing the junction.
    const app = join(alias, "pkg/app");
    const nested = changedImages(app, mode);
    assert.equal(nested.error, undefined);
    try {
      assert.deepEqual(nested.files, ["icon.png"]);
      const parent = nested.index.projectRoot(app);
      assert.equal(parent, join(alias, "pkg"));
      assert.ok(nextMetadata(join(app, "icon.png"), parent, nested.index.dependencies));
    } finally {
      nested.index.close();
    }
  }
});

test("--since REF counts untracked images too, but not ignored ones nor pure renames, and --staged stays staged only", () => {
  const dir = project({ images: [], files: { "public/hero.png": board(1), "public/moved.png": board(2), ".gitignore": "ignored/\n" } });
  initRepo(dir);
  const since = () => {
    const run = slimdeer(dir, "--check", "--since", "HEAD", "--json");
    assert.notEqual(run.status, 2, run.stderr);
    return JSON.parse(run.stdout).images.map(({ file }) => file).sort();
  };
  // a new image nobody added to git yet is a change since HEAD; one .gitignore leaves out isn't
  writeFileSync(join(dir, "public/new.png"), board(3));
  mkdirSync(join(dir, "ignored"));
  writeFileSync(join(dir, "ignored/build.png"), board(4));
  assert.deepEqual(since(), ["public/new.png"]);
  const staged = slimdeer(dir, "--check", "--staged", "--json");
  assert.equal(staged.status, 0, staged.stderr);
  assert.deepEqual(JSON.parse(staged.stdout).images, []);
  // a rename that keeps the bytes changes no image; one that changes them does
  git(dir, "mv", "public/moved.png", "public/renamed.png");
  git(dir, "add", "public/new.png");
  git(dir, "commit", "-m", "rename");
  const renamed = slimdeer(dir, "--check", "--since", "HEAD~1", "--json");
  assert.equal(renamed.status, 1, renamed.stderr);
  assert.deepEqual(JSON.parse(renamed.stdout).images.map(({ file }) => file), ["public/new.png"]);
  const range = slimdeer(dir, "--check", "--since", "HEAD~1..HEAD", "--json");
  assert.deepEqual(JSON.parse(range.stdout).images.map(({ file }) => file), ["public/new.png"]);
  git(dir, "mv", "public/renamed.png", "public/again.png");
  writeFileSync(join(dir, "public/again.png"), Buffer.concat([board(2), Buffer.from("trailing")]));
  git(dir, "add", "public/again.png");
  assert.deepEqual(since(), ["public/again.png"]);
});

test("--since REF with no commit in common with HEAD says so, then compares with REF itself", () => {
  const dir = project({ images: [], files: { "old.png": board(1) } });
  initRepo(dir);
  git(dir, "checkout", "--orphan", "other");
  git(dir, "rm", "-rfq", "--cached", ".");
  unlinkSync(join(dir, "old.png"));
  writeFileSync(join(dir, "new.png"), board(2));
  git(dir, "add", "new.png");
  git(dir, "commit", "-m", "unrelated");
  const run = slimdeer(dir, "--check", "--since", "main", "--json");
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /^oxlint-plugin-slimdeer: warning: found no commit that main and HEAD share \(a shallow clone\? fetch more history, or in GitHub Actions check out with fetch-depth: 0\)/m);
  assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file), ["new.png"]);
  // with --github, an annotation on the run says it too
  const github = slimdeer(dir, "--check", "--since", "main", "--github");
  assert.match(github.stdout, /^::warning title=slimdeer::found no commit that main and HEAD share/m);
});

test("--since A...B with no commit in common says so", () => {
  const dir = project({ images: [], files: { "a.png": board(1) } });
  initRepo(dir);
  git(dir, "checkout", "-q", "--orphan", "other");
  git(dir, "commit", "-m", "unrelated");
  for (const [range, ends] of [["main...other", "main and other"], ["main...", "main and HEAD"]]) {
    const run = slimdeer(dir, "--check", "--since", range);
    assert.equal(run.status, 2, run.stdout);
    assert.ok(run.stderr.includes(`found no commit that ${ends} share (a shallow clone? fetch more history`), run.stderr);
  }
});

test("--since a ref and a range need no contents of the images a change replaced", () => {
  const origin = project({ images: [], files: { "old/a.png": board(1), "old/b.png": board(2) } });
  initRepo(origin);
  git(origin, "config", "uploadpack.allowFilter", "true");
  git(origin, "rm", "-rq", "old");
  mkdirSync(join(origin, "new"));
  for (const [name, seed] of [["a.png", 3], ["b.png", 4]]) writeFileSync(join(origin, "new", name), board(seed));
  git(origin, "add", "-A");
  git(origin, "commit", "-m", "replace");
  // a partial clone that can't fetch the old images, as with no credentials
  const clone = join(project({ images: [] }), "clone");
  git(origin, "clone", "-q", "--no-local", "--filter=blob:none", origin, clone);
  git(clone, "remote", "set-url", "origin", "file:///nowhere");
  for (const since of ["HEAD^", "HEAD^..HEAD"]) {
    const run = slimdeer(clone, "--check", "--json", "--since", since);
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file).sort(), ["new/a.png", "new/b.png"], since);
  }
});

test("a Git mode gives git's own reason when git refuses to answer", () => {
  const dir = project({ images: [], files: { "a.png": board(1) } });
  initRepo(dir);
  // git's own switch to act as if another user owned the repository, which a machine's config may allow
  const owner = { GIT_TEST_ASSUME_DIFFERENT_OWNER: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: join(dir, "none") };
  const check = (env, ...args) => spawnSync(process.execPath, [join(plugin, "bin", "slimdeer.js"), "--check", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
  for (const mode of [["--staged"], ["--since", "HEAD"], ["--since", "HEAD..HEAD"]]) {
    const run = check(owner, ...mode);
    assert.equal(run.status, 2, run.stdout);
    assert.match(run.stderr, /: another user owns this repository, so git won't read it; if you trust it, run: git config --global --add safe\.directory \S/);
  }
  writeFileSync(join(dir, ".git/index"), "broken");
  assert.match(check({}, "--staged").stderr, /: git says: \S/);
});

test("--since and --staged errors are JSON with --json, and --stdin reads git's C-quoted names", () => {
  const dir = project({ images: [], files: { "café.png": board(1) } });
  const outside = slimdeer(dir, "--check", "--since", "main", "--json");
  assert.equal(outside.status, 2);
  assert.deepEqual(JSON.parse(outside.stdout), { schema: 1, error: "not in a git repository" });
  initRepo(dir);
  const bad = slimdeer(dir, "--check", "--since", "no-such-ref", "--json");
  assert.equal(bad.status, 2);
  assert.deepEqual(JSON.parse(bad.stdout), { schema: 1, error: "unknown git revision no-such-ref" });
  // git diff --name-only, without -z, quotes a name with a byte outside ASCII
  const quoted = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", "--stdin", "--json"], { cwd: dir, input: '"caf\\303\\251.png"\n', encoding: "utf8", timeout: 60_000 });
  assert.equal(quoted.status, 1, quoted.stderr);
  assert.deepEqual(JSON.parse(quoted.stdout).images.map(({ file }) => file.normalize("NFC")), ["café.png"]);
});

test("in GitHub Actions, no path the check prints makes a line the runner reads as a workflow command", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [], files: { "::warning::x/hero.png": board(1), "a##[error]b/hero.png": board(2) } });
  const run = (...args) => spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", ...args], { cwd: dir, encoding: "utf8", timeout: 60_000, env: { ...process.env, GITHUB_ACTIONS: "true" } });
  const lines = run("::warning::x", "a##[error]b", " ::error::gone.png");
  assert.equal(lines.status, 2, lines.stderr);
  // the runner splits at \r too, trims the spaces in front, and reads the older ##[ anywhere
  for (const line of `${lines.stdout}${lines.stderr}`.split(/\r\n|\r|\n/)) {
    assert.doesNotMatch(line, /^\s*::/, line);
    assert.ok(!line.includes("##["), line);
  }
  // ./ in front names the same path
  assert.match(lines.stdout, /^\.\/::warning::x\/hero\.png: could be /m);
  assert.match(lines.stderr, /^\.\/ ::error::gone\.png: no such file or folder$/m);
  // JSON reads back each path as it is, and --github's annotations are commands still, on purpose
  const json = run("--json", "::warning::x", "a##[error]b");
  assert.ok(!json.stdout.includes("##["));
  assert.deepEqual(JSON.parse(json.stdout).images.map(({ file }) => file).sort(), ["::warning::x/hero.png", "a##[error]b/hero.png"]);
  const github = run("--github", "::warning::x");
  assert.match(github.stdout, /^::warning file=%3A%3Awarning%3A%3Ax\/hero\.png,title=slimdeer::hero\.png: could be /m);
  assert.match(github.stdout, /^\.\/::warning::x\/hero\.png: could be /m);
});

test("fixed --since ranges read the right commit for edited, removed and renamed images", () => {
  const dir = project({ images: [], files: { "before.png": board(2) } });
  initRepo(dir);
  git(dir, "mv", "before.png", "after.png");
  writeFileSync(join(dir, "after.png"), Buffer.concat([board(2), Buffer.from("edited")]));
  writeFileSync(join(dir, "shot [1].png"), board(1));
  git(dir, "add", "after.png", "shot [1].png");
  git(dir, "commit", "-m", "add and move");
  git(dir, "tag", "images");
  const check = (range) => {
    const result = slimdeer(dir, "--check", "--since", range, "--json");
    assert.equal(result.status, 1, result.stderr);
    return JSON.parse(result.stdout).images;
  };
  const clean = check("HEAD^..HEAD");
  assert.deepEqual(clean.map(({ file }) => file).sort(), ["after.png", "shot [1].png"]);
  writeFileSync(join(dir, "shot [1].png"), checker());
  unlinkSync(join(dir, "after.png"));
  assert.deepEqual(check("HEAD^...HEAD"), clean);
  const review = slimdeer(dir, "--review", "--since", "HEAD^..HEAD");
  assert.equal(review.status, 2);
  assert.match(review.stderr, /working copy differs from the committed image/);
  git(dir, "commit", "-am", "change the working versions");
  assert.deepEqual(check("images^..images"), clean);
  const local = slimdeer(dir, "--check", "--since", "images^..images");
  assert.match(local.stdout, /--review --since 'images\^\.\.images'/);
  assert.doesNotMatch(local.stdout, /to shrink/);
  assert.equal(slimdeer(dir, "--check", "--since", "HEAD..missing").status, 2);
});

test("input globs match files, never an ancestor, for writes, folder walks and all Git modes", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  mkdirSync(join(dir, "public/art.png"), { recursive: true });
  const hidden = join(dir, "public/art.png/nested.jpg");
  const original = readFileSync(join(plugin, "example/public/photo.jpg"));
  writeFileSync(hidden, original);
  writeFileSync(join(dir, "public/x.png"), board());
  git(dir, "add", "public");
  const check = (...args) => {
    const result = slimdeer(dir, "--check", "--json", ...args, "public/*.png");
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).images.map(({ file }) => file), ["public/x.png"]);
  };
  check();
  check("--staged");
  check("--since", "HEAD");
  git(dir, "commit", "-m", "new images");
  check("--since", "HEAD^..HEAD");
  assert.equal(slimdeer(dir, "public/*.png").status, 0);
  assert.deepEqual(readFileSync(hidden), original);
  assert.equal(slimdeer(dir, "--check", "--exclude", "public/*.png").status, 0);
});

test("write globs use the same project boundaries and Gatsby build exclusions as checks", () => {
  const bytes = board();
  const dir = project({ images: [], files: {
    "package.json": '{"dependencies":{"gatsby":"5"}}',
    "public/build.png": bytes, "src/vendor/real.png": bytes, "src/site/package.json": "{}",
    "src/site/vendor/tool.png": bytes,
  } });
  const check = slimdeer(dir, "--check", "--json", "**/*.png");
  assert.equal(check.status, 1, check.stderr);
  assert.deepEqual(JSON.parse(check.stdout).images.map(({ file }) => file), ["src/vendor/real.png"]);
  const write = slimdeer(dir, "**/*.png");
  assert.equal(write.status, 0, write.stderr);
  assert.deepEqual(readFileSync(join(dir, "public/build.png")), bytes);
  assert.deepEqual(readFileSync(join(dir, "src/site/vendor/tool.png")), bytes);
  assert.ok(readFileSync(join(dir, "src/vendor/real.png")).length < bytes.length);
  writeFileSync(join(dir, "src/vendor/real.png"), bytes);
  assert.equal(slimdeer(dir, "src/**/*.png").status, 0);
  assert.ok(readFileSync(join(dir, "src/vendor/real.png")).length < bytes.length);
});

test("an inaccessible matching subtree makes a glob incomplete before any write", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const bytes = board();
  const dir = project({ images: [], files: { "public/a.png": bytes, "public/private/b.png": board(2), "public/assets/c.png": board(3) } });
  const folder = join(dir, "public/private");
  chmodSync(folder, 0);
  t.after(() => chmodSync(folder, 0o755));
  for (const pattern of ["public/*.png", "public/as*/*.png", "public/?ssets/*.png", "public/ass**/*.png"]) {
    const one = slimdeer(dir, "--check", "--json", pattern);
    assert.equal(one.status, 1, one.stderr);
    assert.equal(JSON.parse(one.stdout).images.length, 1);
  }
  const result = slimdeer(dir, "--check", "--json", "public/**/*.png");
  assert.equal(result.status, 2, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.images.length, 2);
  assert.deepEqual(report.errors.map(({ file }) => file), ["public/private"]);
  assert.equal(slimdeer(dir, "--check", "public/**/*.png", "--exclude", "public/private").status, 1);
  assert.equal(slimdeer(dir, "public/**/*.png").status, 2);
  assert.deepEqual(readFileSync(join(dir, "public/a.png")), bytes);
});

test("Git follows walk defaults and permits explicit fixture files, folders and rooted globs", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  const folders = ["dist", "public/build", ".hidden", "tests/a.spec.ts-snapshots", "tests/__snapshots__", "src/vendor"];
  for (const folder of folders) {
    mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, folder, "a.png"), board());
  }
  git(dir, "add", "-A");
  const files = (...args) => {
    const run = slimdeer(dir, "--check", "--json", ...args);
    assert.equal(run.status, 1, run.stderr);
    return JSON.parse(run.stdout).images.map(({ file }) => file).sort();
  };
  assert.deepEqual(files(), ["src/vendor/a.png"]);
  for (const mode of [["--since", "HEAD"], ["--staged"], ["--since", "HEAD^..HEAD"]]) {
    if (mode[1] === "HEAD^..HEAD") git(dir, "commit", "-m", "fixtures");
    assert.deepEqual(files(...mode), ["src/vendor/a.png"]);
    assert.deepEqual(files(...mode, "dist", ".hidden/a.png", "tests/__snapshots__/*.png"), [".hidden/a.png", "dist/a.png", "tests/__snapshots__/a.png"]);
  }
});

test("the commands check images in .github, which the repository's page shows, in walks and all Git modes", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  mkdirSync(join(dir, ".github/images"), { recursive: true });
  writeFileSync(join(dir, ".github/images/preview.png"), board());
  // other dot folders stay out, there too
  mkdirSync(join(dir, ".github/.cache"));
  writeFileSync(join(dir, ".github/.cache/a.png"), board(1));
  const files = (...args) => {
    const run = slimdeer(dir, "--check", "--json", ...args);
    assert.equal(run.status, 1, run.stderr);
    return JSON.parse(run.stdout).images.map(({ file }) => file);
  };
  assert.deepEqual(files(), [".github/images/preview.png"]);
  git(dir, "add", "-A");
  for (const mode of [["--since", "HEAD"], ["--staged"], ["--since", "HEAD^..HEAD"]]) {
    if (mode[1] === "HEAD^..HEAD") git(dir, "commit", "-m", "preview");
    assert.deepEqual(files(...mode), [".github/images/preview.png"], mode.join(" "));
  }
});

test("--since REF is incomplete when git can't read an untracked folder the check reaches", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const dir = project({ images: [], files: { "public/a.png": board(), "src/code.js": "export {};\n" } });
  initRepo(dir);
  const lock = (folder) => {
    mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, folder, "b.png"), board(1));
    chmodSync(join(dir, folder), 0);
    t.after(() => chmodSync(join(dir, folder), 0o755));
  };
  const since = (...args) => slimdeer(dir, "--check", "--since", "HEAD", ...args);
  // in a folder a walk skips, it's no matter, unless named
  lock("dist/locked");
  assert.equal(since().status, 0, since().stderr);
  assert.match(since("dist").stderr, /: dist\/locked: permission denied, so git couldn't list the new images in it$/m);
  lock("public/locked");
  for (const args of [[], ["public"], ["public/**/*.png"]]) {
    const run = since(...args);
    assert.equal(run.status, 2, run.stdout + run.stderr);
    assert.match(run.stderr, /: public\/locked: permission denied, so git couldn't list the new images in it$/m);
  }
  // nor outside the check's folder or pattern
  for (const args of [["src"], ["public/*.png"]]) assert.equal(since(...args).status, 0, args.join(" "));
  // nor one --exclude leaves out, as in a check without --since
  writeFileSync(join(dir, "public/new.png"), board(2));
  for (const excluded of ["public/locked", "**/locked/**"]) {
    const run = since("--exclude", excluded, "--json");
    assert.equal(run.status, 1, run.stdout + run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file), ["public/new.png"]);
  }
});

test("since a ref, a pure rename brings an image into the checked folder, and one within it changes nothing", () => {
  const dir = project({ images: [], files: { "design/hero.png": board(1), "public/kept.png": board(2), "src/code.js": "export {};\n" } });
  initRepo(dir);
  git(dir, "mv", "design/hero.png", "public/hero.png");
  git(dir, "mv", "public/kept.png", "public/renamed.png");
  git(dir, "commit", "-m", "move");
  const files = (...args) => {
    const run = slimdeer(dir, "--check", "--json", ...args);
    assert.notEqual(run.status, 2, run.stderr);
    return JSON.parse(run.stdout).images.map(({ file }) => file);
  };
  for (const since of ["HEAD^", "HEAD^..HEAD"]) {
    assert.deepEqual(files("--since", since, "public"), ["public/hero.png"], since);
    // the whole project had both images before
    assert.deepEqual(files("--since", since), [], since);
    // a check that leaves design out never measured hero.png there
    assert.deepEqual(files("--since", since, "--exclude", "design"), ["public/hero.png"], since);
  }
});

test("since a ref, a pure rename counts when the check never measured the old name", () => {
  const dir = project({ images: [], files: {
    "photo.jfif": board(1),
    "apps/drafts/package.json": '{"name":"drafts"}',
    "apps/drafts/src/new.png": board(2),
    "apps/site/package.json": '{"name":"site"}',
  } });
  initRepo(dir);
  git(dir, "mv", "photo.jfif", "photo.png");
  mkdirSync(join(dir, "apps/site/public"));
  git(dir, "mv", "apps/drafts/src/new.png", "apps/site/public/new.png");
  git(dir, "commit", "-m", "move");
  for (const since of ["HEAD^", "HEAD^..HEAD"]) {
    // src is excluded from each package's own folder
    const run = slimdeer(dir, "--check", "--json", "--since", since, "--exclude", "src");
    assert.equal(run.status, 1, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file).sort(), ["apps/site/public/new.png", "photo.png"], since);
  }
});

test("a path that names nothing fails a Git mode as it fails a check without one, and the rest is still measured", () => {
  const dir = project({ images: [], files: { "src/code.js": "export {};\n" } });
  initRepo(dir);
  mkdirSync(join(dir, "public"));
  writeFileSync(join(dir, "public/a.png"), board(1));
  git(dir, "add", "public");
  const wrong = ["pubilc", "pubilc/*.png", "public/*.jpg"];
  // the same lines on stderr as without a Git mode, which look on disk alone
  const expected = wrong.map((path) => slimdeer(dir, "--check", path).stderr);
  assert.match(expected[0], /^pubilc: no such file or folder$/m);
  for (const mode of [["--since", "HEAD"], ["--staged"], ["--since", "HEAD^..HEAD"]]) {
    if (mode[1] === "HEAD^..HEAD") git(dir, "commit", "-m", "image");
    for (const [i, path] of wrong.entries()) {
      const run = slimdeer(dir, "--check", ...mode, path);
      assert.equal(run.status, 2, `${mode.join(" ")} ${path}\n${run.stdout}`);
      assert.equal(run.stderr, expected[i]);
      assert.match(run.stdout, /^slimdeer: check incomplete\./m);
    }
    // an exclusion doesn't excuse a pattern that matches nothing, only one whose matches it left out
    assert.equal(slimdeer(dir, "--check", ...mode, "public/*.jpg", "--exclude", "public").status, 2);
    assert.equal(slimdeer(dir, "--check", ...mode, "public/*.png", "--exclude", "public").status, 0);
  }
  const mode = ["--since", "HEAD^..HEAD", "public", "pubilc"];
  const json = slimdeer(dir, "--check", "--json", ...mode);
  assert.equal(json.status, 2, json.stderr);
  const report = JSON.parse(json.stdout);
  assert.deepEqual(report.images.map(({ file }) => file), ["public/a.png"]);
  assert.deepEqual(report.errors, [{ file: "pubilc", message: "no such file or folder" }]);
  const github = slimdeer(dir, "--check", "--github", ...mode);
  assert.equal(github.status, 2);
  assert.match(github.stdout, /^::warning file=public\/a\.png,/m);
  assert.match(github.stdout, /^::error file=pubilc,title=slimdeer::no such file or folder$/m);
  const review = slimdeer(dir, "--review", ...mode);
  assert.equal(review.status, 2);
  assert.match(review.stderr, /^pubilc: no such file or folder$/m);
  assert.match(review.stdout, /1 image could be /);
});

/** The paths of `inputs` that changedImages() takes as naming nothing. */
function missing(cwd, mode, ...inputs) {
  const found = changedImages(cwd, { ...mode, inputs });
  found.index?.close();
  assert.equal(found.error, undefined);
  return found.missing;
}

test("a Git mode knows the paths a change deleted or renamed, and those only the disk or only Git has", () => {
  const dir = project({ images: [], files: { "old/a.png": board(1), "old/sub/b [1].png": board(2), "my images/c.png": board(3), "public/before.png": board(4), "public/kept.png": board(5), ".gitignore": "built/\n" } });
  initRepo(dir);
  git(dir, "rm", "-rq", "old", "my images");
  git(dir, "mv", "public/before.png", "public/after.png");
  // on disk alone: an empty folder, and one git ignores
  for (const folder of ["empty", "built"]) mkdirSync(join(dir, folder));
  writeFileSync(join(dir, "built/d.png"), board(6));
  const alias = join(project({ images: [] }), "checkout");
  symlinkSync(dir, alias, "junction");
  const there = [
    "old", "old/", "./old", "old/a.png", "old/sub/b [1].png", "my images", "public/before.png", "public/after.png", "public/kept.png",
    "old/*.png", "**/b ?1?.png", "public/be*.png", "empty", "built", "built/d.png", "built/*.png",
    join(dir, "old"), join(alias, "old/a.png"), join(alias, "old/*.png"), join(dir, ".."),
  ];
  // a longer name, another type, git's own pathspec magic, a folder outside the repository
  const gone = ["ol", "old/a.pn", "old/*.jpg", "old/sub/b [2].png", ":(top)old", ":!old", join(alias, "olt"), join(dir, "../no-such-folder")];
  const letters = CASELESS ? [] : ["OLD/A.png"];
  const check = (mode) => {
    assert.deepEqual(missing(dir, mode, ...there, ...gone, "OLD/A.png"), [...gone, ...letters], JSON.stringify(mode));
    assert.deepEqual(missing(join(dir, "public"), mode, "../old", "../old/*.png", "before.png", "..", "../olt", "public"), ["../olt", "public"]);
    assert.deepEqual(missing(dir, mode), []);
  };
  check({ staged: true });
  check({ since: "HEAD" });
  git(dir, "commit", "-m", "clean up");
  for (const since of ["HEAD^", "HEAD^..HEAD", "HEAD^...HEAD"]) check({ since });
  // a commit later, nothing has them
  git(dir, "commit", "--allow-empty", "-m", "later");
  for (const since of ["HEAD^", "HEAD^..HEAD"]) assert.deepEqual(missing(dir, { since }, "old", "old/*.png", "public/before.png", "public"), ["old", "old/*.png", "public/before.png"]);
  // Git still has what a sparse checkout leaves off the disk
  git(dir, "sparse-checkout", "set", "docs");
  assert.ok(!existsSync(join(dir, "public")));
  for (const mode of [{ since: "HEAD^" }, { since: "HEAD^..HEAD" }, { staged: true }]) assert.deepEqual(missing(dir, mode, "public", "public/kept.png", "public/k*.png", "pubilc"), ["pubilc"]);
});

test("a Git mode knows a deleted image by the path typed, even where a link has taken its folder's place", () => {
  const dir = project({ images: [], files: { "pub/a.png": board(1), "other/b.png": board(2) } });
  initRepo(dir);
  git(dir, "rm", "-rq", "pub");
  symlinkSync(join(dir, "other"), join(dir, "pub"), "junction");
  for (const mode of [{ staged: true }, { since: "HEAD" }]) assert.deepEqual(missing(dir, mode, "pub/a.png", "pub/c.png"), ["pub/c.png"], JSON.stringify(mode));
  git(dir, "commit", "-m", "remove");
  assert.deepEqual(missing(dir, { since: "HEAD^..HEAD" }, "pub/a.png", "pub/c.png"), ["pub/c.png"]);
});

test("names with wildcards or a colon are plain names once a change deletes them", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [], files: { "a*.png": board(1), "w?rd/b.png": board(2), ":c.png": board(3), "public/kept.png": board(4) } });
  initRepo(dir);
  for (const name of ["a*.png", "w?rd/b.png", ":c.png"]) git(dir, "--literal-pathspecs", "rm", "-q", name);
  const check = (mode) => assert.deepEqual(missing(dir, mode, "a*.png", "w?rd", "w?rd/b.png", ":c.png", ":d.png"), [":d.png"], JSON.stringify(mode));
  check({ staged: true });
  check({ since: "HEAD" });
  git(dir, "commit", "-m", "remove");
  check({ since: "HEAD^..HEAD" });
});

test("a Git mode's paths are looked up from where the comparison starts, whatever else REF has", () => {
  const dir = project({ images: [], files: { "gone/a.png": board(1) } });
  // before the first commit, everything staged is new
  git(dir, "init", "-b", "main");
  git(dir, "add", "-A");
  unlinkSync(join(dir, "gone/a.png"));
  assert.deepEqual(missing(dir, { staged: true }, "gone/a.png", "gone/*.png", "gnoe"), ["gnoe"]);
  git(dir, "commit", "-m", "initial");
  git(dir, "checkout", "-f", "-b", "other");
  mkdirSync(join(dir, "theirs"));
  writeFileSync(join(dir, "theirs/b.png"), board(2));
  git(dir, "add", "-A");
  git(dir, "commit", "-m", "theirs");
  git(dir, "checkout", "main");
  git(dir, "rm", "-rq", "gone");
  git(dir, "commit", "-m", "ours");
  // the merge base has gone/ and not theirs/, which only the tip of the other branch has
  for (const since of ["other", "other...HEAD"]) assert.deepEqual(missing(dir, { since }, "gone", "theirs"), ["theirs"], since);
  assert.deepEqual(missing(dir, { since: "other..HEAD" }, "gone", "theirs"), []);
  // a range that doesn't reach HEAD: neither is on disk, and nothing between its ends changed gone/
  assert.deepEqual(missing(dir, { since: "main^..other" }, "gone/a.png", "gone/*.png", "theirs", "tehirs"), ["tehirs"]);
  // with no commit in common, as in a shallow clone, REF itself is the start
  git(dir, "checkout", "-q", git(dir, "commit-tree", "HEAD^{tree}", "-m", "alone").trim());
  assert.deepEqual(missing(dir, { since: "other" }, "gone", "theirs", "tehirs"), ["tehirs"]);
});

test("type changes to regular images count, changes back to links do not", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [], files: { "source.png": board(1) } });
  const file = join(dir, "alias.png");
  symlinkSync("source.png", file);
  initRepo(dir);
  for (const regular of [true, false]) {
    unlinkSync(file);
    if (regular) writeFileSync(file, board(2));
    else symlinkSync("source.png", file);
    git(dir, "add", "alias.png");
    for (const mode of [["--since", "HEAD"], ["--staged"], ["--since", "HEAD^..HEAD"]]) {
      if (mode[1] === "HEAD^..HEAD") git(dir, "commit", "-m", "change type");
      const run = slimdeer(dir, "--check", "--json", ...mode);
      assert.equal(run.status, regular ? 1 : 0, run.stderr);
      assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file), regular ? ["alias.png"] : []);
    }
  }
});

test("package roots and framework metadata come from the staged or range-end tree", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  mkdirSync(join(dir, "app"), { recursive: true });
  mkdirSync(join(dir, "other"), { recursive: true });
  writeFileSync(join(dir, "app/icon.png"), board());
  writeFileSync(join(dir, "other/shot.png"), board(1));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ dependencies: { next: "*" } }));
  git(dir, "add", "-A");
  writeFileSync(join(dir, "other/package.json"), "{}");
  writeFileSync(join(dir, "package.json"), "{}");
  for (const mode of [["--staged"], ["--since", "HEAD^..HEAD"]]) {
    if (mode[1]) git(dir, "commit", "-m", "add app");
    const root = slimdeer(dir, "--check", "--json", ...mode, "other", "--exclude", "*.png");
    assert.equal(root.status, 1, root.stderr);
    assert.equal(JSON.parse(root.stdout).images[0].package, ".");
    const format = slimdeer(dir, "--check", "--format", "webp", ...mode, "app/icon.png");
    assert.equal(format.status, 0, format.stderr);
    assert.match(format.stdout, /Next\.js/);
    assert.match(format.stderr, /depends on next/);
  }
});

test("Git reads each package's root right past one command line of package paths", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  // a dist folder at a package's top is left out, so a package root read wrong lets one in
  const names = Array.from({ length: 150 }, (_, i) => `packages/a-package-with-a-long-enough-name-${i}`);
  for (const name of names) {
    mkdirSync(join(dir, name, "dist"), { recursive: true });
    writeFileSync(join(dir, name, "package.json"), "{}");
    writeFileSync(join(dir, name, "dist/built.png"), "x");
    writeFileSync(join(dir, name, "icon.png"), "x");
  }
  git(dir, "add", "-A");
  for (const mode of [{ staged: true }, { since: "HEAD^..HEAD" }]) {
    if (mode.since) git(dir, "commit", "-m", "packages");
    const { files, index } = changedImages(dir, mode);
    index?.close();
    assert.deepEqual(files.map((file) => file.split(sep).join("/")).sort(), names.map((name) => `${name}/icon.png`).sort());
  }
});

test("quoted globs match staged and committed paths even when working files disappear", () => {
  const dir = project({ images: [], files: { "docs/intro.md": "" } });
  initRepo(dir);
  mkdirSync(join(dir, "docs/sub"));
  writeFileSync(join(dir, "docs/a.png"), board(1));
  writeFileSync(join(dir, "docs/sub/b.png"), board(2));
  writeFileSync(join(dir, "docs/long.png"), board(3));
  writeFileSync(join(dir, "c.png"), board(4));
  git(dir, "add", "docs", "c.png");
  unlinkSync(join(dir, "docs/sub/b.png"));
  const scope = (...args) => {
    const run = slimdeer(dir, "--check", "--json", ...args, "docs/**/?.png");
    assert.equal(run.status, 1, run.stderr);
    assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file).sort(), ["docs/a.png", "docs/sub/b.png"]);
  };
  scope("--staged");
  git(dir, "commit", "-m", "screenshots");
  scope("--since", "HEAD^..HEAD");
  unlinkSync(join(dir, "docs/a.png"));
  scope("--since", "HEAD^...HEAD");
  assert.equal(slimdeer(dir, "--review", "--since", "HEAD^..HEAD", "docs/**/*.png").status, 2);
});

test("a literal wildcard in a changed image name does not select other images", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [] });
  initRepo(dir);
  writeFileSync(join(dir, "?.png"), board(1));
  writeFileSync(join(dir, "x.png"), board(2));
  git(dir, "add", "-A");
  unlinkSync(join(dir, "?.png"));
  const run = slimdeer(dir, "--check", "--json", "--staged", "?.png");
  assert.equal(run.status, 1, run.stderr);
  assert.deepEqual(JSON.parse(run.stdout).images.map(({ file }) => file), ["?.png"]);
});

test("an unchanged literal wildcard in Git cannot broaden the selected scope", { skip: process.platform === "win32" }, () => {
  const dir = project({ images: [], files: { "?.png": board() } });
  initRepo(dir);
  writeFileSync(join(dir, "x.png"), board(2));
  git(dir, "add", "-A");
  const check = (...mode) => {
    const run = slimdeer(dir, "--check", "--json", ...mode, "?.png");
    assert.equal(run.status, 0, run.stderr);
    assert.equal(JSON.parse(run.stdout).counts.checked, 0);
  };
  check("--staged");
  git(dir, "commit", "-m", "added x");
  unlinkSync(join(dir, "?.png"));
  check("--since", "HEAD^..HEAD");
});

test("a range looks for WebP siblings in the same commit and the GitHub review command names the files", () => {
  const dir = project({ images: [] });
  initRepo(dir);
  const bytes = board();
  write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 8000, outcome: "hit", score: 90 });
  write(cacheDir(dir), convertKey(bytes, 90, "webp"), { format: "webp", target: 90, original: bytes.length, compressed: 2000, outcome: "hit", score: 90 });
  writeFileSync(join(dir, "shot [1].png"), bytes);
  git(dir, "add", "shot [1].png");
  git(dir, "commit", "-m", "png");
  writeFileSync(join(dir, "shot [1].webp"), "");
  const check = (range) => slimdeer(dir, "--check", "--since", range, "--format", "webp", "--json");
  assert.equal(check("HEAD^..HEAD").status, 1);
  const github = slimdeer(dir, "--check", "--github", "--since", "HEAD^1..HEAD", "--format", "webp");
  assert.equal(github.status, 1, github.stderr);
  assert.match(github.stdout, /--review 'shot \[1\]\.png' --format webp/);
  assert.doesNotMatch(github.stdout, /--since HEAD/);
  git(dir, "add", "shot [1].webp");
  git(dir, "commit", "-m", "webp");
  unlinkSync(join(dir, "shot [1].webp"));
  const present = check("HEAD~2..HEAD");
  assert.equal(present.status, 0, present.stderr);
  assert.deepEqual(JSON.parse(present.stdout).existing.map(({ output }) => output), ["shot [1].webp"]);
});

test("a working-tree link cannot hide a regular image from a staged or fixed range check", () => {
  const dir = project({ images: [] });
  const outside = project({ images: [] });
  initRepo(dir);
  const file = join(dir, "shot.png");
  writeFileSync(file, board());
  git(dir, "add", "shot.png");
  unlinkSync(file);
  symlinkSync(outside, file, "junction");
  const check = (...scope) => {
    const result = slimdeer(dir, "--check", "--json", ...scope);
    assert.equal(result.status, 1, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout).images.map((item) => item.file), ["shot.png"]);
  };
  check("--staged");
  check("--staged", "shot.png");
  git(dir, "commit", "-m", "Add shot");
  check("--since", "HEAD^..HEAD");
  check("--since", "HEAD^..HEAD", "shot.png");
  assert.equal(slimdeer(dir, "--review", "--since", "HEAD^..HEAD").status, 2);
});
