#!/usr/bin/env node
// Checks or shrinks images with the same engine and targets as the lint rule, or writes WebP and AVIF
// copies of them (copies.js).
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { fileKey } from "../src/cache.js";
import { loadConfig } from "../src/config.js";
import { FORMATS, sibling } from "../src/convert.js";
import { clash, writeCopies } from "../src/copies.js";
import { readFlagged } from "../src/flagged.js";
import { changedImages } from "../src/git.js";
import { kind } from "../src/images.js";
import { must, THRESHOLDS, valid } from "../src/options.js";
import { physical } from "../src/paths.js";
import { verifyReview } from "../src/previews.js";
import { initCi, initGuide, quickStart, writeInit, writeSkill } from "../src/setup.js";
import { shrinkImages } from "../src/shrinks.js";
import { oxlintCommand, pathFrom, plain, printable, quote, runner } from "../src/text.js";
import { SCHEMA, VERSION } from "../src/version.js";
import { command, guard, json } from "../src/workflow.js";

const HELP = `usage: oxlint-plugin-slimdeer IMAGE... [--target auto|T] [--format webp|avif]
       oxlint-plugin-slimdeer IMAGE -o OUT [--target auto|T] [--json]
       oxlint-plugin-slimdeer --flagged [--target auto|T]
       oxlint-plugin-slimdeer --check [PATH...] [--format webp|avif] [--json|--github] [options]
       oxlint-plugin-slimdeer --review [PATH...] [--format webp|avif] [--open] [--serve] [options]
       oxlint-plugin-slimdeer --review --flagged [--format webp|avif] [--open] [--serve] [--target auto|T] [--cache-dir PATH]
       oxlint-plugin-slimdeer --init [--write] [--ci | --skill [--force]]

Makes PNGs and JPEGs smaller with slimdeer, in place, at about the same visual quality, or writes
a WebP or AVIF copy of each next to it. slimdeer is lossy: the picture looks about the same, the
bytes don't. Images git can't restore are copied to node_modules/.cache/slimdeer/originals first,
where they stay until node_modules is deleted (npm ci deletes it).

  -o OUT        write to OUT, over any file there (one image only): .png/.jpg previews the shrink
                (an OUT git can't restore is copied first); .webp/.avif writes a copy in that format
  --format F    webp or avif: write each image as a new file next to it (hero.png ->
                hero.webp) at its shrink's quality, if smaller; keeps original. AVIF is slow
  --flagged     the images the last lint here flagged, each at the target it was measured at
  --check       measure without changing images; warms the lint's cache. With --format, compares
                each WebP or AVIF copy against its PNG or JPEG shrink at the same quality
  --json        with --check or -o, one JSON document on stdout, even on error (--github: PR notes)
  --review      write previews and a page to compare them with the originals; changes no image
  --open        with --review, open the page in a browser (--serve adds 1-click local shrinking)
  --lint-id ID  use --flagged only if the list still matches this lint summary
  --reviewed ID verify the paths, sources and previews in a command copied from --review
  --target T    SSIMULACRA2 score 0-100 (90 looks identical at 1:1); auto (default) never < 70
  --jobs N      max parallel workers (default: up to 8 cores; or set SLIMDEER_JOBS)
  --init        setup for oxlint, Vite+, ESLint or Biome (--write edits config; --skill adds skill)
  --init --ci   print a read-only GitHub PR workflow (--write creates .github/workflows/images.yml)

Options for --check and --review:
  --min-saved-bytes N    smallest saving in bytes (default: ${THRESHOLDS.minSavedBytes}); with --format, beyond shrink
  --min-saved-percent N  smallest saving in percent (default: ${THRESHOLDS.minSavedPercent}); with --format, of shrink size
  --exclude PATTERN      leave out a file, folder or glob (*, **, ?); repeat for more
  --cache-dir PATH       cache folder from each package (default: node_modules/.cache/slimdeer)
  --config FILE          read rule options, cacheDir and source link settings from oxlint JSON
  --staged               measure the images staged in git (reviews need matching working copies)
  --since REF            check/review only PNGs and JPEGs added or changed since git REF
  --stdin                read image or folder paths from stdin (newline- or NUL-separated)

  --            treat all remaining arguments as image paths
  -v, --version                 -h, --help

An option's value can follow it or an = sign: --target 80 or --target=80. Give each one once.
--check exits 0 when no image clears both thresholds, 1 when one does, and 2 on a mistake or when
an image or folder couldn't be checked. It reads no linter configuration
unless --config is given. --init exits 1 when it wrote nothing and a step is left to do.
--review exits 0 when it wrote the page or found nothing to review, and 2 where --check would,
and when --flagged finds no list or an image couldn't be previewed.
Like --check, it reads no linter configuration; with --flagged, it shows what the lint flagged.
--check and --review report copies that would share an output path, and exit 2: name one with -o.
With --format, exit 0 means written or skipped (--reviewed: written), 1 a failure, 2 a usage error.
For .webp or .avif with -o, exit 0 means OUT was written.
Slimdeer marks PNGs and JPEGs it writes to avoid repeat warnings. The rule skips WebP and AVIF.`;

