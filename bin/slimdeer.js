#!/usr/bin/env node
// Checks or shrinks images with the same engine and targets as the lint rule, or writes WebP and AVIF
// copies of them (copies.js).
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { peakOf, pool } from "../src/batch.js";
import { fileKey } from "../src/cache.js";
import { loadConfig } from "../src/config.js";
import { FORMATS, sibling } from "../src/convert.js";
import { clash, writeCopies } from "../src/copies.js";
import { changedImages, restorable } from "../src/git.js";
import { kind } from "../src/images.js";
import { knownLine } from "../src/known.js";
import { physical } from "../src/scan.js";
import { initGuide, offerRule, quickStart } from "../src/setup.js";
import { plain, shrink } from "../src/shrink.js";
import { readFlagged } from "../src/summary.js";
import { count, pathFrom, printable, quote, restoreCommand, runner, size, underVitePlus } from "../src/text.js";

const HELP = `usage: oxlint-plugin-slimdeer IMAGE... [--target auto|T] [--format webp|avif]
       oxlint-plugin-slimdeer IMAGE -o OUT [--target auto|T]
       oxlint-plugin-slimdeer --flagged [--target auto|T]
       oxlint-plugin-slimdeer --check [PATH...] [--format webp|avif] [--json] [options]
       oxlint-plugin-slimdeer --review [PATH...] [--format webp|avif] [--open] [options]
       oxlint-plugin-slimdeer --review --flagged [--format webp|avif] [--open] [--target auto|T] [--cache-dir PATH]
       oxlint-plugin-slimdeer --init

Makes PNGs and JPEGs smaller with slimdeer, in place, at about the same visual quality, or writes
a WebP or AVIF copy of each next to it. slimdeer is lossy: the picture looks about the same, the
bytes don't. Images git can't restore are copied to node_modules/.cache/slimdeer/originals first,
where they stay until node_modules is deleted (npm ci deletes it).

  -o OUT        write to OUT, over any file there (one image only): .png/.jpg previews the shrink;
                .webp or .avif writes a copy in that format
  --format F    webp or avif: write each image as a new file next to it (hero.png ->
                hero.webp) at its shrink's quality, if smaller; keeps original. AVIF is slow
  --flagged     the images the last lint here flagged, each at the target it was measured at
  --check       measure without changing images; warms the lint's cache. With --format, compares
                each WebP or AVIF copy against its PNG or JPEG shrink at the same quality
  --json        with --check, print one JSON document on stdout instead of lines
  --review      write previews and a page to compare them with the originals; changes no image
  --open        with --review, open the page in a browser
  --target T    SSIMULACRA2 score 0-100 (90 looks identical at 1:1); auto (default) never < 70
  --jobs N      max parallel workers (default: up to 8 cores; or set SLIMDEER_JOBS)
  --init        print tailored setup instructions for oxlint, Vite+ or ESLint (changes no files)

Options for --check and --review:
  --min-saved-bytes N    smallest saving in bytes (default: 4096); with --format, beyond shrink
  --min-saved-percent N  smallest saving in percent (default: 10); with --format, of shrink size
  --exclude PATTERN      leave out a file, folder or glob (*, **, ?); repeat for more
  --cache-dir PATH       cache folder from each package (default: node_modules/.cache/slimdeer)
  --config FILE          read target, thresholds, exclude and cacheDir from an oxlint config
  --staged               measure the images staged in git (reviews need matching working copies)
  --since REF            check/review only PNGs and JPEGs added or changed since git REF
  --stdin                read image or folder paths from stdin (newline- or NUL-separated)

  --            treat all remaining arguments as image paths
  -v, --version
  -h, --help

An option's value can follow it or an = sign: --target 80 or --target=80.
--check exits 0 when no image clears both thresholds, 1 when one does, and 2 on a mistake or when
an image or folder couldn't be checked (known engine bugs aside). It reads no linter configuration
unless --config is given.
--review exits 0 when it wrote the page or found nothing to review, and 2 where --check would,
and when --flagged finds no list or an image couldn't be previewed.
Like --check, it reads no linter configuration; with --flagged, it shows what the lint flagged.
--check and --review report copies that would share an output path, and exit 2: name one with -o.
With --format, the command exits 0 when each image was written or left out for a reason it
names, 1 when one failed or another file was in the way, and 2 on a mistake. With an OUT
ending in .webp or .avif, it exits 0 only when it wrote OUT.
PNGs and JPEGs it writes are marked, so the lint rule doesn't flag them again. WebP and AVIF
files aren't marked: the rule doesn't measure those formats.`;

