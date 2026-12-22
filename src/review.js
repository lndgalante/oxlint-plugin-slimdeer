// --review: every image --check would list (with --flagged, the images the last lint flagged), written
// as a preview of what the command makes of it, beside a page that compares each one with its
// original, so the result can be seen before any image changes. Nothing leaves the machine: the page
// is a file, and opens only with --open.
import { spawn } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep, win32 } from "node:path";
import { pathToFileURL } from "node:url";
import { peakOf, pool } from "./batch.js";
import { cacheDir, convertKey, key, makeDir, read, write } from "./cache.js";
import { bySaving, cautionsOf, checkCopyNames, knownLines, knownText, listing, notes, print, saving } from "./check.js";
import { measureAll, shortened } from "./measure.js";
import { cautions, FORMATS } from "./convert.js";
import { dimensions, kind, transparent } from "./images.js";
import { physical, within } from "./paths.js";
import { digest, dropPreview, findPreview, firstLink, linked, ours, previewName, readPreview, reviewFolder, reviewProofs } from "./previews.js";
import { counter, firstLine } from "./progress.js";
import { projectRoot } from "./project.js";
import { save } from "./shrink.js";
import { commandCount, page } from "./review-page.js";
import { offerRule } from "./setup.js";
import { count, pathFrom, plain, printable, reviewCommand } from "./text.js";

const ISSUES = "https://github.com/lndgalante/oxlint-plugin-slimdeer/issues";
// the review folder's own .gitignore
const GITIGNORE = "# slimdeer --review's previews, rewritten on each run\n*\n";
// How long --open waits for the opener to give up before it takes the page as opening.
const SETTLE = 2000;

/**
 * Measures what --check would (cached results are reused), or with `flagged` ([{ file, target,
 * cacheDir, changed, lint }]) the images the last lint here flagged, each at its own target, from the
 * cache folder the lint measured it into; writes each listed image's preview and a page comparing
 * them into the review folder of the project the command runs in, and says where it is. With `format`
 * ("webp", "avif"), each preview is the image's copy in that format, as the command writes it next to
 * the image, and the page compares it with the image's own shrink too. Resolves 0 when the page was
 * written or there's nothing to review, 2 when an image couldn't be measured or previewed (the page
 * still shows the rest); an image a known bug of the engine keeps from being measured is neither.
 */
