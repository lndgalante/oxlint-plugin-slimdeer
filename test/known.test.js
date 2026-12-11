// The engine's two known bugs (src/known.js): how a failure is told from any other, how the engine
// and the batch mark it, and how a line says it. If a new engine fixes one, the tests that run it fail.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { fill } from "../src/batch.js";
import { cacheDir, key, read, write } from "../src/cache.js";
import { compress } from "../src/engine.js";
import { seeThrough } from "../src/images.js";
import { ENGINE, knownBug, knownFailure, knownLine } from "../src/known.js";
import { board, chunk, fade, flatJpeg, plugin, project, slimdeer } from "./helpers.js";

// the engine's words for each, as 0.6.4 cached them too, and a panic's as engine.js words a known one now
const FLAT = "slimdeer couldn't compress this image: no such JPEG quality or table: Options { quality: 0, quant_table: Some(2), full_chroma: false, progressive: true }";
const PANIC = "slimdeer couldn't compress this image: unreachable (a bug in HeyDeer's slimdeer engine: please report it at https://github.com/heydeer/slimdeer/issues)";
const WEBP_PANIC = "slimdeer couldn't write this image as WebP: unreachable (a bug in HeyDeer's slimdeer engine: please report it at https://github.com/heydeer/slimdeer/issues)";
const STOPPED = "slimdeer couldn't compress this image: the engine stopped on this image (out of memory or a bug)";

/**
 * A `width` × `height` PNG with an alpha channel, opaque but for the pixel `clear` ([x, y]), if given:
 * RGBA (`type` 6) or gray and alpha (4), `depth` bits a sample, each row filtered with `filter` (0 to
 * 4, as PNG numbers them), in Adam7's passes when `interlaced`, deflated at `level`.
 */
function alpha({ width = 9, height = 7, type = 6, depth = 8, clear, filter = 4, interlaced = false, level = 6 } = {}) {
  const samples = type === 6 ? 4 : 2;
  const size = depth / 8;
  const pixel = samples * size;
  const top = 2 ** depth - 1;
  const passes = interlaced ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] : [[0, 0, 1, 1]];
  const rows = [];
  for (const [x0, y0, dx, dy] of passes) {
    let above = null;
    for (let y = y0; y < height; y += dy) {
      const xs = [];
      for (let x = x0; x < width; x += dx) xs.push(x);
      if (xs.length === 0) break;
      const raw = Buffer.alloc(xs.length * pixel);
      xs.forEach((x, i) => {
        for (let s = 0; s < samples; s++) {
          const value = s < samples - 1 ? (x * 37 + y * 101 + s * 59) % (top + 1) : clear && x === clear[0] && y === clear[1] ? 0 : top;
          if (size === 1) raw[i * pixel + s] = value;
          else raw.writeUInt16BE(value, i * pixel + 2 * s);
        }
      });
      // filtered as an encoder does, from the bytes before filtering
      const out = Buffer.alloc(raw.length);
      for (let i = 0; i < raw.length; i++) {
        const left = i >= pixel ? raw[i - pixel] : 0;
        const up = above ? above[i] : 0;
        const corner = above && i >= pixel ? above[i - pixel] : 0;
        const p = left + up - corner;
        const paeth = Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner) ? left : Math.abs(p - up) <= Math.abs(p - corner) ? up : corner;
        out[i] = raw[i] - [0, left, up, (left + up) >> 1, paeth][filter];
      }
      rows.push(Buffer.from([filter]), out);
      above = raw;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, type, 0, 0, interlaced ? 1 : 0], 8);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows), { level })), chunk("IEND", Buffer.alloc(0))]);
}

test("the fade bug needs a pixel that isn't opaque: an alpha channel alone isn't one", () => {
  assert.equal(seeThrough(fade()), true);
  // each filter, both depths, gray and RGBA, interlaced or not
  for (const filter of [0, 1, 2, 3, 4]) {
    for (const [type, depth, interlaced] of [[6, 8, false], [6, 16, false], [4, 8, false], [4, 16, true], [6, 8, true]]) {
      const shape = JSON.stringify({ filter, type, depth, interlaced });
      assert.equal(seeThrough(alpha({ filter, type, depth, interlaced })), false, shape);
      // the last pixel, and one only the last of Adam7's passes holds
      assert.equal(seeThrough(alpha({ filter, type, depth, interlaced, clear: [8, 6] })), true, shape);
      assert.equal(seeThrough(alpha({ filter, type, depth, interlaced, clear: [3, 5] })), true, shape);
    }
  }
  // a panic on an opaque RGBA image is some other bug, to report
  const opaque = alpha();
  assert.equal(knownBug(PANIC, opaque, 85), undefined);
  assert.equal(knownBug(WEBP_PANIC, opaque, 85), undefined);
  assert.equal(knownFailure({ skipped: PANIC, failed: true }, opaque, 85), undefined);
  assert.equal(knownBug(PANIC, alpha({ clear: [0, 0] }), 85), "fade");
  // no alpha channel, or one with a tRNS chunk, a color key here, which may well make pixels transparent
  assert.equal(seeThrough(board()), false);
  const keyed = Buffer.concat([board().subarray(0, 33), chunk("tRNS", Buffer.from([0, 10, 0, 10, 0, 10])), board().subarray(33)]);
  assert.equal(seeThrough(keyed), true);
});

