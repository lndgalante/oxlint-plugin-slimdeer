import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { crc32, deflateRawSync, deflateSync } from "node:zlib";
import { fill } from "../src/batch.js";
import { cacheDir, key, read, reportable, write } from "../src/cache.js";
import { compress, convert } from "../src/engine.js";
import { dimensions, jpegSegments, kind, unsupported } from "../src/images.js";
import { keepMetadata, keepOrientation, losesProfile, mark, marked } from "../src/marker.js";
import { THRESHOLDS } from "../src/options.js";
import { shrink } from "../src/shrink.js";
import { board, checker, cutPhoto, gradient, previousKey, project, tight, withDiagram, withProfile } from "./helpers.js";

const fixture = (path) => readFileSync(new URL(`../example/${path}`, import.meta.url));
const png = fixture("src/assets/crystal-ball.png");
const jpeg = fixture("public/photo.jpg");

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A PNG's chunks before its image data, as [{ type, data }]. */
function header(bytes) {
  const chunks = [];
  for (let pos = 8; pos + 12 <= bytes.length; pos += 12 + bytes.readUInt32BE(pos)) {
    const type = bytes.toString("latin1", pos + 4, pos + 8);
    if (type === "IDAT") break;
    chunks.push({ type, data: bytes.subarray(pos + 8, pos + 8 + bytes.readUInt32BE(pos)) });
  }
  return chunks;
}

/** An eXIf chunk whose first IFD holds a Make tag, then Orientation, in either byte order. */
function exif(orientation, order) {
  const tiff = Buffer.alloc(38);
  const le = order === "II";
  const u16 = (value, at) => (le ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at));
  const u32 = (value, at) => (le ? tiff.writeUInt32LE(value, at) : tiff.writeUInt32BE(value, at));
  tiff.write(order, 0, "latin1");
  u16(42, 2);
  u32(8, 4);
  u16(2, 8);
  // Make: 4 ASCII bytes, held in the entry itself
  u16(0x010f, 10);
  u16(2, 12);
  u32(4, 14);
  tiff.write("Foo\0", 18, "latin1");
  // Orientation: one SHORT; no next IFD
  u16(0x0112, 22);
  u16(3, 24);
  u32(1, 26);
  u16(orientation, 30);
  return chunk("eXIf", tiff);
}