export async function review(inputs, { cwd = process.cwd(), target, minSavedBytes, minSavedPercent, exclude, cacheDir: customCacheDir, open = false, serve = false, flagged, lintId, format, jobs, source, since, filterPaths, index: snapshot, missing } = {}) {
  cwd = resolve(cwd);
  // what an error that may clear on its own says to run again: this review, not --check
  const staged = Boolean(snapshot) && since === undefined;
  const again = `--review${flagged ? " --flagged" : staged ? " --staged" : since ? ` --since ${since}` : ""}${format ? ` --format ${format}` : ""}`;
  // the local cache, never a --cache-dir that may be committed: a review writes and deletes files
  // only in the project's own node_modules/.cache/slimdeer/review
  const root = projectRoot(cwd, cwd);
  const folder = reviewFolder(root);
  // Measuring saves previews here. If node_modules is read-only, a same-format review can still
  // run the check and report why the cache failed.
  let previewDir = folder;
  try {
    prepare(folder, root, cwd, again);
  } catch (cause) {
    if (format || cause.link) throw cause;
    previewDir = undefined;
  }
  const options = { cwd, target, minSavedBytes, minSavedPercent, exclude, cacheDir: customCacheDir, again, staged, ...(since !== undefined && { since }), ...(filterPaths !== undefined && { filterPaths }), ...(previewDir && { previewDir }), ...(format && { format }), ...(jobs !== undefined && { jobs }), ...(source !== undefined && { source }) };
  // an image changed since the lint isn't the one it flagged (flagged.js): neither measured nor shown
  const changed = (flagged ?? []).filter((image) => image.changed).map(({ file }) => ({ file, path: pathFrom(cwd, file), message: "changed since the last lint here; lint again to check it" }));
  const lists = flagged ? await measureFlagged(flagged.filter((image) => !image.changed), options) : [{ inputs, settings: options, result: await measureAll(inputs, { ...options, index: snapshot, missing, review: true }) }];
  if (format) checkCopyNames(lists.map(({ result }) => result));
  for (const list of lists) list.result = listing(list.result);
  const all = (part) => lists.flatMap(({ result }) => result[part] ?? []);
  // each image with the target it was measured at, for the page
  const each = (part) => lists.flatMap(({ settings, result }) => (result[part] ?? []).map((image) => ({ ...image, target: settings.target })));
  const result = { format, rows: all("rows"), declined: all("declined"), missed: each("missed"), notWorthIt: each("notWorthIt"), leftOut: all("leftOut"), existing: all("existing"), known: all("known"), errors: [...changed, ...all("errors")] };
  // what the page leaves out, as --check says it (for a lint's list, of each target's images), with
  // --review where a note gives the same run again (a lint's list names each image, so it gets none)
  const unlisted = (review) => lists.flatMap(({ inputs, settings, result }) => notes(inputs, result, settings, { review }));
  // what to keep in mind before converting, or shrinking, as --check says it of the same images
  const beforehand = (show) => cautionsOf(result, { cwd, index: snapshot }, show);
  // what couldn't be checked, before the previews take their time; then what a known bug of the engine
  // keeps from being measured, which is no error (for a lint's list, at a target given here)
  const knownAs = { flagged: Boolean(flagged), typed: target !== undefined };
  for (const { path, message } of result.errors) console.error(printable(`${path}: ${shortened(message)}`));
  for (const line of knownLines(result.known, knownAs)) console.error(printable(line));
  if (result.rows.length === 0) {
    try {
      // a page left from an earlier run would show savings that are gone
      empty(folder, root, cwd, again);
    } catch (cause) {
      console.error(printable(`slimdeer: couldn't remove the old review page in ${pathFrom(cwd, folder)}: ${denied(cause)}`));
    }
    // everything is measured now: --check says what it found in its own words, without its job
    // summary, which would be titled --check and point at no page; then that there's no page, as a
    // tab still showing the old one would pass for this run's
    if (!flagged) {
      const status = print(inputs, lists[0].result, { ...options, summary: false });
      console.log(`slimdeer: ${none(format)}`);
      return status;
    }
    // with a format, in --check's words, as without --flagged: there's no page for an image not to be on
    for (const line of unlisted(!format)) console.log(printable(line));
    for (const line of beforehand()) console.error(printable(line));
    console.log(`slimdeer: ${nothing(flagged, result.errors.length, target, format)}`);
    return result.errors.length ? 2 : 0;
  }

  const errors = [...result.errors];
  const cards = await previews(result.rows, folder, root, cwd, again, format, (file, path, message) => {
    errors.push({ file, path, message });
    console.error(printable(`${path}: ${message}`));
  }, jobs);
  if (cards.length === 0) {
    console.log("slimdeer: review incomplete: no preview could be written. Images unchanged.");
    return 2;
  }
  const index = join(folder, "index.html");
  // the options that check the images left out again
  const settings = flagged ? { cacheDir: customCacheDir, format } : options;
  const rows = cards.flatMap((card) => card.rows);
  const known = result.known.map((item) => ({ path: item.path, reason: knownText(item, knownAs) }));
  const pageModel = {
    cwd, date: stamp(new Date()), target, cards, declined: result.declined, missed: result.missed, known, errors, settings, cautions: beforehand,
    ...(format
      ? { format, notWorthIt: result.notWorthIt, leftOut: result.leftOut, existing: result.existing }
      : { hint: hint(inputs, rows, options, flagged, lintId, snapshot) }),
  };
  const html = page(pageModel);
  writable(cwd, folder, () => {
    const tmp = `${index}.${process.pid}.tmp`;
    writeFileSync(tmp, html);
    renameSync(tmp, index);
  });

  const one = cards.length === 1;
  // the page gives a command per target, and splits a long one
  const several = commandCount(cards, format) > 1;
  console.log(`slimdeer: ${saving(rows, format)}. Images unchanged.`);
  // the terminal names what the page leaves out too
  for (const line of unlisted(true)) console.log(printable(line));
  if (format) for (const line of beforehand()) console.error(printable(line));
  if (serve) {
    const { startReviewServer } = await import("./review-server.js");
    const srv = await startReviewServer({ folder, root, cards, format, pageModel, workers: jobs });
    console.log(`slimdeer: interactive review server (loopback only): ${srv.url}`);
    const failure = open ? await launch(srv.url) : null;
    if (failure) console.error(printable(`slimdeer: couldn't open a browser: ${failure}`));
    console.log(`slimdeer: shrink ticked images or switch quality targets in your browser (press Ctrl+C or Stop on the page to stop; it stops by itself after ${srv.idleMinutes} minutes without a request).`);
    const onSignal = () => srv.close();
    process.once("SIGINT", onSignal);
    process.once("SIGTERM", onSignal);
    try {
      await srv.wait;
    } finally {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    }
    if (srv.idled()) console.log(`slimdeer: stopped the review server after ${srv.idleMinutes} minutes without a request.`);
    offerRule({ cwd });
    return errors.length ? 2 : 0;
  }
  console.log(`slimdeer: the page that compares ${one ? "it" : "each one"} before and after: ${pathToFileURL(index).href}`);
  const failure = open ? await launch(index) : null;
  const gives = `run the ${several ? "commands" : "command"} it gives`;
  const next = one ? `if the after looks right, ${gives}` : `untick any image to keep as it is, and ${gives}`;
  // a copy is a new file, which the code has to be pointed at
  const what = rows.length === 1 ? "file next to the original" : "files next to the originals";
  const does = format ? `: ${several ? "they write" : "it writes"} the ${FORMATS[format].name} ${what} and ${several ? "list" : "lists"} the code that still names ${rows.length === 1 ? "it" : "them"}` : "";
  console.log(`slimdeer: ${open && !failure ? "opening it in your browser;" : `open it in a browser,${one ? " and" : ""}`} ${next}${does}.`);
  if (failure) console.error(printable(`slimdeer: couldn't open a browser: ${failure}`));
  // as after --check's list, for a person at a terminal
  offerRule({ cwd });
  return errors.length ? 2 : 0;
}

