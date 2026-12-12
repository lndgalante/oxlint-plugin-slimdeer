// What the command keeps before it writes over an image in place: nothing for an image git can put
// back as it is, and a copy of any other, with the line that says how to put it back.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, sep } from "node:path";
import { test } from "node:test";
import { cacheDir } from "../src/cache.js";
import { restorable } from "../src/git.js";
import { marked } from "../src/marker.js";
import { restoreCommand } from "../src/text.js";
import { board, checker, handled, mosaic, oxlintSummary, plugin, project, slimdeer } from "./helpers.js";

const WINDOWS = process.platform === "win32";
// the line after an image's own when its original is kept: the image, git's reason, the command
const KEPT = /^slimdeer: git can't restore (.+) \((.+)\), so its original is kept; to put it back, run(?: in PowerShell)?: (.+)$/;

/** git run in `dir`, which must succeed: what it printed. */
function git(dir, ...args) {
  const run = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout;
}

/** `dir` made a repository with everything in it committed, then `files` written into it. */
function committed(dir, files = {}) {
  git(dir, "init", "-q");
  git(dir, "config", "user.name", "slimdeer tests");
  git(dir, "config", "user.email", "tests@example.com");
  commit(dir);
  write(dir, files);
  return dir;
}

function commit(dir, ...paths) {
  git(dir, "add", ...(paths.length ? ["--", ...paths] : ["-A"]));
  git(dir, "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "--allow-empty", "-m", "images");
}

function write(dir, files) {
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), bytes);
  }
}

/** The folder the command keeps `bytes` in: the first 16 hex digits of their SHA-256. */
const hash16 = (bytes) => createHash("sha256").update(bytes).digest("hex").slice(0, 16);

/** The folders of the copies the command kept in `dir`'s cache, its journal of them aside. */
const keptFolders = (dir) => readdirSync(join(cacheDir(dir), "originals")).filter((name) => name !== "index.jsonl");

/** The journal of the copies the command kept in `dir`'s cache: { image, copy } each, in order, both absolute. */
const journal = (dir) => readFileSync(join(cacheDir(dir), "originals", "index.jsonl"), "utf8").trim().split("\n").map((line) => {
  const { time, image, copy } = JSON.parse(line);
  assert.ok(Date.now() - Date.parse(time) < 300_000, time);
  return { image, copy };
});

/** Where the command keeps `bytes`, named `name`, from the package's folder. */
const keptAt = (bytes, name) => `node_modules/.cache/slimdeer/originals/${hash16(bytes)}/${name}`;

/** The kept-original lines of a run, by image: { reason, command }. */
function keptLines(stdout) {
  const lines = stdout.split("\n").map((line) => KEPT.exec(line)).filter(Boolean);
  return Object.fromEntries(lines.map(([, image, reason, command]) => [image, { reason, command }]));
}

/**
 * Runs a printed command in the shell it's printed for: sh, or on Windows PowerShell 5.1, which every
 * Windows has, given it as encoded text, so it reads the command as typed at its prompt.
 */
function run(dir, command) {
  const done = WINDOWS
    ? spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(command, "utf16le").toString("base64")], { cwd: dir, encoding: "utf8" })
    : spawnSync("sh", ["-c", command], { cwd: dir, encoding: "utf8" });
  assert.equal(done.status, 0, done.stderr);
}

test("an image git can put back is shrunk with no copy and no new line", () => {
  const dir = committed(project({ images: [], files: { "public/logo.png": checker(true) } }));
  const shrunk = slimdeer(dir, "public/logo.png");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.equal(shrunk.stdout, "public/logo.png: 3.2 kB → 128 B (96% smaller, lossless: looks identical)\n");
  assert.equal(shrunk.stderr, "");
  assert.equal(marked(readFileSync(join(dir, "public/logo.png"))), true);
  assert.equal(existsSync(join(cacheDir(dir), "originals")), false);
  assert.equal(git(dir, "status", "--porcelain"), " M public/logo.png\n");
});

test("an untracked image is copied before it's replaced, and the line's command puts it back byte for byte", () => {
  const original = checker(true);
  const dir = committed(project({ images: [] }), { "public/team.png": original });
  const shrunk = slimdeer(dir, "public/team.png");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  const copy = keptAt(original, "team.png");
  const command = WINDOWS ? `Copy-Item -LiteralPath ${copy} -Destination public/team.png` : `cp ${copy} public/team.png`;
  // right after the image's own line, on stdout with it
  assert.equal(shrunk.stdout, `public/team.png: 3.2 kB → 128 B (96% smaller, lossless: looks identical)
slimdeer: git can't restore public/team.png (untracked), so its original is kept; to put it back, run${WINDOWS ? " in PowerShell" : ""}: ${command}
`);
  assert.equal(shrunk.stderr, "");
  assert.deepEqual(readFileSync(join(dir, copy)), original);
  assert.equal(marked(readFileSync(join(dir, "public/team.png"))), true);
  run(dir, command);
  assert.deepEqual(readFileSync(join(dir, "public/team.png")), original);
});

