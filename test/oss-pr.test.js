import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareOssPr } from "../scripts/prepare-oss-pr.js";
import { marked } from "../src/marker.js";
import { plugin, project } from "./helpers.js";

test("prepareOssPr filters before rounding and changes only qualifying images with --apply", async () => {
  const dir = project({ images: ["src/assets/diagram.png", "public/photo.jpg"] });
  const out = mkdtempSync(join(tmpdir(), "slimdeer-oss-pr-test-"));
  const diagramBefore = readFileSync(join(dir, "src/assets/diagram.png"));
  const photoBefore = readFileSync(join(dir, "public/photo.jpg"));

  try {
    const strict = await prepareOssPr({ repoDir: dir, outDir: join(out, "strict"), minScore: 90.278 });
    assert.equal(strict.qualified.length, 0);
    assert.equal(strict.reviewHtml, null);
    const dry = await prepareOssPr({ repoDir: dir, outDir: join(out, "dry"), minScore: 90.277 });
    assert.equal(dry.totalFound, 2);
    assert.deepEqual(dry.qualified.map((r) => r.path), ["src/assets/diagram.png"]);
    assert.ok(dry.reviewHtml && existsSync(dry.reviewHtml));
    const page = readFileSync(dry.reviewHtml, "utf8");
    assert.match(page, /id="command"[^>]+>npx oxlint-plugin-slimdeer --check</);
    assert.doesNotMatch(page, /npx oxlint-plugin-slimdeer src/);
    assert.match(dry.prBody, /SSIMULACRA2 >= 90\.277\/100/);
    assert.match(dry.prBody, /- \[ \] Compare each image/);
    assert.doesNotMatch(dry.prBody, /I (?:have )?(?:visually )?(?:inspected|reviewed)|6-line|<!--/);
    assert.match(dry.prBody, /`src\/assets\/diagram\.png`/);
    assert.doesNotMatch(dry.prBody, /photo\.jpg/);
    // Dry run never modifies target repository files.
    assert.deepEqual(readFileSync(join(dir, "src/assets/diagram.png")), diagramBefore);
    assert.deepEqual(readFileSync(join(dir, "public/photo.jpg")), photoBefore);

    const applied = await prepareOssPr({ repoDir: dir, outDir: join(out, "apply"), minScore: 90.277, apply: true });
    assert.deepEqual(applied.applied, ["src/assets/diagram.png"]);
    const saved = readFileSync(join(dir, "src/assets/diagram.png"));
    assert.equal(marked(saved), true);
    assert.deepEqual(saved, readFileSync(join(dry.dest, `${dry.qualified[0].key}.png`)));
    assert.deepEqual(saved, readFileSync(join(applied.dest, `${applied.qualified[0].key}.png`)));
    assert.deepEqual(readFileSync(join(dir, "public/photo.jpg")), photoBefore);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test("PR helper refuses shared, overlapping or linked output and invalid filters without removing files", async (t) => {
  const repoDir = project({ images: [], files: { "mine.txt": "personal" } });
  const out = mkdtempSync(join(tmpdir(), "slimdeer-oss-pr-test-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  writeFileSync(join(out, "keep"), "untouched");
  const run = (options) => prepareOssPr({ repoDir, ...options });
  await assert.rejects(run({ outDir: out }), /empty directory/);
  assert.equal(readFileSync(join(out, "keep"), "utf8"), "untouched");
  await assert.rejects(run({ outDir: repoDir }), /outside the project/);
  await assert.rejects(run({ outDir: join(repoDir, "new", "folder") }), /outside the project/);
  assert.equal(existsSync(join(repoDir, "new")), false);
  assert.equal(readFileSync(join(repoDir, "mine.txt"), "utf8"), "personal");
  for (const minScore of [NaN, -1, 101]) await assert.rejects(run({ minScore }), /min-score/);
  for (const maxFiles of [0, -1, 1.5, Infinity]) await assert.rejects(run({ maxFiles }), /max-files/);
  await assert.rejects(run({ paths: ["missing.png"], outDir: join(out, "bad"), apply: true }), /missing.png/);
  mkdirSync(join(out, "empty"));
  symlinkSync(join(out, "empty"), join(out, "linked"), "junction");
  await assert.rejects(run({ outDir: join(out, "linked") }), /empty directory/);
  symlinkSync(repoDir, join(out, "repo"), "junction");
  await assert.rejects(run({ outDir: join(out, "repo", "nested") }), /outside the project/);
  assert.equal(existsSync(join(repoDir, "nested")), false);
});

test("the maintainer CLI never consumes --apply as a missing option value", () => {
  const cwd = project({ images: [] });
  const run = (...args) => spawnSync(process.execPath, [join(plugin, "scripts/prepare-oss-pr.js"), ".", ...args], { cwd, encoding: "utf8" });
  for (const option of ["--out", "--min-score", "--max-files"]) {
    const result = run(option, "--apply");
    assert.equal(result.status, 2);
    assert.equal(result.stderr.trim(), `prepare-oss-pr: ${option} needs a value`);
  }
  assert.equal(existsSync(join(cwd, "--apply")), false);
  assert.match(run("--help").stdout, /new or empty directory/);
});

test("independent PR drafts keep unique output and only one job can claim an empty folder", async (t) => {
  const repoDir = project({ images: [] });
  const make = (outDir) => prepareOssPr({ repoDir, outDir });
  const drafts = await Promise.all([make(), make()]);
  for (const { dest } of drafts) t.after(() => rmSync(dest, { recursive: true, force: true }));
  assert.notEqual(drafts[0].dest, drafts[1].dest);
  const shared = mkdtempSync(join(tmpdir(), "slimdeer-oss-pr-test-"));
  t.after(() => rmSync(shared, { recursive: true, force: true }));
  const results = await Promise.allSettled([make(shared), make(shared)]);
  assert.deepEqual(results.map((result) => result.status).sort(), ["fulfilled", "rejected"]);
  assert.ok(existsSync(join(shared, "pr-body.md")));
});
