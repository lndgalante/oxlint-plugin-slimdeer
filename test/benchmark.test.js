import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fetchImages } from "../bench/fetch.js";
import { project } from "./helpers.js";

test("the benchmark verifies each download and cached file against the pinned digest", async () => {
  const dir = project({ images: [] });
  const sha256 = createHash("sha256").update("fixture").digest("hex");
  const image = { name: "sample.png", url: "data:text/plain,fixture", sha256 };
  const path = join(dir, image.name);
  await assert.rejects(fetchImages(dir, [{ ...image, url: "data:text/plain,changed" }]), /SHA-256/);
  assert.equal(existsSync(path), false);
  const [sample] = await fetchImages(dir, [image]);
  assert.equal(sample.path, path);
  assert.equal(readFileSync(path, "utf8"), "fixture");
  writeFileSync(path, "changed");
  await assert.rejects(fetchImages(dir, [image]), /SHA-256/);
  assert.equal(readFileSync(path, "utf8"), "changed");
});