test("the lines name their paths from the folder as the disk spells it, which Windows may not (RUNNER~1)", (t) => {
  // Windows keeps the current folder as it was typed, a short name or a subst drive, where POSIX
  // always gives it as the disk spells it: here a link stands in for the other spelling, and
  // process.cwd() answers with it, as on Windows
  const dir = committed(project({ images: [] }), { "public/team.png": board(1), "public/a.png": board(2), "public/b.png": board(3) });
  const top = mkdtempSync(join(tmpdir(), "slimdeer-spelled-"));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const link = join(top, "app");
  try {
    symlinkSync(dir, link, "dir");
  } catch {
    return t.skip("this system can't make links");
  }
  const spelled = encodeURIComponent(`process.cwd = () => ${JSON.stringify(link)};`);
  const shrink = (...images) => spawnSync(process.execPath, ["--import", `data:text/javascript,${spelled}`, join(plugin, "bin/slimdeer.js"), ...images], { cwd: link, encoding: "utf8" });
  const one = shrink("public/team.png");
  assert.equal(one.status, 0, one.stderr);
  const { text, shell } = restoreCommand(keptAt(board(1), "team.png"), "public/team.png");
  assert.equal(keptLines(one.stdout)["public/team.png"]?.command, text, one.stdout);
  assert.match(one.stdout, new RegExp(`^slimdeer: git can't restore public/team\\.png \\(untracked\\), so its original is kept; to put it back, run${shell}: `, "m"));
  const both = shrink("public/a.png", "public/b.png");
  assert.equal(both.status, 0, both.stderr);
  assert.deepEqual(Object.keys(keptLines(both.stdout)).sort(), ["public/a.png", "public/b.png"]);
  assert.match(both.stderr, /; kept 2 originals in node_modules\/\.cache\/slimdeer\/originals\.$/m);
});