/** The orientation a PNG's eXIf gives it, read without src/marker.js; null without one. */
function orientation(bytes) {
  const tiff = header(bytes).find(({ type }) => type === "eXIf")?.data;
  if (!tiff) return null;
  const le = tiff.toString("latin1", 0, 2) === "II";
  const u16 = (at) => (le ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const ifd = le ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  for (let i = 0; i < u16(ifd); i++) {
    if (u16(ifd + 2 + i * 12) === 0x0112) return u16(ifd + 10 + i * 12);
  }
  return 1;
}

/** `bytes` with chunks added right after IHDR. */
const withChunks = (bytes, ...chunks) => Buffer.concat([bytes.subarray(0, 33), ...chunks, bytes.subarray(33)]);

test("a marked PNG or JPEG is recognized, an unmarked one isn't", () => {
  for (const bytes of [png, jpeg]) {
    assert.equal(marked(bytes), false);
    const withMark = mark(bytes);
    assert.equal(marked(withMark), true);
    assert.equal(kind(withMark), kind(bytes));
    assert.deepEqual(dimensions(withMark, kind(withMark)), dimensions(bytes, kind(bytes)));
  }
});

test("a marked file that changed size since isn't recognized", () => {
  for (const bytes of [png, jpeg]) {
    const withMark = mark(bytes);
    assert.equal(marked(Buffer.concat([withMark, Buffer.from([0])])), false);
  }
});

test("a JPEG's mark goes after its APPn segments", () => {
  assert.equal(jpeg[3], 0xe0, "the fixture starts with JFIF's APP0");
  const withMark = mark(jpeg);
  assert.equal(withMark[3], 0xe0, "APP0 stays right after SOI");
});

test("JPEGs with 0xFF fill bytes before markers are read, marked and shrunk", async () => {
  const app0End = 4 + jpeg.readUInt16BE(4);
  let appnEnd = 2;
  while (jpeg[appnEnd] === 0xff && jpeg[appnEnd + 1] >= 0xe0 && jpeg[appnEnd + 1] <= 0xef) appnEnd += 2 + jpeg.readUInt16BE(appnEnd + 2);
  const oneFill = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff]), jpeg.subarray(2)]);
  const manyFills = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xff, 0xff]), jpeg.subarray(2, app0End), Buffer.from([0xff, 0xff]), jpeg.subarray(app0End)]);
  const expected = dimensions(jpeg, "jpeg");
  for (const bytes of [oneFill, manyFills]) {
    assert.deepEqual(dimensions(bytes, "jpeg"), expected);
    assert.equal(unsupported(bytes), null);
    const withMark = mark(bytes);
    assert.equal(marked(withMark), true);
    assert.deepEqual(dimensions(withMark, "jpeg"), expected);
  }
  // APPn segments stay before COM even when 0xFF fill bytes precede them
  const markedOne = mark(oneFill);
  assert.equal(markedOne[4], 0xe0, "APP0 stays right after SOI and its fill byte");
  assert.equal(markedOne[appnEnd + 1], 0xff);
  assert.equal(markedOne[appnEnd + 2], 0xfe, "COM goes right after the APPn segments");
  const markedMany = mark(manyFills);
  assert.equal(markedMany[appnEnd + 5], 0xff);
  assert.equal(markedMany[appnEnd + 6], 0xfe, "COM still goes after APPn segments with fills between them");

  const dir = project({ images: [], files: { "filled.jpg": manyFills } });
  const file = join(dir, "filled.jpg");
  await fill({ dir: cacheDir(dir), files: [file] });
  const entry = read(cacheDir(dir), key(manyFills));
  assert.equal(entry.skipped, undefined);
  assert.ok(entry.compressed < manyFills.length);
  shrink(file, file);
  const written = readFileSync(file);
  assert.equal(marked(written), true);
  assert.equal(entry.compressed, written.length);
});

test("standalone JPEG markers before SOF don't derail header or mark scanning", () => {
  const app0End = 4 + jpeg.readUInt16BE(4);
  const withTem = Buffer.concat([jpeg.subarray(0, app0End), Buffer.from([0xff, 0x01]), jpeg.subarray(app0End)]);
  assert.deepEqual(dimensions(withTem, "jpeg"), dimensions(jpeg, "jpeg"));
  const markedBytes = mark(withTem);
  assert.equal(marked(markedBytes), true);
  // a COM mark placed after a standalone marker is still found
  const com = Buffer.from(`slimdeer ${withTem.length}`, "latin1");
  const segment = Buffer.alloc(4 + com.length);
  segment.writeUInt16BE(0xfffe, 0);
  segment.writeUInt16BE(2 + com.length, 2);
  com.copy(segment, 4);
  const afterTem = Buffer.concat([withTem.subarray(0, app0End + 2), segment, withTem.subarray(app0End + 2)]);
  assert.equal(marked(afterTem), true);
});

test("a PNG turned by EXIF stays turned when shrunk, at the size the lint measured", async () => {
  // macOS sips writes a rotated photo this way; slimdeer itself drops eXIf
  const bytes = withChunks(png, exif(6, "MM"));
  const dir = project({ images: [], files: { "turned.png": bytes } });
  const file = join(dir, "turned.png");
  await fill({ dir: cacheDir(dir), files: [file] });
  shrink(file, file);
  const written = readFileSync(file);
  assert.equal(orientation(written), 6);
  assert.equal(marked(written), true);
  assert.equal(read(cacheDir(dir), key(bytes)).compressed, written.length);
});

