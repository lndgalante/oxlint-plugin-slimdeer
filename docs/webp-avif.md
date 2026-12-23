# WebP and AVIF Copies

The CLI can write WebP or AVIF copies of PNG and JPEG images at the same SSIMULACRA2 quality score their own PNG/JPEG shrink would reach, so file sizes compare like for like. Originals stay untouched, `--format` never overwrites existing files, and the lint rule never suggests format changes (since code must be updated to point at the new files).

```bash
npx oxlint-plugin-slimdeer --check --format webp           # which images are worth it
npx oxlint-plugin-slimdeer --review --format webp --open   # see them before and after
npx oxlint-plugin-slimdeer --format webp public/hero.png   # write public/hero.webp
npx oxlint-plugin-slimdeer public/photo.jpg -o photo.avif  # write to a named file
```

## The four commands

When you use `--check --staged --format webp` or `avif`, Git's index supplies the source image and determines whether a sibling copy already exists. Stage a new sibling to include it in that check.

| Command | What it writes | Also takes |
|---|---|---|
| `IMAGE... --format webp\|avif` | Each copy next to its original (`hero.png` → `hero.webp`), only where smaller than both the original and its shrink. | `--target`, `--jobs` |
| `IMAGE -o OUT.webp` / `OUT.avif` | One copy to `OUT` whenever smaller than the original (overwriting `OUT` if present). | `--target` |
| `--check [PATH...] --format webp\|avif` | Nothing: compares each copy against its shrink (default threshold: at least 4 KiB and 10% smaller than the shrink). | `--check`'s options (`--json`, `--config`, `--staged`, `--since`, `--stdin`, `--jobs`, etc.) |
| `--review [PATH...] --format webp\|avif` | Previews and an offline comparison page. | `--review`'s options (`--open`, `--flagged`, `--config`, `--staged`, `--since`, `--stdin`, `--jobs`) |