const CHECK_OPTIONS = {
  "--min-saved-bytes": "minSavedBytes",
  "--min-saved-percent": "minSavedPercent",
  "--exclude": "exclude",
  "--cache-dir": "cacheDir",
};
// the options that take a value, and those that take none
const VALUED = new Set(["-o", "--target", "--format", "--jobs", "--config", "--since", ...Object.keys(CHECK_OPTIONS)]);
const FLAGS = new Set(["--check", "--flagged", "--json", "--review", "--open", "--init", "--staged", "--stdin", "--help", "--version"]);
// what a mistyped option is matched with: the long ones, and what other tools call a run that changes
// nothing, with what it is here
const LONG = [...FLAGS, ...VALUED].filter((option) => option.startsWith("--"));
const ALIASES = { "--dry-run": "--check" };
// options people type without their dashes (slimdeer check): a mistake where no file here has that name
const BARE = new Set(["check", "review", "flagged", "help", "version", "open", "json", "format", "target", "init"]);
// The format an -o file's extension names: the image's own (a preview of its shrink), or a copy's
const NAMED = { ".png": "png", ".apng": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".webp": "webp", ".avif": "avif" };
// What --flagged finds where no lint left a list: none ran here (or one ran in a folder above), eslint
// ran with --cache, or a lint here flagged nothing and had no cache folder to leave an empty list in.
const NO_LIST = `no list of flagged images here: lint in this folder first (${underVitePlus() ? "vp lint" : "npx oxlint"}, or eslint without --cache); if a lint here flagged no image, there is nothing to do`;

// A reader that stops early (| head) closes the pipe: the printing stops there, but the work goes on.
// Each image is written whole, one by one, and a list shrunk halfway without a word would be worse.
// The exit code is still the work's. (Windows says EOF where others say EPIPE.)
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error) => {
    if (error.code !== "EPIPE" && error.code !== "EOF") throw error;
  });
}

