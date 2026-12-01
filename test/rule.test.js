// The rule under oxlint, end to end.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { cacheDir, key, read, write } from "../src/cache.js";
import { commands, editor, eslintCommand, floorLine, reviewSteps } from "../src/rule.js";
import { AGENTS } from "../src/setup.js";
import { columns } from "../src/summary.js";
import { reviewCommand, shrinkCommand } from "../src/text.js";
import { board, eslint, eslintSummary, fade, flatJpeg, handled, names, oxlint, oxlintSummary, plugin, slimdeer, project, tight } from "./helpers.js";

// ESLint 9.34 added --concurrency, its worker threads
const [eslintMajor, eslintMinor] = JSON.parse(readFileSync(join(plugin, "node_modules", "eslint", "package.json"), "utf8")).version.split(".").map(Number);

test("warns on each reference to a compressible image, with the command that fixes it", () => {
  const dir = project();
  const first = oxlint(dir);
  // once per image per file (diagram.png is named twice), and not for heart.png (saves too little),
  // missing.png (doesn't exist) or unused-fire.png (named nowhere)
  assert.deepEqual(names(first), ["crystal-ball.png", "diagram.png", "hero.png", "photo.jpg"]);
  const hero = first.found.find((d) => d.message.startsWith("hero.png"));
  assert.match(hero.message, /^hero\.png could be 70% smaller \(509 kB → 151 kB\) and look the same side by side \(quality 87\/100\)\. Run: npx oxlint-plugin-slimdeer public\/hero\.png$/);
  // a photo that lands below 80 says so, and gives the page that shows it before the command that writes it
  const photo = first.found.find((d) => d.message.startsWith("photo.jpg"));
  assert.equal(photo.message, "photo.jpg could be 64% smaller (235 kB → 85 kB) and look close, with differences you might spot side by side (quality 76/100). Lossy, so see it first: npx oxlint-plugin-slimdeer --review public/photo.jpg; then, to shrink it, run: npx oxlint-plugin-slimdeer public/photo.jpg");
  // a second run reads the cache
  assert.deepEqual(names(oxlint(dir)), names(first));
});

