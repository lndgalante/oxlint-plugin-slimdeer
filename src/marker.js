// The command's output, marked so that any clone can tell: a JPEG comment or a PNG tEXt "Software"
// entry reading "pngdeer <size>", the file's size without the mark. pngdeer is the engine's and
// this package's name before 0.6.0 (formerly oxlint-plugin-pngdeer); every version from 0.1.0 to
// 0.5.0 recognizes only that word, so the command keeps writing it, and "slimdeer <size>" is
// recognized too, so that a later version can switch. Recompressing the command's own JPEG loses
// about another fifth each time, so the rule never measures a marked file, and a file edited since
// (its size no longer matching) is measured again. Before the mark, the command puts back what the
// engine drops that says how to show the image, or lets draw.io or Excalidraw open it again
// (keepMetadata()).
import { crc32 } from "node:zlib";
import { jpegFrame, jpegSegments, kind, pngChunk, pngChunks } from "./images.js";

const LABEL = /^(?:pngdeer|slimdeer) (\d+)$/;
// where a PNG's IHDR ends: 8 bytes of signature, 25 of IHDR
const HEADER = 33;
// A PNG's chunks the engine drops that say how to show it, each with its size: sRGB always, gAMA and
// cHRM where they say what sRGB does (browsers take sRGB as the default), and pHYs, the pixel
// density, which print and layout tools read. Tools that check a shrink against its original look for
// them, and some keep a shrink only when its sRGB and pHYs are the original's.
const CHUNKS = { sRGB: 1, gAMA: 4, cHRM: 32, pHYs: 9 };
// draw.io and Excalidraw export PNGs that they open again to edit: the diagram itself is in a text
// chunk, under one of these keywords. They write tEXt or zTXt, and the test is the same for iTXt.
const TEXT = ["tEXt", "zTXt", "iTXt"];
const DIAGRAM = /^(?:mxfile|mxGraphModel|application\/vnd\.excalidraw\+json)\0/;

/** Bytes counted by the lint and used by the API, the review and the writer, including metadata.
 * A miss is still measurable. The caller decides whether to return it or keep the original.
 */
export function finalBytes(input, { output, outcome }, marking = true) {
  if (outcome === "original") return input;
  const kept = keepMetadata(input, output);
  return marking ? mark(kept) : kept;
}

/** `bytes` with the mark added (a PNG or JPEG; anything else comes back as is). */
export function mark(bytes) {
  const type = kind(bytes);
  const text = Buffer.from(`pngdeer ${bytes.length}`, "latin1");
  if (type === "png") return insert(bytes, markAt(bytes), "tEXt", Buffer.concat([Buffer.from("Software\0", "latin1"), text]));
  if (type === "jpeg") {
    // a COM segment after the APPn segments, which JFIF and Exif readers expect first
    const pos = afterApps(bytes);
    const segment = Buffer.alloc(4 + text.length);
    segment.writeUInt16BE(0xfffe, 0);
    segment.writeUInt16BE(2 + text.length, 2);
    text.copy(segment, 4);
    return Buffer.concat([bytes.subarray(0, pos), segment, bytes.subarray(pos)]);
  }
  return bytes;
}

/**
 * The engine's `output` for the image `input` with what the command keeps put back (docs/cli.md): for
 * a PNG, its eXIf turn (keepOrientation()), the CHUNKS chunks and the diagram it holds (diagrams());
 * for a JPEG, its pixel density and the color profile the engine takes for sRGB's (losesProfile()).
 */
export function keepMetadata(input, output) {
  const type = kind(output);
  if (type !== kind(input)) return output;
  if (type === "jpeg") return keepDensity(input, keepProfile(input, output));
  return type === "png" ? keepChunks(input, keepOrientation(input, output)) : output;
}

/**
 * Whether keepMetadata() may make the command's file for `bytes` larger than the engine's: a PNG with
 * one of the CHUNKS chunks before its image data. A JPEG's density takes no room of its own. Sizes
 * measured before it did (cache.js FORMAT 3) still count for any other image, but those changed() names.
 */
export function restores(bytes) {
  if (kind(bytes) !== "png") return false;
  return Object.keys(CHUNKS).some((chunk) => pngChunk(bytes, chunk)?.length === CHUNKS[chunk]);
}

