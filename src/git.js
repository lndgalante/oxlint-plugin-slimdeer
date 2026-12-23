// Whether git can give back an image's bytes, asked before the command writes over images in place
// (bin/slimdeer.js): yes only for a file git tracks whose bytes are the ones committed at HEAD, with
// nothing staged or changed for it, and not marked assume-unchanged or skip-worktree. shrink() copies
// any other before it replaces it.
//
// Each repository reads its images' paths on stdin, or, for `ls-files -v`, which reads none, as
// :(literal) pathspecs in short runs, so no command line grows with them, and *, [ and : stay literal:
// `cat-file --batch-check` gives the blobs at HEAD and in the index, `ls-files -v` the marks that hide
// a change from git, `check-attr` the attributes that make git store or write back other bytes than
// the file's, and `hash-object --no-filters --stdin-paths` the blob of the bytes on disk. A blob equal to HEAD's
// and the index's is those bytes, and with no such attribute git writes them back as they are. Git LFS
// is the one filter trusted: its pointer names the bytes by their SHA-256, so its images are hashed
// through it. `git status --porcelain -- <paths>` would print nothing for a clean file, but also for
// one its pathspec misses (Logo.png typed for logo.png on macOS), one marked assume-unchanged or
// skip-worktree, one its stat cache gets wrong, or one a filter or an end-of-line rule rewrites.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { EXTENSIONS, pointer } from "./images.js";
import { CASELESS, inside, physical, within } from "./paths.js";
import { dependencies, dependencyNames, manifestKind, parseManifest, projectFolders, projectRoot } from "./project.js";
import { diskGlob, excluded, inputGlob, off, projectImages, skipEntry } from "./scan.js";
import { pathFrom } from "./text.js";

// A git that hangs (a network drive, a filter waiting on a server) mustn't hold the command: past
// this, its images are copied. The tests shorten it with SLIMDEER_GIT_MS.
const TIMEOUT = Number(process.env.SLIMDEER_GIT_MS) || 15_000;
// What sends git to another repository or index than the image's own (a hook sets GIT_DIR and
// GIT_INDEX_FILE): whoever puts an image back later runs git without them.
const ELSEWHERE = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE"];
const UNCHECKED = "git couldn't check it";
const SHALLOW = "a shallow clone? fetch more history, or in GitHub Actions check out with fetch-depth: 0";
// what git's convert.c applies to a binary file: text (or the older crlf, or an eol where neither is
// said) turns line ends, and a PNG's first bytes hold one; ident expands $Id$ as it writes the file;
// working-tree-encoding re-encodes it; a filter driver other than Git LFS's can do anything
const ATTRIBUTES = ["text", "crlf", "eol", "ident", "working-tree-encoding", "filter"];
const repositories = new Map(); // folder -> the nearest folder from it up that holds a .git, or null
let missing = false; // git isn't there to run: asked once

/**
 * For each of `files` (absolute paths): { committed }, the SHA-256 of the bytes git can give back
 * (shrink() keeps a copy anyway if it reads others then), or { reason } it can't, as a few words: why
 * git can't restore the file. Each repository is asked once, for all of its files.
 */
export function restorable(files) {
  const answers = new Map();
  const groups = new Map(); // repository folder -> its files
  for (const file of new Set(files)) {
    let real;
    try {
      // the file shrink() writes, links resolved, in its letter case on disk: git is asked about that
      real = realpathSync.native(file);
    } catch {
      // can't be read, so it isn't shrunk either
      answers.set(file, { reason: UNCHECKED });
      continue;
    }
    // git reads each path as a line, and git couldn't be asked about a name that holds a line break
    if (/\p{Cc}/u.test(real)) {
      answers.set(file, { reason: UNCHECKED });
      continue;
    }
    // from the image's own folder, as git looks: a submodule or nested repository is its own
    const repository = nearest(dirname(real));
    if (repository === null) {
      answers.set(file, { reason: "not in a git repository" });
      continue;
    }
    const group = groups.get(repository) ?? [];
    group.push({ file, real });
    groups.set(repository, group);
  }
  for (const [repository, images] of groups) {
    for (const [file, answer] of ask(repository, images)) answers.set(file, answer);
  }
  return answers;
}