test("a kept original is left as it is, named by its path or in a list that reaches into node_modules", () => {
  const original = board(1);
  const dir = committed(project({ images: [] }), { "img/team.png": original });
  // what find . -name '*.png' lists, run again after the first shrink
  const pngs = () => readdirSync(dir, { recursive: true }).map((path) => path.split(sep).join("/")).filter((path) => path.endsWith(".png") && !path.startsWith(".git/")).sort();
  const copy = keptAt(original, "team.png");
  const first = slimdeer(dir, ...pngs());
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(readFileSync(join(dir, copy)), original);
  assert.deepEqual(pngs(), ["img/team.png", copy]);
  const again = slimdeer(dir, ...pngs());
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, new RegExp(`^\\[\\d/2\\] ${copy.replace(/[.]/g, "\\.")}: a copy of an original this command kept; left as is$`, "m"));
  assert.deepEqual(keptLines(again.stdout), {});
  const alone = slimdeer(dir, copy);
  assert.equal(alone.status, 0, alone.stderr);
  assert.equal(alone.stdout, `${copy}: a copy of an original this command kept; left as is\n`);
  assert.deepEqual(readFileSync(join(dir, copy)), original);
  assert.deepEqual(keptFolders(dir), [hash16(original)]);
  // --check and --review leave it out, by its path or in the list: a check that listed it would offer
  // that shrink, and exit 1 until someone deleted the only copy of the original
  const leftOut = `slimdeer: 1 image left out: ${copy} (a copy of an original this command kept; it stays as it is)`;
  for (const args of [pngs(), [copy], ["node_modules/.cache/slimdeer/originals"]]) {
    const checked = slimdeer(dir, "--check", ...args);
    assert.equal(checked.status, 0, checked.stdout);
    assert.ok(checked.stdout.split("\n").includes(leftOut), checked.stdout);
    assert.match(checked.stdout, /skipped \(already optimized, below 4\.1 kB or in slimdeer's cache folder\)/);
    assert.doesNotMatch(checked.stdout, /to shrink|--review/);
  }
  const json = JSON.parse(slimdeer(dir, "--check", "--json", copy).stdout);
  assert.deepEqual([json.images, json.leftOut, json.counts.skipped], [[], [{ file: copy, reason: "a copy of an original this command kept; it stays as it is" }], 1]);
  const page = slimdeer(dir, "--review", copy);
  assert.equal(page.status, 0, page.stderr);
  assert.ok(page.stdout.split("\n").includes(leftOut), page.stdout);
  assert.match(page.stdout, /no page was written/);
  // nothing else in the cache folder is anyone's image either
  write(dir, { "node_modules/.cache/slimdeer/review/after.png": board(2) });
  const review = slimdeer(dir, "node_modules/.cache/slimdeer/review/after.png");
  assert.equal(review.stdout, "node_modules/.cache/slimdeer/review/after.png: in slimdeer's cache folder; left as is\n");
  assert.deepEqual(readFileSync(join(dir, "node_modules/.cache/slimdeer/review/after.png")), board(2));
  assert.ok(slimdeer(dir, "--check", "node_modules/.cache/slimdeer/review/after.png").stdout.includes("slimdeer: 1 image left out: node_modules/.cache/slimdeer/review/after.png (in slimdeer's cache folder; it stays as it is)\n"));
  run(dir, keptLines(first.stdout)["img/team.png"].command);
  assert.deepEqual(readFileSync(join(dir, "img/team.png")), original);
});

test("an image a .gitattributes rule rewrites is copied, as git would put other bytes back", () => {
  // each rule's image committed first, as an image committed before its rule is
  const rules = { text: "text", eol: "eol=crlf", ident: "ident", filter: "filter=strip", encoding: "working-tree-encoding=UTF-16", auto: "text=auto eol=crlf", binary: "-text" };
  const names = Object.keys(rules);
  const dir = committed(project({ images: [], files: Object.fromEntries(names.map((name, i) => [`public/${name}.png`, board(i)])) }));
  write(dir, { ".gitattributes": `${names.map((name) => `public/${name}.png ${rules[name]}`).join("\n")}\npublic/added.png text\n` });
  // only it: git add -A would read the images again through their rules
  commit(dir, ".gitattributes");
  // and one added with its rule in place: git stores it with \n for the PNG's \r\n, and git status
  // says nothing, yet git checkout would write that
  write(dir, { "public/added.png": board(names.length) });
  commit(dir, "public/added.png");
  const images = [...names, "added"].map((name) => `public/${name}.png`);
  const before = Object.fromEntries(images.map((image) => [image, readFileSync(join(dir, image))]));
  const shrunk = slimdeer(dir, ...images);
  assert.equal(shrunk.status, 0, shrunk.stderr);
  const lines = keptLines(shrunk.stdout);
  const rewritten = ["text", "eol", "ident", "filter", "encoding", "added"].map((name) => `public/${name}.png`);
  // text=auto finds a PNG binary, and -text leaves it alone
  assert.deepEqual(Object.fromEntries(Object.entries(lines).map(([image, { reason }]) => [image, reason])), Object.fromEntries(rewritten.map((image) => [image, "a .gitattributes rule rewrites its bytes"])));
  for (const image of rewritten) assert.deepEqual(readFileSync(join(dir, keptAt(before[image], image.slice(7)))), before[image], image);
  run(dir, lines["public/added.png"].command);
  assert.deepEqual(readFileSync(join(dir, "public/added.png")), before["public/added.png"]);
});

test("each image git can't put back is copied first, with git's reason, and the summary counts them", () => {
  const dir = committed(project({
    images: [],
    files: { ".gitignore": "public/ignored.png\n", "public/clean.png": board(0), "public/modified.png": board(1), "public/restaged.png": board(2) },
  }));
  write(dir, { "public/modified.png": board(3), "public/restaged.png": board(4), "public/staged.png": board(5), "public/ignored.png": board(6), "public/new.png": board(7), "public/redone.png": board(8) });
  git(dir, "add", "public/restaged.png", "public/staged.png", "public/redone.png");
  // staged, then put back as it was committed: the staged version is what git checkout restores
  write(dir, { "public/restaged.png": board(2), "public/redone.png": board(9) });
  const before = Object.fromEntries(readdirSync(join(dir, "public")).map((name) => [name, readFileSync(join(dir, "public", name))]));
  const images = Object.keys(before).map((name) => `public/${name}`);
  const shrunk = slimdeer(dir, ...images);
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.deepEqual(handled(shrunk.stdout).sort(), images.sort());
  const lines = keptLines(shrunk.stdout);
  assert.deepEqual(Object.fromEntries(Object.entries(lines).map(([image, { reason }]) => [image, reason])), {
    "public/modified.png": "changed since the last commit",
    "public/restaged.png": "another version of it is staged",
    "public/staged.png": "staged but not committed",
    // never committed, and changed since it was staged
    "public/redone.png": "staged but not committed",
    "public/ignored.png": "ignored by git",
    "public/new.png": "untracked",
  });
  // each line follows its own image's
  const order = shrunk.stdout.split("\n");
  for (const image of Object.keys(lines)) assert.match(order[order.findIndex((line) => line.includes(`] ${image}: `)) + 1], new RegExp(`^slimdeer: git can't restore ${image} `));
  for (const [name, bytes] of Object.entries(before)) {
    assert.equal(marked(readFileSync(join(dir, "public", name))), true, name);
    if (name !== "clean.png") assert.deepEqual(readFileSync(join(dir, keptAt(bytes, name))), bytes, name);
  }
  assert.equal(keptFolders(dir).length, 6);
  // the journal names each image and its copy, as the disk spells them, before the image was written
  // .native, as the command resolves them: on Windows, it spells out a short name like RUNNER~1
  const physical = realpathSync.native(dir);
  assert.deepEqual(journal(dir).sort((a, b) => a.image.localeCompare(b.image)), Object.keys(lines).sort().map((image) => ({ image: join(physical, image), copy: join(physical, keptAt(before[basename(image)], basename(image))) })));
  assert.match(shrunk.stderr, /^slimdeer: shrinking 7 images in place \(lossy; git can undo committed images, and any other is copied first\)$/m);
  assert.match(shrunk.stderr, /^slimdeer: 7 images, \d+ kB → \d+ B \(\d+ kB smaller\); kept 6 originals in node_modules\/\.cache\/slimdeer\/originals\.$/m);
  for (const { command } of Object.values(lines)) run(dir, command);
  for (const [name, bytes] of Object.entries(before)) {
    if (name !== "clean.png") assert.deepEqual(readFileSync(join(dir, "public", name)), bytes, name);
  }
});

test("--flagged keeps the originals git can't put back, in one run on the pool", () => {
  const app = ["clean", "modified", "staged", "ignored", "new"].map((name) => `"./public/${name}.png"`).join(", ");
  const dir = committed(project({ images: [], files: { ".gitignore": "public/ignored.png\n", "app.js": `export default [${app}];`, "public/clean.png": board(0), "public/modified.png": board(1) } }));
  write(dir, { "public/modified.png": board(2), "public/staged.png": board(3), "public/ignored.png": board(4), "public/new.png": board(5) });
  git(dir, "add", "public/staged.png");
  const before = Object.fromEntries(readdirSync(join(dir, "public")).map((name) => [name, readFileSync(join(dir, "public", name))]));
  oxlintSummary(dir);
  const shrunk = slimdeer(dir, "--flagged");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.match(shrunk.stderr, /^slimdeer: shrinking 5 images in place /m);
  assert.deepEqual(handled(shrunk.stdout).sort(), ["public/clean.png", "public/ignored.png", "public/modified.png", "public/new.png", "public/staged.png"]);
  const lines = keptLines(shrunk.stdout);
  assert.deepEqual(Object.fromEntries(Object.entries(lines).map(([image, { reason }]) => [image, reason])), {
    "public/modified.png": "changed since the last commit",
    "public/staged.png": "staged but not committed",
    "public/ignored.png": "ignored by git",
    "public/new.png": "untracked",
  });
  for (const [name, bytes] of Object.entries(before)) {
    assert.equal(marked(readFileSync(join(dir, "public", name))), true, name);
    assert.equal(existsSync(join(dir, keptAt(bytes, name))), name !== "clean.png", name);
  }
  run(dir, lines["public/new.png"].command);
  assert.deepEqual(readFileSync(join(dir, "public/new.png")), before["new.png"]);
});

test("an image in no repository, or where git can't be run, fails or takes too long, is copied", (t) => {
  const original = checker(true);
  const outside = project({ images: [], files: { "logo.png": original } });
  // a temporary folder inside a repository would say otherwise
  if (spawnSync("git", ["rev-parse"], { cwd: outside }).status !== 0) {
    const shrunk = slimdeer(outside, "logo.png");
    assert.equal(shrunk.status, 0, shrunk.stderr);
    assert.equal(keptLines(shrunk.stdout)["logo.png"].reason, "not in a git repository");
    assert.deepEqual(readFileSync(join(outside, keptAt(original, "logo.png"))), original);
    // with no package.json above the image, into the cache folder of the folder the command runs in
    rmSync(join(outside, "package.json"));
    write(outside, { "img/logo.png": original });
    mkdirSync(join(outside, "work"));
    const bare = slimdeer(join(outside, "work"), "../img/logo.png");
    assert.equal(bare.status, 0, bare.stderr);
    assert.equal(keptLines(bare.stdout)["../img/logo.png"].command, restoreCommand(keptAt(original, "logo.png"), "../img/logo.png").text);
    assert.deepEqual(readFileSync(join(outside, "work", keptAt(original, "logo.png"))), original);
  }
  // a committed image, and git missing from PATH
  const dir = committed(project({ images: [], files: { "logo.png": original } }));
  const empty = mkdtempSync(join(tmpdir(), "slimdeer-path-"));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== "PATH"));
  const bare = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "logo.png"], { cwd: dir, env: { ...env, PATH: empty }, encoding: "utf8" });
  assert.equal(bare.status, 0, bare.stderr);
  assert.equal(keptLines(bare.stdout)["logo.png"].reason, "git couldn't be run");
  assert.deepEqual(readFileSync(join(dir, keptAt(original, "logo.png"))), original);
  if (WINDOWS) return;
  // a git that fails, and one that hangs: POSIX scripts named git, first on PATH
  // macOS checks a new program as it first starts, which can take longer than the shortened wait
  for (const [script, reason, wait] of [["exit 3", "git couldn't check it", "15000"], ["exec sleep 30", "git took too long to answer", "1000"]]) {
    writeFileSync(join(dir, "logo.png"), original);
    rmSync(join(cacheDir(dir), "originals"), { recursive: true, force: true });
    writeFileSync(join(empty, "git"), `#!/bin/sh\n${script}\n`);
    chmodSync(join(empty, "git"), 0o755);
    const odd = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "logo.png"], { cwd: dir, env: { ...process.env, PATH: `${empty}:${process.env.PATH}`, SLIMDEER_GIT_MS: wait }, encoding: "utf8" });
    assert.equal(odd.status, 0, odd.stderr);
    assert.equal(keptLines(odd.stdout)["logo.png"].reason, reason);
    assert.deepEqual(readFileSync(join(dir, keptAt(original, "logo.png"))), original);
  }
});