/** Whether the image `bytes` is a PNG with a chunk that holds a diagram (diagrams()). */
export function holdsDiagram(bytes) {
  return kind(bytes) === "png" && diagrams(bytes).length > 0;
}

/** A PNG's chunks that hold a diagram, wherever they are: Excalidraw writes its own after the image data. */
function diagrams(png) {
  return [...pngChunks(png)].filter(isDiagram);
}

/** Whether a chunk, as pngChunks() gives it, is a whole one that holds a diagram. */
function isDiagram({ type, length, data }) {
  return TEXT.includes(type) && data.length === length && DIAGRAM.test(Buffer.from(data.subarray(0, 40)).toString("latin1"));
}

/**
 * The command's `output` turned the way an eXIf chunk turns the PNG `input` (macOS sips writes these
 * when it converts a rotated photo): the engine drops eXIf, and the image would show unrotated. Only an
 * eXIf before the image data counts, as browsers ignore one after it. JPEGs keep their orientation.
 */
export function keepOrientation(input, output) {
  const orientation = pngOrientation(input);
  if (orientation < 2 || orientation > 8 || kind(output) !== "png" || pngChunk(output, "eXIf")) return output;
  // the chunk goes after IHDR, which a valid PNG starts with
  if (String.fromCharCode(...output.subarray(12, 16)) !== "IHDR") return output;
  // a minimal eXIf: big-endian TIFF, IFD0 at 8 holding only Orientation (a SHORT), no next IFD
  return afterHeader(output, "eXIf", Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]));
}

/**
 * Whether an eXIf chunk before the image data turns the PNG `bytes` (orientation 2 to 8), as
 * keepOrientation() reads it: the engine's WebP and AVIF files can't carry that, and would show it unturned.
 */
export function turned(bytes) {
  const orientation = pngOrientation(bytes);
  return orientation >= 2 && orientation <= 8;
}

/**
 * `output` with each of the CHUNKS chunks the PNG `input` has before its image data that `output`
 * lacks, as `input` has it, and before them its diagram's chunks. sRGB stays out of a file whose ICC
 * profile the engine kept, which it would contradict.
 */
function keepChunks(input, output) {
  if (String.fromCharCode(...output.subarray(12, 16)) !== "IHDR") return output;
  let result = output;
  // each goes right after IHDR, so the last one added comes first: in CHUNKS's order
  for (const type of Object.keys(CHUNKS).reverse()) {
    const data = pngChunk(input, type);
    if (data?.length !== CHUNKS[type] || pngChunk(output, type) || (type === "sRGB" && pngChunk(output, "iCCP"))) continue;
    result = afterHeader(result, type, Buffer.from(data));
  }
  // before the image data, where draw.io stops reading, and in their order, as each editor opens the first
  for (const { type, data } of diagrams(input).reverse()) result = afterHeader(result, type, Buffer.from(data));
  return result;
}

/** The JPEG `output` with the color profile of `input` that the engine wrongly dropped (losesProfile()). */
function keepProfile(input, output) {
  if (!losesProfile(input) || profileSegments(output).length) return output;
  const at = afterApps(output);
  const segments = profileSegments(input).map(({ data, end }) => input.subarray(end - data.length - 4, end));
  return Buffer.concat([output.subarray(0, at), ...segments, output.subarray(at)]);
}

/**
 * Whether `bytes` is a JPEG whose color profile the engine drops though its colors need it. The engine
 * takes any profile with "sRGB" in its name for sRGB, which browsers assume without one; Chrome names
 * Display P3 "Display P3 Gamut with sRGB Transfer".
 */