/** The answers for `images` ([{ file, real }]) in the repository whose .git is in `folder`. */
function ask(folder, images) {
  const answers = new Map();
  // the answers so far, and `reason` for the images still being asked about
  const fail = (reason) => {
    for (const { file } of images) if (!answers.has(file)) answers.set(file, { reason });
    return answers;
  };
  // the bytes as git is about to read them, to tell whether they changed while it did
  for (const image of images) {
    try {
      image.before = digest(readFileSync(image.real));
    } catch {
      answers.set(image.file, { reason: UNCHECKED });
    }
  }
  images = images.filter(({ file }) => !answers.has(file));
  if (images.length === 0) return answers;
  const top = git(folder, ["rev-parse", "--show-toplevel"]);
  if (top.error) return fail(top.error);
  // as git spells it, which may differ from the .git found (one that isn't a repository is passed over)
  const root = physical(resolve(top.stdout.replace(/\r?\n$/, "")));
  for (const image of images) {
    if (inside(root, image.real)) image.path = pathFrom(root, image.real);
    else answers.set(image.file, { reason: UNCHECKED });
  }
  images = images.filter(({ file }) => !answers.has(file));
  if (images.length === 0) return answers;
  // On macOS, git precomposes the names it's given (core.precomposeUnicode), and keeps them so, while
  // the disk may spell an accented name decomposed: stdin isn't precomposed, so the names are here
  if (process.platform === "darwin" && images.some(({ path }) => path !== path.normalize("NFC"))) {
    const precompose = git(root, ["config", "--bool", "--get", "core.precomposeunicode"], undefined, [0, 1]);
    if (precompose.error) return fail(precompose.error);
    if (precompose.stdout.trim() === "true") for (const image of images) image.path = image.path.normalize("NFC");
  }

  // HEAD, the index (stage 0, so a name like 0:x.png isn't read as a stage), and a merge conflict's
  // two sides (stages 2 and 3): each takes the rest of the line as the path, as it is
  const stages = ["HEAD:", ":0:", ":2:", ":3:"];
  const blobs = git(root, ["cat-file", "--batch-check=%(objecttype) %(objectname)"], images.map(({ path }) => stages.map((stage) => `${stage}${path}\n`).join("")).join(""));
  if (blobs.error) return fail(blobs.error);
  const found = blobs.stdout.split("\n").map((line) => /^blob ([0-9a-f]{40,64})$/.exec(line.trimEnd())?.[1] ?? null);
  if (found.length < stages.length * images.length) return fail(UNCHECKED);
  const outside = []; // in no commit nor the index: untracked, or ignored
  const tracked = []; // committed and in the index: the bytes on disk decide
  images.forEach((image, i) => {
    const [head, index, ours, theirs] = found.slice(stages.length * i, stages.length * (i + 1));
    Object.assign(image, { head, index });
    if (index !== null) {
      if (head === null) answers.set(image.file, { reason: "staged but not committed" });
      else tracked.push(image);
    } else if (ours !== null || theirs !== null) answers.set(image.file, { reason: "in a merge conflict" });
    // git rm --cached
    else if (head !== null) answers.set(image.file, { reason: "staged to be deleted" });
    else outside.push(image);
  });

  if (tracked.length) {
    // check-attr reads each path as it is, and answers with path, attribute and value, in the order asked
    const attributes = git(root, ["check-attr", "-z", "--stdin", ...ATTRIBUTES], tracked.map(({ path }) => `${path}\0`).join(""));
    if (attributes.error) return fail(attributes.error);
    const fields = attributes.stdout.split("\0");
    for (const [i, image] of tracked.entries()) {
      const values = {};
      for (const [j, name] of ATTRIBUTES.entries()) {
        const at = 3 * (ATTRIBUTES.length * i + j);
        if (fields[at] !== image.path || fields[at + 1] !== name) return fail(UNCHECKED);
        values[name] = fields[at + 2];
      }
      if (rewrites(values)) answers.set(image.file, { reason: "a .gitattributes rule rewrites its bytes" });
      image.lfs = values.filter === "lfs";
    }
    // assume-unchanged and skip-worktree make git take the file on disk for the committed one: git
    // status and git diff never show the shrink, and git restore passes over a skip-worktree file.
    // ls-files reads no stdin, so the paths go in runs short enough for Windows' command line;
    // :(literal) keeps *, [ and : as they are
    const letters = new Map(); // path -> ls-files -v's letter: lowercase for assume-unchanged, S or s for skip-worktree
    const left = tracked.filter(({ file }) => !answers.has(file));
    for (const run of literalRuns(left.map(({ path }) => path))) {
      const listed = git(root, ["ls-files", "-v", "-z", "--", ...run]);
      if (listed.error) return fail(listed.error);
      for (const entry of listed.stdout.split("\0")) if (entry.length > 2) letters.set(entry.slice(2), entry[0]);
    }
    for (const image of left) {
      const letter = letters.get(image.path);
      if (letter === undefined) answers.set(image.file, { reason: UNCHECKED });
      else if (letter === "S" || letter === "s") answers.set(image.file, { reason: "marked skip-worktree" });
      else if (letter !== letter.toUpperCase()) answers.set(image.file, { reason: "marked assume-unchanged" });
    }
  }
  // the bytes on disk as a blob, as they are; an LFS image's through its filter, which gives the
  // pointer git stores for them
  const unsure = tracked.filter(({ file }) => !answers.has(file));
  for (const [group, flags] of [[unsure.filter(({ lfs }) => !lfs), ["--no-filters"]], [unsure.filter(({ lfs }) => lfs), []]]) {
    if (group.length === 0) continue;
    // hash-object reads a line that starts with " as a C-quoted path: every path goes quoted
    const hashes = git(root, ["hash-object", ...flags, "--stdin-paths"], group.map(({ path }) => `"${path.replace(/["\\]/g, "\\$&")}"\n`).join(""));
    if (hashes.error) return fail(hashes.error);
    const disk = hashes.stdout.split("\n").map((line) => line.trim());
    if (disk.length < group.length) return fail(UNCHECKED);
    group.forEach((image, i) => (image.now = disk[i]));
  }

  for (const image of unsure) {
    const { head, index, now } = image;
    if (now === index && head !== index) answers.set(image.file, { reason: "staged but not committed" });
    // git checkout and git restore put back the staged version
    else if (now !== index) answers.set(image.file, { reason: now === head ? "another version of it is staged" : "changed since the last commit" });
    else {
      // hash-object read the file after `before`: bytes that changed meanwhile may not be the committed ones
      let after = null;
      try {
        after = digest(readFileSync(image.real));
      } catch {
        // gone: not shrunk either
      }
      answers.set(image.file, after === image.before ? { committed: after } : { reason: "changed since the last commit" });
    }
  }
  if (outside.length) {
    // check-ignore matches each path as it is, but reads pathspec magic at its start (:x.png), and
    // refuses GIT_LITERAL_PATHSPECS: from ./, none starts there. It only words the reason; exit 1 says
    // none is ignored.
    const ignored = git(root, ["check-ignore", "--stdin", "-z"], outside.map(({ path }) => `./${path}\0`).join(""), [0, 1]);
    const names = new Set(ignored.error ? [] : ignored.stdout.split("\0"));
    for (const { file, path } of outside) answers.set(file, { reason: names.has(`./${path}`) ? "ignored by git" : "untracked" });
  }
  return answers;
}

