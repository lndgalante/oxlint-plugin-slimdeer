// --check: what measureAll() (measure.js) finds under the paths given, said as lines, as one JSON
// document, or as a GitHub Actions job summary; the review (review.js) says what it leaves out the
// same way.
import { basename, dirname, resolve } from "node:path";
import { FLOOR, reportable } from "./cache.js";
import { cautions, FORMATS, missText, reencodingNotes, sameText, SUGGESTED } from "./convert.js";
import { firstCopy, listed } from "./copies.js";
import { headCommit } from "./git.js";
import { LFS } from "./images.js";
import { knownLine, reportOf } from "./known.js";
import { appendJobSummary, block, capital, code, inCheckout, prose, table } from "./markdown.js";
import { measureAll, shortened } from "./measure.js";
import { documentationUses, mentions } from "./mentions.js";
import { THRESHOLDS } from "./options.js";
import { physical, within } from "./paths.js";
import { projectRoot } from "./project.js";
import { offerRule } from "./setup.js";
import { KEPT } from "./shrink.js";
import { belowReview, checkCommand, count, LEGEND, looks, pathFrom, printable, reviewCommand, seeFirst, shrinkCommand, size, smaller } from "./text.js";
import { SCHEMA, VERSION } from "./version.js";
import { command, json } from "./workflow.js";

// A target below FLOOR, to try the images the automatic target turned down at. It may list them, but
// the engine searches anew at each target, so a check at it says which it still can't. The review
// page offers the same command.
export const LOWER = 60;
// The commands take this many images, the biggest.
export const COMMAND_ROWS = 10;
// The job summary has room for the rows a reader would scroll through; the step's log has the rest.
const REPORT_ROWS = 200;
const REPORT_ERRORS = 10;
// What images.js says of a file that isn't a PNG or JPEG.
const NOT_IMAGE = "not a PNG or JPEG";
// How the other reasons images.js's unsupported() and engine.js give start: a file a check finds again
// each time (a Git LFS pointer, which git lfs pull fixes, has a line of its own).
const REFUSED = [NOT_IMAGE, "unreadable header", "a damaged PNG", "a damaged JPEG", "slimdeer can't read this image", "a CMYK JPEG", "a JPEG with its colors", "a grayscale PNG", "too large", "animation too large"];

/**
 * Checks images without rewriting them: 0 clean, 1 savings found, 2 incomplete or failed. The lines
 * go to stdout, or with `json`, one JSON document; in GitHub Actions, a job summary too.
 */
export async function check(inputs, options = {}) {
  // each as it's found: a mistyped path shouldn't wait for minutes of measuring
  const onError = ({ path, message }) => console.error(printable(`${path}: ${shortened(message)}`));
  // an error that may clear on its own names the run to repeat, as typed
  const staged = Boolean(options.index) && options.since === undefined;
  const again = `--check${staged ? " --staged" : options.since ? ` --since ${options.since}` : ""}${options.format ? ` --format ${options.format}` : ""}`;
  const result = await measureAll(inputs, { ...settingsOf(options), onError, again, index: options.index, missing: options.missing, keep: true });
  // on stderr as the errors are, though none is one: the exit code goes by the rest (print())
  for (const line of knownLines(result.known)) console.error(printable(line));
  if (options.format) checkCopyNames([result], onError);
  return print(inputs, result, { ...options, staged });
}

/**
 * What --check and --review say of each image in `known` (measureAll()), after its path: why
 * slimdeer can't measure it, and the --exclude that leaves it out, its path being from where the
 * command runs. With `flagged` (--review --flagged), no exclusion: it takes no --exclude, and the
 * rule's would take off the lint an image it measures at its own target. There a target `typed` is
 * why, and leaving it out the way out; a copy, which the lint never measures, has none.
 */
export function knownLines(known, options) {
  return known.map((item) => `${item.path}: ${knownText(item, options)}`);
}

/** knownLines()'s words for one image, after its path, with the --exclude for `platform`'s shell. */
export function knownText({ path, bug, target, format }, { flagged = false, typed = false, platform = process.platform } = {}) {
  if (!flagged) return knownLine(bug, target, { exclude: path, format }, platform);
  const instead = typed && !format ? "without --target, --review --flagged reviews it at the target the lint flagged it at" : undefined;
  return knownLine(bug, target, { instead, format, option: typed ? "--target" : "target" }, platform);
}

/**
 * Says what measureAll() found under `inputs`, as --check does: lines, or with `json` one JSON
 * document; in GitHub Actions a job summary too, unless `summary` is false. With a format, the
 * cautions (cautionsOf()) go to stderr. Prints no error: the caller has. Returns the check's exit code.
 */