/**
 * Measures the images a lint flagged, each at its own target and from the cache folder the lint
 * measured it into (so nothing it measured is measured again), a measureAll() per target and folder:
 * [{ inputs, settings, result }]. The lint applied its thresholds to each image's own shrink: an image
 * is shown if slimdeer still makes it smaller at all. A copy, which the lint never measured, is shown
 * if it beats that shrink by --review's own thresholds, as without --flagged.
 */
async function measureFlagged(flagged, options) {
  const expected = new Map(flagged.map(({ file, lint }) => [file, lint]));
  const groups = new Map(); // [target, cache folder] -> its images
  for (const { file, target, cacheDir } of flagged) {
    const group = JSON.stringify([target, cacheDir]);
    groups.set(group, { target, cacheDir, inputs: [...(groups.get(group)?.inputs ?? []), file] });
  }
  const lists = [];
  const thresholds = options.format ? {} : { minSavedBytes: 0, minSavedPercent: 0 };
  for (const { target, cacheDir, inputs } of groups.values()) {
    const result = await measureAll(inputs, { ...options, target, cacheDir, expected, ...thresholds });
    // --check's notes for them, with the --cache-dir given, if any, in the commands they give
    lists.push({ inputs, settings: { cwd: options.cwd, target, cacheDir: options.cacheDir }, result });
  }
  return lists;
}