export function losesProfile(bytes) {
  if (kind(bytes) !== "jpeg") return false;
  const icc = Buffer.concat(profileSegments(bytes).sort((a, b) => a.data[12] - b.data[12]).map(({ data }) => data.subarray(14)));
  const name = profileTag(icc, "desc")?.toString("latin1").replaceAll("\0", "");
  if (!name?.includes("sRGB")) return false;
  // a plain gamma or linear light isn't sRGB's curve: a table ("curv") of one number or none, or formula 0 ("para")
  const curve = profileTag(icc, "rTRC");
  const type = curve?.length >= 12 && curve.toString("latin1", 0, 4);
  if ((type === "curv" && curve.readUInt32BE(8) < 2) || (type === "para" && curve.readUInt16BE(8) === 0)) return true;
  // the X of its red and green: 0.436 and 0.385 in sRGB; 0.515 and 0.292 in Display P3, the nearest other
  return [["rXYZ", 0.436], ["gXYZ", 0.385]].some(([tag, srgb]) => {
    const color = profileTag(icc, tag);
    return color?.length >= 12 && Math.abs(color.readInt32BE(8) / 65536 - srgb) > 0.04;
  });
}

/** Whether `bytes` is a grayscale JPEG with a color profile, which its WebP or AVIF, a color image, can't use. */
export function grayProfile(bytes) {
  return kind(bytes) === "jpeg" && jpegFrame(bytes)?.[2] === 1 && profileSegments(bytes).length > 0;
}

/** The segments of a JPEG that hold its color profile, each a part of it: byte 12 of its data says which. */
function profileSegments(jpeg) {
  return [...jpegSegments(jpeg)].filter(({ marker, data }) => marker === 0xe2 && Buffer.from(data.subarray(0, 12)).toString("latin1") === "ICC_PROFILE\0");
}

/** The data of the tag `name` in an ICC profile, or undefined. */
function profileTag(icc, name) {
  // a count at 128, then 12 bytes a tag: its name, where its data is and how long
  for (let at = 132; at + 12 <= icc.length && at < 132 + 12 * icc.readUInt32BE(128); at += 12) {
    if (icc.toString("latin1", at, at + 4) === name) return icc.subarray(icc.readUInt32BE(at + 4), icc.readUInt32BE(at + 4) + icc.readUInt32BE(at + 8));
  }
  return undefined;
}

/** Where a JPEG's APPn segments end, right after SOI. */
function afterApps(jpeg) {
  let pos = 2;
  for (const { marker, end } of jpegSegments(jpeg)) {
    if (marker < 0xe0 || marker > 0xef) break;
    pos = end;
  }
  return pos;
}

/**
 * The JPEG `output` with the pixel density of `input` (density()) in its JFIF segment, which the
 * engine writes first, saying only 1:1 and no unit. In place: the file keeps its size.
 */
function keepDensity(input, output) {
  const wanted = density(input);
  const [first] = jpegSegments(output);
  if (!wanted || first?.marker !== 0xe0 || !jfif(first.data)) return output;
  // the unit, then the two densities, after "JFIF\0" and the version
  const at = first.end - first.data.length + 7;
  const result = Buffer.from(output);
  result[at] = wanted.units;
  result.writeUInt16BE(wanted.x, at + 1);
  result.writeUInt16BE(wanted.y, at + 3);
  return result;
}

/**
 * A JPEG's pixel density as JFIF says it, { units (0 none, 1 per inch, 2 per centimeter), x, y }: its
 * JFIF segment's, else its Exif resolution's, else undefined. Square pixels and no unit, what the
 * engine writes, says nothing.
 */
function density(bytes) {
  let fromJfif;
  let fromExif;
  for (const { marker, data } of jpegSegments(bytes)) {
    if (marker === 0xe0 && jfif(data)) fromJfif ??= { units: data[7], x: (data[8] << 8) | data[9], y: (data[10] << 8) | data[11] };
    else if (marker === 0xe1 && Buffer.from(data.subarray(0, 6)).toString("latin1") === "Exif\0\0") fromExif ??= exifDensity(data.subarray(6));
  }
  return [fromJfif, fromExif].find((each) => each && (each.units !== 0 || each.x !== each.y));
}

/** Whether a JPEG segment's data is a JFIF header, up to its densities. */
function jfif(data) {
  return data.length >= 12 && Buffer.from(data.subarray(0, 5)).toString("latin1") === "JFIF\0";
}

