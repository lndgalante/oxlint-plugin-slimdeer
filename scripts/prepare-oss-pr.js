// Prepares a hand-inspected, zero-dependency image optimization PR for an open-source repository:
// filters on unrounded SSIMULACRA2 scores (90 or lossless by default), builds a local
// interactive before/after review bundle for visual inspection, drafts a factual Markdown PR body,
// and optionally shrinks only those qualifying files in place with `--apply`.
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { within } from "../src/paths.js";
import { code, table } from "../src/markdown.js";
import { measureAll } from "../src/measure.js";
import { bundleCard, bundleDate } from "./review-assets.js";
import { page } from "../src/review-page.js";
import { shrink } from "../src/shrink.js";
import { count, plain, quote, size, smaller } from "../src/text.js";
import { VERSION } from "../src/version.js";

// Resolve existing ancestors before creating anything. On macOS even the system temp path can be a link.
function destination(path) {
  try {
    return realpathSync.native(path);
  } catch (cause) {
    if (cause.code !== "ENOENT" || path === dirname(path)) throw cause;
    return join(destination(dirname(path)), basename(path));
  }
}

function outputFolder(cwd, outDir) {
  const dest = outDir === undefined ? mkdtempSync(join(tmpdir(), "slimdeer-oss-pr-")) : resolve(outDir);
  const disk = destination(dest);
  if (within(cwd, disk) || within(disk, cwd)) throw new Error("give --out a directory outside the project");
  mkdirSync(dest, { recursive: true });
  if (!lstatSync(dest).isDirectory() || readdirSync(dest).length) throw new Error("give --out a new or empty directory of its own");
  // Reserve a caller-supplied empty directory even when two jobs start together.
  writeFileSync(join(dest, ".slimdeer-oss-pr"), "Generated review bundle\n", { flag: "wx" });
  return dest;
}

export async function prepareOssPr({ repoDir, paths = ["."], outDir, minScore = 90, maxFiles = 25, apply = false }) {
  if (!Number.isFinite(minScore) || minScore < 0 || minScore > 100) throw new Error("--min-score must be between 0 and 100");
  if (!Number.isSafeInteger(maxFiles) || maxFiles < 1) throw new Error("--max-files must be a positive integer");
  const cwd = realpathSync.native(repoDir);
  if (!statSync(cwd).isDirectory()) throw new Error("give a project directory");
  const dest = outputFolder(cwd, outDir);
  const measured = await measureAll(paths, { cwd, review: true });
  if (measured.errors.length) throw new Error(measured.errors.map(({ path, message }) => `${path}: ${message}`).join("\n"));
  const qualified = measured.rows
    .filter((row) => row.outcome === "lossless" || row.outcome === "exact" || row.score >= minScore)
    .sort((a, b) => (b.original - b.compressed) - (a.original - a.compressed) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .slice(0, maxFiles);

  const cards = qualified.map((row) => bundleCard(row, cwd, dest));
  const date = bundleDate();
  if (cards.length > 0) {
    const html = page(
      {
        cwd: basename(cwd),
        bundle: true,
        date,
        target: undefined,
        cards,
        declined: [],
        missed: [],
        errors: [],
        settings: {},
      },
      "linux",
    );
    writeFileSync(join(dest, "index.html"), html);
  }

  const applied = [];
  if (apply) {
    for (const [index, row] of qualified.entries()) {
      const reviewed = { key: row.key, target: row.target, previewHash: cards[index].previewHash };
      const result = shrink(row.file, row.file, row.target, undefined, undefined, reviewed);
      if (result.written) applied.push(row.path);
    }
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
    applied,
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
    const quality = ["lossless", "exact"].includes(row.outcome) ? "lossless" : `${row.score}/100`;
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
    `Proposed savings for ${count(rows.length, "static image")} in place (**${size(totalOriginal)} → ${size(totalCompressed)}**, saving **${size(saved)} / ${pct}%**) with no changes to dimensions, filenames, formats, or dependencies.`,
    "",
    `- Every suggested image reached **SSIMULACRA2 >= ${minScore}/100** or was lossless.`,
    "- [ ] Compare each image at 100% and 200% before submitting this PR.",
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
  ];
  return lines.join("\n");
}

const usage = "usage: node scripts/prepare-oss-pr.js <REPO_DIR> [PATH...] [--out DIR] [--min-score 90] [--max-files 25] [--apply]";

function parseCli(argv) {
  const opts = { paths: [], minScore: 90, maxFiles: 25, apply: false, outDir: undefined };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg === "--apply") opts.apply = true;
    else if (arg === "--out" || arg === "--min-score" || arg === "--max-files") {
      const value = argv[++i];
      if (!value?.trim() || value.startsWith("-")) throw new Error(`${arg} needs a value`);
      if (arg === "--out") opts.outDir = value;
      else if (arg === "--min-score") opts.minScore = Number(value);
      else opts.maxFiles = Number(value);
    } else if (arg === "--help" || arg === "-h") return { help: true };
    else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  if (!positional[0]) throw new Error(usage);
  opts.repoDir = positional[0];
  opts.paths = positional.length > 1 ? positional.slice(1) : ["."];
  return opts;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const parsed = parseCli(process.argv.slice(2));
    if (parsed.help) {
      console.log(usage);
      console.log("Writes a local review and draft PR in a new or empty directory outside the project. --apply also shrinks qualifying images in place.");
    } else {
      const res = await prepareOssPr(parsed);
      console.log(`Qualified ${res.qualified.length} of ${res.totalFound} compressible image(s) at SSIMULACRA2 >= ${parsed.minScore}.`);
      if (res.reviewHtml) console.log(`Visual review page: ${res.reviewHtml}`);
      console.log(`PR Markdown body:   ${res.prBodyPath}`);
      if (res.applied.length) console.log(`Applied in place:   ${res.applied.length} image(s)`);
    }
  } catch (error) {
    console.error(`prepare-oss-pr: ${plain(error)}`);
    process.exitCode = 2;
  }
}