// The options that take no value, and what each turns on
const SWITCHES = { "--check": "check", "--flagged": "flagged", "--json": "json", "--github": "github", "--review": "review", "--open": "open", "--serve": "serve", "--init": "init", "--ci": "ci", "--write": "write", "--skill": "skill", "--force": "force", "--staged": "staged", "--stdin": "stdin" };
const FLAGS = new Set([...Object.keys(SWITCHES), "--help", "--version"]);
// What each option that takes a value does with it, `value` as given (never empty) for option `arg`:
// sets it on the options `o`, or says what's wrong with it
const VALUES = {
  "-o": (value, o) => {
    o.output = value;
  },
  "--target": (value, o) => {
    o.targeted = true;
    o.target = value === "auto" ? undefined : Number(value);
    if (o.target !== undefined && !(value.trim() !== "" && valid("target", o.target))) return `--target must be auto or a number from 0 to 100, not ${value}`;
  },
  "--format": (value, o) => {
    o.format = value.toLowerCase();
    if (o.format === "github") return "for GitHub Actions annotations, pass --github (--format selects webp or avif)";
    if (!Object.hasOwn(FORMATS, o.format)) return `--format must be webp or avif, not ${value} (without --format, each image keeps its own format)`;
  },
  "--jobs": (value, o) => {
    o.jobs = Number(value);
    if (!(value.trim() !== "" && Number.isSafeInteger(o.jobs) && o.jobs >= 1)) return `--jobs must be a positive integer, not ${value}`;
  },
  "--lint-id": text((o, value) => (o.lintId = value)),
  "--reviewed": text((o, value) => (o.reviewed = value)),
  "--config": text((o, value) => (o.config = value)),
  "--since": text((o, value) => (o.since = value)),
  // the options for --check and --review alone
  "--min-saved-bytes": number("minSavedBytes"),
  "--min-saved-percent": number("minSavedPercent"),
  "--exclude": text((o, value) => (o.measuring.exclude ??= []).push(value)),
  "--cache-dir": text((o, value) => (o.measuring.cacheDir = value)),
};
// what a mistyped option is matched with: the long ones, and what other tools call a run that changes
// nothing, with what it is here
const LONG = [...FLAGS, ...Object.keys(VALUES)].filter((option) => option.startsWith("--"));
const ALIASES = { "--dry-run": "--check" };
// options people type without their dashes (slimdeer check): a mistake where no file here has that name
const BARE = new Set(["check", "review", "flagged", "help", "version", "open", "serve", "json", "github", "format", "target", "init", "ci", "write", "skill", "force", "staged", "since", "stdin", "config", "jobs"]);
// The format an -o file's extension names: the image's own (a preview of its shrink), or a copy's
const NAMED = { ".png": "png", ".apng": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".webp": "webp", ".avif": "avif" };
// What --flagged finds where no lint left a list: none ran here (or one ran in a folder above), eslint
// ran with --cache, or a lint here flagged nothing and had no cache folder to leave an empty list in.
const NO_LIST = `no list of flagged images here: lint in this folder first (${oxlintCommand()}, or eslint without --cache); if a lint here flagged no image, there is nothing to do`;
// What a --check --github that got to its end adds to its exit code for action.yml, which sets
// SLIMDEER_ACTION: Node itself exits 1, "savings found", when an import above doesn't load.
const FINISHED = 100;

