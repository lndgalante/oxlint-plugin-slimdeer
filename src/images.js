// What kind of image a file is and how many pixels it has, from its first bytes: enough to skip
// what slimdeer can't take before decoding anything (limits as in slimdeer's web/worker.js).
import { crc32 } from "node:zlib";

// Large images peak at about 80 bytes a pixel in wasm32's 4 GB, so 40 MP is the browser build's
// limit; an animation gets about as much over all its frames.
const MAX_PIXELS = 40e6;
const MAX_ANIMATION_PIXELS = 30e6;
// Git LFS leaves a small text file like this in place of an image it hasn't fetched.
const POINTER = Buffer.from("version https://git-lfs.github.com/spec/");

export const EXTENSIONS = [".png", ".apng", ".jpg", ".jpeg"];
// the PNG chunks slimdeer's decoder checks: a fault in any other one it reads past
const CRITICAL = new Set(["IHDR", "PLTE", "IDAT"]);
// What unsupported() says of a Git LFS pointer.
export const LFS = "a Git LFS pointer, not the image itself";

/** "png", "jpeg", or null for anything else. */
export function kind(bytes) {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) return "jpeg";
  return null;
}

/** Width, height and frame count (an APNG's acTL, else 1); [0, 0, 1] if the header can't be read. */
export function dimensions(bytes, type) {
  if (type === "png") {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const acTL = pngChunk(bytes, "acTL");
    return [view.getUint32(16), view.getUint32(20), acTL?.length >= 4 ? Buffer.from(acTL).readUInt32BE(0) : 1];
  }
  const frame = jpegFrame(bytes);
  return frame ? [frame[0], frame[1], 1] : [0, 0, 1];
}

/**
 * A PNG's chunks after its signature, up to and with IEND, as `{ type, length, data, crc }`: `length`
 * as the chunk says it, `data` cut short where the file ends before it does, and `crc` the checksum
 * the chunk ends with, undefined if the file ends first.
 */
export function* pngChunks(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let pos = 8; pos + 12 <= bytes.length; pos += 12 + view.getUint32(pos)) {
    const length = view.getUint32(pos);
    const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8));
    const end = pos + 8 + length;
    yield { type, length, data: bytes.subarray(pos + 8, end), crc: end + 4 <= bytes.length ? view.getUint32(end) : undefined };
    if (type === "IEND") return;
  }
}

/** Segments before the scan (SOS) in a JPEG, as `{ marker, data, end }`. */
export function* jpegSegments(bytes) {
  let pos = 2;
  while (pos < bytes.length && bytes[pos] === 0xff) {
    // any number of 0xFF fill bytes may precede a marker
    while (pos < bytes.length && bytes[pos] === 0xff) pos++;
    if (pos >= bytes.length) break;
    const marker = bytes[pos++];
    // 0x00 is a stuffed byte, not a marker; EOI (0xD9) and SOS (0xDA) end the header
    if (marker === 0x00 || marker === 0xd9 || marker === 0xda) break;
    // TEM (0x01), RST0–RST7 (0xD0–0xD7) and SOI (0xD8) carry no length field
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      yield { marker, data: bytes.subarray(pos, pos), end: pos };
      continue;
    }
    if (pos + 2 > bytes.length) break;
    const length = (bytes[pos] << 8) | bytes[pos + 1];
    if (length < 2 || pos + length > bytes.length) break;
    yield { marker, data: bytes.subarray(pos + 2, pos + length), end: pos + length };
    pos += length;
  }
}

/** Whether a JPEG has no end marker (EOI) after its header: it is cut short, or lacks those two bytes alone. */
export function unended(bytes) {
  if (kind(bytes) !== "jpeg") return false;
  let header = 2;
  for (const { end } of jpegSegments(bytes)) header = end;
  // a thumbnail in the header has an end marker of its own, and other data may follow the image's
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).lastIndexOf("ffd9", undefined, "hex") < header;
}

/** The data of a PNG's first chunk of this type before its image data, or null. */
export function pngChunk(bytes, type) {
  for (const chunk of pngChunks(bytes)) {
    if (chunk.type === "IDAT" || chunk.type === "IEND") break;
    if (chunk.type === type) return chunk.data;
  }
  return null;
}

/** Whether an image is a PNG with 16 bits a channel. slimdeer reads such pixels as 8 bits, all that screens show. */
export function deep(bytes) {
  return kind(bytes) === "png" && bytes[24] === 16;
}

/** Whether an image of `type` may hold transparent pixels: a PNG with an alpha channel, or a tRNS chunk. */
export function transparent(bytes, type) {
  return type === "png" && (bytes[25] === 4 || bytes[25] === 6 || pngChunk(bytes, "tRNS") !== null);
}

/**
 * Whether a JPEG that isn't progressive, with color at half height (4:2:0), keeps its colors in scans of
 * their own. slimdeer's decoder garbles such a picture and says nothing, and its score can't tell.
 */
