// These exact bytes guard the cache and the link between the lint,
// review previews and the writer. Also run on every supported Node.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ENGINE } from "../src/cache.js";
import { compress, convert } from "../src/engine.js";

const MOVED = "the engine output changed. Inspect the file, score and size before refreshing its fixture. Rebuild with node scripts/build-engine.js --install";

// image, target (undefined is automatic), sha256 of the output, outcome, score
const rows = [
  ["public/photo.jpg", undefined, "e3bb624ba8c1e18d38573a7e57d41ee74ce2bd856364878db05147b122bd6816", "hit", 75.541],
  ["public/photo.jpg", 80, "fc2e0e1eb76e815344c4d8ee0f3463c86c3031b324acb44648cc5258c8714494", "hit", 80.211],
  ["public/hero.png", undefined, "8a6a961d206552359fe219af2840b56b57215d46c9e2a34db12d4f9d3e643d59", "hit", 86.097],
  ["public/hero.png", 80, "272ceb981182fa34e21da7a1dc43e483594a4f8ada2741598f1cab9459803030", "hit", 80.826],
  ["public/unused-fire.png", undefined, "c3d1e5db2a2babe17204548a67462b2a043b34131f14dcc82016983b4278588b", "hit", 90.441],
  ["public/unused-fire.png", 80, "7b4419fa7eb67a998301915a28d9063a676afb96c5d992fd72fbd3a5adfc6544", "hit", 85.801],
  ["src/assets/crystal-ball.png", undefined, "b9c90f55b1917dac7b95adf489b771b25be1979fd53c6cfe6857a2b71b3e8aff", "hit", 85.851],
  ["src/assets/crystal-ball.png", 80, "2a07bdb2af00f1b9415632077b34d363eef5013e3202d38789d5281c84c72bc3", "hit", 80.852],
  ["src/assets/diagram.png", undefined, "4cc6e0cd27edc51845ddc14ee106f64cec58f0c32d48cfcef0f308bdd5278261", "hit", 90.277],
  ["src/assets/diagram.png", 80, "40a501dd2c276d9739c12c73f1bcf019bb7677cbad0d7f2e14752c0c01427b24", "hit", 83.088],
  ["src/assets/heart.png", undefined, "68da7c6dc7d9c0456174f2575abe8f8abd52cde7a4017700579519173a8a4a34", "original", 100],
  ["src/assets/heart.png", 80, "af1ddb255e4bf96686f1ad99c7defa407c5c549d33fb7c9260d5cdeec70c3b94", "hit", 80.31],
];

test("the cache's identity is the one these rows were recorded under", () => {
  const { outputIdentity } = JSON.parse(readFileSync(new URL("../engine/provenance.json", import.meta.url), "utf8"));
  assert.equal(outputIdentity, ENGINE, "engine/provenance.json's outputIdentity and ENGINE in src/cache.js name the same output");
  assert.equal(ENGINE, "d716efde8757e05b", MOVED);
});

for (const [image, target, sha, outcome, score] of rows) {
  test(`${image} at ${target ?? "auto"} comes out as before`, () => {
    const result = compress(readFileSync(new URL(`../example/${image}`, import.meta.url)), target);
    assert.equal(createHash("sha256").update(result.output).digest("hex"), sha, MOVED);
    assert.equal(result.outcome, outcome, MOVED);
    assert.equal(result.score.toFixed(3), score.toFixed(3), MOVED);
  });
}

// image, format, target, size, sha256 of the output, score, mode, the target as the engine reports it
// Cover lossy WebP, indexed VP8L, JPEG input and AVIF.
const conversions = [
  ["src/assets/crystal-ball.png", "webp", 86.895, 4760, "4a78a858f4b05d8324cf99b37bf5466e7982589d9a2b5f1e0ca630025bf7912c", 87.05, "lossy", 86.89],
  ["src/assets/crystal-ball.png", "avif", 86.895, 2785, "54038b8bff69820e119e8d5474c5ef51338c5ae33b4b442795e65869ce37daff", 86.896, undefined, 86.89],
  ["src/assets/crystal-ball.png", "webp", 85.851, 4512, "d5a20dadcf62dca5b11f4db1dc3ab33180d3ba7b79611edb837bc7340d9f966c", 86.086, "lossy", 85.85],
  ["src/assets/diagram.png", "webp", 90.277, 55106, "56cd1a8c2af19b567668ed73b4be1ecb06fb79aa288df192c4943cd685f8891b", 90.286, "lossless", 90.28],
  ["public/photo.jpg", "webp", 80, 98280, "b6b30a5451b52a032bf80e4ded7b13304e31273b5bca5de4482952552cd734a6", 80.17, "lossy", 80],
];

for (const [image, format, target, size, sha, score, mode, reported] of conversions) {
  test(`${image} as ${format} at ${target} comes out as before`, () => {
    const result = convert(readFileSync(new URL(`../example/${image}`, import.meta.url)), format, target);
    assert.equal(result.output.length, size, MOVED);
    assert.equal(createHash("sha256").update(result.output).digest("hex"), sha, MOVED);
    assert.equal(result.outcome, "hit", MOVED);
    assert.equal(result.score.toFixed(3), score.toFixed(3), MOVED);
    assert.equal(result.mode, mode, MOVED);
    assert.equal(result.target, reported, MOVED);
  });
}