// the options that say where --check and --review find their images, as given
const sources = (o) => [o.staged && "--staged", o.since !== undefined && "--since", o.stdin && "--stdin"].filter(Boolean);
// the command neither checks nor reviews: it writes images
const writing = (o) => !o.check && !o.review;

// What options can't go together, each with what it says, in the order they're named: after the
// options themselves, before any work.
const MISTAKES = [
  [(o) => o.lintId !== undefined && !o.flagged, () => "--lint-id requires --flagged"],
  [(o) => o.reviewed !== undefined && (!writing(o) || o.flagged || o.output !== undefined), () => "--reviewed requires the image paths from the review page, without -o"],
  [(o) => !o.init && o.ci, () => "--ci requires --init"],
  [(o) => !o.init && o.write, () => "--write requires --init"],
  [(o) => !o.init && o.skill, () => "--skill requires --init"],
  [(o) => !o.init && o.force, () => "--force requires --init --skill"],
  [(o) => sources(o).length > 1, () => "--staged, --since and --stdin cannot be combined"],
  [(o) => sources(o).length && writing(o), (o) => `${sources(o)[0]} requires --check or --review`],
  [(o) => sources(o).length && o.flagged, (o) => `${sources(o)[0]} cannot be combined with --flagged`],
  [(o) => o.stdin && o.inputs.length, () => "--stdin cannot be combined with image paths"],
  [(o) => o.config !== undefined && writing(o), () => "--config requires --check or --review"],
  [(o) => o.config !== undefined && o.flagged, () => "--config cannot be combined with --flagged"],
  [(o) => o.review && (o.check || o.output !== undefined || o.json), () => "--review cannot be combined with --check, -o or --json"],
  [(o) => o.review && o.github, () => "--github requires --check"],
  [(o) => o.review && o.flagged && o.inputs.length, () => "--flagged takes no images and no -o"],
  // the lint chose the images by its own thresholds and exclusions
  [(o) => o.review && o.flagged && ["exclude", "minSavedBytes", "minSavedPercent"].some((name) => name in o.measuring), () => "--review --flagged cannot be combined with --exclude, --min-saved-bytes or --min-saved-percent"],
  [(o) => !o.review && o.open, () => "--open requires --review"],
  [(o) => !o.review && o.serve, () => "--serve requires --review"],
  [(o) => o.serve && o.staged, () => "--serve cannot be combined with --staged"],
  [(o) => o.check && (o.flagged || o.output !== undefined), () => "--check cannot be combined with --flagged or -o"],
  [(o) => o.check && o.json && o.github, () => "--json and --github cannot be combined"],
  // each copy needs its own change in the code, which the review page lets a person choose
  [(o) => writing(o) && o.flagged && o.format, (o) => `--flagged --format would write a new file for every image the lint flagged, and each one needs a change in the code: review them first with ${runner()} --review --flagged --format ${o.format}, and run the command the page gives`],
  [(o) => writing(o) && o.json && o.output === undefined, () => "--json requires --check or -o"],
  [(o) => writing(o) && o.github, () => "--github requires --check"],
  [(o) => writing(o) && Object.keys(o.measuring).length, () => "--min-saved-bytes, --min-saved-percent, --exclude and --cache-dir require --check or --review"],
  [(o) => writing(o) && o.flagged && (o.inputs.length || o.output !== undefined), () => "--flagged takes no images and no -o"],
  [(o) => writing(o) && !o.flagged && o.inputs.length === 0, () => "no image given"],
  [(o) => writing(o) && o.output !== undefined && o.inputs.length > 1, ({ format, output }) => {
    // OUT.webp asks for copies, but without -o only --format writes them: the images alone are shrunk in place
    const asked = format ?? NAMED[extname(output).toLowerCase()];
    const without = Object.hasOwn(FORMATS, asked) ? `each image's ${FORMATS[asked].name} copy is written next to it${format ? "" : ` with --format ${asked}`}` : "each image is written in place";
    return `-o takes one image; without it, ${without}`;
  }],
];