test("a panic an earlier run cached on an opaque RGBA image isn't a known bug: --check tries the image again", () => {
  const opaque = alpha({ width: 64, height: 64, filter: 0, level: 0 });
  const dir = project({ images: [], files: { "public/opaque.png": opaque } });
  // as 0.6.9 and earlier kept it, for good
  write(cacheDir(dir), key(opaque, 85), { skipped: PANIC, failed: true });
  const checked = slimdeer(dir, "--check", "--target", "85");
  assert.equal(checked.status, 1, checked.stderr);
  assert.match(checked.stdout, /^public\/opaque\.png: could be 97% smaller /m);
  assert.equal(read(cacheDir(dir), key(opaque, 85)).outcome, "hit");
});

test("each known bug is told by the engine's words, the image's kind and the target", () => {
  const jpeg = flatJpeg();
  const png = fade();
  // at any target: the search goes down to quality 0 wherever quality 1 still reaches it
  for (const target of [undefined, 70, 90]) assert.equal(knownBug(FLAT, jpeg, target), "flat");
  assert.equal(knownBug(PANIC, png, 85), "fade");
  assert.equal(knownBug(WEBP_PANIC, png, 85), "fade");
  assert.equal(knownBug(STOPPED, png, 85), "fade");
  assert.equal(knownBug(STOPPED.replace("compress this image", "write this image as WebP"), png, 85), "fade");
  // the same words on another kind of image, or a panic where the fade bug can't be, are other bugs
  assert.equal(knownBug(FLAT, png, 85), undefined);
  assert.equal(knownBug(PANIC, jpeg, 85), undefined);
  assert.equal(knownBug(PANIC, png, undefined), undefined);
  assert.equal(knownBug(PANIC, board(), 85), undefined);
  // AVIF doesn't run the PNG search
  assert.equal(knownBug(WEBP_PANIC.replace("WebP", "AVIF"), png, 85), undefined);
  assert.equal(knownBug("slimdeer couldn't compress this image: out of memory", png, 85), undefined);
  assert.equal(knownBug(undefined, png, 85), undefined);
});

test("a cached failure says its known bug, or the words of one 0.6.4 wrote do", () => {
  const png = fade();
  assert.equal(knownFailure({ skipped: PANIC, failed: true, known: "fade" }, png, 85), "fade");
  // 0.6.4 kept the engine's words alone
  assert.equal(knownFailure({ skipped: PANIC, failed: true }, png, 85), "fade");
  assert.equal(knownFailure({ skipped: FLAT, failed: true }, flatJpeg(), undefined), "flat");
  // an image slimdeer turns down isn't a failure, and a bug this version doesn't know is none of these
  assert.equal(knownFailure({ skipped: "a CMYK JPEG (convert it to RGB)" }, flatJpeg(), undefined), undefined);
  assert.equal(knownFailure({ skipped: "engine failed", failed: true, known: "other" }, png, 85), undefined);
  assert.equal(knownFailure(null, png, 85), undefined);
});

