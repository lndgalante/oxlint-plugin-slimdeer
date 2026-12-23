# CLI Reference

`npx oxlint-plugin-slimdeer` (or `vp exec oxlint-plugin-slimdeer` under Vite+, and `pnpm dlx`, `yarn dlx` or `bunx` where the project pins that package manager) measures, compares, shrinks, or converts PNG and JPEG images on your machine using the same slimdeer WebAssembly engine and cache as the lint rule. Nothing is uploaded, and no image changes until you run a shrink command.

[Check (`--check`)](#check-images-without-changing-them) · [JSON (`--json`)](#json) · [Review (`--review`)](#review-images-before-and-after) · [Shrink (`IMAGE...` / `--flagged`)](#how-to-fix-it) · [JSON with `-o`](#json-with--o) · [Undo a shrink](#undo-a-shrink) · [Setup (`--init`)](#setup-helper---init) · [WebP and AVIF](webp-avif.md) · [API for scripts](api.md)

See the [0.7.1](releases/0.7.1.md) and [0.7.0](releases/0.7.0.md) release notes for changes to Git ranges, preview verification and CI setup.

## Check images without changing them

```bash
npx oxlint-plugin-slimdeer --check
npx oxlint-plugin-slimdeer --check public src/assets
npx oxlint-plugin-slimdeer --check --config .oxlintrc.json
npx oxlint-plugin-slimdeer --check --staged
npx oxlint-plugin-slimdeer --check --since origin/main
git diff -z --name-only --diff-filter=ACMR | npx oxlint-plugin-slimdeer --check --stdin
npx oxlint-plugin-slimdeer --check --jobs 2 --json > images.json
```

`--check` evaluates images without a linter setup, includes images used only by CSS, HTML or Markdown, warms the lint's cache, and changes no image. An image must clear both thresholds (`4096` bytes and `10%` by default) to be listed. In a project that depends on a framework that re-encodes images, like Next.js or Astro, a line after the totals says that shrinking the images it serves saves repository size, not page weight.

| Option | Default | What it does |
|---|---|---|
| `--target auto\|T` | `auto` | SSIMULACRA2 quality target (0–100), or `auto` (about TinyPNG's quality, never below 70). |
| `--min-saved-bytes N` | `4096` | Minimum saving in bytes. With `--format`, saving beyond the shrink. |
| `--min-saved-percent N` | `10` | Minimum saving in percent. With `--format`, of the shrink's size. |
| `--exclude PATTERN` | none | File, folder or glob (`*`, `**`, `?`) relative to each image's package or current folder. Repeatable. |
| `--cache-dir PATH` | `node_modules/.cache/slimdeer` | Cache folder from each package, or an absolute path. Copies existing local results into it. |
| `--config FILE` | none | Read `target`, `minSavedBytes`, `minSavedPercent`, `exclude`, `settings.slimdeer.cacheDir` and [source link settings](ci.md#optional-settings-in-070) for GitHub summaries from an oxlint JSON/JSONC config. Relative or absolute `extends` paths must resolve without a cycle. As in oxlint, a name that ends in `.json` or `.jsonc` is a path, with or without `./` in front. Package names are skipped. Explicit CLI flags override the config (`--exclude` appends). |
| `--staged` | off | Measure the PNG and JPEG bytes in Git's index (scoped to `cwd` or optional `[PATH...]`), including an image you edited or removed locally after staging it. |
| `--since REF` | none | Check only PNGs and JPEGs added or changed since git `REF` (scoped to `cwd` or optional `[PATH...]`). A single ref is compared from its merge-base with `HEAD` to the working tree, untracked images that `.gitignore` doesn't leave out included; where there is no merge-base (a shallow clone), it warns on stderr and compares with `REF` itself. `A..B` compares A with B. `A...B` compares the merge base with B. Both read images and check for existing WebP or AVIF siblings in B, even if the working tree has changed. A pure rename within the checked paths isn't a change; one into them, or out of what `--exclude` matches, is. An untracked folder git can't read, where the check would look, makes the check incomplete. |
| `--stdin` | off | Read file or folder paths from stdin (NUL-separated if any NUL byte is present, else one per line, preserving spaces in filenames; a line in C's quotes, as `git diff --name-only` writes a non-ASCII name, is unquoted). |
| `--jobs N` | up to 8 cores | Cap parallel workers, including writes from the live review page. `SLIMDEER_JOBS` also works for the CLI and linter. |
| `--json` | off | Print one JSON document on stdout, with `--check`, or with `-o` and a PNG or JPEG `OUT` ([JSON with `-o`](#json-with--o)). |
| `--github` | off | Emit GitHub Actions `::warning` / `::error` annotations on the images (`--check` only). In the job summary, link matching Markdown, MDX and CSS references when available. [How links are chosen](ci.md#which-changes-count) |
| `--format webp\|avif` | none | Compare each image as WebP or AVIF against its PNG/JPEG shrink at the same quality ([WebP and AVIF](webp-avif.md)). |

Option values accept spaces or `=` (`--target 80`, `--target=80`, `-o=out.png`). An option given twice is a mistake, except `--exclude`, which adds up. Run bare, the command prints a short front-door summary and exits `2`. `--help` (`-h`) lists every option, and `--version` (`-v`) prints the version. Mistyped options suggest corrections (`did you mean`), and bare words like `check` or `init` stop before work when no file has that name. A path with `*` or `?` that names no file, as a quoted glob or any glob on Windows reaches the command, stands for the PNGs and JPEGs it matches, with `--exclude`'s patterns (`'public/*.png'`, `'src/**/*.jpg'`). With `--staged` or a fixed `--since A..B` or `A...B` range, quote the glob so Slimdeer can match it against changed paths in Git even when those files are missing locally. A changed image or directory with that literal name takes precedence.

In GitHub Actions (`GITHUB_ACTIONS=true`), a printed line that would start with `::` gets `./` in front (the same path), and a `##[` in one an invisible U+200B after its `##`, so that no file name makes a line the runner reads as a workflow command. `--github`'s annotations are left as they are, and JSON writes such a `[` as `\u005b`, which parses back the same.

### Packages, exclusions and odd files

Without `--config`, `--check` does not load linter configuration. It walks nested packages (folders with their own `package.json`, unless it only sets `type` or `sideEffects`), using each package's own cache and lock. It skips hidden folders other than `.github` (the repository page shows its images), `node_modules` and test snapshots everywhere, and build output, coverage and vendor folders (`dist`, `build`, `out`, `target`, `coverage`, `vendor`, `test-results`, `playwright-report`, `storybook-static`, `cypress`) in each package's own folder and its `public/` (Laravel's `public/build`); deeper, like `src/assets/vendor`, they are checked. Name a skipped folder to check it. Gatsby `public/` build output is left out unless named explicitly. Files inside slimdeer's cache folder (including kept originals) are skipped and listed in `leftOut[]`.

**In 0.7.0**, these default folder exclusions also apply to Git candidates. Explicitly name a skipped folder or file to opt in. `--staged` uses package boundaries and framework dependencies from the index. Fixed ranges use those in B. A single ref includes untracked files and replacements of links by regular images, using the current working tree. The config file and GitHub source links still come from the checkout.

With `--staged` or `--since`, each path you give must name something on disk, or in Git before or after the change. A file or folder the change deletes or renames still counts. A mistyped path is an error (exit `2`), as in a check without them, and so is a quoted pattern that matches no image in any of those places.

Quote patterns when you want Slimdeer to expand them. `'public/*.png'` matches files directly in `public`. A directory named `art.png` does not bring its JPEG descendants into that match. `'public/**/*.png'` includes nested PNGs. An existing path is taken literally, even when its name contains `*` or `?`. Excluding a matching directory excludes its descendants. If a matching subtree cannot be read, a check reports an error and exits 2. A write stops before touching any image when expansion is incomplete.

slimdeer 0.3.1's two known bugs (flat-color JPEGs, [slimdeer#10](https://github.com/heydeer/slimdeer/pull/10); PNG fades to transparent at explicit targets, [slimdeer#9](https://github.com/heydeer/slimdeer/pull/9)) are printed once on stderr with their `--exclude` escape hatch and do not cause exit `2`.

When the engine stops on any other image (out of memory, or a bug), that image is tried once more, alone, on a fresh engine. If it stops again, the error says "the engine stopped on this image (out of memory or a bug)", and the failure is kept for that run only: run the command again, with fewer `--jobs` or more free memory, to try it again. If it keeps stopping, report it at [slimdeer's issues](https://github.com/heydeer/slimdeer/issues).

| Exit code | Meaning |
|---|---|
| `0` | No image clears both thresholds, or the paths checked hold no image, or no changed one. |
| `1` | At least one image clears both thresholds. |
| `2` | Usage mistake, invalid `--config` or git ref, missing or unreadable path, pattern that matches no image, non-PNG/JPEG file (including Git LFS pointer), conflicting `--format` destinations, an engine/measurement error (known engine bugs aside), or any other error that stops the run. |

### JSON

`--check --json` prints one JSON line on stdout (progress and errors go to stderr).

When the run stops before it can check (a usage mistake, a bad `--config`, a git ref that isn't one, `--since` or `--staged` outside a git repository, an unexpected crash), the command exits `2` and, with `--json`, prints `{"schema":1,"error":"…"}` on stdout instead of the document below: `error` is the line it prints on stderr, without the `oxlint-plugin-slimdeer: ` in front. Tell the two apart by the `error` key. An image or folder that couldn't be checked is no such error: it goes in `errors[]` of the full document, also with exit code `2`.

The JSON is a versioned contract under `schema` (now `1`). While `schema` stays `1`, no field listed below or in [Its JSON](webp-avif.md#its-json) is removed, renamed, or changed in type or meaning; new fields may appear in any release. `looks`, `reason` and `message` are human prose: branch on `quality`, `outcome`, `bug`, the lists, and the exit code.

| Field | Type | Meaning |
|---|---|---|
| `schema` | number | The version of this contract, now `1`. Always the first field. |
| `version` | string | The plugin's version. |
| `options.target` | string or number | `"auto"`, or the `--target` given. |
| `options.minSavedBytes`, `options.minSavedPercent` | number | The thresholds the check applied. |
| `options.exclude[]` | array of strings | The `--exclude` patterns given, as typed. |
| `options.cacheDir` | string or `null` | The `--cache-dir` given, as typed; `null` for the default. |
| `counts.checked`, `counts.measured`, `counts.cached`, `counts.skipped`, `counts.packages`, `counts.errors` | number | As in the checked line: the images checked, how many of them this run measured, read from the cache and skipped (already optimized, below `minSavedBytes`, or in slimdeer's cache folder), the packages they are in, and the errors. |
| `totals.images` | number | How many images are listed. |
| `totals.original`, `totals.compressed` | bytes | Those images' sizes now, and shrunk. |
| `totals.saved`, `totals.percent` | bytes, number | `original` less `compressed`, and that as a percentage of `original` (`0` when none is listed). |
| `images[]` | array | The images the lines list, the biggest saving first. |
| `images[].file`, `images[].package` | string | The image's path, and its package's folder (`.` for the folder the command runs in). |
| `images[].original`, `images[].compressed` | bytes | The image's size, and its shrink's. |
| `images[].saved`, `images[].percent` | bytes, number | What the shrink saves, and that as a percentage of `original`. |
| `images[].outcome` | string | `"hit"` for a lossy result; `"lossless"` or `"exact"` for a lossless one. |
| `images[].quality` | number or `null` | The shrink's quality score, rounded, for a `"hit"`; `null` for a lossless result. |
| `images[].looks` | string | How close the shrink looks, as the line says it after "looks": `"identical"` for a lossless result. |
| `leftOut[]` | array | Files in slimdeer's cache folder, like a [kept original](#undo-a-shrink), which are never measured nor shrunk, then images one of slimdeer's two known bugs keeps from being measured. They aren't errors, and change no exit code. |
| `leftOut[].file`, `leftOut[].reason` | string | The file's path, and why: `a copy of an original this command kept; it stays as it is` (or `in slimdeer's cache folder; …`), or for a known bug, the line on stderr after the image's path, the `--exclude` that leaves the image out included. |
| `leftOut[].bug` | string | Only on an image a known bug keeps from being measured: the link to the bug's report, `https://github.com/heydeer/slimdeer/pull/10` for a flat-color JPEG, `https://github.com/heydeer/slimdeer/pull/9` for a PNG's fade to transparent. |
| `declined[]` | array | Images the quality floor turned down at the automatic target, the biggest file first. |
| `missed[]` | array | Images no smaller file reaches an explicit `--target` for, the biggest file first. |
| `declined[].file`, `missed[].file` | string | The image's path. |
| `declined[].original`, `missed[].original` | bytes | The image's size. |
| `declined[].quality`, `missed[].quality` | number | The best quality a smaller file reached, rounded down, so it never reads as the target. |
| `errors[]` | array | What couldn't be checked; any error makes the exit code `2`. |
| `errors[].file`, `errors[].message` | string | The image or path, and what went wrong, complete on its own: where measuring itself failed, the line on stderr says `not measured (see above)`, and the message gives the reason. |
| `builds[]` | array | Gatsby build folders left out. |
| `builds[].folder`, `builds[].images` | string, number | The folder, and how many images in it were left out. |

## Review images before and after

```bash
npx oxlint-plugin-slimdeer --review [PATH...] [--open] [--serve]
npx oxlint-plugin-slimdeer --review --flagged [--open] [--serve] [--target auto|T] [--cache-dir PATH]
npx oxlint-plugin-slimdeer --review --config .oxlintrc.json --open
npx oxlint-plugin-slimdeer --review --staged --open
```

`--review` writes previews and one offline HTML page (`node_modules/.cache/slimdeer/review/index.html`, CSP-locked, no server, no network) comparing every listed image before and after. Adding `--serve` starts a loopback-only (`127.0.0.1`) session with one-click shrinking/conversion and live per-card quality target switching (`Auto`, `80`, `85`, `90` and the specified target if different) directly in the browser. Each card says whether it was written or why not; an image that is a link to a file outside the project is left as it is. After a shrink, the terminal prints the command that puts back each original git can't restore. Open the whole address the command prints: it holds a secret, so knowing the port isn't enough to see the page. The server stops with Ctrl+C, with Stop on the page, or after 30 minutes without a request.

For `--review --staged`, the working copy must match the staged image. For `--review --since A..B` or `A...B`, it must match the image in B. If it differs or is missing, review reports an error (exit `2`). You can still measure the snapshot with `--check`. For Git LFS, both commands need a checked-out image whose SHA-256 matches the pointer.

**Copied commands in 0.7.0** include `--reviewed` with a value for each selected path. Copy the entire command and run it in the folder shown on the page. The CLI checks all originals, resolved paths, targets, formats and preview fingerprints in that command before starting a write. A changed file or unavailable preview requires a fresh review. The writer checks the file and resulting bytes again. Separate commands run independently. A later write failure does not roll back completed writes. After 0.7.0, you can run the same command again to finish: an image it already shrunk is left as is, and with `--format` the command exits `1` if any image gets no copy. Plain paths without `--reviewed` intentionally operate on the files currently on disk.

A live review checks the original when serving it, switching quality and applying a selection. Each path in a duplicate group must still match. If a file changed, run `--review` again. Apply checks the last previewed target and verifies the output against that preview before writing. The page reports failures per card, so other selected cards can still succeed.

- **Comparison controls:** drag the divider, focus it and use arrow keys, or **hold `Space` / `B` / “Hold for before”** to flicker cleanly between Before and After. Switch between Fit, 100%, 200% (up to 800% for small icons), and checks/white/black transparency backgrounds.
- **Selection & follow-up:** tick or untick cards, filter or untick images below quality 80, and copy the generated shrink command (split automatically past 6000 characters for Windows). Unticked images surface a collapsed helper in the footer with a `--review ... --target 90` command and a ready-to-paste JSON `"exclude"` snippet.
- **Preview reuse** checks the SHA-256 of the final file, including metadata and any mark. Running review again regenerates a missing, altered or older preview without a digest. Preview files and their digests stay in the local cache. Outside CI, a lint and `--check` keep the previews of the images they list too, so the first review or shrink after them starts at once. They go in each package's `node_modules/.cache/slimdeer/previews`, up to about 100 MB, and the oldest go first.
- **`--review --flagged`** shows only what the last lint in the current folder flagged, at each image's lint target, skipping images whose bytes changed since the lint.
- **Exit codes:** `0` when the page was written or nothing needed review; `2` on usage errors, missing `--flagged` list, unreadable images, or a symlinked/unwritable review folder.

## How to fix it

```bash
npx oxlint-plugin-slimdeer public/hero.png                  # shrink in place
npx oxlint-plugin-slimdeer public/photo.jpg -o preview.jpg  # write preview to another file
npx oxlint-plugin-slimdeer --flagged                        # shrink everything the last lint flagged
npx oxlint-plugin-slimdeer --flagged --jobs 2               # cap parallel workers
```

Shrinking keeps file names and formats, and the metadata that says how to show the image:

- **PNG:** its ICC profile (`iCCP`, unless an `sRGB` chunk says the same), its `sRGB`, `gAMA`, `cHRM`, `cICP` and `pHYs` chunks, and its `eXIf` orientation.
- **JPEG:** its ICC profile (unless it is sRGB, which browsers assume without one), its EXIF orientation, and its pixel density (JFIF's, or else EXIF's resolution, written as JFIF's).

It also keeps the editable diagram that draw.io and Excalidraw store in a PNG (a text chunk named `mxfile`, `mxGraphModel` or `application/vnd.excalidraw+json`), so a shrunk `.drawio.png` or `.excalidraw.png` still opens in its editor. The sizes and savings count the diagram.

A PNG with 16 bits a channel comes out with 8, as many as most screens show. If code reads the pixels as data, as with a height or displacement map, leave the image out with `--exclude` and the rule's `exclude` option.

It drops all other metadata: the rest of EXIF (GPS, camera, dates), XMP, IPTC, comments and other text chunks, timestamps, and a PNG's background color. An HDR photo loses its gain map, so it shows as a standard (SDR) photo.

It writes a `pngdeer <size>` mark so the lint rule doesn't flag the image again. The mark holds only while the file stays as written: another optimizer that strips metadata or changes the file's size undoes it, and the next check can ask for a second lossy pass. Run other optimizers before slimdeer, not after, and restore the original before shrinking it again.

For scripts and build steps that write images themselves, the same shrink is an [API](api.md) that takes and returns bytes.

- **Verified preview reuse:** if a lint, `--check` or `--review` already generated a verified preview matching the image's bytes and target in the local cache, shrinking reuses those exact bytes immediately without re-running WASM.
- **`-o OUT`:** writes to `OUT` (overwriting an existing file there, refusing the input image itself). `OUT`'s extension selects the output format (`.png`/`.jpg`/`.jpeg` for same-format shrink, `.webp`/`.avif` for copies). A PNG or JPEG `OUT` that git can't restore, and that isn't the command's own output, is copied first, as an image shrunk in place is ([Undo a shrink](#undo-a-shrink)), with the line that puts it back.
- **`--flagged`** reads the last list saved to `node_modules/.cache/slimdeer/flagged.json` in this folder and skips images with changed bytes. The list omits shared images with conflicting targets.
- **`--lint-id`** accompanies the bulk commands printed by lint in 0.7.0. It checks that the saved paths, keys, targets and cache locations still match that summary. A missing or different list stops the command with exit 2. Plain `--flagged` accepts whichever usable list is present. After an incomplete run, ESLint `--cache` or a warning about saving the list, run a full lint without `--cache` and copy the new command. If the directory is read-only, an older list may remain.
- **Safety:** atomic temp-file writes, read-only files left untouched, duplicate/case-alias paths shrunk once, and symlinks preserved while updating their target.
- **Exit codes:** `0` when every image was shrunk or skipped for a stated reason; `1` when an image failed, changed since lint, or hit a known engine bug; `2` on argument errors.

### JSON with -o

`IMAGE -o OUT --json`, with a PNG or JPEG `OUT`, prints one JSON line on stdout when the image is done; the image's line, and the line that puts back what was at `OUT`, go to stderr. The exit code is the command's. The JSON keeps the promise of `--check --json` under `schema` `1` ([JSON](#json)): while `schema` stays `1`, no field below is removed, renamed, or changed in type or meaning, and new fields may appear in any release. `error` is human prose.

| Field | Type | Meaning |
|---|---|---|
| `schema` | number | The version of this contract, now `1`. Always the first field. |
| `version` | string | The plugin's version. |
| `input`, `output` | string | `IMAGE` and `OUT`, as given. |
| `outcome` | string or null | `"hit"`, `"lossless"` or `"exact"` when `OUT` is the shrink; `"miss"` (no smaller file reaches the target), `"original"` (slimdeer can't make it smaller) or `"marked"` (the command's own output) when `OUT` is the image copied as it is. Null on an error. |
| `score` | number or null | The SSIMULACRA2 quality of the shrink, 0–100; on a `"miss"`, the best a smaller file reached; `100` for `"original"`, `"lossless"` and `"exact"`. Null for `"marked"` and on an error. |
| `original`, `compressed` | bytes or null | The image's size, and `OUT`'s. Null on an error. |
| `copiedAsIs` | boolean | `OUT` holds the image's own bytes. |
| `kept` | string or null | Where the command kept what was at `OUT` (a file git can't restore), from the current folder. |
| `error` | string or null | Why nothing was written, else null. |

### Undo a shrink

Before overwriting an image in place, or a PNG or JPEG file at `-o`'s `OUT`, the command asks git whether `HEAD` and the index hold its exact bytes (no uncommitted edits, no staging differences, no `assume-unchanged`/`skip-worktree`, and no byte-rewriting `.gitattributes` rules).

- If git can restore it, `git restore <path>` undoes the shrink.
- Otherwise (untracked, ignored, modified, staged, outside git, or git unavailable/slow), the original is durably copied to `node_modules/.cache/slimdeer/originals/<sha256-prefix>/<filename>` first, and stdout prints the exact `cp` (or PowerShell `Copy-Item`) command to restore it. At `OUT`, a file the command wrote, or one holding the same bytes, isn't copied.
- Each copy is also noted, before the file is written over, as one JSON line in `node_modules/.cache/slimdeer/originals/index.jsonl`: `time`, `image` (the file's path) and `copy` (the copy's), so the way back doesn't depend on the printed line.
- If the destination exists but cannot be read for backup, or if the backup fails, the command leaves the destination alone and exits `1`. A named output cannot replace a kept original, including through a symlink.
- An explicit `-o file.webp` or `-o file.avif` can replace an existing output without keeping a backup. Use `--format webp` or `--format avif` to create a sibling without replacing an existing file.
- Kept copies live under `node_modules/.cache/slimdeer/` (ignored via its own `.gitignore`, skipped by `--check`, `--review`, and shrink) and are removed if `node_modules` is deleted (`npm ci`).

## Setup helper (`--init`)

```bash
npx oxlint-plugin-slimdeer --init
npx oxlint-plugin-slimdeer --init --write
npx oxlint-plugin-slimdeer --init --skill
npx oxlint-plugin-slimdeer --init --write --skill
npx oxlint-plugin-slimdeer --init --skill --force
```

Prints instructions to enable editor warnings or image checks with the project's Vite+, ESLint, Biome, or oxlint setup (detecting `npm`, `pnpm`, `bun`, or `yarn`, plus monorepo workspace roots). Run it from the folder that holds the project's lint config, a monorepo's root usually, and review `git diff` afterwards. It also names the [pull request check](#add-a-pull-request-check), first in a project without a linter, as a lint can't warn on images named only in Markdown, CSS or most templates.

With `--write`, it adds the plugin and the rule to the `.oxlintrc.json` that governs the folder and leaves the rest of the file as it is (one written on a single line is laid out again), looking up to the git repository's top (else the workspace's root): in a workspace package, that's the root's config, which a new one in the package would replace. Without one, it creates `.oxlintrc.json`. For ESLint, it creates `eslint.config.mjs` / `eslint.config.cjs` (adding JSX parsing when JSX or React/Preact/Solid/Qwik is detected) where no ESLint config governs the folder. For Biome, it adds `"check:images"` to `package.json`, keeping its indent and line endings. It never edits a config in code (`eslint.config.*`, `oxlint.config.ts`, `vite.config.ts`), nor JSONC with comments or trailing commas, and it creates no `eslint.config.mjs` next to an old-style `.eslintrc*` or a `package.json` `eslintConfig`, which ESLint 8.57 and later would then stop reading.

Setup reuses a named Oxlint plugin, including one declared in a relative `extends` file. For example, an existing plugin named `photos` gets `photos/compressible-image`. Setup preserves any inherited rule severity and options. ESLint setup uses the package available to the config owner, including a project that only installs `eslint-plugin-slimdeer`. Only an exact match to the generated ESLint starter counts as already set up. For a custom config, run `npx eslint --print-config src/index.js` with a real file and look for `slimdeer/compressible-image` at severity `1` or `2`. Install the dependency shown by `--init` before running the linter. If the shared config belongs to the workspace root, run the install command there.

With `--skill`, copies the bundled `SKILL.md` into `.agents/skills/oxlint-plugin-slimdeer/SKILL.md` at the workspace or project root on Node 20+ without needing an external installer, and into `.claude/skills/oxlint-plugin-slimdeer/SKILL.md` too where that root has a `.claude` folder (Claude Code reads skills there). A `SKILL.md` there that differs from the bundled one (edited, or another version's) is left as it is unless `--force` is given.

Whenever it writes nothing, its output starts with `Nothing written:`, then says why (and, where a step is left, prints the instructions). Exit codes: `0` when the config or skill is in place, written now or already there; `1` when it wrote nothing and a step is left to do by hand; `2` on a usage mistake or an error. `--init` alone exits `0`. Combining `--skill` with `--write` also requests linter setup.

### Add a pull request check

The [starter workflow](ci.md#0-zero-install-github-action) gives the job read access to the repository. It runs at quality 90 and reports findings without blocking a PR. Incomplete checks fail.

```sh
npx oxlint-plugin-slimdeer --init --ci
npx oxlint-plugin-slimdeer --init --ci --write
```

The first command prints the workflow. The second creates `.github/workflows/images.yml` at the Git root, falling back to the workspace or project folder outside Git. It leaves an existing `images.yml` or `images.yaml` untouched. If yours differs, compare the two and merge the changes you want. This mode only accepts `--write` and leaves linter configuration and skills alone.
