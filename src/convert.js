// WebP and AVIF copies of PNGs and JPEGs, as the command writes them (--format, -o OUT.webp): at the
// quality the image's own shrink would have, so "smaller" compares like with like, and only where
// that's smaller. The image itself is never written: the code that names it has to change to use the copy.
import { closeSync, linkSync, lstatSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";
import { cacheDir, convertKey, FLOOR, key, readFirst, reportable, saves, valid } from "./cache.js";
import { compress, convert } from "./engine.js";
import { turnedOff } from "./frameworks.js";
import { dimensions, kind, refuse } from "./images.js";
import { knownFailure, knownLine } from "./known.js";
import { finalBytes, grayProfile, holdsDiagram, losesProfile, marked, turned } from "./marker.js";
import { THRESHOLDS } from "./options.js";
import { physical, within } from "./paths.js";
import { dependencies, nextMetadata, projectRoot } from "./project.js";
import { assertPreview, assertReviewed, findPreview } from "./previews.js";
import { cached, protectOriginal, save, sweep } from "./shrink.js";
import { apart, belowReview, looks, pathFrom, plain, quote, reviewCommand, seeFirst, shrinkCommand, size, smaller } from "./text.js";

// each with the article a line puts before its name ("a WebP file", "an AVIF file")
export const FORMATS = { webp: { name: "WebP", extension: ".webp", article: "a" }, avif: { name: "AVIF", extension: ".avif", article: "an" } };
// slimdeer's AVIF limit (at 24 MP the engine needs about 2.9 GB), and the WebP format's own
export const AVIF_MAX_PIXELS = 24e6;
export const WEBP_MAX_SIDE = 16383;
// The target the command suggests where an image's own shrink gives no quality for its copy to match
export const SUGGESTED = 80;

// Projects whose build or server can convert images itself, by what they depend on, and what an image
// goes through there: a copy made here would go through a second lossy pass
const FRAMEWORKS = new Map([["next", "next/image"], ["astro", "astro:assets"], ["gatsby", "gatsby-plugin-image"], ["@nuxt/image", "@nuxt/image"], ["vite-imagetools", "vite-imagetools"]]);
// File names of share images and icons, which link previews and devices may not show as AVIF
const SHARED = /(^|[-_.])(og|opengraph|twitter|social|share)([-_.]|$)|apple-touch-icon|favicon|android-chrome|mstile/i;
// What link() says on a filesystem without hard links (FAT, exFAT, some network shares; Windows says
// EISDIR for FAT and exFAT, and link()'s source here is never a folder)
const NO_LINKS = new Set(["EPERM", "ENOTSUP", "EXDEV", "EMLINK", "ENOSYS", "EISDIR"]);

/** Where the copy of `file` in `format` goes: the same folder and name, with the format's extension (photo.JPG → photo.webp). */
export function sibling(file, format) {
  return `${file.slice(0, file.length - extname(file).length)}${FORMATS[format].extension}`;
}

// What leftOut() says of the command's own output
export const MARKED = { kind: "marked", reason: "already shrunk by this command, so converting it would be a second lossy pass; convert the original from before it was shrunk" };

/**
 * Why the command won't write the image `file` (its `bytes`, in the project at `root`) as `format`:
 * { kind, reason }, the first of these that holds, or null.
 */
export function leftOut(bytes, file, format, root, depends = dependencies) {
  const { name } = FORMATS[format];
  const type = kind(bytes);
  const [width, height, frames] = type ? dimensions(bytes, type) : [0, 0, 1];
  if (marked(bytes)) return MARKED;
  if (frames > 1) return { kind: "animated", reason: `animated PNGs can't be written as ${name} yet` };
  if (turned(bytes)) return { kind: "turned", reason: `its eXIf data turns it, and the ${name} file would show it unturned; shrink it as PNG instead` };
  if (losesProfile(bytes)) return { kind: "profile", reason: `the ${name} file would lose its color profile, and its colors would look duller; shrink it as JPEG instead` };
  if (grayProfile(bytes)) return { kind: "gray", reason: `a grayscale JPEG with a color profile, which ${format === "avif" ? "Chrome can't show" : "can look darker or lighter"} as ${name}; shrink it as JPEG instead` };
  // rounded up, so an image just over the limit doesn't read as 24.0 MP
  if (format === "avif" && width * height > AVIF_MAX_PIXELS) return { kind: "size", reason: `too large for AVIF: ${(Math.ceil((width * height) / 1e5) / 10).toFixed(1)} MP, at most ${AVIF_MAX_PIXELS / 1e6}` };
  if (format === "webp" && Math.max(width, height) > WEBP_MAX_SIDE) return { kind: "size", reason: `too wide or tall for WebP: at most ${WEBP_MAX_SIDE.toLocaleString("en-US")} pixels a side` };
  if (nextMetadata(file, root, depends)) return { kind: "next", reason: "Next.js serves app/ metadata images by their file name, and doesn't take WebP or AVIF there" };
  if (format === "avif" && ["react-native", "expo"].some((dependency) => depends(root).has(dependency))) {
    return { kind: "react-native", reason: "React Native's Image doesn't list AVIF among the formats it shows" };
  }
  return null;
}

/**
 * The quality score a copy aims at: `target` if given; else that of the image's own shrink
 * (`sameFormat`, { outcome, score } as compress() gives them) on a hit, or 100 when slimdeer found
 * nothing smaller or kept every pixel; null on a miss, as nothing reached the quality floor and there
 * is no quality to match.
 */
export function equalTarget(target, { outcome, score }) {
  if (target !== undefined) return target;
  if (outcome === "hit") return score;
  return outcome === "miss" ? null : 100;
}

/**
 * What shrinking an image of `original` bytes in place would leave, which a copy has to beat: its
 * shrink's file (`sameFormat`, { compressed, outcome }) when that is smaller, else the image itself.
 */
export function baseOf({ compressed, outcome }, original) {
  return saves(outcome) && compressed < original ? compressed : original;
}

/**
 * The project that holds the image at `image`: the folder of the nearest package.json above it, else
 * the current folder, as --check and the lint take it (a site without one is still a project).
 */
export function rootOf(image) {
  return projectRoot(dirname(resolve(image)), process.cwd());
}

/**
 * Writes the image at `input` as `format` ("webp", "avif") to `output`, at equalTarget() of `target`
 * (a score, or undefined for automatic), when the copy is smaller than the image. `mode` "sibling"
 * (--format) writes only a new file, and only a copy smaller than the image's shrink too; "named" (-o)
 * replaces `output`, as -o does. The image is read once, and never written. Returns { status }:
 * - "written", with { text, original, written, base, sameFormat, diagram }: `text` what the command
 *   prints after "→ output: ", the sizes of the image and the copy, baseOf() the image, `sameFormat` the
 *   image's own shrink, { compressed (mark included, as the command would write it), outcome, score },
 *   and `diagram` when the image holds an editable one, which the copy lacks (marker.js);
 * - "left", with { reason }, why it wrote nothing, a known bug of the engine included (known.js);
 * - in sibling mode, "already" when `output` holds these very bytes, and "inTheWay" when anything else
 *   is there (another file, a folder, a link).
 * Throws why slimdeer can't take the image (images.js refuse()), an engine bug, or why `output`
 * can't be written, naming it.
 */
export function convertImage(input, output, { format, target, mode, reviewed }) {
  const { name, extension } = FORMATS[format];
  const bytes = readFileSync(input);
  assertReviewed(bytes, reviewed, input);
  // the first run's copies, which a second run over public/* finds: left out, not failed. The reason
  // says only what it knows, the name: an empty file or a Git LFS pointer can have one like a copy's
  const ending = extname(input);
  if (mode === "sibling" && Object.values(FORMATS).some((each) => each.extension === ending.toLowerCase()) && !kind(bytes)) return { status: "left", reason: `its name ends in ${ending}, and it isn't a PNG or JPEG` };
  refuse(bytes);
  // a PNG or JPEG named like its own copy (photo.webp): there is no new name to write
  if (mode === "sibling" && extname(input).toLowerCase() === extension) return { status: "left", reason: `its name already ends in ${extension}; name the copy with -o` };
  const left = leftOut(bytes, resolve(input), format, rootOf(input));
  if (left) return { status: "left", reason: left.reason };
  const type = kind(bytes);

  const folders = [...new Set([cacheDir(rootOf(input)), cacheDir(projectRoot(process.cwd(), process.cwd()))])];
  // The image's own shrink, as the lint or --check measured it: its size, outcome and score are all a
  // copy needs of it, so the engine searches for it only when the cache lacks it. A known bug of the
  // engine is a reason, as the engine turning the image down is (known.js).
  const ownEntry = readFirst(key(bytes, target), { original: bytes.length }, ...folders);
  const bug = knownFailure(ownEntry, bytes, target);
  if (bug) return { status: "left", reason: knownLine(bug, target, { writes: true }) };
  let sameFormat = ownEntry && valid(ownEntry, bytes.length) && ownEntry.outcome !== "output" ? { compressed: ownEntry.compressed, outcome: ownEntry.outcome, score: ownEntry.score } : null;
  const reused = sameFormat && cachedCopyPreview(bytes, format, target, sameFormat, folders, output);
  let equal;
  let copy;
  if (reused) {
    ({ equal, copy } = reused);
  } else {
    if (!sameFormat) {
      let shrunk;
      try {
        shrunk = compress(bytes, target);
      } catch (error) {
        if (error.known) return { status: "left", reason: knownLine(error.known, target, { writes: true }) };
        throw error;
      }
      sameFormat = { compressed: finalBytes(bytes, shrunk).length, outcome: shrunk.outcome, score: shrunk.score };
    }
    equal = equalTarget(target, sameFormat);
    if (equal === null) {
      // with -o, the example keeps -o: --format would write another file than the one asked for
      const example = shrinkCommand([input], SUGGESTED, undefined, mode === "named" ? undefined : format);
      const command = mode === "named" ? `${example.text} -o ${quote(output)}` : example.text;
      return { status: "left", reason: `shrunk as ${own(type)} it doesn't reach quality ${FLOOR}, so there is no quality to match; to choose one, add --target, like${example.shell}: ${command}` };
    }
    try {
      copy = convert(bytes, format, equal);
    } catch (error) {
      if (error.refused) return { status: "left", reason: error.message };
      if (error.known) return { status: "left", reason: knownLine(error.known, equal, { format, writes: true }) };
      throw error;
    }
  }
  if (copy.outcome === "miss") return { status: "left", reason: missText(format, type, { equal, score: copy.score, target }) };
  const written = copy.output.length;
  if (written >= bytes.length) return { status: "left", reason: `as ${name} it would be ${size(written)}, no smaller than the image itself (${size(bytes.length)})` };
  const base = baseOf(sameFormat, bytes.length);
  // next to the image, a copy has to beat its shrink too
  if (mode === "sibling" && written >= base) {
    const { shrink, review, refused } = inPlace(input, target, sameFormat, bytes.length);
    const next = refused
      ? `it is ${refused}, so it stays as it is`
      : review
        ? `to see it shrunk in place first${belowReview(1, 1)}, run${review.shell}: ${review.text}; then, to shrink it in place (lossy, so commit first), run${shrink.shell}: ${shrink.text}`
        : `to shrink it in place instead, run${shrink.shell}: ${shrink.text}`;
    return { status: "left", reason: `as ${name} it would be ${size(written)}, no smaller than shrinking it as ${own(type)} at the same quality (${size(base)}); ${next}` };
  }

  if (reviewed) {
    assertReviewed(readFileSync(input), reviewed, input);
    assertPreview(copy.output, reviewed);
  }
  if (mode === "named") {
    // through a link to its file, as -o does (shrink.js); the image itself only by a caller's mistake
    protectOriginal(output);
    const file = physical(output);
    if (file === physical(input)) throw new Error(`can't write ${output}: it is the image itself`);
    try {
      save(file, copy.output);
    } catch (error) {
      // named, or the line would blame the image; save()'s own message for a missing folder names it already
      throw error.code ? new Error(`can't write ${output}: ${plain(error)}`) : error;
    }
  } else {
    const status = create(output, copy.output);
    if (status) return { status };
  }
  const shrink = sameText(sameFormat, bytes.length, target, type) + (base < written ? `, smaller than this ${name}` : "");
  const text = `${size(bytes.length)} → ${size(written)} (${smaller(bytes.length, written)}% smaller, quality ${Math.round(copy.score)}/100: looks ${looks(copy.score)}); ${shrink}`;
  return { status: "written", text, original: bytes.length, written, base, sameFormat, ...(holdsDiagram(bytes) && { diagram: true }) };
}

/**
 * The commands a line gives to shrink the image at `path` (as typed) in place at `target` instead of
 * writing its copy: { shrink }, and below quality 80 (seeFirst() of `sameFormat`, its own shrink, of
 * an image of `original` bytes) the `review` that shows that shrink first, as a warning gives it
 * (rule.js commands()). The page lists only savings that clear the thresholds, so a smaller one's
 * review sets them at 0. An image the shrink would leave as it is (shrink.js cached()) gets no
 * command: { refused }, why.
 */
export function inPlace(path, target, sameFormat, original, platform = process.platform) {
  const refused = cached(path);
  if (refused) return { refused };
  const shrink = shrinkCommand([path], target, platform);
  if (!seeFirst(sameFormat)) return { shrink };
  // the defaults, which a review without the options goes by
  const listed = reportable({ ...sameFormat, original }, THRESHOLDS);
  return { shrink, review: reviewCommand([path], { target, ...(!listed && { minSavedBytes: 0, minSavedPercent: 0 }) }, platform) };
}

/**
 * What to say before writing copies in `format` of `files` (as they're shown) from the projects at
 * `roots`: for each project that depends on a framework that converts images itself, that it does
 * ("this project", or its path from `cwd`, the folder the command runs in); then, for AVIF, each image
 * named like a share image or an icon. Lines for stderr, without a line break, `show` writing each path
 * in them (as code, in Markdown).
 */
export function cautions(roots, format, files, show = (path) => path, cwd = process.cwd(), depends = dependencies) {
  const lines = [];
  for (const { root, framework } of converting(roots, depends)) {
    lines.push(`slimdeer: ${projectName(root, show, cwd)} depends on ${framework}, which can serve images as WebP by itself; convert only images it doesn't serve, or they go through a second lossy pass`);
  }
  if (format !== "avif") return lines;
  for (const file of files) {
    if (SHARED.test(basename(file))) lines.push(`slimdeer: ${show(file)} looks like a share image or an icon by its name; in a December 2024 test, link previews on X, LinkedIn, Slack and iMessage didn't show AVIF, so keep a PNG or JPEG for those`);
  }
  return lines;
}

/**
 * What to know before shrinking images from the projects at `roots`: for each framework they depend on
 * that re-encodes images itself, unless its config turns that off, that shrinking those images saves no
 * page weight. Lines as cautions() gives them.
 */
export function reencodingNotes(roots, show = (path) => path, cwd = process.cwd(), depends = dependencies) {
  const users = new Map(); // framework -> the projects that depend on it
  for (const { root, framework } of converting(roots, depends)) {
    if (!turnedOff(FRAMEWORKS.get(framework), [root])) users.set(framework, [...(users.get(framework) ?? []), root]);
  }
  return [...users].map(([framework, [root, ...more]]) => `slimdeer: ${more.length ? `${more.length + 1} packages here depend` : `${projectName(root, show, cwd)} depends`} on ${framework}: images that go through ${FRAMEWORKS.get(framework)} are re-encoded for visitors, so shrinking those saves repository size, not page weight`);
}

/** Each of the projects at `roots` once, if it depends on one of FRAMEWORKS: { root, framework }. */
function converting(roots, depends) {
  return [...new Set(roots)].flatMap((root) => {
    const framework = [...FRAMEWORKS.keys()].find((dependency) => depends(root).has(dependency));
    return framework ? [{ root, framework }] : [];
  });
}

/** The project at `root` as a line run in `cwd` names it: "this project", or its path. */
function projectName(root, show, cwd) {
  // as the filesystem spells them, so a link (macOS's /var) doesn't hide that one folder holds the other
  return within(physical(root), physical(cwd)) ? "this project" : show(pathFrom(cwd, root));
}

/**
 * What the image's own shrink would do, after the copy's sizes: `sameFormat` as convertImage() gives
 * it, of an image of `original` bytes and `type` ("png", "jpeg"), at `target`.
 */
export function sameText({ compressed, outcome }, original, target, type) {
  if (outcome === "miss") return `as ${own(type)}, no smaller file reaches --target ${target}`;
  // the mark costs a few dozen bytes, more than slimdeer saves on some tiny files (shrink.js)
  if (outcome === "original" || compressed >= original) return `as ${own(type)}, slimdeer can't make it smaller`;
  return outcome === "hit" ? `shrunk as ${own(type)} at the same quality: ${size(compressed)}` : `shrunk as ${own(type)} (lossless): ${size(compressed)}`;
}

/**
 * Why an image of `type` ("png", "jpeg") has no copy in `format`: none reaches `equal`, the target
 * given (`target`) or its own shrink's score, the best reaching `score`.
 */
export function missText(format, type, { equal, score, target }) {
  const [wanted, best] = apart(equal, score);
  const asked = target === undefined ? `quality ${wanted}/100, the ${own(type)}'s` : `--target ${target}`;
  return `as ${FORMATS[format].name}, no file reaches ${asked} (the best reaches quality ${best}/100)`;
}

/** An image's own format, as a line names it: kind()'s "png" or "jpeg". */
export function own(type) {
  return type === "jpeg" ? "JPEG" : "PNG";
}

/**
 * Writes `bytes` to `path` only if nothing is there, not even a link or a folder, and whole or not at
 * all: null when it did; else "already" when `path` holds these very bytes, or "inTheWay".
 */
function create(path, bytes) {
  sweep(dirname(path));
  try {
    exclusive(path, bytes);
    return null;
  } catch (error) {
    // a folder that can't be written may hold the copy already
    if (error.code !== "EEXIST" && !there(path)) throw new Error(`can't write ${path}: ${plain(error)}`);
  }
  try {
    return readFileSync(path).equals(bytes) ? "already" : "inTheWay";
  } catch {
    // a folder, a link that leads nowhere, a file that can't be read
    return "inTheWay";
  }
}

/**
 * Reuses a verified WebP or AVIF preview written by `--review --format` for `bytes` at `target`, whose
 * own shrink the cache holds as `sameFormat`, together with its local cache measurements, so writing
 * copies after a review skips recompression: { equal, copy }, or null.
 */
function cachedCopyPreview(bytes, format, target, sameFormat, folders, output) {
  const equal = equalTarget(target, sameFormat);
  if (equal === null) return null;
  const ck = convertKey(bytes, equal, format);
  const copyEntry = readFirst(ck, { original: bytes.length, format, target: equal }, ...folders);
  if (copyEntry?.outcome !== "hit") return null;
  // none: convert anew
  const preview = findPreview(folders, ck, format, copyEntry.compressed, output);
  return preview && isFormat(preview, format) ? { equal, copy: { output: preview, outcome: "hit", score: copyEntry.score } } : null;
}

/** Whether `bytes` start with the magic header of `format` ("webp" or "avif"). */
function isFormat(bytes, format) {
  if (format === "webp") return bytes.length >= 12 && bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP";
  if (format === "avif") return bytes.length >= 12 && bytes.subarray(4, 8).toString("latin1") === "ftyp" && /avif|avis/.test(bytes.subarray(8, Math.min(bytes.length, 32)).toString("latin1"));
  return false;
}

/** Whether anything is at `path`, a link that leads nowhere included: no copy is written over it. */
export function there(path) {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** create()'s write: throws EEXIST when anything is at `path`. */
function exclusive(path, bytes) {
  // A folder made new beside `path`: nothing in it can be a link someone left, and a link from it
  // never crosses a filesystem. link() then fails on anything at `path`, a link that leads nowhere
  // included, and never writes through one.
  const temp = mkdtempSync(join(dirname(path), ".slimdeer-"));
  try {
    const file = join(temp, basename(path));
    writeFileSync(file, bytes);
    linkSync(file, path);
    return;
  } catch (error) {
    if (!NO_LINKS.has(error.code)) throw error;
  } finally {
    try {
      rmSync(temp, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // a virus scanner can hold the temp file a moment (Windows): what was written stands
    }
  }
  // no hard links on this filesystem: "wx" makes a new file only, and one left half written goes
  const fd = openSync(path, "wx");
  let done = false;
  try {
    writeFileSync(fd, bytes);
    done = true;
  } finally {
    closeSync(fd);
    if (!done) rmSync(path, { force: true });
  }
}