// A reader that stops early (| head) closes the pipe: the printing stops there, but the work goes on.
// Each image is written whole, one by one, and a list shrunk halfway without a word would be worse.
// The exit code is still the work's. (Windows says EOF where others say EPIPE.)
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (error) => {
    if (error.code !== "EPIPE" && error.code !== "EOF") throw error;
  });
  // in GitHub Actions, no path printed can make a line the runner reads as a command (workflow.js)
  if (process.env.GITHUB_ACTIONS === "true") guard(stream);
}
// --json given: every error goes on stdout as a JSON document too (fail()), so that a script reading
// stdout always has one to parse
let asJson = false;

async function main(args) {
  // run bare, it says what it does and where to start
  if (args.length === 0) {
    console.error(start());
    return 2;
  }
  // before parse() stops at a mistake: --target 200 --json is a --json run too
  const end = args.indexOf("--");
  asJson = (end === -1 ? args : args.slice(0, end)).some((arg) => arg === "--json" || arg.startsWith("--json="));
  const parsed = parse(args);
  if (parsed.print !== undefined) {
    console.log(parsed.print);
    return 0;
  }
  if (parsed.mistake) return fail(parsed.mistake);
  const o = parsed.options;
  // before any work: `slimdeer a.png check` would shrink a.png, then say check is missing. One whose
  // option is given (--check check) is a path, which the run then says is missing
  const given = (word) => args.some((arg) => arg === `--${word}` || arg.startsWith(`--${word}=`));
  const word = o.inputs.slice(0, o.ended).find((input) => BARE.has(input) && !existsSync(input) && !given(input));
  if (word) return fail(`${word} is not a file here; did you mean --${word}?`);
  if (o.init) {
    if (o.ci && (o.skill || o.force)) return fail("--init --ci accepts only --write");
    const allowed = 1 + (o.ci ? 1 : 0) + (o.write ? 1 : 0) + (o.skill ? 1 : 0) + (o.force ? 1 : 0);
    if (o.given.size > allowed || o.inputs.length) return fail("--init cannot be combined with other options or paths (except --write, --skill, --force and --ci)");
    if (o.force && !o.skill) return fail("--force requires --skill: it replaces a SKILL.md that differs from this version's");
    try {
      const parts = [];
      if (o.ci) parts.push(initCi(undefined, o.write));
      else if (o.write) parts.push(writeInit());
      else if (!o.skill) parts.push({ text: initGuide(), done: true });
      if (o.skill) parts.push(writeSkill(undefined, { force: o.force }));
      console.log(parts.map(({ text }) => text).join("\n\n"));
      // 1: it wrote nothing where a step is left to do by hand, which it says first ("Nothing written:")
      return parts.every(({ done }) => done) ? 0 : 1;
    } catch (error) {
      return fail(plain(error), false);
    }
  }
  // Write jobs need the whole selection before validation. Checks retain discovery
  // errors in their normal report, and Git matches patterns against its own names.
  if (writing(o) && o.reviewed === undefined && o.inputs.some((input) => /[*?]/.test(input))) {
    const { expandWrites } = await import("../src/measure.js");
    o.inputs = expandWrites(o.inputs);
  }
  const mistake = MISTAKES.find(([wrong]) => wrong(o));
  if (mistake) return fail(mistake[1](o));
  if (o.lintId !== undefined) {
    o.selection = readFlagged(process.cwd(), o.lintId);
    if (!o.selection) return fail("the list of flagged images changed or is unavailable; lint again and copy the new command", false);
  }
  if (!writing(o)) return measuring(o);
  if (o.reviewed !== undefined) o.proofs = verifyReview(o.inputs, o);
  // OUT's extension says what to write: a copy's format, or the image's own
  const { wrong, format = o.format } = o.output === undefined ? {} : out(o);
  if (wrong) return fail(wrong);
  if (format && o.json) return fail(`--json goes with -o and a PNG or JPEG OUT, not ${FORMATS[format].name}`);
  if (format) {
    const images = once(o.inputs.map((input) => ({ input }))).map(({ input }) => input);
    const clashing = o.output === undefined && clash(images, format);
    if (clashing) return fail(clashing);
    return writeCopies(images, { format, target: o.target, output: o.output, jobs: o.jobs, proofs: o.proofs });
  }
  return shrinking(o);
}

