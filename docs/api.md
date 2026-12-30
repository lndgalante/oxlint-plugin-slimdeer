# Programmatic API

`oxlint-plugin-slimdeer/api` compresses PNG and JPEG bytes in memory with the command's engine, targets and output ([CLI Reference](cli.md)), for build steps and scripts that write images themselves. It reads and writes no file, keeps no cache, and asks git nothing.

**Requires 0.7.0 or later.** Earlier packages support the [CLI](cli.md#how-to-fix-it). See [Stability](#stability) for what may change.

```js
import { readFile, writeFile } from "node:fs/promises";
import { compress } from "oxlint-plugin-slimdeer/api";

const input = await readFile("public/hero.png");
const result = await compress(input, { target: 85 });
// "hit", "lossless" and "exact" are smaller files that reach the target
if (["hit", "lossless", "exact"].includes(result.outcome)) {
  await writeFile("public/hero.min.png", result.output);
} else {
  console.log(`${result.outcome}: the best file scores ${result.score}`);
}
```

TypeScript projects need Node declarations for the returned `Buffer`. Install them with `npm install --save-dev @types/node` if your project doesn't have them yet.

The API copies the input synchronously, so you can reuse or transfer your buffer immediately. The first call also loads and compiles both WebAssembly modules on the calling thread. A shared worker handles compression one call at a time, in submission order. An idle engine doesn't keep the process running, but it keeps the memory its biggest image needed (WebAssembly memory never shrinks) until [`close()`](#close).

## Process a folder without queuing every image

Await one image before reading the next. Queuing a whole folder at once would retain a copy of every pending input while the worker processes one at a time. This script prints candidates and leaves files alone.

```js
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { close, compress } from "oxlint-plugin-slimdeer/api";

const folder = "public";
try {
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.(png|jpe?g)$/i.test(entry.name)) continue;
    const file = join(folder, entry.name);
    const result = await compress(await readFile(file), { target: 90 });
    if (["hit", "lossless", "exact"].includes(result.outcome)) {
      console.log(file, result.original - result.compressed, "bytes smaller");
    }
  }
} finally {
  await close();
}
```

Call `close()` only when your script owns the worker and all callers have finished.

## `compress(input, options?)`

Resolves the file slimdeer would write for `input` (a `Uint8Array` or `Buffer` holding a PNG or JPEG).

| Option | Type | Default | What it does |
|---|---|---|---|
| `target` | number or `"auto"` | `"auto"` | SSIMULACRA2 quality target (0–100), or `"auto"` (a target from 70 to 90 chosen per image), as the command's `--target`. |
| `mark` | boolean | `true` | Add the `pngdeer <size>` mark the command writes, so the lint rule doesn't measure the file again while it stays as written. A few dozen bytes. |

| Field | Type | Meaning |
|---|---|---|
| `output` | `Buffer` | The file, as below. |
| `type` | string | `"png"` or `"jpeg"`: the input's format, and the output's. |
| `outcome` | string | What slimdeer found, as below. |
| `score` | number | `output`'s SSIMULACRA2 score against the input. The maximum is 100. A poor match can score below zero on a miss. |
| `original`, `compressed` | number | The input's size and `output`'s, in bytes. |

| `outcome` | `output` |
|---|---|
| `"hit"` | A smaller file that reaches the target. A PNG with 16 bits a channel comes out with 8, so it is never `"exact"`. |
| `"lossless"`, `"exact"` | A smaller file that keeps every pixel. |
| `"miss"` | The engine found a smaller file but missed the target. It returns the highest-scoring candidate it found (`score`). The command leaves the image as it is instead; keep this one only if its `score` is good enough for you. |
| `"original"` | The input itself: slimdeer can't make the file smaller (with the mark, on some tiny files). |
| `"marked"` | The input itself: it carries the mark, so it is slimdeer's output already, and another lossy pass would only make it worse. |

The file keeps what the command's shrink keeps, and drops the rest ([How to fix it](cli.md#how-to-fix-it)): for a PNG, its ICC profile (unless an `sRGB` chunk says the same), its `sRGB`, `gAMA`, `cHRM`, `cICP` and `pHYs` chunks, its `eXIf` orientation, and the editable diagram draw.io or Excalidraw stores in it; for a JPEG, its ICC profile (unless it is sRGB), its EXIF orientation and its pixel density.

`compress()` rejects with a `TypeError` for an argument it can't take, and with an `Error` whose `message` says why for an image slimdeer turns down (not a PNG or JPEG, a damaged PNG or JPEG, a CMYK JPEG, a JPEG that keeps 4:2:0 colors in separate scans without being progressive or samples colors more finely than brightness, over 40 MP, a grayscale PNG with a color profile) or fails on. When the engine stops on an image (out of memory or a bug), the engine is replaced and the image tried once more on a fresh one before `compress()` rejects.

## `marked(bytes)`

Synchronously checks for slimdeer's mark and the recorded file size. A same-length edit can leave the mark intact. Compare a digest of the full file to verify exact contents.

## `close()`

Stops the worker and gives back its memory. Active and queued calls reject. The next `compress()` starts a new worker. A script needn't call it before it exits.

## Stability

The API is new, and keeps the promise the command's [JSON](cli.md#json) keeps under `schema` 1: while this page lists them, no export, option or result field is removed, renamed, or changed in type or meaning; new options, fields and `outcome` values may appear in any release. Treat an `outcome` you don't know as a file not to keep. The `message` of an error is human prose: branch on its type and `outcome`. Older versions could reject a flat-color JPEG or transparent fade with an optional `known` code. Both now go through normal compression.
