import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { name, version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const npm = process.env.npm_execpath;
// pnpm and bun set npm_execpath to their own binary, which this script can't run with node.
assert.ok(npm && /npm-cli\.[cm]?js$/.test(npm), "Run this check with npm: npm run check:package");
const published = process.argv.includes("--published");
// the ESLint-named wrapper, released with each version and pinned to it exactly
const wrapperDir = join(root, "packages", "eslint-plugin-slimdeer");
const wrapper = JSON.parse(readFileSync(join(wrapperDir, "package.json"), "utf8"));
assert.equal(wrapper.version, version, "packages/eslint-plugin-slimdeer has the same version (npm version runs scripts/sync-version.js)");
assert.equal(wrapper.dependencies?.[name], version, `eslint-plugin-slimdeer depends on exactly ${name}@${version}`);

const work = mkdtempSync(join(tmpdir(), "slimdeer-package-"));
const app = join(work, "consumer");
const npmArgs = ["--cache", join(work, "npm-cache"), ...(published ? [] : ["--offline"]), "--ignore-scripts", "--no-audit", "--no-fund"];
try {
  let source = `${name}@${version}`;
  let wrapperSource = `${wrapper.name}@${version}`;
  if (!published) {
    const [packed] = JSON.parse(run(npm, [...npmArgs, "pack", "--json", "--pack-destination", work], root));
    source = join(work, packed.filename);
    // npm on Linux packs the same files about 14 kB bigger than on macOS (0.6.5: 2,006,908 against 1,993,001)
    assert.ok(packed.size <= 2_100_000, `the tarball is ${packed.size} bytes, over the 2,100,000 limit`);
    const stray = packed.files.map((file) => file.path).filter((path) => /^(legacy|packages|test|docs|example|bench)\//.test(path));
    assert.deepEqual(stray, [], "the tarball holds no legacy, packages, test, docs, example or bench files");
    // skills installers find the agent skill in node_modules as well as in the repository
    assert.ok(packed.files.some((file) => file.path === "skills/oxlint-plugin-slimdeer/SKILL.md"), "the tarball holds the agent skill, skills/oxlint-plugin-slimdeer/SKILL.md");
    const [packedWrapper] = JSON.parse(run(npm, [...npmArgs, "pack", "--json", "--pack-destination", work], wrapperDir));
    wrapperSource = join(work, packedWrapper.filename);
    assert.deepEqual(packedWrapper.files.map((file) => file.path).sort(), ["LICENSE", "README.md", "bin.js", "index.d.ts", "index.js", "package.json"], "the wrapper's tarball holds exactly its six files");
  }
  mkdirSync(join(app, "src"), { recursive: true });
  writeFileSync(join(app, "package.json"), JSON.stringify({ private: true, type: "module" }));
  // Keep the consumer independent of the checkout, without fetching optional linter peers.
  // both at once, so the wrapper's exact pin is met by this package rather than fetched
  run(npm, [...npmArgs, "install", "--legacy-peer-deps", "--package-lock=false", source, wrapperSource]);
  const installed = join(app, "node_modules", name);
  const template = readFileSync(join(root, "src/images.yml"), "utf8").replaceAll("\r\n", "\n");
  assert.equal(command("--init", "--ci").replaceAll("\r\n", "\n"), template, "the installed CLI previews the complete workflow");
  assert.ok(!readdirSync(app).includes(".github"), "preview creates no workflow");
  command("--init", "--ci", "--write");
  assert.equal(readFileSync(join(app, ".github/workflows/images.yml"), "utf8"), template, "the installed workflow matches the preview");
  assert.ok(statSync(join(installed, "src/index.d.ts")).isFile(), "the package includes its types");
  assert.ok(statSync(join(installed, "src/api.d.ts")).isFile(), "the package includes its API's types");
  // A consumer may disable automatic ambient types. Resolve declarations through the tarball's
  // exports and supply only the development toolchain from the checkout.
  writeFileSync(join(app, "tsconfig.json"), JSON.stringify({
    compilerOptions: { module: "NodeNext", target: "ES2022", strict: true, noEmit: true, types: [], typeRoots: [join(root, "node_modules/@types")] },
    files: ["check.ts"],
  }));
  writeFileSync(join(app, "check.ts"), `import { compress, marked, close, type CompressResult } from "${name}/api";
const result: CompressResult = await compress(new Uint8Array(), { target: 85 });
const bytes: import("node:buffer").Buffer = result.output;
const recognized: boolean = marked(bytes);
await close();`);
  run(join(root, "node_modules/typescript/bin/tsc"), ["--project", "tsconfig.json"]);
  assert.deepEqual(readdirSync(join(installed, "engine")).sort(), [
    "BLOOD_LICENSE.txt", "README.md", "THIRD_PARTY_LICENSES.txt", "blood.wasm", "codecs.wasm", "provenance.json",
  ], "the package includes both production modules, provenance and licenses");
  assert.match(readFileSync(join(installed, "engine/BLOOD_LICENSE.txt"), "utf8"), /Copyright \(c\) 2026 Anomaly/);
  assert.deepEqual(readdirSync(join(installed, "skills"), { recursive: true }).sort(), ["oxlint-plugin-slimdeer", join("oxlint-plugin-slimdeer", "SKILL.md")], "the skills folder holds exactly the agent skill");
  assert.match(readFileSync(join(installed, "skills", "oxlint-plugin-slimdeer", "SKILL.md"), "utf8"), /^---\r?\nname: oxlint-plugin-slimdeer\r?\n/, "the agent skill starts with its name");
  assert.ok(!readdirSync(installed).includes("legacy"), "the package has no legacy folder");
  // The codecs use HeyDeer's slimdeer, and MIT asks that its copyright notice go with every copy
  assert.match(readFileSync(join(installed, "LICENSE"), "utf8"), /^Copyright \(c\) 2026 The slimdeer contributors/m, "the installed LICENSE is missing the engine's notice: Copyright (c) 2026 The slimdeer contributors");
  writeFileSync(join(app, "check.mjs"), `import assert from "node:assert/strict";
import plugin from ${JSON.stringify(name)};
assert.equal(plugin.meta.version, ${JSON.stringify(version)});
assert.equal(typeof plugin.rules["compressible-image"].create, "function");
`);
  run(join(app, "check.mjs"));
  // the API (docs/api.md), on its own export, with the bundled engine
  writeFileSync(join(app, "api.mjs"), `import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compress, marked } from ${JSON.stringify(`${name}/api`)};
const input = readFileSync(${JSON.stringify(join(root, "example", "src", "assets", "crystal-ball.png"))});
const result = await compress(input, { target: 80 });
assert.equal(result.outcome, "hit");
assert.ok(result.compressed < input.length && marked(result.output));
`);
  run(join(app, "api.mjs"));
  // Run the sequential example exactly as a reader would, against the installed export.
  const docs = readFileSync(join(root, "docs", "api.md"), "utf8").replaceAll("\r\n", "\n");
  const example = docs.split("## Process a folder")[1].split("```js\n")[1].split("```")[0];
  const diagram = join(app, "public", "diagram.png");
  const sourceDiagram = join(root, "example", "src", "assets", "diagram.png");
  mkdirSync(join(app, "public"));
  copyFileSync(sourceDiagram, diagram);
  writeFileSync(join(app, "public", "notes.txt"), "not an image");
  writeFileSync(join(app, "folder.mjs"), example);
  assert.match(run(join(app, "folder.mjs")), /^public[\\/]diagram\.png [1-9]\d* bytes smaller\s*$/);
  assert.deepEqual(readFileSync(diagram), readFileSync(sourceDiagram), "the API example leaves files alone");
  assert.equal(command("--version").trim(), version, "the installed CLI shim works");
  assert.equal(run(npm, [...npmArgs, "exec", "--no", "--", "slimdeer", "--version"]).trim(), version, "the short slimdeer CLI alias works");
  assert.equal(run(npm, [...npmArgs, "exec", "--no", "--", wrapper.name, "--version"]).trim(), version, "the wrapper's CLI works");

  writeFileSync(join(app, ".oxlintrc.json"), JSON.stringify({
    jsPlugins: [name],
    rules: { "slimdeer/compressible-image": ["warn", { measure: "never" }] },
  }));
  writeFileSync(join(app, "eslint.config.js"), `import slimdeer from ${JSON.stringify(name)};
export default [{ plugins: { slimdeer }, rules: { "slimdeer/compressible-image": ["warn", { measure: "never" }] } }];
`);
  writeFileSync(join(app, "eslint.wrapper.config.js"), `import slimdeer from ${JSON.stringify(wrapper.name)};
export default [slimdeer.configs.recommended, { rules: { "slimdeer/compressible-image": ["warn", { measure: "never" }] } }];
`);
  writeFileSync(join(app, "src", "app.js"), 'export const image = "./image.png";\n');
  const image = join(app, "src", "image.png");
  copyFileSync(join(root, "example", "src", "assets", "crystal-ball.png"), image);
  const before = readFileSync(image);
  checkImages(1);
  assert.deepEqual(readFileSync(image), before, "--check leaves image bytes unchanged");
  const cache = join(app, "node_modules", ".cache", "slimdeer");
  assert.ok(readdirSync(cache).some((file) => /^[a-f0-9]{64}\.json$/.test(file)), "--check warms the shared cache");
  assert.ok(!readdirSync(cache).includes("flagged.json"), "--check does not create a lint manifest");
  assert.equal(oxlintWarnings(), 1, "oxlint reads measurements from --check without running the engine");
  assert.equal(eslintWarnings(), 1, "ESLint reads measurements from --check without running the engine");
  assert.equal(eslintWarnings("eslint.wrapper.config.js"), 1, "ESLint warns through the wrapper's recommended config");
  // A shrunk image is left out of copies, so the copy is made before the shrink.
  const copy = join(app, "src", "image.webp");
  command("--format", "webp", "src/image.png");
  const webp = readFileSync(copy);
  assert.ok(webp.subarray(0, 4).toString("latin1") === "RIFF" && webp.subarray(8, 12).toString("latin1") === "WEBP", "--format webp writes a WebP file");
  assert.ok(webp.length < before.length, `the WebP copy is ${webp.length} bytes, not smaller than the ${before.length} byte PNG`);
  assert.deepEqual(readFileSync(image), before, "--format webp leaves the PNG unchanged");
  command("--format", "webp", "src/image.png");
  assert.deepEqual(readFileSync(copy), webp, "a second --format webp run leaves the copy unchanged");
  checkImages(1);
  assert.equal(oxlintWarnings(), 1, "the WebP copy does not change the oxlint count");
  assert.equal(eslintWarnings(), 1, "the WebP copy does not change the ESLint count");
  command("--review", "src/image.png");
  const review = join(cache, "review");
  const page = readFileSync(join(review, "index.html"), "utf8");
  const proof = /--reviewed ([a-f0-9]{32}) src\/image\.png<\/pre>/.exec(page)?.[1];
  assert.ok(proof, "the installed preview offers a command bound to the original and preview");
  const previews = readdirSync(review).filter((file) => /^[a-f0-9]{64}\.png$/.test(file));
  assert.equal(previews.length, 1);
  const expected = readFileSync(join(review, previews[0]));
  assert.deepEqual(readFileSync(image), before, "--review leaves the input unchanged");
  command("--reviewed", proof, "src/image.png");
  assert.deepEqual(readFileSync(image), expected, "the copied command writes exactly the previewed bytes");
  assert.ok(statSync(image).size < before.length, "the installed command compresses the image with its bundled engine");
  checkImages(0);
  assert.equal(oxlintWarnings(), 0, "oxlint recognizes the compressed image");
  assert.equal(eslintWarnings(), 0, "ESLint recognizes the compressed image");
  // Simulate an isolated install. Only the wrapper can resolve its private dependency.
  const wrapperPath = join(app, "node_modules", wrapper.name);
  mkdirSync(join(wrapperPath, "node_modules"), { recursive: true });
  renameSync(installed, join(wrapperPath, "node_modules", name));
  renameSync(join(app, "eslint.config.js"), join(app, "old.config.js"));
  writeFileSync(join(app, "package.json"), JSON.stringify({ private: true, type: "module", devDependencies: { eslint: "*", [wrapper.name]: version } }));
  run(join(wrapperPath, "bin.js"), ["--init", "--write"]);
  assert.match(readFileSync(join(app, "eslint.config.mjs"), "utf8"), /from "eslint-plugin-slimdeer"/);
  const resolved = JSON.parse(run(join(root, "node_modules", "eslint", "bin", "eslint.js"), ["--print-config", "src/app.js"]));
  assert.equal(resolved.rules["slimdeer/compressible-image"][0], 1, "the generated rule applies to the consumer's file");
  assert.equal(eslintWarnings(), 0, "generated config runs with only the ESLint wrapper available");
  console.log(`${published ? "Published package" : "Package"} check passed: ${name}@${version} and ${wrapper.name}@${version}, import, typed API, CLI, PR workflow, WASM, agent skill, WebP copy, oxlint, ESLint and the isolated wrapper.`);
} finally {
  rmSync(work, { recursive: true, force: true });
}

function command(...args) {
  return run(npm, [...npmArgs, "exec", "--no", "--", name, ...args]);
}

function checkImages(status) {
  return run(npm, [...npmArgs, "exec", "--no", "--", name, "--check", "src"], app, status);
}

function oxlintWarnings() {
  const result = JSON.parse(run(join(root, "node_modules", "oxlint", "bin", "oxlint"), ["--format", "json", "src"]));
  return result.diagnostics.filter((item) => item.code.includes("compressible-image")).length;
}

function eslintWarnings(config) {
  const result = JSON.parse(run(join(root, "node_modules", "eslint", "bin", "eslint.js"), [...(config ? ["--config", config] : []), "--format", "json", "src"]));
  return result.flatMap((file) => file.messages).filter((item) => item.ruleId === "slimdeer/compressible-image").length;
}

function run(script, args = [], cwd = app, status = 0) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8", timeout: 120_000 });
  assert.equal(result.status, status, `${script} ${args.join(" ")}\n${result.error ?? ""}\n${result.stderr}\n${result.stdout}`);
  return result.stdout;
}
