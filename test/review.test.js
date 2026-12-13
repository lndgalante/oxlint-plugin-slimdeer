// --review: the previews, the page that compares them with the originals, and what the command says.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, win32 } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import { cacheDir, key, read, write } from "../src/cache.js";
import { flaggedList } from "../src/flagged.js";
import { measureAll } from "../src/measure.js";
import { opener } from "../src/review.js";
import { quote, shrinkCommand } from "../src/text.js";
import { fade, flatJpeg, oxlintSummary, plugin, slimdeer, project, visibleCommand } from "./helpers.js";

// a name with what a shell, HTML and a URL each read specially; Windows refuses " < > ? in names
const ODD = process.platform === "win32" ? "public/odd dir/it's a & c #1 50% [x].png" : `public/odd dir/it's "a" <b> & c #1 50%?.png`;
const BALL = "src/assets/crystal-ball.png";
const PHOTO = "public/photo.jpg";
const IMAGES = [BALL, PHOTO, ODD];

// One project for the tests that measure: the odd name is a copy of the crystal ball, so it shares
// its measurement, its preview and its card (as its first path: "public/" sorts before "src/").
const dir = project({ images: [BALL, PHOTO] });
mkdirSync(join(dir, "public/odd dir"));
copyFileSync(join(dir, BALL), join(dir, ODD));
const folder = join(cacheDir(dir), "review");

const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const unescape = (text) => text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

/** The parts of a page: its data, its script, and per card its paths, both images' URLs and its zoom. */
function parse(html) {
  const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const cards = [...html.matchAll(/<article class="image[^"]*" id="image-\d+"[\s\S]*?<\/article>/g)].map(([block]) => ({
    path: unescape(/<h2 class="path" id="path-\d+">(.*?)<\/h2>/.exec(block)[1]),
    also: [...(/<p class="also">(.*?)<\/p>/.exec(block)?.[1] ?? "").matchAll(/<code>(.*?)<\/code>/g)].map(([, path]) => unescape(path)),
    before: unescape(/<img class="before" src="(.*?)"/.exec(block)[1]),
    after: unescape(/<img class="after" src="(.*?)"/.exec(block)[1]),
    zoom: /name="zoom-\d+" value="(\d+)" checked/.exec(block)[1],
    zooms: [...block.matchAll(/name="zoom-\d+" value="\d+"(?: checked)?><span>(.*?)<\/span>/g)].map(([, label]) => label),
    figure: /<figure class="(.*?)">/.exec(block)[1],
  }));
  return { data, script, cards };
}

/** The page's script run without a browser: its pure functions. */
function run(script) {
  const context = vm.createContext({});
  vm.runInContext(script, context);
  return context;
}

/** A value made in the page's script, as a plain one of this realm, to compare. */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** The page's text with its no-break spaces (between a size's number and unit) as plain ones. */
const spaced = (text) => text.replaceAll("\u00A0", " ");

/** A URL from the page, as the file it names. */
const resolveFrom = (url) => realpathSync(fileURLToPath(new URL(url, pathToFileURL(`${folder}/`))));