test("an EXIF orientation is read in either byte order and carried over once", () => {
  // `png` stands in for slimdeer's output, which has no eXIf
  for (const order of ["MM", "II"]) {
    for (const value of [3, 6, 8]) {
      const output = keepOrientation(withChunks(png, exif(value, order)), png);
      assert.equal(orientation(output), value);
      assert.equal(header(output).filter(({ type }) => type === "eXIf").length, 1);
      assert.equal(keepOrientation(withChunks(png, exif(value, order)), output), output, "an output with eXIf keeps its own");
    }
  }
  assert.equal(header(keepOrientation(withChunks(png, exif(6, "MM")), png))[0].type, "IHDR");
});

test("output for an image EXIF doesn't turn, or that isn't a PNG starting with IHDR, comes back as is", () => {
  const iend = png.length - 12;
  const late = Buffer.concat([png.subarray(0, iend), exif(6, "MM"), png.subarray(iend)]);
  const notFirst = Buffer.concat([png.subarray(0, 8), chunk("tEXt", Buffer.from("a\0b")), png.subarray(8)]);
  // browsers ignore an eXIf after the image data, so it doesn't count
  for (const input of [png, withChunks(png, exif(1, "MM")), withChunks(png, exif(9, "II")), late, jpeg]) assert.equal(keepOrientation(input, png), png);
  for (const output of [jpeg, notFirst]) assert.equal(keepOrientation(withChunks(png, exif(6, "MM")), output), output);
});

/** Big-endian 32-bit `values`, as PNG chunks hold numbers. */
const u32 = (...values) => Buffer.concat(values.map((value) => Buffer.from([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255])));
// what an sRGB image says of its colors and pixel density: the engine drops each of these
const SRGB = chunk("sRGB", Buffer.from([0]));
const GAMA = chunk("gAMA", u32(45455));
const CHRM = chunk("cHRM", u32(31270, 32900, 64000, 33000, 30000, 60000, 15000, 6000));
const PHYS = chunk("pHYs", Buffer.concat([u32(2835, 2835), Buffer.from([1])]));

/** The data of each `type` chunk of a PNG before its image data. */
const chunksOf = (bytes, type) => header(bytes).filter((each) => each.type === type).map(({ data }) => Buffer.from(data));

test("a PNG's sRGB, gAMA, cHRM and pHYs come through a shrink byte for byte, at the size the lint measured", async () => {
  const bytes = withChunks(gradient(256), SRGB, GAMA, CHRM, PHYS);
  const dir = project({ images: [], files: { "srgb.png": bytes } });
  const file = join(dir, "srgb.png");
  await fill({ dir: cacheDir(dir), files: [file] });
  shrink(file, file);
  const written = readFileSync(file);
  assert.equal(marked(written), true);
  for (const type of ["sRGB", "gAMA", "cHRM", "pHYs"]) assert.deepEqual(chunksOf(written, type), chunksOf(bytes, type), type);
  // before a palette, as PNG wants color chunks
  const types = header(written).map(({ type }) => type);
  if (types.includes("PLTE")) assert.ok(types.indexOf("cHRM") < types.indexOf("PLTE"));
  assert.equal(read(cacheDir(dir), key(bytes)).compressed, written.length);
});

test("sRGB stays out of a PNG whose color profile the engine kept, and a chunk it kept isn't doubled", () => {
  const plain = gradient(16);
  const profile = chunk("iCCP", Buffer.concat([Buffer.from("icc\0\0", "latin1"), deflateSync(Buffer.alloc(16))]));
  const gamma = chunk("gAMA", u32(100000));
  // as the engine leaves them: the profile, and a gamma that isn't sRGB's
  const output = withChunks(plain, profile, gamma);
  const kept = keepMetadata(withChunks(plain, profile, SRGB, gamma, PHYS), output);
  assert.deepEqual(header(kept).map(({ type }) => type), ["IHDR", "pHYs", "iCCP", "gAMA"]);
  // a chunk of the wrong size isn't one, nor is anything after the image data
  const iend = plain.length - 12;
  const odd = Buffer.concat([withChunks(plain, chunk("sRGB", Buffer.from([0, 0]))).subarray(0, iend + 14), PHYS, plain.subarray(iend)]);
  assert.deepEqual(header(keepMetadata(odd, plain)).map(({ type }) => type), ["IHDR"]);
  // nor for an output of another kind
  assert.equal(keepMetadata(withChunks(plain, SRGB), jpeg), jpeg);
});