export function print(inputs, result, options = {}) {
  // what it says goes by the format the result was measured as, which its commands then carry
  const settings = settingsOf({ ...options, format: result.format });
  const shown = listing(result);
  const caution = () => result.format && cautionsOf(result, settings).forEach((line) => console.error(printable(line)));
  if (options.json) {
    caution();
    console.log(json(report(shown, settings)));
  } else {
    const says = tell(inputs, shown, settings);
    if (settings.github) {
      for (const annotation of githubAnnotations(shown, settings)) command(annotation);
    }
    says.lines.forEach((line, i) => {
      console.log(printable(line));
      // right after the "checked" line, which follows the rows
      if (i === shown.rows.length) caution();
    });
    // GitHub Actions names a file for each step's job summary: --check makes no annotations, and the
    // lines above are deep in the step's log
    const summary = process.env.GITHUB_STEP_SUMMARY;
    const told = [shown.rows, shown.declined, shown.missed, shown.known ?? [], shown.stored ?? [], shown.errors, shown.notWorthIt ?? [], shown.leftOut ?? []].some((list) => list.length);
    if (options.summary !== false && summary && told) {
      try {
        // the reader's machine has none of the node and slimdeer.js a Windows runner's PowerShell form
        // names: npx, quoted for a POSIX shell, as in the lint's job summary (summary.js)
        appendJobSummary(summary, markdown(shown, settings, tell(inputs, shown, settings, { platform: "linux" }), result.format ? cautionsOf(result, settings, code) : []));
      } catch {
        // the lines above still tell, and the exit code stays the check's
      }
    }
    // after a list, the rule that would flag the next one where code names it, for a person at a terminal
    if (shown.rows.length) offerRule({ cwd: settings.cwd });
  }
  return result.errors.length ? 2 : shown.rows.length ? 1 : 0;
}

/**
 * The notes --check prints about what it doesn't list, as lines: Gatsby build folders left out, Git
 * LFS pointers, files slimdeer can't take, with a format the copies that wouldn't save enough, the
 * images that have one already and the images left out, then images the quality floor turned down,
 * images that missed the target. Each may end with the command to run next: one that runs this check
 * again with other paths or exclusions, or with `review`, this review, whose lines then say an image
 * isn't "on the page" where a check's say it isn't "listed".
 */
export function notes(inputs, result, settings = {}, { review = false } = {}) {
  const says = tell(inputs, listing(result), settingsOf({ ...settings, format: result.format }), { review });
  return [...says.notes, says.declined, says.missed].filter(Boolean).map(({ line }) => line);
}

/**
 * What a check of `rows` could save in all, as a sentence for after "slimdeer: ": with `format`, as
 * that format, and what shrinking them in place at the copies' quality would leave instead (the
 * quality is the same as the shrink's, never the original's).
 */
export function saving(rows, format) {
  const { original, compressed, base } = totals(rows);
  const sentence = `${count(rows.length, "image")} could be ${size(original - compressed)} smaller (${size(original)} → ${size(compressed)}, ${smaller(original, compressed)}% smaller)`;
  if (!format) return sentence;
  return `as ${FORMATS[format].name}, ${sentence}; shrunk in place at the same quality, ${rows.length === 1 ? "it" : "they"} would be ${size(base)}`;
}

/**
 * What to keep in mind before converting what a check with a format found (convert.js cautions()):
 * a line for each project of the images it checked that depends on a framework that converts images
 * itself; for AVIF, one for each image it lists that is named like a share image or an icon. Lines
 * for stderr, `show` writing each path in them. Without a format, what to know before shrinking the
 * images it lists (convert.js reencodingNotes()), which --check says after its totals.
 */
export function cautionsOf(result, settings, show) {
  const { cwd, index } = settingsOf(settings);
  if (!result.format) return reencodingNotes(result.rows.map(({ root }) => root), show, cwd, index?.dependencies);
  const checked = [...result.rows, ...(result.existing ?? []), ...result.notWorthIt, ...result.leftOut, ...result.missed, ...result.declined];
  return cautions(checked.map(({ file }) => (index?.projectRoot ?? projectRoot)(dirname(file), cwd)), result.format, listing(result).rows.map(({ path }) => path), show, cwd, index?.dependencies);
}

/** A check's options, with the defaults filled in and the folder it runs in as a full path. */
function settingsOf({ cwd, target, format, minSavedBytes = THRESHOLDS.minSavedBytes, minSavedPercent = THRESHOLDS.minSavedPercent, exclude = [], cacheDir, jobs, source, staged, since, filterPaths, github, index, documentation } = {}) {
  return { cwd: resolve(cwd ?? process.cwd()), target, format, minSavedBytes, minSavedPercent, exclude, cacheDir, jobs, source, staged, since, filterPaths, github, index, documentation };
}

/**
 * measureAll()'s result as a check lists it: with a format, the rows whose copy's place something
 * already takes go from `rows` to `existing`, as --format never replaces a file, so for the command
 * they are done. Without a format, the result itself.
 */
export function listing(result) {
  // a result listed already has its `existing`
  if (!result.format || result.existing) return result;
  return { ...result, rows: result.rows.filter(({ outputExists }) => !outputExists), existing: result.rows.filter(({ outputExists }) => outputExists) };
}

