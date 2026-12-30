import assert from "node:assert/strict";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import { cacheDir, key, write } from "../src/cache.js";
import { flaggedList, readFlagged } from "../src/flagged.js";
import { format } from "../src/linter.js";
import { noneLine } from "../src/summary.js";
import { oxlintSummary, slimdeer, project } from "./helpers.js";

let runs = 0;

/**
 * The summary a lint in `dir` would end with, where linted code names `named`, warns about each of
 * `flagged` ([path from dir, { original, compressed, score, target }]), and each of `images` is cached
 * as 9 kB smaller at quality 90, or as `measured` says of it ({ path from dir: { compressed, score } }).
 * The project is `root` (from `dir`), with the rule's `options` where they aren't the defaults (`dir`,
 * the cache folder, a full path), and the run linted `linted` there. With `settled`, a linted file
 * reported that the lint is incomplete. `prepare` gets the summary's module, to note more before it runs.
 */
async function summaryIn(t, dir, images, named = [], { root = ".", linted = "src/main.js", flagged = [], settled = false, measured = {}, options = {}, prepare = () => {} } = {}) {
  const project = join(dir, root);
  const watched = { minSavedBytes: 4096, minSavedPercent: 10, dir: cacheDir(project), scan: "project", exclude: [], publicDirs: ["public", "static"], ...options };
  for (const image of images) {
    const bytes = readFileSync(join(dir, image));
    write(watched.dir, key(bytes), { original: bytes.length, compressed: bytes.length - 9000, outcome: "hit", score: 90, ...measured[image] });
  }
  const summary = await import(`../src/summary.js?run=${++runs}`);
  for (const file of named) summary.name(join(dir, file));
  summary.watch(project, watched, join(project, linted));
  for (const [file, entry] of flagged) summary.flag(join(dir, file), join(project, linted), entry);
  if (settled) summary.settle();
  prepare(summary);
  let stderr = "";
  const print = t.mock.method(process.stderr, "write", (text) => {
    stderr += text;
    return true;
  });
  summary.summarize(dir);
  print.mock.restore();
  return stderr;
}

/** As in a GitHub Actions step, whose job summary goes to `file`, in a checkout at `workspace`. */
function inActions(t, file, workspace) {
  process.env.GITHUB_STEP_SUMMARY = file;
  if (workspace) process.env.GITHUB_WORKSPACE = workspace;
  t.after(() => {
    delete process.env.GITHUB_STEP_SUMMARY;
    delete process.env.GITHUB_WORKSPACE;
  });
}

/** A flagged image's measurement: `saved` bytes off 100 kB, at quality `score`. */
const saving = (saved, score, target) => ({ original: 100000, compressed: 100000 - saved, score, target });

test("summary commands keep each package's measured quality target", () => {
  const dir = project({
    images: [],
    files: {
      "packages/a/package.json": "{}",
      "packages/a/src/app.js": "export const app = 1;",
      "packages/a/public/bg.png": "a".repeat(10000),
      "packages/b/package.json": "{}",
      "packages/b/src/app.js": "export const app = 2;",
      "packages/b/public/bg.png": "b".repeat(10000),
    },
    options: { measure: "never" },
  });
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.overrides = [
    { files: ["packages/a/**"], rules: { "slimdeer/compressible-image": ["warn", { measure: "never", target: 90 }] } },
    { files: ["packages/b/**"], rules: { "slimdeer/compressible-image": ["warn", { measure: "never", target: 70 }] } },
  ];
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  for (const [name, target] of [["a", 90], ["b", 70]]) {
    const root = join(dir, "packages", name);
    const bytes = readFileSync(join(root, "public/bg.png"));
    write(cacheDir(root), key(bytes, target), { original: bytes.length, compressed: 1000, outcome: "hit", score: target });
  }
  const stderr = oxlintSummary(dir, "packages");
  assert.match(stderr, /run: npx oxlint-plugin-slimdeer packages\/a\/public\/bg\.png --target 90$/m);
  assert.match(stderr, /run: npx oxlint-plugin-slimdeer packages\/b\/public\/bg\.png --target 70$/m);
});

test("the summary points at the file that names an image's path, and not at a longer name", async (t) => {
  const image = "a".repeat(10000);
  const files = {
    "blog/post/img/social-card.png": image,
    "blog/post/index.mdx": "---\nimage: ./img/social-card.png\n---\n",
    // a stylesheet comes first, but names another social-card.png
    "src/home.css": ".card { background: url(./img/social-card.png); }\n.logo { background: url(/site-logo.png); }\n",
    "public/logo.png": image,
    "public/team photo.png": image,
    "src/team.html": '<img src="/team%20photo.png">\n',
    // a sibling file names img/hero.png, not the hero.png right beside it
    "public/hero.png": image,
    "public/wrong.css": ".hero { background: url(img/hero.png); }\n",
    "src/right.html": '<img src="/hero.png">\n',
  };
  const dir = project({ images: [], files });
  const stderr = await summaryIn(t, dir, ["blog/post/img/social-card.png", "public/logo.png", "public/team photo.png", "public/hero.png"]);
  assert.match(stderr, /^  blog\/post\/img\/social-card\.png .* used in blog\/post\/index\.mdx$/m);
  assert.match(stderr, /^  public\/logo\.png .* nothing names it$/m);
  assert.match(stderr, /^  public\/team photo\.png .* used in src\/team\.html$/m);
  assert.match(stderr, /^  public\/hero\.png .* used in src\/right\.html$/m);
});

test("Next.js metadata images aren't called unused in a project that depends on next", async (t) => {
  const image = "a".repeat(10000);
  const files = { "package.json": JSON.stringify({ dependencies: { next: "15.0.0" } }), "src/app/opengraph-image.png": image, "src/app/blog/icon2.png": image };
  const dir = project({ images: [], files });
  const next = await summaryIn(t, dir, ["src/app/opengraph-image.png", "src/app/blog/icon2.png"]);
  assert.match(next, /^  src\/app\/opengraph-image\.png .* a Next\.js metadata file$/m);
  assert.match(next, /^  src\/app\/blog\/icon2\.png .* a Next\.js metadata file$/m);
  assert.doesNotMatch(next, /may be unused/);
  // Rails and Ember keep icons in app/ too
  writeFileSync(join(dir, "package.json"), "{}");
  const other = await summaryIn(t, dir, []);
  assert.match(other, /^  src\/app\/opengraph-image\.png .* nothing names it$/m);
  assert.match(other, /^slimdeer: an image nothing names may be unused/m);
});

test("an image code names in another case or Unicode form isn't listed again as unnamed", async (t) => {
  const image = "a".repeat(10000);
  const dir = project({ images: [], files: { "src/assets/Logo.png": image, "src/assets/café.png": image, "src/assets/other.png": image } });
  // the spellings of the first two that this filesystem takes for them (case on macOS and Windows, Unicode form on macOS)
  const onDisk = { "src/assets/logo.png": "src/assets/Logo.png", "src/assets/café.png": "src/assets/café.png" };
  const named = Object.keys(onDisk).filter((file) => existsSync(join(dir, file)));
  if (named.length === 0) return t.skip("this filesystem tells the spellings apart");
  const stderr = await summaryIn(t, dir, Object.values(onDisk).concat("src/assets/other.png"), named);
  assert.match(stderr, /^  src\/assets\/other\.png /m);
  for (const file of named) assert.ok(!stderr.includes(onDisk[file]), stderr);
});