test("names with spaces, *, [, : and quotes are asked of git as they are", () => {
  // Windows allows no *, " or : in a name
  const [committedName, untrackedName] = WINDOWS ? ["it's [a] draft.png", "my [2] photo.png"] : [`it's [a] *draft* "1".png`, `my *photo* [2] "x".png`];
  // git reads 0:x.png after HEAD: or :0: as a name, not a stage, and :y.png as no pathspec magic
  const [stage, magic] = WINDOWS ? [] : ["public/0:x.png", "public/:y.png"];
  const dir = committed(project({ images: [], files: { "public/a.png": board(0), [`public/${committedName}`]: board(1), ...(stage && { [stage]: board(4) }) } }));
  // a glob [a].png would match the committed a.png
  write(dir, { "public/[a].png": board(2), [`public/${untrackedName}`]: board(3), ...(magic && { [magic]: board(5) }) });
  const shrunk = slimdeer(dir, "public/a.png", `public/${committedName}`, "public/[a].png", `public/${untrackedName}`, ...(WINDOWS ? [] : [stage, magic]));
  assert.equal(shrunk.status, 0, shrunk.stderr);
  const lines = keptLines(shrunk.stdout);
  assert.deepEqual(Object.keys(lines).sort(), ["public/[a].png", `public/${untrackedName}`, ...(WINDOWS ? [] : [magic])].sort());
  assert.equal(lines[`public/${untrackedName}`].reason, "untracked");
  assert.equal(lines[`public/${untrackedName}`].command, restoreCommand(keptAt(board(3), untrackedName), `public/${untrackedName}`).text);
  run(dir, lines[`public/${untrackedName}`].command);
  assert.deepEqual(readFileSync(join(dir, "public", untrackedName)), board(3));
});