test("says what the first run is doing, and what the warnings add up to", () => {
  const dir = project();
  const stderr = oxlintSummary(dir);
  assert.match(stderr, /^slimdeer: measuring 5 images not in the cache yet\.\.\.$/m);
  assert.match(stderr, /^slimdeer: measured 5 images in \d+\.\d s; later runs read the cache$/m);
  // off a terminal (a CI log), whole lines only: a count every 30 s, never one rewritten in place
  assert.doesNotMatch(stderr, /\r/);
  assert.match(stderr, /^slimdeer: 4 flagged images could be 718 kB smaller in all \(1\.0 MB → 310 kB, 70% smaller\):$/m);
  // a table, the biggest saving first; then what no code names; then what quality means, and the
  // one command for all the flagged images
  const rows = stderr.split("\n").filter((line) => line.startsWith("  ")).map((line) => line.trim().split(/\s+/)[0]);
  assert.deepEqual(rows, ["image", "public/hero.png", "src/assets/diagram.png", "public/photo.jpg", "src/assets/crystal-ball.png", "public/unused-fire.png"]);
  assert.match(stderr, /^slimdeer: also 1 image with no warning could be 5\.\d kB smaller \(named only where this run can't warn, or nowhere\):$/m);
  assert.match(stderr, /^  public\/unused-fire\.png .* mentioned in (README|SOURCES)\.md$/m);
  assert.match(stderr, /^slimdeer: to shrink it too, run: npx oxlint-plugin-slimdeer public\/unused-fire\.png$/m);
  assert.match(stderr, /^slimdeer: quality is SSIMULACRA2, out of 100: 90\+ looks identical, .*, below 70 visibly different$/m);
  assert.match(stderr, /^slimdeer: to shrink the 4 flagged images in place \(lossy, so commit first\), run: npx oxlint-plugin-slimdeer --flagged$/m);
  const again = oxlintSummary(dir);
  assert.doesNotMatch(again, /measur/);
  assert.match(again, /4 flagged images could be/);
  // nothing for machine formats or --quiet
  assert.doesNotMatch(oxlint(dir).stderr, /flagged images/);
  assert.doesNotMatch(oxlintSummary(dir, "--quiet"), /flagged images/);
});

test("the summary says where an image no JS or TS names is used, or that nothing names it", () => {
  const files = {
    "src/App.jsx": "export const app = 1;\n",
    "src/styles.css": "body { background: url('/hero.png'); }\n",
  };
  const dir = project({ files, images: ["public/hero.png", "public/photo.jpg"] });
  oxlint(dir);
  const stderr = oxlintSummary(dir);
  assert.match(stderr, /^slimdeer: no warnings, but 2 images could be \d+ kB smaller \(named only where this run can't warn, or nowhere\):$/m);
  assert.match(stderr, /^  public\/hero\.png .* used in src\/styles\.css$/m);
  assert.match(stderr, /^  public\/photo\.jpg .* nothing names it$/m);
  assert.match(stderr, /^slimdeer: to shrink them in place \(lossy, so commit first\), run: npx oxlint-plugin-slimdeer public\/hero\.png public\/photo\.jpg$/m);
  assert.match(stderr, /^slimdeer: to keep them as is and stop listing them, add their paths to the rule's "exclude" option$/m);
  assert.match(stderr, /^slimdeer: an image nothing names may be unused/m);
});

test("a lint of some files doesn't call the images other files name unused", () => {
  const files = {
    "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n',
    // a bare path, which the rule doesn't resolve
    "src/data.js": 'export const slides = ["images/photo.jpg"];\n',
    "src/util.js": "export const util = 1;\n",
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  const stderr = oxlintSummary(dir, "src/util.js", "src/data.js");
  assert.match(stderr, /^  src\/assets\/crystal-ball\.png .* named in src\/App\.jsx$/m);
  assert.match(stderr, /^  public\/photo\.jpg .* named in src\/data\.js$/m);
  assert.doesNotMatch(stderr, /nothing names it|may be unused/);
});

test("the summary looks for an image's path in the public dirs the settings name", () => {
  const files = {
    "src/App.jsx": "export const app = 1;\n",
    // a stylesheet comes first, but names another ball.png
    "src/a.css": ".old { background: url(../img/ball.png); }\n",
    "src/b.html": '<img src="/ball.png">\n',
  };
  const dir = project({ files, images: [] });
  mkdirSync(join(dir, "www"));
  cpSync(new URL("../example/src/assets/crystal-ball.png", import.meta.url), join(dir, "www/ball.png"));
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { publicDirs: ["www"] } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  assert.match(oxlintSummary(dir), /^  www\/ball\.png .* used in src\/b\.html$/m);
});

test("an image whose warning a comment turns off is left out of the summary and --flagged", () => {
  const files = {
    "src/App.jsx": [
      'import ball from "./assets/crystal-ball.png";',
      "// oxlint-disable-next-line slimdeer/compressible-image -- the brand's master copy",
      'export const hero = "/hero.png";',
      'export const photo = "/photo.jpg"; // eslint-disable-line slimdeer/compressible-image',
      "",
    ].join("\n"),
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/hero.png", "public/photo.jpg"] });
  assert.deepEqual(names(oxlint(dir)), ["crystal-ball.png"]);
  const stderr = oxlintSummary(dir);
  assert.match(stderr, /1 flagged image could be/);
  assert.doesNotMatch(stderr, /hero\.png|photo\.jpg/);
  assert.deepEqual(handled(slimdeer(dir, "--flagged").stdout), ["src/assets/crystal-ball.png"]);
});

test("--flagged shrinks what the last lint flagged, at the target it measured", () => {
  const dir = project({ options: { target: 70 } });
  assert.match(slimdeer(dir, "--flagged").stderr, /^oxlint-plugin-slimdeer: no list of flagged images here: lint in this folder first \(npx oxlint, or eslint without --cache\); if a lint here flagged no image, there is nothing to do$/m);
  oxlint(dir);
  const run = slimdeer(dir, "--flagged");
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(handled(run.stdout).sort(), ["public/hero.png", "public/photo.jpg", "src/assets/crystal-ball.png", "src/assets/diagram.png"]);
  assert.match(run.stderr, /^slimdeer: shrinking 4 images in place \(lossy; git can undo committed images, and any other is copied first\)$/m);
  assert.match(run.stderr, /^slimdeer: 4 images, 1\.0 MB → \d+ kB \(\d+ kB smaller\); kept 4 originals in node_modules\/\.cache\/slimdeer\/originals\. Lint again to check\.$/m);
  assert.deepEqual(oxlint(dir).found, []);
  assert.equal(slimdeer(dir, "--flagged").stdout.trim(), "the last lint here left no images to shrink with --flagged");
});

test("--flagged after a first lint that measured images but flagged none says there's nothing to shrink", () => {
  const dir = project({ options: { minSavedPercent: 90 }, images: ["public/photo.jpg"], files: { "src/App.jsx": 'export const a = <img src="/photo.jpg" />;\n' } });
  assert.deepEqual(oxlint(dir).found, []);
  const run = slimdeer(dir, "--flagged");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.trim(), "the last lint here left no images to shrink with --flagged");
  // a lint that measured nothing makes no cache folder just for an empty list, so --flagged finds
  // none, and says what's true either way
  const bare = project({ images: [], files: { "src/App.jsx": "export const a = 1;\n" } });
  oxlint(bare);
  assert.equal(existsSync(join(bare, "node_modules")), false);
  const none = slimdeer(bare, "--flagged");
  assert.equal(none.status, 1);
  assert.equal(none.stderr, "oxlint-plugin-slimdeer: no list of flagged images here: lint in this folder first (npx oxlint, or eslint without --cache); if a lint here flagged no image, there is nothing to do\n");
});

test("files fixed with the command aren't flagged again, even on a fresh clone", () => {
  const dir = project();
  assert.equal(slimdeer(dir, "public/photo.jpg", "src/assets/diagram.png").status, 0);
  // slimdeer's own JPEG would otherwise come out about a fifth smaller again
  const after = oxlint(dir);
  assert.deepEqual(names(after), ["crystal-ball.png", "hero.png"]);
  // crystal-ball.png, hero.png and unused-fire.png: the marked two need no engine, heart.png is too small
  assert.match(after.stderr, /measuring 3 images not in the cache yet/);
});

test("a fixed target is measured and repeated in both commands, and the review it gives reads what the lint measured", () => {
  const dir = project({ files: { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' }, options: { target: 70 }, images: ["src/assets/crystal-ball.png"] });
  const [found] = oxlint(dir).found;
  assert.match(found.message, / \(quality 7\d\/100\)\. Lossy, so see it first: npx oxlint-plugin-slimdeer --review src\/assets\/crystal-ball\.png --target 70; then, to shrink it, run: npx oxlint-plugin-slimdeer src\/assets\/crystal-ball\.png --target 70$/);
  const review = slimdeer(dir, "--review", "src/assets/crystal-ball.png", "--target", "70");
  assert.equal(review.status, 0, review.stderr);
  assert.doesNotMatch(review.stderr, /measuring/);
  assert.match(review.stdout, /^slimdeer: 1 image could be /);
});

test("the review a warning gives carries the rule's thresholds and the settings' cache folder", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, options: { target: 70, minSavedBytes: 1000, minSavedPercent: 5 }, images: ["src/assets/crystal-ball.png"] });
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { cacheDir: ".slimdeer" } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  const [found] = oxlint(dir).found;
  const command = "npx oxlint-plugin-slimdeer --review src/assets/crystal-ball.png --cache-dir .slimdeer --min-saved-bytes 1000 --min-saved-percent 5 --target 70";
  assert.ok(found.message.endsWith(`Lossy, so see it first: ${command}; then, to shrink it, run: npx oxlint-plugin-slimdeer src/assets/crystal-ball.png --target 70`), found.message);
  // as given, it shows the image from the lint's cache folder, without measuring it again
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  const review = slimdeer(dir, ...command.split(" ").slice(2));
  assert.equal(review.status, 0, review.stderr);
  assert.doesNotMatch(review.stderr, /measuring/);
  assert.match(review.stdout, /^slimdeer: 1 image could be /);
});

test("a score shown as 80 keeps the warning as it was; one shown as 79 gives the review first, and a lossless result never does", () => {
  const ball = readFileSync(join(plugin, "example/src/assets/crystal-ball.png"));
  const files = { "src/App.jsx": 'export const a = "/a.png";\nexport const b = "/b.png";\nexport const c = "/c.png";\n' };
  const dir = project({ files, options: { measure: "never", scan: "referenced" }, images: [] });
  mkdirSync(join(dir, "public"));
  for (const [name, score, outcome] of [["a", 79.5, "hit"], ["b", 79.4, "hit"], ["c", 70, "lossless"]]) {
    const bytes = Buffer.concat([ball, Buffer.from(name)]);
    writeFileSync(join(dir, `public/${name}.png`), bytes);
    write(cacheDir(dir), key(bytes), { original: bytes.length, compressed: bytes.length - 20000, outcome, score });
  }
  const ending = (name) => oxlint(dir).found.find((d) => d.message.startsWith(`${name}.png `)).message.split(".png could be ")[1].replace(/^.*?\)\./, "");
  assert.equal(ending("a"), " Run: npx oxlint-plugin-slimdeer public/a.png");
  assert.equal(ending("b"), " Lossy, so see it first: npx oxlint-plugin-slimdeer --review public/b.png; then, to shrink it, run: npx oxlint-plugin-slimdeer public/b.png");
  assert.match(oxlint(dir).found.find((d) => d.message.startsWith("c.png ")).message, /, losslessly\. Run: npx oxlint-plugin-slimdeer public\/c\.png$/);
});

test("a warning's commands, for the platform's shell: the review first below quality 80", () => {
  const low = { outcome: "hit", score: 76.4 };
  assert.deepEqual(commands("public/team.jpg", { outcome: "hit", score: 79.5 }, {}, "linux"), { shrink: { text: "npx oxlint-plugin-slimdeer public/team.jpg", shell: "" } });
  assert.equal(commands("public/team.jpg", { outcome: "lossless", score: 70 }, {}, "linux").review, undefined);
  // the defaults are left out, and the rest is what the warning was measured with
  assert.equal(commands("public/team.jpg", low, { minSavedBytes: 4096, minSavedPercent: 10 }, "linux").review.text, "npx oxlint-plugin-slimdeer --review public/team.jpg");
  const steps = commands("public/team.jpg", low, { target: 76, minSavedBytes: 0, minSavedPercent: 5, cacheDir: ".slimdeer" }, "linux");
  assert.deepEqual(steps, {
    shrink: { text: "npx oxlint-plugin-slimdeer public/team.jpg --target 76", shell: "" },
    review: { text: "npx oxlint-plugin-slimdeer --review public/team.jpg --cache-dir .slimdeer --min-saved-bytes 0 --min-saved-percent 5 --target 76", shell: "" },
  });
  assert.equal(reviewSteps(steps), "Lossy, so see it first: npx oxlint-plugin-slimdeer --review public/team.jpg --cache-dir .slimdeer --min-saved-bytes 0 --min-saved-percent 5 --target 76; then, to shrink it, run: npx oxlint-plugin-slimdeer public/team.jpg --target 76");
  // each on a line of its own with nothing after it, as a line copied whole must run (cmd.exe would
  // take a ";" as part of the last path)
  const lines = reviewSteps(steps, true);
  assert.equal(lines, "Lossy, so see it first:\nnpx oxlint-plugin-slimdeer --review public/team.jpg --cache-dir .slimdeer --min-saved-bytes 0 --min-saved-percent 5 --target 76\nThen, to shrink it, run:\nnpx oxlint-plugin-slimdeer public/team.jpg --target 76");
  assert.equal(lines.replaceAll("\n", " ").replace(" Then,", "; then,"), reviewSteps(steps));
  // on Windows, a name PowerShell has to quote: both in PowerShell
  const windows = commands("public/my team.jpg", low, {}, "win32");
  assert.deepEqual([windows.review.shell, windows.shrink.shell], [" in PowerShell", " in PowerShell"]);
  assert.match(windows.review.text, /^& .+ --review 'public\/my team\.jpg'$/);
  assert.equal(reviewSteps(windows), `Lossy, so see it first in PowerShell: ${windows.review.text}; then, to shrink it, run in PowerShell: ${windows.shrink.text}`);
  // a cache folder only PowerShell takes as typed: the review alone
  const folder = commands("public/team.jpg", low, { cacheDir: "my cache" }, "win32");
  assert.match(reviewSteps(folder), /^Lossy, so see it first in PowerShell: & .+ --review public\/team\.jpg --cache-dir 'my cache'; then, to shrink it, run: npx oxlint-plugin-slimdeer public\/team\.jpg$/);
});

test("below quality 80, a warning too wide for oxlint's default output puts each command on a line of its own", () => {
  const lead = "  ! slimdeer(compressible-image): ";
  const dir = project({ files: { "src/App.jsx": 'export const p = "/p.jpg";\n' }, images: ["public/photo.jpg"] });
  cpSync(join(dir, "public/photo.jpg"), join(dir, "public/p.jpg"));
  // the photo's warning names it three times and its folder twice: the paths that make its one-line
  // warning, after oxlint's lead, `width` columns wide
  const base = columns(lead + oxlint(dir).found[0].message) - 3 * "p.jpg".length;
  const at = (width, letter) => {
    for (let folder = 1; ; folder++) {
      const name = (width - base - 2 * (folder + 1)) / 3;
      if (Number.isInteger(name)) return `${"d".repeat(folder)}/${letter.repeat(name - ".jpg".length)}.jpg`;
    }
  };
  // oxlint keeps 398 columns whole and wraps 399; and a far longer path, which needs quotes
  const wide = { 397: at(397, "a"), 398: at(398, "b"), 399: at(399, "c"), 400: at(400, "e"), far: `${"campaign-".repeat(8)}folder/team photo, final.jpg` };
  for (const path of Object.values(wide)) {
    mkdirSync(join(dir, "public", dirname(path)), { recursive: true });
    cpSync(join(dir, "public/photo.jpg"), join(dir, "public", path));
  }
  writeFileSync(join(dir, "src/App.jsx"), Object.values(wide).map((path, i) => `export const a${i} = "/${path}";\n`).join(""));
  // as this platform's shell takes them (a name with a space needs PowerShell on Windows)
  const commands = (path) => {
    const [review, shrink] = [reviewCommand([`public/${path}`]), shrinkCommand([`public/${path}`])];
    return { review: review.text, shrink: shrink.text, see: `Lossy, so see it first${review.shell}:`, next: `to shrink it, run${shrink.shell}:` };
  };
  const oneLine = (path) => {
    const { review, shrink, see, next } = commands(path);
    return `${see} ${review}; then, ${next} ${shrink}`;
  };
  const named = (path) => (message) => message.startsWith(`${basename(path)} `);
  // a format named: one line, which none of them wraps
  const messages = oxlint(dir).found.map(({ message }) => message);
  for (const [width, path] of Object.entries(wide)) {
    const message = messages.find(named(path));
    assert.ok(message.endsWith(` ${oneLine(path)}`), message);
    if (width !== "far") assert.equal(columns(lead + message), Number(width));
  }
  assert.ok(eslint(dir).found.every(({ message }) => !message.includes("\n")));
  // in ESLint's --concurrency threads too, whose process.argv names their own script: two files, as
  // ESLint lints one file in its own thread
  if (eslintMajor > 9 || (eslintMajor === 9 && eslintMinor >= 34)) {
    cpSync(join(dir, "src/App.jsx"), join(dir, "src/Copy.jsx"));
    const threads = eslint(dir, "--concurrency", "2", "src").found;
    rmSync(join(dir, "src/Copy.jsx"));
    assert.equal(threads.length, 2 * Object.keys(wide).length);
    assert.ok(threads.every(({ message }) => !message.includes("\n")), threads.map(({ message }) => message).join("\n"));
  }
  // in GitHub Actions, oxlint prints its github format unasked, and wherever CI is set (GitHub sets it
  // on every runner) it colors its default output even into a pipe
  const env = { ...process.env };
  for (const name of [...AGENTS, "CLAUDE_CODE_ENTRYPOINT", "GITHUB_ACTIONS", "CI", "FORCE_COLOR"]) delete env[name];
  const run = (bin, extra = {}) => spawnSync(process.execPath, [bin], { cwd: dir, env: { ...env, ...extra }, encoding: "utf8", timeout: 300_000 });
  // ESLint's own output: one line too, as it never wraps one
  const stylish = run(join(plugin, "node_modules", "eslint", "bin", "eslint.js"));
  assert.equal(stylish.status, 0, stylish.stderr);
  for (const path of Object.values(wide)) assert.ok(stylish.stdout.includes(` ${oneLine(path)} `), stylish.stdout);
  // oxlint's default output, as a person runs it: each warning's first line and the ones that continue
  // it ("  | "); a wrap there would cut a command
  const lint = run(join(plugin, "node_modules", "oxlint", "bin", "oxlint"));
  assert.equal(lint.status, 0, lint.stderr);
  const lines = lint.stdout.split("\n");
  const block = (path) => {
    const first = lines.findIndex((line) => /^ {2}\S slimdeer\(compressible-image\): /.test(line) && named(path)(line.slice(lead.length)));
    let end = first + 1;
    while (/^ {2}[|│] /.test(lines[end])) end++;
    return lines.slice(first, end).map((line) => line.slice(4));
  };
  for (const width of ["397", "398"]) assert.deepEqual(block(wide[width]), [`slimdeer(compressible-image): ${messages.find(named(wide[width]))}`], lint.stdout);
  for (const width of ["399", "400", "far"]) {
    const { review, shrink, see, next } = commands(wide[width]);
    const [first, ...rest] = block(wide[width]);
    assert.ok(first.endsWith(` ${see}`), lint.stdout);
    assert.deepEqual(rest, [review, `Then, ${next}`, shrink], lint.stdout);
  }
  // the format oxlint gives coding agents puts those lines back on one, a space for each line break
  const agent = run(join(plugin, "node_modules", "oxlint", "bin", "oxlint"), { CLAUDECODE: "1" });
  assert.equal(agent.status, 0, agent.stderr);
  // oxlint 1.60, the oldest the peer range allows, has no such format: agents get its default output,
  // each command on a line of its own as above
  if (!/^src\/App\.jsx:\d+:\d+: warning /m.test(agent.stdout)) {
    const continued = agent.stdout.split("\n").filter((line) => /^ {2}[|│] /.test(line)).map((line) => line.slice(4));
    for (const width of ["399", "400", "far"]) assert.ok(continued.includes(commands(wide[width]).review), agent.stdout);
    return;
  }
  for (const width of ["397", "398"]) assert.ok(agent.stdout.includes(oneLine(wide[width])), agent.stdout);
  for (const width of ["399", "400", "far"]) {
    const { review, shrink, see, next } = commands(wide[width]);
    assert.ok(agent.stdout.includes(`${see} ${review} Then, ${next} ${shrink}\n`), agent.stdout);
  }
});

test("a warning's review of another package's image reads the cache folder the lint measured it into", () => {
  const files = {
    "packages/app/package.json": "{}",
    "packages/app/src/App.jsx": 'import photo from "../../shared/assets/photo.jpg";\nexport default photo;\n',
    "packages/shared/package.json": "{}",
  };
  const dir = project({ files, images: [] });
  mkdirSync(join(dir, "packages/shared/assets"));
  cpSync(join(plugin, "example/public/photo.jpg"), join(dir, "packages/shared/assets/photo.jpg"));
  const app = join(dir, "packages/app");
  const config = join(dir, ".oxlintrc.json");
  // --cache-dir starts at each image's package: from there, the way to the lint's folder
  for (const [settings, folder] of [[undefined, "../app/node_modules/.cache/slimdeer"], [{ slimdeer: { cacheDir: ".slimdeer" } }, "../app/.slimdeer"]]) {
    writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), settings }));
    const [found] = oxlint(app, "-c", config).found;
    const review = ["--review", "../shared/assets/photo.jpg", "--cache-dir", folder];
    assert.ok(found.message.endsWith(`Lossy, so see it first: npx oxlint-plugin-slimdeer ${review.join(" ")}; then, to shrink it, run: npx oxlint-plugin-slimdeer ../shared/assets/photo.jpg`), found.message);
    const run = slimdeer(app, ...review);
    assert.equal(run.status, 0, run.stderr);
    assert.doesNotMatch(run.stderr, /measuring/);
    assert.match(run.stdout, /^slimdeer: 1 image could be /);
  }
  // and leaves no cache folder in the image's package
  assert.deepEqual(readdirSync(join(dir, "packages/shared")).sort(), ["assets", "package.json"]);
});

test("thresholds keep small savings quiet", () => {
  const dir = project({ files: { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' }, options: { minSavedPercent: 90 }, images: ["src/assets/crystal-ball.png"] });
  assert.deepEqual(oxlint(dir).found, []);
});

test("paths with spaces are found and quoted for the platform's shell", () => {
  const dir = project({ files: { "src/App.jsx": 'import shot from "./assets/My Shot, final.png";\n' }, images: ["src/assets/crystal-ball.png"] });
  cpSync(join(dir, "src/assets/crystal-ball.png"), join(dir, "src/assets/My Shot, final.png"));
  const [found] = oxlint(dir).found;
  if (process.platform === "win32") {
    assert.match(found.message, /Run in PowerShell: & /);
    assert.ok(found.message.endsWith(" 'src/assets/My Shot, final.png'"), found.message);
  } else {
    assert.ok(found.message.endsWith("Run: npx oxlint-plugin-slimdeer 'src/assets/My Shot, final.png'"), found.message);
  }
});

test("%-escaped paths resolve as a browser reads them", () => {
  // in a srcSet, %20 is the only way to write a space; reserved chars (#, &, +) are %-escaped too,
  // while %2F stays in the name rather than becoming a folder and a malformed escape is just not found
  const files = {
    "src/App.jsx": [
      'export const a = <img srcSet="/my%20ball.png 1x, /bad%zz.png 2x" />;',
      'export const b = "/me%20%26%20you.png";',
      'export const c = "/photo%231%2B2.png";',
      'export const d = "/sub%2Fhidden.png";',
      "",
    ].join("\n"),
  };
  const dir = project({ files, images: [] });
  mkdirSync(join(dir, "public/sub"), { recursive: true });
  const ball = new URL("../example/src/assets/crystal-ball.png", import.meta.url);
  for (const name of ["my ball.png", "me & you.png", "photo#1+2.png", "sub/hidden.png"]) cpSync(ball, join(dir, "public", name));
  const result = oxlint(dir);
  assert.deepEqual(result.found.map((d) => d.message.split(" could be ")[0]).sort(), ["me & you.png", "my ball.png", "photo#1+2.png"]);
  const myBall = result.found.find((d) => d.message.startsWith("my ball.png "));
  assert.match(myBall.message, /^my ball\.png could be \d+% smaller/);
  assert.ok(myBall.message.endsWith(" 'public/my ball.png'"), myBall.message);
  assert.deepEqual([myBall.labels[0].span.column, myBall.labels[0].span.length], [31, 14]);
});

test("srcSet lists, public and static paths resolve, each image underlined on its own", () => {
  const files = { "src/App.jsx": 'export const a = <img srcSet="./assets/crystal-ball.png 1x, /photo.jpg 2x" />;\nexport const b = "/hero.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  mkdirSync(join(dir, "static"));
  cpSync(join(dir, "src/assets/crystal-ball.png"), join(dir, "static/hero.png"));
  const result = oxlint(dir);
  assert.deepEqual(names(result), ["crystal-ball.png", "hero.png", "photo.jpg"]);
  const span = (name) => result.found.find((d) => d.message.startsWith(name)).labels[0].span;
  assert.deepEqual([span("crystal-ball.png").column, span("crystal-ball.png").length], [31, 25]);
  assert.deepEqual([span("photo.jpg").column, span("photo.jpg").length], [61, 10]);
});

test("runs from a parent directory find the same images", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\nexport const photo = "/photo.jpg";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  assert.deepEqual(names(oxlint(join(dir, ".."), join(dir, "src"))), ["crystal-ball.png", "photo.jpg"]);
});

test("a project in a folder named like a language server still lints as a command", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  // what `npx oxlint` runs in a checkout of yaml-language-server: oxlint's script in its
  // node_modules, here a stand-in that loads the real one
  const bin = join(dir, "yaml-language-server", "node_modules", "oxlint", "bin", "oxlint");
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, `import(${JSON.stringify(pathToFileURL(join(plugin, "node_modules", "oxlint", "dist", "cli.js")).href)});\n`);
  const run = spawnSync(process.execPath, [bin, "--format", "json"], { cwd: dir, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /^slimdeer: measured 1 image in /m);
  assert.deepEqual(names({ found: JSON.parse(run.stdout).diagnostics.filter((d) => d.code.includes("compressible-image")) }), ["crystal-ball.png"]);
});

test("editors are told apart by the linter's script, not by the project's folder", () => {
  const editors = [
    "/Users/me/.vscode/extensions/dbaeumer.vscode-eslint-3.0.16/server/out/eslintServer.js",
    "/opt/homebrew/lib/node_modules/vscode-langservers-extracted/bin/vscode-eslint-language-server",
    "/usr/local/lib/node_modules/eslint_d/bin/eslint_d.js",
    // JetBrains IDEs run ESLint in their own language service
    "/Applications/WebStorm.app/Contents/plugins/javascript-plugin/jsLanguageServicesImpl/js-language-service.js",
    "C:\\Program Files\\JetBrains\\IntelliJ IDEA\\plugins\\JavaScriptLanguage\\jsLanguageServicesImpl\\js-language-service.js",
  ];
  for (const script of editors) assert.equal(editor(["node", script], {}), true, script);
  assert.equal(editor(["node", "/code/app/node_modules/oxlint/bin/oxlint", "--lsp"], {}), true);
  assert.equal(editor(["node", "/code/app/node_modules/eslint/bin/eslint.js"], { ELECTRON_RUN_AS_NODE: "1" }), true);
  const commands = [
    "/code/yaml-language-server/node_modules/.bin/oxlint",
    "/code/my-language-service/node_modules/eslint/bin/eslint.js",
    "C:\\code\\eslint_d\\node_modules\\oxlint\\bin\\oxlint",
  ];
  for (const script of commands) assert.equal(editor(["node", script], {}), false, script);
});

test("ESLint's own command is told by its script, as its output never wraps a warning", () => {
  const eslints = [
    "/code/app/node_modules/eslint/bin/eslint.js",
    "/code/app/node_modules/.bin/eslint",
    "C:\\code\\app\\node_modules\\eslint\\bin\\eslint.js",
    "/code/app/node_modules/.pnpm/eslint@10.14.0/node_modules/eslint/bin/eslint.js",
    // a --concurrency thread's, whose process.argv is its own
    "/code/app/node_modules/eslint/lib/eslint/worker.js",
    "C:\\code\\app\\node_modules\\eslint\\lib\\eslint\\worker.js",
  ];
  for (const script of eslints) assert.equal(eslintCommand(["node", script]), true, script);
  const others = ["/code/app/node_modules/.bin/oxlint", "/code/app/node_modules/oxlint/bin/oxlint", "/code/eslint/node_modules/.bin/nx", "/code/app/node_modules/.bin/eslint_d"];
  for (const script of others) assert.equal(eslintCommand(["node", script]), false, script);
  assert.equal(eslintCommand(["node"]), false);
});

test("an editor that waits for measuring still leaves a core to the editor", () => {
  const files = {
    "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n',
    // says how many cores each batch the lint starts leaves free
    "spy.mjs": [
      'import { writeSync } from "node:fs";',
      'import { syncBuiltinESMExports } from "node:module";',
      'import threads from "node:worker_threads";',
      "const { Worker } = threads;",
      "threads.Worker = class extends Worker {",
      "  constructor(url, options) {",
      "    const request = options?.workerData?.request;",
      "    if (request) writeSync(2, `spare ${request.spare}\\n`);",
      "    super(url, options);",
      "  }",
      "};",
      "syncBuiltinESMExports();",
    ].join("\n"),
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"], options: { measure: "always" } });
  const args = ["--import", pathToFileURL(join(dir, "spy.mjs")).href, join(plugin, "node_modules", "oxlint", "bin", "oxlint"), "--format", "json", "src"];
  // ESLint's language server in VS Code, as editor() tells it
  const run = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(names({ found: JSON.parse(run.stdout).diagnostics.filter((d) => d.code.includes("compressible-image")) }), ["crystal-ball.png"]);
  assert.deepEqual(run.stderr.match(/^spare .*$/gm), ["spare 1"]);
  // the oxlint command, which has nothing else to do meanwhile, uses every core
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  const command = spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "" } });
  assert.deepEqual(command.stderr.match(/^spare .*$/gm), ["spare 0"]);
});

// chmod keeps neither Windows nor root out
test("an unreadable image is skipped, not an error", { skip: process.platform === "win32" || process.getuid?.() === 0 }, () => {
  const files = { "src/App.jsx": 'import a from "./assets/crystal-ball.png";\nimport b from "./assets/diagram.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "src/assets/diagram.png"] });
  chmodSync(join(dir, "src/assets/diagram.png"), 0o000);
  try {
    assert.deepEqual(names(oxlint(dir)), ["crystal-ball.png"]);
  } finally {
    chmodSync(join(dir, "src/assets/diagram.png"), 0o644);
  }
});

// chmod keeps neither Windows nor root out
test("a lint whose cache folder can't be written says its images weren't checked, and why", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const files = { "src/A.jsx": 'import a from "./assets/crystal-ball.png";\n', "src/B.jsx": 'import b from "./assets/diagram.png";\n' };
  const line = /^slimdeer: measuring failed, so the images not in the cache yet weren't checked: EACCES: permission denied, mkdir '.*node_modules[\\/]\.cache[\\/]slimdeer'; let this lint write there$/m;
  // with scan "referenced", the batch that fails holds only the first file's image, and B's isn't tried
  for (const scan of ["project", "referenced"]) {
    const dir = project({ files, options: { scan }, images: ["src/assets/crystal-ball.png", "src/assets/diagram.png"] });
    const modules = join(dir, "node_modules");
    mkdirSync(modules);
    chmodSync(modules, 0o555);
    t.after(() => chmodSync(modules, 0o755));
    const { found, stderr } = oxlint(dir);
    assert.deepEqual(found, []);
    assert.match(stderr, line, scan);
    assert.match(eslintSummary(dir, "src"), line, scan);
  }
});

test("an image slimdeer can't take is named on stderr, not silently skipped", () => {
  const files = { "src/App.jsx": 'import fake from "./assets/fake.png";\n', "src/assets/fake.png": "not an image ".repeat(400) };
  const dir = project({ files, images: [] });
  const { found, stderr } = oxlint(dir);
  assert.deepEqual(found, []);
  assert.match(stderr, /^slimdeer: skipped src\/assets\/fake\.png: not a PNG or JPEG$/m);
});

// the engine's words for its two known bugs (known.js), as 0.6.4 cached them too, and a panic of another kind
const FLAT = "slimdeer couldn't compress this image: no such JPEG quality or table: Options { quality: 0, quant_table: Some(2), full_chroma: false, progressive: true }";
const PANIC = "slimdeer couldn't compress this image: unreachable (a bug in HeyDeer's slimdeer engine: please report it at https://github.com/heydeer/slimdeer/issues)";
const KNOWN = [
  `slimdeer: public/flat.jpg: slimdeer 0.3.1 can't measure a flat-color JPEG (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/10). To stop seeing this, add "public/flat.jpg" to the rule's "exclude" option`,
  `slimdeer: src/assets/fade.png: slimdeer 0.3.1 fails on this PNG's fade to transparent at target 85 (a known bug, reported with a fix: https://github.com/heydeer/slimdeer/pull/9); at the automatic target it is measured. To stop seeing this, add "src/assets/fade.png" to the rule's "exclude" option`,
];
// two files name each image, and so do the files that use them
const NAMING = 'export const flat = "/flat.jpg";\nexport const fade = "./assets/fade.png";\nexport const board = "./assets/board.png";\n';

test("a known bug of the engine is named once a run, with its report and the rule's option that leaves it out, and fails nothing", () => {
  // slimdeer's engine fails on both at target 85 (known.js); if it ever stops, known.test.js says so
  const files = { "src/A.jsx": NAMING, "src/B.jsx": NAMING, "public/flat.jpg": flatJpeg(), "src/assets/fade.png": fade() };
  const dir = project({ files, options: { target: 85 }, images: [] });
  // the third image panicked another way, as a cached failure says
  const other = join(dir, "src/assets/board.png");
  writeFileSync(other, board());
  write(cacheDir(dir), key(board(), 85), { skipped: PANIC, failed: true });
  const once = (stderr, line) => stderr.split("\n").filter((each) => each === line).length;
  for (const run of ["measured", "read from the cache"]) {
    const { found, stderr } = oxlint(dir, "src");
    assert.deepEqual(found, [], run);
    for (const line of KNOWN) assert.equal(once(stderr, line), 1, `${run}\n${stderr}`);
    // the engine's own words only for the panic no known bug explains, which asks for a report
    assert.equal(once(stderr, `slimdeer: src/assets/board.png: ${PANIC}`), 1, `${run}\n${stderr}`);
    assert.deepEqual([stderr.includes(FLAT), stderr.split(PANIC).length], [false, 2], `${run}\n${stderr}`);
  }
  // the way out it gives works
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify({ jsPlugins: [join(plugin, "src", "index.js")], rules: { "slimdeer/compressible-image": ["warn", { target: 85, exclude: ["public/flat.jpg", "src/assets/fade.png"] }] } }));
  const { stderr } = oxlint(dir, "src");
  assert.doesNotMatch(stderr, /flat\.jpg|fade\.png/);
});

