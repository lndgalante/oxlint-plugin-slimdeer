// --check --json as a contract: `schema` comes first, and every field the rule's docs list (JSON, and
// Its JSON for --format) is in a sample report with the type they give it. The lists below are the
// docs' tables, field by field; a field added to the report goes in both. Every image here is
// measured already, in the cache, so the engine doesn't run.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { cacheDir, convertKey, key, write } from "../src/cache.js";
import { mark } from "../src/marker.js";
import { fade, flatJpeg, plugin, project, slimdeer } from "./helpers.js";

// the fields of both tables, by the docs' names: `[]` for an array and each of its items
const BOTH = {
  schema: "number",
  version: "string",
  "options.target": "string or number",
  "options.minSavedBytes": "number",
  "options.minSavedPercent": "number",
  "options.exclude[]": "array of strings",
  "options.cacheDir": "string or null",
  "counts.checked": "number",
  "counts.measured": "number",
  "counts.cached": "number",
  "counts.skipped": "number",
  "counts.packages": "number",
  "counts.errors": "number",
  "totals.images": "number",
  "totals.original": "bytes",
  "totals.compressed": "bytes",
  "totals.saved": "bytes",
  "totals.percent": "number",
  "images[]": "array",
  "images[].file": "string",
  "images[].package": "string",
  "images[].original": "bytes",
  "images[].compressed": "bytes",
  "images[].saved": "bytes",
  "images[].percent": "number",
  "images[].looks": "string",
  "leftOut[]": "array",
  "leftOut[].file": "string",
  "leftOut[].reason": "string",
  "leftOut[].bug": "string",
  "declined[]": "array",
  "declined[].file": "string",
  "declined[].original": "bytes",
  "declined[].quality": "number",
  "missed[]": "array",
  "missed[].file": "string",
  "missed[].original": "bytes",
  "missed[].quality": "number",
  "errors[]": "array",
  "errors[].file": "string",
  "errors[].message": "string",
  "builds[]": "array",
  "builds[].folder": "string",
  "builds[].images": "number",
};
// the docs' JSON table
const PLAIN = { ...BOTH, "images[].outcome": "string", "images[].quality": "number or null" };
// the docs' Its JSON table
const FORMAT = {
  ...BOTH,
  "options.format": "string",
  "totals.sameFormat": "bytes",
  "totals.savedMore": "bytes",
  "images[].output": "string",
  "images[].quality": "number",
  "images[].sameFormat.compressed": "bytes or null",
  "images[].sameFormat.outcome": "string",
  "images[].sameFormat.quality": "number or null",
  "images[].sameFormat.savedMore": "bytes",
  "images[].sameFormat.percentMore": "number",
  "images[].namedIn[]": "array",
  "images[].namedIn[].file": "string",
  "images[].namedIn[].line": "number",
  "images[].namedIn[].text": "string",
  "notWorthIt[]": "array",
  "notWorthIt[].file": "string",
  "notWorthIt[].original": "bytes",
  "notWorthIt[].compressed": "bytes",
  "notWorthIt[].sameFormat.compressed": "bytes or null",
  "notWorthIt[].sameFormat.outcome": "string",
  "notWorthIt[].sameFormat.quality": "number or null",
  "existing[]": "array",
  "existing[].file": "string",
  "existing[].output": "string",
};
// the one field only some items of its list have, as Its JSON says: `bug`, on a known bug's image
const SOME = new Set(["leftOut[].bug"]);

/** The JSON --check prints in `cwd` with `args`, which must be one line. */
function report(cwd, ...args) {
  const run = spawnSync(process.execPath, [join(plugin, "bin/slimdeer.js"), "--check", "--json", ...args], { cwd, encoding: "utf8", timeout: 60_000 });
  assert.equal(run.error, undefined, run.error?.message);
  assert.equal(run.stdout.split("\n").length, 2, run.stdout);
  return JSON.parse(run.stdout);
}

const ball = readFileSync(join(plugin, "example/src/assets/crystal-ball.png"));
// what slimdeer 0.3.1 says of a PNG's fade to transparent at an explicit target
const PANIC = "slimdeer couldn't compress this image: unreachable (a bug in HeyDeer's slimdeer engine: please report it at https://github.com/heydeer/slimdeer/issues)";
let made = 0;

/**
 * A PNG at `path` in `dir`, different from every other one made here, measured already: in its own
 * format at `target` as `own` says ({ saved, outcome, score }), and as WebP at its equal target as
 * `copy` says, if given ({ saved, outcome, score }). Returns its bytes.
 */