async function main(args) {
  // run bare, it says what it does and where to start
  if (args.length === 0) {
    console.error(start());
    return 2;
  }
  const inputs = [];
  let ended = Infinity; // how many inputs came before a --, after which each is a path
  let output;
  let format;
  let target;
  let targeted = false;
  let maxWorkers;
  let configFile;
  let since;
  let staged = false;
  let fromStdin = false;
  let init = false;
  let fromLint = false;
  let checking = false;
  let json = false;
  let reviewing = false;
  let open = false;
  const checkOptions = {};
  for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    let value;
    if (arg === "--") {
      ended = inputs.length;
      inputs.push(...args.slice(i + 1));
      break;
    }
    // --target=80, as linters take their options
    const joined = /^(--[a-z-]+)=(.*)$/s.exec(arg);
    if (joined && FLAGS.has(joined[1])) return fail(`${joined[1]} takes no value`);
    if (joined && VALUED.has(joined[1])) [, arg, value] = joined;
    if (arg === "-h" || arg === "--help") {
      console.log(HELP);
      return 0;
    }
    if (arg === "-v" || arg === "--version") {
      console.log(version());
      return 0;
    }
    if (arg === "--flagged") fromLint = true;
    else if (arg === "--check") checking = true;
    else if (arg === "--json") json = true;
    else if (arg === "--review") reviewing = true;
    else if (arg === "--open") open = true;
    else if (arg === "--init") init = true;
    else if (arg === "--staged") staged = true;
    else if (arg === "--stdin") fromStdin = true;
    else if (VALUED.has(arg)) {
      if (value === undefined) {
        value = args[++i];
        if (value === undefined || value.startsWith("--") || ["-h", "-v", "-o"].includes(value)) return fail(`${arg} needs a value`);
      }
      // empty either way, as a script's unset variable gives it (-o "$OUT"): else -o "" blames the image
      if (value === "") return fail(`${arg} needs a value`);
      if (arg === "-o") output = value;
      else if (arg === "--format") {
        format = value.toLowerCase();
        if (!Object.hasOwn(FORMATS, format)) return fail(`--format must be webp or avif, not ${value} (without --format, each image keeps its own format)`);
      } else if (arg === "--target") {
        targeted = true;
        target = value === "auto" ? undefined : Number(value);
        if (target !== undefined && !(value.trim() !== "" && target >= 0 && target <= 100)) return fail(`--target must be auto or a number from 0 to 100, not ${value}`);
      } else if (arg === "--jobs") {
        const number = Number(value);
        if (!(value.trim() !== "" && Number.isSafeInteger(number) && number >= 1)) return fail(`--jobs must be a positive integer, not ${value}`);
        maxWorkers = number;
      } else if (arg === "--config" || arg === "--since") {
        if (!value.trim() || value.startsWith("--")) return fail(`${arg} needs a value`);
        if (arg === "--config") configFile = value;
        else since = value;
      } else if (arg === "--exclude" || arg === "--cache-dir") {
        if (!value.trim() || value.startsWith("--")) return fail(`${arg} needs a value`);
        if (arg === "--exclude") (checkOptions.exclude ??= []).push(value);
        else checkOptions.cacheDir = value;
      } else {
        const number = Number(value);
        const valid = value.trim() !== "" && Number.isFinite(number) && number >= 0 &&
          (arg === "--min-saved-bytes" ? Number.isSafeInteger(number) : number <= 100);
        if (!valid) return fail(`${arg} must be ${arg === "--min-saved-bytes" ? "a nonnegative integer" : "a number from 0 to 100"}, not ${value}`);
        checkOptions[CHECK_OPTIONS[arg]] = number;
      }
    } else if (arg.startsWith("-") && arg !== "-") return fail(unknown(arg, args.includes("--") ? args.slice(0, args.indexOf("--")) : args));
    else inputs.push(arg);
  }
  // before any work: `slimdeer a.png check` would shrink a.png, then say check is missing. One whose
  // option is given (--check check) is a path, which the run then says is missing
  const given = (word) => args.some((arg) => arg === `--${word}` || arg.startsWith(`--${word}=`));
  const word = inputs.slice(0, ended).find((input) => BARE.has(input) && !existsSync(input) && !given(input));
  if (word) return fail(`${word} is not a file here; did you mean --${word}?`);
  if (init) {
    if (checking || reviewing || fromLint || output !== undefined || format || json || open || staged || since !== undefined || fromStdin || configFile !== undefined || maxWorkers !== undefined || targeted || inputs.length || Object.keys(checkOptions).length) {
      return fail("--init cannot be combined with other options or paths");
    }
    console.log(initGuide());
    return 0;
  }
  const sources = [staged && "--staged", since !== undefined && "--since", fromStdin && "--stdin"].filter(Boolean);
  if (sources.length > 1) return fail("--staged, --since and --stdin cannot be combined");
  if (sources.length && !(checking || reviewing)) return fail(`${sources[0]} requires --check or --review`);
  if (sources.length && (fromLint || inputs.length)) return fail(`${sources[0]} cannot be combined with --flagged or image paths`);
  if (configFile !== undefined && !(checking || reviewing)) return fail("--config requires --check or --review");
  if (configFile !== undefined && fromLint) return fail("--config cannot be combined with --flagged");
  if (configFile !== undefined) {
    let loaded;
    try {
      loaded = loadConfig(configFile);
    } catch (error) {
      return fail(plain(error));
    }
    if (!targeted && "target" in loaded) target = loaded.target;
    if (checkOptions.minSavedBytes === undefined && loaded.minSavedBytes !== undefined) checkOptions.minSavedBytes = loaded.minSavedBytes;
    if (checkOptions.minSavedPercent === undefined && loaded.minSavedPercent !== undefined) checkOptions.minSavedPercent = loaded.minSavedPercent;
    if (checkOptions.cacheDir === undefined && loaded.cacheDir !== undefined) checkOptions.cacheDir = loaded.cacheDir;
    if (loaded.exclude?.length) checkOptions.exclude = [...loaded.exclude, ...(checkOptions.exclude ?? [])];
  }
  let source;
  let targetInputs = inputs;
  if (staged || since !== undefined) {
    const found = changedImages(process.cwd(), { staged, since });
    if (found.error) {
      console.error(printable(`oxlint-plugin-slimdeer: ${found.error}`));
      return 2;
    }
    if (found.index) checkOptions.index = found.index;
    targetInputs = found.files;
    source = staged ? "staged changes" : `changes since ${since}`;
  } else if (fromStdin) {
    targetInputs = readStdinPaths();
    source = "stdin";
  }
  if (reviewing) {
    if (checking || output !== undefined || json) return fail("--review cannot be combined with --check, -o or --json");
    let flagged;
    if (fromLint) {
      if (inputs.length) return fail("--flagged takes no images and no -o");
      // the lint chose the images by its own thresholds and exclusions
      if (["exclude", "minSavedBytes", "minSavedPercent"].some((option) => option in checkOptions)) return fail("--review --flagged cannot be combined with --exclude, --min-saved-bytes or --min-saved-percent");
      const list = readFlagged(process.cwd());
      if (!list) {
        console.error(`oxlint-plugin-slimdeer: ${NO_LIST}`);
        return 2;
      }
      // a --target given here wins over the lint's, as with --flagged, and so does a --cache-dir over
      // the folder the lint measured into
      flagged = list.map(({ file, target: own, key, cacheDir, changed }) => ({
        file, target: targeted ? target : own, cacheDir: checkOptions.cacheDir ?? cacheDir, changed,
        lint: key && { key, target: own },
      }));
    }
    try {
      // the review page (review.js) loads only when asked for
      const { review } = await import("../src/review.js");
      const paths = source !== undefined ? targetInputs : targetInputs.length ? targetInputs : ["."];
      return await review(paths, { ...checkOptions, target, open, flagged, format, jobs: maxWorkers, source });
    } catch (error) {
      console.error(printable(`oxlint-plugin-slimdeer: ${plain(error)}`));
      return 2;
    } finally {
      checkOptions.index?.close();
    }
  }
  if (open) return fail("--open requires --review");
  if (checking) {
    if (fromLint || output !== undefined) return fail("--check cannot be combined with --flagged or -o");
    try {
      const { check } = await import("../src/check.js");
      const paths = source !== undefined ? targetInputs : targetInputs.length ? targetInputs : ["."];
      return await check(paths, { ...checkOptions, target, json, format, jobs: maxWorkers, source });
    } catch (error) {
      console.error(printable(`oxlint-plugin-slimdeer: ${plain(error)}`));
      return 2;
    } finally {
      checkOptions.index?.close();
    }
  }
  // each copy needs its own change in the code, which the review page lets a person choose
  if (fromLint && format) return fail(`--flagged --format would write a new file for every image the lint flagged, and each one needs a change in the code: review them first with ${runner()} --review --flagged --format ${format}, and run the command the page gives`);
  if (json) return fail("--json requires --check");
  if (Object.keys(checkOptions).length) return fail("--min-saved-bytes, --min-saved-percent, --exclude and --cache-dir require --check or --review");
  if (fromLint && (inputs.length || output !== undefined)) return fail("--flagged takes no images and no -o");
  if (!fromLint && inputs.length === 0) return fail("no image given");
  if (output !== undefined && inputs.length > 1) {
    // OUT.webp asks for copies, but without -o only --format writes them: the images alone are shrunk in place
    const asked = format ?? NAMED[extname(output).toLowerCase()];
    const without = Object.hasOwn(FORMATS, asked) ? `each image's ${FORMATS[asked].name} copy is written next to it${format ? "" : ` with --format ${asked}`}` : "each image is written in place";
    return fail(`-o takes one image; without it, ${without}`);
  }
  if (output !== undefined && folder(output)) {
    // with --format, the copy's name; else the image's, which in its own folder (however it's spelled
    // or linked) would write over it
    const example = join(output, basename(format ? sibling(inputs[0], format) : inputs[0])).split(sep).join("/");
    const own = !format && physical(output) === physical(dirname(resolve(inputs[0])));
    return fail(`-o ${output} is a folder: give the file to write${own ? "" : `, like -o ${quote(example)}`}`);
  }
  // -o is for a new file: the image itself, through a link or in another letter case (macOS,
  // Windows), would be written over, and its in-place checks skipped (shrink.js)
  if (output !== undefined && physical(resolve(output)) === physical(resolve(inputs[0]))) {
    return fail(`-o ${output} is ${inputs[0]} itself: give another name, or leave out -o to shrink it in place`);
  }
  if (output !== undefined) {
    // OUT's extension says what to write, so a PNG never lands under a JPEG's name
    const named = NAMED[extname(output).toLowerCase()];
    if (format && named && named !== format) return fail(`--format ${format} and -o ${output} name different formats: give one of them`);
    if (Object.hasOwn(FORMATS, named)) format = named;
    else {
      const type = kindOf(inputs[0]);
      if (type && type !== named) return fail(`-o ${output}: ${inputs[0]} is a ${type === "png" ? "PNG, so OUT must end in .png" : "JPEG, so OUT must end in .jpg or .jpeg"}, or in .webp or .avif to write that format`);
    }
  }
  if (format) {
    const images = once(inputs.map((input) => ({ input }))).map(({ input }) => input);
    const mistake = output === undefined && clash(images, format);
    if (mistake) return fail(mistake);
    return writeCopies(images, { format, target, output, jobs: maxWorkers });
  }

  const flagged = fromLint ? readFlagged(process.cwd()) : null;
  if (fromLint && !flagged) {
    console.error(`oxlint-plugin-slimdeer: ${NO_LIST}`);
    return 1;
  }
  if (fromLint && flagged.length === 0) {
    console.log("the last lint here left no images to shrink with --flagged");
    return 0;
  }
  // an image changed since the lint isn't the one it flagged (summary.js): left as it is
  const changed = fromLint ? flagged.filter((image) => image.changed) : [];
  for (const { file } of changed) console.error(printable(`${pathFrom(process.cwd(), file)}: changed since the last lint here; left as is (lint again to check it)`));
  // each image, the path to show for it, and its target: a --target given here wins over the lint's.
  // Older lists lack a key. For those, guard the bytes present as this run starts.
  const jobs = once(
    fromLint
      ? flagged.filter((image) => !image.changed).map(({ file, key, target: own }) => ({
        input: pathFrom(process.cwd(), file), target: targeted ? target : own,
        lint: { key: key ?? fileKey(file, own)?.key, target: own },
      }))
      : inputs.map((input) => ({ input, target })),
  );
  if (jobs.length === 0) return 1;

  // the copies and images are named as the disk spells them, so the folder they're named from is too:
  // Windows keeps the current folder as it was typed (a short name like RUNNER~1, a subst drive), and
  // that spelling would put ../../.. before each
  const here = physical(process.cwd());
  // Written over in place, an image is copied first (shrink.js) unless git can give back its bytes
  // as they are now (git.js): `committed` is their SHA-256
  const answers = output === undefined ? restorable(jobs.map(({ input }) => resolve(input))) : new Map();
  const committed = (input) => answers.get(resolve(input))?.committed;
  const kept = []; // the copy of each image whose original this run kept
  // how to put a kept original back, after the image's own line and on stdout with it: a script that
  // keeps the results keeps this too
  const sayKept = (input, copy) => {
    // each as the disk spells it, and an image reached through a link as the file it leads to, which
    // git was asked about, and which cp and Copy-Item then write rather than the link
    copy = physical(copy);
    kept.push(copy);
    // named as its copy is: shrink() names the copy as the disk spells the image, which physical()
    // alone didn't give on Windows runners (Logo.png typed for logo.png kept its typed case there)
    const image = pathFrom(here, join(dirname(physical(resolve(input))), basename(copy)));
    const reason = answers.get(resolve(input))?.reason ?? "changed since the last commit";
    const { text, shell } = restoreCommand(pathFrom(here, copy), image);
    console.log(printable(`slimdeer: git can't restore ${image} (${reason}), so its original is kept; to put it back, run${shell}: ${text}`));
  };

  // one image runs here; several run on a pool of engines, one per core, each line printed as it lands
  if (jobs.length === 1) {
    const [{ input, target, lint }] = jobs;
    try {
      const result = shrink(input, output ?? input, target, lint, committed(input));
      // with -o, say where it wrote, so a preview doesn't read like an in-place write
      console.log(printable(`${output === undefined ? input : `${input} → ${output}`}: ${result.text}`));
      if (result.kept) sayKept(input, result.kept);
      // -o's file is a preview: the image is as it was. --flagged read the list a lint here left.
      if (output === undefined && result.written) offerRule(fromLint ? { linted: true } : {});
      return changed.length ? 1 : 0;
    } catch (error) {
      console.error(printable(`${input}: ${failure(error, target, output === undefined ? "left as is" : "nothing written")}`));
      return 1;
    }
  }
  console.error(`slimdeer: shrinking ${count(jobs.length, "image")} in place (lossy; git can undo committed images, and any other is copied first)`);
  let status = changed.length ? 1 : 0;
  let finished = 0;
  let original = 0;
  let compressed = 0;
  let shrunk = 0;
  const report = (input, result, target) => {
    const step = `[${++finished}/${jobs.length}] ${input}`;
    if (result.error) {
      console.error(printable(`${step}: ${failure(result, target, "left as is")}`));
      status = 1;
      return;
    }
    console.log(printable(`${step}: ${result.text}`));
    if (result.kept) sayKept(input, result.kept);
    if (result.written) {
      shrunk++;
      original += result.original;
      compressed += result.written;
    }
  };
  const work = [];
  for (const { input, target, lint } of jobs) {
    let bytes;
    try {
      bytes = readFileSync(input);
    } catch (error) {
      report(input, { error: plain(error) });
      continue;
    }
    // the pool goes by file size, the best guess of an image's time (batch.js)
    work.push({ input, size: bytes.length, peak: peakOf(bytes), message: { file: input, target, out: input, lint, committed: committed(input) } });
  }
  try {
    await pool(work, { workers: maxWorkers, done: (job, result) => report(job.input, result, job.message.target) });
  } catch (error) {
    console.error(printable(`oxlint-plugin-slimdeer: ${plain(error)}`));
    return 1;
  }
  if (shrunk) {
    // each package keeps its own: one folder is named, several are each package's
    const folders = new Set(kept.map((copy) => dirname(dirname(copy))));
    const where = folders.size === 1 ? pathFrom(here, [...folders][0]) : "each package's node_modules/.cache/slimdeer/originals";
    const originals = kept.length ? `; kept ${count(kept.length, "original")} in ${where}` : "";
    // a lint here left the list it flagged, and linting again shows what's left. Without one, the lines
    // above are the answer: --check counts an image this command wrote as already optimized, without
    // measuring it again, so it would confirm nothing.
    const linted = fromLint || readFlagged(process.cwd()) !== null;
    console.error(printable(`slimdeer: ${count(shrunk, "image")}, ${size(original)} → ${size(compressed)} (${size(original - compressed)} smaller)${originals}.${linted ? " Lint again to check." : ""}`));
    offerRule({ linted });
  }
  return status;
}