/** The density Exif TIFF data gives in IFD0 (XResolution, YResolution, ResolutionUnit), as density() says it, or undefined. */
function exifDensity(tiff) {
  const [x, y] = [0x011a, 0x011b].map((tag) => Math.round(rational(tiff, tag)));
  // Exif's units are JFIF's plus one: 1 none, 2 inches (the default), 3 centimeters
  const unit = short(tiff, 0x0128) ?? 2;
  if (!(x >= 1 && x <= 0xffff && y >= 1 && y <= 0xffff && unit >= 1 && unit <= 3)) return undefined;
  return { units: unit - 1, x, y };
}

/** The orientation an eXIf chunk before the image data gives the PNG `bytes`, or 1: none for a JPEG, which keeps its own. */
function pngOrientation(bytes) {
  const exif = kind(bytes) === "png" && pngChunk(bytes, "eXIf");
  return exif ? exifOrientation(exif) : 1;
}

/** The Orientation tag in an eXIf chunk's TIFF data (IFD0's 0x0112, in either byte order), or 1. */
function exifOrientation(tiff) {
  const entry = ifdEntry(tiff, 0x0112);
  return entry ? entry.view.getUint16(entry.at + 8, entry.le) : 1;
}

/** A SHORT tag's value in IFD0 of TIFF data, or undefined. */
function short(tiff, tag) {
  const entry = ifdEntry(tiff, tag);
  return entry?.view.getUint16(entry.at + 2, entry.le) === 3 ? entry.view.getUint16(entry.at + 8, entry.le) : undefined;
}

/** A RATIONAL tag's value in IFD0 of TIFF data, or NaN. */
function rational(tiff, tag) {
  const entry = ifdEntry(tiff, tag);
  if (entry?.view.getUint16(entry.at + 2, entry.le) !== 5) return NaN;
  const { view, le } = entry;
  const offset = view.getUint32(entry.at + 8, le);
  return offset + 8 > tiff.length ? NaN : view.getUint32(offset, le) / view.getUint32(offset + 4, le);
}

/** The 12-byte entry for `tag` in IFD0 of TIFF data, in either byte order: { view, le, at }, or undefined. */
function ifdEntry(tiff, tag) {
  const order = String.fromCharCode(tiff[0], tiff[1]);
  if (tiff.length < 10 || (order !== "II" && order !== "MM")) return undefined;
  const le = order === "II";
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const ifd = view.getUint32(4, le);
  if (ifd + 2 > tiff.length) return undefined;
  for (let i = 0, at = ifd + 2; i < view.getUint16(ifd, le) && at + 12 <= tiff.length; i++, at += 12) {
    if (view.getUint16(at, le) === tag) return { view, le, at };
  }
  return undefined;
}

/**
 * Where a PNG's mark goes: right after IHDR, or after the diagram there, as Excalidraw reads only a
 * file's first tEXt chunk and turns down a file where that isn't its own.
 */
function markAt(png) {
  let at = HEADER;
  let end = 8;
  for (const chunk of pngChunks(png)) {
    if (chunk.type === "IDAT") break;
    end += 12 + chunk.length;
    if (isDiagram(chunk)) at = end;
  }
  return at;
}

/** A PNG with a chunk added right after IHDR. */
function afterHeader(png, type, data) {
  return insert(png, HEADER, type, data);
}

/** A PNG with a chunk added at the byte `at`, where one starts. */
function insert(png, at, type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "latin1");
  data.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return Buffer.concat([png.subarray(0, at), chunk, png.subarray(at)]);
}

/** Whether `bytes` carry the mark, and haven't changed size since. */
export function marked(bytes) {
  const type = kind(bytes);
  const matches = (text, added) => Number(LABEL.exec(text)?.[1]) === bytes.length - added;
  if (type === "png") {
    for (const { type: chunk, length, data } of pngChunks(bytes)) {
      if (chunk === "IDAT" || chunk === "IEND") break;
      if (chunk !== "tEXt" || data.length < length) continue;
      const [keyword, text] = Buffer.from(data).toString("latin1").split("\0");
      if (keyword === "Software" && matches(text, 12 + length)) return true;
    }
  } else if (type === "jpeg") {
    for (const { marker, data } of jpegSegments(bytes)) {
      if (marker === 0xfe && matches(Buffer.from(data).toString("latin1"), 4 + data.length)) return true;
    }
  }
  return false;
}
