import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { prepareOssPr } from "../scripts/prepare-oss-pr.js";
import { marked } from "../src/marker.js";
import { project } from "./helpers.js";

test("prepareOssPr filters strictly to minScore (90+ / lossless), builds visual review + Markdown PR body, and leaves repo untouched until --apply", async () => {
  // example/ has diagram.png (lossless / 90+) alongside lower-score photos like photo.jpg (~76) and hero.png (~87)
  const dir = project({ images: ["src/assets/diagram.png", "public/photo.jpg"] });
  const out = mkdtempSync(join(tmpdir(), "slimdeer-oss-pr-test-"));
  const diagramBefore = readFileSync(join(dir, "src/assets/diagram.png"));
  const photoBefore = readFileSync(join(dir, "public/photo.jpg"));

  try {
    const dry = await prepareOssPr({ repoDir: dir, outDir: out, minScore: 90, apply: false });
    assert.equal(dry.totalFound, 2);
    assert.deepEqual(dry.qualified.map((r) => r.path), ["src/assets/diagram.png"]);
    assert.ok(dry.reviewHtml && existsSync(dry.reviewHtml));
    assert.match(dry.prBody, /SSIMULACRA2 >= 90\/100/);
    assert.match(dry.prBody, /`src\/assets\/diagram\.png`/);
    assert.doesNotMatch(dry.prBody, /photo\.jpg/);
    // Dry run never modifies target repository files.
    assert.deepEqual(readFileSync(join(dir, "src/assets/diagram.png")), diagramBefore);
    assert.deepEqual(readFileSync(join(dir, "public/photo.jpg")), photoBefore);

    // With apply: true, only the >= 90 image is shrunk in place; the Q76 photo remains untouched.
    const applied = await prepareOssPr({ repoDir: dir, outDir: out, minScore: 90, apply: true });
    assert.deepEqual(applied.applied, ["src/assets/diagram.png"]);
    assert.equal(marked(readFileSync(join(dir, "src/assets/diagram.png"))), true);
    assert.deepEqual(readFileSync(join(dir, "public/photo.jpg")), photoBefore);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
