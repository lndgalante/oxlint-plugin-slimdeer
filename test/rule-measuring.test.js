// The rule under oxlint, end to end: measuring, and what it says when measuring fails, falls short or runs out of time.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { cacheDir, key, read, write } from "../src/cache.js";
import { floorLine } from "../src/rule.js";
import { board, broken, cutPhoto, eslint, eslintSummary, fade, flatJpeg, names, oxlint, oxlintSummary, plugin, slimdeer, project, starved, tight } from "./helpers.js";

// ESLint 9.34 added --concurrency, its worker threads
const [eslintMajor, eslintMinor] = JSON.parse(readFileSync(join(plugin, "node_modules", "eslint", "package.json"), "utf8")).version.split(".").map(Number);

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
    assert.equal(found.length, 1);
    assert.match(found[0].message, /this lint is incomplete.*EACCES/);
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

test("a damaged PNG nobody names is skipped, so it fails no lint at \"error\", and --check names it as one", () => {
  // a download cut short: the decoder stops before the end of the image data
  const cut = board().subarray(0, 8000);
  const dir = project({ files: { "src/code.js": "export const a = 1;\n", "src/cut.png": cut }, images: ["src/assets/crystal-ball.png"] });
  for (const config of [".oxlintrc.json", "eslint.config.js"]) {
    const file = join(dir, config);
    writeFileSync(file, readFileSync(file, "utf8").replace('["warn",', '["error",'));
  }
  for (const run of ["measured", "read from the cache"]) {
    for (const lint of [oxlint, eslint]) assert.deepEqual(lint(dir, "src").found, [], run);
  }
  const check = slimdeer(dir, "--check", "src");
  assert.equal(check.status, 2, check.stdout);
  assert.match(check.stderr, /^src\/cut\.png: a damaged PNG \(cut short in its IDAT chunk\)$/m);
  assert.match(check.stdout, /1 file slimdeer can't take \(see above\); to leave it out, run: .*--exclude src\/cut\.png/);
});

test("so is an image only slimdeer's decoder finds broken, or a JPEG cut short", () => {
  const photo = cutPhoto(1);
  const garbled = Buffer.from(photo);
  for (let i = 700; i < 5000; i += 3) garbled[i] = i;
  const images = {
    "src/data.png": broken(),
    "src/no-end.png": board().subarray(0, -12),
    "src/garbled.jpg": garbled,
    "src/half.jpg": cutPhoto(),
  };
  const dir = project({ files: { "src/code.js": "export const a = 1;\n", ...images }, images: ["src/assets/crystal-ball.png"] });
  const config = join(dir, ".oxlintrc.json");
  writeFileSync(config, readFileSync(config, "utf8").replace('["warn",', '["error",'));
  // exit 0, twice: measured, then read from the cache
  for (const run of ["measured", "cached"]) assert.deepEqual(oxlint(dir, "src").found, [], run);
  const check = slimdeer(dir, "--check", "src");
  assert.equal(check.status, 2, check.stdout);
  assert.match(check.stderr, /^src\/data\.png: slimdeer can't read this image, which may be damaged: Corrupt deflate stream/m);
  assert.match(check.stderr, /^src\/no-end\.png: slimdeer can't read this image, which may be damaged: unexpected end of file$/m);
  assert.match(check.stderr, /^src\/garbled\.jpg: slimdeer can't read this image, which may be damaged: /m);
  assert.match(check.stderr, /^src\/half\.jpg: a damaged JPEG \(cut short, so part of the picture is missing\)$/m);
  // the command it gives leaves them out
  assert.match(check.stdout, /4 files slimdeer can't take \(see above\); to leave them out, run: .*(?: --exclude src\/\S+){4}$/m);
  assert.equal(slimdeer(dir, "--check", "src", ...Object.keys(images).flatMap((image) => ["--exclude", image])).status, 1);
  // code that names one is told, as for any image slimdeer skips
  writeFileSync(join(dir, "src/code.js"), 'import "./half.jpg";\n');
  const named = oxlint(dir, "src");
  assert.deepEqual(named.found, []);
  assert.match(named.stderr, /^slimdeer: skipped src\/half\.jpg: a damaged JPEG \(cut short, so part of the picture is missing\)$/m);
});

// the engine's words for its two known bugs (known.js), as 0.6.4 cached them too, and a panic of another kind
const FLAT = "slimdeer couldn't compress this image: no such JPEG quality or table: Options { quality: 0, quant_table: Some(2), full_chroma: false, progressive: true }";

const PANIC = "slimdeer couldn't compress this image: unreachable (a bug in HeyDeer's slimdeer engine: please report it at https://github.com/heydeer/slimdeer/issues)";

// a panic's words now, as a known bug keeps them, and the engine's on an image whose data is broken
const STOPPED = "slimdeer couldn't compress this image: the engine stopped on this image (out of memory or a bug)";
const BROKEN = "slimdeer can't read this image, which may be damaged: Corrupt deflate stream. BadZlibHeader";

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
  // the engine can't read the third image, which is no bug of its own
  const other = join(dir, "src/assets/board.png");
  writeFileSync(other, broken());
  const once = (stderr, line) => stderr.split("\n").filter((each) => each === line).length;
  for (const run of ["measured", "read from the cache"]) {
    const { found, stderr } = oxlint(dir, "src");
    assert.deepEqual(found, [], run);
    for (const line of KNOWN) assert.equal(once(stderr, line), 1, `${run}\n${stderr}`);
    // the engine's own words only for the image it can't read
    assert.equal(once(stderr, `slimdeer: skipped src/assets/board.png: ${BROKEN}`), 1, `${run}\n${stderr}`);
    assert.deepEqual([stderr.includes(FLAT), stderr.includes(STOPPED), stderr.split(BROKEN).length], [false, false, 2], `${run}\n${stderr}`);
  }
  // the way out it gives works
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify({ jsPlugins: [join(plugin, "src", "index.js")], rules: { "slimdeer/compressible-image": ["warn", { target: 85, exclude: ["public/flat.jpg", "src/assets/fade.png"] }] } }));
  const { stderr } = oxlint(dir, "src");
  assert.doesNotMatch(stderr, /flat\.jpg|fade\.png/);
});

test("a failure 0.6.4 cached in the engine's words alone is measured again, then named as the known bug it is in the lint", () => {
  const files = { "src/A.jsx": NAMING, "public/flat.jpg": flatJpeg(), "src/assets/fade.png": fade() };
  const dir = project({ files, options: { target: 85 }, images: [] });
  // as any failure 0.6.4 to 0.6.9 kept, which may have been that machine's (out of memory)
  write(cacheDir(dir), key(flatJpeg(), 85), { skipped: FLAT, failed: true });
  write(cacheDir(dir), key(fade(), 85), { skipped: PANIC, failed: true });
  for (const run of ["measured", "read from the cache"]) {
    const { found, stderr } = oxlint(dir, "src");
    assert.deepEqual(found, [], run);
    if (run === "measured") assert.match(stderr, /^slimdeer: measuring 2 images/m);
    else assert.doesNotMatch(stderr, /^slimdeer: measur/m);
    for (const line of KNOWN) assert.ok(stderr.split("\n").includes(line), `${run}\n${stderr}`);
  }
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
  assert.deepEqual(read(join(dir, ".slimdeer"), key(fade(), 85)), { skipped: STOPPED, failed: true, known: "fade" });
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

test("an engine that stops on an image prevents publishing a partial list for named and unreferenced inputs", () => {
  for (const source of ['export const a = "/hero.png";', "export const a = 1;"]) {
    const dir = project({ files: { "src/code.js": source }, images: ["src/assets/heart.png", "public/hero.png"] });
    for (const config of [".oxlintrc.json", "eslint.config.js"]) {
      const file = join(dir, config);
      writeFileSync(file, readFileSync(file, "utf8").replace('["warn",', '["error",'));
    }
    const list = join(cacheDir(dir), "flagged.json");
    mkdirSync(cacheDir(dir), { recursive: true });
    for (const bin of ["oxlint/bin/oxlint", "eslint/bin/eslint.js"]) {
      writeFileSync(list, "{}");
      const result = starved(dir, join(plugin, "node_modules", bin), "--format", "json", "src");
      assert.equal(result.status, 1, result.stdout + result.stderr);
      const parsed = JSON.parse(result.stdout);
      const messages = parsed.diagnostics ?? parsed.flatMap((file) => file.messages);
      assert.equal(messages.length, 1, result.stdout);
      assert.match(messages[0].message, /this lint is incomplete.*hero\.png.*the engine stopped on this image/);
      assert.equal(existsSync(list), false);
    }
  }
});

test("both linters report a failed measurement at error severity and retire any previous selection", () => {
  const files = { "src/a.js": 'import a from "./assets/crystal-ball.png";\n', "src/b.js": 'import b from "./assets/crystal-ball.png";\n', "blocked": "file" };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  const settings = { slimdeer: { cacheDir: "blocked" } };
  const ox = join(dir, ".oxlintrc.json");
  writeFileSync(ox, JSON.stringify({ ...JSON.parse(readFileSync(ox, "utf8").replace('["warn",', '["error",')), settings }));
  const es = join(dir, "eslint.config.js");
  writeFileSync(es, readFileSync(es, "utf8").replace('["warn",', '["error",').replace("plugins:", `settings: ${JSON.stringify(settings)}, plugins:`));
  mkdirSync(cacheDir(dir), { recursive: true });
  const list = join(cacheDir(dir), "flagged.json");
  for (const bin of [join(plugin, "node_modules/oxlint/bin/oxlint"), join(plugin, "node_modules/eslint/bin/eslint.js")]) {
    writeFileSync(list, "{}");
    const result = spawnSync(process.execPath, [bin, "--format", "json", "src"], { cwd: dir, encoding: "utf8" });
    assert.equal(result.status, 1, result.stdout + result.stderr);
    const parsed = JSON.parse(result.stdout);
    const messages = parsed.diagnostics ?? parsed.flatMap((file) => file.messages);
    assert.equal(messages.filter(({ message }) => message.includes("this lint is incomplete")).length, 1, result.stdout);
    assert.equal(existsSync(list), false);
  }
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