- In 0.7.0, keep `--reviewed` in a copied command. It checks each path, original, target, format and preview in that command before writing. If anything changed, run `--review` again. A plain `--format` command works on the current files. [How review works](cli.md#review-images-before-and-after)
- `--flagged --format` is refused: use `--review --flagged --format webp` first so you can pick copies and update code intentionally.
- Conflicting destinations (e.g., `poster.png` and `poster.jpg` both mapping to `poster.webp`) are reported as errors (exit `2` on check/review; use `-o` to give one a different name).
- **Verified preview reuse:** if `--check --format` or `--review --format` already wrote a verified preview for the image and target in the local cache, writing with `--format` or `-o` reuses those exact bytes immediately without running the encoder again (especially helpful for slow AVIF encodes).
- After writing copies, the command prints up to 10 lines of code (and Markdown mentions) that still reference each original so you can update imports, `src`, and CSS `url()`s before deleting any original. When no line names one but code may build its path, like `/icons/${id}.png`, it says which file.

## When to skip format conversion

- **Frameworks/CDNs that convert already:** Next.js (`next/image`), Astro (`<Image>`/`<Picture>`), Gatsby, `@nuxt/image`, `vite-imagetools`, and image CDNs serve WebP/AVIF automatically. The CLI warns when `package.json` depends on these frameworks.
- **Share images, app icons, and email:** keep `og:image`, `twitter:image`, favicons, app icons, and email images as PNG or JPEG (AVIF fails in many link previews and Outlook for Windows). `--format avif` warns on files named like share images or icons.

## Images left out

| Reason | In `--check --json` | What to do |
|---|---|---|
| Already shrunk by this command (marked) | `leftOut` | Convert the uncompressed original from git history. |
| Animated PNG | `leftOut` | Keep as PNG. |
| PNG turned by eXIf orientation | `leftOut` | Shrink in place as PNG (slimdeer#11). |
| JPEG whose color profile has "sRGB" in its name but isn't plain sRGB (a Display P3 photo saved from a Chrome canvas, or a linear profile) | `leftOut` | Shrink in place as JPEG: the copy would lose the profile. |
| Grayscale JPEG with a color profile | `leftOut` | Shrink in place as JPEG: Chrome can't show its AVIF, and can show its WebP darker or lighter. |
| Too wide/tall for WebP (> 16,383 px a side) | `leftOut` | Keep or try AVIF. |
| Too large for AVIF (> 24 MP) | `leftOut` | Keep or try WebP. |
| Next.js `app/` metadata image (`opengraph-image`, `icon`, etc.) | `leftOut` | Keep as PNG/JPEG. |
| AVIF in React Native / Expo project | `leftOut` | Try WebP instead. |
| Quality floor turned shrink down (< 70) | `declined` | Pass an explicit `--target` (e.g., `--target 80`). |
| No copy reaches target quality | `missed` | Try a lower `--target` or keep the image. |
| Copy saves too little beyond shrink | `notWorthIt` | Shrink in place instead (review first below quality 80). |
| Copy path already exists | `existing` | Move existing file or use `-o`. |
| Known engine bug (slimdeer#9 / slimdeer#10) | `leftOut` (with `bug`) | Keep as is (for WebP fade bug, try AVIF). |

## Limits and costs

- **AVIF speed & memory:** AVIF encoding is slow (often ~1 minute per image; 5 images in `example/` took 66 s vs 13 s for WebP) and budgets 70 MB + 150 B/pixel per worker. Use `--jobs` to bound parallelism on shared servers.
- **Metadata:** copies preserve transparency and color profiles, apply JPEG EXIF orientation to pixels, and drop other EXIF/XMP/IPTC metadata and an HDR photo's gain map. They also leave out the editable diagram that draw.io and Excalidraw store in a PNG, so keep that PNG even once nothing on the site uses it.
- **Cache:** copy measurements live in each package's local `node_modules/.cache/slimdeer` only (never in a committed `cacheDir`), under a separate lock (`converting.lock`) so lints never wait on AVIF runs.

### Its JSON

`--check --json --format webp` (or `avif`) prints one JSON document under the same `schema: 1` contract as [JSON](cli.md#json):

| Field | Type | Meaning |
|---|---|---|
| `schema` | number | The version of the [contract](cli.md#json), now `1`. Always the first field. |
| `version` | string | The plugin's version. |
| `options.target` | string or number | `"auto"`, or the `--target` given. |
| `options.format` | string | `"webp"` or `"avif"`. |
| `options.minSavedBytes`, `options.minSavedPercent` | number | The thresholds the check applied, here to the saving beyond the shrink. |
| `options.exclude[]` | array of strings | The `--exclude` patterns given, as typed. |
| `options.cacheDir` | string or `null` | The `--cache-dir` given, as typed; `null` for the default. |
| `counts.checked`, `counts.measured`, `counts.cached`, `counts.skipped`, `counts.packages`, `counts.errors` | number | As in the checked line. |
| `totals.images` | number | How many copies are listed. |
| `totals.original` | bytes | Those images' sizes now. |
| `totals.compressed` | bytes | Their copies' sizes. |
| `totals.saved`, `totals.percent` | bytes, number | `original` less `compressed`, and that as a percentage of `original`. |
| `totals.sameFormat` | bytes | What shrinking them in place would leave: each image's shrink where that is smaller, else the image itself. |
| `totals.savedMore` | bytes | `sameFormat` less `compressed`: what the copies save beyond the shrinks. |
| `images[]` | array | The listed images, the biggest saving beyond the shrink first. |
| `images[].file`, `images[].package` | string | The image's path, and its package's folder, from where the command ran (`.` for that folder). |
| `images[].output` | string | Where `--format` writes its copy. |
| `images[].original`, `images[].compressed` | bytes | The image's size, and its copy's. |
| `images[].saved`, `images[].percent` | bytes, number | What the copy saves, and that as a percentage. |
| `images[].quality`, `images[].looks` | number, string | The copy's quality score, rounded, and how close it looks. |
| `images[].sameFormat.compressed` | bytes or `null` | The size of the image's shrink; `null` when no file reached the target. |
| `images[].sameFormat.outcome` | string | The shrink's outcome: `"hit"`, `"lossless"`, `"exact"`, `"original"` (nothing smaller) or `"miss"`. |
| `images[].sameFormat.quality` | number or `null` | The shrink's quality score, rounded, for a `"hit"`; `null` otherwise. |
| `images[].sameFormat.savedMore`, `images[].sameFormat.percentMore` | bytes, number | What the copy saves beyond the shrink (or beyond the image, where the shrink isn't smaller), and that as a percentage of it. |
| `images[].namedIn[]` | array | The lines that name the image: code first, then Markdown, each by file path. |
| `images[].namedIn[].file`, `images[].namedIn[].line`, `images[].namedIn[].text` | string, number, string | The file; the line, counting from 1; and its text, trimmed and cut to 100 characters. |
| `notWorthIt[]` | array | Copies that reach their quality but don't save enough beyond the shrink, the biggest image first. |
| `notWorthIt[].file`, `notWorthIt[].original`, `notWorthIt[].compressed` | string, bytes, bytes | The image's path, its size, and its copy's. |
| `notWorthIt[].sameFormat.compressed`, `notWorthIt[].sameFormat.outcome`, `notWorthIt[].sameFormat.quality` | bytes or `null`, string, number or `null` | The image's shrink, as in `images[].sameFormat`. |
| `leftOut[]` | array | Images not measured as the format. |
| `leftOut[].file`, `leftOut[].reason` | string | The image's path, and the reason. |
| `leftOut[].bug` | string | Only on an image or copy one of slimdeer's two known bugs keeps from being measured: the link to its report, as [without `--format`](cli.md#json). |
| `existing[]` | array | Images whose copy's place something already takes. |
| `existing[].file`, `existing[].output` | string | The image's path, and the path its copy would take. |
| `declined[]` | array | Images the quality floor turned down, with no quality to match, the biggest file first. |
| `missed[]` | array | Images no copy reaches the target for, the biggest file first. |
| `declined[].file`, `missed[].file` | string | The image's path. |
| `declined[].original`, `missed[].original` | bytes | The image's size. |
| `declined[].quality`, `missed[].quality` | number | The best quality, rounded down: of the shrink for `declined`, of the copy for `missed`. |
| `errors[]`, `builds[]` | array | As [without `--format`](cli.md#json). |
| `errors[].file`, `errors[].message`, `builds[].folder`, `builds[].images` | string, string, string, number | As [without `--format`](cli.md#json). |