test("review writes each preview and a page into the project's cache, and changes no image", (t) => {
  const before = IMAGES.map((image) => sha(join(dir, image)));
  const review = slimdeer(dir, "--review");
  assert.equal(review.status, 0, review.stderr);
  const index = join(realpathSync(dir), "node_modules/.cache/slimdeer/review/index.html");
  assert.deepEqual(review.stdout.split("\n"), [
    "slimdeer: 3 images could be 199 kB smaller (306 kB → 108 kB, 65% smaller). Images unchanged.",
    `slimdeer: the page that compares each one before and after: ${pathToFileURL(index).href}`,
    "slimdeer: open it in a browser, untick any image to keep as it is, and run the command it gives.",
    "",
  ]);
  // measuring wrote each preview in one pass, so no second compression pass ran
  assert.match(review.stderr, /^slimdeer: measuring 2 images not in the cache yet\.\.\.$/m);
  assert.doesNotMatch(review.stderr, /writing .*preview/);
  assert.deepEqual(IMAGES.map((image) => sha(join(dir, image))), before);
  // the page, two previews, and what keeps them out of a repository
  assert.equal(readdirSync(folder).length, 4);
  assert.match(readFileSync(join(folder, ".gitignore"), "utf8"), /^\*$/m);

  const html = readFileSync(index, "utf8");
  const { data, script, cards } = parse(html);
  // biggest saving first: the photo, then the crystal ball under its first path, with its copy
  assert.deepEqual(cards.map(({ path, also }) => [path, also]), [[PHOTO, []], [ODD, [BALL]]]);
  assert.match(html, /> Shrink all 2<\/label>/);
  for (const { path, before, after } of cards) {
    // relative URLs, which reach the original and the preview from the page's folder
    assert.doesNotMatch(before, /^[a-z]+:/);
    assert.equal(resolveFrom(before), realpathSync(join(dir, path)));
    assert.equal(resolveFrom(after), realpathSync(join(folder, after)));
  }
  // each preview is what the command writes with -o, byte for byte
  const out = mkdtempSync(join(tmpdir(), "slimdeer-preview-"));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  for (const [i, [image, shown]] of [[BALL, ODD], [PHOTO, PHOTO]].entries()) {
    const preview = join(out, `${i}${image.slice(-4)}`);
    assert.equal(slimdeer(dir, image, "-o", preview).status, 0);
    assert.deepEqual(readFileSync(join(folder, cards.find(({ path }) => path === shown).after)), readFileSync(preview));
  }

  // the odd name: escaped in the HTML, percent-encoded in its URL, quoted in the command
  if (process.platform !== "win32") {
    // nowhere as it is, so it adds no markup and ends no script
    assert.ok(!html.includes(basename(ODD)), "the name appears unescaped");
    assert.ok(html.includes("it&#39;s &#34;a&#34; &#60;b&#62; &#38; c #1 50%?.png"));
    assert.ok(/<script type="application\/json" id="data">[^<]*<\/script>/.test(html));
  }
  const odd = cards.find(({ path }) => path === ODD);
  assert.ok(odd.before.endsWith(ODD.split("/").map(encodeURIComponent).join("/")), odd.before);
  assert.match(odd.before, /^(?:[^%\s#?"<>]|%[0-9A-F]{2})+$/);
  // every copy in the command, its card ticking them together
  assert.deepEqual(plain(data.images.map(({ args, count }) => [args, count])), [[[quote(PHOTO)], 1], [[quote(ODD), quote(BALL)], 2]]);
  const { commands, tally } = run(script);
  assert.equal(visibleCommand(commands(data, [true, true]).lines[0]), shrinkCommand([PHOTO, ODD, BALL]).text);
  assert.equal(visibleCommand(commands(data, [false, true]).lines[0]), shrinkCommand([ODD, BALL]).text);
  assert.equal(spaced(tally(data, [true, false])), "1 of 3 images ticked: could save 150 kB (235 kB → 85 kB, 64% smaller)");
  // nothing but the page's own folder and file URLs: no network
  assert.doesNotMatch(html, /(?:src|href)="(?:https?:)?\/\//);
});

test("cold review writes previews only for images that clear both savings thresholds", async () => {
  const diagram = "src/assets/diagram.png";
  const images = [BALL, PHOTO, diagram];
  const cwd = project({ images });
  const previewDir = join(cacheDir(cwd), "review");
  mkdirSync(previewDir, { recursive: true });

  // The ball saves too few bytes, the photo too small a percentage.
  const result = await measureAll(images, { cwd, previewDir, minSavedBytes: 30_000, minSavedPercent: 65 });
  assert.deepEqual(result.errors, []);
  assert.equal(result.counts.measured, 3);
  assert.deepEqual(result.rows.map(({ path }) => path), [diagram]);
  assert.deepEqual(readdirSync(previewDir), [`${key(readFileSync(join(cwd, diagram)))}.png`]);

  const warm = await measureAll(images, { cwd });
  assert.equal(warm.counts.cached, 3);
  assert.deepEqual(warm.rows.map(({ path }) => path), images);
});

test("a second review reuses the previews still wanted, writes the ones that went wrong, and removes the rest of what reviews wrote", () => {
  const { cards } = parse(readFileSync(join(folder, "index.html"), "utf8"));
  const ball = join(folder, cards.find(({ path }) => path === ODD).after);
  const photo = join(folder, cards.find(({ path }) => path === PHOTO).after);
  const good = { ball: readFileSync(ball), photo: readFileSync(photo) };
  // one cut short, one of the right size that isn't slimdeer's
  writeFileSync(photo, good.photo.subarray(0, 100));
  writeFileSync(ball, Buffer.alloc(good.ball.length));
  // an earlier review's: a preview no card wants, what a killed run left, the before the served page kept
  const stale = ["0".repeat(64), "1".repeat(64)].map((k) => `${k}.png`);
  writeFileSync(join(folder, stale[0]), "old");
  writeFileSync(join(folder, `.${stale[1]}.123.k3j4.tmp`), "left by a killed run");
  writeFileSync(join(folder, "index.html.123.tmp"), "left by a killed run");
  writeFileSync(join(folder, `before-${stale[1]}`), "kept by --serve");
  // anything else is someone's, even here
  writeFileSync(join(folder, "notes.png"), "mine");
  mkdirSync(join(folder, "f".repeat(64) + ".png"));

  const again = slimdeer(dir, "--review");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stderr, /^slimdeer: writing 2 previews\.\.\.$/m);
  assert.doesNotMatch(again.stderr, /measuring/);
  assert.deepEqual(readFileSync(photo), good.photo);
  assert.deepEqual(readFileSync(ball), good.ball);
  assert.deepEqual(readdirSync(folder).sort(), [".gitignore", basename(ball), basename(photo), "index.html", "notes.png", `${"f".repeat(64)}.png`].sort());
  rmSync(join(folder, "notes.png"));
  rmSync(join(folder, `${"f".repeat(64)}.png`), { recursive: true });

  // left out now: its preview goes, the other is kept as it is, and nothing is compressed
  const kept = statSync(ball).mtimeMs;
  const fewer = slimdeer(dir, "--review", "--exclude", PHOTO);
  assert.equal(fewer.status, 0, fewer.stderr);
  assert.equal(fewer.stderr, "");
  assert.match(fewer.stdout, /^slimdeer: 2 images could be /);
  assert.match(fewer.stdout, /^slimdeer: the page that compares it before and after: /m);
  assert.match(fewer.stdout, /^slimdeer: open it in a browser, and if the after looks right, run the command it gives\.$/m);
  assert.equal(existsSync(photo), false);
  assert.equal(statSync(ball).mtimeMs, kept);
  assert.equal(parse(readFileSync(join(folder, "index.html"), "utf8")).cards.length, 1);
});

test("a copied command checks every selected path and preview before any writes, including members of a duplicate card", () => {
  const dir = project({ images: [BALL] });
  const folder = join(cacheDir(dir), "review");
  const original = readFileSync(join(dir, BALL));
  for (const path of ["a.png", "b.png", "other.png"]) writeFileSync(join(dir, path), original);
  const review = slimdeer(dir, "--review", "a.png", "b.png");
  assert.equal(review.status, 0, review.stderr);
  const { data, script, cards } = parse(readFileSync(join(folder, "index.html"), "utf8"));
  const command = run(script).commands(data, [true]).lines[0];
  assert.equal(visibleCommand(command), "npx oxlint-plugin-slimdeer a.png b.png");
  const args = command.split(" ").slice(2);
  const refuse = (...values) => {
    const result = slimdeer(dir, ...values);
    assert.equal(result.status, 2, result.stderr);
    assert.match(result.stderr, /changed since review/);
    assert.deepEqual(readFileSync(join(dir, "a.png")), original);
  };
  refuse(...args.slice(0, -1));
  refuse(...args.slice(0, -1), "other.png");
  refuse(...args, "--target", "80");
  refuse(...args, "--format", "webp");
  const changed = Buffer.from(original);
  changed[changed.length - 1] ^= 1;
  writeFileSync(join(dir, "b.png"), changed);
  refuse(...args);
  assert.deepEqual(readFileSync(join(dir, "b.png")), changed);
  writeFileSync(join(dir, "b.png"), original);
  const preview = join(folder, cards[0].after);
  const expected = readFileSync(preview);
  writeFileSync(preview, Buffer.alloc(expected.length));
  refuse(...args);
  rmSync(preview);
  refuse(...args);
  writeFileSync(preview, expected);
  const accepted = slimdeer(dir, ...args);
  assert.equal(accepted.status, 0, accepted.stderr);
  for (const path of ["a.png", "b.png"]) assert.deepEqual(readFileSync(join(dir, path)), expected);
  assert.deepEqual(readFileSync(join(dir, "other.png")), original);
});

test("a long list's page gives several commands, and the terminal says so", () => {
  // one picture under 121 long names: one card, measured once, whose command the page splits
  const long = project({ images: [BALL] });
  for (let i = 0; i < 120; i++) {
    const copy = join(long, `public/a-rather-long-folder-for-the-assets/copy-${i}`);
    mkdirSync(copy, { recursive: true });
    copyFileSync(join(long, BALL), join(copy, "crystal-ball-with-a-long-name.png"));
  }
  const review = slimdeer(long, "--review");
  assert.equal(review.status, 0, review.stderr);
  assert.match(readFileSync(join(cacheDir(long), "review/index.html"), "utf8"), /<span id="say">[^<]*, run these \d+ commands/);
  const { data, script } = parse(readFileSync(join(cacheDir(long), "review/index.html"), "utf8"));
  const lines = run(script).commands(data, [true]).lines;
  assert.equal(lines.flatMap((line) => visibleCommand(line).split(" ").slice(2)).length, 121);
  for (const line of lines) {
    assert.ok(line.length <= data.limit);
    const [, , flag, ids, ...paths] = line.split(" ");
    assert.equal(flag, "--reviewed");
    assert.equal(ids.split(".").length, paths.length);
  }
  assert.match(review.stdout, /^slimdeer: open it in a browser, and if the after looks right, run the commands it gives\.$/m);
});

test("an image that can't be checked makes the review exit 2, and the page still shows the others and lists it", () => {
  writeFileSync(join(dir, "public/fixture.png"), "not an image");
  try {
    const review = slimdeer(dir, "--review", "--exclude", PHOTO);
    assert.equal(review.status, 2);
    assert.equal(review.stderr, "public/fixture.png: not a PNG or JPEG\n");
    // the terminal names what the page leaves out, as --check would, right after the totals, with
    // the review that leaves it out
    const lines = review.stdout.split("\n");
    assert.match(lines[0], /^slimdeer: 2 images could be /);
    assert.equal(lines[1], "slimdeer: 1 file named like an image isn't a PNG or JPEG; if that's expected (a test fixture, say), to leave it out, run: npx oxlint-plugin-slimdeer --review --exclude public/photo.jpg --exclude public/fixture.png");
    assert.match(lines[2], /^slimdeer: the page that compares it before and after: file:/);
    const html = readFileSync(join(folder, "index.html"), "utf8");
    assert.equal(parse(html).cards.length, 1);
    assert.ok(html.includes("<details class=\"unlisted\"><summary>1 image or folder couldn&#39;t be checked or previewed.</summary>\n<ul><li><code>public/fixture.png</code>: not a PNG or JPEG</li></ul>"));
  } finally {
    rmSync(join(dir, "public/fixture.png"));
  }
});

test("an image a known bug of the engine keeps from being measured is named with its report and the way out, on the page too, and fails nothing", () => {
  const known = project({ images: [BALL], files: { "public/flat.jpg": flatJpeg(), "public/fade.png": fade() } });
  const report = (bug) => `(a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/${bug})`;
  const flat = `public/flat.jpg: slimdeer 0.3.1 can't measure a flat-color JPEG ${report(10)}. To stop seeing this, add --exclude public/flat.jpg`;
  const fading = (target, out) => `public/fade.png: slimdeer 0.3.1 fails on this PNG's fade to transparent at ${target} ${report(9)}; at the automatic target it is measured. To stop seeing this, ${out}`;
  const review = slimdeer(known, "--review", "--target", "85");
  assert.equal(review.status, 0, review.stderr);
  // in the walk's order
  assert.deepEqual(review.stderr.split("\n").filter((line) => !line.startsWith("slimdeer: ")), [fading("--target 85", "add --exclude public/fade.png"), flat, ""]);
  assert.match(review.stdout, /^slimdeer: 1 image could be /);
  const html = readFileSync(join(cacheDir(known), "review", "index.html"), "utf8");
  assert.equal(parse(html).cards.length, 1);
  const item = (line) => line.replace(/^([^:]+): /, "<li><code>$1</code>: ").replace(/'/g, "&#39;");
  assert.ok(html.includes(`<details class="unlisted"><summary>2 images aren&#39;t here, for a known bug of slimdeer&#39;s engine.</summary>\n<ul>${item(fading("--target 85", "add --exclude public/fade.png"))}</li>${item(flat)}</li></ul>`), html);
  // with nothing else to show, no page, as --check says it, and still no error
  const alone = slimdeer(known, "--review", "public/flat.jpg", "public/fade.png", "--target", "85");
  assert.equal(alone.status, 0, alone.stderr);
  assert.equal(alone.stderr, `${flat}\n${fading("--target 85", "add --exclude public/fade.png")}\n`);
  assert.ok(alone.stdout.endsWith(`slimdeer: no images exceed the savings thresholds. Images unchanged.\n${NO_PAGE}`), alone.stdout);
});

test("--review --flagged at a --target the lint's images fail at names the target as the cause, not the rule's exclude", () => {
  // a lint at 50 measures the fade and flags it; at 85, the review meets the known bug (known.js)
  const files = { "src/A.jsx": 'export const fade = "./assets/fade.png";\nexport const ball = "./assets/crystal-ball.png";\n', "src/assets/fade.png": fade() };
  const linted = project({ images: [BALL], files, options: { target: 50 } });
  assert.match(oxlintSummary(linted, "src"), /^slimdeer: 2 flagged images could be /m);
  const line = "src/assets/fade.png: slimdeer 0.3.1 fails on this PNG's fade to transparent at --target 85 (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/9); without --target, --review --flagged reviews it at the target the lint flagged it at";
  const typed = slimdeer(linted, "--review", "--flagged", "--target", "85");
  assert.equal(typed.status, 0, typed.stderr);
  assert.ok(typed.stderr.split("\n").includes(line), typed.stderr);
  // the rule's exclude would take off the lint an image it flags
  assert.doesNotMatch(typed.stderr, /"exclude"|--exclude/);
  const html = readFileSync(join(cacheDir(linted), "review", "index.html"), "utf8");
  assert.equal(parse(html).cards.length, 1);
  assert.ok(html.includes(`<summary>1 image isn&#39;t here, for a known bug of slimdeer&#39;s engine.</summary>\n<ul><li><code>src/assets/fade.png</code>: ${line.slice("src/assets/fade.png: ".length).replace(/'/g, "&#39;")}</li></ul>`), html);
  // at the lint's own target, as it says, the image is on the page
  const own = slimdeer(linted, "--review", "--flagged");
  assert.equal(own.status, 0, own.stderr);
  assert.doesNotMatch(own.stderr, /known bug/);
  assert.equal(parse(readFileSync(join(cacheDir(linted), "review", "index.html"), "utf8")).cards.length, 2);
});

test("an error that running it again may clear names the run to repeat", () => {
  const stale = project({ images: [PHOTO] });
  const bytes = readFileSync(join(stale, PHOTO));
  // an entry no measurement writes
  write(cacheDir(stale), key(bytes), { original: bytes.length, compressed: -1, outcome: "hit", score: 80 });
  const said = (run) => `public/photo.jpg: invalid measurement in node_modules/.cache/slimdeer; remove that cache entry and run ${run} again\n`;
  assert.equal(slimdeer(stale, "--check").stderr, said("--check"));
  assert.equal(slimdeer(stale, "--review").stderr, said("--review"));
  // the lint's list again, not the whole folder
  mkdirSync(cacheDir(stale), { recursive: true });
  writeFileSync(flaggedList(stale), JSON.stringify({ cwd: realpathSync.native(stale), images: [{ file: PHOTO }] }));
  assert.equal(slimdeer(stale, "--review", "--flagged").stderr, said("--review --flagged"));
});

// what a review adds to --check's words when it shows nothing, as a tab may still show an old page
const NO_PAGE = "slimdeer: no image to compare, so no page was written.\n";

test("with nothing to review, review says what --check says and that it wrote no page, leaves no page and no job summary, and exits 0", () => {
  const small = project({ images: ["src/assets/heart.png"] });
  const old = join(cacheDir(small), "review");
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, "index.html"), "a page from an earlier run");
  const review = slimdeer(small, "--review");
  assert.equal(review.status, 0, review.stderr);
  assert.equal(review.stdout, `${slimdeer(small, "--check").stdout}${NO_PAGE}`);
  assert.match(review.stdout, /^slimdeer: no images exceed the savings thresholds\. Images unchanged\.$/m);
  assert.equal(existsSync(old), false);

  // in GitHub Actions --check would write a job summary for the file that isn't an image; a review doesn't
  writeFileSync(join(small, "bad.png"), "not an image");
  const summary = join(small, "summary.md");
  const env = { ...process.env, GITHUB_STEP_SUMMARY: summary };
  const command = (...args) => spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), ...args], { cwd: small, env, encoding: "utf8" });
  const failed = command("--review");
  assert.equal(failed.status, 2);
  assert.ok(failed.stdout.endsWith(`slimdeer: check incomplete. Images unchanged.\n${NO_PAGE}`), failed.stdout);
  assert.equal(existsSync(summary), false);
  assert.equal(command("--check").status, 2);
  assert.match(readFileSync(summary, "utf8"), /### slimdeer --check/);
});

