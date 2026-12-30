// What the engine must keep: smooth transparency, gradients that need dithering, a lossless file
// where a lossy one is bigger, the color of a flat JPEG, and misses that stay misses.
import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { verifier } from "../bench/engines/verify.js";
import { compress, convert } from "../src/engine.js";
import { animate, board, chunk, flatJpeg } from "./helpers.js";

const { verify, pixels } = verifier();
const clamp = (v) => Math.max(0, Math.min(1, v));
const smooth = (v) => v * v * (3 - 2 * v);

/** A PNG whose pixel at (x, y) is `color(x, y)`, its rows unfiltered, deflated at `level`: RGBA, or RGB without `alpha`. */
function picture(width, height, color, { alpha = true, level = 9 } = {}) {
  const channels = alpha ? 4 : 3;
  const raw = Buffer.alloc((width * channels + 1) * height);
  for (let y = 0, at = 0; y < height; y++) {
    at++;
    for (let x = 0; x < width; x++) for (const value of color(x, y)) raw[at++] = value;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, alpha ? 6 : 2], 8);
  return Buffer.concat([board().subarray(0, 8), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level })), chunk("IEND", Buffer.alloc(0))]);
}

/** A glow in the middle: `color(x, y)` at up to `most` alpha, fading out to nothing. */
function glow(width, height, most, color) {
  return picture(width, height, (x, y) => {
    const a = Math.round(most * smooth(clamp(1 - Math.hypot((2 * x) / width - 1, (2 * y) / height - 1))));
    return a ? [...color(x, y), a] : [0, 0, 0, 0];
  });
}

function checked(input, target) {
  const result = compress(input, target);
  assert.ok(Math.abs(verify(input, result.output) - result.score) <= 0.00051, "the score is the final file's");
  return result;
}

test("a soft white glow keeps a color for every step of its fade", () => {
  // Thousands of near-white colors that differ in alpha. A coarse histogram left 30 to choose from,
  // which drew rings around the glow at quality 71.
  const input = glow(256, 160, 160, (x, y) => [255 - (x & 3), 255 - (y & 3), 255 - ((x + y) & 1)]);
  const { outcome, score, output } = checked(input);
  assert.equal(outcome, "hit");
  assert.ok(score >= 90, `quality ${score}`);
  assert.ok(output.length < 5000, `${output.length} bytes`);
});

test("a translucent gradient reaches an explicit target with a palette, not only without loss", () => {
  const input = glow(320, 200, 204, (x) => [139 + Math.round((90 * x) / 320), 92, 246]);
  const { outcome, score, output } = checked(input, 90);
  assert.equal(outcome, "hit");
  assert.ok(score >= 90);
  assert.ok(output.length < 7000, `${output.length} bytes`);
});

test("the automatic target of flat art counts what dithering adds", () => {
  // Rows of one color each, so the engine starts undithered, and that alone shows bands
  const input = picture(400, 300, (x, y) => {
    const v = y / 299;
    return [Math.round(40 + 160 * v), Math.round(90 + 120 * v + (20 * x) / 399), Math.round(200 + 50 * v)];
  }, { alpha: false });
  const { outcome, score } = checked(input);
  assert.equal(outcome, "hit");
  assert.ok(score >= 87, `quality ${score}`);
});

test("a lossless file wins over a lossy one that is bigger", () => {
  const input = picture(320, 240, (x, y) => {
    const v = y / 239;
    const u = ((x >> 3) << 3) / 319;
    return [Math.round(20 + 60 * v), Math.round(24 + 40 * u * v), Math.round(60 + 70 * u)];
  }, { alpha: false });
  for (const target of [undefined, 80]) {
    const { outcome, output } = checked(input, target);
    assert.equal(outcome, "lossless");
    assert.ok(output.length < 2100, `${output.length} bytes`);
    assert.deepEqual(pixels(output), pixels(input));
  }
});

test("a JPEG of one color keeps it, small or grainy", () => {
  // The score calls a shifted background good, and an exact one costs little
  for (const color of [[120, 113, 108], [236, 72, 153], [17, 24, 39]]) {
    for (const [width, height, grain] of [[1600, 1200, 0], [200, 200, 0], [1600, 1200, 1]]) {
      const input = flatJpeg(width, height, color, grain);
      for (const target of [undefined, 80, 90]) {
        const { outcome, score } = checked(input, target);
        assert.equal(outcome, "hit");
        assert.ok(score > 99, `rgb(${color}), ${width}×${height}, grain ${grain} at ${target}: quality ${score}`);
      }
    }
  }
});

test("a miss stays a miss when keeping every pixel saves under a tenth", () => {
  // Random colors: no palette comes close, and only a few bytes go without loss
  let state = 7;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) >>> 24;
  const input = picture(128, 128, () => [next(), next(), next()], { alpha: false, level: 1 });
  for (const image of [input, animate(input)]) {
    const { outcome, score } = checked(image, 80);
    assert.equal(outcome, "miss");
    assert.ok(score < 80);
  }
});

test("a strip too thin to score keeps every pixel", () => {
  const strip = picture(1, 1080, (x, y) => [79 + Math.round((110 * y) / 1079), 70, 229 - Math.round((60 * y) / 1079)], { alpha: false, level: 1 });
  for (const target of [undefined, 80]) {
    const { outcome, output } = compress(strip, target);
    assert.ok(["lossless", "original"].includes(outcome));
    assert.deepEqual(pixels(output), pixels(strip));
  }
  const copy = convert(strip, "webp", 80);
  assert.equal(copy.score, 100);
  assert.equal(copy.target, 80);
});
