<p align="center">
  <img src="https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/.github/logo.svg" alt="" width="80" height="80">
</p>

<h1 align="center">oxlint-plugin-slimdeer</h1>

<p align="center"><strong>Catch oversized screenshots in pull requests and in your editor.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/oxlint-plugin-slimdeer"><img src="https://img.shields.io/npm/v/oxlint-plugin-slimdeer" alt="npm version"></a>
  <a href="https://github.com/lndgalante/oxlint-plugin-slimdeer/actions/workflows/ci.yml"><img src="https://github.com/lndgalante/oxlint-plugin-slimdeer/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
</p>

Slimdeer measures how much smaller a PNG or JPEG could be and shows you the result before you decide what to keep. The [GitHub Action](#ci) reports savings on pull requests in any repository. The [oxlint](https://oxc.rs/docs/guide/usage/linter) and [ESLint](#quick-start-with-eslint) plugins point to the line of code that uses the image. Checks use the bundled [Blood engine](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/engine/README.md). It runs locally in WebAssembly. See the [engine and Oxlint benchmarks](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/bench/engines/README.md) for timings, memory and savings. Checks upload nothing and leave images unchanged.

**[Check screenshots in pull requests](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/check-screenshots-in-pull-requests.md)** · [Copy the workflow](#ci) · [Compare five example images](https://lndgalante.github.io/oxlint-plugin-slimdeer/) · [Set up editor warnings](#quick-start-with-oxlint)

## Try it on your images

Run this from your project folder. You can add a folder like `public` to start small.

```bash
npx oxlint-plugin-slimdeer --check
```

If `npx` stops with `EBADDEVENGINES`, as in a project made by a recent `pnpm init`, start this page's commands with `pnpm dlx` or `bunx` in place of `npx`. Once the package is installed, `pnpm exec` works too.

By default, Slimdeer flags images that could be at least 4 KiB and 10% smaller at about the same visual quality. Exit **0** means no image met both thresholds. **1** means the check found savings. **2** means it couldn't complete.

Open the local review page to compare the proposed files with the originals.

```bash
npx oxlint-plugin-slimdeer --review --open
```

Add `--serve` to change the quality and apply selected changes in the browser. For editor warnings, preview the setup with `npx oxlint-plugin-slimdeer --init`. Add `--write` when you're ready to configure the linter. This project maintains its own compression search in [Blood](https://blood-lang.org/) and uses the codecs and perceptual scoring from [HeyDeer's slimdeer](https://github.com/heydeer/slimdeer).

![The command's review page in a browser: public/hero.png, an arcade stick, split by a divider into before (509 kB) and after (119 kB), with "Quality 87/100: looks the same side by side", a "Hold for before" button, and Fit, 100% and 200% buttons. The bar at the bottom says "5 of 5 images ticked: could save 758 kB (1.0 MB → 283 kB, 73% smaller)" above the command that shrinks them and a Copy button](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/docs/images/review.png)

[**imagelint.dev →**](https://imagelint.dev) · [**Try the full 5-image interactive review page →**](https://lndgalante.github.io/oxlint-plugin-slimdeer/) (drag the divider, zoom to 200%, or hold `Space` to flicker on this repository's example images).

Here’s part of the [terminal report](#check-without-a-linter) for the example app. The pictures of the editor and the pull request are from an earlier version, so they show other sizes.

```
…
public/photo.jpg: could be 64% smaller (235 kB → 85 kB, quality 76/100: looks close, with differences you might spot side by side)
src/assets/diagram.png: could be 75% smaller (248 kB → 62 kB, quality 90/100: looks identical)
public/hero.png: could be 77% smaller (509 kB → 119 kB, quality 87/100: looks the same side by side)
slimdeer: 5 images could be 758 kB smaller (1.0 MB → 283 kB, 73% smaller). Images unchanged.
```

**Maintain a documentation site?** [Try the read-only check for 30 days](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/showcase.md#try-the-check-for-30-days) and tell us which screenshots you actually changed.

The score is [SSIMULACRA2](https://github.com/cloudinary/ssimulacra2), a perceptual metric out of 100; the words after it are how the tool reads it. JPEG photos often land in the 70s, like `photo.jpg` here: look at those first, or review them alone at a higher target, as in `--review public/photo.jpg --target 90`.

- **Where it pays:** images served as committed (plain `<img>`, CSS backgrounds, share images, `public/` in Vite and Astro). Behind `next/image`, Astro's `<Image>` or an image CDN, shrinking mostly saves repository and build size and adds a second lossy pass: leave those folders out with [`exclude`](#options).
- **Using ESLint?** ESLint 9 and 10 run the same rule, without oxlint ([quick start](#quick-start-with-eslint)).
- **Shrinking is lossy, so commit first.** An image git can't restore is copied to `node_modules/.cache/slimdeer/originals` first, with a line that says how to put it back. File names and formats stay the same, so no code changes.
- **On your local review page**, drag the divider or hold `Space` / **Hold for before** to flicker, untick any image to keep as it is (unticked images get a ready-to-paste `--target 90` retry command and `exclude` snippet), then run the command it gives. Outside CI, the page and the shrink reuse the files a lint or `--check` just made, so you don't wait for them twice.
- **The first run** takes about a second per image on a recent laptop (a full-size camera photo can take ten), with one worker per core, up to eight. Later runs read the cache. In a big project, start with one folder, like `--review public`. The cache and the page go in `node_modules/.cache/slimdeer`. It needs Node 20.19+ or 22.12+.
- **WebP or AVIF?** The command also writes copies in those formats, compared at the same quality scores ([WebP and AVIF](#webp-and-avif)).

**Working through a coding agent?** Install [the project skill](#for-coding-agents) or paste this prompt for a read-only review.

```text
Check this project's images with oxlint-plugin-slimdeer (lossy, runs on this machine,
uploads nothing). Change no image.
1. Run `npx --yes oxlint-plugin-slimdeer --check --json`. It can take a few seconds per
   image on a slow machine. Exit code 1 means it lists images, not that it failed. If npx stops with
   EBADDEVENGINES, use `pnpm dlx` or `bunx` in place of `npx --yes`.
2. Tell me the total and the biggest savings (up to 10): path, size now and after,
   quality score. Point out any that score below 80.
3. Run `npx --yes oxlint-plugin-slimdeer --review`, give me the address it prints, if any,
   and stop.
```

**In use:** [Kalia](https://kalia.app) reports about 370 images shrunk across 12 client repositories, from about 155 MB to about 74 MB by its own count, with product photos raised to `--target 85` ([showcase](#showcase)). Savings vary by image: on pinned copies of public repositories, `--check` flagged all 19 of the Vue docs' guide images (72% smaller in all, each scoring 89 or more) but only 2 of Starlight's 12 small portraits (7% smaller in all), in repository bytes ([the trials](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/bench/TRIALS.md)).

## Why a lint rule

Compressing your images once fixes today's. The rule also catches next month's 2 MB screenshot, whether you, a teammate or a coding agent adds it: in the pull request, with the lint in CI ([see one](https://github.com/lndgalante/slimdeer-demo/pull/1/files)), and in your editor:

![VS Code with the Oxc extension: "/hero.png" in App.jsx is underlined, and the hover says hero.png could be 70% smaller (509 kB → 151 kB) and gives the command that shrinks it](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/docs/images/editor.png)

Vite copies `public/` to the build as it is, and Astro never optimizes images there. The usual fixes run at other moments:

| | When it runs | The committed file |
|---|---|---|
| **Build plugins** like vite-plugin-image-optimizer | during each build, lossless by default | stays heavy |
| [**calibreapp/image-actions**](https://github.com/calibreapp/image-actions) | on pull requests | commits optimized files by default. `compressOnly: true` skips the commit and comment |
| **Imgbot** | in pull requests it opens, lossless by default | recompressed |
| **TinyPNG** | when someone uploads the images; its API needs a key | recompressed |
| **Lighthouse** | on a running page, estimating savings from bytes per pixel | unchanged |
| **This rule** | in your editor, lint and CI, on the line that names the image | unchanged until you run the command it gives |

## Quick start with oxlint

Needs Node 20.19+ or 22.12+ and oxlint 1.60+. oxlint's JS plugins are alpha, so pin oxlint's version:

```bash
npm install --save-dev --save-exact oxlint
npm install --save-dev oxlint-plugin-slimdeer
```

pnpm 12 then lists the package's `skills` as awaiting approval. That is [the skill for coding agents](#for-coding-agents), not a script: the lint works without it, and `pnpm approve oxlint-plugin-slimdeer` adds it to `.claude/skills`.

No `.oxlintrc.json` yet? Create it next to `package.json`:

```json
{
  "jsPlugins": ["oxlint-plugin-slimdeer"],
  "rules": { "slimdeer/compressible-image": "warn" }
}
```

Already have one? Vite's React templates and `npx oxlint --init` create it. Add the package under `jsPlugins`, not `plugins`, and put the rule inside the `rules` the file already has: of two `rules` keys, the last one silently wins. In a new Vite React app (the JavaScript template; the TypeScript one also lists `"typescript"` in `plugins`), the file becomes:

```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "oxc"],
  "jsPlugins": ["oxlint-plugin-slimdeer"],
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }],
    "slimdeer/compressible-image": "warn"
  }
}
```

Then run `npx oxlint`. It warns on each heavy image, then sums them up. A new app may show no warning, and that can be right: the image in Vite's template would save less than 4 KiB, so it isn't flagged, and the first lint ends by saying so ([What a lint shows](#what-a-lint-shows)). To run without oxlint's own default rules, set `"categories": { "correctness": "off" }` in the file (change the key if the file already has one): only the rules the file names then run.

## Quick start with ESLint

If your project already lints with ESLint 9 or 10, ESLint runs the same rule and shares oxlint's cache. Needs Node 20.19+ or 22.12+ (22.13+ for ESLint 10).

If you already have `oxlint-plugin-slimdeer`, use `import slimdeer from "oxlint-plugin-slimdeer";` and skip installation. For an ESLint-only project, install the wrapper and import it directly.

```bash
npm install --save-dev eslint-plugin-slimdeer
```

The recommended config turns the rule on for the files the rest of your config lints.

```js
// eslint.config.mjs
import slimdeer from "eslint-plugin-slimdeer";

export default [
  // ...your config, which parses your JSX or TypeScript
  slimdeer.configs.recommended,
];
```

No config for your JSX yet? ESLint then lints no `.jsx` file, and the rule warns on nothing. Put this object before `slimdeer.configs.recommended`:

```js
  { files: ["**/*.{js,jsx}"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
```

For TypeScript, [add a config object with its parser](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md#eslint-setup).

Run `npx eslint --print-config src/index.js` with a real file you lint. Look for `slimdeer/compressible-image` with severity 1 or 2. Then run `npx eslint .` without `--cache` so the rule sees image changes even when the code stays the same.

## Quick start with Vite+

Vite+ brings its own oxlint, so install only the plugin: `vp install -D oxlint-plugin-slimdeer`. `vp lint`, and editors that start `vp lint --lsp`, read the `lint` block of `vite.config.ts`, not `.oxlintrc.json`:

```ts
// vite.config.ts
import { defineConfig } from "vite-plus";

export default defineConfig({
  // ...your config
  lint: {
    jsPlugins: ["oxlint-plugin-slimdeer"],
    rules: { "slimdeer/compressible-image": "warn" },
  },
});
```

Then run `vp lint`. A new Vite+ app pins its package manager, so `npx` can refuse to run in it (`EBADDEVENGINES`): under Vite+, the printed commands start with `vp exec`, and the `npx oxlint-plugin-slimdeer` commands on this page run the same way, as in `vp exec oxlint-plugin-slimdeer --review --flagged`.

## Quick start with Biome

Biome doesn't lint image files directly, so run `npx oxlint-plugin-slimdeer --init --write` to add an image check script to `package.json`:

```bash
npm install --save-dev oxlint-plugin-slimdeer
npx oxlint-plugin-slimdeer --check
```

In CI, gate pull requests with `--check --since "origin/main"` or the [GitHub Action](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/ci.md).

## What a lint shows

Each warning ends with the command that shrinks its image. Below quality 80, where a difference may show side by side, it gives the command that shows the image before and after first (here in oxlint's `unix` format):

```
src/App.jsx:15:16: photo.jpg could be 64% smaller (235 kB → 85 kB) and look close, with differences you might spot side by side (quality 76/100). Lossy, so see it first: npx oxlint-plugin-slimdeer --review public/photo.jpg; then, to shrink it, run: npx oxlint-plugin-slimdeer public/photo.jpg [Warning/slimdeer(compressible-image)]
```

After the warnings, the rule sums them up, each image once, biggest saving first (here in `example/`, shortened):

```
slimdeer: 4 flagged images could be 753 kB smaller in all (1.0 MB → 275 kB, 73% smaller):
  image                           now    after   saves  quality
  public/hero.png              509 kB → 119 kB  391 kB       87
  src/assets/diagram.png       248 kB →  62 kB  186 kB       90
  public/photo.jpg             235 kB →  85 kB  150 kB       76
  src/assets/crystal-ball.png   35 kB → 9.0 kB   26 kB       86
…
slimdeer: to see the 4 flagged images before and after on one page first (1 below quality 80), run: npx oxlint-plugin-slimdeer --review --flagged --lint-id …
slimdeer: to shrink the 4 flagged images in place (lossy, so commit first), run: npx oxlint-plugin-slimdeer --flagged --lint-id …
```

The `…` after `--lint-id` stands for your selection ID. Keep that ID and the review page's `--reviewed` value in the commands you copy. If the selection or preview has changed, repeat the lint or review. [What the checks cover](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/cli.md#review-images-before-and-after)

`--review --flagged` shows the images in the last saved list, at the targets it measured them at, and `--flagged` shrinks them in place. The shrink keeps each file's name and format, so no code changes, and marks what it writes, so the rule doesn't flag it again. Before it writes over an image git can't restore, it keeps the original in `node_modules/.cache/slimdeer/originals` and prints the command that puts it back ([Undo a shrink](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/cli.md#undo-a-shrink)). To keep an image as it is, add it to the rule's [`exclude` option](#options).

A first lint that finds nothing to flag says so in one line, with the thresholds. No warnings where you expect one? [Go through this list](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md#no-warnings).

## Check without a linter

`--check` measures without changing any image and needs no linter setup. It exits 0 when no image clears both thresholds, 1 when one does, and 2 on an error, so a CI step can gate on it, and `--json` prints one document under a versioned schema. `--since origin/main` checks only what a branch adds or changes, `--staged` what a commit would add, and `--config .oxlintrc.json` reuses the rule's options. [CLI reference](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/cli.md)

## WebP and AVIF

The command can also write a WebP or AVIF copy of an image at the quality score its PNG or JPEG shrink would have, so the sizes compare like for like. The original stays as it is, and the command lists the lines that still name it:

```bash
npx oxlint-plugin-slimdeer --check --format webp           # which images are worth it
npx oxlint-plugin-slimdeer --format webp public/hero.png   # write public/hero.webp
```

On this repository’s example app, three of five images cleared the extra savings thresholds. At matched quality they totaled 132 kB as WebP and 190 kB as PNG. Skip it where a framework or CDN already converts, and keep share images, icons and email images as PNG or JPEG. [WebP and AVIF guide](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/webp-avif.md)

## For coding agents

An agent adds images too, and the rule warns on them in the agent's own lint run. [The agent skill](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/skills/oxlint-plugin-slimdeer/SKILL.md) in this repository has a coding agent measure your images with `--check --json`, give you the review page's address, shrink only the images you approve, and, when you ask, write WebP or AVIF copies and list the code that still names the originals:

```bash
npx skills add lndgalante/oxlint-plugin-slimdeer
# or, with no installer, copy the skill that ships in the package:
npx oxlint-plugin-slimdeer --init --skill
```

`--init --skill` copies the skill into the project. Preview linter setup separately with `--init`. Adding `--write` can change your linter configuration.

The installer, [skills](https://github.com/vercel-labs/skills), needs Node 22.20 or later. Without a skill, paste [the prompt above](#try-it-on-your-images): the agent measures your images and reports the address of the review page.

## What gets flagged

The rule reads imports, `require`, `new URL(…, import.meta.url)`, JSX `src` and `srcSet`, CSS `url()` in inline styles and CSS-in-JS, and strings that start with `./`, `../`, `/` or an alias like `@/`. Under oxlint it sees the script parts of Vue, Svelte and Astro files; under ESLint with their parsers (vue-eslint-parser, say), the markup too. Images named only from CSS files, HTML, Markdown or markup get no warning, but the summary lists them, and `--check` and `--review` include them.

An image is flagged when it could be at least 4 KiB and 10% smaller. By default the rule picks a quality target between 70 and 90 for each image. A score in the 70s means "close, with differences you might spot side by side": look at those on the review page first. [What it flags, and what it skips](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md#what-it-flags)

## Editors

Warnings show in editors that run your project's oxlint as a language server: the [Oxc extension](https://github.com/oxc-project/oxc-vscode) for VS Code and its forks, Zed's Oxc extension (when `package.json` lists `oxlint` or `vite-plus`), and Neovim's `oxlint` config. With ESLint, ESLint's own editor extensions run the rule.

The editor never waits for the rule, which measures images in the background: a file shows its warnings the next time the editor lints it. Lint once from the command line first, or commit the cache, and they're there when you open a file.

## CI

Run `npx oxlint-plugin-slimdeer --init --ci` to preview this workflow. Add `--write` to create `.github/workflows/images.yml` if it’s missing. The workflow checks changed PNGs and JPEGs without installing project dependencies. The job summary shows potential savings and links to matching Markdown, MDX and CSS lines. This example has read-only permissions.

```yaml
# .github/workflows/images.yml
name: Image review
on: pull_request
permissions:
  contents: read
jobs:
  images:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: lndgalante/oxlint-plugin-slimdeer@v1
        with:
          target: "90"
          fail-on-findings: "false"
```

Start with a quality target of 90 for screenshots. Findings leave the check green. An incomplete check still fails. To enforce your image budget, set `fail-on-findings: "true"`. The [CI guide](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/ci.md#0-zero-install-github-action) covers Git LFS, quality targets and optional PR comments.

Or lint each pull request, with an annotation on the line that names a heavy image ([see it live](https://github.com/lndgalante/slimdeer-demo/pull/1/files)): run `npx oxlint --format github` after `npm ci`, `npx eslint .` with ESLint, or `vp lint --format github` with Vite+.

![A GitHub pull request's Files changed tab: under the added line that uses /hero.png, a check warning from slimdeer(compressible-image) says hero.png could be 70% smaller (509 kB → 151 kB) and gives the command that shrinks it](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/docs/images/pull-request.png)

For a full project lint, a cold cache means CI measures every image. To skip that, commit one: set `"settings": { "slimdeer": { "cacheDir": ".slimdeer" } }`, run `npx oxlint-plugin-slimdeer --check --cache-dir .slimdeer`, and commit the folder. To block only new heavy images, set the rule's severity to `"error"` and list the existing ones in `exclude`. PR comments, `lint-staged` hooks and `actions/cache`: [docs/ci.md](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/ci.md)

## Options

Pass options after the severity, like `["warn", { "exclude": ["public/originals", "**/fixtures/**"] }]`:

- `exclude` (default `[]`) leaves out paths or patterns, relative to the project's folder.
- `target` (`"auto"`) is the quality to keep: `"auto"`, or a SSIMULACRA2 score, where 90 looks identical and 80 the same side by side.
- `minSavedBytes` (`4096`) and `minSavedPercent` (`10`) set the smallest saving worth a warning. An image must clear both.
- `scan` (`"project"`): `"referenced"` measures only the images the linted files name, for linting a few files. [Compare them](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/bench/README.md#comparing-scan-scopes).
- `unreferenced` (`"summary"`): `"flag"` includes CSS/HTML/Markdown images in `--flagged`, and `"error"` also fails the lint run when they exceed both thresholds.

With ESLint's recommended config, set the rule again in a config object after it. [All options](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md#options)

## Questions

- **Does it upload my images?** No. The engine ships in the package as WebAssembly: no upload, no API key, no dependencies, no native binaries, no install scripts.
- **Is it lossless?** No. Each warning shows the SSIMULACRA2 score, how close the result looks to the original out of 100. For photos and screenshots with small text, try `"target": 90`.
- **Does it resize images?** No. Only the file gets smaller.
- **Does it help behind `next/image`, Astro's `<Image>` or an image CDN?** Less: they re-encode images anyway, and the warning says so. Images served as committed count fully.
- **How slow is the first run?** An app with 35 images takes [about 3 seconds](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/bench/engines/README.md#the-engine-in-100) on an M3 Max, one engine per core (8 at most). Later runs read the cache.

[More questions and answers](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/faq.md): TinyPNG and Squoosh, where it doesn't work, benchmarks, WebP and AVIF support.

## Learn more

- [Rule reference](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md): options, settings, ESLint setup, caching and exclusions.
- [CLI reference](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/cli.md): `--check`, `--review`, `--staged`, `--since`, `--init`, undo, and the JSON.
- [Programmatic API](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/api.md) for scripts and build steps requires 0.7.0 or later.
- [CI and pull requests](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/ci.md), [frameworks](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/frameworks.md), [WebP and AVIF](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/webp-avif.md), [questions](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/faq.md) and [what 1.x keeps stable](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/roadmap.md).
- Also: [CHANGELOG.md](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/CHANGELOG.md), [FINDINGS.md](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/FINDINGS.md) (design notes) and [CONTRIBUTING.md](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/CONTRIBUTING.md).

Report problems with the engine, rule, or command in [this repository's issues](https://github.com/lndgalante/oxlint-plugin-slimdeer/issues). Include the package version, the command and a sample image you can share. Questions and ideas go to [Discussions](https://github.com/lndgalante/oxlint-plugin-slimdeer/discussions). Formerly named oxlint-plugin-pngdeer, until 0.5.0: [moving to the new name](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/migration.md#moving-from-oxlint-plugin-pngdeer).

## Showcase

[Kalia](https://kalia.app) builds and runs apps and websites for small and mid-size companies. Its coding agents run this package through a skill and end each run in a pull request that people review; Kalia reports about 370 images shrunk across 12 client repositories, from about 155 MB to about 74 MB. [The full report](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/showcase.md#kalia)

[Multabot](https://multabot.com.ar) tracks traffic fines in Argentina. At `--target 90`, three images its Astro site serves from `public/` became 67% smaller in all (965 kB → 317 kB), and the site shipped them. [The full report](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/showcase.md#multabot)

| Original | Compressed at quality 90 |
|---|---|
| ![Multabot's social preview: the headline "Las multas de tu flota, en un solo tablero." beside a glowing dotted map of Argentina and a list of speeding fines](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/docs/images/showcase/multabot/opengraph.png)<br>Social preview · 370,801 bytes | ![Compressed social preview with the same headline, map and list of fines](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/docs/images/showcase/multabot/opengraph.optimized.png)<br>66,520 bytes · 82% smaller |
| ![Photo of a man smiling at a laptop that shows a fleet dashboard, with trucks outside the window](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/docs/images/showcase/multabot/flotas.jpg)<br>Blog photo · 108,899 bytes | ![Compressed photo of the same man, laptop and trucks](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/main/docs/images/showcase/multabot/flotas.optimized.jpg)<br>60,161 bytes · 45% smaller |

Using the rule or the command in a real project? We'd like to feature more. [Share yours in Show and tell](https://github.com/lndgalante/oxlint-plugin-slimdeer/discussions/new?category=show-and-tell): what it caught, how much smaller the images became, and whether the result looked good enough to ship. [A prompt](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/showcase.md#a-prompt-to-share) helps a coding assistant draft one.

## License

[MIT](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/LICENSE). The engine's dependencies keep their own licenses ([Blood notices](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/engine/BLOOD_LICENSE.txt) and [engine/THIRD_PARTY_LICENSES.txt](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/engine/THIRD_PARTY_LICENSES.txt)), and [engine/README.md](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/engine/README.md) says where the engine comes from. The example images keep theirs ([example/SOURCES.md](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/example/SOURCES.md)), and the MIT license doesn't cover the showcase images. JPEG output is encoded with mozjpeg: this software is based in part on the work of the Independent JPEG Group. AVIF output is encoded with libaom, under the BSD-2-Clause license and the Alliance for Open Media Patent License 1.0, with parts of it under BSD-3-Clause and MIT.