test("unnamed images past the table are added up, and the summary says how to stop listing them", async (t) => {
  const files = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`public/${i}.png`, "a".repeat(10000)]));
  const dir = project({ images: [], files });
  const stderr = await summaryIn(t, dir, Object.keys(files));
  // the lead is true of every row, "named in" a file the run linted included
  assert.match(stderr, /^slimdeer: no warnings, but 7 images could be 63 kB smaller \(named only where this run can't warn, or nowhere\):$/m);
  assert.match(stderr, /^  …and 2 more images, 18 kB in all$/m);
  // the command takes the rows shown, and says so
  assert.match(stderr, /^slimdeer: to shrink the 5 biggest of 7 in place \(lossy, so commit first\), run: npx oxlint-plugin-slimdeer( public\/\d\.png){5}$/m);
  assert.match(stderr, /^slimdeer: to keep them as is and stop listing them, add their paths to the rule's "exclude" option$/m);
  // and the page that shows them all takes no paths, with the rule's options
  const page = /^slimdeer: to see every image that could be smaller on one page and pick the ones to shrink, run: (.*)$/m;
  assert.equal(page.exec(stderr)[1], "npx oxlint-plugin-slimdeer --review");
  const strict = await summaryIn(t, dir, Object.keys(files), [], { options: { minSavedBytes: 5000, exclude: ["old"] } });
  assert.equal(page.exec(strict)[1], "npx oxlint-plugin-slimdeer --review --exclude old --min-saved-bytes 5000");
  assert.doesNotMatch(await summaryIn(t, dir, Object.keys(files).slice(0, 5), Object.keys(files).slice(5)), page);
  // --flagged takes them all already
  assert.doesNotMatch(await summaryIn(t, dir, Object.keys(files), [], { options: { unreferenced: "flag" } }), page);
  const one = project({ images: [], files: { "public/0.png": "a".repeat(10000) } });
  assert.match(await summaryIn(t, one, ["public/0.png"]), /^slimdeer: to keep it as is and stop listing it, add its path to the rule's "exclude" option$/m);
});

test("images that save the same are listed by path, whatever order the files were linted in", async (t) => {
  const dir = project({ images: [] });
  const flagged = ["b.png", "a.png", "c.png"].map((file) => [file, saving(9000, 90)]);
  const listed = (stderr) => [...stderr.matchAll(/^  (\w\.png) /gm)].map(([, file]) => file);
  assert.deepEqual(listed(await summaryIn(t, dir, [], [], { flagged })), ["a.png", "b.png", "c.png"]);
  assert.deepEqual(listed(await summaryIn(t, dir, [], [], { flagged: flagged.reverse() })), ["a.png", "b.png", "c.png"]);
});

test("linted from above a package, the summary names the exclude entries from the package's folder", async (t) => {
  const image = "a".repeat(10000);
  const dir = project({ images: [], files: { "packages/web/package.json": "{}", "packages/web/public/unused.png": image, "packages/web/public/old.png": image } });
  const one = await summaryIn(t, dir, ["packages/web/public/unused.png"], ["packages/web/public/old.png"], { root: "packages/web" });
  assert.match(one, /^  packages\/web\/public\/unused\.png /m);
  assert.match(one, /^slimdeer: to keep it as is and stop listing it, add "public\/unused\.png" to the rule's "exclude" option \(its paths start at packages\/web\)$/m);
  const both = await summaryIn(t, dir, ["packages/web/public/unused.png", "packages/web/public/old.png"], [], { root: "packages/web" });
  assert.match(both, /^slimdeer: to keep them as is and stop listing them, add "public\/(unused|old)\.png", "public\/(unused|old)\.png" to the rule's "exclude" option \(its paths start at packages\/web\)$/m);
});

test("the summary says when the files naming an image are of a kind the run linted none of", async (t) => {
  const files = { "public/arcade.png": "a".repeat(10000), "src/Gallery.tsx": 'export const src = "/arcade.png";\n' };
  const dir = project({ images: [], files });
  // an ESLint config that lints only .js files
  const js = await summaryIn(t, dir, ["public/arcade.png"]);
  assert.match(js, /^  public\/arcade\.png .* named in src\/Gallery\.tsx$/m);
  assert.match(js, /^slimdeer: this run linted no \.tsx files, like src\/Gallery\.tsx, so their images get no warning; with ESLint, see https:\/\/github\.com\/lndgalante\/oxlint-plugin-slimdeer\/blob\/main\/docs\/rules\/compressible-image\.md#eslint-setup$/m);
  // a one-file lint of a .tsx file: the others are left out on purpose, and the rule warns in them
  // when they're linted, so the lead blames this run, not the rule
  const one = await summaryIn(t, dir, ["public/arcade.png"], [], { linted: "src/Other.tsx" });
  assert.doesNotMatch(one, /linted no/);
  assert.match(one, /^slimdeer: no warnings, but 1 image could be 9\.0 kB smaller \(named only where this run can't warn, or nowhere\):$/m);
});

test("an image whose path may be built at runtime isn't called unused", async (t) => {
  const files = { "public/icons/github.png": "a".repeat(10000), "public/icons/old/gitlab.png": "b".repeat(10000), "src/Icon.tsx": "export const Icon = ({ id }) => <img src={`/icons/${id}.png`} alt={id} />;\n" };
  const dir = project({ images: [], files });
  const report = join(dir, "report.md");
  inActions(t, report);
  const built = await summaryIn(t, dir, ["public/icons/github.png"]);
  assert.match(built, /^  public\/icons\/github\.png .* path may be built in src\/Icon\.tsx$/m);
  assert.match(readFileSync(report, "utf8"), /^\| `public\/icons\/github\.png` \| .* \| path may be built in `src\/Icon\.tsx` \|$/m);
  // no reason to delete it, and linting .tsx files wouldn't give it a warning either
  assert.doesNotMatch(built, /nothing names|may be unused|linted no/);
  // the path leads to its folder alone: an image nothing leads to is still said to be
  const both = await summaryIn(t, dir, ["public/icons/old/gitlab.png"]);
  assert.match(both, /^  public\/icons\/github\.png .* path may be built in src\/Icon\.tsx$/m);
  assert.match(both, /^  public\/icons\/old\/gitlab\.png .* nothing names it$/m);
  assert.match(both, /^slimdeer: an image nothing names may be unused \(or its path is built at runtime\): deleting it saves it all$/m);
});

test("the flagged list names the folder the lint ran in, and each image from there", async (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"], files: { "packages/web/package.json": "{}", "shared/logo.png": "a".repeat(10000) } });
  await summaryIn(t, dir, [], [], { flagged: [["src/assets/crystal-ball.png", saving(24000, 87, 90)]] });
  assert.deepEqual(JSON.parse(readFileSync(flaggedList(dir), "utf8")), { cwd: realpathSync.native(dir), images: [{ file: "src/assets/crystal-ball.png", target: 90 }] });
  // absolute again, from the folder with its links resolved (macOS's /var is /private/var)
  const ball = [{ file: join(realpathSync(dir), "src/assets/crystal-ball.png"), target: 90 }];
  assert.deepEqual(readFlagged(dir), ball);
  // the same folder through a link to it
  const elsewhere = project({ images: [] });
  const link = join(elsewhere, "link");
  symlinkSync(dir, link, "junction");
  assert.deepEqual(readFlagged(link), ball);
  // linted through that link, with the image spelled the other way: from the folder, not up and back
  await summaryIn(t, link, [], [], { flagged: [[relative(link, join(dir, "src/assets/crystal-ball.png")), saving(24000, 87, 90)]] });
  assert.deepEqual(JSON.parse(readFileSync(flaggedList(dir), "utf8")).images, [{ file: "src/assets/crystal-ball.png", target: 90 }]);
  // an image through a linked folder keeps the spelling its warning showed
  symlinkSync(join(dir, "shared"), join(dir, "src/brand"), "junction");
  await summaryIn(t, dir, [], [], { flagged: [["src/brand/logo.png", saving(9000, 90)]] });
  assert.deepEqual(JSON.parse(readFileSync(flaggedList(dir), "utf8")).images, [{ file: "src/brand/logo.png" }]);
  assert.deepEqual(readFlagged(dir), [{ file: join(realpathSync(dir), "src/brand/logo.png") }]);
  // a lint run from a package can flag an image outside it, which its warning showed as ../, and
  // one since deleted stays as the lint spelled it
  const web = join(dir, "packages/web");
  await summaryIn(t, web, [], [], { flagged: [["../../shared/logo.png", saving(9000, 90)], ["../../gone.png", saving(5000, 90)]] });
  assert.deepEqual(JSON.parse(readFileSync(flaggedList(web), "utf8")).images, [{ file: "../../shared/logo.png" }, { file: "../../gone.png" }]);
  assert.deepEqual(readFlagged(web), [{ file: join(realpathSync(dir), "shared/logo.png") }, { file: join(realpathSync(dir), "gone.png") }]);
  // the cache folder its lint measured it into, when the settings name one, for --review --flagged
  await summaryIn(t, dir, [], [], { flagged: [["src/assets/crystal-ball.png", { ...saving(24000, 87, 90), cacheDir: join(dir, ".slimdeer") }]] });
  assert.deepEqual(JSON.parse(readFileSync(flaggedList(dir), "utf8")).images, [{ file: "src/assets/crystal-ball.png", target: 90, cacheDir: ".slimdeer" }]);
  assert.deepEqual(readFlagged(dir), [{ ...ball[0], cacheDir: join(realpathSync(dir), ".slimdeer") }]);
  // the folder the lint ran in itself (cacheDir: "."), which an empty path can't name
  await summaryIn(t, dir, [], [], { flagged: [["src/assets/crystal-ball.png", { ...saving(24000, 87, 90), cacheDir: dir }]] });
  assert.deepEqual(JSON.parse(readFileSync(flaggedList(dir), "utf8")).images, [{ file: "src/assets/crystal-ball.png", target: 90, cacheDir: "." }]);
  assert.deepEqual(readFlagged(dir), [{ ...ball[0], cacheDir: realpathSync(dir) }]);
});

test("--flagged in a copied project or another worktree doesn't rewrite the images of the folder that linted", async (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const ball = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  await summaryIn(t, dir, [], [], { flagged: [["src/assets/crystal-ball.png", saving(24000, 87)]] });
  // a copy to try the shrink on first, cache folder and all
  const copy = project({ images: [] });
  cpSync(dir, copy, { recursive: true });
  // a worktree whose node_modules links to the first one's
  const worktree = project({ images: ["src/assets/crystal-ball.png"] });
  symlinkSync(join(dir, "node_modules"), join(worktree, "node_modules"), "junction");
  for (const other of [copy, worktree]) {
    assert.equal(readFlagged(other), null);
    const run = slimdeer(other, "--flagged");
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, /^oxlint-plugin-slimdeer: no list of flagged images here: lint in this folder first \(npx oxlint, or eslint without --cache\); if a lint here flagged no image, there is nothing to do$/m);
  }
  assert.ok(readFileSync(join(dir, "src/assets/crystal-ball.png")).equals(ball));
  assert.equal(readFlagged(dir).length, 1);
});

test("--flagged and --review --flagged leave alone an image changed since the lint, which flagged other bytes", () => {
  const ball = "src/assets/crystal-ball.png";
  const dir = project({ images: [ball, "public/unused-fire.png"], files: { "src/a.js": 'import ball from "./assets/crystal-ball.png";\n' }, options: { scan: "referenced" } });
  oxlintSummary(dir);
  // other bytes there since (a branch switch, a new export, another tool's pass), which the lint
  // may leave alone: neither command measures or shrinks them
  cpSync(join(dir, "public/unused-fire.png"), join(dir, ball));
  const other = readFileSync(join(dir, ball));
  const review = slimdeer(dir, "--review", "--flagged");
  assert.equal(review.status, 2);
  assert.equal(review.stderr, `${ball}: changed since the last lint here, or another version of the plugin made that lint; lint again to check it\n`);
  assert.equal(review.stdout, "slimdeer: review incomplete: none of the images the last lint here flagged could be shown; lint again to update the list.\n");
  const run = slimdeer(dir, "--flagged");
  assert.equal(run.status, 1);
  assert.equal(run.stderr, `${ball}: changed since the last lint here, or another version of the plugin made that lint; left as is (lint again to check it)\n`);
  assert.equal(run.stdout, "");
  assert.ok(readFileSync(join(dir, ball)).equals(other));
  // a lint flags these bytes, and --flagged shrinks them; then they're marked, left as they are
  oxlintSummary(dir);
  const shrunk = slimdeer(dir, "--flagged");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.match(shrunk.stdout, /^src\/assets\/crystal-ball\.png: 13 kB → /);
  const again = slimdeer(dir, "--flagged");
  assert.equal(again.status, 0, again.stderr);
  assert.equal(again.stdout, `${ball}: already shrunk by this command; left as is\n`);
  // A replacement folder can contain heavy images the lint never flagged.
  rmSync(join(dir, ball));
  mkdirSync(join(dir, ball));
  writeFileSync(join(dir, ball, "child.png"), other);
  const folder = slimdeer(dir, "--review", "--flagged");
  assert.equal(folder.status, 2, folder.stdout);
  assert.match(folder.stderr, /crystal-ball\.png: a folder, not an image/);
  assert.equal(existsSync(join(cacheDir(dir), "review/index.html")), false);
});

test("a list from 0.5.0, which doesn't say where its lint ran, isn't used", () => {
  const dir = project({ images: [] });
  mkdirSync(cacheDir(dir), { recursive: true });
  // even when its images are in this folder: a worktree inside this one looks just the same
  writeFileSync(flaggedList(dir), JSON.stringify([{ file: join(realpathSync.native(dir), "image.png"), target: 90 }]));
  assert.equal(readFlagged(dir), null);
});

test("corrupt flagged lists are rejected before the command reads image paths", () => {
  const dir = project({ images: [] });
  mkdirSync(cacheDir(dir), { recursive: true });
  const here = realpathSync.native(dir);
  const entries = [null, {}, { file: 123 }, { file: "" }, { file: "a\0.png" }, { file: "a.png", target: "90" }, { file: "a.png", target: null }, { file: "a.png", target: -1 }, { file: "a.png", target: 101 }, { file: "a.png", cacheDir: 1 }, { file: "a.png", cacheDir: "" }, { file: "a.png", cacheDir: ".png\0deer" }, { file: "a.png", key: "abc" }, { file: "a.png", key: 1 }];
  const values = [{}, "invalid", null, [], { cwd: here }, { cwd: here, images: {} }, { cwd: 1, images: [] }, ...entries.map((entry) => ({ cwd: here, images: [entry] }))];
  for (const value of values) {
    writeFileSync(flaggedList(dir), JSON.stringify(value));
    assert.equal(readFlagged(dir), null, JSON.stringify(value));
  }
  const run = slimdeer(dir, "--flagged");
  assert.equal(run.status, 1);
  assert.match(run.stderr, /lint in this folder first \(npx oxlint, or eslint without --cache\)/);
  assert.doesNotMatch(run.stderr, /TypeError|RangeError/);
  // with the key of the bytes the lint measured: an image gone since isn't called changed, as
  // shrinking it says it's gone
  writeFileSync(flaggedList(dir), JSON.stringify({ cwd: here, images: [{ file: "a.png", key: "0".repeat(64) }, { file: "b/c.png", target: 90, cacheDir: ".slimdeer" }] }));
  assert.deepEqual(readFlagged(dir), [{ file: join(realpathSync(dir), "a.png"), key: "0".repeat(64) }, { file: resolve(realpathSync(dir), "b/c.png"), target: 90, cacheDir: join(realpathSync(dir), ".slimdeer") }]);
});

test("shared images keep the strictest reported target regardless of file order", async (t) => {
  t.mock.method(process.stderr, "write", () => true);
  for (const targets of [[90, 70], [70, 90]]) {
    const dir = project({ images: [] });
    const summary = await import(`../src/summary.js?targets=${targets.join("-")}`);
    const file = join(dir, "image.png");
    summary.watch(dir, { minSavedBytes: 4096, minSavedPercent: 10, dir: cacheDir(dir) });
    for (const target of targets) {
      summary.flag(file, join(dir, `${target}.js`), { original: 10000, compressed: 1000, score: target, target });
    }
    summary.summarize(dir);
    // image.png isn't on disk (as if deleted since it was measured): still listed, from this folder
    assert.deepEqual(JSON.parse(readFileSync(flaggedList(dir), "utf8")).images, [{ file: "image.png", target: 90 }]);
    assert.deepEqual(readFlagged(dir), [{ file: join(realpathSync(dir), "image.png"), target: 90 }]);
  }
});

test("a lint command cannot change a later selection, even when both images are identical", async (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"] });
  const a = join(dir, "a.png");
  const b = join(dir, "b.png");
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  writeFileSync(a, bytes);
  writeFileSync(b, bytes);
  const lint = (file) => summaryIn(t, dir, [], [], { flagged: [[file, { ...saving(9000, 80), key: key(bytes) }]] });
  const first = await lint("a.png");
  const old = first.match(/--lint-id ([a-f0-9]{24})/)[1];
  assert.ok(readFlagged(dir, old));
  if (process.platform !== "win32") chmodSync(flaggedList(dir), 0o444);
  const second = await lint("b.png");
  const current = second.match(/--lint-id ([a-f0-9]{24})/)[1];
  assert.notEqual(old, current);
  assert.equal(readFlagged(dir, old), null);
  for (const args of [[], ["--review"]]) {
    const rejected = slimdeer(dir, ...args, "--flagged", "--lint-id", old);
    assert.equal(rejected.status, 2);
    assert.match(rejected.stderr, /changed or is unavailable/);
  }
  assert.deepEqual(readFileSync(a), bytes);
  assert.deepEqual(readFileSync(b), bytes);
  const ok = slimdeer(dir, "--flagged", "--lint-id", current);
  assert.equal(ok.status, 0, ok.stderr);
  assert.deepEqual(readFileSync(a), bytes);
  assert.ok(readFileSync(b).length < bytes.length);
  await summaryIn(t, dir, []);
  assert.equal(readFlagged(dir, current), null);
  assert.deepEqual(readFlagged(dir), []);
});

test("a blocked list publication warns and offers no bulk command, even on a clean lint", { skip: process.platform === "win32" || process.getuid?.() === 0 }, async (t) => {
  const dir = project({ images: [] });
  await summaryIn(t, dir, [], [], { flagged: [["old.png", saving(10000, 90)]] });
  const report = join(dir, "report.md");
  inActions(t, report);
  chmodSync(cacheDir(dir), 0o555);
  t.after(() => chmodSync(cacheDir(dir), 0o755));
  for (const flagged of [[["new.png", saving(8000, 90)]], []]) {
    const stderr = await summaryIn(t, dir, [], [], { flagged });
    for (const output of [stderr, readFileSync(report, "utf8")]) {
      assert.match(output, /Could not refresh.*An older list may remain/);
      assert.doesNotMatch(output, /npx .* --flagged/);
    }
  }
});

test("the terminal, report and saved list agree for mixed and unreferenced-only selections", async (t) => {
  const dir = project({ images: [], files: { "public/bg.png": "a".repeat(20000) } });
  const report = join(dir, "report.md");
  inActions(t, report);
  for (const flagged of [[["public/named.png", saving(10000, 90)]], []]) {
    writeFileSync(report, "");
    const stderr = await summaryIn(t, dir, ["public/bg.png"], [], { flagged, options: { unreferenced: "flag" } });
    const id = stderr.match(/--lint-id ([a-f0-9]{24})/)[1];
    assert.equal(readFlagged(dir, id).length, flagged.length + 1);
    for (const output of [stderr, readFileSync(report, "utf8")]) {
      assert.equal(output.split(`--lint-id ${id}`).length, 3);
      assert.match(output, flagged.length ? /2 flagged images in --flagged could be 19 kB smaller/ : /the flagged image in --flagged could be 9\.0 kB smaller/i);
      assert.doesNotMatch(output, /npx .* public\/bg\.png/);
    }
  }
});

test("worker reports grow linearly, retain references and failures, and refuse a partial list", async (t) => {
  const dir = project({ images: [] });
  const threads = join(cacheDir(dir), "threads");
  const summary = new URL("../src/summary.js", import.meta.url).href;
  const worker = new Worker(`import(${JSON.stringify(summary)}).then((summary) => {
    const { statSync, readdirSync } = require("node:fs");
    const { join } = require("node:path");
    const dir = ${JSON.stringify(dir)};
    const folder = ${JSON.stringify(threads)};
    const image = join(dir, "live.png");
    let first;
    for (let n = 1; n <= 400; n++) {
      const from = join(dir, "page" + n + ".js");
      summary.watch(dir, { scan: "referenced" }, from);
      summary.flag(image, from, { original: 20000, compressed: 1000, score: 90 });
      summary.share(dir);
      const size = statSync(join(folder, readdirSync(folder)[0])).size;
      if (n === 200) first = size;
      if (n === 400 && size > first * 2.2) throw new Error("worker data grew too quickly");
    }
  });`, { eval: true });
  await new Promise((resolve, reject) => worker.on("error", reject).on("exit", resolve));
  const path = join(threads, readdirSync(threads)[0]);
  appendFileSync(path, '{"started":');
  const previous = process.exitCode;
  try {
    const output = await summaryIn(t, dir, []);
    assert.match(output, /1 flagged image \(400 warnings\)/);
    assert.match(output, /worker report is missing or damaged/);
    assert.doesNotMatch(output, /npx .* --flagged/);
    assert.equal(readFlagged(dir), null);
    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = previous;
  }
});

test("a lint thread's share left by a dead run with this process's PID isn't taken for this run's", async (t) => {
  const dir = project({ images: [], files: { "stale.png": "a", "live.png": "a" } });
  const threads = join(cacheDir(dir), "threads");
  mkdirSync(threads, { recursive: true });
  // ESLint's main process had this PID in a run stopped before this one: its share names another
  // start, or none (0.5.0), and it owes an "incomplete" problem this run mustn't report. Its thread
  // numbers are ones this process won't reach, so the live share below can't write over either.
  for (const [name, start] of [[`${process.pid}-901.json`, { started: 0 }], [`${process.pid}-902.json`, {}]]) {
    const file = join(dir, "stale.png");
    const state = { ...start, flagged: [[file, { original: 20000, compressed: 1000, score: 90, file, files: [join(dir, "src/a.js")] }]], named: [], roots: [], kinds: [], targets: [], owed: { left: "3 images" }, settled: false };
    writeFileSync(join(threads, name), JSON.stringify(state));
  }
  // and one killed while it wrote its share, which its name says is another run's
  const cut = `${process.pid}-903-123.jsonl`;
  writeFileSync(join(threads, cut), '{"started":123,"sequence":0,"run":{');
  // a lint thread of this process flags live.png and leaves its share
  const summary = new URL("../src/summary.js", import.meta.url).href;
  const options = { minSavedBytes: 4096, minSavedPercent: 10, dir: cacheDir(dir), scan: "referenced", exclude: [], publicDirs: [] };
  const thread = new Worker(`import(${JSON.stringify(summary)}).then((summary) => {
    summary.watch(${JSON.stringify(dir)}, ${JSON.stringify(options)}, ${JSON.stringify(join(dir, "src/a.js"))});
    summary.flag(${JSON.stringify(join(dir, "live.png"))}, ${JSON.stringify(join(dir, "src/a.js"))}, { original: 20000, compressed: 1000, score: 90 });
    summary.share(${JSON.stringify(dir)});
  });`, { eval: true });
  await new Promise((done, fail) => thread.on("error", fail).on("exit", done));
  const stderr = await summaryIn(t, dir, []);
  assert.deepEqual(readFlagged(dir), [{ file: join(realpathSync(dir), "live.png") }]);
  assert.doesNotMatch(stderr, /incomplete/);
  // this run's share is taken in, and the dead runs' are dropped unread, by name once they're an hour old
  assert.deepEqual(readdirSync(threads), [cut]);
});

test("the summary offers the page first, for one flagged image too, and says how many score below 80", async (t) => {
  const dir = project({ images: [] });
  const commands = async (flagged) => (await summaryIn(t, dir, [], [], { flagged })).replace(/ --lint-id [a-f0-9]{24}/g, "").split("\n").filter((line) => /^slimdeer: to (see|preview|shrink)/.test(line));
  // several, at their own targets: the page of the list the shrink takes, as short as its command;
  // 79.5 reads 80, and 72 is below it
  assert.deepEqual(await commands([["public/a.png", saving(50000, 79.5)], ["public/b.png", saving(60000, 85)], ["public/c.jpg", saving(10000, 72, 70)]]), [
    "slimdeer: to see the 3 flagged images before and after on one page first (1 below quality 80), run: npx oxlint-plugin-slimdeer --review --flagged",
    "slimdeer: to shrink the 3 flagged images in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer --flagged",
  ]);
  assert.deepEqual(await commands([["public/a.png", saving(50000, 90)], ["public/b.png", saving(60000, 85)]]), [
    "slimdeer: to see the 2 flagged images before and after on one page first, run: npx oxlint-plugin-slimdeer --review --flagged",
    "slimdeer: to shrink the 2 flagged images in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer --flagged",
  ]);
  const lead = async (flagged) => (await commands(flagged))[0];
  assert.equal(await lead([["public/a.png", saving(50000, 76)], ["public/b.png", saving(60000, 79.4)]]), "slimdeer: to see the 2 flagged images before and after on one page first (both below quality 80), run: npx oxlint-plugin-slimdeer --review --flagged");
  assert.equal(await lead([["public/a.png", saving(50000, 76)], ["public/b.png", saving(60000, 64, 60)], ["public/c.png", saving(9000, 70)]]), "slimdeer: to see the 3 flagged images before and after on one page first (all below quality 80), run: npx oxlint-plugin-slimdeer --review --flagged");
  // one image: the page too, which shows exactly what --flagged writes, at its target
  assert.deepEqual(await commands([["public/photo.jpg", saving(50000, 76, 70)]]), [
    "slimdeer: to see the flagged image before and after first (below quality 80), run: npx oxlint-plugin-slimdeer --review --flagged",
    "slimdeer: to shrink the flagged image in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer --flagged",
  ]);
  assert.equal(await lead([["public/hero.png", saving(50000, 87)]]), "slimdeer: to see the flagged image before and after first, run: npx oxlint-plugin-slimdeer --review --flagged");
  // a lossless result is never one to see first, whatever its score
  assert.equal(await lead([["public/heart.png", { ...saving(9000, 70), outcome: "lossless" }]]), "slimdeer: to see the flagged image before and after first, run: npx oxlint-plugin-slimdeer --review --flagged");
});

test("below quality 80, images no warning points at get the page before their shrink too", async (t) => {
  const files = { "public/bg.png": "a".repeat(20000), "public/icon.png": "b".repeat(12000) };
  const dir = project({ images: [], files });
  const commands = async (options) => (await summaryIn(t, dir, Object.keys(files), [], options)).replace(/ --lint-id [a-f0-9]{24}/g, "").split("\n").filter((line) => /^slimdeer: to (see|shrink)/.test(line));
  // at 80 and above, the shrink alone, as a warning there gives it; the biggest saving first
  const icon = { "public/icon.png": { compressed: 6000 } };
  assert.deepEqual(await commands({ measured: icon }), ["slimdeer: to shrink them in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer public/bg.png public/icon.png"]);
  const low = { ...icon, "public/bg.png": { compressed: 5000, score: 76 } };
  assert.deepEqual(await commands({ measured: low }), [
    "slimdeer: to see them before and after on one page first (1 below quality 80), run: npx oxlint-plugin-slimdeer --review public/bg.png public/icon.png",
    "slimdeer: to shrink them in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer public/bg.png public/icon.png",
  ]);
  // after the flagged images' lines, the images with no warning are named so; with the rule's
  // thresholds and cache folder, which the page needs to list them and read what was measured
  const options = { minSavedBytes: 1000, dir: join(dir, ".slimdeer") };
  assert.deepEqual(await commands({ measured: low, options, flagged: [["public/hero.png", saving(50000, 87)]] }), [
    "slimdeer: to see the flagged image before and after first, run: npx oxlint-plugin-slimdeer --review --flagged",
    "slimdeer: to shrink the flagged image in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer --flagged",
    "slimdeer: to see the 2 images with no warning before and after on one page first (1 below quality 80), run: npx oxlint-plugin-slimdeer --review public/bg.png public/icon.png --cache-dir .slimdeer --min-saved-bytes 1000",
    "slimdeer: to shrink them too, run: npx oxlint-plugin-slimdeer public/bg.png public/icon.png",
  ]);
  // one image, below 80
  const one = project({ images: [], files: { "public/bg.png": "a".repeat(20000) } });
  const lines = (await summaryIn(t, one, ["public/bg.png"], [], { measured: low, flagged: [["public/hero.png", saving(50000, 87)]] })).split("\n");
  assert.ok(lines.includes("slimdeer: to see the image with no warning before and after first (below quality 80), run: npx oxlint-plugin-slimdeer --review public/bg.png"), lines.join("\n"));
  assert.ok(lines.includes("slimdeer: to shrink it too, run: npx oxlint-plugin-slimdeer public/bg.png"), lines.join("\n"));
});

test("the line a run that flags nothing ends with gives the rule's thresholds, and how the images were checked", () => {
  const thresholds = { minSavedBytes: 4096, minSavedPercent: 10 };
  assert.equal(noneLine(2, { thresholds }), "none of the 2 images measured could be at least 4 KiB and 10% smaller, so none is flagged");
  assert.equal(noneLine(1, { thresholds }), "the image measured couldn't be at least 4 KiB and 10% smaller, so it isn't flagged");
  // some read from the cache: not all of them measured
  assert.equal(noneLine(3, { measured: false, thresholds }), "none of the 3 images checked could be at least 4 KiB and 10% smaller, so none is flagged");
  assert.equal(noneLine(1, { measured: false, thresholds }), "the image checked couldn't be at least 4 KiB and 10% smaller, so it isn't flagged");
  // the rule's own thresholds: whole KiB as the docs give them, others in kB when that's exact, else
  // in bytes (an image that saves 1220 bytes is 1.2 kB smaller, short of 1240), and a 0 asks nothing
  const at = (minSavedBytes, minSavedPercent) => noneLine(2, { thresholds: { minSavedBytes, minSavedPercent } });
  assert.equal(at(10000, 25), "none of the 2 images measured could be at least 10 kB and 25% smaller, so none is flagged");
  assert.equal(at(1200, 10), "none of the 2 images measured could be at least 1.2 kB and 10% smaller, so none is flagged");
  assert.equal(at(1240, 10), "none of the 2 images measured could be at least 1240 bytes and 10% smaller, so none is flagged");
  assert.equal(at(10400, 10), "none of the 2 images measured could be at least 10400 bytes and 10% smaller, so none is flagged");
  assert.equal(at(1536, 10), "none of the 2 images measured could be at least 1536 bytes and 10% smaller, so none is flagged");
  assert.equal(at(500, 10), "none of the 2 images measured could be at least 500 B and 10% smaller, so none is flagged");
  assert.equal(at(2048, 0), "none of the 2 images measured could be at least 2 KiB smaller, so none is flagged");
  assert.equal(at(0, 12.5), "none of the 2 images measured could be at least 12.5% smaller, so none is flagged");
  assert.equal(at(0, 0), "none of the 2 images measured could be smaller, so none is flagged");
  // an explicit target, which a miss is short of, or projects whose targets differ; the floor, which
  // turns down a saving that looks visibly different; and projects whose thresholds differ
  assert.equal(noneLine(2, { thresholds, targets: [90] }), "none of the 2 images measured could be at least 4 KiB and 10% smaller at target 90, so none is flagged");
  assert.equal(noneLine(2, { thresholds, targets: [undefined, 90] }), "none of the 2 images measured could be at least 4 KiB and 10% smaller at the rule's targets, so none is flagged");
  assert.equal(noneLine(2, { thresholds, turned: true }), "none of the 2 images measured could be at least 4 KiB and 10% smaller without a visible difference, so none is flagged");
  assert.equal(noneLine(3, {}), "none of the 3 images measured could save as much as the rule's options ask, so none is flagged");
});

test("a run that measured images and lists none ends with that line, unless the line would be untrue or was said already", async (t) => {
  const files = { "public/a.png": "a".repeat(9000), "public/b.png": "b".repeat(9000) };
  const dir = project({ images: [], files });
  const [a, b] = Object.keys(files).map((file) => join(dir, file));
  // each saves too little for a warning
  const little = { "public/a.png": { compressed: 8900 }, "public/b.png": { compressed: 8800 } };
  const last = async (prepare, options = {}) => (await summaryIn(t, dir, Object.keys(files), [], { measured: little, prepare, ...options })).trimEnd().split("\n").at(-1);
  assert.equal(await last((s) => s.measured({ computed: 2, declined: 0, files: [a, b] })), "slimdeer: none of the 2 images measured could be at least 4 KiB and 10% smaller, so none is flagged");
  // b.png read from the cache, also when a.png was measured at two targets (two measurements, one image)
  assert.equal(await last((s) => s.measured({ computed: 1, declined: 0, files: [a] })), "slimdeer: none of the 2 images checked could be at least 4 KiB and 10% smaller, so none is flagged");
  assert.equal(await last((s) => [s.measured({ computed: 1, files: [a] }), s.measured({ computed: 1, files: [a] })]), "slimdeer: none of the 2 images checked could be at least 4 KiB and 10% smaller, so none is flagged");
  // a run that only read the cache; one where a batch measured and another failed, or that is
  // incomplete, which say so; and one where a comment keeps a reportable image from its warning
  assert.equal(await last(() => {}), "");
  assert.equal(await last((s) => [s.measured({ computed: 2, declined: 0, files: [a, b] }), s.measured({ stopped: true })]), "");
  assert.equal(await last((s) => [s.measured({ stopped: true }), s.measured({ computed: 2, declined: 0, files: [a, b] })]), "");
  assert.equal(await last((s) => s.measured({ computed: 2, declined: 0, files: [a, b] }), { settled: true }), "");
  assert.equal(await last((s) => [s.measured({ computed: 2, declined: 0, files: [a, b] }), s.keep()]), "");
  // an image the floor turned down: the verdict holds for it too, and when the batch's line turned
  // down every image checked, that line gave it; not when another image came from the cache
  const floored = { ...little, "public/a.png": { compressed: 3000, outcome: "miss", score: 61 } };
  assert.equal(await last((s) => s.measured({ computed: 2, declined: 1, files: [a, b] }), { measured: floored }), "slimdeer: none of the 2 images measured could be at least 4 KiB and 10% smaller without a visible difference, so none is flagged");
  const both = { "public/a.png": floored["public/a.png"], "public/b.png": floored["public/a.png"] };
  assert.equal(await last((s) => s.measured({ computed: 2, declined: 2, files: [a, b] }), { measured: both }), "");
  assert.equal(await last((s) => s.measured({ computed: 1, declined: 1, files: [a] }), { measured: floored }), "slimdeer: none of the 2 images checked could be at least 4 KiB and 10% smaller without a visible difference, so none is flagged");
  // an image named in a project the run doesn't scan counts as linted code saw it, at that project's
  // thresholds and target: other ones are summed up in their own words
  const other = join(dir, "packages/other");
  const logo = join(other, "logo.png");
  const noted = (thresholds, target) => (s) => {
    s.measured({ computed: 3, declined: 0, files: [a, b, logo] });
    s.watch(other, { ...thresholds, dir: cacheDir(other), scan: "referenced", exclude: [], publicDirs: [], target }, join(other, "src/main.js"));
    s.seen(logo, { original: 9000, compressed: 8100, outcome: "hit", score: 90 }, target, thresholds);
    s.seen(join(other, "gone.png"), null, target, thresholds);
  };
  assert.equal(await last(noted({ minSavedBytes: 4096, minSavedPercent: 10 })), "slimdeer: none of the 3 images measured could be at least 4 KiB and 10% smaller, so none is flagged");
  assert.equal(await last(noted({ minSavedBytes: 1000, minSavedPercent: 10 })), "slimdeer: none of the 3 images measured could save as much as the rule's options ask, so none is flagged");
  assert.equal(await last(noted({ minSavedBytes: 4096, minSavedPercent: 10 }, 90)), "slimdeer: none of the 3 images measured could be at least 4 KiB and 10% smaller at the rule's targets, so none is flagged");
});

test("an ESLint lint thread's measuring reaches the main thread, which alone prints the line", async (t) => {
  const dir = project({ images: [], files: { "public/a.png": "a".repeat(9000), "public/b.png": "b".repeat(9000) } });
  const summary = new URL("../src/summary.js", import.meta.url).href;
  const options = { minSavedBytes: 4096, minSavedPercent: 10, dir: cacheDir(dir), scan: "referenced", exclude: [], publicDirs: [] };
  // what the main thread, which linted nothing itself, prints after a thread that linted src/a.js ran
  // `lint` (source text) with the summary's module, a.png's path and b.png's
  const after = async (lint) => {
    const thread = new Worker(`import(${JSON.stringify(summary)}).then((summary) => {
      summary.watch(${JSON.stringify(dir)}, ${JSON.stringify(options)}, ${JSON.stringify(join(dir, "src/a.js"))});
      (${lint})(summary, ${JSON.stringify(join(dir, "public/a.png"))}, ${JSON.stringify(join(dir, "public/b.png"))});
      summary.share(${JSON.stringify(dir)});
    });`, { eval: true });
    await new Promise((done, fail) => thread.on("error", fail).on("exit", done));
    const fresh = await import(`../src/summary.js?run=${++runs}`);
    let stderr = "";
    const print = t.mock.method(process.stderr, "write", (text) => {
      stderr += text;
      return true;
    });
    fresh.summarize(dir);
    print.mock.restore();
    return stderr;
  };
  // it measured a.png, which its file names, at target 90, and saw it saves too little
  const measured = (s, a) => {
    s.measured({ computed: 1, declined: 0, files: [a] });
    s.seen(a, { original: 9000, compressed: 8500, outcome: "hit", score: 90 }, 90, { minSavedBytes: 4096, minSavedPercent: 10 });
  };
  assert.equal(await after(measured), "slimdeer: the image measured couldn't be at least 4 KiB and 10% smaller at target 90, so it isn't flagged\n");
  // the floor turned down a.png, and b.png came from the cache
  const floored = (s, a, b) => {
    s.measured({ computed: 1, declined: 1, files: [a] });
    s.seen(a, { original: 9000, compressed: 3000, outcome: "miss", score: 61 }, undefined, { minSavedBytes: 4096, minSavedPercent: 10 });
    s.seen(b, { original: 9000, compressed: 8500, outcome: "hit", score: 90 }, undefined, { minSavedBytes: 4096, minSavedPercent: 10 });
  };
  assert.equal(await after(floored), "slimdeer: none of the 2 images checked could be at least 4 KiB and 10% smaller without a visible difference, so none is flagged\n");
  // a comment kept a reportable image from its warning
  const kept = (s, a) => {
    s.measured({ computed: 1, declined: 0, files: [a] });
    s.seen(a, { original: 9000, compressed: 8500, outcome: "hit", score: 90 }, undefined, { minSavedBytes: 4096, minSavedPercent: 10 });
    s.keep();
  };
  assert.equal(await after(kept), "");
});

test("the linter's format is read however its command line spells it", () => {
  for (const args of [["-f", "json"], ["--format", "json"], ["--format=json"], ["-fjson"], ["-f=json"]]) {
    assert.equal(format(["node", "oxlint", ...args, "src"]), "json", args.join(" "));
  }
  assert.equal(format(["node", "oxlint", "--fix", "src"]), undefined);
});

test("table columns line up after wide (CJK) and decomposed (NFD) file names", async (t) => {
  const dir = project({ images: [] });
  const names = ["public/首页横幅.png", "public/hero.png", "public/cafe\u0301.png", "public/\u1107\u1162\u1102\u1165.png"];
  const stderr = await summaryIn(t, dir, [], [], { flagged: names.map((name) => [name, saving(9000, 90)]) });
  // the terminal column the arrow is drawn at: a CJK or Hangul character takes two, and an accent (or
  // the vowel of a Hangul syllable) composed with its letter none
  const column = (line) => [...line.slice(0, line.indexOf("→")).normalize("NFC")].reduce((n, char) => n + (/[\u4e00-\u9fff\uac00-\ud7a3]/.test(char) ? 2 : 1), 0);
  const rows = stderr.split("\n").filter((line) => line.startsWith("  ") && line.includes("→"));
  assert.equal(rows.length, 4, stderr);
  assert.equal(new Set(rows.map(column)).size, 1, stderr);
});

test("a file name's control characters can't restyle the terminal or break a row", async (t) => {
  const dir = project({ images: [] });
  const names = ["public/\x1b[31mred\x1b[0m.png", "public/\x1b]52;c;aGk=\x07clip.png", "public/new\nline.png", "public/plain.png"];
  const stderr = await summaryIn(t, dir, [], [], { flagged: names.map((name) => [name, saving(9000, 90)]) });
  assert.doesNotMatch(stderr.replaceAll("\n", ""), /\p{Cc}/u);
  const rows = stderr.split("\n").filter((line) => line.startsWith("  ") && line.includes("→"));
  assert.equal(rows.length, 4, stderr);
  assert.equal(new Set(rows.map((line) => line.indexOf("→"))).size, 1, stderr);
});

test("in GitHub Actions, the job summary gets the summary in Markdown, after what's there", async (t) => {
  const dir = project({ images: [], files: { "public/bg.png": "a".repeat(10000), "src/site.css": ".hero { background: url(/bg.png); }\n" } });
  const file = join(dir, "summary.md");
  writeFileSync(file, "an earlier step's summary\n");
  inActions(t, file);
  const stderr = await summaryIn(t, dir, ["public/bg.png"], [], { flagged: [["public/hero.png", { original: 509372, compressed: 150714, score: 87 }], ["public/photo.jpg", { original: 235315, compressed: 85000, score: 76 }]] });
  assert.match(stderr, /^slimdeer: also 1 image with no warning could be 9\.0 kB smaller \(named only where this run can't warn, or nowhere\):$/m);
  assert.equal(readFileSync(file, "utf8").replace(/ --lint-id [a-f0-9]{24}/g, ""), `an earlier step's summary

### slimdeer

2 flagged images could be 509 kB smaller in all (745 kB → 236 kB, 68% smaller):

| Image | Now | After | Saves | Quality |
| --- | ---: | ---: | ---: | ---: |
| \`public/hero.png\` | 509 kB | 151 kB | 359 kB | 87 |
| \`public/photo.jpg\` | 235 kB | 85 kB | 150 kB | 76 |

Also 1 image with no warning could be 9.0 kB smaller (named only where this run can't warn, or nowhere):

| Image | Now | After | Saves | Quality | Where |
| --- | ---: | ---: | ---: | ---: | --- |
| \`public/bg.png\` | 10 kB | 1.0 kB | 9.0 kB | 90 | used in \`src/site.css\` |

Quality is SSIMULACRA2, out of 100: 90+ looks identical, 80+ the same side by side, 70+ close, with differences you might spot side by side, below 70 visibly different.

To see the 2 flagged images before and after on one page first (1 below quality 80), lint in the folder CI linted, then run:

\`\`\`
npx oxlint-plugin-slimdeer --review --flagged
\`\`\`

To shrink the 2 flagged images in place (lossy, so commit first), lint in the folder CI linted, then run:

\`\`\`
npx oxlint-plugin-slimdeer --flagged
\`\`\`
`);
});

test("the job summary lists every row up to 200, keeps odd names in their cells, and names the package folder", async (t) => {
  const dir = project({ images: [], files: { "packages/web/package.json": "{}" } });
  const web = join(dir, "packages/web");
  const file = join(dir, "summary.md");
  // the checkout as the runner names it, through a link (as macOS's /var is)
  const checkout = join(project({ images: [] }), "checkout");
  symlinkSync(dir, checkout, "junction");
  inActions(t, file, checkout);
  const many = Array.from({ length: 201 }, (_, i) => [`public/${String(i).padStart(3, "0")}.png`, saving(5000 + i, 90)]);
  const odd = [["public/a|b.png", saving(90000, 90)], ["public/`tick`.png", saving(80000, 90)], [" lead.png", saving(70000, 90)]];
  await summaryIn(t, web, [], [], { flagged: [...odd, ...many] });
  const markdown = readFileSync(file, "utf8");
  assert.match(markdown, /^### slimdeer in `packages\/web`$/m);
  // the commands run there, as the heading alone is a long table away from them, and both read the
  // list a lint leaves
  assert.match(markdown, /^To see the 204 flagged images before and after on one page first, lint in `packages\/web`, then run:$/m);
  assert.match(markdown, /^To shrink the 204 flagged images in place \(lossy, so commit first\), lint in `packages\/web`, then run:$/m);
  // a | would end the cell, and a backtick the code, so the fence is longer; Markdown trims one space off each end
  assert.match(markdown, /^\| `public\/a\\\|b\.png` \| /m);
  assert.match(markdown, /^\| ``public\/`tick`\.png`` \| /m);
  assert.match(markdown, /^\| `  lead\.png ` \| /m);
  assert.equal(markdown.split("\n").filter((line) => line.startsWith("| `")).length, 200);
  assert.match(markdown, /^…and 4 more images, 20 kB in all\.$/m);
});

test("with one flagged image, the summary and the job summary give the page, which names no path, on any runner", async (t) => {
  const dir = project({ images: [] });
  const file = join(dir, "summary.md");
  inActions(t, file);
  // on Windows, a name with a space would need this machine's node and slimdeer.js in PowerShell,
  // which the reader's machine doesn't have: the page's command names no path, so it needs neither
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  t.after(() => Object.defineProperty(process, "platform", platform));
  const stderr = await summaryIn(t, dir, [], [], { flagged: [["assets/my logo.png", saving(60000, 76)]] });
  assert.match(stderr, /^slimdeer: to see the flagged image before and after first \(below quality 80\), run: npx oxlint-plugin-slimdeer --review --flagged --lint-id [a-f0-9]{24}$/m);
  assert.doesNotMatch(stderr, /PowerShell| -o /);
  // it reads the list a lint leaves, as --flagged does: lint first, there
  assert.match(readFileSync(file, "utf8"), /^To see the flagged image before and after first \(below quality 80\), lint in the folder CI linted, then run:\n\n```\nnpx oxlint-plugin-slimdeer --review --flagged --lint-id [a-f0-9]{24}\n```$/m);
  // several: the same page
  const several = await summaryIn(t, dir, [], [], { flagged: [["assets/my logo.png", saving(60000, 76)], ["assets/icon.png", saving(20000, 90)]] });
  assert.match(several, /^slimdeer: to see the 2 flagged images before and after on one page first \(1 below quality 80\), run: npx oxlint-plugin-slimdeer --review --flagged --lint-id [a-f0-9]{24}$/m);
});

test("the job summary is left alone with --quiet, with nothing to say, past GitHub's limit, or when it can't be written", async (t) => {
  const dir = project({ images: [] });
  const file = join(dir, "summary.md");
  inActions(t, file);
  const flagged = [["public/hero.png", saving(50000, 90)]];
  process.argv.push("--quiet");
  try {
    await summaryIn(t, dir, [], [], { flagged });
  } finally {
    process.argv.pop();
  }
  await summaryIn(t, dir, []);
  assert.equal(existsSync(file), false);
  // GitHub drops a step's whole summary past 1 MiB
  const full = "x".repeat(1024 * 1024 - 100);
  writeFileSync(file, full);
  await summaryIn(t, dir, [], [], { flagged });
  assert.equal(readFileSync(file, "utf8"), full);
  // a folder where the file should be: the table on stderr still tells, and the lint doesn't fail
  inActions(t, dir);
  assert.match(await summaryIn(t, dir, [], [], { flagged }), /^slimdeer: 1 flagged image could be 50 kB smaller in all/m);
});

test("the job summary says when the lint is incomplete, and names no folder outside the checkout", async (t) => {
  const dir = project({ images: [] });
  const file = join(dir, "summary.md");
  // the checkout is another folder, as when a step lints outside it
  inActions(t, file, project({ images: [] }));
  await summaryIn(t, dir, [], [], { flagged: [["public/hero.png", saving(50000, 90)]], settled: true });
  const markdown = readFileSync(file, "utf8");
  assert.match(markdown, /^### slimdeer$/m);
  assert.match(markdown, /^This lint is incomplete: slimdeer stopped measuring before it had measured every image, so these totals leave some out\. Run it again to carry on, and keep the cache between CI runs \(`settings\.slimdeer\.cacheDir`\)\.$/m);
  // right below the heading, before the table it qualifies
  assert.ok(markdown.indexOf("This lint is incomplete") < markdown.indexOf("| Image |"), markdown);
});

test("oxlint in GitHub Actions writes the job summary", (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"], files: { "src/app.js": 'import ball from "./assets/crystal-ball.png";\n' }, options: { measure: "never", scan: "referenced" } });
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 11000, outcome: "hit", score: 87 });
  const file = join(dir, "summary.md");
  inActions(t, file);
  oxlintSummary(dir);
  assert.match(readFileSync(file, "utf8"), /^\| `src\/assets\/crystal-ball\.png` \| 35 kB \| 11 kB \| 24 kB \| 87 \|$/m);
});

test("lossless results read 'lossless' in the summary and job summary, and backticks in a file name don't break its cell", async (t) => {
  const dir = project({ images: ["src/assets/crystal-ball.png"], files: { "src/app.js": 'import ball from "./assets/crystal-ball.png";\n' }, options: { measure: "never", scan: "referenced" } });
  const bytes = readFileSync(join(dir, "src/assets/crystal-ball.png"));
  write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: 11000, outcome: "lossless", score: 100 });
  const file = join(dir, "summary.md");
  inActions(t, file);
  const stderr = oxlintSummary(dir);
  assert.match(stderr, /^  src\/assets\/crystal-ball\.png .* lossless$/m);
  assert.match(readFileSync(file, "utf8"), /^\| `src\/assets\/crystal-ball\.png` \| 35 kB \| 11 kB \| 24 kB \| lossless \|$/m);

  // a file name with triple backticks gets a four-backtick span in its cell; no command names it, and a
  // lossless result is never one to see first
  const fenced = join(dir, "fenced.md");
  inActions(t, fenced);
  await summaryIn(t, dir, [], [], { flagged: [["public/a```b.png", { ...saving(9000, 100), outcome: "exact" }]] });
  const markdown = readFileSync(fenced, "utf8");
  assert.match(markdown, /^\| ````public\/a```b\.png```` \| 100 kB \| 91 kB \| 9\.0 kB \| lossless \|$/m);
  assert.match(markdown, /^To see the flagged image before and after first, lint in the folder CI linted, then run:$/m);
});