/**
 * The command line `args` as options: { options } ({ inputs, ended (how many inputs came before a --,
 * after which each is a path), given (each option given), measuring (the options for --check and
 * --review), and one key per option given }), or { print } for --help and --version, or the
 * { mistake } in them.
 */
function parse(args) {
  const o = { inputs: [], ended: Infinity, given: new Set(), measuring: {}, targeted: false };
  for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    let value;
    if (arg === "--") {
      o.ended = o.inputs.length;
      o.inputs.push(...args.slice(i + 1));
      break;
    }
    // --target=80, as linters take their options, and -o=x.png alike
    const joined = /^(--[a-z-]+|-o)=(.*)$/s.exec(arg);
    if (joined && FLAGS.has(joined[1])) return { mistake: `${joined[1]} takes no value` };
    if (joined && Object.hasOwn(VALUES, joined[1])) [, arg, value] = joined;
    if (arg === "-h" || arg === "--help") return { print: HELP };
    if (arg === "-v" || arg === "--version") return { print: VERSION };
    if (Object.hasOwn(SWITCHES, arg)) o[SWITCHES[arg]] = true;
    else if (Object.hasOwn(VALUES, arg)) {
      // the last of two would win without a word, though each may be meant: --exclude alone adds up
      if (o.given.has(arg) && arg !== "--exclude") return { mistake: `${arg} was given twice; give it once` };
      if (value === undefined) {
        value = args[++i];
        if (value === undefined || value.startsWith("--") || ["-h", "-v", "-o"].includes(value)) return { mistake: `${arg} needs a value` };
      }
      // empty either way, as a script's unset variable gives it (-o "$OUT"): else -o "" blames the image
      if (value === "") return { mistake: `${arg} needs a value` };
      const wrong = VALUES[arg](value, o, arg);
      if (wrong) return { mistake: wrong };
    } else if (arg.startsWith("-") && arg !== "-") return { mistake: unknown(arg, args.includes("--") ? args.slice(0, args.indexOf("--")) : args) };
    else {
      o.inputs.push(arg);
      continue;
    }
    o.given.add(arg);
  }
  return { options: o };
}

/** VALUES's way with an option whose value is text: none that's blank, or that looks like another option. */
function text(set) {
  return (value, o, arg) => {
    if (!value.trim() || value.startsWith("--")) return `${arg} needs a value`;
    set(o, value);
  };
}

/** VALUES's way with one of the rule's thresholds, `name`: the number it must be (options.js). */
function number(name) {
  return (value, o, arg) => {
    const parsed = Number(value);
    if (!(value.trim() !== "" && valid(name, parsed))) return `${arg} must be ${must(name)}, not ${value}`;
    o.measuring[name] = parsed;
  };
}