// chmod keeps neither Windows nor root out
test("with nothing measured, as a cache folder can't be written, review says why once", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const locked = project({ images: [BALL] });
  const modules = join(locked, "node_modules");
  mkdirSync(modules);
  chmodSync(modules, 0o555);
  t.after(() => chmodSync(modules, 0o755));
  const review = slimdeer(locked, "--review");
  assert.equal(review.status, 2);
  assert.equal(review.stderr.match(/^slimdeer: measuring failed: .*$/gm).length, 1, review.stderr);
  assert.equal(review.stderr.match(/^src\/assets\/crystal-ball\.png: not measured \(see above\)$/gm).length, 1, review.stderr);
  assert.match(review.stdout, /^slimdeer: check incomplete\. Images unchanged\.$/m);
});

test("a preview of another size than measured is reported and left off the page, which shows the others", () => {
  const odd = project({ images: [] });
  const bytes = Buffer.concat([readFileSync(join(plugin, "example/src/assets/crystal-ball.png")), Buffer.alloc(7)]);
  writeFileSync(join(odd, "ball.png"), bytes);
  // a measurement that no preview of these bytes matches
  write(cacheDir(odd), key(bytes), { original: bytes.length, compressed: 20000, outcome: "hit", score: 90 });
  const report = /^ball\.png: its preview is \d+ bytes, but measuring said 20000; please report this at https:\/\/github\.com\/lndgalante\/oxlint-plugin-slimdeer\/issues$/m;
  const alone = slimdeer(odd, "--review");
  assert.equal(alone.status, 2);
  assert.match(alone.stderr, report);
  assert.equal(alone.stdout, "slimdeer: review incomplete: no preview could be written. Images unchanged.\n");
  assert.deepEqual(readdirSync(join(cacheDir(odd), "review")), [".gitignore"]);
  // on a terminal, the report starts a line of its own, not the end of the count's
  const tty = spawnSync(process.execPath, ["--import", "data:text/javascript,process.stderr.isTTY=true", join(plugin, "bin/slimdeer.js"), "--review"], { cwd: odd, encoding: "utf8" });
  assert.equal(tty.status, 2, tty.stderr);
  assert.ok(tty.stderr.includes("\r\x1b[Kball.png: its preview is"), JSON.stringify(tty.stderr));

  // with the photo, measured already in the shared project: a page for it alone, and still exit 2
  const photo = readFileSync(join(dir, PHOTO));
  writeFileSync(join(odd, "photo.jpg"), photo);
  write(cacheDir(odd), key(photo), read(cacheDir(dir), key(photo)));
  const review = slimdeer(odd, "--review");
  assert.equal(review.status, 2);
  assert.match(review.stderr, report);
  assert.match(review.stdout, /^slimdeer: 1 image could be 150 kB smaller /);
  const { cards } = parse(readFileSync(join(cacheDir(odd), "review/index.html"), "utf8"));
  assert.deepEqual(cards.map(({ path }) => path), ["photo.jpg"]);
});

