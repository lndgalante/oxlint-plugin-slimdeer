// What the command does with the images it's given, or with --flagged: makes each smaller in place
// (shrink.js), or with -o writes the one image to OUT on the worker pool. Keeps a copy of each
// original git can't give back and says how to put it back,
// then what it all saved. --format writes copies instead (copies.js).
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { eachImage } from "./batch.js";
import { scoreOf } from "./cache.js";
import { readFlagged } from "./flagged.js";
import { restorable } from "./git.js";
import { knownLine } from "./known.js";
import { physical } from "./paths.js";
import { offerRule } from "./setup.js";
import { count, pathFrom, plain, printable, restoreCommand, size } from "./text.js";
import { json as toJson } from "./workflow.js";
import { SCHEMA, VERSION } from "./version.js";

/**
 * Shrinks `jobs` ([{ input, target, lint }], each image once), each at its own target, in place or to
 * `output` (-o, one image), on at most `workers` engines, printing a line per image as it lands; with
 * `json` (-o alone), that line goes to stderr, and stdout gets the result as JSON (asJson()).
 * `fromLint` when the list a lint here left named them (--flagged); `status` is the exit code so far.
 * Resolves the exit code: 1 if an image wasn't shrunk (or the run started at 1), else 0.
 */
export async function shrinkImages(jobs, { output, workers, fromLint, status = 0, json = false }) {
  // the copies and images are named as the disk spells them, so the folder they're named from is too:
  // Windows keeps the current folder as it was typed (a short name like RUNNER~1, a subst drive), and
  // that spelling would put ../../.. before each
  const here = physical(process.cwd());
  // A file written over, each image in place or what -o's OUT holds, is copied first (shrink.js)
  // unless git can give back its bytes as they are now (git.js): `committed` is their SHA-256
  const over = output === undefined ? jobs.map(({ input }) => resolve(input)) : existsSync(output) ? [resolve(output)] : [];
  const answers = restorable(over);
  const committed = (file) => answers.get(resolve(file))?.committed;
  const say = json ? console.error : console.log;
  const kept = []; // the copy of each image whose original this run kept
  // how to put a kept file back, after the image's own line and on its stream: a script that keeps
  // the results keeps this too
  const sayKept = (file, copy) => {
    kept.push(physical(copy));
    say(keptLine(file, copy, answers, here, output === undefined ? "its original" : "what was there"));
  };

  // Show progress for batches, with each line printed as its reply lands.
  const several = jobs.length > 1;
  if (several) console.error(`slimdeer: shrinking ${count(jobs.length, "image")} in place (lossy; git can undo committed images, and any other is copied first)`);
  let finished = 0;
  let original = 0;
  let compressed = 0;
  let shrunk = 0;
  let answered; // -o's result, for --json
  const done = ({ input, target }, result) => {
    const step = several ? `[${++finished}/${jobs.length}] ${input}` : input;
    if (result.error) {
      const why = failure(result, target, several || output === undefined ? "left as is" : "nothing written");
      console.error(printable(`${step}: ${why}`));
      answered = { input, error: why };
      status = 1;
      return;
    }
    answered = { input, ...result };
    // with -o, say where it wrote, so a preview doesn't read like an in-place write
    say(printable(`${output === undefined ? step : `${step} → ${output}`}: ${result.text}`));
    if (result.kept) sayKept(output ?? input, result.kept);
    if (result.written) {
      shrunk++;
      original += result.original;
      compressed += result.written;
    }
  };
  const work = jobs.map(({ input, target, lint, reviewed }) => ({ input, target, file: input, message: { file: input, target, out: output ?? input, lint, reviewed, committed: committed(output ?? input) } }));
  const died = await eachImage(work, { done, workers });
  if (died) {
    console.error(printable(`oxlint-plugin-slimdeer: ${plain(died)}`));
    return 1;
  }
  if (json && answered) console.log(toJson(asJson(answered, output, kept[0] && pathFrom(here, kept[0]))));
  // -o's file is a preview: the image is as it was
  if (shrunk === 0 || output !== undefined) return status;
  // a lint here left the list it flagged, and linting again shows what's left. Without one, the lines
  // above are the answer: --check counts an image this command wrote as already optimized, without
  // measuring it again, so it would confirm nothing.
  const linted = fromLint || readFlagged(process.cwd()) !== null;
  if (several) {
    // each package keeps its own: one folder is named, several are each package's
    const folders = new Set(kept.map((copy) => dirname(dirname(copy))));
    const where = folders.size === 1 ? pathFrom(here, [...folders][0]) : "each package's node_modules/.cache/slimdeer/originals";
    const originals = kept.length ? `; kept ${count(kept.length, "original")} in ${where}` : "";
    console.error(printable(`slimdeer: ${count(shrunk, "image")}, ${size(original)} → ${size(compressed)} (${size(original - compressed)} smaller)${originals}.${linted ? " Lint again to check." : ""}`));
  }
  offerRule({ linted });
  return status;
}

/**
 * The line that says `file`'s bytes are kept in `copy`, and the command that puts them back, with paths
 * from `here`: `answers` is what git said of the file (restorable()), and `what` names the bytes.
 */
export function keptLine(file, copy, answers, here, what = "its original") {
  // each as the disk spells it, and an image reached through a link as the file it leads to, which
  // git was asked about, and which cp and Copy-Item then write rather than the link
  copy = physical(copy);
  // named as its copy is: shrink() names the copy as the disk spells the image, which physical()
  // alone didn't give on Windows runners (Logo.png typed for logo.png kept its typed case there)
  const image = pathFrom(here, join(dirname(physical(resolve(file))), basename(copy)));
  const reason = answers.get(resolve(file))?.reason ?? "changed since the last commit";
  const { text, shell } = restoreCommand(pathFrom(here, copy), image);
  return printable(`slimdeer: git can't restore ${image} (${reason}), so ${what} is kept; to put it back, run${shell}: ${text}`);
}

/**
 * -o --json's document (docs/cli.md) for the image `input` (as given) written to `output` (as given),
 * from shrink()'s `reply` or { error }, with `kept`, the copy of what OUT held, from the current
 * folder: every field always there, null where it doesn't apply.
 */
function asJson({ input, error, outcome, score, original, written, copied }, output, kept) {
  const failed = error !== undefined;
  return {
    schema: SCHEMA,
    version: VERSION,
    input,
    output,
    outcome: failed ? null : outcome,
    score: failed ? null : scoreOf({ outcome, score }),
    original: failed ? null : original,
    compressed: failed ? null : (written ?? original),
    copiedAsIs: copied === true,
    kept: kept ?? null,
    error: failed ? error : null,
  };
}

/**
 * Why an image wasn't shrunk at `target`, from a worker's { error, known }: a known bug of the engine
 * said plainly, with what was done instead (`left`), else as the error says it. Either way the
 * command exits 1, as for an image slimdeer turns down (a CMYK JPEG): it was asked to shrink that
 * image and couldn't, though nothing is wrong with it. --format, whose work includes the images it
 * leaves out for a reason it names (no copy reaching the quality, say), takes a known bug as one of
 * those (convert.js), so there only -o's file makes it exit 1.
 */
function failure({ error, known }, target, left) {
  if (known) return knownLine(known, target, { instead: left, writes: true });
  return error;
}