/**
 * PNG and JPEG files changed in git, relative to `cwd`: with `staged`, those staged in the index
 * (`git diff --cached`); with `since` (a git ref or range), those added or modified since `since`
 * (relative to the merge-base with HEAD for a single ref, untracked files .gitignore doesn't leave out
 * included, else the range as typed, commits only), where a pure rename of an image the check already
 * measured is no change: its bytes were there before. Scoped to `inputs` when given, else to `cwd`.
 * `files` still has what `exclude` matches, for the check to leave out. Returns `{ files, missing }`,
 * with an `index` reader for staged or range-end blobs or a `warning` to print, or `{ error }`. Close the
 * reader after use. `missing` has the inputs that name nothing on disk, nor in Git before or after the
 * change: mistyped, most likely.
 */
export function changedImages(cwd, { staged = false, since, inputs = [], exclude = [] } = {}) {
  cwd = resolve(cwd);
  const top = query(cwd, ["rev-parse", "--show-toplevel"]);
  if (top.error) return { error: top.error };
  const root = physical(resolve(top.stdout.replace(/\r?\n$/, "")));
  if (staged) {
    // Without rename detection each new name gets one record, including rename destinations.
    const diff = query(root, ["diff", "--cached", "--ita-invisible-in-index", "--raw", "--no-abbrev", "--no-renames", "--diff-filter=ADMT", "-z", "--"]);
    if (diff.error) return diff;
    return snapshot(diff.stdout, root, cwd, inputs, exclude);
  }
  if (!since || since.startsWith("-")) return { error: `invalid git revision ${since ?? ""}`.trim() };
  // -M whatever diff.renames says, so that a pure rename comes as one R100 record, left out, and 100%
  // so that git compares no contents, which is slow with many images and needs blobs a partial clone
  // lacks; D for the paths a change took away, which can still be named
  const changes = ["diff", "-z", "-M100%", "--diff-filter=ACDMRT"];
  let diff;
  let warning;
  let untracked = "";
  let unread = [];
  if (since.includes("..")) {
    // Pin both ends, even when B isn't the current branch or has local edits. Use B's tree
    // for sibling copies too. Three dots still mean git's merge-base comparison.
    const [left, dots, right, ...extra] = since.split(/(\.{2,3})/);
    const commit = (ref) => query(root, ["rev-parse", "--verify", "--end-of-options", `${ref || "HEAD"}^{commit}`]).stdout?.trim();
    const from = commit(left);
    const to = commit(right);
    if (!from || !to || extra.length) return { error: `unknown git revision ${since}` };
    diff = query(root, [...changes, "--raw", "--no-abbrev", `${from}${dots}${to}`, "--"]);
    if (diff.error?.endsWith(": no merge base")) return { error: `found no commit that ${left || "HEAD"} and ${right || "HEAD"} share (${SHALLOW})` };
    if (diff.error) return diff;
    return snapshot(diff.stdout, root, cwd, inputs, exclude, to);
  } else {
    const verified = query(root, ["rev-parse", "--verify", "--end-of-options", `${since}^{commit}`]);
    if (verified.error) return { error: `unknown git revision ${since}` };
    const base = query(root, ["merge-base", "--", since, "HEAD"], [0, 1]);
    let from = base.error ? "" : base.stdout.trim();
    if (!from) {
      // a shallow clone has no history to find one in, and unrelated histories have none: the diff
      // from REF's own commit then also counts what changed on REF after HEAD branched off
      from = verified.stdout.trim();
      warning = `found no commit that ${since} and HEAD share (${SHALLOW}), so images are compared with ${since} itself, and images changed there since HEAD branched off count too`;
    }
    diff = query(root, [...changes, "--name-status", from, "--"]);
    // a file git doesn't track yet is a change too, unless .gitignore leaves it out
    const others = query(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
    if (others.error) return { error: others.error };
    untracked = others.stdout;
    // git lists no file in a folder it can't read, and only warns
    unread = [...others.stderr.matchAll(/could not open directory '(.+?)\/?': (.+)/g)];
  }
  if (diff.error) return { error: diff.error };
  const seen = new Set();
  const files = [];
  const here = physical(cwd);
  const inScope = scopeMatcher(cwd, inputs);
  const leftOut = (path) => off(exclude, path, projectRoot(dirname(path), here), here);
  // as a walk of the folders does (measure.js), one the scope reaches but can't be read leaves the check incomplete
  for (const [, folder, reason] of unread) {
    const path = physical(join(root, folder));
    if (inScope.reaches(path) && !leftOut(path)) return { error: `${pathFrom(here, path) || "."}: ${reason.toLowerCase()}, so git couldn't list the new images in it` };
  }
  const { names, removed } = changed(diff.stdout);
  for (const { name, from } of [...names, ...untracked.split("\0").map((name) => ({ name }))]) {
    if (!name || !isImage(name)) continue;
    const full = join(root, name);
    try {
      if (!lstatSync(full).isFile()) continue;
    } catch {
      continue;
    }
    const disk = physical(full);
    if (!inScope(disk) || seen.has(disk)) continue;
    // a pure rename brings no new bytes to the check, unless it left them out under the old name
    const old = from && physical(join(root, from));
    if (old && inScope(old) && !leftOut(old)) continue;
    seen.add(disk);
    files.push(pathFrom(here, disk));
  }
  // The index, not REF's tree: what REF had is there or in `removed`. It also has the files a sparse
  // checkout leaves off the disk.
  const missing = inScope.missing(root, removed, () => {
    const tracked = query(root, ["ls-files", "-z"]);
    if (tracked.error) throw new Error(`couldn't read the Git index: ${tracked.error}`);
    return tracked.stdout.split("\0");
  });
  return { files, missing, ...(warning && { warning }) };
}

/**
 * What `git diff --name-status -z` gives: `names`, the paths added or changed, as { name }: each one's
 * own, or a rename's or copy's new one, with `from`, the old name, for a pure rename (R100) of an image,
 * whose bytes were there under the old name; and `removed`, the paths deleted or renamed away.
 */
function changed(raw) {
  const fields = raw.split("\0");
  const names = [];
  const removed = [];
  for (let i = 0; fields[i];) {
    const status = fields[i];
    if (status[0] === "D" || status[0] === "R") removed.push(fields[i + 1]);
    if (status[0] === "R" || status[0] === "C") {
      names.push({ name: fields[i + 2], from: status === "R100" && isImage(fields[i + 1]) ? fields[i + 1] : undefined });
      i += 3;
    } else {
      if (status[0] !== "D") names.push({ name: fields[i + 1] });
      i += 2;
    }
  }
  return { names, removed };
}

/** The commit checked out in the repository `cwd` is in, if git can say. */
export function headCommit(cwd) {
  return query(cwd, ["rev-parse", "HEAD"]).stdout?.trim();
}

function isImage(name) {
  return EXTENSIONS.includes(extname(name).toLowerCase());
}

/**
 * With `pinned`, for the names in an index or a commit of the repository in `root`: a working-tree link
 * must not move one out of its Git scope.
 */
function scopeMatcher(cwd, inputs, pinned) {
  const here = physical(cwd);
  const projects = pinned?.projects ?? { projectRoot, dependencies };
  const fold = (p) => (CASELESS ? p.toLowerCase() : p);
  const absolute = (input) => {
    const path = resolve(here, input);
    if (!pinned) return fold(physical(path));
    return fold(within(cwd, path) ? resolve(here, pathFrom(cwd, path)) : aboveResolved(pinned.root, path));
  };
  const filters = (inputs.length ? inputs : ["."]).map((input) => {
    const path = absolute(input);
    // An unchanged literal name in the index/tree takes precedence too.
    const glob = pinned ? inputGlob(input) : diskGlob(input, resolve(here, input));
    return !glob || pinned?.literal(resolve(here, input)) ? { input, base: path } : { input, base: absolute(glob.folder), glob };
  });
  // A named folder opts into that subtree, but its children still follow the same hidden, build and
  // snapshot rules as a walk from that folder. `folder`: the candidate is a folder too.
  const skipped = (candidate, base, folder) => {
    for (let path = candidate; fold(path) !== base; path = dirname(path)) {
      const parent = dirname(path);
      if (path === parent) return true;
      const root = projects.projectRoot(parent, here);
      if (skipEntry(basename(path), folder || path !== candidate, parent === root || parent === join(root, "public"), true)) return true;
      if (path === join(root, "public") && projects.dependencies(root).has("gatsby")) return true;
    }
    return false;
  };
  const matches = (candidate) => {
    const file = fold(candidate);
    const filter = filters.find(({ base, glob }) => {
      if (!within(base, file)) return false;
      if (base === file) return !glob;
      if (glob && !glob.matches(relative(base, file))) return false;
      return !skipped(candidate, base, false);
    });
    if (filter) filter.met = true;
    return filter !== undefined;
  };
  /** Whether a folder may hold an image in scope, so a walk would read it. */
  matches.reaches = (folder) => {
    const dir = fold(folder);
    return filters.some(({ base, glob }) => {
      if (within(dir, base)) return true;
      if (!within(base, dir)) return false;
      if (glob && !glob.descend(relative(base, dir))) return false;
      return !skipped(folder, base, true);
    });
  };
  /**
   * The inputs that name nothing: they matched none of the candidates, aren't on disk, and aren't in
   * `removed`, the paths the change took away, nor in `listed()`, every path in the index or tree read,
   * which git is asked for only if an input is left by then: a big repository's list takes a while.
   */
  matches.missing = (root, removed, listed) => {
    let left = filters.filter(({ input, met }) => !met && !onDisk(input, here));
    for (const paths of [() => removed, listed]) {
      if (left.length === 0) break;
      const known = paths();
      left = left.filter(({ input }) => !known.some(namedBy(input, here, root, fold)));
    }
    return left.map(({ input }) => input);
  };
  return matches;
}

/** `path` with the links above the repository in `root` resolved, and those in it left as they are. */
function aboveResolved(root, path) {
  let found = path;
  for (let dir = path; dir !== dirname(dir); dir = dirname(dir)) if (physical(dir) === root) found = join(root, relative(dir, path));
  return found;
}

/** Whether anything on disk is what `input` names: for a glob, an image the check's own walk (measure.js) finds. */
function onDisk(input, here) {
  if (existsSync(resolve(here, input))) return true;
  const scope = inputGlob(input);
  if (!scope) return false;
  const folder = resolve(here, scope.folder);
  return projectImages(folder, 0, [], { base: projectRoot(folder, here), scope, nested: true, github: true, first: true }).length > 0;
}

/**
 * A test for the paths Git gives, each from `root`: whether it is what `input` names, or in it, or for a
 * glob, an image it matches, even in a folder a walk skips.
 */
function namedBy(input, here, root, fold) {
  // as typed, since Git may have a folder where the disk has a link, and with the links resolved
  const places = (path) => [path, located(path)].filter((place) => within(root, place)).map((place) => fold(pathFrom(root, place)));
  const under = (folder, path) => folder === "" || path === folder || path.startsWith(`${folder}/`);
  const literal = places(resolve(here, input));
  const glob = inputGlob(input);
  const folders = glob ? places(resolve(here, glob.folder)) : [];
  const matched = (folder, path) => under(folder, path) && isImage(path) && glob.matches(folder ? path.slice(folder.length + 1) : path);
  return (name) => {
    const path = fold(name);
    return literal.some((place) => under(place, path)) || folders.some((folder) => matched(folder, path));
  };
}

/** A path that may be gone, as the filesystem spells the part of it that is there. */
function located(path) {
  const parent = dirname(path);
  return parent === path || existsSync(path) ? physical(path) : join(located(parent), basename(path));
}

/** Pin each regular image to its blob in a commit, or the active index (including a hook's alternate index). */
function snapshot(raw, root, cwd, inputs, exclude, revision) {
  const fields = raw.split("\0");
  const here = physical(cwd);
  const candidates = [];
  const removed = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [, mode, , oid, status] = fields[i].split(" ");
    if (status.startsWith("D") || status.startsWith("R")) removed.push(fields[i + 1]);
    // A rename or copy has two names. Its destination is the blob at the right end.
    if (status.startsWith("R") || status.startsWith("C")) i++;
    const name = fields[i + 1];
    if (!mode.startsWith("100") || !isImage(name)) continue;
    candidates.push({ full: resolve(root, name), oid, from: status === "R100" && isImage(fields[i]) ? resolve(root, fields[i]) : undefined });
  }
  const projects = snapshotProjects(root, cwd, candidates, revision, readGit);
  const literal = (path) => {
    if (!within(root, path)) return false;
    const args = revision ? ["ls-tree", "-z", revision] : ["ls-files", "-z"];
    return Boolean(readGit([...args, "--", `:(literal)${pathFrom(root, path)}`]));
  };
  const inScope = scopeMatcher(cwd, inputs, { root, literal, projects });
  const leftOut = (path) => [projects.projectRoot(dirname(path), here), here].some((anchor) => excluded(anchor, path, exclude));
  const blobs = new Map();
  const byFull = new Map();
  for (const { full, oid, from } of candidates) {
    // a pure rename brings no new bytes to the check, unless it left them out under the old name
    if (inScope(full) && !(from && inScope(from) && !leftOut(from))) {
      blobs.set(pathFrom(here, full), oid);
      byFull.set(CASELESS ? full.toLowerCase() : full, oid);
    }
  }
  const missing = inScope.missing(root, removed, () => readGit(revision ? ["ls-tree", "-r", "--name-only", "-z", revision] : ["ls-files", "-z"]).split("\0"));
  let folder;
  let next = 0;
  let emptyTree;
  function readGit(args, stdout) {
    const result = query(root, args, [0], stdout);
    if (result.error) throw new Error(`couldn't read ${revision ? "the Git revision" : "the Git index"}: ${result.error}`);
    return result.stdout;
  }
  const lookupOid = (file) =>
    blobs.get(pathFrom(cwd, file)) ??
    blobs.get(pathFrom(here, file)) ??
    byFull.get(CASELESS ? physical(file).toLowerCase() : physical(file));
  const index = {
    ...projects,
    read(file, review) {
      const oid = lookupOid(file);
      let disk;
      try {
        if (lstatSync(file).isFile()) disk = readFileSync(file);
      } catch {
        // The working copy may have moved after staging.
      }
      if (disk && matchesBlob(disk, oid)) return { input: file, bytes: disk };

      // Workers read paths. Git streams the blob into a private file without changing the worktree.
      folder ??= mkdtempSync(join(tmpdir(), "slimdeer-snapshot-"));
      const input = join(folder, String(next++));
      const fd = openSync(input, "wx");
      try {
        readGit(["cat-file", "blob", oid], fd);
      } finally {
        closeSync(fd);
      }
      const bytes = readFileSync(input);
      if (disk && matchesPointer(bytes, disk)) {
        return { input: file, bytes: disk };
      }
      if (review) throw new Error(`working copy differs from the ${revision ? "committed" : "staged"} image; match the two versions before reviewing`);
      return { input, bytes };
    },
    has(file) {
      const target = within(cwd, file) ? resolve(here, pathFrom(cwd, file)) : file;
      const name = pathFrom(root, target);
      if (revision) return Boolean(readGit(["ls-tree", "--name-only", "-z", revision, "--", `:(literal)${name}`]));
      // The empty tree also works before the first commit. This diff lists a real empty file
      // but omits a path reserved by git add -N, which ls-files reports for both.
      emptyTree ??= readGit(["hash-object", "-t", "tree", "--stdin"]).trim();
      return Boolean(readGit(["diff", "--cached", "--ita-invisible-in-index", "--no-renames", "--name-only", "-z", emptyTree, "--", `:(literal)${name}`]));
    },
    close() {
      if (folder) rmSync(folder, { recursive: true, force: true });
    },
  };
  return { files: [...blobs.keys()], missing, index };
}