/**
 * The same-format page's pointer to the review of the same images as WebP, `rows` being the images it
 * shows: this review's own command with --format webp, or null where a project of theirs depends on a
 * framework that converts images itself (convert.js cautions()), where a copy would go through a
 * second lossy pass.
 */
function hint(inputs, rows, settings, flagged, lintId, snapshot) {
  if (cautions(rows.map(({ root }) => root), "webp", [], undefined, settings.cwd, snapshot?.dependencies).length) return null;
  const { cwd } = settings;
  if (flagged) {
    const command = reviewCommand([], { ...settings, format: "webp" });
    return { ...command, text: command.text.replace(" --review", ` --review --flagged${lintId ? ` --lint-id ${lintId}` : ""}`) };
  }
  // as typed, but none for the folder it runs in, as --check gives it
  const paths = settings.staged || settings.since !== undefined ? (settings.filterPaths ?? []) : inputs.length === 1 && resolve(cwd, inputs[0]) === cwd ? [] : inputs;
  return reviewCommand(paths, { ...settings, format: "webp" });
}

/**
 * What a review of a lint's list (`flagged`) says when it shows none: none listed (a lint that held
 * every image it flagged back from --flagged leaves an empty list too), none that could be checked,
 * none whose copy as `format`, if given, would be smaller, or none that slimdeer still makes smaller
 * (at `target`, the --target given here, if one was).
 */
function nothing(flagged, failed, target, format) {
  if (flagged.length === 0) return "the last lint here left no images to review with --flagged.";
  // a list that names an image gone or changed since is out of date; one the cache folder failed
  // for isn't
  const gone = flagged.some(({ file, changed }) => changed || !existsSync(file));
  if (failed) return `review incomplete: none of the images the last lint here flagged could be shown${gone ? "; lint again to update the list" : ""}.`;
  if (format) return none(format);
  const which = flagged.length === 1 ? "the image the last lint here flagged can't" : `none of the ${flagged.length} images the last lint here flagged can`;
  // at a target given here, linting again would leave the same list: the target is why
  if (target !== undefined) return `${which} be made smaller at --target ${target}, so there is nothing to review.`;
  return `${which} be made smaller now, so there is nothing to review; lint again to update the list.`;
}

/** What a review says when it has no image to show: with `format`, none to compare as that format. */
function none(format) {
  return `no image to compare${format ? ` as ${FORMATS[format].name}` : ""}, so no page was written.`;
}

/**
 * Refuses the review folder of the project at `root` when a link leads to it: a review writes there
 * and deletes what it wrote before, and through a link (to public/, a home folder, or one a repository
 * commits as node_modules/.cache/slimdeer) that would be someone else's folder. Every part from the
 * project's folder down has to be a folder of its own, and the folder in the project as the disk sees
 * it.
 */
function refuseLink(folder, root, cwd, again) {
  const link = firstLink(root, folder);
  const refuse = (what) => Object.assign(new Error(`the review folder ${pathFrom(cwd, folder)} ${what}, where a review would write and delete files: remove the link and run ${again} again`), { link: true });
  if (link === folder) throw refuse("is a link to another folder");
  if (link !== undefined) throw refuse(`is reached through a link, ${pathFrom(cwd, link)}`);
  if (existsSync(folder) && !within(physical(root), physical(folder))) throw refuse("leads out of the project");
}

/** Makes the review folder of the project at `root`, unless a link leads to it (refuseLink()). */
function prepare(folder, root, cwd, again) {
  refuseLink(folder, root, cwd, again);
  try {
    makeDir(folder);
  } catch (cause) {
    throw new Error(`can't make the review folder ${pathFrom(cwd, folder)}: ${["EEXIST", "ENOTDIR"].includes(cause.code) ? "a file is in the way" : plain(cause)}`);
  }
  // again with the parts mkdir made, which weren't there to look at before
  refuseLink(folder, root, cwd, again);
  // kept out of a repository that doesn't ignore node_modules, before any preview goes in (measuring
  // writes previews there, and a review stopped then leaves them): previews weigh as much as the images
  writable(cwd, folder, () => {
    if (!existsSync(join(folder, ".gitignore"))) writeFileSync(join(folder, ".gitignore"), GITIGNORE);
  });
}