const text = (value, type = "tEXt") => chunk(type, Buffer.from(value, "latin1"));
const XML = encodeURIComponent('<mxfile><diagram name="Page-1"/></mxfile>');
const DRAWIO = text(`mxfile\0${XML}`);
const EXCALIDRAW = text('application/vnd.excalidraw+json\0{"type":"excalidraw","elements":[]}');
/** `bytes` with chunks added right before IEND, after the image data. */
const withLate = (bytes, ...chunks) => Buffer.concat([bytes.subarray(0, bytes.length - 12), ...chunks, bytes.subarray(bytes.length - 12)]);
/** A PNG's text chunks before its image data, whole. */
const texts = (bytes) => header(bytes).filter(({ type }) => /^(?:tEXt|zTXt|iTXt)$/.test(type)).map(({ type, data }) => chunk(type, Buffer.from(data)));

test("the diagram draw.io or Excalidraw keeps in a PNG comes through a shrink, where each reads it, at the size the lint measured", async () => {
  const comment = text("Comment\0made by hand");
  // older draw.io files hold a raw deflate stream, which zTXt doesn't allow: the bytes stay as they are
  const compressed = chunk("zTXt", Buffer.concat([Buffer.from("mxGraphModel\0\0", "latin1"), deflateRawSync(XML)]));
  const samples = [
    ["drawio.png", DRAWIO, withChunks(board(), SRGB, comment, DRAWIO)],
    ["compressed.png", compressed, withChunks(board(1), compressed, PHYS)],
    // Excalidraw writes its own after the image data
    ["excalidraw.png", EXCALIDRAW, withLate(withChunks(board(2), comment), EXCALIDRAW)],
  ];
  const dir = project({ images: [], files: Object.fromEntries(samples.map(([name, , bytes]) => [name, bytes])) });
  await fill({ dir: cacheDir(dir), files: samples.map(([name]) => join(dir, name)) });
  for (const [name, diagram, bytes] of samples) {
    const file = join(dir, name);
    shrink(file, file);
    const written = readFileSync(file);
    const [first, second, ...rest] = texts(written);
    // draw.io stops at the image data, and Excalidraw takes the file's first tEXt chunk for its own: the mark goes after
    assert.deepEqual(first, diagram, name);
    assert.match(second.toString("latin1"), /tEXtSoftware\0/, name);
    assert.deepEqual(rest, [], name);
    assert.equal(marked(written), true, name);
    assert.equal(read(cacheDir(dir), key(bytes)).compressed, written.length, name);
    // and the picture is the engine's, byte for byte
    const { output } = compress(bytes);
    assert.deepEqual(written.subarray(33 - output.length), Buffer.from(output.subarray(33)), name);
  }
});

test("diagrams keep their order, and other text, or a diagram cut short, stays out", () => {
  const plain = gradient(16);
  const international = text("mxfile\0\0\0\0\0<mxfile/>", "iTXt");
  assert.deepEqual(texts(keepMetadata(withLate(withChunks(plain, DRAWIO, international), EXCALIDRAW), plain)), [DRAWIO, international, EXCALIDRAW]);
  const other = withChunks(plain, text("mxfiles\0a"), text("mxfile"), text("Comment\0mxfile\0a"), chunk("teXt", Buffer.from("mxfile\0a")));
  assert.equal(keepMetadata(other, plain), plain);
  const whole = withLate(plain, EXCALIDRAW);
  assert.equal(keepMetadata(whole.subarray(0, whole.length - 20), plain), plain);
  assert.equal(keepMetadata(withChunks(plain, DRAWIO), jpeg), jpeg);
});