test("a failure 0.6.4 cached in the engine's words alone is named as the known bug it is in the lint", () => {
  const files = { "src/A.jsx": NAMING, "public/flat.jpg": flatJpeg(), "src/assets/fade.png": fade() };
  const dir = project({ files, options: { target: 85 }, images: [] });
  write(cacheDir(dir), key(flatJpeg(), 85), { skipped: FLAT, failed: true });
  write(cacheDir(dir), key(fade(), 85), { skipped: PANIC, failed: true });
  const { found, stderr } = oxlint(dir, "src");
  assert.deepEqual(found, []);
  // nothing measured: both came from the cache
  assert.doesNotMatch(stderr, /^slimdeer: measur/m);
  for (const line of KNOWN) assert.ok(stderr.split("\n").includes(line), stderr);
});

test("a known bug fills a committed cacheDir as a result does, so a lint with measure \"never\" names it from there", () => {
  const files = { "src/A.jsx": NAMING, "public/flat.jpg": flatJpeg(), "src/assets/fade.png": fade() };
  const dir = project({ files, options: { target: 85, measure: "never" }, images: [] });
  const config = join(dir, ".oxlintrc.json");
  writeFileSync(config, JSON.stringify({ ...JSON.parse(readFileSync(config, "utf8")), settings: { slimdeer: { cacheDir: ".slimdeer" } } }));
  const check = slimdeer(dir, "--check", "--cache-dir", ".slimdeer", "--target", "85");
  assert.equal(check.status, 0, check.stderr);
  // the same on every machine, unlike other failures, so kept where results are, and marked
  assert.deepEqual(read(join(dir, ".slimdeer"), key(flatJpeg(), 85)), { skipped: FLAT, failed: true, known: "flat" });
  assert.deepEqual(read(join(dir, ".slimdeer"), key(fade(), 85)), { skipped: PANIC, failed: true, known: "fade" });
  // a fresh clone, as in CI: the committed folder alone, and no --check to ask for
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  const once = (stderr, line) => stderr.split("\n").filter((each) => each === line).length;
  const { found, stderr } = oxlint(dir, "src");
  assert.deepEqual(found, []);
  for (const line of KNOWN) assert.equal(once(stderr, line), 1, stderr);
  assert.doesNotMatch(stderr, /measure is "never"|^slimdeer: measur/m);
  // run from the folder above, the paths shown start there, and the option's at the project's folder
  const outside = oxlint(dirname(dir), "-c", config, join(basename(dir), "src"));
  const line = `slimdeer: ${basename(dir)}/${KNOWN[0].slice("slimdeer: ".length)} (its paths start at ${basename(dir)})`;
  assert.ok(outside.stderr.split("\n").includes(line), outside.stderr);
});