/**
 * Deletes from the review folder the files earlier reviews wrote there (ours() in previews.js) that
 * `keep(name)` doesn't want: never a folder, nor a file of another name, which would be someone's.
 */
function clear(folder, keep = () => false) {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    if (entry.isDirectory() || !ours(entry.name) || keep(entry.name)) continue;
    rmSync(join(folder, entry.name), { force: true });
  }
}

/**
 * Empties the review folder of what reviews wrote, when there is nothing to review, then removes its
 * .gitignore, if it is the one a review writes, and the folder itself, if nothing else is left in it.
 * A folder a link leads to is refused (refuseLink()).
 */
function empty(folder, root, cwd, again) {
  try {
    if (!lstatSync(folder).isDirectory()) return;
  } catch {
    return;
  }
  refuseLink(folder, root, cwd, again);
  clear(folder);
  const ignore = join(folder, ".gitignore");
  try {
    if (readFileSync(ignore, "utf8") === GITIGNORE) rmSync(ignore);
  } catch {
    // none, or not a file
  }
  try {
    rmdirSync(folder);
  } catch (cause) {
    // something of someone else's is in it, so it stays
    if (cause.code !== "ENOTEMPTY" && cause.code !== "EEXIST") throw cause;
  }
}

/**
 * Writes the preview of each row into `folder` on the pool's engines, at the row's target: the bytes
 * the command writes in place, or with `format` the copy it writes next to the image, so what the
 * page shows is what the command does. A preview from an earlier run, or one measuring wrote, is kept
 * when its image hasn't changed (its name is the image's cache key, or its copy's), so a second
 * review is quick and an interrupted one goes on where it stopped; everything else in the folder
 * goes. One a lint or --check kept in the image's package moves here. Copies of one image share a preview, and a card. Resolves the cards previewed, biggest saving
 * first (with a format, beyond the image's own shrink, as --check orders its command), each with its
 * rows, its URLs from the folder and its pixel size; reports the images it couldn't preview to
 * `error(file, path, message)`, naming `again` where running it again may help.
 */