/**
 * Why an image wasn't shrunk at `target`, from an error or a worker's { error, known }: a known bug of
 * the engine said plainly, with what was done instead (`left`), else as the error says it. Either
 * way the command exits 1, as for an image slimdeer turns down (a CMYK JPEG): it was asked to shrink
 * that image and couldn't, though nothing is wrong with it. --format, whose work includes the images
 * it leaves out for a reason it names (no copy reaching the quality, say), takes a known bug as one
 * of those (convert.js), so there only -o's file makes it exit 1.
 */
function failure(cause, target, left) {
  if (cause?.known) return knownLine(cause.known, target, { instead: left, writes: true });
  return typeof cause?.error === "string" ? cause.error : plain(cause);
}

/** Each image once: overlapping globs or ./ forms would shrink it twice, the second time lossily. */
function once(jobs) {
  const seen = new Set();
  return jobs.filter(({ input }) => {
    // as the filesystem spells it, so Logo.png and logo.png are one image on macOS and Windows; a
    // missing file is reported when it's read
    const path = physical(resolve(input));
    if (seen.has(path)) return false;
    seen.add(path);
    return true;
  });
}

/** "png", "jpeg", or null for a file that is neither or can't be read, which the work then says. */
function kindOf(path) {
  try {
    return kind(readFileSync(path));
  } catch {
    return null;
  }
}