test("a Git LFS pointer the lint measures is named as one, as --check names it", () => {
  const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 509372\n";
  // a pointer is far below the default minSavedBytes, which the lint doesn't measure
  const dir = project({ files: { "src/App.jsx": 'export const hero = "/hero.png";\n', "public/hero.png": pointer }, options: { minSavedBytes: 0 }, images: [] });
  const { found, stderr } = oxlint(dir);
  assert.deepEqual(found, []);
  assert.match(stderr, /^slimdeer: skipped public\/hero\.png: a Git LFS pointer, not the image itself$/m);
});

test("the lint says once, as it measures them, how many images the quality floor kept from being reported", () => {
  // fade.png's best at the automatic target looks visibly different (59), and nothing reaches 70
  const files = { "src/App.jsx": 'import fade from "./assets/fade.png";\nimport ball from "./assets/crystal-ball.png";\n', "src/assets/fade.png": fade() };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"], options: { scan: "referenced" } });
  const first = oxlintSummary(dir);
  assert.match(first, /^slimdeer: measured 2 images in \d+\.\d s; later runs read the cache\nslimdeer: 1 of them can't be made smaller without a visible difference \(its best quality is below 70\), so it isn't reported; npx oxlint-plugin-slimdeer --check names it$/m);
  assert.match(first, /^slimdeer: 1 flagged image could be/m);
  // and so it does
  assert.match(slimdeer(dir, "--check", "src").stdout, /^slimdeer: 1 image can't be made smaller without a visible difference \(its best quality is below 70\), so it isn't listed; /m);
  // later runs read the cache, and say nothing more
  assert.doesNotMatch(oxlintSummary(dir), /visible difference/);
  // a batch of that one image alone, which no code names (the project scan measures it for the
  // summary's table, where it isn't either), with the lint's own thresholds and cache folder: the
  // --check the line gives names it, from what the lint measured
  const alone = project({ files: { "src/App.jsx": "export const a = 1;\n", "public/fade.png": fade() }, images: [], options: { minSavedPercent: 5 } });
  const configFile = join(alone, ".oxlintrc.json");
  writeFileSync(configFile, JSON.stringify({ ...JSON.parse(readFileSync(configFile, "utf8")), settings: { slimdeer: { cacheDir: ".slimdeer" } } }));
  const line = /^slimdeer: measured 1 image in \d+\.\d s; later runs read the cache\nslimdeer: it can't be made smaller without a visible difference \(its best quality is below 70\), so it isn't reported; npx oxlint-plugin-slimdeer (--check --cache-dir \.slimdeer --min-saved-percent 5) names it$/m.exec(oxlintSummary(alone));
  assert.ok(line);
  const named = slimdeer(alone, ...line[1].split(" "));
  assert.doesNotMatch(named.stderr, /measuring/);
  assert.match(named.stdout, /^slimdeer: 1 image can't be made smaller without a visible difference /m);
  // thresholds it wouldn't clear anyway: the floor isn't why it gets no warning
  const quiet = project({ files: { "src/App.jsx": 'import fade from "./assets/fade.png";\n', "src/assets/fade.png": fade() }, images: [], options: { minSavedPercent: 95 } });
  assert.doesNotMatch(oxlintSummary(quiet), /visible difference/);
  // the other forms; the --check that names them is the one with the lint's thresholds and cache folder
  assert.equal(floorLine(5, 4), "4 of them can't be made smaller without a visible difference (their best quality is below 70), so they aren't reported; npx oxlint-plugin-slimdeer --check names them");
  assert.equal(floorLine(3, 3, { minSavedBytes: 4096, minSavedPercent: 5 }), "none of them can be made smaller without a visible difference (their best quality is below 70), so they aren't reported; npx oxlint-plugin-slimdeer --check --min-saved-percent 5 names them");
  assert.equal(floorLine(2, 1, { cacheDir: ".slimdeer" }), "1 of them can't be made smaller without a visible difference (its best quality is below 70), so it isn't reported; npx oxlint-plugin-slimdeer --check --cache-dir .slimdeer names it");
  // a folder only PowerShell takes as typed would need "run in PowerShell": the plain --check names them too
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try {
    assert.match(floorLine(1, 1, { cacheDir: "my cache" }), /; npx oxlint-plugin-slimdeer --check names it$/);
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
  assert.match(floorLine(1, 1, { cacheDir: "my cache" }), process.platform === "win32" ? /--check names it$/ : /; npx oxlint-plugin-slimdeer --check --cache-dir 'my cache' names it$/);
});

test("the --check the floor line gives looks where the lint's batch did: in the project's folder, without what the rule leaves out", () => {
  // two copies of fade.png, whose best looks visibly different: the rule leaves one out
  const files = { "src/App.jsx": 'export const logo = "/logo.png";\n', "public/logo.png": fade(), "public/old/fade.png": fade() };
  const dir = project({ files, images: [], options: { exclude: ["public/old"] } });
  // a lint run below the project's folder, with its configuration
  const src = join(dir, "src");
  const line = /^slimdeer: it can't be made smaller .*; npx oxlint-plugin-slimdeer (--check \.\. --exclude public\/old) names it$/m.exec(oxlintSummary(src, "-c", "../.oxlintrc.json"));
  assert.ok(line);
  // run there, it names that one image, from what the lint measured
  const named = slimdeer(src, ...line[1].split(" "));
  assert.doesNotMatch(named.stderr, /measuring/);
  assert.match(named.stdout, /^slimdeer: checked 1 image; 0 measured, 1 cached, /m);
  assert.match(named.stdout, /^slimdeer: 1 image can't be made smaller without a visible difference .* --check \.\.\/public\/logo\.png /m);
  // and from a folder beside the project, or a monorepo's root, where a bare --check would find none,
  // or walk every package: it names that package's folder
  const packages = { "tools/notes.txt": "" };
  for (const name of ["a", "b"]) Object.assign(packages, { [`packages/${name}/package.json`]: "{}", [`packages/${name}/src/App.jsx`]: 'export const logo = "/logo.png";\n', [`packages/${name}/public/logo.png`]: fade() });
  const monorepo = project({ files: packages, images: [] });
  const tools = join(monorepo, "tools");
  const beside = /^slimdeer: it can't be made smaller .*; npx oxlint-plugin-slimdeer (--check \.\.\/packages\/a) names it$/m.exec(oxlintSummary(tools, "-c", "../.oxlintrc.json", join(monorepo, "packages/a/src")));
  assert.ok(beside);
  assert.match(slimdeer(tools, ...beside[1].split(" ")).stdout, /^slimdeer: checked 1 image; 0 measured, 1 cached, /m);
  const root = /^slimdeer: it can't be made smaller .*; npx oxlint-plugin-slimdeer (--check packages\/b) names it$/m.exec(oxlintSummary(monorepo));
  assert.ok(root);
  assert.match(slimdeer(monorepo, ...root[1].split(" ")).stdout, /^slimdeer: checked 1 image; 0 measured, 1 cached, /m);
  // a folder or pattern only PowerShell takes as typed: the plain --check from the project's folder
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  Object.defineProperty(process, "platform", { ...platform, value: "win32" });
  try {
    assert.match(floorLine(1, 1, { paths: [".."], exclude: ["old *"] }), /; npx oxlint-plugin-slimdeer --check \.\. names it$/);
    // a package's folder whose name needs quotes there: the plain --check, which walks it too
    assert.match(floorLine(1, 1, { paths: ["packages/my app"] }), /; npx oxlint-plugin-slimdeer --check names it$/);
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
});

test("an explicit target has no quality floor, and the lint says nothing of one", () => {
  const files = { "src/App.jsx": 'import fade from "./assets/fade.png";\n', "src/assets/fade.png": fade() };
  const dir = project({ files, images: [], options: { target: 60 } });
  const stderr = oxlintSummary(dir);
  assert.match(stderr, /^slimdeer: measured 1 image in /m);
  assert.doesNotMatch(stderr, /visible difference/);
});

// the line a run ends with when it measured images and flags none
const VERDICT = /^slimdeer: .*, so (?:it isn't|none is) flagged$/m;

test("a lint that measured images and flags none ends saying so, once, with the rule's thresholds", () => {
  // each saves about 1.2 kB, too little for a warning: one the code names, and one the project scan finds
  const files = { "src/App.jsx": 'import logo from "./assets/logo.png";\n', "src/assets/logo.png": tight(1), "public/other.png": tight(2) };
  const dir = project({ files, images: [] });
  const first = oxlintSummary(dir).trimEnd().split("\n");
  assert.match(first.at(-2), /^slimdeer: measured 2 images in \d+\.\d s; later runs read the cache$/);
  assert.equal(first.at(-1), "slimdeer: none of the 2 images measured could be at least 4 KiB and 10% smaller, so none is flagged");
  // a later run reads the cache, and says nothing: the first run said it
  assert.doesNotMatch(oxlintSummary(dir), /slimdeer:/);
  // a new image is measured, and the others read from the cache
  writeFileSync(join(dir, "public/new.png"), tight(3));
  assert.match(oxlintSummary(dir), /\nslimdeer: measured 1 image in .*\nslimdeer: none of the 3 images checked could be at least 4 KiB and 10% smaller, so none is flagged\n$/);
  // the rule's own thresholds
  const one = project({ files: { "src/App.jsx": files["src/App.jsx"], "src/assets/logo.png": tight(1) }, images: [], options: { minSavedBytes: 1000, minSavedPercent: 20 } });
  assert.match(oxlintSummary(one), /^slimdeer: the image measured couldn't be at least 1\.0 kB and 20% smaller, so it isn't flagged$/m);
});

test("the line is left out when an image is flagged or a comment keeps one, with --quiet and in a machine format", () => {
  const files = { "src/App.jsx": 'import logo from "./assets/logo.png";\nimport board from "./assets/board.png";\n', "src/assets/logo.png": tight(1), "src/assets/board.png": board() };
  const flagged = oxlintSummary(project({ files, images: [] }));
  assert.match(flagged, /^slimdeer: 1 flagged image could be /m);
  assert.doesNotMatch(flagged, VERDICT);
  // board.png would get a warning, so "none" would be untrue
  const kept = { ...files, "src/App.jsx": 'import logo from "./assets/logo.png";\n// oxlint-disable-next-line slimdeer/compressible-image\nimport board from "./assets/board.png";\n' };
  const quietly = oxlintSummary(project({ files: kept, images: [] }));
  assert.match(quietly, /^slimdeer: measured 2 images in /m);
  assert.doesNotMatch(quietly, VERDICT);
  // as the summary is, however the format is spelled
  const plain = { "src/App.jsx": 'import logo from "./assets/logo.png";\n', "src/assets/logo.png": tight(1) };
  const json = (spelled) => spawnSync(process.execPath, [join(plugin, "node_modules", "oxlint", "bin", "oxlint"), spelled], { cwd: project({ files: plain, images: [] }), encoding: "utf8", timeout: 300_000 }).stderr;
  for (const stderr of [oxlintSummary(project({ files: plain, images: [] }), "--quiet"), oxlint(project({ files: plain, images: [] })).stderr, json("-fjson"), json("-f=json")]) {
    assert.match(stderr, /^slimdeer: measured 1 image in /m);
    assert.doesNotMatch(stderr, VERDICT);
  }
});

// chmod keeps neither Windows nor root out
test("a lint where one package's measuring failed doesn't end saying no image is flagged", { skip: process.platform === "win32" || process.getuid?.() === 0 }, (t) => {
  const files = {
    "packages/a/package.json": "{}",
    "packages/a/src/App.jsx": 'import logo from "./logo.png";\n',
    "packages/a/src/logo.png": tight(1),
    "packages/b/package.json": "{}",
    "packages/b/src/App.jsx": 'import logo from "./logo.png";\n',
    "packages/b/src/logo.png": tight(2),
  };
  const dir = project({ files, images: [] });
  // b's batch can't write its cache, so b's image isn't checked, and "none" would be untrue
  const modules = join(dir, "packages/b/node_modules");
  mkdirSync(modules);
  chmodSync(modules, 0o555);
  t.after(() => chmodSync(modules, 0o755));
  const stderr = oxlintSummary(dir);
  assert.match(stderr, /^slimdeer: measured 1 image in /m);
  assert.match(stderr, /^slimdeer: measuring failed, so the images not in the cache yet weren't checked: /m);
  assert.doesNotMatch(stderr, VERDICT);
});

test("after the quality floor's line, the run's last line agrees with it, or the floor's line is the last", () => {
  // fade.png's best looks visibly different: the floor's line already says why it gets no warning
  const alone = oxlintSummary(project({ files: { "src/App.jsx": 'import fade from "./assets/fade.png";\n', "src/assets/fade.png": fade() }, images: [] })).trimEnd().split("\n");
  assert.match(alone.at(-1), /^slimdeer: it can't be made smaller without a visible difference \(its best quality is below 70\), so it isn't reported; /);
  // with an image that saves too little: neither could save enough without a visible difference
  const files = { "src/App.jsx": 'import fade from "./assets/fade.png";\nimport logo from "./assets/logo.png";\n', "src/assets/fade.png": fade(), "src/assets/logo.png": tight(1) };
  const dir = project({ files, images: [] });
  assert.deepEqual(oxlintSummary(dir).trimEnd().split("\n").slice(-2), [
    "slimdeer: 1 of them can't be made smaller without a visible difference (its best quality is below 70), so it isn't reported; npx oxlint-plugin-slimdeer --check names it",
    "slimdeer: none of the 2 images measured could be at least 4 KiB and 10% smaller without a visible difference, so none is flagged",
  ]);
  // fade.png read from the cache, which says no floor line: the verdict still holds for it
  writeFileSync(join(dir, "src/assets/new.png"), tight(2));
  const later = oxlintSummary(dir);
  assert.doesNotMatch(later, /can't be made smaller/);
  assert.match(later, /^slimdeer: none of the 3 images checked could be at least 4 KiB and 10% smaller without a visible difference, so none is flagged$/m);
});

test("aliases resolve, including subpath imports that start with #", () => {
  const files = { "src/App.jsx": 'import a from "@/assets/crystal-ball.png";\nimport b from "#img/photo.jpg";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { aliases: { "@/": "src/", "#img/": "public/" } } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  assert.deepEqual(names(oxlint(dir)), ["crystal-ball.png", "photo.jpg"]);
});

test("aliases come from the project's tsconfig paths, through references and comments", () => {
  const files = {
    "src/App.jsx": 'import ball from "@assets/crystal-ball.png";\n',
    // Vite's templates keep paths in a referenced config; tsconfig files take comments and trailing commas
    "tsconfig.json": '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }\n',
    "tsconfig.app.json": '{\n  // where images live\n  "compilerOptions": { "paths": { "@assets/*": ["./src/assets/*"], }, },\n}\n',
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  assert.deepEqual(names(oxlint(dir)), ["crystal-ball.png"]);
  // settings win over the tsconfig
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { aliases: { "@/": "src/" } } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  assert.deepEqual(oxlint(dir).found, []);
});

test("the most specific tsconfig alias wins, with fallbacks only inside that mapping", () => {
  const dir = project({
    files: {
      "src/App.jsx": 'import photo from "@/assets/photo.jpg";\nimport hero from "@fallback/hero.png";\n',
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: {
        "@/*": ["./src/*"],
        "@/assets/*": ["./public/*"],
        "@fallback/*": ["./missing/*", "./public/*"],
      } } }),
    },
    images: ["public/photo.jpg", "public/hero.png"],
  });
  mkdirSync(join(dir, "src/assets"), { recursive: true });
  cpSync(join(dir, "public/photo.jpg"), join(dir, "src/assets/photo.jpg"));
  const { found } = oxlint(dir);
  assert.equal(found.length, 2);
  assert.ok(found.some(({ message }) => message.endsWith("run: npx oxlint-plugin-slimdeer public/photo.jpg")));
  assert.ok(found.some(({ message }) => message.endsWith("Run: npx oxlint-plugin-slimdeer public/hero.png")));
  rmSync(join(dir, "public/photo.jpg"));
  assert.deepEqual(names(oxlint(dir)), ["hero.png"], "a missing specific mapping must not use the broader alias");
});

test("commands for leading-hyphen filenames use an explicit relative path", () => {
  const dir = project({ files: { "src/App.jsx": 'import hero from "../-hero.png";\n' }, images: ["public/hero.png"] });
  cpSync(join(dir, "public/hero.png"), join(dir, "-hero.png"));
  assert.match(oxlint(dir).found[0].message, /Run: npx oxlint-plugin-slimdeer \.\/-hero\.png$/);
});

test("a committed cache folder keeps a fresh clone from measuring again", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { cacheDir: ".slimdeer" } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  assert.match(oxlintSummary(dir), /measured 1 image/);
  assert.ok(readdirSync(join(dir, ".slimdeer")).some((name) => name.endsWith(".json")));
  // a clone: the committed folder, no node_modules
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  const stderr = oxlintSummary(dir);
  assert.doesNotMatch(stderr, /measur/);
  assert.match(stderr, /1 flagged image could be/);
});

test("a cache folder set after a first lint gets what that lint measured", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/unused-fire.png"] });
  assert.match(oxlintSummary(dir), /measured 2 images/);
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { cacheDir: ".slimdeer" } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  const stderr = oxlintSummary(dir);
  assert.doesNotMatch(stderr, /measur/);
  // the named image and the one only the project scan finds, which the summary lists from that folder
  assert.equal(readdirSync(join(dir, ".slimdeer")).filter((name) => name.endsWith(".json")).length, 2);
  assert.match(stderr, /^  public\/unused-fire\.png /m);
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  const clone = oxlintSummary(dir);
  assert.doesNotMatch(clone, /measur/);
  assert.match(clone, /1 flagged image could be/);
  assert.match(clone, /^  public\/unused-fire\.png /m);
});

test("a lint stopped while it measured doesn't keep the next one waiting", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  const cache = join(dir, "node_modules", ".cache", "slimdeer");
  mkdirSync(cache, { recursive: true });
  // the lock of a process that has ended
  writeFileSync(join(cache, "measuring.lock"), `${spawnSync(process.execPath, ["-e", ""]).pid}`);
  const start = performance.now();
  assert.match(oxlintSummary(dir), /measured 1 image/);
  assert.ok(performance.now() - start < 60_000);
  assert.ok(!existsSync(join(cache, "measuring.lock")));
});

test("a lint waiting for another one's batch says so", { timeout: 60_000 }, async (t) => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  const cache = join(dir, "node_modules", ".cache", "slimdeer");
  mkdirSync(cache, { recursive: true });
  // the lock of a process still running: an editor measuring, say
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  t.after(() => other.kill());
  writeFileSync(join(cache, "measuring.lock"), `${other.pid}`);
  const start = performance.now();
  const lint = spawn(process.execPath, [join(plugin, "node_modules", "oxlint", "bin", "oxlint"), "--format", "json"], { cwd: dir });
  t.after(() => lint.kill());
  lint.stdout.resume();
  lint.stderr.setEncoding("utf8");
  let stderr = "";
  const exit = new Promise((resolve) => lint.on("close", resolve));
  await new Promise((resolve) => {
    lint.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (stderr.includes("waiting")) resolve();
    });
    exit.then(resolve);
  });
  // the other lint goes on a while, then ends
  await new Promise((resolve) => setTimeout(resolve, 1500));
  other.kill();
  assert.equal(await exit, 0, stderr);
  assert.match(stderr, /^slimdeer: waiting for another lint measuring this project \(if none is running, this one goes on within a minute\)$/m);
  // the time it gives is the measuring alone, without the wait
  const seconds = Number(/^slimdeer: measured 1 image in (\d+\.\d) s/m.exec(stderr)?.[1]);
  assert.ok(seconds + 1.5 <= (performance.now() - start) / 1000, stderr);
});