async function previews(rows, folder, root, cwd, again, format, error, maxWorkers) {
  if (!format) prepare(folder, root, cwd, again);
  const local = dirname(folder);
  const cards = new Map(); // preview name -> its card
  const jobs = new Map(); // preview name -> what writes it, for its card
  for (const row of bySaving(rows)) {
    try {
      const bytes = readFileSync(row.file);
      if (bytes.length !== row.original) throw new Error(`changed while reviewing; run ${again} again`);
      const type = kind(bytes);
      // named by the image's cache key, or its copy's: copies of one image share a preview, and a
      // changed image gets a new one
      const { target } = row;
      const k = format ? convertKey(bytes, row.equal, format) : key(bytes, target);
      const name = previewName(k, format ?? type);
      if ((row.key && row.key !== k) || (format && join(folder, name) !== row.preview)) throw new Error(`changed while reviewing; run ${again} again`);
      if (!cards.has(name)) {
        const [width, height] = dimensions(bytes, type);
        // a copy listed reached its target
        const { original, compressed, outcome = "hit", score, sameFormat, base } = row;
        const ownKey = format ? key(bytes, target) : k;
        const previewHash = row.previewHash ?? read(local, k, { original, format, target: row.equal })?.previewHash;
        const card = { previewHash, paths: [], excludes: [], files: [], links: [], rows: [], k, ownKey, before: href(folder, row.file), after: name, width, height, alpha: transparent(bytes, type), original, compressed, outcome, score, equal: row.equal, target, type, sameFormat, base, total: { original: 0, compressed: 0 } };
        cards.set(name, card);
        const message = format
          ? { file: row.file, target: row.equal, format, out: row.preview }
          : { file: row.file, target, out: join(folder, name), lint: row.key && { key: row.key, target } };
        jobs.set(name, { k, card, size: bytes.length, peak: peakOf(bytes, format), message });
      }
      const card = cards.get(name);
      card.paths.push(row.path);
      card.excludes.push(pathFrom(row.root ?? cwd, row.file));
      card.files.push(row.file);
      // a link is named on its card: the command writes the file it leads to, which may be elsewhere
      const link = linked(row.file, root);
      if (link) card.links.push({ path: row.path, outside: link.outside });
      card.rows.push(row);
      card.total.original += row.original;
      card.total.compressed += row.compressed;
    } catch (cause) {
      error(row.file, row.path, plain(cause));
    }
  }
  writable(cwd, folder, () => {
    // the old page first, so it never links a preview that's gone
    rmSync(join(folder, "index.html"), { force: true });
    clear(folder, (entry) => {
      const card = cards.get(entry);
      if (!card || !readPreview(join(folder, entry), card.compressed, card.previewHash)) return false;
      jobs.delete(entry);
      return true;
    });
    for (const [name, { k, card, message: { out } }] of jobs) {
      const folders = [...new Set([local, ...card.rows.map(({ root }) => cacheDir(root))])];
      const bytes = findPreview(folders, k, format ?? card.type, card.compressed, out);
      if (!bytes) continue;
      save(out, bytes);
      card.previewHash = digest(bytes);
      dropPreview(folders, k, format ?? card.type);
      jobs.delete(name);
    }
  });

  const failed = new Set();
  const answered = new Set();
  const todo = [...jobs.values()];
  const counter = progress(todo.length);
  const fail = ({ card, message: { out } }, reason) => {
    rmSync(out, { force: true });
    failed.add(card);
    // off the count's line on a terminal: the next answer writes it again
    counter(null);
    card.paths.forEach((path, i) => error(card.files[i], path, reason));
  };
  try {
    await pool(todo, {
      workers: maxWorkers,
      done: (job, reply) => {
        answered.add(job);
        counter(answered.size);
        // a copy's measurement says its size, and saves only a copy that reaches its target (worker.js)
        const written = format ? reply.outcome === "hit" && reply.compressed : reply.written;
        if (reply.error) fail(job, reply.error);
        else if (format && reply.input !== job.k) fail(job, `changed while reviewing; run ${again} again`);
        // slimdeer left the image as it is, and the "preview" is a copy of it; or no copy reached the target
        else if (!written) fail(job, `no preview: ${format ? `as ${FORMATS[format].name}, no file reaches quality ${Math.round(job.message.target)}/100 now; please report this at ${ISSUES}` : reply.text}`);
        // the page shows what was measured, so a preview of another size can't go on it
        else if (written !== job.card.compressed) fail(job, changed(job.message, job.k) ? `changed while reviewing; run ${again} again` : `its preview is ${written} bytes, but measuring said ${job.card.compressed}; please report this at ${ISSUES}`);
        else if (!reply.previewHash) fail(job, `missing preview digest; run ${again} again`);
        else job.card.previewHash = reply.previewHash;
      },
    });
  } catch (cause) {
    // an engine died: the images it hadn't answered for have no preview
    for (const job of todo) {
      if (!answered.has(job)) fail(job, plain(cause));
    }
  }
  counter(null);
  const ready = [...cards.values()].filter((card) => !failed.has(card));
  // Mirror each preview's measurement into the local cache next to review/, so shrinking or writing
  // copies reuses the preview even when the review read from a custom cacheDir or --cache-dir.
  for (const card of ready) {
    card.proofs = reviewProofs(card.files, card.ownKey, format, card.k, card.previewHash);
    try {
      if (format && !read(local, card.ownKey, { original: card.original })) write(local, card.ownKey, { original: card.original, ...card.sameFormat });
      const previous = read(local, card.k, { original: card.original, format, target: card.equal });
      if (previous && previous.previewHash === card.previewHash) continue;
      const { original, compressed, outcome, score, previewHash } = card;
      write(local, card.k, { original, compressed, outcome, score, previewHash, ...(format && { format, target: card.equal }) });
    } catch {
      // the preview page itself still works
    }
  }
  return ready;
}

