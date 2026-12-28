// Optional release check. Decode the actual containers with an implementation
// outside the two WASM modules, including both image items in a transparent AVIF.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { compress, convert } from "../src/engine.js";
import { dimensions, kind } from "../src/images.js";
import { animate, board, fade, gradient, plugin } from "../test/helpers.js";

const scratch = mkdtempSync(join(tmpdir(), "slimdeer-interoperability-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// A seekable file lets the demuxer read AVIF items in either order.
function decode(bytes, ext, source, alpha = false) {
  const [width, height, frames] = dimensions(source, kind(source));
  const path = join(scratch, "decode." + ext);
  writeFileSync(path, bytes);
  const expected = width * height * frames * (alpha ? 1 : 4);
  const data = execFileSync("ffmpeg", [
    "-nostdin", "-v", "error", "-xerror", "-noautorotate", "-i", path,
    "-map", alpha ? "0:v:1" : "0:v:0", "-fps_mode", "passthrough",
    "-pix_fmt", alpha ? "gray" : "rgba", "-f", "rawvideo", "pipe:1",
  ], { maxBuffer: expected + 65536, timeout: 30000 });
  assert.equal(data.length, expected, "wrong number of decoded samples");
  return data;
}

function meanError(a, b) {
  assert.equal(a.length, b.length);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff += Math.abs(a[i] - b[i]);
  return diff / a.length;
}

const ball = readFileSync(join(plugin, "example/src/assets/crystal-ball.png"));
const alpha = (rgba) => rgba.filter((_, i) => i % 4 === 3);

for (const [name, source, ext] of [
  ["palette", board(), "png"],
  ["transparent gradient", fade(), "png"],
  ["two frames", animate(board()), "apng"],
]) {
  test("FFmpeg decodes every pixel of the lossless " + name, () => {
    const { output, score } = compress(source, 100);
    assert.equal(score, 100);
    assert.ok(output.length < source.length);
    assert.ok(decode(output, ext, source).equals(decode(source, ext, source)));
  });
}

test("FFmpeg decodes the JPEG at its original resolution", () => {
  const photo = readFileSync(join(plugin, "example/public/photo.jpg"));
  const { output, outcome } = compress(photo, 80);
  assert.equal(outcome, "hit");
  assert.ok(output.length < photo.length);
  assert.ok(meanError(decode(output, "jpg", photo), decode(photo, "jpg", photo)) < 10);
});

test("FFmpeg decodes a lossless WebP and the exact alpha of a lossy WebP", () => {
  const ramp = fade();
  const exact = convert(ramp, "webp", 100);
  assert.equal(exact.mode, "lossless");
  assert.ok(decode(exact.output, "webp", ramp).equals(decode(ramp, "png", ramp)));
  const lossy = convert(ball, "webp", 85.851);
  assert.equal(lossy.mode, "lossy");
  assert.ok(alpha(decode(lossy.output, "webp", ball)).equals(alpha(decode(ball, "png", ball))));
});

test("FFmpeg decodes AVIF color and its separate, lossy alpha plane", () => {
  const opaque = gradient(32);
  const { output } = convert(opaque, "avif", 80);
  assert.ok(meanError(decode(output, "avif", opaque), decode(opaque, "png", opaque)) < 10);
  const transparent = convert(ball, "avif", 80);
  assert.equal(transparent.outcome, "hit");
  decode(transparent.output, "avif", ball);
  const mask = decode(transparent.output, "avif", ball, true);
  assert.ok(meanError(mask, alpha(decode(ball, "png", ball))) < 1);
});
