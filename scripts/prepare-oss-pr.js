// Prepares a hand-inspected, zero-dependency image optimization PR for an open-source repository:
// filters to "looks identical" images (SSIMULACRA2 >= 90 or lossless by default), builds a local
// interactive before/after review bundle for visual inspection, drafts a factual Markdown PR body,
// and optionally shrinks only those qualifying files in place with `--apply`.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { key } from "../src/cache.js";
import { dimensions, kind, transparent } from "../src/images.js";
import { code, table } from "../src/markdown.js";
import { marked } from "../src/marker.js";
import { measureAll } from "../src/measure.js";
import { previewName } from "../src/previews.js";
import { page } from "../src/review-page.js";
import { shrink } from "../src/shrink.js";
import { count, quote, size, smaller } from "../src/text.js";
import { VERSION } from "../src/version.js";

export async function prepareOssPr({ repoDir, paths = ["."], outDir, minScore = 90, maxFiles = 25, apply = false }) {
  const cwd = resolve(repoDir);
  const dest = resolve(outDir ?? join(tmpdir(), `slimdeer-oss-pr-${basename(cwd)}`));
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });

  const measured = await measureAll(paths, { cwd, previewDir: dest, review: true });
  const qualified = measured.rows
    .filter((row) => row.outcome === "lossless" || Math.round(row.score) >= minScore)
    .sort((a, b) => (b.original - b.compressed) - (a.original - a.compressed) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, maxFiles);

  const cards = [];
  for (const row of qualified) {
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
    if (apply) {
      shrink(row.file, row.file, row.target, dest);
    }
  }

  const now = new Date();
  const two = (n) => String(n).padStart(2, "0");
  const date = `${now.getUTCFullYear()}-${two(now.getUTCMonth() + 1)}-${two(now.getUTCDate())} ${two(now.getUTCHours())}:${two(now.getUTCMinutes())} UTC`;
  if (cards.length > 0) {
    const html = page(
      {
        cwd: basename(cwd),
        date,
        target: undefined,
        cards,
        declined: 0,
        missed: 0,
        errors: [],
        settings: {},
      },
      "linux",
    );
    writeFileSync(join(dest, "index.html"), html);
  }

  const prBody = formatPrBody(qualified, { minScore });
  const prBodyPath = join(dest, "pr-body.md");
  writeFileSync(prBodyPath, prBody);

  return {
    dest,
    reviewHtml: cards.length > 0 ? join(dest, "index.html") : null,
    prBodyPath,
    prBody,
    totalFound: measured.rows.length,
    qualified,
    applied: apply ? qualified.map((r) => r.path) : [],
  };
}

function formatPrBody(rows, { minScore }) {
  if (rows.length === 0) {
    return `No compressible PNG or JPEG images met the SSIMULACRA2 >= ${minScore} threshold.\n`;
  }
  const totalOriginal = rows.reduce((sum, r) => sum + r.original, 0);
  const totalCompressed = rows.reduce((sum, r) => sum + r.compressed, 0);
  const saved = totalOriginal - totalCompressed;
  const pct = smaller(totalOriginal, totalCompressed);
  const quotedPaths = rows.map((r) => quote(r.path, "linux")).join(" ");

  const tableRows = rows.map((row) => {
    const quality = row.outcome === "lossless" ? "lossless" : `${Math.round(row.score)}/100`;
    const rowSaved = row.original - row.compressed;
    return [
      code(row.path),
      `${row.original.toLocaleString("en-US")} B (${size(row.original)})`,
      `${row.compressed.toLocaleString("en-US")} B (${size(row.compressed)})`,
      `−${size(rowSaved)} (−${smaller(row.original, row.compressed)}%)`,
      quality,
    ];
  });

  const lines = [
    `Compresses ${count(rows.length, "static image")} in place (**${size(totalOriginal)} → ${size(totalCompressed)}**, saving **${size(saved)} / ${pct}%**) with no changes to dimensions, filenames, formats, or dependencies.`,
    "",
    `- Every image included here was filtered to **SSIMULACRA2 >= ${minScore}/100** ("looks identical" at 1:1) or lossless, and visually inspected side by side before opening this PR.`,
    "- No `package.json`, lockfile, or build configuration files are modified.",
    "",
    table(["Image", "Before", "After", "Saved", "Quality (SSIMULACRA2)"], tableRows),
    "",
    "<details>",
    "<summary>How these measurements were produced</summary>",
    "",
    `Measured locally in WebAssembly with [oxlint-plugin-slimdeer](https://github.com/lndgalante/oxlint-plugin-slimdeer) v${VERSION} (powered by [slimdeer](https://github.com/heydeer/slimdeer)):`,
    "",
    "```bash",
    `npx oxlint-plugin-slimdeer@${VERSION} --check ${quotedPaths}`,
    "```",
    "</details>",
    "",
    "<!--",
    "Author checklist before opening PR:",
    "1. Open index.html in the output directory and inspect every card at 100% and 200% zoom (hold Space to flicker).",
    "2. Delete this HTML comment block before posting if you prefer, though GitHub hides it.",
    "3. After merge, optional 1-line follow-up if maintainers found it useful:",
    "   \"Glad that helped! If you ever want future PRs checked automatically with zero npm dependencies, there's a 6-line read-only GitHub Action (`uses: lndgalante/oxlint-plugin-slimdeer@v0`).\"",
    "-->",
    "",
  ];
  return lines.join("\n");
}

function parseCli(argv) {
  const opts = { paths: [], minScore: 90, maxFiles: 25, apply: false, outDir: undefined };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--out" && argv[i + 1]) opts.outDir = argv[++i];
    else if (arg === "--min-score" && argv[i + 1]) opts.minScore = Number(argv[++i]);
    else if (arg === "--max-files" && argv[i + 1]) opts.maxFiles = Number(argv[++i]);
    else if (arg === "--help" || arg === "-h") return { help: true };
    else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  if (positional.length === 0) throw new Error("usage: node scripts/prepare-oss-pr.js <REPO_DIR> [PATH...] [--out DIR] [--min-score 90] [--max-files 25] [--apply]");
  opts.repoDir = positional[0];
  opts.paths = positional.length > 1 ? positional.slice(1) : ["."];
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const parsed = parseCli(process.argv.slice(2));
  if (parsed.help) {
    console.log("usage: node scripts/prepare-oss-pr.js <REPO_DIR> [PATH...] [--out DIR] [--min-score 90] [--max-files 25] [--apply]");
    process.exit(0);
  }
  const res = await prepareOssPr(parsed);
  console.log(`Qualified ${res.qualified.length} of ${res.totalFound} compressible image(s) at SSIMULACRA2 >= ${parsed.minScore}.`);
  if (res.reviewHtml) console.log(`Visual review page: ${res.reviewHtml}`);
  console.log(`PR Markdown body:   ${res.prBodyPath}`);
  if (res.applied.length) console.log(`Applied in place:   ${res.applied.length} image(s)`);
}
