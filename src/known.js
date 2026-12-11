// The two bugs of slimdeer 0.3.1 (engine/) that are reported upstream with a fix not released yet:
// how a failure is told from any other, and how a line says it. An image either one hits is one
// slimdeer can't make smaller, not a mistake, nor a bug to report again. A new engine: try both
// images again (test/helpers.js fade(), flatJpeg()) and drop the ones it fixes.
import { entryKind } from "./cache.js";
import { kind, seeThrough } from "./images.js";
import { quote } from "./text.js";

// test/known.test.js checks it against engine/provenance.json, so a new engine gets both bugs tried again
export const ENGINE = "slimdeer 0.3.1";
const REPORTS = { flat: "https://github.com/heydeer/slimdeer/pull/10", fade: "https://github.com/heydeer/slimdeer/pull/9" };
// as engine.js words them: the encoder's own refusal of quality 0, and a panic, as 0.6.4 to 0.6.9
// worded it too
const FLAT = /^slimdeer couldn't compress this image: no such JPEG quality or table: Options \{ quality: 0,/;
const PANIC = /^slimdeer couldn't (?:compress this image|write this image as WebP): (?:the engine stopped on this image \(out of memory or a bug\)|unreachable \(a bug in HeyDeer's slimdeer engine)/;

/**
 * Which known bug an engine failure is, from its `message` as engine.js words it (0.6.4 cached the
 * same words), the image's `bytes` and the `target` it was asked for: "flat" for a JPEG the engine's
 * quality search takes down to quality 0, which its encoder refuses, at any target: one flat color,
 * or close to it, still reaches the target at quality 1 (slimdeer#10); "fade" for a PNG that fades
 * to transparent, whose palette then has no opaque entry to refine, which panics at an explicit
 * target, as WebP too, since it runs the PNG search (slimdeer#9); else undefined. Every panic reads
 * "unreachable" in the wasm build, so one on an image with no pixel that isn't opaque (an alpha
 * channel alone isn't enough: most RGBA exports are opaque throughout), at the automatic target (the
 * refined palette is tried only when a fixed target is out of reach), or as AVIF is some other bug,
 * which the line then asks to report.
 */
export function knownBug(message, bytes, target) {
  if (typeof message !== "string" || !bytes) return undefined;
  const type = kind(bytes);
  if (type === "jpeg" && FLAT.test(message)) return "flat";
  if (type === "png" && target !== undefined && PANIC.test(message) && seeThrough(bytes)) return "fade";
  return undefined;
}

/**
 * The known bug a cache entry for `bytes` at `target` failed on: its `known`, or for an entry 0.6.4
 * wrote, which holds the engine's words alone, the one they say; undefined for any other entry.
 */
export function knownFailure(entry, bytes, target) {
  if (entryKind(entry) !== "failed") return undefined;
  if (Object.hasOwn(REPORTS, entry.known ?? "")) return entry.known;
  return knownBug(entry.skipped, bytes, target);
}

/** The link to the report of the known bug `bug`, with its fix. */
export function reportOf(bug) {
  return REPORTS[bug];
}

/**
 * What a line after an image's path says of the known bug `bug` it hit at `target`: what slimdeer
 * can't do, with the report, then the way out that fits where it's printed, `where`:
 * - { exclude }: --check and --review, the --exclude that leaves the image out, `exclude` being its
 *   path as --exclude takes it, quoted for `platform`'s shell (on Windows, quotes are PowerShell's);
 * - { rule, start }: the lint, the rule's "exclude" option, `rule` being its path from the project's
 *   folder, and `start` that folder as the lint shows paths, when they start elsewhere;
 * - { instead }: after a semicolon, what to do instead (--review --flagged, which takes no --exclude),
 *   or what a command that was to write the image did instead ("left as is");
 * - {}: none.
 * With `writes`, the command was to write the image or its copy, so slimdeer "can't shrink" a
 * flat-color JPEG rather than measure it. With `format` ("webp"), it is the image's WebP copy that
 * fails, at the quality `target` it aims at. `option` names the target as it was given: "target" for
 * the rule's option (the default with `rule`), else "--target".
 */
export function knownLine(bug, target, where = {}, platform = process.platform) {
  const report = `(a known bug, reported with a fix: ${REPORTS[bug]})`;
  const { exclude, rule, start, instead, writes = false, format, option = rule === undefined ? "--target" : "target" } = where;
  const excludes = exclude !== undefined || rule !== undefined;
  // as a path, so one starting with - isn't read as an option; in cmd.exe, PowerShell's quotes would be
  // part of the pattern
  const pattern = exclude === undefined ? undefined : quote(exclude, platform);
  const shell = platform === "win32" && pattern?.startsWith("'") ? " (in PowerShell)" : "";
  const out = exclude !== undefined
    ? `. To stop seeing this, add --exclude ${pattern}${shell}${wild(exclude)}`
    : rule !== undefined
      ? `. To stop seeing this, add ${JSON.stringify(rule)} to the rule's "exclude" option${start ? ` (its paths start at ${start})` : ""}${wild(rule)}`
      : instead ? `; ${instead}` : "";
  if (bug === "flat") return `${ENGINE} can't ${writes ? "shrink" : "measure"} a flat-color JPEG ${report}${out}`;
  // a copy aims at a quality, given or its shrink's
  if (format) return `${ENGINE} fails on this PNG's fade to transparent as WebP at quality ${Math.round(target)} ${report}${out}`;
  const what = `${ENGINE} fails on this PNG's fade to transparent at ${option} ${target} ${report}`;
  // the automatic target retries it at the quality floor, and takes a failure there as a miss (engine.js)
  return excludes ? `${what}; at the automatic target it is measured${out}` : `${what}${out}`;
}

/**
 * What an exclusion of `path` says when the name holds a * or ?: both are wildcards in "exclude" and
 * --exclude, which have no escape, so it leaves out other names too. Else "".
 */
function wild(path) {
  const chars = [...new Set(path.match(/[*?]/g) ?? [])];
  if (chars.length === 0) return "";
  return ` (a pattern, whose ${chars.join(" and ")} ${chars.length === 1 ? "matches" : "match"} other names too)`;
}