/** Runs `write`, a change to the review folder, saying which folder failed if it does. */
function writable(cwd, folder, write) {
  try {
    write();
  } catch (cause) {
    throw new Error(`can't write the review folder ${pathFrom(cwd, folder)}: ${denied(cause)}`);
  }
}

/** Why a folder couldn't be changed: a child that couldn't go leaves its folder "not empty". */
function denied(cause) {
  return cause?.code === "ENOTEMPTY" ? "permission denied" : plain(cause);
}

/**
 * Whether the image of a preview's `message` ({ file, target, format }) no longer has the cache key
 * `k` (with a format, its copy's), which explains a preview of another size.
 */
function changed({ file, target, format }, k) {
  try {
    const bytes = readFileSync(file);
    return (format ? convertKey(bytes, target, format) : key(bytes, target)) !== k;
  } catch {
    return true;
  }
}

/**
 * The URL of `file` from `folder`, each segment percent-encoded: relative, so the page works from
 * disk; a file URL on another drive (Windows), which no relative path reaches.
 */
function href(folder, file) {
  const path = relative(folder, file);
  if (isAbsolute(path)) return pathToFileURL(file).href;
  return path.split(sep).map(encodeURIComponent).join("/");
}

/**
 * How many previews are written, on stderr: as the measuring count does (progress.js), one line
 * rewritten on a terminal, and elsewhere a line every 30 s. `null` ends it.
 */
function progress(total) {
  if (total === 0) return () => {};
  // through the stream, as the review's other lines go
  const out = { tty: process.stderr.isTTY, write: (text) => process.stderr.write(text) };
  const line = `slimdeer: writing ${count(total, "preview")}...`;
  firstLine(line, out);
  const tick = counter((done) => `${line} ${done}/${total}`, (done) => `slimdeer: wrote ${done} of ${count(total, "preview")}...`, out);
  return (done) => {
    if (done !== null) tick(done);
    else if (out.tty) out.write("\r\x1b[K");
  };
}

/** The date and time for the page, as people read it wherever they are: 2026-11-11 15:57. */
function stamp(date) {
  const two = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/**
 * The program that opens `file` with what the system opens pages with, and its arguments: run without
 * a shell, so a folder named with & or % reaches it as it is (Windows' cmd would read those). Windows
 * looks for a bare program name in the current folder first, where a project could hold its own
 * explorer.exe: Windows' own, by its full path.
 */
export function opener(file, platform = process.platform) {
  if (platform === "darwin") return { command: "open", args: [file] };
  if (platform === "win32") return { command: win32.join(process.env.SystemRoot || "C:\\Windows", "explorer.exe"), args: [file] };
  return { command: "xdg-open", args: [file] };
}

/**
 * Opens `file` in the default browser, detached: null once it's opening, or why it couldn't. An opener
 * that can't gives up at once, with an exit code (xdg-open with no display or browser to use, over SSH
 * or in a container, exits 3); one still running after SETTLE ms is waiting on the browser it started.
 * Windows' explorer.exe exits 1 even when it opened the page.
 */
function launch(file) {
  const { command, args } = opener(file);
  return new Promise((done) => {
    try {
      const child = spawn(command, args, { detached: true, stdio: "ignore", windowsHide: true });
      child.once("error", (cause) => done(cause.code === "ENOENT" ? `${command} isn't installed` : plain(cause)));
      child.once("spawn", () => {
        const running = setTimeout(() => {
          child.unref();
          done(null);
        }, SETTLE);
        child.once("exit", (code) => {
          clearTimeout(running);
          done(code && process.platform !== "win32" ? `${command} exited with code ${code}` : null);
        });
      });
    } catch (cause) {
      done(plain(cause));
    }
  });
}