/** A flagged review can measure several targets separately. All its copies still share a filesystem. */
export function checkCopyNames(results, onError) {
  const seen = new Map();
  const conflicts = new Map();
  for (const { rows } of results) {
    for (const row of rows) {
      if (row.outputExists) continue;
      const first = firstCopy(seen, row.output, row.file, row);
      if (first) {
        conflicts.set(first, row);
        conflicts.set(row, first);
      }
    }
  }
  if (conflicts.size === 0) return;
  for (const result of results) {
    result.rows = result.rows.filter((row) => {
      const other = conflicts.get(row);
      if (!other) return true;
      const message = `${other.path} also writes ${basename(row.output)}. Review one image at a time or use -o to give a copy another name.`;
      const error = { file: row.file, path: row.path, message };
      result.errors.push(error);
      onError?.(error);
      return false;
    });
  }
}

/**
 * What the check says, as lines for stdout, and in parts for the job summary. Each part is a sentence,
 * `words(show)` with `show` writing each path in it (as code, in Markdown), maybe the command to run
 * next, and its line ({ words, command, line }). With `review`, its commands run the review again,
 * and its lines say "on the page" for "listed"; the commands are for `platform`'s shell.
 */
function tell(inputs, result, settings, { review = false, platform = process.platform } = {}) {
  const { rows, declined, missed, errors, counts, builds, format } = result;
  const { cwd, target, minSavedBytes, exclude } = settings;
  const view = viewOf(format);
  // a check's lines add to the ones above, but a review's page shows one run's images
  const rerun = review ? reviewCommand : checkCommand;
  const place = review ? "on the page" : "listed";
  const says = { lines: rows.map((each) => view.row(each)), notes: [] };
  const packages = counts.packages > 1 ? ` in ${count(counts.packages, "package")}` : "";
  // a kept original is skipped too, where a find or a path given reaches one
  const skips = ["already optimized", `below ${size(minSavedBytes)}`, ...(result.stored?.length ? ["in slimdeer's cache folder"] : [])];
  says.checked = `checked ${count(counts.checked, "image")}${packages}; ${counts.measured} measured, ${counts.cached} cached, ${counts.skipped} skipped (${skips.slice(0, -1).join(", ")} or ${skips.at(-1)}), ${count(errors.length, "error")}`;
  says.lines.push(`slimdeer: ${says.checked}.`);
  // `end` closes a line that gives no command
  const part = (words, command, end = "") => {
    const line = `slimdeer: ${words((path) => path)}${command ? `, run${command.shell}: ${command.text}` : end}`;
    says.lines.push(line);
    return { words, command, line };
  };
  const note = (words, command, end) => says.notes.push(part(words, command, end));
  // the same check again, as the paths were given: none for the folder it runs in
  const args = settings.staged || settings.since !== undefined ? (settings.filterPaths ?? []) : inputs.length === 1 && resolve(cwd, inputs[0]) === cwd ? [] : inputs;

  if (builds.length) {
    const images = builds.reduce((sum, build) => sum + build.images, 0);
    const paths = builds.map(({ path }) => path);
    const folders = (show) => (paths.length === 1 ? `${show(paths[0])}, Gatsby's build output` : `Gatsby's build output (${paths.map(show).join(", ")})`);
    // a review's run takes this one's paths as well
    note((show) => `left out ${count(images, "image")} in ${folders(show)}; to ${review ? "review" : "check"} ${images === 1 ? "it" : "them"} too`, rerun(review ? [...inputs, ...paths] : paths, { ...settings, since: undefined }, platform));
  }
  const pointers = errors.filter(({ message }) => message === LFS).length;
  if (pointers) {
    const which = pointers === 1 ? "1 image is a Git LFS pointer" : `${pointers} images are Git LFS pointers`;
    note(() => `${which}: git lfs pull fetches ${pointers === 1 ? "it" : "them"} (in GitHub Actions, check out with lfs: true)`);
  }
  // files a walk found that slimdeer won't take, which every check would find again; one named is meant
  const explicit = settings.source ? (settings.filterPaths ?? []) : inputs;
  const named = new Set(explicit.map((input) => resolve(cwd, input)));
  const strays = errors.filter(({ file, message }) => !named.has(file) && REFUSED.some((start) => message.startsWith(start)));
  if (strays.length) {
    const one = strays.length === 1;
    const them = one ? "it" : strays.length > COMMAND_ROWS ? `the first ${COMMAND_ROWS}` : "them";
    const say = strays.every(({ message }) => message === NOT_IMAGE)
      ? one ? "1 file named like an image isn't a PNG or JPEG; if that's expected (a test fixture, say)," : `${strays.length} files named like images aren't PNGs or JPEGs; if that's expected (test fixtures, say),`
      : `${count(strays.length, "file")} slimdeer can't take (see above);`;
    // the same check again, with each one's path from here, which --exclude matches
    const left = strays.slice(0, COMMAND_ROWS).map(({ path }) => path);
    note(() => `${say} to leave ${them} out`, rerun(args, { ...settings, exclude: [...exclude, ...left] }, platform));
  }
  // what's in a cache folder, a kept original mostly: nobody's image, which no command here shrinks
  for (const [reason, items] of byReason(result.stored ?? [])) note((show) => `${count(items.length, "image")} left out: ${listed(items.map(({ path }) => show(path)))} (${storedText(reason, items.length)})`);
  view.notes(result, settings, { note, place, platform });
  if (declined.length) says.declined = part(...view.declined(declined, settings, { place, platform }));
  if (missed.length) says.missed = part(view.missed(missed, target, place));

  if (rows.length) {
    says.total = saving(rows, format);
    says.lines.push(`slimdeer: ${says.total}. Images unchanged.`);
    if (!format) says.lines.push(...cautionsOf(result, settings).map((line) => `${line}.`));
    const one = rows.length === 1;
    // the page, for one image too, as it shows what the next line's command writes; with how many score
    // below quality 80, the ones to look at first
    const which = rows.length > COMMAND_ROWS ? `the ${COMMAND_ROWS} biggest of ${rows.length}` : one ? "it" : "them";
    const selected = bySaving(rows).slice(0, COMMAND_ROWS);
    const biggest = selected.map(({ path }) => path);
    // A contributor's HEAD^1 is rarely the CI merge's first parent. Name the actual images so
    // they can review them on their branch, even after several commits.
    const range = settings.since?.includes("..");
    const portable = settings.github && range;
    if (settings.github && selected.length > 3 && !errors.length) {
      says.firstThree = reviewCommand(biggest.slice(0, 3), { ...settings, since: undefined }, platform);
    }
    const preview = portable ? selected : rows;
    const them = one ? "it before and after" : `${portable && rows.length > COMMAND_ROWS ? which : view.all(rows)} before and after on one page`;
    const command = portable ? reviewCommand(biggest, { ...settings, since: undefined }, platform) : reviewCommand(args, settings, platform);
    says.preview = part(() => `to see ${them} first${belowReview(preview.filter(seeFirst).length, preview.length)}`, command);
    // Review verifies the working copy before offering to write a snapshot's images.
    if (!settings.staged && !range) says.shrink = part(() => view.shrink(which, one), shrinkCommand(biggest, target, platform, format));
  } else if (errors.length) says.lines.push("slimdeer: check incomplete. Images unchanged.");
  else if (counts.checked === 0) {
    // after the Gatsby line, "no images" would contradict it; and --exclude may be why there are none
    says.lines.push(`slimdeer: found no ${builds.length ? "other " : ""}PNG or JPEG images to check in ${where(inputs, cwd, settings.source)}${exclude.length ? ", apart from what --exclude leaves out" : ""}.`);
  } else says.lines.push(`slimdeer: ${view.nothing(result)}. Images unchanged.`);
  return says;
}