test("through a link, the file it leads to is copied, and the link stays a link", (t) => {
  const dir = committed(project({ images: [], files: { "assets/committed.png": board(0) } }));
  write(dir, { "assets/real.png": board(1) });
  mkdirSync(join(dir, "public"));
  try {
    symlinkSync("../assets/real.png", join(dir, "public/logo.png"));
    symlinkSync("../assets/committed.png", join(dir, "public/kept.png"));
  } catch {
    return t.skip("this system can't make links");
  }
  const shrunk = slimdeer(dir, "public/logo.png", "public/kept.png");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  const lines = keptLines(shrunk.stdout);
  // the file itself, which cp and Copy-Item write rather than the link
  assert.deepEqual(Object.keys(lines), ["assets/real.png"]);
  assert.equal(lines["assets/real.png"].reason, "untracked");
  assert.equal(lines["assets/real.png"].command, restoreCommand(keptAt(board(1), "real.png"), "assets/real.png").text);
  assert.equal(lstatSync(join(dir, "public/logo.png")).isSymbolicLink(), true);
  assert.equal(marked(readFileSync(join(dir, "assets/real.png"))), true);
  assert.deepEqual(readFileSync(join(dir, keptAt(board(1), "real.png"))), board(1));
  run(dir, lines["assets/real.png"].command);
  assert.deepEqual(readFileSync(join(dir, "assets/real.png")), board(1));
  assert.equal(lstatSync(join(dir, "public/logo.png")).isSymbolicLink(), true);
});

test("an image whose original can't be kept is left as it is, and the command exits 1", (t) => {
  if (WINDOWS || process.getuid?.() === 0) return t.skip("read-only means nothing to root, and Windows doesn't take chmod");
  const dir = committed(project({ images: [], files: { "public/clean.png": board(0) } }), { "public/new.png": board(1), "public/other.png": board(2) });
  const originals = join(cacheDir(dir), "originals");
  mkdirSync(originals, { recursive: true });
  chmodSync(originals, 0o555);
  t.after(() => chmodSync(originals, 0o755));
  const why = "can't keep a copy of the original in node_modules/.cache/slimdeer/originals (permission denied), so it's left as is";
  const one = slimdeer(dir, "public/new.png");
  assert.equal(one.status, 1);
  assert.equal(one.stdout, "");
  assert.equal(one.stderr, `public/new.png: ${why}\n`);
  assert.deepEqual(readFileSync(join(dir, "public/new.png")), board(1));
  // on the pool, the others are still done
  const several = slimdeer(dir, "public/clean.png", "public/new.png", "public/other.png");
  assert.equal(several.status, 1);
  assert.match(several.stderr, new RegExp(`^\\[\\d/3\\] public/new\\.png: ${why.replace(/[().]/g, "\\$&")}$`, "m"));
  assert.match(several.stderr, new RegExp(`^\\[\\d/3\\] public/other\\.png: ${why.replace(/[().]/g, "\\$&")}$`, "m"));
  assert.deepEqual(handled(several.stdout), ["public/clean.png"]);
  assert.deepEqual(readFileSync(join(dir, "public/new.png")), board(1));
  assert.deepEqual(readFileSync(join(dir, "public/other.png")), board(2));
  assert.equal(marked(readFileSync(join(dir, "public/clean.png"))), true);
  assert.deepEqual(readdirSync(originals), []);
});

test("an image that can't be written gets no copy: read-only, or in a read-only folder", (t) => {
  if (WINDOWS || process.getuid?.() === 0) return t.skip("read-only means nothing to root, and Windows doesn't take chmod");
  const dir = committed(project({ images: [] }), { "public/locked.png": board(1), "sub/b.png": board(2) });
  chmodSync(join(dir, "public/locked.png"), 0o444);
  chmodSync(join(dir, "sub"), 0o555);
  t.after(() => chmodSync(join(dir, "sub"), 0o755));
  for (const image of ["public/locked.png", "sub/b.png"]) {
    const one = slimdeer(dir, image);
    assert.equal(one.status, 1);
    assert.equal(one.stdout, "");
    assert.equal(one.stderr, `${image}: permission denied\n`);
  }
  const both = slimdeer(dir, "public/locked.png", "sub/b.png");
  assert.equal(both.status, 1);
  assert.match(both.stderr, /^\[\d\/2\] public\/locked\.png: permission denied$/m);
  assert.match(both.stderr, /^\[\d\/2\] sub\/b\.png: permission denied$/m);
  assert.deepEqual(readFileSync(join(dir, "public/locked.png")), board(1));
  assert.deepEqual(readFileSync(join(dir, "sub/b.png")), board(2));
  assert.equal(existsSync(join(cacheDir(dir), "originals")), false);
});

