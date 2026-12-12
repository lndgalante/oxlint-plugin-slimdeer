// Downloads the benchmark's images (bench/images.json) into bench/.images, once, checking each one's
// SHA-256 so runs on different machines measure the same bytes. The images aren't committed: the
// manifest says where each comes from and under which license.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
export const IMAGES = join(here, ".images");
// Wikimedia asks for a User-Agent that says who's asking
const HEADERS = { "user-agent": "oxlint-plugin-slimdeer-bench (https://github.com/lndgalante/oxlint-plugin-slimdeer)" };

/** The manifest's images, each downloaded if it isn't yet: [{ ...entry, path }]. */
export async function fetchImages(dir = IMAGES, manifest = JSON.parse(readFileSync(join(here, "images.json"), "utf8"))) {
  mkdirSync(dir, { recursive: true });
  const missing = manifest.filter((image) => {
    const path = join(dir, image.name);
    if (!existsSync(path)) return true;
    verify(image, readFileSync(path));
    return false;
  });
  if (missing.length) process.stderr.write(`bench: downloading ${missing.length} of ${manifest.length} images...\n`);
  // a few at a time: some hosts limit how many requests one client makes
  for (let i = 0; i < missing.length; i += 4) {
    await Promise.all(missing.slice(i, i + 4).map((image) => download(image, dir)));
  }
  return manifest.map((image) => ({ ...image, path: join(dir, image.name) }));
}

function verify(image, bytes) {
  const actual = createHash("sha256").update(bytes).digest("hex");
  if (actual !== image.sha256) throw new Error(`bench: ${image.name} has SHA-256 ${actual}, expected ${image.sha256}. Restore the pinned bytes before comparing results.`);
}

async function download(image, dir) {
  let bytes;
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(image.url, { headers: HEADERS, redirect: "follow" });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = Buffer.from(await response.arrayBuffer());
      break;
    } catch (error) {
      if (attempt === 3) throw new Error(`bench: couldn't get ${image.name} from ${image.url}: ${error.message}`);
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
  }
  verify(image, bytes);
  const path = join(dir, image.name);
  const part = `${path}.${process.pid}.part`;
  writeFileSync(part, bytes, { flag: "wx" });
  renameSync(part, path);
}

// `node bench/fetch.js`: just download them
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const images = await fetchImages();
  process.stderr.write(`bench: ${images.length} images in ${IMAGES}\n`);
}