/**
 * What a check says that depends on what it lists, as tell(), report() and markdown() ask it: each
 * image's own shrink in place, or with `format`, its copy in that format (copies()).
 */
function viewOf(format) {
  return format ? copies(format) : SHRINKS;
}

const SHRINKS = {
  /** One row as --check prints it: what the image's own shrink saves. */
  row: ({ path, original, compressed, outcome, score }) => `${path}: ${saves(original, compressed, outcome, score)}`,
  notes: () => {},
  /** The images the automatic target turned down, as part()'s words and command: what tries them lower. */
  declined(declined, settings, { platform }) {
    const one = declined.length === 1;
    const which = one ? "it" : declined.length > COMMAND_ROWS ? `the ${COMMAND_ROWS} biggest` : "them";
    const biggest = bySize(declined).slice(0, COMMAND_ROWS).map(({ path }) => path);
    return [
      () => `${count(declined.length, "image")} can't be made smaller without a visible difference (${one ? "its" : "their"} best quality is below ${FLOOR}), so ${one ? "it isn't" : "they aren't"} listed; to try ${which} at a lower target`,
      checkCommand(biggest, { ...settings, since: undefined, target: LOWER }, platform),
    ];
  },
  /** The images for which no smaller file reaches the target, as part()'s words, as shrink.js says it of one image. */
  missed(missed, target) {
    const wanted = target === undefined ? "the automatic quality" : `--target ${target}`;
    // rounded down, as a miss's best is below its target: 90.5 shown as 91 would reach --target 91
    const best = Math.floor(Math.max(...missed.map(({ score }) => score)));
    return missed.length === 1
      ? (show) => `${show(missed[0].path)} isn't listed: no smaller file reaches ${wanted} (the best reaches quality ${best}/100)`
      : () => `${missed.length} images aren't listed: no smaller file reaches ${wanted} (the best of them reaches quality ${best}/100)`;
  },
  all: (rows) => (rows.length === 2 ? "both" : `all ${rows.length}`),
  shrink: (which) => `to shrink ${which} in place (lossy, so commit first)`,
  nothing: () => "no images exceed the savings thresholds",
  /** The JSON document's lists (report()). */
  json: ({ rows }, { cwd, sums, aside }) => ({
    totals: sums,
    images: bySaving(rows).map(({ path, root, original, compressed, outcome, score }) => ({
      file: path,
      package: pathFrom(cwd, root) || ".",
      original,
      compressed,
      saved: original - compressed,
      percent: smaller(original, compressed),
      outcome,
      quality: outcome === "hit" ? Math.round(score) : null,
      looks: outcome === "hit" ? looks(score) : "identical",
    })),
    leftOut: aside,
  }),
  /** The job summary's table (markdown()). */
  header: ["Image", "Now", "After", "Saves", "Quality"],
  cells: ({ path, original, compressed, outcome, score }) => [code(path), size(original), size(compressed), size(original - compressed), outcome === "hit" ? String(Math.round(score)) : "lossless"],
};