test("a known bug is said with its report and the way out that fits where it's printed", () => {
  const flat = "slimdeer 0.3.1 can't measure a flat-color JPEG (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/10)";
  assert.equal(knownLine("flat", undefined, { exclude: "public/flat.jpg" }, "linux"), `${flat}. To stop seeing this, add --exclude public/flat.jpg`);
  assert.equal(knownLine("flat", undefined, { exclude: "public/my banner.jpg" }, "linux"), `${flat}. To stop seeing this, add --exclude 'public/my banner.jpg'`);
  // quoted for PowerShell, which cmd.exe would pass on as part of the pattern
  assert.equal(knownLine("flat", undefined, { exclude: "public\\my banner.jpg" }, "win32"), `${flat}. To stop seeing this, add --exclude 'public/my banner.jpg' (in PowerShell)`);
  assert.equal(knownLine("flat", undefined, { exclude: "public\\flat.jpg" }, "win32"), `${flat}. To stop seeing this, add --exclude public/flat.jpg`);
  // a path, so one starting with - or -- isn't taken for an option
  assert.equal(knownLine("flat", undefined, { exclude: "--flat.jpg" }, "linux"), `${flat}. To stop seeing this, add --exclude ./--flat.jpg`);
  // * and ? are wildcards in an exclusion, with no escape: said, as it may leave out other images
  assert.equal(knownLine("flat", undefined, { exclude: "x[1]/-flat*.jpg" }, "linux"), `${flat}. To stop seeing this, add --exclude 'x[1]/-flat*.jpg' (a pattern, whose * matches other names too)`);
  assert.equal(knownLine("flat", undefined, { rule: "public/a?b*.jpg" }), `${flat}. To stop seeing this, add "public/a?b*.jpg" to the rule's "exclude" option (a pattern, whose ? and * match other names too)`);
  assert.equal(knownLine("flat", undefined, { rule: "src/assets/flat.jpg" }), `${flat}. To stop seeing this, add "src/assets/flat.jpg" to the rule's "exclude" option`);
  // a lint run elsewhere shows paths from there, and the option's start at the project's folder
  assert.equal(knownLine("flat", undefined, { rule: "public/flat.jpg", start: "app" }), `${flat}. To stop seeing this, add "public/flat.jpg" to the rule's "exclude" option (its paths start at app)`);
  // a command that was to write the image can't shrink it, and says what it did instead
  const shrink = "slimdeer 0.3.1 can't shrink a flat-color JPEG (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/10)";
  assert.equal(knownLine("flat", 90, { instead: "left as is", writes: true }), `${shrink}; left as is`);
  assert.equal(knownLine("flat", undefined, { writes: true }), shrink);
  assert.equal(knownLine("flat", undefined), flat);

  const fade = (at) => `slimdeer 0.3.1 fails on this PNG's fade to transparent ${at} (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/9)`;
  assert.equal(knownLine("fade", 85, { exclude: "fade.png" }), `${fade("at --target 85")}; at the automatic target it is measured. To stop seeing this, add --exclude fade.png`);
  // the lint's option is "target"
  assert.equal(knownLine("fade", 85, { rule: "public/fade.png" }), `${fade("at target 85")}; at the automatic target it is measured. To stop seeing this, add "public/fade.png" to the rule's "exclude" option`);
  // what to do instead, or what was done, in place of the automatic target
  assert.equal(knownLine("fade", 85, { instead: "without --target, it is reviewed at the lint's" }), `${fade("at --target 85")}; without --target, it is reviewed at the lint's`);
  assert.equal(knownLine("fade", 85, { instead: "left as is", writes: true }), `${fade("at --target 85")}; left as is`);
  assert.equal(knownLine("fade", 85, { option: "target" }), fade("at target 85"));
  assert.equal(knownLine("fade", 85), fade("at --target 85"));
  // a copy aims at a quality, which the automatic target never asks of the PNG itself
  assert.equal(knownLine("fade", 74.6, { format: "webp", exclude: "fade.png" }), `${fade("as WebP at quality 75")}. To stop seeing this, add --exclude fade.png`);
  assert.equal(knownLine("fade", 100, { format: "webp" }), fade("as WebP at quality 100"));
});

test("the lines name the engine that has these bugs: a new one gets both images tried again", () => {
  // the vendored engine's tag, as engine/README.md says it was built
  const { source } = JSON.parse(readFileSync(join(plugin, "engine", "provenance.json"), "utf8"));
  assert.equal(ENGINE, `slimdeer ${source.tag.replace(/^v/, "")}`);
  assert.ok(knownLine("flat", undefined).startsWith(`${ENGINE} `));
});

test("the engine marks the flat-color JPEG's failure, in the engine's own words", () => {
  // no panic: this thread's engine stays usable
  assert.throws(() => compress(flatJpeg()), (error) => error.known === "flat" && error.message === FLAT);
  // a target the search stops above quality 1 at still measures it
  assert.equal(compress(flatJpeg(), 95).outcome, "hit");
});

test("a batch keeps a known bug in its failure's entry, and counts that image as measured", async () => {
  const dir = project({ images: [], files: { "flat.jpg": flatJpeg(), "fade.png": fade() } });
  const cache = join(dir, "cache");
  const [flat, png] = ["flat.jpg", "fade.png"].map((name) => join(dir, name));
  const automatic = await fill({ dir: cache, files: [flat, png] });
  assert.deepEqual([automatic.computed, automatic.failed], [2, 0]);
  assert.deepEqual(read(cache, key(readFileSync(flat))), { skipped: FLAT, failed: true, known: "flat" });
  // at the automatic target the fade is measured: a miss, as the quality floor's retry panics
  assert.equal(read(cache, key(readFileSync(png))).outcome, "miss");
  const explicit = await fill({ dir: cache, target: 85, files: [png] });
  assert.deepEqual([explicit.computed, explicit.failed], [1, 0]);
  // kept for good, so its words don't say it's tried again
  assert.deepEqual(read(cache, key(readFileSync(png), 85)), { skipped: STOPPED, failed: true, known: "fade" });
  // the same on every machine, unlike other failures: where results go, not where failures do
  const [shared, local] = ["shared", "local"].map((name) => join(dir, name));
  await fill({ dir: shared, failures: local, target: 90, files: [png] });
  assert.deepEqual([read(shared, key(readFileSync(png), 90)), read(local, key(readFileSync(png), 90))], [{ skipped: STOPPED, failed: true, known: "fade" }, null]);
});
