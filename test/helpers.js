// Small projects in temporary directories, and the tools run on them.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";

// the tests' own lints mustn't write into the job summary of the CI run testing them
delete process.env.GITHUB_STEP_SUMMARY;
delete process.env.GITHUB_WORKSPACE;
// run by Vite+ (`vp exec`), they would print `vp exec` commands, and the expectations say npx
delete process.env.VP_USER_AGENT;

/** Check the selection guard before comparing the command's visible filenames and options. */
export function visibleCommand(line) {
  const guard = / --reviewed (?:[a-f0-9]{64}-)?[a-f0-9]{32}(?:\.(?:[a-f0-9]{64}-)?[a-f0-9]{32})* /;
  assert.match(line, guard);
  return line.replace(guard, " ");
}

export const plugin = fileURLToPath(new URL("..", import.meta.url));

// Cache keys written by the previous wasm-bindgen engine.
export function previousKey(bytes, target, version = 4) {
  return createHash("sha256").update(bytes).update(`\0ad2351d25459d45c\0${target ?? "auto70"}\0${version}`).digest("hex");
}
const example = join(plugin, "example");
const dirs = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

/**
 * A project with the rule set up with `options`, for oxlint and ESLint, and `files` written into
 * it: a copy of example/, or with `images`, just those of its images (the first miss measures every
 * image in a project).
 */
export function project({ files = {}, options = {}, images } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "slimdeer-"));
  dirs.push(dir);
  if (images) {
    writeFileSync(join(dir, "package.json"), "{}");
    for (const image of images) {
      mkdirSync(dirname(join(dir, image)), { recursive: true });
      cpSync(join(example, image), join(dir, image));
    }
  } else {
    cpSync(example, dir, { recursive: true, filter: (path) => !path.includes("node_modules") });
  }
  const index = join(plugin, "src", "index.js");
  const oxlintrc = { jsPlugins: [index], rules: { "slimdeer/compressible-image": ["warn", options] } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(oxlintrc));
  const eslintConfig = `import slimdeer from ${JSON.stringify(pathToFileURL(index).href)};
export default [{
  files: ["**/*.{js,jsx}"],
  languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } },
  plugins: { slimdeer },
  rules: { "slimdeer/compressible-image": ["warn", ${JSON.stringify(options)}] },
}];
`;
  writeFileSync(join(dir, "eslint.config.js"), eslintConfig);
  for (const [path, contents] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), contents);
  }
  return dir;
}