/** Keep literal Git pathspecs short enough for Windows. */
function literalRuns(paths) {
  const runs = [];
  let length = 0;
  for (const path of paths) {
    if (!runs.length || length + path.length > 8000) {
      runs.push([]);
      length = 0;
    }
    runs.at(-1).push(`:(literal)${path}`);
    length += path.length + 12;
  }
  return runs;
}

/** Read only regular package manifests above candidate images and their old names. Unstaged and
 * untracked manifests must not change exclusions, framework checks or package-relative output. */
function snapshotProjects(root, cwd, candidates, revision, readGit) {
  const paths = new Set();
  for (const file of candidates.flatMap(({ full, from }) => (from ? [full, from] : [full]))) {
    for (let dir = dirname(file); within(root, dir); dir = dirname(dir)) {
      const path = pathFrom(root, join(dir, "package.json"));
      if (paths.has(path)) break; // its ancestors have already been added
      paths.add(path);
      if (dir === root) break;
    }
  }
  const ids = new Map();
  const args = revision ? ["ls-tree", "-r", "-z", revision] : ["ls-files", "-z", "--stage"];
  // git matches every pathspec against every entry, so past one run of them one full listing is faster
  const runs = literalRuns(paths);
  const listings = runs.length > 1 ? [readGit(args)] : runs.map((run) => readGit([...args, "--", ...run]));
  for (const listing of listings) {
    for (const row of listing.split("\0")) {
      if (!row.startsWith("100")) continue;
      const tab = row.indexOf("\t");
      const [, kind, last] = row.slice(0, tab).split(" ");
      const path = row.slice(tab + 1);
      if (!paths.has(path) || (!revision && last !== "0")) continue;
      ids.set(dirname(resolve(root, path)), revision ? last : kind);
    }
  }
  const manifests = new Map();
  const manifest = (dir) => {
    const id = ids.get(dir);
    if (!id) return null;
    if (!manifests.has(id)) manifests.set(id, parseManifest(readGit(["cat-file", "blob", id])));
    return manifests.get(id);
  };
  const nearest = projectFolders((dir) => ids.has(dir) ? manifestKind(manifest(dir)) : null);
  const here = physical(cwd);
  const parents = new Map();
  function canonical(dir) {
    if (cwd === here) return dir;
    // Only resolve ancestors on disk. Descendants belong to Git and may be
    // absent or replaced in the working tree.
    if (within(cwd, dir)) return resolve(here, relative(cwd, dir));
    if (!within(dir, cwd)) return dir;
    if (!parents.has(dir)) parents.set(dir, physical(dir));
    return parents.get(dir);
  }
  return {
    projectRoot(dir, fallback) {
      const folder = canonical(dir);
      const project = nearest(folder);
      if (!project || folder === dir) return project ?? fallback;
      // Git uses physical paths, but a file under cwd may use a junction or a
      // Windows short name. Keep the same spelling for package-relative paths.
      const local = resolve(cwd, relative(here, project));
      // A junction's parent can point at an unrelated package.
      return canonical(local) === project ? local : project;
    },
    dependencies: (dir) => dependencyNames(manifest(canonical(dir))),
  };
}