test('a first run that runs out of time fails a lint at "error" instead of passing it', () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  for (const config of [".oxlintrc.json", "eslint.config.js"]) {
    writeFileSync(join(dir, config), readFileSync(join(dir, config), "utf8").replace('["warn",', '["error",'));
  }
  const lint = (env, ...args) => spawnSync(process.execPath, args, { cwd: dir, encoding: "utf8", env: { ...process.env, ...env } });
  const oxlintBin = join(plugin, "node_modules", "oxlint", "bin", "oxlint");
  // a batch that can't finish in time (the real limit is 15 minutes)
  const short = { SLIMDEER_TIMEOUT_MS: "1" };
  const byOxlint = lint(short, oxlintBin, "--format", "json");
  const byESLint = lint(short, join(plugin, "node_modules", "eslint", "bin", "eslint.js"), "--format", "json", "src");
  const incomplete = "slimdeer stopped measuring after 0.001 s with 1 image not measured yet, so this lint is incomplete. Run it again to carry on; in CI, keep the cache between runs (settings.slimdeer.cacheDir).";
  for (const [run, messages] of [
    [byOxlint, JSON.parse(byOxlint.stdout).diagnostics.filter((d) => d.code.includes("compressible-image"))],
    [byESLint, JSON.parse(byESLint.stdout).flatMap((file) => file.messages)],
  ]) {
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^slimdeer: stopped measuring after 0\.001 s; what it measured is cached, so the next run here carries on \(in CI, only if the cache is kept between runs\)$/m);
    assert.deepEqual(messages.map(({ message }) => message), [incomplete]);
  }
  // the next run carries on
  const next = lint({}, oxlintBin, "--format", "json");
  assert.equal(next.status, 1, next.stderr);
  assert.deepEqual(names({ found: JSON.parse(next.stdout).diagnostics.filter((d) => d.code.includes("compressible-image")) }), ["crystal-ball.png"]);
});