function measured(dir, path, { own = { saved: 20000, outcome: "hit", score: 87 }, copy, target }) {
  const image = Buffer.concat([ball, Buffer.alloc(++made)]);
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), image);
  const original = image.length;
  write(cacheDir(dir), key(image, target), { original, compressed: original - own.saved, outcome: own.outcome, score: own.score });
  const equal = target ?? (own.outcome === "hit" ? own.score : 100);
  if (copy) write(cacheDir(dir), convertKey(image, equal, "webp"), { format: "webp", original, compressed: original - copy.saved, outcome: copy.outcome ?? "hit", score: copy.score, target: equal });
  return image;
}

let built;

/**
 * A project with an image for every list --check --json has, with and without --format: listed,
 * named in code or not, lossless, a copy that saves too little, one whose place is taken, one the floor turns down, one
 * whose copy misses, one already shrunk, a known bug, a file that isn't an image, Gatsby's build
 * output, and in other/ one that misses --target 85 and one the other known bug keeps from it.
 * `other/` is left out of the runs at the automatic target.
 */
function sample() {
  if (built) return built;
  const dir = project({ images: [], files: { "package.json": '{"dependencies":{"gatsby":"^5.14.0"}}', "src/App.jsx": 'import ball from "./assets/listed.png";\n', "bad.png": "not an image" } });
  measured(dir, "src/assets/listed.png", { copy: { saved: 30000, score: 88 } });
  measured(dir, "src/assets/unnamed.png", { copy: { saved: 30000, score: 88 } });
  measured(dir, "src/assets/lossless.png", { own: { saved: 20000, outcome: "lossless", score: 100 }, copy: { saved: 21000, score: 100 } });
  measured(dir, "src/assets/existing.png", { copy: { saved: 30000, score: 88 } });
  writeFileSync(join(dir, "src/assets/existing.webp"), "someone's file");
  measured(dir, "src/assets/declined.png", { own: { saved: 20000, outcome: "miss", score: 64.2 } });
  measured(dir, "src/assets/close.png", { own: { saved: 20000, outcome: "hit", score: 87.3 }, copy: { saved: 26000, outcome: "miss", score: 87.1 } });
  writeFileSync(join(dir, "src/assets/shrunk.png"), mark(ball));
  const flat = flatJpeg();
  writeFileSync(join(dir, "src/assets/flat.jpg"), flat);
  write(cacheDir(dir), key(flat), { skipped: "slimdeer couldn't compress this image: no such JPEG quality or table: Options { quality: 0, quant_table: Some(2), full_chroma: false, progressive: true }", failed: true, known: "flat" });
  measured(dir, "public/built.png", {});
  const missed = measured(dir, "other/missed.png", {});
  write(cacheDir(dir), key(missed, 85), { original: missed.length, compressed: missed.length - 20000, outcome: "miss", score: 81.6 });
  const faded = fade();
  writeFileSync(join(dir, "other/fade.png"), faded);
  write(cacheDir(dir), key(faded, 85), { skipped: PANIC, failed: true, known: "fade" });
  built = {
    plain: [report(dir, "--exclude", "other"), report(dir, "other", "--target", "85", "--cache-dir", ".slimdeer")],
    format: [report(dir, "--format", "webp", "--exclude", "other")],
  };
  return built;
}

/** Each field in `reports` by the docs' name, with every value it has there. */
function fieldsOf(reports) {
  const fields = new Map();
  const walk = (value, prefix) => {
    for (const [name, field] of Object.entries(value)) {
      const path = prefix ? `${prefix}.${name}` : name;
      if (Array.isArray(field)) {
        fields.set(`${path}[]`, [...(fields.get(`${path}[]`) ?? []), field]);
        for (const item of field) if (item && typeof item === "object") walk(item, `${path}[]`);
      } else if (field && typeof field === "object") walk(field, path);
      else fields.set(path, [...(fields.get(path) ?? []), field]);
    }
  };
  for (const each of reports) walk(each, "");
  return fields;
}

/** Whether `value` is of `type`, as the docs' tables word types. */
function is(type, value) {
  if (type === "array") return Array.isArray(value);
  if (type === "array of strings") return Array.isArray(value) && value.every((item) => typeof item === "string");
  return type.split(" or ").some((one) => (one === "null" ? value === null : one === "bytes" ? Number.isInteger(value) : typeof value === one));
}

