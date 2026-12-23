# slimdeer/compressible-image

Flags PNGs and JPEGs that [slimdeer](https://github.com/heydeer/slimdeer), HeyDeer's open-source lossy image compressor, would make at least 4 KiB and 10% smaller at about the same visual quality, on the line of code that uses them. The engine ships in this package as WebAssembly: images are measured on your machine and never uploaded.

**Related guides:** [CLI Reference (`--check`, `--review`, `--config`, `--staged`, `--since`, `--jobs`, shrink, undo)](../cli.md) · [WebP and AVIF](../webp-avif.md) · [CI and Pull Requests](../ci.md) · [Upgrading and Migration](../migration.md) · [Roadmap to 1.0.0](../roadmap.md)

[What it flags](#what-it-flags) · [No warnings?](#no-warnings) · [Options](#options) · [ESLint setup](#eslint-setup) · [Settings](#settings) · [The cache](#the-cache) · [What it skips](#what-it-skips) · [Turning it off](#turning-it-off) · [When not to use it](#when-not-to-use-it)

## What it flags

Any string in JS or TS (and the script blocks of Vue, Svelte, and Astro files, Astro's frontmatter included) that names a local `.png`, `.apng`, `.jpg`, or `.jpeg` file as a whole path, in a `srcSet`, or in a CSS `url()`, when slimdeer can save at least 4 KiB (4096 bytes) and 10% of it:

```jsx
import hero from "./hero.png"; // ⚠ hero.png could be 70% smaller (509 kB → 151 kB) …
const banner = new URL("./banner.jpg", import.meta.url); // ⚠ when banner.jpg could be smaller
export const Logo = () => <img src="/logo.png" srcSet="/logo.png 1x, /logo@2x.png 2x" />; // ⚠ each file
export const Avatar = () => <img srcSet="/me.jpg?v=2 1x, /me@2x.png?v=2 2x" />; // ⚠ each file, query and all
export const Hero = () => <div style={{ backgroundImage: "url(/hero.png)" }} />; // ⚠ CSS url() in a string
const Card = styled.div`background: url(/card.png) no-repeat;`; // ⚠ and in a CSS-in-JS template
const icons = { star: "/icons/star.png" }; // ⚠ any string that is an image's path
export const Photo = () => <img src="/my%20photo.png" />; // ⚠ public/my photo.png, read as a browser reads it
```

Under oxlint, the markup of `.vue`, `.svelte` and `.astro` files gets no warning: oxlint gives a JS plugin only the script block, so an image only the markup names (`<img src="/hero.png">`) shows in [the summary](#the-summary) instead, and `"unreferenced": "flag"` adds it to `--flagged` ([Frameworks](../frameworks.md)). Under ESLint, markup gets its warnings with `vue-eslint-parser`, `svelte-eslint-parser` or `astro-eslint-parser`, which the ESLint plugins for Vue, Svelte and Astro set up.

Commas inside filenames in `srcSet` stay with their URL (`srcSet="/spring,sale.jpg 1x, /spring,sale@2x.jpg 2x"`). Remote URLs, runtime template interpolations in a path (`/images/${name}.png`, though one only in its query, `/hero.png?v=${version}`, still names the file, and so does a whole path after one expression, `${origin}/og.png`), missing files, bare paths without `./`, `../`, `/` or an alias (an import from a package linked in the same workspace, like `@acme/assets/logo.png`, does count), and HTML inside strings (`innerHTML`) are not flagged (the summary lists HTML-only mentions separately).

Each image warns once per file at its first mention, underlining only its own path. Outside an editor, repeated mentions across files get a shorter warning (`as warned where it's first used`). Quality is reported as a SSIMULACRA2 score out of 100 (`90+` identical, `80+` the same side by side, `70+` close with differences you might spot side by side, `< 70` visibly different). Below quality 80, the warning leads with `--review` before offering the shrink command (splitting long commands onto separate lines in oxlint's default format so they never wrap past 398 columns).

### Frameworks

- **Next.js (`next/image`):** When every mention of an image in a file is a `src` of `next/image`, `next/legacy/image`, or `next/future/image` (without `unoptimized`, `loader`, spread props, animated PNGs, or `unoptimized`/`loaderFile` in `next.config.*`), the warning notes that `next/image` re-encodes it for visitors.
- **Astro (`astro:assets`):** When every mention of an imported image in a file (including `.astro` templates and `getImage({ src })` calls) goes through `Image`, `Picture`, or `getImage` from `astro:assets` (without spread props or `passthroughImageService` in `astro.config.*`), the warning notes that `astro:assets` re-encodes it for visitors. String paths from `public/` (`<Image src="/hero.png" />`) are not marked as re-encoded because Astro serves `public/` files as committed.
- **Nuxt (`@nuxt/image`):** When every mention in a file (including `.vue` `<template>` tags and Vue 3.4+ `:src` shorthand in oxlint and ESLint `vue-eslint-parser`) is a `src` of `<NuxtImg>` or `<NuxtPicture>` (from `@nuxt/image` / `#components`, or auto-imported when `package.json` depends on `@nuxt/image`, without `provider="none"`, spread bindings, or `provider: "none"` in `nuxt.config.*`), the warning notes that `@nuxt/image` re-encodes it for visitors. For a PNG it adds that `<NuxtImg>` can still send a PNG when no format or size is set, so a smaller file then helps visitors too.
- **SvelteKit (`@sveltejs/enhanced-img`) and `vite-imagetools`:** When `package.json` depends on `@sveltejs/enhanced-img` (`?enhanced` imports or `<enhanced:img src={...} />` in `.svelte` templates), or on it or `vite-imagetools` (transform query imports such as `?w=800&format=webp` or `?webp`), the warning notes that the framework/plugin re-encodes the image for visitors.
- **React Native and Expo:** A reference to `logo.png` also checks Metro scale/platform variants (`logo@2x.png`, `logo.ios.png`, `logo@2x.android.png`, etc.) in the same folder.
- **Gatsby:** Root paths look in `static/`; Gatsby's `public/` build output is excluded unless `settings.slimdeer.publicDirs` explicitly includes `"public"`.
- **Workspaces (Nx, monorepos):** Root paths check `public/` and `static/` from the file's directory upward to the project root, nearest first.

### The quality floor

The automatic target picks a per-image quality around TinyPNG's level and never settles below 70. If an automatic result scores below 70, slimdeer retries at target 70; if nothing reaches 70, the image is not flagged and the lint reports once how many images the floor turned down (with a `--check` command that names them). Explicit `target` values below 70 are still allowed when requested.

### The summary

Outside editors, a command-line lint prints a summary table on stderr (biggest saving first), lists unreferenced or non-JS/TS images (CSS, HTML, Next.js `app/` metadata files, Markdown, or unused files), and saves `node_modules/.cache/slimdeer/flagged.json` for `--review --flagged` and `--flagged`. A first lint that measures images and flags none prints a single verdict line naming the thresholds. Machine formats (`json`, `sarif`, `junit`, `checkstyle`, `gitlab`), `--quiet`, and `eslint --cache` omit the summary.

Each unnamed image's row says which file names it. When none does, `path may be built in src/Icon.tsx` points at code that could lead to it, like `/icons/${id}.png` for `public/icons/github.png`. Such a path fits every image in its folder, so check the values it takes before deleting one. It counts only with its extension written out and enough of the path to say where it leads, not as `/icons/${file}`. `nothing names it` means that neither was found, though a path put together in another way, as with `path.join()`, can still lead to it. With more images than rows, the summary also prints the `--review` command that shows them all on one page.

In 0.7.0 the count and savings alongside `--flagged` cover the entire saved selection, including unreferenced images requested with `"flag"` or `"error"`. Keep `--lint-id` in the suggested review and shrink commands so a different lint cannot silently replace that selection. An incomplete run or ESLint `--cache` attempts to remove the old list. A failed update gives no new bulk command. Run a full lint again before using the list, especially if the directory was read-only.

## No warnings?

Check in order:

1. **Config:** in `.oxlintrc.json`, put `"oxlint-plugin-slimdeer"` under `jsPlugins` (not `plugins`) and merge into an existing `rules` object. Vite+ reads the `lint` block of `vite.config.ts`. Run `npx oxlint-plugin-slimdeer --init` for a tailored snippet.
2. **Versions:** Node 20.19+ or 22.12+, oxlint 1.60+ (64-bit little-endian only).
3. **ESLint files:** make sure ESLint lints and parses your `.jsx`/`.tsx` files (see [ESLint setup](#eslint-setup)), and run without `--cache`.
4. **Editor:** editors measure in the background; lint once from the CLI or re-edit the file after background measuring finishes.
5. **Path & thresholds:** paths must start with `./`, `../`, `/` or an alias, and savings must clear both `minSavedBytes` (4096) and `minSavedPercent` (10) at quality ≥ 70. For `/image.png` in a shared package, add the folder of the app that serves it to [`publicDirs`](#settings).

## Options

```json
"slimdeer/compressible-image": ["warn", { "minSavedBytes": 4096, "minSavedPercent": 10, "target": "auto", "measure": "auto", "scan": "project", "unreferenced": "summary", "exclude": [] }]
```

| Option | Default | What it does |
|---|---|---|
| `minSavedBytes` | `4096` | Minimum saving in bytes (4 KiB is Lighthouse's threshold). Smaller files are never measured. |
| `minSavedPercent` | `10` | Minimum saving as a percentage of the file size. |
| `target` | `"auto"` | `"auto"` (TinyPNG-like, never below 70) or an explicit SSIMULACRA2 score `0–100`. |
| `measure` | `"auto"` | `"auto"` (background in editors, synchronous in CLI/CI), `"always"` (wait even in editors), or `"never"` (read cache only). |
| `scan` | `"project"` | `"project"` batches all project images in parallel on the first file; `"referenced"` measures only images named in the linted files (ideal for `lint-staged`). |
| `unreferenced` | `"summary"` | With `scan: "project"`, `"summary"` lists non-JS/TS images (CSS, HTML, Markdown, and under oxlint the markup of `.vue`, `.svelte` and `.astro` files) in the summary table only; `"flag"` also adds them to `--flagged`; `"error"` adds them to `--flagged` and fails the lint run. |
| `exclude` | `[]` | Paths or globs from the project's root, or for an image of another package, from that package's too (`*`, `**`, `?`, using `/` separators; case-insensitive on macOS/Windows; matched against physical paths through symlinks). |

When more than one project scan finds the same image over its thresholds, the strictest applicable `unreferenced` setting wins. In order, `"error"` takes precedence over `"flag"`, then `"summary"`. The strictest qualifying quality target is selected independently, so changing file or worker order cannot weaken the gate.

### Scan scope and exclusions

Use `"scan": "referenced"` for single-file or `lint-staged` runs to avoid measuring unrelated assets; keep `"scan": "project"` for full lints so all images batch in parallel. Patterns are rooted at the project folder (`*.png` matches root files; `**/*.png` matches at any depth).

## ESLint setup

`slimdeer.configs.recommended` enables the rule at `"warn"` for whatever files the rest of your ESLint config already parses:

```js
// eslint.config.js
import slimdeer from "oxlint-plugin-slimdeer";

export default [
  { files: ["**/*.{js,jsx}"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
  slimdeer.configs.recommended,
  // Optional: override options
  // { rules: { "slimdeer/compressible-image": ["warn", { target: 90 }] } },
];
```

For TypeScript, pass `languageOptions: { parser: tseslint.parser }` from `typescript-eslint` on `**/*.{ts,tsx}`. Run ESLint without `--cache` so warnings stay fresh and the summary prints. CommonJS configs load the plugin with `require("oxlint-plugin-slimdeer").default`.

If the project installs only the ESLint wrapper, use `import slimdeer from "eslint-plugin-slimdeer";` or `require("eslint-plugin-slimdeer").default`. Both packages expose the same recommended config.

## Settings

Shared across files under `settings.slimdeer` (in `.oxlintrc.json`, an ESLint config object, or Vite+'s `lint` block):

```json
"settings": {
  "slimdeer": { "publicDirs": ["public", "static"], "aliases": { "@/": "src/" }, "cacheDir": ".slimdeer" }
}
```

| Setting | Default | What it does |
|---|---|---|
| `publicDirs` | `["public", "static"]` (`["static"]` in Gatsby) | Folders checked for `/image.png` paths, nearest to the file first up to the project root. One may lead out of the package: in `packages/ui`, `"../../apps/web/public"` finds the images that app serves. |
| `aliases` | `tsconfig.json` / `jsconfig.json` `paths` (through `extends` & `references`) + `package.json` `"imports"` (`#...`), else `{ "@/": "src/", "~/": "src/" }` | Prefix-to-folder map, each folder relative to the project root or absolute (e.g., `"$lib/": "src/lib/"`, `"#assets/": "src/assets/"`). Setting it overrides automatic tsconfig/package.json reading. |
| `cacheDir` | `node_modules/.cache/slimdeer` | Root-relative cache folder. Commit a custom folder like `.slimdeer` (Prettier-formatted JSON) to keep CI and fresh clones warm. |

An exact local package import such as `"imports": { "#logo": "./src/logo.png" }` in `package.json` also works in 0.7.0. Use `import logo from "#logo"`, a re-export, a literal dynamic import or `require("#logo")`. An unrelated string like a fragment link `"#logo"` gets no diagnostic.

[`settings.slimdeer.documentation`](../ci.md#optional-settings-in-070) controls links in GitHub check reports read with `--config`. The linter still resolves code using its own settings.

## The cache

- **Content-addressed:** entries are keyed by SHA-256 of image bytes + engine output identity + target + format. Renamed or copied images reuse cached entries.
- Cached measurements are checked for consistent sizes, outcomes, scores and targets. Lint and format comparisons can measure invalid entries again. A damaged same-format measurement can make `--check` exit 2. Remove that measurement and retry. Keep the `originals/` backup folder intact.
- **Parallelism & memory:** uses up to 8 worker threads (`SLIMDEER_JOBS` overrides the worker cap) within an estimated memory budget of `min(totalMemory / 4, 4 GB)` (one core fewer in editors).
- **Locking & timeouts:** one batch runs per project at a time under a heartbeat-refreshed lock (stale locks are taken over after 1 minute). A first run exceeding 15 minutes stops and caches completed work. In 0.7.0 command-line lint reports a failed measurement batch, including a timeout or an engine that stops on an image, at the rule's severity. The diagnostic names one failed image when the worker could identify it. Incomplete runs withhold the bulk list. With `measure: "never"`, an uncached file is deliberately left unmeasured. Editors keep their background behavior.
- **Git safety:** the default `node_modules/.cache/slimdeer` automatically gets a `.gitignore` (`*`); custom `cacheDir` folders do not.
- For CI caching recipes (`cacheDir`, `actions/cache`, `--since`), see [CI and Pull Requests](../ci.md).

## What it skips

- Non-matching strings, remote URLs, and runtime expressions (silently).
- In the project scan (`scan: "project"`) and the summary: hidden folders, `node_modules` and test snapshots, and build output, coverage and vendor folders (`dist`, `build`, `out`, `target`, `coverage`, `vendor`, `test-results`, `playwright-report`, `storybook-static`, `cypress`) in the project's own folder and its `public/`. Deeper, like `src/assets/vendor`, they are scanned.
- Damaged images: a PNG or JPEG cut short, or one slimdeer can't read. `--check` names each one and exits `2`; the lint names those your code uses on stderr.
- Images over 40 MP (30 MP total across frames for APNG), CMYK JPEGs, JPEGs that keep 4:2:0 colors in separate scans without being progressive (slimdeer misreads them), grayscale PNGs with a color profile ([slimdeer#12](https://github.com/heydeer/slimdeer/issues/12)), non-PNG/JPEG files, and Git LFS pointers (reported on stderr in CLI runs; `--check` exits `2`).
- Images the automatic quality floor (< 70) turns down.
- Two known slimdeer 0.3.1 bugs (neither fails the lint or `--check`): flat-color JPEGs ([slimdeer#10](https://github.com/heydeer/slimdeer/pull/10)) and PNG fades to transparent at explicit targets ([slimdeer#9](https://github.com/heydeer/slimdeer/pull/9)). Each is printed once with its `exclude` escape hatch and cached cleanly.
- Non-64-bit-little-endian platforms (where oxlint skips JS plugins).

## Turning it off

- **Keep specific folders/files untouched:** add them to the rule's `exclude` option (`["warn", { "exclude": ["test", "e2e", "public/originals"] }]`).
- **One-off inline suppression:** `// oxlint-disable-next-line slimdeer/compressible-image` or `/* oxlint-disable slimdeer/compressible-image */` … `/* oxlint-enable slimdeer/compressible-image */` (or `eslint-` equivalents, also in an HTML comment in Vue or Svelte markup where that framework's ESLint plugin reads them). That reference stays out of the summary and `--flagged`. A different reference can still flag the same image.
- **ESLint 9.24+ bulk suppressions** apply to errors. With the rule set to `"error"`, `npx eslint . --suppress-rule slimdeer/compressible-image` writes `eslint-suppressions.json`. Review and commit the file if you want the same allowances in CI. ESLint counts reports per source file and rule. Exceeding a count brings back every report in that group.

The ESLint CLI summary and `--flagged` list honor those counts after all lint workers finish. An unsuppressed source can still flag a shared image. Use a JSON file for `--suppressions-location`. If the file cannot be read or a directory contains several suppression files, Slimdeer omits referenced images from the write list and prints a warning.

The rule cannot see ESLint's final severity. An old allowance can still keep an image out of the list after you switch to warnings. Run ESLint without `--cache` to refresh the list, then check `--review --flagged` before a bulk shrink. Use `exclude` to keep an image out of the rule across sources.

## When not to use it

When every image goes through an optimizer that re-encodes it for visitors anyway (`next/image`, Astro's `<Image>`/`<Picture>`, `@nuxt/image`, or an image CDN), shrinking committed sources mostly saves repository/build size and adds a second lossy pass. Behind `next/image`, `astro:assets`, and `@nuxt/image`, the warning calls this out; exclude those folders with `exclude` if you don't want them shrunk. Keep visual-regression baselines and test fixtures in `exclude`.

---

## Check images without changing them

See [CLI Reference: `--check`](../cli.md#check-images-without-changing-them) (including `--config`, `--staged`, `--since`, `--stdin`, `--jobs`, and exit codes).

### JSON

See [CLI Reference: JSON](../cli.md#json) for the `"schema": 1` contract and every `--check --json` field.

## Review images before and after

See [CLI Reference: `--review`](../cli.md#review-images-before-and-after).

## How to fix it

See [CLI Reference: Shrinking](../cli.md#how-to-fix-it).

### Undo a shrink

See [CLI Reference: Undo a shrink](../cli.md#undo-a-shrink) for `git restore` and kept originals in `node_modules/.cache/slimdeer/originals`.

## Write images as WebP or AVIF

See [WebP and AVIF Copies](../webp-avif.md) (including [Its JSON](../webp-avif.md#its-json)).

### Images left out

See [WebP and AVIF Copies: Images left out](../webp-avif.md#images-left-out) for every reason a source gets no copy.

## GitHub Actions job summaries

See [CI and Pull Requests](../ci.md).

## Upgrading

See [Upgrading and Migration](../migration.md#upgrading-from-050-to-06x).

## Moving from oxlint-plugin-pngdeer

See [Moving from oxlint-plugin-pngdeer](../migration.md#moving-from-oxlint-plugin-pngdeer) for step-by-step migration instructions from the package's former name.