test("a run out of time whose file turns the rule off reports on the next file, or else fails the lint", () => {
  const files = {
    "src/App.jsx": 'export const ball = "./assets/crystal-ball.png";\n',
    // linted first, so it measures, and ESLint would drop the problem on its line 1
    "src/0-legacy.js": "/* eslint-disable slimdeer/compressible-image */\nexport const old = 1;\n",
  };
  const lint = (dir, ...args) => {
    const run = spawnSync(process.execPath, [join(plugin, "node_modules", "eslint", "bin", "eslint.js"), "--format", "json", ...args], { cwd: dir, encoding: "utf8", env: { ...process.env, SLIMDEER_TIMEOUT_MS: "1" } });
    const problems = JSON.parse(run.stdout).flatMap((file) => file.messages.filter((m) => m.ruleId === "slimdeer/compressible-image").map((m) => `${file.filePath.split(/[\\/]/).at(-1)}: ${m.message.split(",")[0]}`));
    return { ...run, problems };
  };
  const strict = project({ files, images: ["src/assets/crystal-ball.png"] });
  writeFileSync(join(strict, "eslint.config.js"), readFileSync(join(strict, "eslint.config.js"), "utf8").replace('["warn",', '["error",'));
  const both = lint(strict, "src");
  assert.equal(both.status, 1, both.stderr);
  assert.deepEqual(both.problems, ["App.jsx: slimdeer stopped measuring after 0.001 s with 1 image not measured yet"]);
  // no other file to take it: stderr says so, and the lint fails even at "warn"
  const alone = lint(project({ files, images: ["src/assets/crystal-ball.png"] }), "src/0-legacy.js");
  assert.equal(alone.status, 1, alone.stderr);
  assert.deepEqual(alone.problems, []);
  assert.match(alone.stderr, /^slimdeer: this lint is incomplete, with 1 image not measured yet, so it fails \(a comment turning the rule off hides the problem that says so\)$/m);
  // ESLint ignores the comment, so the file reports the problem itself, at the rule's severity
  const ignored = lint(project({ files, images: ["src/assets/crystal-ball.png"] }), "--no-inline-config", "src/0-legacy.js");
  assert.equal(ignored.status, 0, ignored.stderr);
  assert.deepEqual(ignored.problems, ["0-legacy.js: slimdeer stopped measuring after 0.001 s with 1 image not measured yet"]);
  assert.doesNotMatch(ignored.stderr, /so it fails/);
});

