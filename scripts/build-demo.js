// Builds a self-contained static demo of `slimdeer --review` on `example/` (with originals and
// previews inside one folder) so it can be deployed directly to GitHub Pages with strict CSP hashes.
import assert from "node:assert/strict";
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { key } from "../src/cache.js";
import { dimensions, kind, transparent } from "../src/images.js";
import { marked } from "../src/marker.js";
import { measureAll } from "../src/measure.js";
import { previewName } from "../src/previews.js";
import { page } from "../src/review-page.js";
import { shrink } from "../src/shrink.js";
import { reviewCommand } from "../src/text.js";

const root = fileURLToPath(new URL("..", import.meta.url));
// In a folder this script built, which it may empty to build it again: any other folder given as
// --output is someone's, and is written only when it's new or empty.
export const MARKER = ".slimdeer-demo";

export async function buildDemo(outDir) {
  const dest = resolve(outDir);
  clean(dest);
  const work = mkdtempSync(join(tmpdir(), "slimdeer-demo-"));
  const app = join(work, "example");
  cpSync(join(root, "example"), app, { recursive: true, filter: (p) => !p.includes("node_modules") });

  try {
    const result = await measureAll(["."], { cwd: app, previewDir: dest, review: true });
    assert.equal(result.errors.length, 0, `demo measurement had errors: ${JSON.stringify(result.errors)}`);
    assert.ok(result.rows.length > 0, "demo found no compressible images in example/");

    const sorted = [...result.rows].sort((a, b) => (b.original - b.compressed) - (a.original - a.compressed) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    const cards = [];
    for (const row of sorted) {
      const bytes = readFileSync(row.file);
      const type = kind(bytes);
      const k = key(bytes, row.target);
      const afterName = previewName(k, type);
      const afterPath = join(dest, afterName);
      try {
        const existing = readFileSync(afterPath);
        if (existing.length !== row.compressed || !marked(existing)) throw new Error("regenerate");
      } catch {
        shrink(row.file, afterPath, row.target);
      }
      const beforeRel = join("originals", row.path);
      const beforePath = join(dest, beforeRel);
      mkdirSync(dirname(beforePath), { recursive: true });
      cpSync(row.file, beforePath);
      const [width, height] = dimensions(bytes, type);
      cards.push({
        paths: [row.path],
        excludes: [row.path],
        files: [row.file],
        rows: [row],
        before: beforeRel.split(/[/\\]/).map(encodeURIComponent).join("/"),
        after: afterName,
        width,
        height,
        alpha: transparent(bytes, type),
        original: row.original,
        compressed: row.compressed,
        outcome: row.outcome,
        score: row.score,
        target: row.target,
        type,
        total: { original: row.original, compressed: row.compressed },
      });
    }

    const now = new Date();
    const two = (n) => String(n).padStart(2, "0");
    const date = `${now.getUTCFullYear()}-${two(now.getUTCMonth() + 1)}-${two(now.getUTCDate())} ${two(now.getUTCHours())}:${two(now.getUTCMinutes())} UTC`;
    const html = page(
      {
        cwd: "example",
        date,
        target: undefined,
        cards,
        declined: result.declined,
        missed: result.missed,
        errors: [],
        settings: {},
        hint: reviewCommand([], { format: "webp" }, "linux"),
      },
      "linux",
    );
    writeFileSync(join(dest, "index.html"), html);
    writeFileSync(join(dest, ".nojekyll"), "");
    return { dest, cards: cards.length };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Makes `dest` an empty folder marked as this script's: one that isn't there, is empty, or holds the
 * marker of an earlier build. Anything else (a link, a file, `--output .`) is refused, untouched.
 */
function clean(dest) {
  let entries;
  try {
    const stat = lstatSync(dest);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error(`${dest} isn't a folder of its own: give --output a new or empty folder`);
    entries = readdirSync(dest);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    entries = [];
  }
  if (entries.length && !entries.includes(MARKER)) throw new Error(`${dest} holds files this script didn't build: give --output a new or empty folder`);
  for (const entry of entries) rmSync(join(dest, entry), { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  writeFileSync(join(dest, MARKER), "Built by scripts/build-demo.js, which empties this folder to build it again.\n");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  let out = join(root, "dist-demo");
  if (args[0] === "--output" && args[1]) out = args[1];
  else assert.equal(args.length, 0, "usage: node scripts/build-demo.js [--output DIRECTORY]");
  const built = await buildDemo(out);
  console.log(`Built interactive review demo (${built.cards} images) in ${built.dest}`);
}