/** SHRINKS's counterpart for a check with `format` ("webp", "avif"): what each copy in it saves beyond its image's own shrink. */
function copies(format) {
  const { name } = FORMATS[format];
  // the image's own shrink, in the JSON document: no size for a miss, as no file it found reached the target
  const shrink = ({ compressed, outcome, score }) => ({ compressed: outcome === "miss" ? null : compressed, outcome, quality: outcome === "hit" ? Math.round(score) : null });
  return {
    /** One row as --check prints it: what its copy saves (a copy listed is always a hit), then what its own shrink would do (convert.js, as the command says it). */
    row: ({ path, type, target, original, compressed, score, sameFormat }) => `${path}: as ${name}, ${saves(original, compressed, "hit", score)}; ${sameText(sameFormat, original, target, type)}`,
    notes: (result, settings, how) => copyNotes(result, settings, how),
    /**
     * The images the automatic target turned down: a copy aims at the quality of the image's own
     * shrink, and below the floor there is none; as WebP or AVIF the image may well be smaller at a
     * target chosen (convert.js says it so of one image).
     */
    declined(declined, settings, { place, platform }) {
      const one = declined.length === 1;
      const biggest = bySize(declined).slice(0, COMMAND_ROWS).map(({ path }) => path);
      return [
        (show) => `${one ? `${show(declined[0].path)} isn't` : `${declined.length} images aren't`} ${place}: shrunk in place ${one ? "it doesn't" : "they don't"} reach quality ${FLOOR}, so there is no quality to match; to choose one${declined.length > COMMAND_ROWS ? ` for the ${COMMAND_ROWS} biggest` : ""}`,
        checkCommand(biggest, { ...settings, since: undefined, target: SUGGESTED }, platform),
      ];
    },
    missed: (missed, target, place) => copyMissed(missed, format, target, place),
    all: () => "them",
    shrink: (which, one) => `to write ${which} as ${name} next to the ${one ? "original, which stays" : "originals, which stay"}`,
    /**
     * "Would be smaller" or not is known only of copies measured that reach their target: the lines
     * above say why each other image isn't listed. "Nothing would be smaller" isn't true of an image
     * whose copy is there already.
     */
    nothing({ leftOut, declined, missed, known = [], existing }) {
      if (leftOut.length + declined.length + missed.length + known.length) return `as ${name}, no image here is listed`;
      if (existing.length) return `as ${name}, every image that would be smaller already has its ${name} file`;
      return `as ${name}, no image here would be smaller than shrinking it in place by both thresholds`;
    },
    /** The JSON document's lists: each image's copy, its own shrink, and the lines that name it, so an agent can change them. */
    json: ({ rows, notWorthIt, leftOut, existing }, { cwd, sums, aside }) => {
      const { compressed, base } = totals(rows);
      return {
        totals: { ...sums, sameFormat: base, savedMore: base - compressed },
        images: bySaving(rows).map(({ file, path, root, output, original, compressed, score, sameFormat, base }) => ({
          file: path,
          package: pathFrom(cwd, root) || ".",
          output: pathFrom(cwd, output),
          original,
          compressed,
          saved: original - compressed,
          percent: smaller(original, compressed),
          quality: Math.round(score),
          looks: looks(score),
          sameFormat: { ...shrink(sameFormat), savedMore: base - compressed, percentMore: smaller(base, compressed) },
          namedIn: mentions(file, root, undefined, cwd).map(({ file, line, text }) => ({ file: pathFrom(cwd, file), line, text })),
        })),
        notWorthIt: bySize(notWorthIt).map(({ path, original, compressed, sameFormat }) => ({ file: path, original, compressed, sameFormat: shrink(sameFormat) })),
        leftOut: [...leftOut.map(({ path, reason }) => ({ file: path, reason })), ...aside],
        existing: bySaving(existing).map(({ path, output }) => ({ file: path, output: pathFrom(cwd, output) })),
      };
    },
    /** The job summary's table: each copy's size next to what the image's own shrink would leave. */
    header: ["Image", "Now", `As ${name}`, "Saves", "Quality", "Shrunk as PNG or JPEG"],
    cells: ({ path, original, compressed, score, base }) => [code(path), size(original), size(compressed), size(original - compressed), String(Math.round(score)), size(base)],
  };
}

/**
 * With a format, what a check says, by `note`, of the images it doesn't list as that format: copies
 * that wouldn't save enough beyond the image's own shrink, with the command that shrinks those worth
 * shrinking; images that have a file where their copy would go; images left out, a line per reason.
 * `place` says where they aren't ("listed", or a review's "on the page", which shows the sizes the
 * check's lines give).
 */
