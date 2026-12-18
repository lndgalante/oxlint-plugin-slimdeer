// Exercise the URL readers follow, including the command, client script and actual images.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDemo, videos } from "./build-demo.js";

const publicDemo = "https://lndgalante.github.io/oxlint-plugin-slimdeer/";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const pageHash = (html) => hash(html.replace(/<dt>Date<\/dt><dd>[\d-]+ \d\d:\d\d UTC<\/dd>/, ""));

async function download(path) {
  const response = await fetch(new URL(path, publicDemo), { signal: AbortSignal.timeout(20000) });
  assert.ok(response.ok, `HTTP ${response.status} for ${response.url}`);
  if (path.endsWith(".mp4")) assert.match(response.headers.get("content-type") ?? "", /^video\/mp4/, `${response.url} must play in the browser, not download`);
  return Buffer.from(await response.arrayBuffer());
}

export async function verifyDemo(dir, read = download) {
  for (const file of ["README.md", "packages/eslint-plugin-slimdeer/README.md"]) {
    const text = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.ok(text.includes(`](${publicDemo})`), `Check the demo link in ${file}`);
  }
  // a video linked on GitHub's raw file host downloads instead of playing
  for (const file of ["docs/check-screenshots-in-pull-requests.md", "docs/es/revisar-imagenes-en-pull-requests.md", "docs/pilot.md", "docs/releases/0.7.0.md"]) {
    const text = readFileSync(new URL("../" + file, import.meta.url), "utf8");
    assert.doesNotMatch(text, /raw\.githubusercontent\.com\/[^)\s]+\.mp4/, `Link the videos in ${file} to ${publicDemo}videos/`);
  }
  const local = readFileSync(join(dir, "index.html"), "utf8");
  const served = (await read("")).toString("utf8");
  assert.match(served, /aria-label="Command">npx oxlint-plugin-slimdeer --check<\/pre>/, "The demo must offer a read-only check");
  assert.equal(pageHash(served), pageHash(local), "The public demo HTML differs from a fresh build");
  const images = [...local.matchAll(/<img class="(?:before|after)" src="([^"]+)"/g)].map(([, path]) => path);
  assert.equal(images.length, 10, "Expected five before/after pairs");
  await Promise.all(images.map(async (path) => {
    const original = readFileSync(join(dir, decodeURIComponent(path)));
    assert.equal(hash(await read(path)), hash(original), `Stale demo asset ${path}`);
  }));
  for (const name of videos()) {
    assert.equal(hash(await read(`videos/${name}`)), hash(readFileSync(join(dir, "videos", name))), `Stale demo video ${name}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = mkdtempSync(join(tmpdir(), "slimdeer-check-demo-"));
  try {
    await buildDemo(dir);
    await verifyDemo(dir);
    console.log(`Verified the read-only demo, ten images and ${videos().length} videos at ${publicDemo}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