function matchesBlob(bytes, oid) {
  const hash = createHash(oid.length === 64 ? "sha256" : "sha1");
  return hash.update(`blob ${bytes.length}\0`).update(bytes).digest("hex") === oid;
}

function matchesPointer(blob, bytes) {
  if (!pointer(blob)) return false;
  const lines = blob.toString("utf8").split(/\r?\n/);
  return lines.includes(`size ${bytes.length}`) && lines.includes(`oid sha256:${digest(bytes)}`);
}

/** git run in `cwd` with `input` on stdin: { stdout, stderr }, or { error } as the reason its files can't be restored. */
function git(cwd, args, input, statuses = [0], keepEnv = false, stdout = "pipe") {
  if (missing) return { error: "git couldn't be run" };
  // C: git's messages in English, which the "not a git repository" check reads
  const env = { ...process.env, LC_ALL: "C" };
  if (!keepEnv) for (const name of ELSEWHERE) delete env[name];
  // Windows looks for a bare program name in the current folder first, where a project could hold its own
  // git.exe: in Node's folder instead
  const run = spawnSync("git", ["-C", resolve(cwd), ...args], { cwd: dirname(process.execPath), input, env, stdio: ["pipe", stdout, "pipe"], encoding: "utf8", timeout: TIMEOUT, maxBuffer: 256e6, windowsHide: true });
  if (run.error?.code === "ETIMEDOUT") return { error: "git took too long to answer" };
  if (run.error) {
    if (run.error.code === "ENOENT") missing = true;
    return { error: "git couldn't be run" };
  }
  if (!statuses.includes(run.status)) return { error: /not a git repository/i.test(run.stderr) ? "not in a git repository" : UNCHECKED, stderr: run.stderr };
  return { stdout: run.stdout, stderr: run.stderr };
}