test("a PNG that is nearly all diagram isn't flagged, and is left as it is where a shrink saves nothing", async () => {
  // the engine's file is a small part of either image, and most of the rest is the diagram, which stays
  const files = { "little.png": withDiagram(tight(), 50_000), "nothing.png": withDiagram(checker(), 50_000) };
  const dir = project({ images: [], files });
  await fill({ dir: cacheDir(dir), files: Object.keys(files).map((name) => join(dir, name)) });
  for (const [name, bytes] of Object.entries(files)) {
    const entry = read(cacheDir(dir), key(bytes));
    assert.ok(entry.compressed > 50_000, `${name}: ${entry.compressed}`);
    assert.equal(reportable(entry, THRESHOLDS), false, name);
  }
  const file = join(dir, "nothing.png");
  assert.equal(shrink(file, file).text, "slimdeer can't make it smaller; left as is");
  assert.deepEqual(readFileSync(file), files["nothing.png"]);
});

/** A JPEG APP1 segment of Exif data saying `value` pixels a unit both ways, in Exif's `unit` (2 inch, 3 centimeter), in byte `order`. */
function exifResolution(value, unit, order) {
  const tiff = Buffer.alloc(66);
  const le = order === "II";
  const u16 = (number, at) => (le ? tiff.writeUInt16LE(number, at) : tiff.writeUInt16BE(number, at));
  const u32at = (number, at) => (le ? tiff.writeUInt32LE(number, at) : tiff.writeUInt32BE(number, at));
  tiff.write(order, 0, "latin1");
  u16(42, 2);
  u32at(8, 4);
  u16(3, 8);
  // XResolution and YResolution: RATIONALs at 50 and 58; ResolutionUnit: a SHORT; no next IFD
  for (const [i, [tag, type, at]] of [[0x011a, 5, 50], [0x011b, 5, 58], [0x0128, 3, unit]].entries()) {
    u16(tag, 10 + i * 12);
    u16(type, 12 + i * 12);
    u32at(1, 14 + i * 12);
    if (type === 5) u32at(at, 18 + i * 12);
    else u16(at, 18 + i * 12);
  }
  for (const at of [50, 58]) {
    u32at(value * 10, at);
    u32at(10, at + 4);
  }
  const data = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  return Buffer.concat([Buffer.from([0xff, 0xe1, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
}

test("a JPEG keeps its pixel density, from JFIF or else Exif, in the engine's JFIF segment, at the same size", () => {
  // the unit and densities of a JFIF segment right after SOI, as photo.jpg and the engine's output have it
  const density = (bytes) => {
    assert.equal(Buffer.from(bytes.subarray(6, 11)).toString("latin1"), "JFIF\0");
    return [bytes[13], (bytes[14] << 8) | bytes[15], (bytes[16] << 8) | bytes[17]];
  };
  const output = Buffer.from(compress(jpeg, 70).output);
  assert.deepEqual(density(output), [0, 1, 1]);
  const dpi = Buffer.from(jpeg);
  dpi.set([1, 0, 72, 0, 72], 13);
  const kept = keepMetadata(dpi, output);
  assert.deepEqual(density(kept), [1, 72, 72]);
  assert.equal(kept.length, output.length);
  // a JFIF segment that says nothing, only square pixels as photo.jpg's: Exif's resolution, in either byte order
  assert.deepEqual(density(jpeg), [0, 72, 72]);
  for (const order of ["MM", "II"]) {
    const exif = Buffer.concat([jpeg.subarray(0, 20), exifResolution(300, 3, order), jpeg.subarray(20)]);
    assert.deepEqual(density(keepMetadata(exif, output)), [2, 300, 300], order);
  }
  assert.deepEqual(keepMetadata(jpeg, output), output);
});

test("a JPEG keeps a wide-gamut color profile with sRGB in its name, at the size the lint measured", async () => {
  const profile = (bytes) => [...jpegSegments(bytes)].filter(({ marker }) => marker === 0xe2).map(({ data }) => Buffer.from(data));
  const canvas = withProfile(jpeg, "Display P3 Gamut with sRGB Transfer");
  const shrunk = compress(canvas, 70).output;
  assert.equal(profile(shrunk).length, 0, "the engine drops it");
  const kept = keepMetadata(canvas, shrunk);
  assert.deepEqual(profile(kept), profile(canvas));
  assert.equal(keepMetadata(canvas, kept).length, kept.length, "it is added once");
  // JFIF stays first, and the mark goes after them
  assert.equal(kept[3], 0xe0);
  assert.equal(marked(mark(kept)), true);
  assert.deepEqual(profile(mark(kept)), profile(canvas));
  const dir = project({ images: [], files: { "canvas.jpg": canvas } });
  const file = join(dir, "canvas.jpg");
  // as 0.7.0 left it, without the profile
  write(cacheDir(dir), previousKey(canvas, 70), { original: canvas.length, compressed: shrunk.length, outcome: "hit", score: 70 });
  assert.equal((await fill({ dir: cacheDir(dir), target: 70, files: [file] })).computed, 1);
  assert.equal(read(cacheDir(dir), key(canvas, 70)).compressed, mark(kept).length);
  // sRGB's own is still left out, as browsers assume it
  const srgb = withProfile(jpeg, "sRGB IEC61966-2.1", { red: 0.436, green: 0.385 });
  assert.equal(losesProfile(srgb), false);
  assert.equal(keepMetadata(srgb, shrunk).length, shrunk.length);
  // but not one with sRGB's colors and another curve: linear light (no number), or a plain gamma of 1.8
  const linear = Buffer.from("curv\0\0\0\0\0\0\0\0", "latin1");
  const gamma = Buffer.from("curv\0\0\0\0\0\0\0\x01\x01\xcd", "latin1");
  // the same as a formula, as macOS writes its linear sRGB, and sRGB's own formula
  const plain = Buffer.from("para\0\0\0\0\0\0\0\0\0\x01\0\0", "latin1");
  const formula = Buffer.concat([Buffer.from("para\0\0\0\0\0\x03\0\0", "latin1"), Buffer.alloc(20)]);
  const table = Buffer.concat([Buffer.from("curv\0\0\0\0\0\0\x04\0", "latin1"), Buffer.alloc(2048)]);
  const curved = (curve) => losesProfile(withProfile(jpeg, "Linear sRGB", { red: 0.436, green: 0.385, curve }));
  assert.deepEqual([linear, gamma, plain, table, formula].map(curved), [true, true, true, false, false]);
  // the engine keeps one with another name
  assert.equal(losesProfile(withProfile(jpeg, "Display P3")), false);
});

test("a grayscale PNG with a color profile is left alone, as slimdeer's output can look darker", () => {
  const image = (colorType, ...chunks) => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(16, 0);
    ihdr.writeUInt32BE(16, 4);
    ihdr.set([8, colorType], 8);
    const pixels = Buffer.alloc((16 * { 0: 1, 4: 2, 6: 4 }[colorType] + 1) * 16);
    return Buffer.concat([png.subarray(0, 8), chunk("IHDR", ihdr), ...chunks, chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
  };
  const profile = chunk("iCCP", Buffer.concat([Buffer.from("Gray\0\0", "latin1"), deflateSync(Buffer.alloc(128))]));
  const why = "a grayscale PNG with a color profile (slimdeer's output can look darker)";
  assert.equal(unsupported(image(0, profile)), why);
  assert.equal(unsupported(image(4, profile)), why, "gray with alpha");
  assert.equal(unsupported(image(0)), null, "gray without a profile");
  assert.equal(unsupported(image(6, profile)), null, "color with a profile");
  const dir = project({ images: [], files: { "gray.png": image(0, profile) } });
  const file = join(dir, "gray.png");
  assert.throws(() => shrink(file, file), { message: why });
  assert.deepEqual(readFileSync(file), image(0, profile));
});

test("a CMYK JPEG is left alone before starting the engine, and cached as skipped", async () => {
  const cmyk = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x14, 0x08, 0x00, 0x10, 0x00, 0x10, 0x04, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 4, 0x11, 0, 0xff, 0xda, 0x00, 0x02]),
    Buffer.alloc(5000),
    Buffer.from([0xff, 0xd9]),
  ]);
  const why = "a CMYK JPEG (convert it to RGB)";
  assert.equal(unsupported(cmyk), why);
  const dir = project({ images: [], files: { "cmyk.jpg": cmyk } });
  const file = join(dir, "cmyk.jpg");
  assert.throws(() => shrink(file, file), { message: why });
  assert.deepEqual(readFileSync(file), cmyk);
  const result = await fill({ dir: cacheDir(dir), files: [file] });
  assert.equal(result.skipped, 1);
  assert.equal(result.failed, 0);
  assert.deepEqual(read(cacheDir(dir), key(cmyk)), { original: cmyk.length, skipped: why });
});

test("a JPEG cut short is turned down, not shrunk with the missing part gray, but one without its end marker alone is shrunk", () => {
  const whole = compress(jpeg, 70);
  // the end marker missing, or half of it
  for (const cut of [2, 1]) assert.deepEqual(compress(jpeg.subarray(0, -cut), 70), whole, `${cut} bytes missing`);
  // or padding in its place
  assert.deepEqual(compress(Buffer.concat([jpeg.subarray(0, -2), Buffer.alloc(5, 0xff)]), 70), whole);
  // other data may follow the end marker
  assert.deepEqual(compress(Buffer.concat([jpeg, Buffer.alloc(100)]), 70), whole);
  for (const share of [0.3, 0.99]) {
    assert.throws(() => compress(cutPhoto(share), 70), { message: "a damaged JPEG (cut short, so part of the picture is missing)", refused: true });
  }
  // and one too small to shrink at the target asked for, or asked only as a copy
  const small = compress(jpeg, 30).output;
  const part = small.subarray(0, Math.floor(small.length * 0.6));
  assert.equal(compress(small.subarray(0, -2), 90).outcome, "original");
  assert.throws(() => compress(part, 90), { message: /cut short/, refused: true });
  assert.throws(() => convert(part, "webp", 80), { message: /cut short/, refused: true });
  // or with so little left that no JPEG of it is smaller
  for (const share of [0.005, 0.01, 0.02]) {
    assert.throws(() => compress(cutPhoto(share)), { message: /cut short/, refused: true }, `${share}`);
    assert.throws(() => convert(cutPhoto(share), "webp", 80), { message: /cut short/, refused: true }, `${share}`);
  }
  assert.equal(convert(small.subarray(0, -2), "webp", 60).outcome, "hit");
  const dir = project({ images: [], files: { "half.jpg": cutPhoto() } });
  const file = join(dir, "half.jpg");
  assert.throws(() => shrink(file, file, 70), /^Error: a damaged JPEG/);
  assert.deepEqual(readFileSync(file), cutPhoto());
});

test("anything else comes back unmarked, and nothing throws on junk", () => {
  const junk = [
    Buffer.alloc(0),
    Buffer.from("GIF89a"),
    png.subarray(0, 30),
    jpeg.subarray(0, 5),
    Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, 0]),
    Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, 1, 0xff, 0xc0, 0, 11, 8, 0, 10, 0, 10, 1]),
    Buffer.from([0xff, 0xd8, 0xff, 0xff, 0xff]),
    Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xff, 0xc0, 0, 11, 8, 0, 10, 0, 10, 1]),
    Buffer.from([0xff, 0xd8, 0xff, 0xd9, 0xff, 0xc0, 0, 11, 8, 0, 10, 0, 10, 1]),
    Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 10]),
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 1]),
  ];
  const badExif = [Buffer.alloc(0), Buffer.from("MM\0*"), Buffer.from("MM\0*\xff\xff\xff\xff\0\0", "latin1"), Buffer.from("XX\0*\0\0\0\x08\0\x01", "latin1")];
  for (const bytes of junk) {
    assert.doesNotThrow(() => marked(bytes));
    assert.equal(marked(bytes), false);
    assert.doesNotThrow(() => unsupported(bytes));
    assert.doesNotThrow(() => mark(bytes));
    assert.doesNotThrow(() => keepOrientation(withChunks(png, exif(6, "MM")), bytes));
  }
  for (const bytes of junk.slice(4)) assert.equal(unsupported(bytes), "unreadable header");
  // the image itself damaged, as a download cut short or a bad copy leaves it: what the decoder stops on
  const idat = png.indexOf("IDAT") - 4;
  const flipped = Buffer.from(png);
  flipped[idat + 9] ^= 1;
  assert.equal(unsupported(png.subarray(0, idat + 20)), "a damaged PNG (cut short in its IDAT chunk)");
  assert.equal(unsupported(flipped), "a damaged PNG (its IDAT chunk fails its checksum)");
  // and what it reads past: another chunk's checksum, or a file that ends after its image data
  const text = chunk("tEXt", Buffer.from("a\0b"));
  text.writeUInt32BE(0, text.length - 4);
  assert.equal(unsupported(withChunks(png, text)), null);
  assert.equal(unsupported(png.subarray(0, png.length - 12)), null);
  for (const data of badExif) assert.equal(keepOrientation(withChunks(png, chunk("eXIf", data)), png), png);
  assert.equal(mark(Buffer.from("GIF89a")).toString(), "GIF89a");
});