test("--review --flagged shows the images the last lint flagged, each at its own target, and the page's commands shrink them as shown", () => {
  const files = { "src/a.js": 'import ball from "./assets/crystal-ball.png";\n', "src/b.js": 'export const photo = "/photo.jpg";\n' };
  // unused-fire.png would be on a --review of the folder; no code names it, so the lint flags it not
  const linted = project({ files, images: [BALL, PHOTO, "public/unused-fire.png"], options: { scan: "referenced" } });
  const configFile = join(linted, ".oxlintrc.json");
  const config = JSON.parse(readFileSync(configFile, "utf8"));
  config.overrides = [{ files: ["src/b.js"], rules: { "slimdeer/compressible-image": ["warn", { scan: "referenced", target: 70 }] } }];
  writeFileSync(configFile, JSON.stringify(config));
  const noList = "oxlint-plugin-slimdeer: no list of flagged images here: lint in this folder first (npx oxlint, or eslint without --cache); if a lint here flagged no image, there is nothing to do\n";
  const before = slimdeer(linted, "--review", "--flagged");
  assert.equal(before.status, 2);
  assert.equal(before.stderr, noList);

  // the photo, at target 70, scores below 80
  assert.match(oxlintSummary(linted), /^slimdeer: to see the 2 flagged images before and after on one page first \(1 below quality 80\), run: npx oxlint-plugin-slimdeer --review --flagged --lint-id [a-f0-9]{24}$/m);
  const review = slimdeer(linted, "--review", "--flagged");
  assert.equal(review.status, 0, review.stderr);
  assert.match(review.stdout, /^slimdeer: 2 images could be \d+ kB smaller /);
  // a command per target, as the page says
  assert.match(review.stdout, /^slimdeer: open it in a browser, untick any image to keep as it is, and run the commands it gives\.$/m);
  const reviewFolder = join(cacheDir(linted), "review");
  const html = readFileSync(join(reviewFolder, "index.html"), "utf8");
  const { data, script, cards } = parse(html);
  assert.deepEqual(cards.map(({ path }) => path), [PHOTO, BALL]);
  assert.ok(html.includes("<dt>Targets</dt><dd>each image at the target the lint flagged it at: quality 70 for 1 image, automatic (never below quality 70) for 1 image</dd>"));
  const { commands } = run(script);
  const lines = plain(commands(data, [true, true]).lines);
  // the paths ticked, never --flagged, so a later lint can't change what the command does
  assert.deepEqual(lines.map(visibleCommand), [shrinkCommand([PHOTO], 70).text, shrinkCommand([BALL]).text]);

  // a --target given here wins for every image
  const fixed = slimdeer(linted, "--review", "--flagged", "--target", "70");
  assert.equal(fixed.status, 0, fixed.stderr);
  assert.match(fixed.stdout, /^slimdeer: open it in a browser, untick any image to keep as it is, and run the command it gives\.$/m);
  const one = parse(readFileSync(join(reviewFolder, "index.html"), "utf8"));
  assert.deepEqual(plain(run(one.script).commands(one.data, [true, true]).lines).map(visibleCommand), [shrinkCommand([PHOTO, BALL], 70).text]);

  // the page's commands write what it shows, byte for byte
  assert.equal(slimdeer(linted, "--review", "--flagged").status, 0);
  const shown = parse(readFileSync(join(reviewFolder, "index.html"), "utf8"));
  const previews = Object.fromEntries(shown.cards.map(({ path, after }) => [path, readFileSync(join(reviewFolder, after))]));
  for (const line of plain(run(shown.script).commands(shown.data, [true, true]).lines)) {
    const shrink = slimdeer(linted, ...line.replace(/^npx oxlint-plugin-slimdeer /, "").split(" "));
    assert.equal(shrink.status, 0, shrink.stderr);
  }
  for (const path of [PHOTO, BALL]) assert.deepEqual(readFileSync(join(linted, path)), previews[path], path);

  // the list is the last lint's: nothing on it can be made smaller now, and the page goes
  const after = slimdeer(linted, "--review", "--flagged");
  assert.equal(after.status, 0, after.stderr);
  assert.equal(after.stdout, "slimdeer: none of the 2 images the last lint here flagged can be made smaller now, so there is nothing to review; lint again to update the list.\n");
  assert.equal(existsSync(join(reviewFolder, "index.html")), false);
  // a lint that flags nothing leaves an empty list, and an old page still goes
  oxlintSummary(linted);
  assert.deepEqual(JSON.parse(readFileSync(flaggedList(linted), "utf8")).images, []);
  mkdirSync(reviewFolder, { recursive: true });
  writeFileSync(join(reviewFolder, "index.html"), "a page from an earlier run");
  const empty = slimdeer(linted, "--review", "--flagged");
  assert.equal(empty.status, 0, empty.stderr);
  assert.equal(empty.stdout, "slimdeer: the last lint here left no images to review with --flagged.\n");
  assert.equal(empty.stderr, "");
  assert.equal(existsSync(join(reviewFolder, "index.html")), false);
});