test("an image marked assume-unchanged or skip-worktree is copied: git status and git diff hide its change", () => {
  const before = { "au.png": board(1), "sw.png": board(2), "[s] w.png": board(3), "plain.png": board(4) };
  const dir = committed(project({ images: [], files: Object.fromEntries(Object.entries(before).map(([name, bytes]) => [`public/${name}`, bytes])) }));
  git(dir, "update-index", "--assume-unchanged", "public/au.png");
  git(dir, "update-index", "--skip-worktree", "public/sw.png", "public/[s] w.png");
  const images = Object.keys(before).map((name) => `public/${name}`);
  const shrunk = slimdeer(dir, ...images);
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.deepEqual(Object.fromEntries(Object.entries(keptLines(shrunk.stdout)).map(([image, { reason }]) => [image, reason])), {
    "public/au.png": "marked assume-unchanged",
    "public/sw.png": "marked skip-worktree",
    "public/[s] w.png": "marked skip-worktree",
  });
  for (const image of images) assert.equal(marked(readFileSync(join(dir, image))), true, image);
  // what the marks do: git sees the one change it can undo
  assert.equal(git(dir, "status", "--porcelain"), " M public/plain.png\n");
  for (const { command } of Object.values(keptLines(shrunk.stdout))) run(dir, command);
  for (const [name, bytes] of Object.entries(before)) {
    if (name !== "plain.png") assert.deepEqual(readFileSync(join(dir, "public", name)), bytes, name);
  }
});

test("git's own answer for a merge conflict, a staged deletion and an accented name", () => {
  const dir = committed(project({ images: [], files: { "c.png": board(1), "gone.png": board(2) } }));
  const main = git(dir, "rev-parse", "--abbrev-ref", "HEAD").trim();
  git(dir, "checkout", "-q", "-b", "other");
  write(dir, { "c.png": board(3) });
  commit(dir);
  git(dir, "checkout", "-q", main);
  write(dir, { "c.png": board(4) });
  commit(dir);
  // binary files can't be merged: both sides stay in the index, and none at stage 0
  spawnSync("git", ["merge", "-q", "other"], { cwd: dir });
  git(dir, "rm", "-q", "--cached", "gone.png");
  assert.equal(git(dir, "status", "--porcelain"), "UU c.png\nD  gone.png\n?? gone.png\n");
  const answers = restorable([join(dir, "c.png"), join(dir, "gone.png")]);
  assert.deepEqual(answers.get(join(dir, "c.png")), { reason: "in a merge conflict" });
  assert.deepEqual(answers.get(join(dir, "gone.png")), { reason: "staged to be deleted" });
  // macOS takes an accented name either way, and git keeps it composed (core.precomposeUnicode),
  // whichever way the disk spells it
  for (const name of ["café.png", "été.png"]) {
    const repo = committed(project({ images: [], files: { [name]: board(5) } }));
    assert.equal(restorable([join(repo, name)]).get(join(repo, name)).committed, createHash("sha256").update(board(5)).digest("hex"), name);
  }
});

test("each package keeps its own originals, and the last line says so", () => {
  const dir = committed(project({ images: [], files: { "packages/web/package.json": "{}", "packages/docs/package.json": "{}" } }), {
    "packages/web/a.png": board(1), "packages/docs/b.png": board(2), "top.png": board(3),
  });
  const shrunk = slimdeer(dir, "packages/web/a.png", "packages/docs/b.png");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  const lines = keptLines(shrunk.stdout);
  assert.equal(lines["packages/web/a.png"].command, restoreCommand(`packages/web/${keptAt(board(1), "a.png")}`, "packages/web/a.png").text);
  assert.equal(lines["packages/docs/b.png"].command, restoreCommand(`packages/docs/${keptAt(board(2), "b.png")}`, "packages/docs/b.png").text);
  assert.deepEqual(readFileSync(join(dir, "packages/web", keptAt(board(1), "a.png"))), board(1));
  assert.deepEqual(readFileSync(join(dir, "packages/docs", keptAt(board(2), "b.png"))), board(2));
  assert.match(shrunk.stderr, /; kept 2 originals in each package's node_modules\/\.cache\/slimdeer\/originals\.$/m);
  assert.equal(existsSync(join(cacheDir(dir), "originals")), false);
  // from inside a package, an image above it goes to its own package's folder
  const above = slimdeer(join(dir, "packages/web"), "../../top.png");
  assert.equal(above.status, 0, above.stderr);
  assert.equal(keptLines(above.stdout)["../../top.png"].command, restoreCommand(`../../${keptAt(board(3), "top.png")}`, "../../top.png").text);
});

test("git is asked about the image's own repository, whatever a hook's GIT_DIR and GIT_INDEX_FILE say", () => {
  // where they lead, the same path is committed with the same bytes
  const other = committed(project({ images: [], files: { "public/team.png": board(1) } }));
  const dir = committed(project({ images: [] }), { "public/team.png": board(1) });
  const env = { ...process.env, GIT_DIR: join(other, ".git"), GIT_INDEX_FILE: join(other, ".git", "index") };
  const shrunk = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "public/team.png"], { cwd: dir, env, encoding: "utf8" });
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.equal(keptLines(shrunk.stdout)["public/team.png"].reason, "untracked");
  assert.deepEqual(readFileSync(join(dir, keptAt(board(1), "team.png"))), board(1));
});