test("a JPEG whose colors are in separate scans, which the engine garbles, is turned down, but not other ones", () => {
  // the headers alone, which is all that tells: a frame of three colors, then a scan of `colors` of them
  const headers = (frame, down, colors) => {
    const sizes = [1, 0x20 | down, 0, 2, 0x11, 1, 3, 0x11, 1];
    const scan = Array.from({ length: colors }, (_, i) => [i + 1, 0]).flat();
    return Buffer.from([0xff, 0xd8, 0xff, frame, 0, 17, 8, 0, 64, 0, 64, 3, ...sizes, 0xff, 0xff, 0xda, 0, 6 + 2 * colors, colors, ...scan, 0, 63, 0, 0, 0xff, 0xd9]);
  };
  const why = "a JPEG with its colors in separate scans, which slimdeer misreads (save it again as a progressive JPEG)";
  assert.equal(unsupported(headers(0xc0, 2, 1)), why);
  assert.equal(unsupported(headers(0xc1, 2, 2)), why);
  // one scan for all, full height, and progressive, which always has separate scans
  for (const fine of [headers(0xc0, 2, 3), headers(0xc0, 1, 1), headers(0xc2, 2, 1)]) assert.equal(unsupported(fine), null);
});

test("a JPEG with finer colors than brightness, which the engine garbles, is turned down, but not other samplings", () => {
  const frame = (...sampling) => Buffer.from([0xff, 0xd8, 0xff, 0xc2, 0, 17, 8, 0, 64, 0, 64, 3, ...sampling.flatMap((size, i) => [i + 1, size, Number(i > 0)]), 0xff, 0xd9]);
  const why = "a JPEG with finer colors than brightness, which slimdeer misreads (save it again as 4:2:0 or 4:4:4)";
  for (const odd of [[0x11, 0x22, 0x22], [0x12, 0x21, 0x11], [0x11, 0x11, 0x21]]) assert.equal(unsupported(frame(...odd)), why);
  for (const usual of [[0x11, 0x11, 0x11], [0x22, 0x11, 0x11], [0x21, 0x11, 0x11], [0x12, 0x11, 0x11], [0x41, 0x11, 0x11], [0x22, 0x22, 0x22], [0x11, 0x12, 0x12]]) assert.equal(unsupported(frame(...usual)), null);
});