function copyNotes({ format, notWorthIt, existing, leftOut }, settings, { note, place, platform }) {
  const { name, article } = FORMATS[format];
  if (notWorthIt.length) {
    const { images, why, command, which, review } = shortfall(notWorthIt, settings, platform);
    const one = images.length === 1;
    const it = one ? "it" : "them";
    const against = ({ compressed, base }) => `${size(compressed)} against ${size(base)}`;
    const sizes = (show) => (one ? against(images[0]) : listed(images.map((image) => `${show(image.path)}: ${against(image)}`), "; "));
    const next = review ? `; to see ${which} shrunk in place first${review.below}` : command ? `; to shrink ${which} in place instead` : "";
    note(
      (show) => `${one ? `${show(images[0].path)} isn't` : `${images.length} images aren't`} ${place}: as ${name} ${one ? "it" : "they"} ${why} shrinking ${it} in place${place === "listed" ? ` (${sizes(show)})` : ""}${next}`,
      review?.command ?? command,
      ".",
    );
    if (review) note(() => `then, to shrink ${which} in place (lossy, so commit first)`, command);
  }
  if (existing.length) {
    const paths = bySaving(existing).map(({ path }) => path);
    note((show) => (paths.length === 1
      ? `${show(paths[0])} already has ${article} ${name} file next to it, which --format never replaces, so it isn't ${place}`
      : `${paths.length} images already have ${article} ${name} file next to them, which --format never replaces, so they aren't ${place}: ${listed(paths.map(show))}`));
  }
  for (const [reason, images] of byReason(leftOut)) {
    const one = images.length === 1;
    if (images[0].kind === "marked") note((show) => `${count(images.length, "image")} this command already shrank ${one ? "is" : "are"} left out (${listed(images.map(({ path }) => show(path)))}): converting ${one ? "it" : "them"} would be a second lossy pass; convert the ${one ? "original" : "originals"} instead`);
    else note((show) => `${count(images.length, "image")} left out: ${listed(images.map(({ path }) => show(path)))} (${reason})`);
  }
}

/**
 * What a check with a format says of the copies in `notWorthIt`, which wouldn't save enough beyond
 * their image's own shrink: the `images`, the biggest file first; `why` they fall short, by the
 * thresholds that aren't 0 ("would save less than 4.1 kB or 10% more than"), or with none, or when
 * none is smaller, "would be no smaller than"; and, if any of them is worth shrinking in place as
 * --check would list it without a format, the `command` that does, and `which` of them it names ("it",
 * "them", "1 of them", "the 10 biggest of 12"); when any of those scores below quality 80 shrunk in
 * place, the `review` to run first: its `command`, and how many are `below` (belowReview()).
 */
export function shortfall(notWorthIt, { target, minSavedBytes = THRESHOLDS.minSavedBytes, minSavedPercent = THRESHOLDS.minSavedPercent, cacheDir, staged, since }, platform = process.platform) {
  const images = bySize(notWorthIt);
  const worth = images.filter(({ original, sameFormat }) => reportable({ ...sameFormat, original }, { minSavedBytes, minSavedPercent }));
  const biggest = worth.slice(0, COMMAND_ROWS);
  const paths = biggest.map(({ path }) => path);
  const command = worth.length && !staged && !since?.includes("..") ? shrinkCommand(paths, target, platform) : undefined;
  // below quality 80 shrunk in place, the page that shows that shrink comes first, as in a warning
  const low = biggest.filter(({ sameFormat }) => seeFirst(sameFormat)).length;
  const review = command && low ? { command: reviewCommand(paths, { target, minSavedBytes, minSavedPercent, cacheDir }, platform), below: belowReview(low, paths.length) } : undefined;
  const which = worth.length < images.length
    ? `${worth.length > COMMAND_ROWS ? `the ${COMMAND_ROWS} biggest of ` : ""}${worth.length} of them`
    : images.length > COMMAND_ROWS ? `the ${COMMAND_ROWS} biggest of ${images.length}` : images.length === 1 ? "it" : "them";
  // with no threshold, a copy listed is any copy smaller than its base; and a copy bigger than its
  // base saves nothing, which "less than 4.1 kB more" would make read as a little
  const less = [minSavedBytes ? size(minSavedBytes) : "", minSavedPercent ? `${minSavedPercent}%` : ""].filter(Boolean).join(" or ");
  const bigger = images.every(({ compressed, base }) => compressed >= base);
  return { images, why: less && !bigger ? `would save less than ${less} more than` : "would be no smaller than", command, which, review };
}

/** With a format, what a check says of the images `missed` for which no copy reaches its target, as part()'s words; `place` as copyNotes() takes it. */
function copyMissed(missed, format, target, place) {
  if (missed.length === 1) {
    const [{ path, type, score, equal }] = missed;
    // as the command says it of one image
    return (show) => `${show(path)} isn't ${place}: ${missText(format, type, { equal, score, target })}`;
  }
  // rounded down, as each best is below its target
  const best = Math.floor(Math.max(...missed.map(({ score }) => score)));
  return () => `${missed.length} images aren't ${place}: as ${FORMATS[format].name}, no file reaches ${target === undefined ? "the quality asked" : `--target ${target}`} (the best of them reaches quality ${best}/100)`;
}

