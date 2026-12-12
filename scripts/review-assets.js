// Self-contained review bundles for the hosted demo and the maintainer PR helper.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { dimensions, kind, transparent } from "../src/images.js";
import { inside, physical } from "../src/paths.js";
import { assertReviewed, previewName, readPreview } from "../src/previews.js";
import { shrink } from "../src/shrink.js";

/** Use the exact source measured, including when a cached row needs its preview rendered again. */
export function bundleCard(row, cwd, dest) {
  const beforeRel = join("originals", row.path);
  const beforePath = join(dest, beforeRel);
  if (!inside(physical(cwd), physical(row.file)) || !inside(join(dest, "originals"), beforePath)) {
    throw new Error(`${row.path} is outside the project`);
  }
  const bytes = readFileSync(row.file);
  assertReviewed(bytes, row);
  const type = kind(bytes);
  const after = previewName(row.key, type);
  const afterPath = join(dest, after);
  let previewHash = row.previewHash;
  if (!readPreview(afterPath, row.compressed, previewHash)) {
    // A cached measurement may have no preview yet. Bind the first render to its source key,
    // then bind any subsequent Apply to both the key and the rendered bytes.
    const rendered = shrink(row.file, afterPath, row.target, row);
    if (!rendered.previewHash || rendered.written !== row.compressed || rendered.score !== row.score || rendered.outcome !== row.outcome) {
      throw new Error(`${row.path} no longer matches the measurement`);
    }
    previewHash = rendered.previewHash;
  }
  mkdirSync(dirname(beforePath), { recursive: true });
  writeFileSync(beforePath, bytes, { flag: "wx" });
  const [width, height] = dimensions(bytes, type);
  const { original, compressed, outcome, score, target } = row;
  return {
    paths: [row.path], excludes: [row.path], files: [row.file], rows: [row], previewHash,
    before: beforeRel.split(/[/\\]/).map(encodeURIComponent).join("/"), after,
    width, height, alpha: transparent(bytes, type), type, original, compressed, score, outcome, target,
    total: { original, compressed },
  };
}

export function bundleDate() {
  return new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC";
}