/** --check or --review, with the options `o`: their images, from the paths given, git or stdin, and an oxlint config's options. Resolves the exit code. */
async function measuring(o) {
  const settings = { ...o.measuring };
  let { target } = o;
  if (o.config !== undefined) {
    let loaded;
    try {
      // the Action may run before an install, or without one
      loaded = loadConfig(o.config, o.github && process.env.SLIMDEER_ACTION ? (message) => warn(message, true) : undefined);
    } catch (error) {
      return fail(plain(error), false);
    }
    // what's given here wins, and adds to the config's exclusions
    if (!o.targeted && "target" in loaded) target = loaded.target;
    for (const name of ["minSavedBytes", "minSavedPercent", "cacheDir"]) if (settings[name] === undefined && loaded[name] !== undefined) settings[name] = loaded[name];
    if (o.github) settings.documentation = loaded.documentation;
    if (loaded.exclude?.length) settings.exclude = [...loaded.exclude, ...(settings.exclude ?? [])];
  }
  let paths = o.inputs.length ? o.inputs : ["."];
  let source;
  if (o.staged || o.since !== undefined) {
    const found = changedImages(process.cwd(), { staged: o.staged, since: o.since, inputs: o.inputs, exclude: settings.exclude });
    if (found.error) return fail(found.error, false);
    if (found.warning) warn(found.warning, o.github);
    if (found.index) settings.index = found.index;
    settings.missing = found.missing;
    paths = found.files;
    const scope = o.inputs.length ? ` in ${o.inputs.join(", ")}` : "";
    source = o.staged ? `staged changes${scope}` : `changes since ${o.since}${scope}`;
  } else if (o.stdin) {
    try {
      paths = readStdinPaths();
    } catch (error) {
      return fail(`--stdin couldn't read stdin: ${error.code === "EISDIR" ? "it is a folder, not a list of paths (pipe them in, one per line or NUL-separated)" : plain(error)}`, false);
    }
    source = "stdin";
  }
  let flagged;
  if (o.review && o.flagged) {
    const list = o.selection ?? readFlagged(process.cwd());
    if (!list) {
      console.error(`oxlint-plugin-slimdeer: ${NO_LIST}`);
      return 2;
    }
    // a --target given here wins over the lint's, as with --flagged, and so does a --cache-dir over
    // the folder the lint measured into
    flagged = list.map(({ file, target: own, key, cacheDir, changed }) => ({
      file, target: o.targeted ? target : own, cacheDir: settings.cacheDir ?? cacheDir, changed,
      lint: key && { key, target: own },
    }));
  }
  try {
    // the review page (review.js) loads only when asked for
    const run = o.review ? (await import("../src/review.js")).review : (await import("../src/check.js")).check;
    const status = await run(paths, {
      ...settings,
      target,
      format: o.format,
      jobs: o.jobs,
      source,
      ...(o.since !== undefined && { since: o.since }),
      ...(o.inputs.length && { filterPaths: o.inputs }),
      ...(o.review ? { open: o.open, serve: o.serve, flagged, lintId: o.lintId } : { json: o.json, github: o.github }),
    });
    return o.github && process.env.SLIMDEER_ACTION ? FINISHED + status : status;
  } catch (error) {
    return fail(plain(error), false);
  } finally {
    settings.index?.close();
  }
}

/**
 * What -o's OUT says, for the one image given: the { format } its extension names a copy in, or what's
 * `wrong` with it. A PNG never lands under a JPEG's name.
 */
function out({ output, inputs: [image], format }) {
  if (folder(output)) {
    // with --format, the copy's name; else the image's, which in its own folder (however it's spelled
    // or linked) would write over it
    const example = join(output, basename(format ? sibling(image, format) : image)).split(sep).join("/");
    const own = !format && physical(output) === physical(dirname(resolve(image)));
    return { wrong: `-o ${output} is a folder: give the file to write${own ? "" : `, like -o ${quote(example)}`}` };
  }
  // -o is for a new file: the image itself, through a link or in another letter case (macOS,
  // Windows), would be written over, and its in-place checks skipped (shrink.js)
  if (physical(resolve(output)) === physical(resolve(image))) return { wrong: `-o ${output} is ${image} itself: give another name, or leave out -o to shrink it in place` };
  const named = NAMED[extname(output).toLowerCase()];
  if (format && named && named !== format) return { wrong: `--format ${format} and -o ${output} name different formats: give one of them` };
  if (Object.hasOwn(FORMATS, named)) return { format: named };
  const type = kindOf(image);
  if (type && type !== named) return { wrong: `-o ${output}: ${image} is a ${type === "png" ? "PNG, so OUT must end in .png" : "JPEG, so OUT must end in .jpg or .jpeg"}, or in .webp or .avif to write that format` };
  return {};
}