/** The fields the table under `heading` in `docPath` lists, with their types. */
function documented(docPath, heading) {
  const docs = readFileSync(join(plugin, docPath), "utf8");
  const start = docs.search(new RegExp(`^${heading}\\r?$`, "m"));
  assert.ok(start >= 0, `${docPath} ${heading}`);
  const section = docs.slice(start + heading.length).split(/^#/m)[0];
  const fields = {};
  for (const row of section.split(/\r?\n/).filter((line) => line.startsWith("| `"))) {
    const [names, types] = row.split(/(?<!\\)\|/).slice(1, 3);
    const each = [...names.matchAll(/`([^`]+)`/g)].map(([, name]) => name);
    // one type for every field the row names, or one each
    const kinds = types.replaceAll("`", "").trim().split(", ");
    assert.ok(kinds.length === 1 || kinds.length === each.length, row);
    each.forEach((name, i) => (fields[name] = kinds[kinds.length === 1 ? 0 : i]));
  }
  return fields;
}

test("--check --json starts with schema 1, with and without --format", () => {
  const { plain, format } = sample();
  for (const each of [...plain, ...format]) {
    assert.equal(Object.keys(each)[0], "schema");
    assert.equal(each.schema, 1);
  }
  assert.equal(format[0].options.format, "webp");
});

test("a sample report has every field the docs list for --check --json, of the type they give, and no other", () => {
  const { plain, format } = sample();
  for (const [reports, fields, some] of [[plain, PLAIN, new Set()], [format, FORMAT, SOME]]) {
    const found = fieldsOf(reports);
    // a field that disappears, or one added without a word in the docs
    assert.deepEqual([...found.keys()].sort(), Object.keys(fields).sort());
    for (const [name, values] of found) {
      for (const value of values) assert.ok(is(fields[name], value), `${name}: ${JSON.stringify(value)} isn't ${fields[name]}`);
    }
    // and in every item of the list it's in, not just one: a field gone from some rows is gone too
    const items = (list) => found.get(list).reduce((sum, each) => sum + each.length, 0);
    for (const name of Object.keys(fields)) {
      const list = name.replace(/\[\]$/, "").match(/^(.*\[\])/)?.[1];
      if (list && !some.has(name)) assert.equal(found.get(name).length, items(list), `${name} is missing from some of ${list}`);
    }
  }
  // both known bugs, each with its own report's link
  assert.deepEqual(plain.flatMap((each) => each.leftOut.map(({ file, bug }) => [file, bug])), [
    ["src/assets/flat.jpg", "https://github.com/heydeer/slimdeer/pull/10"],
    ["other/fade.png", "https://github.com/heydeer/slimdeer/pull/9"],
  ]);
  // each list has something in it, so the fields of its items were seen
  const lists = (reports) => [...fieldsOf(reports)].filter(([name]) => name.endsWith("[]") && name !== "options.exclude[]");
  for (const [name, values] of [...lists(plain), ...lists(format)]) assert.ok(values.some((list) => list.length), name);
});

test("the docs' tables for --check --json list the fields above, with the same types", () => {
  assert.deepEqual(documented("docs/cli.md", "### JSON"), PLAIN);
  assert.deepEqual(documented("docs/webp-avif.md", "### Its JSON"), FORMAT);
});

// -o --json's fields, by the docs' names (JSON with -o)
const OUT = {
  schema: "number",
  version: "string",
  input: "string",
  output: "string",
  outcome: "string or null",
  score: "number or null",
  original: "bytes or null",
  compressed: "bytes or null",
  copiedAsIs: "boolean",
  kept: "string or null",
  error: "string or null",
};

test("-o --json has every field the docs list for it, schema first, of the type they give, and no other", () => {
  // the command's own output over another file, and a file that isn't an image: the engine doesn't run
  const dir = project({ images: [], files: { "shrunk.png": mark(fade()), "other.png": fade(), "notes.png": "not an image" } });
  const documents = [["shrunk.png", "other.png"], ["notes.png", "out.png"]].map(([input, output]) => JSON.parse(slimdeer(dir, input, "-o", output, "--json").stdout));
  assert.deepEqual(documented("docs/cli.md", "### JSON with -o"), OUT);
  for (const each of documents) {
    assert.deepEqual(Object.keys(each), Object.keys(OUT));
    for (const [name, value] of Object.entries(each)) assert.ok(is(OUT[name], value), `${name}: ${JSON.stringify(value)} isn't ${OUT[name]}`);
  }
  assert.deepEqual(documents.map(({ outcome, copiedAsIs, error }) => [outcome, copiedAsIs, error]), [["marked", true, null], [null, false, "not a PNG or JPEG"]]);
  assert.match(documents[0].kept, /^node_modules\/\.cache\/slimdeer\/originals\/[0-9a-f]{16}\/other\.png$/);
});