test("ESLint's --concurrency threads say once what they measure", { skip: eslintMajor < 9 || (eslintMajor === 9 && eslintMinor < 34) }, () => {
  const files = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`src/F${i}.jsx`, 'export const a = "./assets/crystal-ball.png";\n']));
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/unused-fire.png"] });
  // each thread's first file measures the project: one does, the others wait for it and find it done
  const stderr = eslintSummary(dir, "--concurrency", "4", "src");
  assert.equal(stderr.match(/^slimdeer: measuring 2 images not in the cache yet\.\.\.$/gm)?.length, 1, stderr);
  assert.equal(stderr.match(/^slimdeer: measured 2 images in /gm)?.length, 1, stderr);
  assert.doesNotMatch(stderr, /waiting/);
});

test("under ESLint's --concurrency, a problem another thread reported isn't owed", { skip: eslintMajor < 9 || (eslintMajor === 9 && eslintMinor < 34) }, () => {
  const files = {
    "src/App.jsx": 'export const ball = "./assets/crystal-ball.png";\n',
    "src/0-legacy.js": "/* eslint-disable slimdeer/compressible-image */\nexport const old = 1;\n",
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  // each file in a thread of its own: the one that turns the rule off has no later file to report on
  const run = spawnSync(process.execPath, [join(plugin, "node_modules", "eslint", "bin", "eslint.js"), "--concurrency", "2", "src"], { cwd: dir, encoding: "utf8", env: { ...process.env, SLIMDEER_TIMEOUT_MS: "1" } });
  assert.equal(run.status, 0, run.stdout + run.stderr);
  assert.match(run.stdout, /warning +slimdeer stopped measuring after 0\.001 s/);
  assert.doesNotMatch(run.stderr, /so it fails/);
});

test("an image code spells in two cases is one image: one full warning, one row, one --flagged entry", (t) => {
  const files = {
    "src/A.jsx": 'import ball from "./assets/crystal-ball.png";\n',
    "src/B.jsx": 'import ball from "./assets/Crystal-Ball.png";\n',
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  if (!existsSync(join(dir, "src/assets/Crystal-Ball.png"))) return t.skip("this filesystem tells the spellings apart");
  const { found } = oxlint(dir);
  assert.equal(found.length, 2);
  assert.equal(found.filter((d) => /and look .* \(quality \d+\/100\)/.test(d.message)).length, 1);
  assert.equal(found.filter((d) => d.message.includes("as warned where it's first used")).length, 1);
  assert.match(oxlintSummary(dir), /^slimdeer: 1 flagged image \(2 warnings\) could be 24 kB smaller in all/m);
  assert.equal(handled(slimdeer(dir, "--flagged").stdout).length, 1);
});

test("an image named in several files gets one full warning, then short ones, which below quality 80 give the review first too", () => {
  const files = {
    "src/A.jsx": 'import ball from "./assets/crystal-ball.png";\nexport const photo = "/photo.jpg";\n',
    "src/B.jsx": 'import ball from "./assets/crystal-ball.png";\nexport const photo = "/photo.jpg";\n',
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  const { found } = oxlint(dir);
  assert.equal(found.length, 4);
  assert.equal(found.filter((d) => /and look .* \(quality \d+\/100\)/.test(d.message)).length, 2);
  assert.equal(found.filter((d) => d.message.endsWith("as warned where it's first used. Run: npx oxlint-plugin-slimdeer src/assets/crystal-ball.png")).length, 1);
  assert.equal(found.filter((d) => d.message === "photo.jpg could be 64% smaller (235 kB → 85 kB), as warned where it's first used. Lossy, so see it first: npx oxlint-plugin-slimdeer --review public/photo.jpg; then, to shrink it, run: npx oxlint-plugin-slimdeer public/photo.jpg").length, 1);
  assert.match(oxlintSummary(dir), /^slimdeer: 2 flagged images \(4 warnings\) could be/m);
});

test("packages that share a cache folder each get their images measured", () => {
  const files = {
    "packages/a/package.json": "{}",
    "packages/a/src/A.jsx": 'import ball from "./ball.png";\n',
    "packages/b/package.json": "{}",
    "packages/b/src/B.jsx": "export const b = 1;\n",
    "packages/b/src/b.css": "body { background: url('./bg.png'); }\n",
  };
  const dir = project({ files, images: [] });
  mkdirSync(join(dir, "packages/a/src"), { recursive: true });
  cpSync(new URL("../example/src/assets/crystal-ball.png", import.meta.url), join(dir, "packages/a/src/ball.png"));
  cpSync(new URL("../example/src/assets/diagram.png", import.meta.url), join(dir, "packages/b/src/bg.png"));
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { cacheDir: "../../.slimdeer" } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  const stderr = oxlintSummary(dir, "packages");
  assert.match(stderr, /1 flagged image could be/);
  assert.match(stderr, /^  packages\/b\/src\/bg\.png .* used in packages\/b\/src\/b\.css$/m);
  // entries are formatted for Prettier: two-space JSON and a final newline
  const entry = readdirSync(join(dir, ".slimdeer")).find((name) => name.endsWith(".json"));
  assert.match(readFileSync(join(dir, ".slimdeer", entry), "utf8"), /^\{\n  "[\s\S]*\n\}\n$/);
});

test("a renamed plugin's disable comment counts, and the other file keeps its full warning", () => {
  const files = {
    "src/A.jsx": '// oxlint-disable-next-line img/compressible-image\nexport const a = "./assets/crystal-ball.png";\n',
    "src/B.jsx": 'export const b = "./assets/crystal-ball.png";\n',
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  const config = { jsPlugins: [{ name: "img", specifier: join(plugin, "src", "index.js") }], rules: { "img/compressible-image": "warn" } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  const { found } = oxlint(dir);
  assert.equal(found.length, 1);
  assert.match(found[0].message, /and look .* \(quality \d+\/100\)/);
  assert.match(oxlintSummary(dir), /^slimdeer: 1 flagged image could be/m);
});