/** oxlint's run in `dir`: the rule's diagnostics, and what it printed on stderr. */
export function oxlint(dir, ...args) {
  const run = spawnSync(process.execPath, [join(plugin, "node_modules", "oxlint", "bin", "oxlint"), "--format", "json", ...args], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  return { found: JSON.parse(run.stdout).diagnostics.filter((d) => d.code.includes("compressible-image")), stderr: run.stderr };
}

/** oxlint's run in `dir` in a format people read (the summary is left out of machine formats): its stderr. */
export function oxlintSummary(dir, ...args) {
  const run = spawnSync(process.execPath, [join(plugin, "node_modules", "oxlint", "bin", "oxlint"), "--format", "unix", ...args], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  return run.stderr;
}

/** The images a run of the command says it handled, in order (without its [3/5] counters, or the lines that say how to put one back). */
export const handled = (stdout) => stdout.trim().split("\n").filter((line) => !line.startsWith("slimdeer: ")).map((line) => line.replace(/^\[\d+\/\d+\] /, "").split(":")[0]);

/** ESLint's run in `dir`, in the same shape as oxlint(). */
export function eslint(dir, ...args) {
  const run = spawnSync(process.execPath, [join(plugin, "node_modules", "eslint", "bin", "eslint.js"), "--format", "json", ...args], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.equal(run.status, 0, run.stderr || run.stdout);
  const found = JSON.parse(run.stdout).flatMap((file) => file.messages).filter((m) => m.ruleId === "slimdeer/compressible-image");
  return { found, stderr: run.stderr };
}

/** ESLint's run in `dir` in a format people read (the summary is left out of machine formats): its stderr. */
export function eslintSummary(dir, ...args) {
  const run = spawnSync(process.execPath, [join(plugin, "node_modules", "eslint", "bin", "eslint.js"), ...args], { cwd: dir, encoding: "utf8", timeout: 300_000 });
  assert.ok(run.status === 0 || run.status === 1, run.stderr || run.stdout);
  return run.stderr;
}

/** The command's run in `cwd`. */
export function slimdeer(cwd, ...args) {
  return spawnSync(process.execPath, [join(plugin, "bin", "slimdeer.js"), ...args], { cwd, encoding: "utf8", timeout: 300_000 });
}

// V8's cap on WebAssembly memory holds for every thread, but Node starts no worker with that flag:
// its workers are started with none
const UNFLAGGED = `data:text/javascript,${encodeURIComponent("process.execArgv.length = 0;")}`;

/**
 * node run in `cwd` on `script` with `args`, its engines short of memory: 600 pages of 64 KiB, which
 * example/public/hero.png's search does not fit in, so the engine stops on it ("unreachable") as it
 * would on a small machine.
 */
export function starved(cwd, script, ...args) {
  return spawnSync(process.execPath, ["--wasm-max-mem-pages=600", "--import", UNFLAGGED, script, ...args], { cwd, encoding: "utf8", timeout: 300_000 });
}

/**
 * A 64 × 64 PNG whose image data isn't deflated, though its checksum holds, big enough to be measured
 * (12 kB): only slimdeer's decoder finds that it can't read it.
 */
export function broken() {
  return Buffer.concat([board().subarray(0, 33), chunk("IDAT", Buffer.alloc(12000, "not deflated ")), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * example/public/photo.jpg cut short after `share` of its bytes, as a stopped download leaves it: slimdeer
 * would fill the rest with gray.
 */
export function cutPhoto(share = 0.5) {
  const photo = readFileSync(join(example, "public/photo.jpg"));
  return photo.subarray(0, Math.floor(photo.length * share));
}

/**
 * The JPEG `bytes` with a color profile called `name`, in two segments, the second part first: of
 * Display P3's red and green unless `red` and `green` say another X for each, and of `curve` when given.
 */
export function withProfile(bytes, name, { red = 0.515, green = 0.292, curve } = {}) {
  const color = (x) => {
    const data = Buffer.alloc(20);
    data.write("XYZ ", 0, "latin1");
    data.writeInt32BE(Math.round(x * 65536), 8);
    return data;
  };
  const tags = { desc: Buffer.concat([Buffer.from("mluc"), Buffer.from(name, "utf16le").swap16()]), rXYZ: color(red), gXYZ: color(green), ...(curve && { rTRC: curve }) };
  const count = Object.keys(tags).length;
  const table = Buffer.alloc(4 + 12 * count);
  table.writeUInt32BE(count, 0);
  let offset = 128 + table.length;
  Object.entries(tags).forEach(([tag, data], i) => {
    table.write(tag, 4 + 12 * i, "latin1");
    table.writeUInt32BE(offset, 8 + 12 * i);
    table.writeUInt32BE(data.length, 12 + 12 * i);
    offset += data.length;
  });
  const icc = Buffer.concat([Buffer.alloc(128), table, ...Object.values(tags)]);
  const segment = (part, data) => {
    const head = Buffer.from("\xff\xe2\0\0ICC_PROFILE\0\0\x02", "latin1");
    head.writeUInt16BE(head.length + data.length - 2, 2);
    head[16] = part;
    return Buffer.concat([head, data]);
  };
  return Buffer.concat([bytes.subarray(0, 2), segment(2, icc.subarray(150)), segment(1, icc.subarray(0, 150)), bytes.subarray(2)]);
}

/** The image names the warnings start with, sorted. */
export const names = ({ found }) => found.map((d) => d.message.split(" ")[0]).sort();

/** A PNG chunk of `type` holding `data`. */
export function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** `png` (one IDAT chunk) as an APNG of two frames that each show its image. */
export function animate(png) {
  const idat = png.indexOf("IDAT") - 4;
  const end = idat + 12 + png.readUInt32BE(idat);
  const control = (sequence) => {
    const fields = Buffer.alloc(26);
    fields.writeUInt32BE(sequence, 0);
    png.copy(fields, 4, 16, 24); // the whole canvas: the IHDR's width and height
    fields.writeUInt16BE(1, 20); // shown for 1/10 s
    fields.writeUInt16BE(10, 22);
    return chunk("fcTL", fields);
  };
  const frames = Buffer.alloc(8);
  frames.writeUInt32BE(2, 0);
  const sequence = Buffer.alloc(4);
  sequence.writeUInt32BE(2, 0);
  const frame = chunk("fdAT", Buffer.concat([sequence, png.subarray(idat + 8, end - 4)]));
  return Buffer.concat([png.subarray(0, 33), chunk("acTL", frames), png.subarray(33, idat), control(0), png.subarray(idat, end), control(1), frame, png.subarray(end)]);
}

/** A square 8-bit grayscale PNG of random pixels with a gray color profile, `side` pixels wide. */
export function grayWithProfile(side) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 0], 8);
  const raw = Buffer.alloc((side + 1) * side);
  for (let i = 0; i < raw.length; i++) raw[i] = i % (side + 1) === 0 ? 0 : Math.floor(Math.random() * 256);
  const profile = chunk("iCCP", Buffer.concat([Buffer.from("Gray Gamma 2.2\0\0", "latin1"), deflateSync(Buffer.alloc(128))]));
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), profile, chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A `side` × `side` RGB gradient, as a PNG: 32 pixels a side is small enough for AVIF to take well under a second. */
export function gradient(side) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2], 8); // 8-bit RGB
  const raw = Buffer.alloc((side * 3 + 1) * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) raw.set([(x * 256) / side, (y * 256) / side, 128], y * (side * 3 + 1) + 1 + x * 3);
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

// High-entropy RGB with a single stored Deflate block. There is nothing
// to optimize losslessly and the best palette misses the automatic floor.
export function noisy(side = 64, seed = 4) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2], 8);
  const raw = Buffer.alloc((side * 3 + 1) * side);
  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side * 3; x++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      raw[y * (side * 3 + 1) + x + 1] = (seed >>> 24) ^ (Math.floor(x / 3) * 256 / side);
    }
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
}