function folder(path) {
  try {
    return statSync(path).isDirectory();
  } catch {
    // a new file
    return false;
  }
}

/** The package's version, as --version prints it. */
function version() {
  return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
}

/** What the command says run bare: what it does, the commands to start with, and the lint rule's quick start. */
function start() {
  const commands = [
    ["--review --open", "show each image before and after, on a page"],
    ["--check", "list them here"],
    ["IMAGE...", "shrink images in place (lossy)"],
    ["--help", "every option"],
  ].map(([args, what]) => [`${runner()} ${args}`, what]);
  // in columns, however long the runner is (vp exec under Vite+)
  const width = Math.max(...commands.map(([command]) => command.length));
  return [
    `oxlint-plugin-slimdeer ${version()}`,
    "Finds PNGs and JPEGs that could be at least 4 KiB and 10% smaller at about the same visual",
    "quality. It changes no image until you run a shrink command.",
    "",
    ...commands.map(([command, what]) => `  ${command.padEnd(width)}   ${what}`),
    "",
    "The lint rule, for your editor and pull requests:",
    quickStart(),
  ].join("\n");
}

/**
 * What an unknown option gets: with the known one it's two edits or fewer from, if there is one.
 * `options` are the arguments before any --.
 */
function unknown(arg, options) {
  // --taget=80 is --taget mistyped
  const name = arg.split("=")[0];
  let nearest;
  let fewest = 3;
  for (const option of [...LONG, ...Object.keys(ALIASES)]) {
    // lengths further apart take more edits than that
    if (Math.abs(name.length - option.length) >= fewest) continue;
    const n = edits(name, option);
    if (n < fewest) [nearest, fewest] = [option, n];
  }
  if (nearest === undefined) return `unknown option ${arg}`;
  if (!ALIASES[nearest]) return `unknown option ${arg}; did you mean ${nearest}?`;
  // a run that changes no image, which the options given here can be combined with
  const given = ["--check", "--review"].find((option) => options.includes(option));
  if (given) return `unknown option ${arg}; leave it out: ${given} changes no image`;
  if (options.includes("-o")) return `unknown option ${arg}; leave it out: with -o, only OUT is written, and the image stays as it is`;
  if (options.includes("--flagged")) return `unknown option ${arg}; did you mean --review --flagged? It shows what the lint flagged and changes no image.`;
  return `unknown option ${arg}; did you mean ${ALIASES[nearest]}? It measures and changes no image.`;
}

/** How many edits turn `a` into `b`: a character added, removed or changed, or two next to each other swapped (--chekc). */
function edits(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Reads paths from stdin, NUL-separated if any NUL is present, else one per line. */
function readStdinPaths() {
  const raw = readFileSync(0, "utf8");
  if (raw.includes("\0")) return raw.split("\0").filter(Boolean);
  return raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

/** A mistake in the arguments: said in one line, which the usage would scroll away. */
function fail(message) {
  console.error(`oxlint-plugin-slimdeer: ${printable(message)}\nRun ${runner()} --help to see every option.`);
  return 2;
}

process.exitCode = await main(process.argv.slice(2));