test("the same original shrunk twice is kept once", () => {
  const original = board(0);
  const dir = committed(project({ images: [] }), { "public/team.png": original, "a/team.png": original, "b/team.png": original });
  const copy = join(dir, keptAt(original, "team.png"));
  const first = slimdeer(dir, "public/team.png");
  assert.equal(first.status, 0, first.stderr);
  const { mtimeMs, ino } = statSync(copy);
  copyFileSync(copy, join(dir, "public/team.png"));
  const again = slimdeer(dir, "public/team.png");
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, first.stdout);
  // copies of one image, in one run, share it too
  const both = slimdeer(dir, "a/team.png", "b/team.png");
  assert.equal(both.status, 0, both.stderr);
  assert.deepEqual(Object.keys(keptLines(both.stdout)).sort(), ["a/team.png", "b/team.png"]);
  assert.deepEqual(statSync(copy).mtimeMs, mtimeMs);
  assert.equal(statSync(copy).ino, ino);
  assert.deepEqual(keptFolders(dir), [hash16(original)]);
  assert.deepEqual(readdirSync(dirname(copy)), ["team.png"]);
});

test("--format writes new files, and keeps no copy", () => {
  const original = board(0);
  const dir = committed(project({ images: [] }), { "public/team.png": original });
  const webp = slimdeer(dir, "--format", "webp", "public/team.png");
  assert.equal(webp.status, 0, webp.stderr);
  assert.doesNotMatch(webp.stdout, /slimdeer: /);
  assert.deepEqual(readFileSync(join(dir, "public/team.png")), original);
  assert.equal(existsSync(join(cacheDir(dir), "originals")), false);
});