export function separateScans(bytes) {
  if (kind(bytes) !== "jpeg") return false;
  let frame;
  let at = 2;
  for (const { marker, data, end } of jpegSegments(bytes)) {
    if (marker === 0xc0 || marker === 0xc1) frame = data;
    at = end;
  }
  while (bytes[at + 1] === 0xff) at++;
  // the first scan's header: its marker and length, 2 bytes each, then how many colors it holds
  const colors = bytes[at + 1] === 0xda ? bytes[at + 4] : 3;
  // each color's sampling: how often across in the high half of the byte, down in the low half
  return frame?.[5] === 3 && colors < 3 && [7, 10, 13].some((i) => (frame[i] & 15) > 1);
}

/**
 * Whether a JPEG samples a color more finely across than its first component, the brightness.
 * slimdeer's decoder leaves black lines in such a picture, and its score compares the same misreading.
 */
export function coarseBrightness(bytes) {
  if (kind(bytes) !== "jpeg") return false;
  const frame = [...jpegSegments(bytes)].find(({ marker }) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))?.data;
  if (frame?.[5] !== 3 || frame.length < 15) return false;
  return [10, 13].some((i) => frame[i] >> 4 > frame[7] >> 4);
}

/** Why slimdeer would not take this file, or null if it would. */
export function unsupported(bytes) {
  const type = kind(bytes);
  if (!type) return pointer(bytes) ? LFS : "not a PNG or JPEG";
  const [width, height, frames] = dimensions(bytes, type);
  if (!width || !height) return "unreadable header";
  const damage = type === "png" && damaged(bytes);
  if (damage) return damage;
  // slimdeer's JPEG decoder only handles 1- and 3-component images, not 4-component CMYK/YCCK
  if (type === "jpeg" && jpegFrame(bytes)[2] === 4) return "a CMYK JPEG (convert it to RGB)";
  if (type === "jpeg" && separateScans(bytes)) return "a JPEG with its colors in separate scans, which slimdeer misreads (save it again as a progressive JPEG)";
  if (type === "jpeg" && coarseBrightness(bytes)) return "a JPEG with finer colors than brightness, which slimdeer misreads (save it again as 4:2:0 or 4:4:4)";
  // slimdeer writes these as palette PNGs and keeps the gray profile, which a palette PNG can't use,
  // so browsers can show them darker. Until slimdeer keeps them gray, they're left alone.
  if (type === "png" && (bytes[25] === 0 || bytes[25] === 4) && pngChunk(bytes, "iCCP")) return "a grayscale PNG with a color profile (slimdeer's output can look darker)";
  return sizeLimit(width, height, frames);
}

/** Also checked at the WASM boundary if a file changed after the batch inspected it. */
export function sizeLimit(width, height, frames) {
  const pixels = width * height;
  if (pixels > MAX_PIXELS) return `too large (${(pixels / 1e6).toFixed(1)} MP, at most ${MAX_PIXELS / 1e6})`;
  if (frames > 1 && pixels * frames > MAX_ANIMATION_PIXELS) return `animation too large (${frames} frames, ${((pixels * frames) / 1e6).toFixed(1)} MP)`;
  return null;
}

/**
 * Why slimdeer's decoder would stop on a damaged PNG, or null: a header, palette or image-data chunk
 * cut short or failing its checksum. The decoder still reads a PNG with a broken checksum in any other
 * chunk, so that isn't damaged here. It finds other faults itself, like a missing IEND (engine.js).
 */
function damaged(bytes) {
  for (const { type, data, crc } of pngChunks(bytes)) {
    if (!CRITICAL.has(type)) continue;
    if (crc === undefined) return `a damaged PNG (cut short in its ${type} chunk)`;
    // the checksum covers the type and the data
    if (crc32(data, crc32(type)) !== crc) return `a damaged PNG (its ${type} chunk fails its checksum)`;
  }
  return null;
}

/** Throws why slimdeer would not take this file, as the command says it, if it wouldn't. */
export function refuse(bytes) {
  const why = unsupported(bytes);
  // with how to fetch the image, which --check says on a line of its own (check.js)
  if (why) throw new Error(why === LFS ? `${LFS}; git lfs pull fetches it` : why);
}

/** Width, height and component count of a JPEG's frame header, or null if unreadable. */
export function jpegFrame(bytes) {
  // a JPEG's frame header: SOF0–SOF15 but DHT, JPG and DAC, before the scan
  for (const { marker, data } of jpegSegments(bytes)) {
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker) && data.length >= 6) {
      return [(data[3] << 8) | data[4], (data[1] << 8) | data[2], data[5]];
    }
  }
  return null;
}

export function pointer(bytes) {
  return bytes.length < 1024 && bytes.subarray(0, POINTER.length).equals(POINTER);
}
