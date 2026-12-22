// What a lint flagged, in all: a table at the end of the run, biggest saving first, and the list that
// `npx oxlint-plugin-slimdeer --flagged` shrinks, so nobody copies paths from warnings one by one.
// The table also lists images the run measured that got no warning, as they're named only where the
// run can't warn (a stylesheet, a page, a template, code it didn't lint or resolve), each with where
// it is named instead, if anywhere. In GitHub Actions, the job summary gets the tables too, with more
// rows, and the commands that review and shrink the flagged images; the other hints stay on stderr.
import { readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { getEnvironmentData, isMainThread, setEnvironmentData, threadId } from "node:worker_threads";
import { cacheDir, entryKind, fileKey, floored, makeDir, read, reportable } from "./cache.js";
import { notice, pending } from "./compat.js";
import { discardFlagged, writeFlagged } from "./flagged.js";
import { eslintCache, eslintCommand, forPeople } from "./linter.js";
import { appendJobSummary, block, capital, code, inCheckout, table } from "./markdown.js";
import { DOCS, namedIn, SOURCES } from "./mentions.js";
import { RULE } from "./options.js";
import { physical, within } from "./paths.js";
import { nextMetadata } from "./project.js";
import { projectImages } from "./scan.js";
import { belowReview, columns, count, LEGEND, pathFrom, printable, reviewCommand, runner, seeFirst, shrinkCommand, size, smaller } from "./text.js";

// Rows shown per table; the rest are counted, and --flagged still takes them all.
const ROWS = 10;
const UNNAMED_ROWS = 5;
// The job summary has room for the rows a reader would scroll through. Finding where an image is
// named searches the project's files, so fewer of those.
const REPORT_ROWS = 200;
const REPORT_UNNAMED_ROWS = 50;
const NOWHERE = "nothing names it";
const BUILT = "path may be built in";
const SHARE_HOURS = 1; // a thread's share older than this was left by a run that died
// When this process started, in ms by the clock that never jumps, which each of its threads reads
// alike to within microseconds: a thread's share says which run it's from.
const STARTED = Number(process.hrtime.bigint()) / 1e6 - process.uptime() * 1000;

const union = (name) => (items) => {
  for (const item of items) run[name].add(item);
};
const either = (name) => (yes) => {
  run[name] ||= yes;
};

/**
 * What this run has seen, field by field: each one's value as the run starts, and how a lint thread's
 * share of it joins this thread's (gather()). share() sends them all, so a new one needs only its line
 * here.
 */
const FIELDS = {
  // physical image path -> { original, compressed, score, target, key (the cache key of the bytes
  // measured), cacheDir (the folder it was measured into, when not its own package's local one), file:
  // the path as code first spelled it, files: the linted files warning about it }
  flagged: {
    empty: () => new Map(),
    join: (entries) => {
      for (const [file, entry] of entries) {
        for (const [from, ids] of entry.files) for (const id of ids) flag(file, from, entry, id);
      }
    },
  },
  // every image linted code names, flagged or not
  named: { empty: () => new Set(), join: union("named") },
  // physical image path -> targets required by every enabled reference
  targets: {
    empty: () => new Map(),
    join: (entries) => {
      for (const [file, required] of entries) for (const target of required) requireTarget(file, target === "auto" ? undefined : target);
    },
  },
  // each distinct project/configuration pair, including scoped overrides
  roots: {
    empty: () => new Map(),
    join: (entries) => {
      for (const [key, scope] of entries) run.roots.set(key, scope);
    },
  },
  // the extensions of the files linted, like ".tsx"
  kinds: { empty: () => new Set(), join: union("kinds") },
  // the data of a lint's "incomplete" problem that no linted file could report yet (rule.js)
  owed: {
    empty: () => null,
    join: (data) => {
      run.owed ??= data;
    },
  },
  // whether a linted file reported that problem
  settled: { empty: () => false, join: either("settled") },
  // For the line that says no image is worth a warning (noneFlagged()). What this run's own batches
  // measured: how many images, how many of those the quality floor turned down, whether one failed,
  // and the physical paths they were given. Each thread's own: a batch waits for another's lock, so
  // no image is measured twice.
  measuring: { empty: () => ({ computed: 0, declined: 0, stopped: false, files: new Set() }), join: (counts) => measured(counts) },
  // the images linted code names that have a measurement, as physical paths
  checked: { empty: () => new Set(), join: union("checked") },
  // the thresholds and target each was checked at: JSON of [minSavedBytes, minSavedPercent, target or null]
  asks: { empty: () => new Set(), join: union("asks") },
  // whether the quality floor alone keeps one of them from a warning
  turnedDown: { empty: () => false, join: either("turnedDown") },
  // whether a comment keeps a reportable image from its warning
  kept: { empty: () => false, join: either("kept") },
};
const fresh = () => Object.fromEntries(Object.entries(FIELDS).map(([name, { empty }]) => [name, empty()]));
let run = fresh();
let sequence = 0;
const watched = new Set();
const watchedKinds = new Set();

// Count attempted records independently of the files. A failed first write, a lost last
// record or even a missing threads directory must not publish a partial bulk list.
const COUNTER = "slimdeer.summary.records";
if (isMainThread && eslintCommand(process.argv)) setEnvironmentData(COUNTER, new Int32Array(new SharedArrayBuffer(4)));
const records = getEnvironmentData(COUNTER);
let dirty = false;
let sharedNotices = 0;

/**
 * Notes an image a warning in linted file `from` was reported for: one warning per file, however often
 * it's linted, and one image however code spells it (logo.png for Logo.png, a symlink to it).
 */
export function flag(file, from, entry, id = RULE) {
  const path = physical(file);
  const previous = run.flagged.get(path);
  const files = previous?.files ?? new Map();
  files.set(from, (files.get(from) ?? new Set()).add(id));
  // A shared image must keep the strictest quality requested by its reported references.
  const strictest = previous && stricter(previous, entry) ? previous : entry;
  run.flagged.set(path, { ...strictest, file: previous?.file ?? entry.file ?? file, files });
  dirty = true;
}

/** Notes an image linted code names. */
export function name(file) {
  if (!run.named.has(file)) {
    run.named.add(file);
    dirty = true;
  }
}

/** A target constrains bulk compression even when its reference produces no warning. */
export function requireTarget(file, target) {
  const path = physical(file);
  const required = run.targets.get(path) ?? new Set();
  const value = target ?? "auto";
  if (!required.has(value)) {
    required.add(value);
    run.targets.set(path, required);
    dirty = true;
  }
}

/** Notes a project the lint ran in, the options it ran with, and the file it lints, to find images nothing names. */
export function watch(root, options, from) {
  const key = JSON.stringify([root, options]);
  if (!watched.has(key)) {
    watched.add(key);
    run.roots.set(key, { root, options });
    dirty = true;
  }
  if (from) {
    const ext = extname(from).toLowerCase();
    if (!watchedKinds.has(ext)) {
      watchedKinds.add(ext);
      run.kinds.add(ext);
      dirty = true;
    }
  }
}

/** Leaves the "incomplete" problem's data for a later file to report. */
export function owe(data) {
  run.owed = data;
  dirty = true;
}

/** Notes that a linted file reported the "incomplete" problem, so none is owed. */
export function settle() {
  run.owed = null;
  run.settled = true;
  dirty = true;
}

/** The "incomplete" problem's data no file has reported yet, or null. */
export function owing() {
  return run.owed;
}

/**
 * Notes what one of this run's batches measured (batch.js fill()'s counts, one per cache key), the
 * `files` it was given, or that it `stopped` before it was done.
 */
export function measured({ computed = 0, declined = 0, stopped = false, files = [] }) {
  run.measuring.computed += computed;
  run.measuring.declined += declined;
  run.measuring.stopped ||= stopped;
  // by path, as the line counts images: one measured at two targets is still one
  for (const file of files) run.measuring.files.add(physical(file));
  dirty = true;
}

/** Notes what the cache holds for an image linted code names (`entry`, or null), at the rule's `target` and thresholds. */
export function seen(file, entry, target, thresholds) {
  // after a warning, or one a comment keeps, the run won't end with noneFlagged()'s line
  if (run.flagged.size || run.kept || entryKind(entry) !== "measured") return;
  const path = physical(file);
  const ask = JSON.stringify([thresholds.minSavedBytes, thresholds.minSavedPercent, target ?? null]);
  const turned = floored(entry, target, thresholds);
  if (!run.checked.has(path) || !run.asks.has(ask) || (!run.turnedDown && turned)) {
    run.checked.add(path);
    run.asks.add(ask);
    run.turnedDown ||= turned;
    dirty = true;
  }
}

/** Notes that a comment keeps a reportable image from its warning, and from --flagged. */
export function keep() {
  if (!run.kept) {
    run.kept = true;
    dirty = true;
  }
}

/**
 * ESLint's --concurrency lints in worker threads, each with its own copy of this module: each leaves
 * what it saw for the main thread, after every file it lints (a thread may be stopped without warning),
 * and only the main thread prints. oxlint runs every rule on its main thread.
 */
export function share(cwd = process.cwd()) {
  if (isMainThread || !watched.size || (!dirty && pending.length === sharedNotices)) return;
  if (records) Atomics.add(records, 0, 1);
  try {
    const dir = join(cacheDir(cwd), "threads");
    if (!sequence) makeDir(dir);
    const path = join(dir, `${process.pid}-${threadId}-${Math.round(STARTED)}.jsonl`);
    // Each completed file contributes only new references. The main thread merges them
    // using the same rules as before (including suppressions and multiple targets).
    const state = { started: STARTED, sequence, notices: pending.slice(sharedNotices), run };
    const json = JSON.stringify(state, (_, value) => value instanceof Set || value instanceof Map ? [...value] : value);
    writeFileSync(path, json + "\n", { flag: sequence ? "a" : "wx" });
    sequence++;
    // A suppressed diagnostic can still be owed to the next file in this worker.
    run = { ...fresh(), owed: run.owed };
    sharedNotices = pending.length;
    dirty = false;
  } catch (error) {
    if (!records) {
      discardFlagged(cwd);
      throw new Error(`slimdeer: could not save the lint worker's summary: ${error.message}`, { cause: error });
    }
  }
}

/** Merge complete records, including those before an interrupted write. Return false on any gap. */
function gather(cwd) {
  const dir = join(cacheDir(cwd), "threads");
  let names;
  const expected = records && Atomics.load(records, 0);
  try {
    names = readdirSync(dir);
  } catch {
    return !expected;
  }
  let received = 0;
  let complete = true;
  for (const name of names) {
    const [match, pid, started = STARTED] = /^(\d+)-\d+(?:-(\d+))?\.jsonl?$/.exec(name) ?? [];
    if (!match) continue;
    const path = join(dir, name);
    // not one a killed run with this process's ID left, maybe cut short
    const mine = Number(pid) === process.pid && sameStart(started);
    try {
      if (!mine && Date.now() - statSync(path).mtimeMs < SHARE_HOURS * 3600e3) continue;
      if (mine && name.endsWith(".jsonl")) {
        let next = 0;
        const lines = readFileSync(path, "utf8").split("\n");
        // The last record is only committed once its newline is on disk.
        if (lines.pop() !== "") complete = false;
        for (const line of lines) {
          const state = JSON.parse(line);
          if (!sameStart(state.started)) break;
          if (state.sequence !== next++) complete = false;
          for (const [field, value] of Object.entries(state.run)) FIELDS[field].join(value);
          for (const [key, text] of state.notices) notice(key, text);
          received++;
        }
      }
    } catch {
      if (mine) complete = false;
    }
    try {
      rmSync(path, { force: true });
    } catch {
      // Older files are collected on later runs.
    }
  }
  return complete && (expected === undefined || expected === received);
}

/** Whether a process that started at `ms` is this one: another may have had its ID. */
function sameStart(ms) {
  return Math.abs(ms - STARTED) < 100;
}

/** ESLint suppresses a file's reports for a rule only while their count stays within its allowance.
 * Rule visitors cannot see the final severity, so a remaining allowance also protects an image when
 * a project later downgrades an error to a warning. An unsuppressed reference can still flag it.
 */
function applySuppressions(cwd) {
  const args = process.argv.slice(2);
  if (args.includes("--stdin")) return;
  const option = args.findLastIndex((arg) => /^--suppressions-location(?:=|$)/.test(arg));
  const location = option < 0 ? "eslint-suppressions.json" : args[option] === "--suppressions-location" ? args[option + 1] : args[option].slice("--suppressions-location=".length);
  let allowances;
  try {
    let path = resolve(cwd, location);
    if (statSync(path).isDirectory()) {
      const candidates = readdirSync(path).filter((name) => name.startsWith("suppressions_"));
      if (!candidates.length) return;
      if (candidates.length > 1) throw new Error("ambiguous suppressions directory");
      path = join(path, candidates[0]);
    }
    allowances = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT" && option < 0) return;
    // An unreadable or ambiguous suppression list must not leave a previous list of writes active.
    run.kept = true;
    run.flagged.clear();
    process.stderr.write("slimdeer: cannot read ESLint bulk suppressions, so no referenced images are flagged. Give --suppressions-location a readable JSON file.\n");
    return;
  }

  const reports = new Map();
  for (const { files } of run.flagged.values()) {
    for (const [from, ids] of files) {
      const rules = allowances?.[pathFrom(cwd, from)];
      if (!rules) continue;
      for (const id of ids) {
        if (!(rules[id]?.count > 0)) continue;
        const group = JSON.stringify([from, id]);
        const pending = reports.get(group) ?? { from, id, count: rules[id].count, files: [] };
        pending.files.push(files);
        reports.set(group, pending);
      }
    }
  }
  for (const { from, id, count, files } of reports.values()) {
    if (files.length > count) continue;
    run.kept = true;
    for (const refs of files) {
      const ids = refs.get(from);
      ids.delete(id);
      if (!ids.size) refs.delete(from);
    }
  }
  for (const [path, entry] of run.flagged) if (!entry.files.size) run.flagged.delete(path);
}

/** Prints the table on stderr and leaves the list in `cwd`; once, as the lint exits, on the main thread. */
export function summarize(cwd = process.cwd()) {
  if (!isMainThread) return;
  const complete = gather(cwd);
  if (!complete) {
    run.measuring.stopped = true;
    process.exitCode ||= 1;
    process.stderr.write("slimdeer: this lint is incomplete because a worker report is missing or damaged. Run again without --concurrency.\n");
  }
  // every file linted after a run that ran out of time turned the rule off at its first line, where
  // the problem would go (rule.js), and no other lint thread reported one: the lint still fails
  if (run.owed && !run.settled) {
    process.stderr.write(`slimdeer: this lint is incomplete, with ${run.owed.left} not measured yet, so it fails (a comment turning the rule off hides the problem that says so)\n`);
    process.exitCode ||= 1;
  }
  // ESLint's --cache replays cached warnings without running the rule: they may be stale, and this run
  // saw only the files that changed, if any, so neither a table nor a new --flagged list would be right
  if (eslintCache()) {
    const discarded = discardFlagged(cwd);
    if (forPeople() || !discarded) {
      const note = discarded ? "" : " An older list may remain. Avoid --flagged until a full lint succeeds.";
      process.stderr.write(`slimdeer: with eslint --cache, warnings can be stale and there is no summary; run without --cache before using --flagged.${note}\n`);
    }
    return;
  }
  // a process that linted nothing (ESLint's main thread, when worker threads did the linting and
  // left nothing) has nothing to say, and mustn't empty the list the last lint left
  if (complete && run.roots.size === 0) return;
  // ESLint applies its bulk suppressions after rule visitors finish, including on the run that
  // creates the file. Wait for all the threads and the final counts before making a write list.
  if (run.flagged.size && eslintCommand(process.argv)) applySuppressions(cwd);
  const entries = [...run.flagged.values()];
  const images = bySaving(entries.filter((entry) => meetsTargets(entry.file, entry.target)).map((entry) => [entry.file, entry]));
  const held = entries.filter((entry) => !meetsTargets(entry.file, entry.target)).map((entry) => entry.file);
  const needsUnnamed = forPeople() || [...run.roots.values()].some(({ options }) => options.unreferenced && options.unreferenced !== "summary");
  const scan = needsUnnamed ? scanned() : [];
  const unnamed = needsUnnamed ? unnamedImages(scan) : [];
  const flaggedUnnamed = unnamed
    .filter(([, , , options]) => options.unreferenced === "flag" || options.unreferenced === "error")
    .map(([file, entry, root, { dir }]) => [file, {
      ...entry,
      cacheDir: dir === cacheDir(root) ? undefined : dir,
    }]);
  const failedUnnamed = unnamed.filter(([, , , options]) => options.unreferenced === "error");
  if (failedUnnamed.length) {
    process.exitCode ||= 1;
    if (!forPeople()) process.stderr.write(`slimdeer: ${count(failedUnnamed.length, "unreferenced image")} exceeded the savings thresholds (unreferenced: "error")\n`);
  }
  // a clean run replaces an older list, and leaves an empty one where the cache folder is already, so
  // --flagged says there's nothing to shrink rather than asking for the lint that just ran; it makes
  // no folder just for that
  const combinedFlagged = bySaving([...images, ...flaggedUnnamed]);
  const incomplete = Boolean(run.owed) || run.settled || run.measuring.stopped;
  const published = incomplete
    ? { stale: !discardFlagged(cwd) }
    : writeFlagged(cwd, combinedFlagged, run.flagged.size > 0 || flaggedUnnamed.length > 0);
  const problem = published.error ? `Could not refresh the flagged list (${published.error.code ?? "write failed"}).` : "";
  const stale = published.stale ? "An older list may remain. Avoid --flagged until a full lint succeeds." : "";
  const warning = [problem, stale].filter(Boolean).join(" ");
  if (warning) process.stderr.write(`slimdeer: ${warning}\n`);
  if (!forPeople()) return;

  if (images.length === 0 && unnamed.length === 0 && held.length === 0) {
    const line = noneFlagged(scan);
    if (line) process.stderr.write(`slimdeer: ${line}\n`);
    if (!warning && !incomplete) return;
  }
  // GitHub Actions names a file for each step's job summary
  const report = process.env.GITHUB_STEP_SUMMARY;
  // the unnamed images say where they're named, as no warning can point there
  const places = unnamed.slice(0, report ? REPORT_UNNAMED_ROWS : UNNAMED_ROWS).map(place);
  const found = { images, unnamed, places, held, incomplete, warning, says: sentences(images, unnamed, held, combinedFlagged, published.id) };
  // a file name's control characters (an escape sequence, a line break) would restyle the terminal or
  // break a row: replaced, as in the job summary, by a character as wide
  const lines = terminal(cwd, found);
  if (lines.length) process.stderr.write(`${lines.map(printable).join("\n")}\n`);
  // GitHub annotates a step's first 10 warnings only, and the table above is deep in its log
  if (report) {
    try {
      appendJobSummary(report, markdown(cwd, found));
    } catch {
      // the table on stderr still tells
    }
  }
}

/**
 * What the summary says of `images` (flagged, [path, entry]), `unnamed` and `held`, in both the
 * terminal's lines and the job summary: `flagged`, `unnamed` and `held`, the sentences that lead
 * their lists, and `shrink`, the command that shrinks the flagged images ({ say, command }).
 */
function sentences(images, unnamed, held, selection, id) {
  const says = {};
  if (images.length) {
    // an image named in many files warns in each: say so, or the counts look wrong
    const warnings = images.reduce((sum, [, image]) => sum + image.files.size, 0);
    const often = warnings > images.length ? ` (${count(warnings, "warning")})` : "";
    const { saved, detail } = total(images);
    says.flagged = `${count(images.length, selection.length > images.length ? "referenced image" : "flagged image")}${often} could be ${saved} smaller in all (${detail})`;
  }
  if (id && selection.length) {
    const which = selection.length === 1 ? "flagged image" : `${selection.length} flagged images`;
    if (selection.length > images.length) {
      const { saved, detail } = total(selection);
      says.total = `the ${which} in --flagged could be ${saved} smaller in all (${detail}), including ${count(selection.length - images.length, "image")} with no warning`;
    }
    says.preview = preview(selection, id);
    says.shrink = { say: `to shrink the ${which} in place (lossy, so commit first)`, command: { text: `${runner()} --flagged --lint-id ${id}`, shell: "" } };
  }
  if (unnamed.length) {
    // no warning points at these: they're named in CSS, HTML and the like, in JS or TS the rule
    // didn't lint or resolve, or nowhere. "This run", not "the rule": a file a one-file lint or
    // lint-staged left out gets its warning when it's linted.
    const lead = run.flagged.size ? `also ${count(unnamed.length, "image")} with no warning` : `no warnings, but ${count(unnamed.length, "image")}`;
    says.unnamed = `${lead} could be ${total(unnamed).saved} smaller (named only where this run can't warn, or nowhere)`;
  }
  if (held.length) says.held = `left ${count(held.length, "shared image")} out of --flagged because another reference requires a different quality target`;
  return says;
}

/**
 * The summary's lines on stderr: the tables, then the commands for the flagged images, then, for the
 * images with no warning, the commands that review and shrink them and the hints only a terminal gets
 * (a file extension the run didn't lint, the "exclude" that leaves them out, an image nothing names).
 */
function terminal(cwd, { images, unnamed, places, held, says, incomplete }) {
  const shownUnnamed = unnamed.slice(0, UNNAMED_ROWS);
  const row = ([file, entry]) => [pathFrom(cwd, file), ...numbers(entry)];
  const header = ["image", "now", "after", "saves", "quality"];
  const rows = [header, ...images.slice(0, ROWS).map(row), ...shownUnnamed.map((image, i) => [...row(image), said(cwd, places[i])])];
  const width = (column) => Math.max(...rows.map((cells) => columns(cells[column] ?? "")));
  const line = ([path, before, after, saved, score, place], arrow = "→") =>
    `  ${path}${" ".repeat(width(0) - columns(path))}  ${before.padStart(width(1))} ${arrow} ${after.padStart(width(2))}  ${saved.padStart(width(3))}  ${score.padStart(width(4))}${place === undefined ? "" : `  ${place}`}`.trimEnd();
  const lines = [];
  if (images.length) {
    lines.push(`slimdeer: ${says.flagged}:`, line(header, " "));
    lines.push(...rows.slice(1, 1 + Math.min(images.length, ROWS)).map((cells) => line(cells)));
    if (images.length > ROWS) lines.push(`  ${more(images, ROWS)}`);
  }
  if (unnamed.length) {
    lines.push(`slimdeer: ${says.unnamed}:`);
    if (!images.length) lines.push(line(header, " "));
    lines.push(...rows.slice(1 + Math.min(images.length, ROWS)).map((cells) => line(cells)));
    if (unnamed.length > UNNAMED_ROWS) lines.push(`  ${more(unnamed, UNNAMED_ROWS)}`);
  }
  if (images.length || unnamed.length) lines.push(`slimdeer: ${LEGEND}`);
  if (says.total) lines.push(`slimdeer: ${says.total}`);
  if (says.preview) {
    for (const { say, command } of [says.preview, says.shrink]) lines.push(`slimdeer: ${say}, run${command.shell}: ${command.text}`);
  }
  if (unnamed.length && !incomplete) lines.push(...unnamedLines(cwd, { images, unnamed, places }));
  if (held.length) {
    lines.push(`slimdeer: ${says.held}:`);
    lines.push(...held.slice(0, ROWS).map((file) => `  ${pathFrom(cwd, file)}`));
    if (held.length > ROWS) lines.push(`  …and ${count(held.length - ROWS, "more image")}`);
    lines.push("slimdeer: use one target for each shared image before compressing it in bulk.");
  }
  return lines;
}

/**
 * The terminal's lines for the images no warning points at, after their table: the commands that
 * review and shrink the rows shown, one per set of options, then the hints only a terminal gets.
 */
function unnamedLines(cwd, { images, unnamed, places }) {
  const lines = [];
  const shownUnnamed = unnamed.slice(0, UNNAMED_ROWS);
  const which = unnamed.length === 1 ? "it" : "them";
  const separate = ([, , , options]) => !options.unreferenced || options.unreferenced === "summary";
  const separateCount = unnamed.filter(separate).length;
  const commands = new Map(); // the commands' options -> the paths they name, and how many are below quality 80
  for (const image of shownUnnamed.filter(separate)) {
    const [file, entry] = image;
    const settings = commandSettings(image);
    const id = JSON.stringify(settings);
    const group = commands.get(id) ?? { settings, paths: [], low: 0 };
    group.paths.push(pathFrom(cwd, file));
    if (seeFirst(entry)) group.low++;
    commands.set(id, group);
  }
  // the command takes the rows shown, as --check's takes its 10 biggest
  const groups = separateCount !== unnamed.length || commands.size > 1;
  for (const { settings, paths, low } of commands.values()) {
    const shrunk = groups ? `the ${count(paths.length, "listed image")} in this command` : unnamed.length > UNNAMED_ROWS ? `the ${UNNAMED_ROWS} biggest of ${unnamed.length}` : which;
    // below quality 80, the page first, as a warning gives it: no warning points at these, and after
    // the flagged images' lines, "it" would read as one of those
    if (low) {
      const them = images.length ? `${unnamed.length === 1 ? "the image" : shrunk === which ? `the ${unnamed.length} images` : shrunk} with no warning` : shrunk;
      const review = reviewCommand(paths, settings);
      lines.push(`slimdeer: to see ${them} before and after${paths.length === 1 ? "" : " on one page"} first${belowReview(low, paths.length)}, run${review.shell}: ${review.text}`);
    }
    const command = shrinkCommand(paths, settings.target);
    lines.push(`slimdeer: to shrink ${images.length ? `${shrunk} too` : `${shrunk} in place (lossy, so commit first)`}, run${command.shell}: ${command.text}`);
  }
  const all = unnamed.length > UNNAMED_ROWS && reviewAll(cwd, unnamed.filter(separate));
  if (all) lines.push(`slimdeer: to see every image that could be smaller on one page and pick the ones to shrink, run${all.shell}: ${all.text}`);
  // an ESLint config that lints only .js files, say: "exclude" isn't the answer there
  const unlinted = new Map(); // JS or TS extensions this run linted no file of -> a file that names an image
  for (const { what, page } of places.slice(0, UNNAMED_ROWS)) {
    // a path built at runtime gets no warning even where it's linted
    const kind = page && what !== BUILT && extname(page).toLowerCase();
    if (SOURCES.includes(kind) && !run.kinds.has(kind) && !unlinted.has(kind)) unlinted.set(kind, page);
  }
  for (const [kind, page] of unlinted) {
    lines.push(`slimdeer: this run linted no ${kind} files, like ${pathFrom(cwd, page)}, so their images get no warning; with ESLint, see https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md#eslint-setup`);
  }
  // "exclude" takes paths from each image's project folder: name them when the rows show others
  const patterns = shownUnnamed.map(([file, , root]) => ({ pattern: pathFrom(root, file), shown: pathFrom(cwd, file), folder: pathFrom(cwd, root) || "." }));
  if (patterns.every(({ pattern, shown }) => pattern === shown)) {
    lines.push(`slimdeer: to keep ${which} as is and stop listing ${which}, add ${unnamed.length === 1 ? "its path" : "their paths"} to the rule's "exclude" option`);
  } else {
    const folders = new Set(patterns.map(({ folder }) => folder));
    const list = patterns.map(({ pattern, folder }) => `${JSON.stringify(pattern)}${folders.size > 1 ? ` (in ${folder})` : ""}`).join(", ");
    const start = folders.size > 1 ? "each package's folder" : [...folders][0];
    lines.push(`slimdeer: to keep ${which} as is and stop listing ${which}, add ${list}${unnamed.length > patterns.length ? ", …" : ""} to the rule's "exclude" option (its paths start at ${start})`);
  }
  if (places.slice(0, UNNAMED_ROWS).some(({ what }) => what === NOWHERE)) {
    lines.push("slimdeer: an image nothing names may be unused (or its path is built at runtime): deleting it saves it all");
  }
  return lines;
}

/**
 * The command for the page that shows all of `unnamed` (unnamedImages()), with no path in it but their
 * project's folder, or null where one command can't: they were measured with different options, or are
 * in projects outside `cwd`, which a review with no path doesn't reach.
 */
function reviewAll(cwd, unnamed) {
  const settings = new Set(unnamed.map((image) => JSON.stringify({ ...commandSettings(image), exclude: image[3].exclude })));
  const roots = [...new Set(unnamed.map(([, , root]) => root))];
  const folder = roots.length === 1 && pathFrom(cwd, roots[0]);
  if (settings.size !== 1 || !(folder || roots.every((root) => within(cwd, root)))) return null;
  return reviewCommand(folder ? [folder] : [], JSON.parse([...settings][0]));
}

/** The options of the commands for one of unnamedImages(): it's in its own package, where --cache-dir starts. */
function commandSettings([, { target }, root, { minSavedBytes, minSavedPercent, dir }]) {
  return { target, minSavedBytes, minSavedPercent, cacheDir: dir === cacheDir(root) ? undefined : pathFrom(root, dir) };
}

/**
 * The summary in Markdown, for a GitHub Actions job summary: every row up to REPORT_ROWS, each path
 * as code (a file name can hold | or `), and each command in a block GitHub gives a copy button.
 */
function markdown(cwd, { images, unnamed, places, held, says, incomplete, warning }) {
  // a monorepo's packages may each lint in their own folder, where their commands run
  const folder = inCheckout(cwd);
  const blocks = [`### slimdeer${folder ? ` in ${code(folder)}` : ""}`];
  // the lint's output says so too, but a table here would pass for the whole story
  if (warning) blocks.push(warning);
  if (incomplete) {
    blocks.push("This lint is incomplete: slimdeer stopped measuring before it had measured every image, so these totals leave some out. Run it again to carry on, and keep the cache between CI runs (`settings.slimdeer.cacheDir`).");
  }
  const header = ["Image", "Now", "After", "Saves", "Quality"];
  const cells = ([file, entry]) => [code(pathFrom(cwd, file)), ...numbers(entry)];
  if (images.length) {
    blocks.push(`${capital(says.flagged)}:`, table(header, images.slice(0, REPORT_ROWS).map(cells)));
    if (images.length > REPORT_ROWS) blocks.push(`${more(images, REPORT_ROWS)}.`);
  }
  if (unnamed.length) {
    const rows = places.map((where, i) => [...cells(unnamed[i]), where.page ? `${where.what} ${code(pathFrom(cwd, where.page))}` : where.what]);
    blocks.push(`${capital(says.unnamed)}:`, table([...header, "Where"], rows));
    if (unnamed.length > places.length) blocks.push(`${more(unnamed, places.length)}.`);
  }
  if (images.length || unnamed.length) blocks.push(`${capital(LEGEND)}.`);
  if (says.total) blocks.push(`${capital(says.total)}.`);
  if (says.preview) {
    // the reader's machine doesn't have the list that --review --flagged and --flagged read, which a
    // lint leaves where it ran: both run there after a lint, and a page has no "this folder", so the
    // folder is named
    const where = folder ? code(folder) : "the folder CI linted";
    for (const { say, command } of [says.preview, says.shrink]) {
      blocks.push(`${capital(say)}, lint in ${where}, then run${command.shell}:\n\n${block(command.text)}`);
    }
  }
  if (held.length) {
    const files = held.slice(0, REPORT_ROWS).map((file) => code(pathFrom(cwd, file))).join(", ");
    blocks.push(`${capital(says.held)}: ${files}${held.length > REPORT_ROWS ? ", …" : ""}. Use one target for each shared image before compressing it in bulk.`);
  }
  return `\n${blocks.join("\n\n")}\n`;
}

/** A table row's numbers for an entry: its size now, after, the saving, and its quality. */
function numbers(entry) {
  return [size(entry.original), size(entry.compressed), size(entry.original - entry.compressed), quality(entry)];
}

/** What a table's rows past the first `shown` of `list` add up to, after them. */
function more(list, shown) {
  return `…and ${count(list.length - shown, "more image")}, ${total(list.slice(shown)).saved} in all`;
}

/**
 * The line a run that flagged nothing and lists nothing ends with, so its silence reads as a verdict:
 * none of the images it checked could save as much as the rule asks; or null. Only after a run
 * whose batches measured images: a later one reads the cache, and would say it again on every lint,
 * in every CI log and pre-commit hook, when the first run's line said it once. Not after a run that
 * is incomplete or whose measuring failed, which say so, nor when a comment keeps a reportable image
 * from its warning, as "none" would then be untrue; nor when the batches' own lines (rule.js
 * floorLine()) said the quality floor turned down every image checked, as they gave the verdict.
 */
function noneFlagged(scan) {
  const { measuring } = run;
  if (measuring.computed === 0 || measuring.stopped || run.owed || run.settled || run.kept) return null;
  const { images, ask, turned } = checkedImages(scan);
  if (images.size === 0 || measuring.declined >= images.size) return null;
  // the thresholds and targets the images were checked at, as the rule's options for each project give them
  const checks = [...ask].map((json) => JSON.parse(json));
  const [[minSavedBytes, minSavedPercent]] = checks;
  const same = checks.every(([bytes, percent]) => bytes === minSavedBytes && percent === minSavedPercent);
  return noneLine(images.size, {
    measured: [...images].every((file) => measuring.files.has(file)),
    thresholds: same ? { minSavedBytes, minSavedPercent } : null,
    targets: [...new Set(checks.map(([, , target]) => target ?? undefined))],
    turned,
  });
}

/**
 * That none of `count` images could save as much as the rule asks, so it flags none: all of them
 * `measured` by this run, or some read from the cache; at `thresholds` ({ minSavedBytes,
 * minSavedPercent }, or null where the projects' differ) and each of `targets` they were checked at
 * (undefined for the automatic one); with `turned`, without a visible difference, as the quality
 * floor alone keeps some of them from a warning (rule.js floorLine() says it of those it measures).
 * "Flagged", not "no warnings": the linter's other rules may warn in the same run.
 */
export function noneLine(count, { measured = true, thresholds = null, targets = [undefined], turned = false } = {}) {
  const how = measured ? "measured" : "checked";
  const which = count === 1 ? `the image ${how} couldn't` : `none of the ${count} images ${how} could`;
  const least = thresholds ? [thresholds.minSavedBytes ? threshold(thresholds.minSavedBytes) : "", thresholds.minSavedPercent ? `${thresholds.minSavedPercent}%` : ""].filter(Boolean).join(" and ") : "";
  const saving = !thresholds ? "save as much as the rule's options ask" : least ? `be at least ${least} smaller` : "be smaller";
  // a miss at an explicit target doesn't mean the image can't be smaller at a lower one
  const at = turned ? " without a visible difference" : targets.length > 1 ? " at the rule's targets" : targets[0] !== undefined ? ` at target ${targets[0]}` : "";
  return `${which} ${saving}${at}, so ${count === 1 ? "it isn't flagged" : "none is flagged"}`;
}

const UNITS = { B: 1, kB: 1e3, MB: 1e6, GB: 1e9 };

/**
 * A byte threshold as the rule's docs give it: 4096 is "4 KiB", 10000 "10 kB" in size()'s decimal
 * units, and one size() would round, like 1240, in bytes, as an image may save 1220 of them.
 */
function threshold(bytes) {
  if (bytes % 1024 === 0) return `${bytes / 1024} KiB`;
  const text = size(bytes);
  const [number, unit] = text.split(" ");
  return Math.round(Number(number) * UNITS[unit]) === bytes ? text : `${bytes} bytes`;
}

/**
 * Every image of the projects this run scanned whole (scan "project", not "referenced"), with its
 * project's `root`, the rule's `options` there, its `image` (fileKey()) and the cache's `entry` for
 * it: what the summary reads of the images no linted code names. Reads only results already cached.
 */
function scanned() {
  return [...run.roots.values()].filter(({ options }) => options.scan !== "referenced").flatMap(({ root, options }) =>
    projectImages(root, options.minSavedBytes, options.exclude).map((file) => {
      const image = fileKey(file, options.target);
      return { file, root, options, image, entry: image && read(options.dir, image.key, { original: image.size }) };
    }));
}

/**
 * The images this run has a measurement for, as physical paths, the thresholds and target each was
 * checked at (`ask`, as run.asks holds them), and whether the quality floor alone keeps one of them
 * from a warning (`turned`): those linted code names (seen()), and those of the `scan` (scanned()).
 */
function checkedImages(scan) {
  const images = new Set(run.checked);
  const ask = new Set(run.asks);
  let turned = run.turnedDown;
  for (const { file, options, image, entry } of scan) {
    // the command's own output, which the rule never measures
    if (!image || image.marked || entryKind(entry) !== "measured") continue;
    images.add(physical(file));
    ask.add(JSON.stringify([options.minSavedBytes, options.minSavedPercent, options.target ?? null]));
    turned ||= floored(entry, options.target, options);
  }
  return { images, ask, turned };
}

/**
 * The images of the `scan` (scanned()) that no linted code names, and that would clear the rule's
 * thresholds: [[path, entry, root, options]], biggest saving first.
 */
function unnamedImages(scan) {
  const found = new Map();
  let known; // the physical paths of the images linted code names, read once one is needed
  for (const { file, root, options, image, entry } of scan) {
    if (run.named.has(file) || run.flagged.has(file) || !reportable(entry, options)) continue;
    known ??= new Set([...run.named, ...run.flagged.keys()].map(physical));
    const path = physical(file);
    if (known.has(path)) continue;
    const previous = found.get(path);
    const candidate = [file, { ...entry, key: image.key, target: options.target }, root, options];
    if (!previous) {
      found.set(path, candidate);
      continue;
    }
    // A high quality target from a summary-only override must never weaken a failing gate.
    // Keep the cache and target together, and combine the independent reporting policy.
    const policy = ["summary", "flag", "error"];
    const unreferenced = policy[Math.max(0, policy.indexOf(options.unreferenced), policy.indexOf(previous[3].unreferenced))];
    const winner = stricter(candidate[1], previous[1]) ? candidate : previous;
    found.set(path, [winner[0], winner[1], winner[2], { ...winner[3], unreferenced }]);
  }
  return bySaving([...found.values()]);
}

/** Whether an entry at its target asks more of the image than `other` does: a target, or the score its automatic one reached. */
function stricter(entry, other) {
  const difference = (entry.target ?? entry.score) - (other.target ?? other.score);
  // Prefer a fixed target to auto at equal quality, independent of file or worker order.
  return difference > 0 || (difference === 0 && entry.target !== undefined && other.target === undefined);
}

/** [path, entry] pairs, the biggest saving first, and equal ones by path, whatever order the files were linted in. */
function bySaving(images) {
  return images.sort(([one, a], [other, b]) => b.original - b.compressed - (a.original - a.compressed) || (one < other ? -1 : one > other ? 1 : 0));
}

/** How an entry's quality reads in a summary table: "lossless" for a lossless result, else its rounded score. */
function quality({ outcome, score }) {
  return outcome === "lossless" || outcome === "exact" ? "lossless" : String(Math.round(score));
}

/** What `images` ([path, entry]) add up to: the bytes saved, and before → after. */
function total(images) {
  const original = images.reduce((sum, [, image]) => sum + image.original, 0);
  const compressed = images.reduce((sum, [, image]) => sum + image.compressed, 0);
  return { saved: size(original - compressed), detail: `${size(original)} → ${size(compressed)}, ${smaller(original, compressed)}% smaller` };
}

/** Where an image no warning points at is named instead: { what, page }, `page` the file that names it, or may build its path, if any. */
function place([file, , root, { publicDirs }]) {
  if (nextMetadata(file, root)) return { what: "a Next.js metadata file" };
  // in its own project first, then in the other linted ones
  const found = namedIn(file, [root, ...[...run.roots.values()].map((scope) => scope.root)], publicDirs);
  if (!found) return { what: NOWHERE };
  const { page, built } = found;
  // never "named in": `/icons/${id}.png` fits a whole folder, and an image there may still be unused
  if (built) return { what: BUILT, page };
  const kind = extname(page).toLowerCase();
  return { what: `${DOCS.includes(kind) ? "mentioned" : SOURCES.includes(kind) ? "named" : "used"} in`, page };
}

/** A place() as the table says it. */
function said(cwd, { what, page }) {
  return page ? `${what} ${pathFrom(cwd, page)}` : what;
}

/**
 * The command to see the flagged images before they're shrunk: the page that compares them, each at
 * its own target, for one image too, as it shows exactly what --flagged writes; with how many of them
 * score below quality 80, the ones to look at first.
 */
function preview(images, id) {
  const one = images.length === 1;
  const low = belowReview(images.filter(([, entry]) => seeFirst(entry)).length, images.length);
  return { say: `to see ${one ? "the flagged image before and after" : `the ${images.length} flagged images before and after on one page`} first${low}`, command: { text: `${runner()} --review --flagged --lint-id ${id}`, shell: "" } };
}

function meetsTargets(file, target) {
  const required = run.targets.get(physical(file));
  if (!required) return true;
  // An automatic target is image-dependent, so it cannot safely be ordered against a fixed one.
  if (required.has("auto")) return required.size === 1 && target === undefined;
  return target !== undefined && target >= Math.max(...required);
}
