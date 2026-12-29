// Independent external-decoder verification across benchmark corpora using FFmpeg.
// Verifies container validity, dimensions, frame counts, metadata preservation,
// lossless pixel identity and APNG delay integrity outside the WASM modules.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchImages } from "../fetch.js";
import { compress, convert } from "../../src/engine.js";
import { dimensions, kind, pngChunk } from "../../src/images.js";
import { finalBytes } from "../../src/marker.js";
import { extendedImages } from "./extended.js";
import { trialImages } from "./trials.js";

const scratch = mkdtempSync(join(tmpdir(), "slimdeer-ffmpeg-verify-"));

function decode(bytes, ext, width, height, frames, alpha = false) {
  const path = join(scratch, `check.${ext}`);
  writeFileSync(path, bytes);
  const expected = width * height * frames * (alpha ? 1 : 4);
  const raw = execFileSync("ffmpeg", [
    "-nostdin", "-v", "error", "-xerror", "-noautorotate", "-i", path,
    "-map", alpha ? "0:v:1" : "0:v:0", "-fps_mode", "passthrough",
    "-pix_fmt", alpha ? "gray" : "rgba", "-f", "rawvideo", "pipe:1",
  ], { maxBuffer: expected + 65536, timeout: 60000 });
  assert.equal(raw.length, expected, `decoded length mismatch for ${ext}`);
  return raw;
}

function apngDelays(bytes) {
  const delays = [];
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const len = bytes.readUInt32BE(pos);
    const type = bytes.toString("ascii", pos + 4, pos + 8);
    if (type === "fcTL") {
      delays.push([bytes.readUInt16BE(pos + 28), bytes.readUInt16BE(pos + 30)]);
    }
    pos += 12 + len;
  }
  return delays;
}

try {
  const sets = [
    ["extended", extendedImages(), [undefined, 70, 80, 90, 100]],
    ["medium", (await fetchImages()).filter((img) => img.category !== "camera-photo"), [undefined, 80]],
    ["trials", trialImages(), [undefined, 80]],
  ];
  let checked = 0;
  let losslessExact = 0;
  let apngChecked = 0;
  let metadataChecked = 0;

  for (const [label, images, targets] of sets) {
    for (const target of targets) {
      for (const img of images) {
        const input = readFileSync(img.path);
        const type = kind(input);
        const [w, h, f] = dimensions(input, type);
        const res = compress(input, target);
        const final = finalBytes(input, res);
        assert.equal(kind(final), type, img.name);
        assert.deepEqual(dimensions(final, type), [w, h, f], img.name);
        const ext = f > 1 ? "apng" : type === "jpeg" ? "jpg" : "png";
        const decoded = decode(final, ext, w, h, f);
        checked++;
        if (["exact", "lossless", "original"].includes(res.outcome)) {
          const ref = decode(input, ext, w, h, f);
          assert.ok(decoded.equals(ref), `lossless pixel mismatch on ${img.name} @ ${target ?? "auto"}`);
          losslessExact++;
        }
        if (f > 1) {
          assert.deepEqual(apngDelays(final), apngDelays(input), `APNG delays changed on ${img.name}`);
          apngChecked++;
        }
        if (img.name === "photo-p3-exif-1920x1280.jpg") {
          assert.ok(final.includes("ICC_PROFILE"), "Display P3 ICC lost");
          assert.ok(final.includes("Exif\0\0"), "EXIF lost");
          metadataChecked++;
        }
        if (img.name === "edge-interlaced-800x600.png") {
          assert.ok(pngChunk(final, "eXIf"), "PNG eXIf lost");
          assert.ok(final.includes("mxfile"), "PNG draw.io tEXt lost");
          metadataChecked++;
        }
      }
    }
    console.log(`FFmpeg verified ${label}: ${images.length} images × ${targets.length} targets`);
  }

  // Also verify WebP and AVIF conversions on representative extended images.
  const extended = extendedImages();
  for (const name of ["artwork-glass-ui-1024x1024.png", "gradient-sky-1600x900.png", "photo-p3-exif-1920x1280.jpg"]) {
    const img = extended.find((e) => e.name === name);
    const input = readFileSync(img.path);
    const [w, h] = dimensions(input, kind(input));
    const webp = convert(input, "webp", 80);
    const [ow, oh] = name === "photo-p3-exif-1920x1280.jpg" ? [h, w] : [w, h];
    decode(webp.output, "webp", ow, oh, 1);
    checked++;
    if (name === "photo-p3-exif-1920x1280.jpg") {
      assert.ok(Buffer.from(webp.output).includes(Buffer.from("Display P3", "utf16le").swap16()), "WebP P3 ICC lost");
      metadataChecked++;
    }
  }
  const smallPng = extended.find((e) => e.name === "edge-noise-512x512.png");
  const smallInput = readFileSync(smallPng.path);
  const avif = convert(smallInput, "avif", 80);
  decode(avif.output, "avif", 512, 512, 1);
  checked++;

  console.log(JSON.stringify({ checked, losslessExact, apngChecked, metadataChecked }));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