/**
 * git() for a command that can't go on without the answer, so the error has git's own words. Hook env
 * vars stay (like GIT_INDEX_FILE during `git commit -a`), so --staged sees the active index.
 */
function query(cwd, args, statuses, stdout) {
  const answer = git(cwd, args, undefined, statuses, true, stdout);
  if (answer.error !== UNCHECKED) return answer;
  const trust = /^\s+(git config --global --add safe\.directory .+)$/m.exec(answer.stderr)?.[1];
  if (trust) return { error: `another user owns this repository, so git won't read it; if you trust it, run: ${trust}` };
  const said = /^(?:fatal|error): (.+)$/m.exec(answer.stderr)?.[1];
  return said ? { error: `git says: ${said}` } : answer;
}

/** Whether check-attr's `values` (set, unset, unspecified, or a value) make git rewrite a binary file's bytes. */
function rewrites({ text, crlf, eol, ident, "working-tree-encoding": encoding, filter }) {
  const lines = text === "unspecified" ? crlf : text;
  if (lines === "set" || lines === "input") return true;
  if (lines === "unspecified" && (eol === "crlf" || eol === "lf")) return true;
  const named = (value) => !["set", "unset", "unspecified"].includes(value);
  return ident === "set" || named(encoding) || (named(filter) && filter !== "lfs");
}

/** The nearest folder from `dir` up with a .git in it (a folder, or a file in a submodule or worktree), or null. */
function nearest(dir) {
  if (!repositories.has(dir)) {
    let here = false;
    try {
      lstatSync(join(dir, ".git"));
      here = true;
    } catch {
      // not here
    }
    const parent = dirname(dir);
    repositories.set(dir, here ? dir : parent === dir ? null : nearest(parent));
  }
  return repositories.get(dir);
}

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