/** `png` turned by an eXIf chunk holding only an Orientation, before its image data or after it. */
export function turn(png, orientation, { order = "MM", late = false } = {}) {
  const tiff = order === "MM" ? [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0] : [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
  const at = late ? png.length - 12 : 33;
  return Buffer.concat([png.subarray(0, at), chunk("eXIf", Buffer.from(tiff)), png.subarray(at)]);
}

/** `png` holding a diagram as draw.io exports it to be edited again, its text `size` bytes long. */
export function withDiagram(png, size = 1000) {
  const start = "mxfile\0%3Cmxfile%3E";
  return Buffer.concat([png.subarray(0, 33), chunk("tEXt", Buffer.from(start.padEnd(size, "x"), "latin1")), png.subarray(33)]);
}

/** A 32 × 32 black and white checkerboard; with `stored`, deflated at level 0, so the file is large and its shrink tiny. */
export function checker(stored = false) {
  const fields = Buffer.alloc(13);
  fields.writeUInt32BE(32, 0);
  fields.writeUInt32BE(32, 4);
  fields.set([8, 2], 8);
  const raw = Buffer.alloc(97 * 32);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) raw.set(((x >> 3) + (y >> 3)) % 2 ? [250, 250, 250] : [10, 10, 10], y * 97 + 1 + x * 3);
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", fields), chunk("IDAT", deflateSync(raw, { level: stored ? 0 : 6 })), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A 64 × 64 checkerboard deflated at level 0, its dark squares `shade` lighter, so each shade is other
 * bytes: big enough for the lint to flag (12 kB, shrunk to about 130 B), and shrunk in a blink.
 */
export function board(shade = 0) {
  const fields = Buffer.alloc(13);
  fields.writeUInt32BE(64, 0);
  fields.writeUInt32BE(64, 4);
  fields.set([8, 2], 8);
  const raw = Buffer.alloc(193 * 64);
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) raw.set(((x >> 3) + (y >> 3)) % 2 ? [250, 250, 250] : [10 + shade, 10, 10], y * 193 + 1 + x * 3);
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", fields), chunk("IDAT", deflateSync(raw, { level: 0 })), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A 128 × 128 PNG of random pixels from a palette of 16 colors, each `seed` other bytes: big enough
 * to be measured (9.7 kB), and already so tight that slimdeer saves about 1.2 kB of it, which the
 * rule's default thresholds never flag. Measured in a blink.
 */
export function tight(seed = 1) {
  const fields = Buffer.alloc(13);
  fields.writeUInt32BE(128, 0);
  fields.writeUInt32BE(128, 4);
  fields.set([8, 3], 8); // 8-bit palette indices
  const palette = Buffer.alloc(16 * 3);
  for (let i = 0; i < 16; i++) palette.set([(i * 97) % 256, (i * 57) % 256, (i * 31) % 256], i * 3);
  // a fixed sequence, so each seed is the same file on every run
  let state = seed;
  const raw = Buffer.alloc(129 * 128);
  for (let y = 0; y < 128; y++) {
    // the high bits: an LCG's low ones repeat every few steps, which deflate would squeeze
    for (let x = 0; x < 128; x++) raw[y * 129 + 1 + x] = (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) >>> 27;
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", fields), chunk("PLTE", palette), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// Tiles of 2 × 2 in 1,000 colors. At automatic quality their lossy PNG scores below
// 80, and WebP beats the original by a little less than the PNG does.
export function mosaic() {
  const fields = Buffer.alloc(13);
  fields.writeUInt32BE(96, 0);
  fields.writeUInt32BE(96, 4);
  fields.set([8, 2], 8);
  let state = 7;
  const cells = Array.from({ length: 48 * 48 }, () => (state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) % 1000);
  const raw = Buffer.alloc(289 * 96);
  for (let y = 0; y < 96; y++) {
    for (let x = 0; x < 96; x++) {
      const color = cells[(y >> 1) * 48 + (x >> 1)];
      raw.set([(color % 16) * 4, ((color >> 4) % 16) * 4, (color >> 8) * 8], y * 289 + 1 + x * 3);
    }
  }
  return Buffer.concat([SIGNATURE, chunk("IHDR", fields), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** A 160 × 120 PNG of one `type`, its rows filled by `write(raw, at, x, y)`, `size` bytes a pixel, `depth` bits a sample. */
function plot(type, depth, size, write) {
  const [width, height] = [160, 120];
  const raw = Buffer.alloc((width * size + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) write(raw, y * (width * size + 1) + 1 + x * size, x, y);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, type], 8);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A soft black shadow, with antialiased edges and a lossless palette at target 100. */
export function shadow() {
  return plot(6, 8, 4, (raw, at, x, y) => (raw[at + 3] = Math.round(255 * Math.exp(-((x - 80) ** 2 + (y - 60) ** 2) / 1200))));
}

/** A height map: gray at 16 bits a channel, each pixel another level. */
export function heights() {
  return plot(0, 16, 2, (raw, at, x, y) => raw.writeUInt16BE(Math.round(((x + y * 160) * 65535) / (160 * 120)), at));
}

/** A 320 × 240 RGBA gradient fading to transparent, as a PNG. */
export function fade() {
  const [width, height] = [320, 240];
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = y * (width * 4 + 1) + 1 + x * 4;
      raw.set([(x * 255) / width, (y * 255) / height, 128, 255 - (x * 255) / width], o);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6], 8);
  return Buffer.concat([SIGNATURE, chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/**
 * A `width` × `height` baseline JPEG of one flat color, written by hand as no test tool encodes JPEG:
 * 4:2:0, every quantizer 1, and each 8 × 8 block only its DC coefficient, the same as the block
 * before it. 1200 × 800 is 8.7 kB, about the size of the 1200 × 400 #3366CC banner macOS's sips
 * saved for slimdeer#10 (8.5 kB). slimdeer 0.3.1 fails on it at the automatic target, as on that one.
 * With `grain`, the brightness of each block strays up to that many levels from the color.
 */
export function flatJpeg(width = 1200, height = 800, [r, g, b] = [51, 102, 204], grain = 0) {
  // each component's DC coefficient: 8 times its level, less 128, with quantizers of 1
  const levels = [0.299 * r + 0.587 * g + 0.114 * b, 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, 128 + 0.5 * r - 0.418688 * g - 0.081312 * b];
  const dcs = levels.map((level) => Math.round(8 * (level - 128)));
  const segment = (marker, data) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];
  // JPEG's standard DC tables (Annex K), and an AC table with end-of-block alone, coded as one 0 bit
  const DC = [[0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0]];
  const AC = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const symbols = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  // the canonical code of each DC category, as a table's lengths assign them
  const codes = DC.map((lengths) => {
    const table = [];
    let code = 0;
    lengths.forEach((n, i) => {
      for (let j = 0; j < n; j++) table.push({ code: code++, bits: i + 1 });
      code <<= 1;
    });
    return table;
  });
  const out = [];
  let acc = 0;
  let filled = 0;
  const put = (value, bits) => {
    for (let i = bits - 1; i >= 0; i--) {
      acc = (acc << 1) | ((value >> i) & 1);
      if (++filled < 8) continue;
      // a 0xFF in the data is followed by a stuffed 0x00
      out.push(acc, ...(acc === 0xff ? [0] : []));
      acc = 0;
      filled = 0;
    }
  };
  const block = (table, diff) => {
    const category = diff === 0 ? 0 : 32 - Math.clz32(Math.abs(diff));
    put(codes[table][category].code, codes[table][category].bits);
    if (category) put(diff > 0 ? diff : diff + (1 << category) - 1, category);
    put(0, 1);
  };
  const mcus = Math.ceil(width / 16) * Math.ceil(height / 16);
  let last = 0;
  for (let i = 0; i < mcus; i++) {
    // the first block of each component carries its value, and every later one its change from the last
    for (let y = 0; y < 4; y++) {
      const level = dcs[0] + Math.round(8 * grain * Math.sin((4 * i + y) ** 2));
      block(0, level - last);
      last = level;
    }
    block(1, i === 0 ? dcs[1] : 0);
    block(1, i === 0 ? dcs[2] : 0);
  }
  if (filled) put(0x7f, 8 - filled);
  return Buffer.from([
    0xff, 0xd8,
    ...segment(0xdb, [0, ...Array(64).fill(1), 1, ...Array(64).fill(1)]),
    ...segment(0xc0, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]),
    ...segment(0xc4, [0x00, ...DC[0], ...symbols, 0x10, ...AC, 0, 0x01, ...DC[1], ...symbols, 0x11, ...AC, 0]),
    ...segment(0xda, [3, 1, 0x00, 2, 0x11, 3, 0x11, 0, 63, 0]),
    ...out,
    0xff, 0xd9,
  ]);
}
