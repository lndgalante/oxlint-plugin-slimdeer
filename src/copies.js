// What the command does with --format, and with -o OUT.webp or OUT.avif: writes each image's copy
// (convert.js) on the worker pool, says how each copy
// compares with the image's own shrink; then lists the lines of code that still name each original
// (mentions.js), as the copies help only once the code uses them. Nothing already there is replaced.
import { readdirSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { eachImage } from "./batch.js";
import { cautions, FORMATS, inPlace, rootOf, sibling } from "./convert.js";
import { builtBy, mentions, ORDER } from "./mentions.js";
import { CASELESS, physical } from "./paths.js";
import { SLOW } from "./progress.js";
import { belowReview, count, literal, pathFrom, plain, printable, size } from "./text.js";

// the folders a site serves as they are, where other sites and emails may link to an image
const PUBLIC = ["public", "static"];
const LINES = 10; // code lines listed after writing
const PLACES = 5; // Markdown places listed after writing
const NAMES = 3; // images named in the line for those no file names
// a file with a copy's extension gets no copy (it's no PNG or JPEG, or it's named like its own copy)
const COPIES = new Set(Object.values(FORMATS).map(({ extension }) => extension));

/** Why two of `images` can't both get a copy in `format` next to them: the usage mistake, or null. */
export function clash(images, format) {
  const seen = new Map();
  for (const image of images) {
    // a second run over public/* finds the first one's copies: they're no reason to stop
    if (COPIES.has(extname(image).toLowerCase())) continue;
    const first = firstCopy(seen, copyOf(image, format), image);
    if (first) return `${first} and ${image} would both be written as ${copyOf(first, format)}: convert one of them with -o`;
  }
  return null;
}

/** Remember a copy by its destination. If another image claimed it, return that entry. */
export function firstCopy(seen, output, image, entry = image) {
  const folder = physical(dirname(resolve(output)));
  const remember = (name) => {
    const path = join(folder, name);
    const key = CASELESS ? path.toLowerCase() : path;
    const first = seen.get(key);
    if (!first) seen.set(key, entry);
    return first === entry ? undefined : first;
  };
  const name = basename(output);
  const first = remember(name);
  const normal = name.normalize();
  if (first || normal === name) return first;
  // Probe with the existing image: APFS aliases composed and decomposed names, ext4 can hold both.
  const source = basename(image);
  if (physical(join(folder, source)) === physical(join(folder, source.normalize()))) return remember(normal);
}

/**
 * Writes `images` (as typed, each once) as `format` at `target` (a score, or undefined for
 * automatic): each next to itself, or, with `output` (-o), the one image to that file. Prints a line
 * per image, then what still names the originals. Resolves the exit code: with `output`, 0 only when
 * it wrote that file; with `proofs` (--reviewed), 0 only when each image has its copy; else 0 when each
 * image was written or left out for a reason it named.
 */
export async function writeCopies(images, { format, target, output, jobs: maxWorkers, proofs }) {
  const { name } = FORMATS[format];
  const mode = output === undefined ? "sibling" : "named";
  const several = images.length > 1;
  if (several) console.error(`slimdeer: writing ${count(images.length, "image")} as ${name} next to their originals, which stay as they are${format === "avif" ? `; ${SLOW}` : ""}`);
  else if (format === "avif") console.error(`slimdeer: ${SLOW}`);
  // a framework that converts images is said before the work, which AVIF makes long
  for (const note of cautions(images.map(rootOf), format, [])) console.error(printable(note));

  let status = 0;
  let finished = 0;
  const written = []; // { image, out, result }
  const copied = []; // the images whose copy is there now, written by this run or before
  const report = (image, out, result) => {
    const line = `${several ? `[${++finished}/${images.length}] ` : ""}${image}`;
    if (result.status === "written" || result.status === "already") {
      console.log(printable(`${line} → ${out}: ${result.status === "written" ? result.text : "already written; left as is"}`));
      copied.push(image);
      if (result.status === "written") written.push({ image, out, result });
      return;
    }
    // an image left out for a reason is part of the work with --format, but -o asked for that file, and
    // a command copied from a review for copies its page showed
    const failed = result.status !== "left" || mode === "named" || proofs !== undefined;
    const why = result.error ?? `not written: ${result.status === "left" ? result.reason : `${out} exists already; move it, or name another file with -o`}`;
    (failed ? console.error : console.log)(printable(`${line}: ${why}`));
    if (failed) status = 1;
  };

  const jobs = images.map((image) => {
    const out = several || output === undefined ? copyOf(image, format) : output;
    return { image, out, file: image, message: { file: image, target, format, out, mode, reviewed: proofs?.get(image) } };
  });
  const died = await eachImage(jobs, { done: (job, result) => report(job.image, job.out, result), format, workers: maxWorkers });
  if (died) {
    // an engine died: the copies written before are there all the same, and still need the code changed
    console.error(printable(`oxlint-plugin-slimdeer: ${plain(died)}`));
    status = 1;
  }

  // in the order given, not the order the engines finished in
  const given = (a, b) => images.indexOf(a) - images.indexOf(b);
  written.sort((a, b) => given(a.image, b.image));
  copied.sort(given);
  const notes = [...afterwards(written, { name, mode, target }), ...cautions([], format, copied)];
  for (const note of notes) console.error(printable(note));
  return status;
}

/**
 * What to do now that the copies in `written` are there, as stderr lines: with several, their sizes
 * in all; then the lines of code that still name the originals, or that none does. With -o, a copy
 * bigger than the image's shrink gets the command that shrinks it instead (convert.js inPlace()), or
 * nothing more for an image that shrink would leave as it is.
 */
function afterwards(written, { name, mode, target }) {
  if (written.length === 0) return [];
  if (mode === "named" && written[0].result.base < written[0].result.written) {
    const [{ image, result }] = written;
    const { shrink, review, refused } = inPlace(image, target, result.sameFormat, result.original);
    if (refused) return [];
    // below quality 80, the page that shows that shrink comes first, as in a warning
    if (review) return [`slimdeer: to see ${image} shrunk in place first${belowReview(1, 1)}, run${review.shell}: ${review.text}`, `slimdeer: then, to shrink it in place (lossy, so commit first), run${shrink.shell}: ${shrink.text}`];
    return [`slimdeer: to shrink ${image} in place instead, run${shrink.shell}: ${shrink.text}`];
  }
  const notes = [];
  if (written.length > 1) {
    const sum = (bytes) => size(written.reduce((total, { result }) => total + bytes(result), 0));
    notes.push(`slimdeer: wrote ${count(written.length, `${name} file`)}, ${sum((result) => result.original)} → ${sum((result) => result.written)} in all (shrunk in place at the same quality, they would be ${sum((result) => result.base)}). The originals are still there.`);
  }
  const cwd = process.cwd();
  const found = new Map(); // "file:line" -> the mention: a line that names two originals is listed once
  const diagrams = []; // the images that hold a diagram, which their copies lack
  const named = []; // { path, root } of the other originals some line names
  const built = new Map(); // a file that may build paths of originals no line names -> those originals
  const unnamed = []; // the others nothing here leads to
  for (const { image, result } of written) {
    const path = resolve(image);
    const root = rootOf(image);
    const lines = mentions(path, root, PUBLIC);
    for (const mention of lines) found.set(`${mention.file}:${mention.line}`, mention);
    const page = lines.length ? null : builtBy(path, root, PUBLIC);
    if (page) built.set(page, [...(built.get(page) ?? []), image]);
    if (result.diagram) diagrams.push(image);
    else if (lines.length) named.push({ path, root });
    else if (!page) unnamed.push(image);
  }
  const elsewhere = [...built].map(([page, images]) => {
    const [paths, files, originals] = images.length === 1 ? ["path", "file", "original"] : ["paths", "files", "originals"];
    const goes = images.every((image) => diagrams.includes(image)) ? "" : ` before you delete the ${originals}`;
    return `slimdeer: the ${paths} of ${listed(images)} may be built in ${pathFrom(cwd, page)}; if so, point that code at the new ${files}${goes}.`;
  });
  if (unnamed.length) elsewhere.push(`slimdeer: no file here names ${listed(unnamed)}; something outside this project may (a CMS, an email, another site), so keep ${unnamed.length === 1 ? "it" : "them"} until you know.`);
  if (diagrams.length) {
    const [it, holds, lacks] = diagrams.length === 1 ? ["it", "diagram inside it", "file lacks"] : ["them", "diagrams inside them", "files lack"];
    elsewhere.push(`slimdeer: keep ${listed(diagrams)} even if nothing uses ${it}: draw.io or Excalidraw can still edit the ${holds}, which the ${name} ${lacks}.`);
  }
  if (found.size === 0) return [...notes, ...elsewhere];

  const rank = (file) => ORDER.indexOf(extname(file).toLowerCase());
  const sorted = [...found.values()].sort((a, b) => rank(a.file) - rank(b.file) || (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  const place = ({ file, line }) => `${pathFrom(cwd, file)}:${line}`;
  const code = sorted.filter((mention) => !mention.markdown);
  const docs = sorted.filter((mention) => mention.markdown);
  // the lines listed, or with no code line, the Markdown places
  const lines = code.length || docs.length;
  if (written.length === 1) {
    const [{ out }] = written;
    const at = mode === "named" ? out : basename(out);
    notes.push(`slimdeer: ${written[0].image} is still there, and ${lines === 1 ? "this line still names it; point it" : "these lines still name it; point them"} at ${at}:`);
  } else {
    notes.push(`slimdeer: ${lines === 1 ? "this line still names an original; point it" : "these lines still name the originals; point each one"} at its new file:`);
  }
  const shown = code.slice(0, LINES);
  const width = Math.max(...shown.map((mention) => place(mention).length));
  for (const mention of shown) notes.push(`  ${place(mention).padEnd(width)}  ${mention.text}`);
  if (code.length > LINES) {
    const more = `  and ${count(code.length - LINES, "more line")}`;
    if (written.length > 1) notes.push(more);
    else {
      // fixed strings: a name is no pattern ([1].png); after -e, -x.png needs no ./, which no line
      // holds. Quoted on Windows, it's PowerShell's quoting, and the line says so, as the commands do.
      const name = literal(basename(written[0].image));
      const shell = process.platform === "win32" && name.startsWith("'") ? ", in PowerShell" : "";
      notes.push(`${more}${shell}: git grep -nF -e ${name}`);
    }
  }
  if (docs.length) {
    const places = docs.slice(0, PLACES).map(place).join(", ");
    notes.push(`  ${code.length ? "and " : ""}${count(docs.length, "mention")} in Markdown: ${places}${docs.length > PLACES ? `, and ${docs.length - PLACES} more` : ""}`);
  }
  if (named.length === 0) return [...notes, ...elsewhere];
  // a site serves these folders as they are: a link from elsewhere breaks when the file goes
  const top = ({ path, root }) => relative(root, path).split(sep)[0];
  const served = PUBLIC.filter((dir) => named.some((image) => (CASELESS ? top(image).toLowerCase() : top(image)) === dir));
  const linked = served.length ? `; other sites, emails and share previews may link to files in ${served.map((dir) => `${dir}/`).join(" and ")}.` : ".";
  notes.push(`slimdeer: delete ${written.length === 1 ? written[0].image : "an original"} only once nothing uses it${linked}`);
  return [...notes, ...elsewhere];
}

/** `images` in a line, each after `separator`: the first NAMES, then how many more. */
export function listed(images, separator = ", ") {
  const more = images.length - NAMES;
  return `${images.slice(0, NAMES).join(separator)}${more > 0 ? `${separator}and ${more} more` : ""}`;
}

const folders = new Map(); // folder -> the names in it, read once

/**
 * Where the copy of `image` (as typed) in `format` goes: next to it, under its name as its folder
 * spells it, so HERO.PNG typed for hero.png on macOS or Windows gets hero.webp, which code on a
 * server that tells letter case apart can reach.
 */
export function copyOf(image, format) {
  let name = basename(image);
  if (CASELESS) {
    const folder = dirname(resolve(image));
    if (!folders.has(folder)) {
      try {
        folders.set(folder, readdirSync(folder));
      } catch {
        // no such folder: the image is reported missing when it's read
        folders.set(folder, []);
      }
    }
    const names = folders.get(folder);
    if (!names.includes(name)) name = names.find((entry) => entry.toLowerCase() === name.toLowerCase()) ?? name;
  }
  return sibling(image.slice(0, image.length - basename(image).length) + name, format);
}