test("--review --flagged shows what the lint flagged by the lint's thresholds, from the lint's cache folder, and says when its list is out of date", () => {
  // 12.6 kB to 11.4 kB at quality 95 clears these thresholds, but not --check's defaults
  const fire = "public/unused-fire.png";
  const linted = project({ images: [fire], files: { "src/a.js": 'export const fire = "/unused-fire.png";\n' }, options: { scan: "referenced", target: 95, minSavedBytes: 1000, minSavedPercent: 5 } });
  // measured into a folder the team commits, where the lint writes what it measures
  const configFile = join(linted, ".oxlintrc.json");
  writeFileSync(configFile, JSON.stringify({ ...JSON.parse(readFileSync(configFile, "utf8")), settings: { slimdeer: { cacheDir: ".slimdeer" } } }));
  assert.match(oxlintSummary(linted), /^slimdeer: 1 flagged image could be 1\.2 kB smaller/m);
  const check = slimdeer(linted, "--check", fire, "--target", "95", "--cache-dir", ".slimdeer");
  assert.equal(check.status, 0, check.stderr);
  assert.match(check.stdout, /^slimdeer: no images exceed the savings thresholds\. Images unchanged\.$/m);
  for (const given of [[], ["--cache-dir", ".slimdeer"]]) {
    const review = slimdeer(linted, "--review", "--flagged", ...given);
    assert.equal(review.status, 0, review.stderr);
    // read from where the lint measured it: nothing is measured again
    assert.doesNotMatch(review.stderr, /measuring/);
    assert.deepEqual(parse(readFileSync(join(cacheDir(linted), "review", "index.html"), "utf8")).cards.map(({ path }) => path), [fire]);
  }
  // at a target given here that nothing reaches, the list is up to date: the target is named instead
  const bytes = readFileSync(join(linted, fire));
  write(cacheDir(linted), key(bytes, 99), { original: bytes.length, compressed: bytes.length - 1000, outcome: "miss", score: 97.4 });
  const strict = slimdeer(linted, "--review", "--flagged", "--target", "99");
  assert.equal(strict.status, 0, strict.stderr);
  assert.equal(strict.stdout, `slimdeer: ${fire} isn't listed: no smaller file reaches --target 99 (the best reaches quality 97/100)\nslimdeer: the image the last lint here flagged can't be made smaller at --target 99, so there is nothing to review.\n`);
  // shrunk since the lint
  assert.equal(slimdeer(linted, fire, "--target", "95").status, 0);
  const shrunk = slimdeer(linted, "--review", "--flagged");
  assert.equal(shrunk.status, 0, shrunk.stderr);
  assert.equal(shrunk.stdout, "slimdeer: the image the last lint here flagged can't be made smaller now, so there is nothing to review; lint again to update the list.\n");
  // gone since the lint
  rmSync(join(linted, fire));
  const gone = slimdeer(linted, "--review", "--flagged");
  assert.equal(gone.status, 2);
  assert.equal(gone.stderr, `${fire}: no such file or folder\n`);
  assert.equal(gone.stdout, "slimdeer: review incomplete: none of the images the last lint here flagged could be shown; lint again to update the list.\n");
});

