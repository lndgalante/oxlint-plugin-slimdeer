// One worker, one previously measured image, one new referring file per share.
// Counts JSON payload bytes, not device writes or ESLint execution time.
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isMainThread, threadId, Worker } from "node:worker_threads";
import { DEFAULTS } from "../../../src/options.js";
import { flag, name, requireTarget, share, watch } from "../../../src/summary.js";

if (isMainThread) {
  new Worker(new URL(import.meta.url));
} else {
  const dir = mkdtempSync(join(tmpdir(), "summary-audit-"));
  try {
    const image = join(dir, "example.png");
    writeFileSync(image, "placeholder");
    const entry = { original: 35475, compressed: 11229, outcome: "hit", score: 86.895, key: "a".repeat(64) };
    const folder = join(dir, "node_modules/.cache/slimdeer/threads");
    let report;
    let bytes = 0;
    console.log("files cumulative_bytes last_share_bytes");
    for (let n = 1; n <= 800; n++) {
      const from = join(dir, "pages", "page-" + String(n).padStart(4, "0") + ".tsx");
      watch(dir, DEFAULTS, from);
      name(image);
      requireTarget(image);
      flag(image, from, entry);
      share(dir);
      report ??= join(folder, readdirSync(folder).find((file) => file.startsWith(process.pid + "-" + threadId)));
      const total = statSync(report).size;
      const size = report.endsWith(".jsonl") ? total - bytes : total;
      bytes += size;
      if ([100, 200, 400, 800].includes(n)) console.log(n, bytes, size);
    }
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}