/** What a row saves, after its path, with its quality: a copy listed is always a hit. */
function saves(original, compressed, outcome = "hit", score) {
  const quality = outcome === "hit" ? `quality ${Math.round(score)}/100: looks ${looks(score)}` : "lossless: looks identical";
  return `could be ${smaller(original, compressed)}% smaller (${size(original)} → ${size(compressed)}, ${quality})`;
}

/** What a row weighs without its saving: with a format, its base, what shrinking the image in place would leave. */
function baseIn(row) {
  return row.base ?? row.original;
}

function totals(rows) {
  const sum = (bytes) => rows.reduce((total, row) => total + bytes(row), 0);
  return { original: sum((row) => row.original), compressed: sum((row) => row.compressed), base: sum(baseIn) };
}

/** The paths a check started from, for a message: as typed, but the folder it runs in by its full path, which tells a wrong folder at once. */
function where(inputs, cwd, source) {
  if (inputs.length === 0) return source ?? cwd;
  const paths = inputs.map((input) => (resolve(cwd, input) === cwd ? cwd : input));
  if (paths.length === 1) return paths[0];
  const shown = paths.slice(0, 3);
  return paths.length > 3 ? `${shown.join(", ")} and ${count(paths.length - 3, "more path")}` : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/**
 * The check as one JSON document, for scripts and agents, under the contract that SCHEMA numbers: a
 * field added here goes in the rule's docs and in test/check-json.test.js's lists. Every size in
 * bytes, the images with the biggest saving first (a script wants the top; the lines put the biggest
 * last, next to the totals).
 * With a format, each image's copy, its own shrink, and the lines that name it, so an agent can change
 * them; paths are from the folder the check runs in.
 */
function report(result, { cwd, target, minSavedBytes, minSavedPercent, exclude, cacheDir }) {
  const { rows, declined, missed, known = [], stored = [], errors, counts, builds, format } = result;
  const { original, compressed } = totals(rows);
  const options = { target: target ?? "auto", ...(format && { format }), minSavedBytes, minSavedPercent, exclude, cacheDir: cacheDir ?? null };
  const sums = { images: rows.length, original, compressed, saved: original - compressed, percent: rows.length ? smaller(original, compressed) : 0 };
  // first, so a script reads which contract it has before anything else
  const head = { schema: SCHEMA, version: VERSION, options, counts: { ...counts, errors: errors.length } };
  // with the images left out for another reason, if any, in the lines' words: what's in a cache folder,
  // then what a known bug keeps from being measured, way out included, with the report's link, by
  // which a script tells those from the rest
  const aside = [
    ...stored.map(({ path, reason }) => ({ file: path, reason: storedText(reason, 1) })),
    ...known.map((item) => ({ file: item.path, reason: knownText(item), bug: reportOf(item.bug) })),
  ];
  const tail = {
    declined: unlisted(declined),
    missed: unlisted(missed),
    errors: errors.map(({ path, message }) => ({ file: path, message })),
    builds: builds.map(({ path, images }) => ({ folder: path, images })),
  };
  return { ...head, ...viewOf(format).json(result, { cwd, sums, aside }), ...tail };
}

/** Why `n` files in a cache folder (measureAll()'s `stored`) for `reason` aren't measured, after their paths. */
function storedText(reason, n) {
  const what = n !== 1 && reason === KEPT ? "copies of originals this command kept" : reason;
  return `${what}; ${n === 1 ? "it stays as it is" : "they stay as they are"}`;
}

/** Images measured but not listed, the biggest file first, each with its best quality, rounded down as tell() says it. */
function unlisted(images) {
  return bySize(images).map(({ path, original, score }) => ({ file: path, original, quality: Math.floor(score) }));
}

/** Use the same order in commands, JSON, the table and review, including ties at a cutoff. */
export function bySaving(rows) {
  const saved = (row) => baseIn(row) - row.compressed;
  return [...rows].sort((a, b) => saved(b) - saved(a) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Images, the biggest file first. */
function bySize(images) {
  return [...images].sort((a, b) => b.original - a.original);
}

/** Each reason of `items` with the items left out for it, both in the order found. */
function byReason(items) {
  const reasons = new Map();
  for (const item of items) reasons.set(item.reason, [...(reasons.get(item.reason) ?? []), item]);
  return reasons;
}

/**
 * The check in Markdown, for a GitHub Actions job summary: the savings biggest first, up to
 * REPORT_ROWS, each path as code, and each command in a block GitHub gives a copy button. With a
 * format, each copy's size next to what the image's own shrink would leave, and the `cautions`
 * (cautionsOf()) among the notes.
 */
function markdown({ rows, known = [], errors, format }, { cwd, github, documentation }, says, cautions = []) {
  // a monorepo's packages may each be checked in their own folder, where their commands run
  const folder = inCheckout(cwd);
  // a path in a sentence as code, as in the table: Markdown would read __tests__ as bold "tests". The
  // commands run where the check did, so a folder the heading names is named before each one too.
  const at = folder ? ` in ${code(folder)}` : "";
  const run = ({ words, command }) => (command ? [`${capital(words(code))}, run${at}${command.shell}:`, block(command.text)] : [`${capital(words(code))}.`]);
  // a list of the first REPORT_ERRORS of `items`, each path then `words(item)`; the step's log has the rest
  const bullets = (items, words) => {
    const lines = items.slice(0, REPORT_ERRORS).map((item) => `- ${code(item.path)}: ${prose(words(item))}`);
    if (items.length > REPORT_ERRORS) lines.push(`- …and ${items.length - REPORT_ERRORS} more, in the step's log`);
    return lines.join("\n");
  };
  const blocks = [`### slimdeer --check${format ? ` --format ${format}` : ""}${at}`, `${capital(says.checked)}.`];
  if (rows.length) {
    const { header, cells } = viewOf(format);
    const sorted = bySaving(rows);
    const listed = sorted.slice(0, REPORT_ROWS);
    const uses = github ? documentationUses(listed.map(({ file }) => file), cwd, documentation) : null;
    if (says.firstThree) {
      blocks.push(`**Review the biggest three**${at}. Compare text and icons at 100% before choosing what to keep.`, block(`${says.firstThree.text} --open`));
    }
    const references = uses?.size > 0;
    // the commit checked out, which pull_request_target, say, doesn't give as GITHUB_SHA
    const sha = references ? headCommit(cwd) ?? process.env.GITHUB_SHA : undefined;
    const columns = references ? [...header, "Where"] : header;
    const data = listed.map((row) => {
      const use = uses?.get(row.file);
      return references ? [...cells(row), use ? location(use, cwd, sha) : ""] : cells(row);
    });
    blocks.push(`${capital(says.total)}:`, table(columns, data));
    if (rows.length > REPORT_ROWS) {
      const { original, compressed } = totals(sorted.slice(REPORT_ROWS));
      blocks.push(`…and ${count(rows.length - REPORT_ROWS, "more image")}, which could save ${size(original - compressed)} more.`);
    }
    blocks.push(`${capital(LEGEND)}.`);
  }
  for (const part of [says.declined, says.missed]) if (part) blocks.push(...run(part));
  if (known.length) {
    const which = known.length === 1 ? "1 image is" : `${known.length} images are`;
    // quoted for a POSIX shell, as the summary's commands are
    blocks.push(`${which} left out for a known bug of slimdeer's engine:`, bullets(known, (item) => knownText(item, { platform: "linux" })));
  }
  if (errors.length) {
    const which = errors.length === 1 ? "1 image or folder" : `${errors.length} images or folders`;
    blocks.push(`The check is incomplete: ${which} couldn't be checked:`, bullets(errors, ({ message }) => message));
  }
  for (const part of says.notes) blocks.push(...run(part));
  for (const caution of cautions) blocks.push(`${capital(caution.slice("slimdeer: ".length))}.`);
  if (rows.length) blocks.push(...run(says.preview));
  if (says.shrink) blocks.push(...run(says.shrink));
  return `\n${blocks.join("\n\n")}\n`;
}

/** Link a source location to this checkout. Without a runner origin and revision, show plain code. */
function location({ file, line }, cwd, sha) {
  const label = code(`${pathFrom(cwd, file)}:${line}`);
  const { GITHUB_WORKSPACE: workspace, GITHUB_SERVER_URL: server, GITHUB_REPOSITORY: repo } = process.env;
  if (!workspace || !/^https:\/\/[a-z\d.-]+(?::\d+)?$/i.test(server) || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !/^[a-f0-9]{40}$/i.test(sha)) return label;
  const root = physical(workspace);
  const disk = physical(file);
  if (!within(root, disk)) return label;
  const path = pathFrom(root, disk).split("/").map((part) => encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29")).join("/");
  return `[${label}](${server}/${repo}/blob/${sha}/${path}#L${line})`;
}

/** GitHub Actions workflow commands (`::warning` / `::error`) on image files themselves (`--github`). */
function githubAnnotations(shown, settings) {
  const workspace = process.env.GITHUB_WORKSPACE ? physical(process.env.GITHUB_WORKSPACE) : null;
  const fileAttr = (file, fallback) => {
    const disk = file ? physical(file) : null;
    const rel = workspace && disk && within(workspace, disk) ? pathFrom(workspace, disk) : fallback;
    return rel.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A").replace(/:/g, "%3A").replace(/,/g, "%2C");
  };
  const dataText = (text) => printable(text).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
  const view = viewOf(shown.format);
  const lines = [];
  for (const row of bySaving(shown.rows)) {
    const next = settings.since?.includes("..")
      ? reviewCommand([row.path], { ...settings, since: undefined }, "linux")
      : shrinkCommand([row.path], settings.target, "linux", shown.format);
    const cmd = settings.staged ? "" : ` Run: ${next.text}`;
    const body = view.row(row).slice(row.path.length + 2) + cmd;
    lines.push(`::warning file=${fileAttr(row.file, row.path)},title=slimdeer::${dataText(`${basename(row.file)}: ${body}`)}`);
  }
  for (const err of shown.errors) {
    lines.push(`::error file=${fileAttr(err.file, err.path)},title=slimdeer::${dataText(err.message)}`);
  }
  return lines;
}
