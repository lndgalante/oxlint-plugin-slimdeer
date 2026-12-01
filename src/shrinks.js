// What the command does with the images it's given, or with --flagged: makes each smaller in place
// (shrink.js), or with -o writes the one image to OUT, one image in this thread and several on the
// pool's engines; keeps a copy of each original git can't give back, and says how to put it back;
// then what it all saved. --format writes copies instead (copies.js).
import { basename, dirname, join, resolve } from "node:path";
import { eachImage } from "./batch.js";
import { readFlagged } from "./flagged.js";
import { restorable } from "./git.js";
import { knownLine } from "./known.js";
import { physical } from "./paths.js";
import { offerRule } from "./setup.js";
import { shrink } from "./shrink.js";
import { count, pathFrom, plain, printable, restoreCommand, size } from "./text.js";

/**
 * Shrinks `jobs` ([{ input, target, lint }], each image once), each at its own target, in place or to
 * `output` (-o, one image), on at most `workers` engines, printing a line per image as it lands.
 * `fromLint` when the list a lint here left named them (--flagged); `status` is the exit code so far.
 * Resolves the exit code: 1 if an image wasn't shrunk (or the run started at 1), else 0.
 */
export async function shrinkImages(jobs, { output, workers, fromLint, status = 0 }) {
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
  const several = jobs.length > 1;
  if (several) console.error(`slimdeer: shrinking ${count(jobs.length, "image")} in place (lossy; git can undo committed images, and any other is copied first)`);
  let finished = 0;
  let original = 0;
  let compressed = 0;
  let shrunk = 0;
  const done = ({ input, target }, result) => {
    const step = several ? `[${++finished}/${jobs.length}] ${input}` : input;
    if (result.error) {
      console.error(printable(`${step}: ${failure(result, target, several || output === undefined ? "left as is" : "nothing written")}`));
      status = 1;
      return;
    }
    // with -o, say where it wrote, so a preview doesn't read like an in-place write
    console.log(printable(`${output === undefined ? step : `${step} → ${output}`}: ${result.text}`));
    if (result.kept) sayKept(input, result.kept);
    if (result.written) {
      shrunk++;
      original += result.original;
      compressed += result.written;
    }
  };
  const work = jobs.map(({ input, target, lint }) => ({ input, target, file: input, message: { file: input, target, out: input, lint, committed: committed(input) } }));
  const died = await eachImage(work, { here: ({ input, target, message }) => shrink(input, output ?? input, target, message.lint, message.committed), done, workers });
  if (died) {
    console.error(printable(`oxlint-plugin-slimdeer: ${plain(died)}`));
    return 1;
  }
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