/** Shrinks the images given, or with --flagged the ones the last lint here flagged, each at its own target. Resolves the exit code. */
async function shrinking({ flagged: fromLint, selection, proofs, inputs, output, target, targeted, jobs: workers, json }) {
  const list = fromLint ? selection ?? readFlagged(process.cwd()) : null;
  if (fromLint && !list) {
    console.error(`oxlint-plugin-slimdeer: ${NO_LIST}`);
    return 1;
  }
  if (fromLint && list.length === 0) {
    console.log("the last lint here left no images to shrink with --flagged");
    return 0;
  }
  // an image changed since the lint isn't the one it flagged, and an earlier engine's measurements don't
  // hold for this one's shrink (flagged.js): left as it is
  const changed = fromLint ? list.filter((image) => image.changed) : [];
  for (const { file } of changed) console.error(printable(`${pathFrom(process.cwd(), file)}: changed since the last lint here, or another version of the plugin made that lint; left as is (lint again to check it)`));
  // each image, the path to show for it, and its target: a --target given here wins over the lint's.
  // Older lists lack a key. For those, guard the bytes present as this run starts.
  const jobs = once(
    fromLint
      ? list.filter((image) => !image.changed).map(({ file, key, target: own }) => ({
        input: pathFrom(process.cwd(), file), target: targeted ? target : own,
        lint: { key: key ?? fileKey(file, own)?.key, target: own },
      }))
      : inputs.map((input) => ({ input, target, reviewed: proofs?.get(input) })),
  );
  if (jobs.length === 0) return 1;
  return shrinkImages(jobs, { output, workers, fromLint, status: changed.length ? 1 : 0, json });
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
    `oxlint-plugin-slimdeer ${VERSION}`,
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

/**
 * Reads paths from stdin, NUL-separated if any NUL is present, else one per line without trimming
 * valid leading/trailing spaces, unquoting each that `git diff --name-only` put in C's quotes.
 */
function readStdinPaths() {
  const raw = readFileSync(0, "utf8");
  if (raw.includes("\0")) return raw.split("\0").filter(Boolean);
  return raw.split(/\r?\n/).filter((line) => line.trim() !== "" || (line.length > 0 && existsSync(line))).map(unquoted);
}

// the letters git's quoting escapes with a backslash, and the byte each one stands for
const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, "\\": 92 };

/**
 * A line of `git diff --name-only` as the path it names: git puts a name with a byte outside ASCII
 * (unless core.quotePath is off), a control character, a " or a \ in C's quotes ("caf\303\251.png",
 * each such byte in octal). A line that isn't quoted so, or that names a file as it is, stays.
 */
function unquoted(line) {
  if (!/^".*"$/s.test(line) || existsSync(line)) return line;
  const text = line.slice(1, -1);
  if (/\\(?![0-7]{3}|[abtnvfr"\\])|(?<!\\)"/.test(text)) return line;
  const bytes = [];
  for (const [, octal, letter, rest] of text.matchAll(/\\([0-7]{3})|\\(.)|([^\\]+)/gs)) {
    if (octal) bytes.push(Number.parseInt(octal, 8));
    else if (letter) bytes.push(ESCAPES[letter]);
    else bytes.push(...Buffer.from(rest));
  }
  return Buffer.from(bytes).toString("utf8");
}

/** A warning about the run, on stderr; with --github, as an annotation on the run too. */
function warn(message, github) {
  console.error(printable(`oxlint-plugin-slimdeer: warning: ${message}`));
  if (github) command(`::warning title=slimdeer::${printable(message).replace(/%/g, "%25")}`);
}

/**
 * A mistake in the arguments, or with `help` false one that stopped the run: said in one line, which
 * the usage would scroll away. With --json, also as a JSON document on stdout: { schema, error }.
 */
function fail(message, help = true) {
  if (asJson) console.log(json({ schema: SCHEMA, error: message }));
  console.error(`oxlint-plugin-slimdeer: ${printable(message)}${help ? `\nRun ${runner()} --help to see every option.` : ""}`);
  return 2;
}

// An error nothing expected, a bug or the system's, in main() or in a callback after it: one line
// and exit code 2 too, where Node would print a stack and exit 1, which says images were found
process.on("uncaughtException", (error) => {
  process.exitCode = fail(plain(error), false);
  process.exit();
});
try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  process.exitCode = fail(plain(error), false);
}