test("--review --flagged reads an image another package's code names from the folder the lint measured it into", () => {
  // the app's lint measures the root package's image into the app's cache, not the image's package's
  const linted = project({ images: [BALL], files: { "apps/web/package.json": "{}", "apps/web/src/a.js": `export const ball = new URL("../../../${BALL}", import.meta.url);\n` } });
  assert.match(oxlintSummary(linted, "apps"), /^slimdeer: 1 flagged image could be/m);
  const review = slimdeer(linted, "--review", "--flagged");
  assert.equal(review.status, 0, review.stderr);
  assert.doesNotMatch(review.stderr, /measuring/);
  assert.deepEqual(parse(readFileSync(join(cacheDir(linted), "review", "index.html"), "utf8")).cards.map(({ path }) => path), [BALL]);
});

test("--open asks the system's opener for the page, with no shell to read the path", () => {
  const file = "/work/R&D 100%/node_modules/.cache/slimdeer/review/index.html";
  assert.deepEqual(opener(file, "darwin"), { command: "open", args: [file] });
  // Windows' own explorer.exe, by its full path, never one in the folder the review runs in
  const windows = opener("C:\\R&D 100%\\index.html", "win32");
  assert.deepEqual(windows.args, ["C:\\R&D 100%\\index.html"]);
  assert.ok(win32.isAbsolute(windows.command) && win32.basename(windows.command).toLowerCase() === "explorer.exe", windows.command);
  assert.deepEqual(opener(file, "linux"), { command: "xdg-open", args: [file] });
  assert.deepEqual(opener(file, "freebsd"), { command: "xdg-open", args: [file] });
});

// Windows finds explorer.exe without PATH
test("--open with no opener installed says so in one line, and the review still exits 0", { skip: process.platform === "win32" }, (t) => {
  const empty = mkdtempSync(join(tmpdir(), "slimdeer-nopath-"));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const review = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--review", "--open"], { cwd: dir, env: { ...process.env, PATH: empty }, encoding: "utf8" });
  assert.equal(review.status, 0, review.stderr);
  assert.match(review.stderr, /^slimdeer: couldn't open a browser: (?:open|xdg-open) isn't installed$/m);
  assert.match(review.stdout, /^slimdeer: open it in a browser, untick any image to keep as it is, and run the command it gives\.$/m);
});