test("-o writes OUT over any file there, as cp does, after a copy of one git can't put back", () => {
  const dir = committed(project({ images: [] }), { "public/team.png": board(0), "tracked.png": board(2) });
  commit(dir, "tracked.png");
  write(dir, { "other.png": board(1) });
  // nothing there, then what this command wrote, then a file git can put back as it is: no copy
  for (const out of ["preview.png", "preview.png", "tracked.png"]) {
    const preview = slimdeer(dir, "public/team.png", "-o", out);
    assert.equal(preview.status, 0, preview.stderr);
    assert.doesNotMatch(preview.stdout, /slimdeer: /, out);
  }
  assert.equal(existsSync(join(cacheDir(dir), "originals")), false);
  // any other is copied first, and the line's command puts it back byte for byte
  const over = slimdeer(dir, "public/team.png", "-o", "other.png");
  assert.equal(over.status, 0, over.stderr);
  const copy = keptAt(board(1), "other.png");
  const { text, shell } = restoreCommand(copy, "other.png");
  assert.equal(over.stdout.split("\n")[1], `slimdeer: git can't restore other.png (untracked), so what was there is kept; to put it back, run${shell}: ${text}`);
  assert.deepEqual(readFileSync(join(dir, "other.png")), readFileSync(join(dir, "preview.png")));
  assert.deepEqual(journal(dir), [{ image: join(realpathSync.native(dir), "other.png"), copy: join(realpathSync.native(dir), copy) }]);
  run(dir, text);
  assert.deepEqual(readFileSync(join(dir, "other.png")), board(1));
  if (!WINDOWS) {
    // through a link, the file it leads to, which the copy and the line name
    symlinkSync("other.png", join(dir, "link.png"));
    const linked = slimdeer(dir, "public/team.png", "-o", "link.png");
    assert.equal(linked.status, 0, linked.stderr);
    assert.match(linked.stdout, /^slimdeer: git can't restore other\.png \(untracked\), so what was there is kept; /m);
    assert.equal(lstatSync(join(dir, "link.png")).isSymbolicLink(), true);
    assert.deepEqual(readFileSync(join(dir, "other.png")), readFileSync(join(dir, "preview.png")));
    assert.deepEqual(readFileSync(join(dir, copy)), board(1));
  }
});

test("a kept original's WebP copy offers no shrink in place, which would leave it as it is", () => {
  const original = mosaic();
  const dir = committed(project({ images: [] }), { "mosaic.png": original });
  assert.equal(slimdeer(dir, "mosaic.png").status, 0);
  const copy = keptAt(original, "mosaic.png");
  // as a find or a glob that reaches into node_modules gives it: as WebP it's no smaller than its shrink
  const sibling = slimdeer(dir, "--format", "webp", copy);
  assert.equal(sibling.status, 0, sibling.stderr);
  assert.match(sibling.stdout, new RegExp(`^${copy.replace(/[.]/g, "\\.")}: not written: as WebP it would be \\S+ kB, no smaller than shrinking it as PNG at the same quality \\(\\S+ kB\\); it is a copy of an original this command kept, so it stays as it is\n$`));
  const named = slimdeer(dir, copy, "-o", "copy.webp");
  assert.equal(named.status, 0, named.stderr);
  assert.match(named.stdout, /; shrunk as PNG at the same quality: \S+ kB, smaller than this WebP\n$/);
  assert.equal(named.stderr, "");
  assert.ok(statSync(join(dir, "copy.webp")).isFile());
  assert.deepEqual(readFileSync(join(dir, copy)), original);
});

test("the default cache folder keeps itself out of git, and a custom one doesn't", () => {
  // a repository that doesn't ignore node_modules, like a project without package.json running npx
  const dir = committed(project({ images: [], files: { "app.js": 'export default "./public/hero.png";', "public/hero.png": board(0) } }));
  const status = () => git(dir, "status", "--porcelain", "--untracked-files=all");
  oxlintSummary(dir);
  assert.equal(readFileSync(join(cacheDir(dir), ".gitignore"), "utf8"), "# oxlint-plugin-slimdeer's local cache, review page and kept originals, which stay out of git\n*\n");
  assert.equal(status(), "");
  for (const args of [["--check"], ["--review"]]) {
    rmSync(join(dir, "node_modules"), { recursive: true, force: true });
    assert.notEqual(slimdeer(dir, ...args).status, 2, args.join(" "));
    assert.equal(existsSync(join(cacheDir(dir), ".gitignore")), true, args.join(" "));
    assert.equal(status(), "", args.join(" "));
  }
  // the originals: an untracked image shrunk, in a cache folder made for them
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  write(dir, { "public/new.png": board(1) });
  assert.equal(slimdeer(dir, "public/new.png").status, 0);
  assert.equal(existsSync(join(dir, keptAt(board(1), "new.png"))), true);
  assert.equal(status(), "?? public/new.png\n");
  // one there already stays as it is
  writeFileSync(join(cacheDir(dir), ".gitignore"), "# mine\n*\n");
  assert.notEqual(slimdeer(dir, "--check").status, 2);
  assert.equal(readFileSync(join(cacheDir(dir), ".gitignore"), "utf8"), "# mine\n*\n");
  // a folder a team may commit gets none
  assert.notEqual(slimdeer(dir, "--check", "--cache-dir", ".slimdeer").status, 2);
  assert.ok(readdirSync(join(dir, ".slimdeer")).some((name) => name.endsWith(".json")));
  assert.equal(existsSync(join(dir, ".slimdeer/.gitignore")), false);
});

test("git is asked about the file on disk: its letter case, its own repository, nested or a submodule", () => {
  const dir = committed(project({ images: [], files: { "logo.png": board(0), "clean.png": board(1) } }));
  write(dir, { "logo.png": board(2) });
  // on macOS and Windows, a path typed in another letter case names the same file
  if (existsSync(join(dir, "LOGO.PNG"))) {
    const answers = restorable([join(dir, "Logo.png"), join(dir, "CLEAN.png")]);
    assert.deepEqual(answers.get(join(dir, "Logo.png")), { reason: "changed since the last commit" });
    assert.ok(answers.get(join(dir, "CLEAN.png")).committed);
    // the copy and the line name it as the disk does
    const shrunk = slimdeer(dir, "Logo.png");
    assert.equal(shrunk.status, 0, shrunk.stderr);
    const lines = keptLines(shrunk.stdout);
    assert.ok(lines["logo.png"], shrunk.stdout);
    assert.equal(lines["logo.png"].command, restoreCommand(keptAt(board(2), "logo.png"), "logo.png").text);
    assert.deepEqual(readdirSync(join(cacheDir(dir), "originals", hash16(board(2)))), ["logo.png"]);
  }
  // a repository inside this one's folder, and one added as a submodule (its .git is a file)
  const nested = committed(project({ images: [], files: { "inner.png": board(3) } }));
  const outer = committed(project({ images: [] }));
  git(outer, "-c", "protocol.file.allow=always", "submodule", "add", "-q", nested, "sub");
  commit(outer);
  mkdirSync(join(outer, "nested"));
  committed(join(outer, "nested"), {});
  write(join(outer, "nested"), { "deep.png": board(4) });
  git(join(outer, "nested"), "add", "deep.png");
  commit(join(outer, "nested"));
  const answers = restorable([join(outer, "sub/inner.png"), join(outer, "nested/deep.png"), join(dir, "clean.png")]);
  for (const [file, answer] of answers) assert.ok(answer.committed, `${file}: ${JSON.stringify(answer)}`);
  const digest = createHash("sha256").update(board(1)).digest("hex");
  assert.equal(answers.get(join(dir, "clean.png")).committed, digest);
});

test("-o refuses a writable destination it cannot read for backup", (t) => {
  if (WINDOWS || process.getuid?.() === 0) return t.skip("requires non-root POSIX permissions");
  const dir = project({ images: ["src/assets/heart.png"], files: { "unreadable.png": board(1) } });
  const file = join(dir, "unreadable.png");
  chmodSync(file, 0o200);
  const run = slimdeer(dir, "src/assets/heart.png", "-o", "unreadable.png", "--json");
  chmodSync(file, 0o600);
  assert.equal(run.status, 1);
  assert.match(JSON.parse(run.stdout).error, /permission denied/);
  assert.deepEqual(readFileSync(file), board(1));
});

test("-o cannot write over a kept original, directly or by an alias", (t) => {
  const dir = project({ images: ["src/assets/heart.png"], files: { "team.png": board(1) } });
  assert.equal(slimdeer(dir, "team.png").status, 0);
  const copy = keptAt(board(1), "team.png");
  const check = (out) => {
    const run = slimdeer(dir, "src/assets/heart.png", "-o", out, "--json");
    assert.equal(run.status, 1, run.stdout);
    assert.match(JSON.parse(run.stdout).error, /a copy of an original/);
    assert.deepEqual(readFileSync(join(dir, copy)), board(1));
  };
  check(copy);
  try {
    symlinkSync(join(dir, copy), join(dir, "alias.png"));
  } catch (error) {
    if (WINDOWS && error.code === "EPERM") return t.diagnostic("no file symlink privileges");
    throw error;
  }
  check("alias.png");
});
