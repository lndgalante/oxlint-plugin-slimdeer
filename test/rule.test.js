// The rule under oxlint, end to end.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { cacheDir, key, write } from "../src/cache.js";
import { editor, eslintCommand } from "../src/linter.js";
import { commands, reviewSteps } from "../src/rule.js";
import { AGENTS } from "../src/setup.js";
import { columns, reviewCommand, shrinkCommand } from "../src/text.js";
import { eslint, handled, names, oxlint, oxlintSummary, plugin, slimdeer, project } from "./helpers.js";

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
  assert.match(stderr, /^slimdeer: to shrink the 4 flagged images in place \(lossy, so commit first\), run: npx oxlint-plugin-slimdeer --flagged --lint-id [a-f0-9]{24}$/m);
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
  for (const script of editors) assert.equal(editor(["node", script]), true, script);
  assert.equal(editor(["node", "/code/app/node_modules/oxlint/bin/oxlint", "--lsp"]), true);
  const commands = [
    "/code/yaml-language-server/node_modules/.bin/oxlint",
    "/code/my-language-service/node_modules/eslint/bin/eslint.js",
    "C:\\code\\eslint_d\\node_modules\\oxlint\\bin\\oxlint",
  ];
  for (const script of commands) assert.equal(editor(["node", script]), false, script);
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
  // ESLint's language server in VS Code, as editor() tells it by its script's name: here a stand-in that loads oxlint
  const server = join(dir, "server", "eslintServer.js");
  mkdirSync(dirname(server), { recursive: true });
  writeFileSync(server, `import(${JSON.stringify(pathToFileURL(join(plugin, "node_modules", "oxlint", "dist", "cli.js")).href)});\n`);
  const spy = ["--import", pathToFileURL(join(dir, "spy.mjs")).href];
  const lint = ["--format", "json", "src"];
  const found = ({ stdout }) => names({ found: JSON.parse(stdout).diagnostics.filter((d) => d.code.includes("compressible-image")) });
  const run = spawnSync(process.execPath, [...spy, server, ...lint], { cwd: dir, encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
  assert.equal(run.status, 0, run.stderr);
  assert.deepEqual(found(run), ["crystal-ball.png"]);
  assert.deepEqual(run.stderr.match(/^spare .*$/gm), ["spare 1"]);
  // the oxlint command, which has nothing else to do meanwhile, uses every core: started by an
  // extension in VS Code too, like a coding agent's lint, with ELECTRON_RUN_AS_NODE as the server has
  rmSync(join(dir, "node_modules"), { recursive: true, force: true });
  const command = spawnSync(process.execPath, [...spy, join(plugin, "node_modules", "oxlint", "bin", "oxlint"), ...lint], { cwd: dir, encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } });
  assert.equal(command.status, 0, command.stderr);
  assert.deepEqual(found(command), ["crystal-ball.png"]);
  assert.deepEqual(command.stderr.match(/^spare .*$/gm), ["spare 0"]);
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