// Windows' explorer.exe exits 1 even when it opened the page
test("--open whose opener gives up says so, and the review still exits 0", { skip: process.platform === "win32" }, (t) => {
  const bin = mkdtempSync(join(tmpdir(), "slimdeer-opener-"));
  t.after(() => rmSync(bin, { recursive: true, force: true }));
  // as xdg-open does with no display and no browser to use (over SSH, in a container)
  for (const name of ["open", "xdg-open"]) writeFileSync(join(bin, name), "#!/bin/sh\necho \"xdg-open: no method available for opening '$1'\" >&2\nexit 3\n", { mode: 0o755 });
  const review = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--review", "--open"], { cwd: dir, env: { ...process.env, PATH: bin }, encoding: "utf8" });
  assert.equal(review.status, 0, review.stderr);
  assert.match(review.stderr, /^slimdeer: couldn't open a browser: (?:open|xdg-open) exited with code 3$/m);
  assert.match(review.stdout, /^slimdeer: open it in a browser, untick any image to keep as it is, and run the command it gives\.$/m);
});

test("--open whose opener stays with the browser it started doesn't wait for it", { skip: process.platform === "win32" }, (t) => {
  const bin = mkdtempSync(join(tmpdir(), "slimdeer-opener-"));
  const pid = join(bin, "pid");
  t.after(() => {
    try {
      process.kill(Number(readFileSync(pid, "utf8")));
    } catch {
      // it never started, or it's gone
    }
    rmSync(bin, { recursive: true, force: true });
  });
  // as xdg-open does outside a desktop environment: it runs the browser and waits for it to close
  for (const name of ["open", "xdg-open"]) writeFileSync(join(bin, name), `#!/bin/sh\necho $$ > '${pid}'\nexec /bin/sleep 120\n`, { mode: 0o755 });
  const review = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--review", "--open"], { cwd: dir, env: { ...process.env, PATH: bin }, encoding: "utf8", timeout: 60_000 });
  assert.equal(review.status, 0, review.stderr);
  assert.doesNotMatch(review.stderr, /couldn't open a browser/);
  assert.match(review.stdout, /^slimdeer: opening it in your browser; untick any image to keep as it is, and run the command it gives\.$/m);
});

// chmod keeps neither Windows nor root out
test("a review folder that can't be changed is named, and with nothing to review --check's words still follow", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  chmodSync(folder, 0o555);
  try {
    const nothing = slimdeer(dir, "--review", "--min-saved-percent", "99");
    assert.equal(nothing.status, 0, nothing.stderr);
    assert.equal(nothing.stderr, "slimdeer: couldn't remove the old review page in node_modules/.cache/slimdeer/review: permission denied\n");
    assert.equal(nothing.stdout, `${slimdeer(dir, "--check", "--min-saved-percent", "99").stdout}${NO_PAGE}`);
    const review = slimdeer(dir, "--review");
    assert.equal(review.status, 2);
    assert.equal(review.stderr, "oxlint-plugin-slimdeer: can't write the review folder node_modules/.cache/slimdeer/review: permission denied\n");
  } finally {
    chmodSync(folder, 0o755);
  }
});

/**
 * What a terminal `columns` wide shows of `text`, row by row: lines wrap at the margin (unless DECAWM
 * turns that off), \r goes back to the start of the row the cursor is on, and erase in line clears
 * the rest of it.
 */

function screen(text, columns) {
  const rows = [[]];
  let [row, column, wrap, pending] = [0, 0, true, false];
  const down = () => (rows[++row] ??= []);
  for (let i = 0; i < text.length; i++) {
    const escape = text[i] === "\x1b" && /^\[(\??)(\d*)([A-Za-z])/.exec(text.slice(i + 1, i + 16));
    if (escape) {
      const [whole, mode, number, final] = escape;
      if (mode && number === "7") wrap = final === "h";
      else if (!mode && final === "K") rows[row].length = Math.min(rows[row].length, column);
      [i, pending] = [i + whole.length, false];
    } else if (text[i] === "\r") [column, pending] = [0, false];
    else if (text[i] === "\n") [pending] = [false, down()];
    else if (text[i] === "\b") [column, pending] = [Math.max(0, column - 1), false];
    else if (text[i] >= " ") {
      // the cursor waits at the margin until the next character, which starts a row, or with line wrap
      // off overwrites the last column
      if (pending && wrap) [column] = [0, down()];
      rows[row][column] = text[i];
      pending = column === columns - 1;
      if (!pending) column++;
    }
  }
  return rows.map((cells) => Array.from(cells, (cell) => cell ?? " ").join(""));
}

// script(1) gives the command a terminal (a pty): Windows has none
test("on a narrow terminal, the measuring and preview counts leave no rows behind", { skip: process.platform === "win32" }, (t) => {
  const narrow = project({ images: [BALL, "public/unused-fire.png"] });
  const runNarrow = (out) => {
    const command = `stty cols 30 rows 50; exec ${[process.execPath, join(plugin, "bin/slimdeer.js"), "--review"].map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(" ")}`;
    // util-linux's script(1) takes the command with -c, BSD's (macOS) after the file
    const flags = process.platform === "linux" ? ["-q", "-c", command, out] : ["-q", out, "sh", "-c", command];
    // no input: macOS's script(1) fails asking a pipe for its terminal settings
    return spawnSync("script", flags, { cwd: narrow, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", timeout: 300_000 });
  };
  const first = join(narrow, "measuring.txt");
  const run1 = runNarrow(first);
  if (run1.error?.code === "ENOENT") return t.skip("no script(1) to give the command a terminal");
  assert.equal(run1.status, 0, run1.stderr);
  const measured = readFileSync(first, "utf8");
  assert.match(measured, /\rslimdeer: measuring 2 images\.\.\. 2\/2, could save /);
  const rows1 = screen(measured, 30);
  assert.ok(rows1.some((row) => row.startsWith("slimdeer: the page that compar")), rows1.join("\n"));
  assert.deepEqual(rows1.filter((row) => /measuring|writing/.test(row)), []);

  // with measurements cached and previews gone, the preview count runs on its own
  rmSync(join(cacheDir(narrow), "review"), { recursive: true, force: true });
  const second = join(narrow, "writing.txt");
  const run2 = runNarrow(second);
  assert.equal(run2.status, 0, run2.stderr);
  const written = readFileSync(second, "utf8");
  assert.match(written, /\rslimdeer: writing 2 previews\.\.\. 2\/2/);
  const rows2 = screen(written, 30);
  assert.ok(rows2.some((row) => row.startsWith("slimdeer: the page that compar")), rows2.join("\n"));
  assert.deepEqual(rows2.filter((row) => /measuring|writing/.test(row)), []);
});

test("a review folder that is a link is left as it is, and so is every file where it leads", (t) => {
  const linked = project({ images: [BALL] });
  // someone's own folder, as a link to public/ or to a home folder leads to
  const elsewhere = mkdtempSync(join(tmpdir(), "slimdeer-elsewhere-"));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  mkdirSync(join(elsewhere, "posts"));
  writeFileSync(join(elsewhere, "index.html"), "<h1>site</h1>");
  writeFileSync(join(elsewhere, "posts/first.md"), "# first");
  copyFileSync(join(dir, PHOTO), join(elsewhere, "photo.jpg"));
  const link = join(cacheDir(linked), "review");
  mkdirSync(cacheDir(linked), { recursive: true });
  try {
    // a junction on Windows, which needs no privilege
    symlinkSync(elsewhere, link, "junction");
  } catch (error) {
    if (process.platform !== "win32") throw error;
    return t.skip("no junction here");
  }
  const review = slimdeer(linked, "--review");
  assert.equal(review.status, 2, review.stdout);
  assert.match(review.stderr, /^oxlint-plugin-slimdeer: the review folder node_modules\/\.cache\/slimdeer\/review is a link to another folder, where a review would write and delete files: remove the link and run --review again$/m);
  assert.equal(review.stdout, "");
  // a review of the last lint's list says to run that again
  writeFileSync(flaggedList(linked), JSON.stringify({ cwd: realpathSync.native(linked), images: [{ file: BALL }] }));
  assert.match(slimdeer(linked, "--review", "--flagged").stderr, /: remove the link and run --review --flagged again$/m);
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.deepEqual(readdirSync(elsewhere, { recursive: true }).sort(), ["index.html", "photo.jpg", "posts", join("posts", "first.md")].sort());
  assert.equal(sha(join(elsewhere, "photo.jpg")), sha(join(dir, PHOTO)));
});

/** Someone's folder with a review/ folder of their own in it, as a link that a repository commits could lead to. */
function victim(t) {
  const folder = mkdtempSync(join(tmpdir(), "slimdeer-victim-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, "review/drafts"), { recursive: true });
  writeFileSync(join(folder, "review/index.html"), "<h1>my review</h1>");
  writeFileSync(join(folder, "review/notes.txt"), "notes");
  writeFileSync(join(folder, `review/${"a".repeat(64)}.png`), "named like a preview");
  writeFileSync(join(folder, "review/drafts/one.md"), "# one");
  writeFileSync(join(folder, "keep.txt"), "keep");
  return folder;
}

const everything = (folder) => readdirSync(folder, { recursive: true }).sort();

// a link committed as node_modules/.cache/slimdeer (or node_modules) leads the review folder out of the
// project: refused before anything is measured, written or deleted, with or without images to show
for (const [name, at] of [["the cache folder", "node_modules/.cache/slimdeer"], ["node_modules", "node_modules"]]) {
  for (const images of [[], [BALL]]) {
    test(`a review folder reached through a link (${name}) is refused, and the folder it leads to is left as it is, ${images.length ? "with images to show" : "with nothing to review"}`, (t) => {
      const linkedProject = project({ images: images.length ? images : ["src/assets/heart.png"] });
      const elsewhere = victim(t);
      const before = everything(elsewhere);
      const link = join(linkedProject, at);
      mkdirSync(dirname(link), { recursive: true });
      // what the link leads to holds review/ where the review folder would be
      const target = at === "node_modules" ? mkdtempSync(join(tmpdir(), "slimdeer-modules-")) : elsewhere;
      if (target !== elsewhere) {
        t.after(() => rmSync(target, { recursive: true, force: true }));
        mkdirSync(join(target, ".cache"));
        symlinkSync(elsewhere, join(target, ".cache/slimdeer"), "junction");
      }
      try {
        symlinkSync(target, link, "junction");
      } catch (error) {
        if (process.platform !== "win32") throw error;
        return t.skip("no junction here");
      }
      for (const args of [["--review"], ["--review", "--format", "webp"]]) {
        const review = slimdeer(linkedProject, ...args);
        assert.equal(review.status, 2, review.stdout);
        assert.equal(review.stdout, "");
        const via = at === "node_modules" ? "node_modules" : "node_modules\\/\\.cache\\/slimdeer";
        assert.match(review.stderr, new RegExp(`^oxlint-plugin-slimdeer: the review folder node_modules/\\.cache/slimdeer/review is reached through a link, ${via}, where a review would write and delete files: remove the link and run ${args.join(" ")} again$`, "m"));
        assert.deepEqual(everything(elsewhere), before);
        assert.equal(readFileSync(join(elsewhere, "review/notes.txt"), "utf8"), "notes");
      }
    });
  }
}

test("with nothing to review, the review folder keeps what a review didn't write there", () => {
  const small = project({ images: ["src/assets/heart.png"] });
  const old = join(cacheDir(small), "review");
  mkdirSync(join(old, "mine"), { recursive: true });
  writeFileSync(join(old, "index.html"), "a page from an earlier run");
  writeFileSync(join(old, `${"b".repeat(64)}.png`), "an earlier run's preview");
  writeFileSync(join(old, ".gitignore"), "# slimdeer --review's previews, rewritten on each run\n*\n");
  writeFileSync(join(old, "notes.txt"), "mine");
  writeFileSync(join(old, "mine/one.md"), "# one");
  const review = slimdeer(small, "--review");
  assert.equal(review.status, 0, review.stderr);
  assert.deepEqual(everything(old), ["mine", join("mine", "one.md"), "notes.txt"]);
});
