# Changelog

## 1.0.0 (2026-12-30)

The compression search is new, and most images are measured several times faster. The command, the rule's options, the settings, the API and the JSON schema are the same as in 0.7.1. [What 1.x keeps stable](docs/roadmap.md)

### The new engine

- The rule, command, API and review page use our own engine. Its search is written in [Blood](https://blood-lang.org/): it picks the quality, builds palettes and chooses the PNG, APNG, JPEG, WebP and AVIF settings. The codecs and the SSIMULACRA2 score still come from slimdeer 0.3.1. Both parts ship as WebAssembly in the package, with no new dependency. [How it works](engine/README.md)
- The first lint of the [benchmark app](bench/engines/README.md#the-engine-in-100), with 200 components and 35 images, went from 16.8 to 2.8 seconds on an M3 Max, and its peak memory from 2.5 to 1.2 GiB. With camera photos of up to 24 MP in the app, it went from 122 to 8.9 seconds.
- Each image is measured again once, because results from the old engine don't count for the new one. If you commit a cache, [refill it](docs/migration.md#upgrading-to-100). If you use `measure: "never"`, run `--check` once with the same cache directory and target.
- Sizes and scores differ from 0.7.1's. At `auto` the total saving is about the same, and single images can come out smaller or larger, with a score a few points up or down. Images that this command already shrank stay as they are.
- An explicit `--target` is exact. 0.7.1 also took a file up to half a point below it. Where no palette reaches the target, a file with every pixel kept takes its place if it saves at least a tenth, and otherwise the image is listed as a miss, as before.
- JPEGs of one flat color, which keep that color, and PNGs that fade to transparent at an explicit target, are measured like any other image. 0.7.1 left them out for two bugs in its engine, so `leftOut[].bug` no longer appears in the JSON, nor `known` on an error from `compress()`.
- The engine checks its own score against a known value as it starts and after each image. On a machine that computes another one, the run stops with the reason, and nothing is written or cached.

### GitHub Action

- The Action's new tag is `@v1`. `@v0` stays at 0.7.1: change it to `@v1` in your workflows to get this release and later ones.

### Also fixed

- An image under 16 pixels on one side and 256 or more on the other keeps every pixel, as PNG or WebP, and such a JPEG stays as it is. The score can't judge a strip that thin: 0.7.1 could turn a 1×1080 gradient into three flat colors and call it identical.
- A JPEG cut short is nearly always turned down, at every target and as WebP and AVIF. 0.7.1 let one pass where its shrink wasn't smaller, and could write a copy with the missing part gray. What still passes: most progressive JPEGs cut between two scans, which look blurred and not gray, some with other data after the cut, and cuts that cost only the last few rows.
- A JPEG that samples colors more finely than brightness is turned down, with the reason, and `--check` exits 2 on it. Such files are rare. Earlier versions put black lines in their WebP copies.
- Frames of an APNG that come out identical stay separate, each with its own delay. 0.7.1 merged them into one that lasted as long.
- An image that missed the quality target, or a shrink without its orientation yet, can no longer make the lint take a different image for one that is already shrunk.
- `-o OUT --json` prints its JSON document also when the engine can't start.
- `--flagged` and `--review --flagged` say when another version of the plugin made the last lint, instead of only that the images changed since.

## 0.7.1 (2026-12-23)

From this release on, the owner approves each oxlint-plugin-slimdeer version on npm with two-factor authentication before anyone can install it. pnpm's `trustPolicy: no-downgrade` refuses 0.6.1 to 0.7.0 for the lack of that approval, which 0.6.0 had. [What the error means](docs/faq.md)

### What a shrink keeps

- Shrinking a draw.io or Excalidraw PNG keeps the editable diagram stored inside it, so the file still opens in its editor. Earlier versions deleted it: restore those from Git, or from `node_modules/.cache/slimdeer/originals` where a copy was kept. Reported sizes and savings now count the diagram. After a WebP or AVIF copy of one, the command says to keep the original, as the copy has no diagram.
- Shrinking a JPEG saved from a Display P3 canvas in Chrome keeps its color profile. So does one saved with another profile that has "sRGB" in its name and isn't plain sRGB, like a linear one. Earlier versions dropped them all, so the colors looked wrong: restore those originals and shrink them again.
- A JPEG that isn't progressive and keeps 4:2:0 colors in separate scans, which slimdeer misreads, is skipped, and `--check` exits 2 and names it. Such files are rare. Earlier versions turned one into green stripes and reported a good score: restore those originals.
- `--format` and `-o` leave out two kinds of JPEG, with the reason: those whose Display P3 or linear profile the copy would lose, and grayscale ones with a color profile, whose AVIF Chrome can't show. Earlier versions wrote those copies: delete them and use the JPEG.
- A PNG with 16 bits a channel is no longer called lossless when its shrink has 8: the line says so, and the outcome is `"hit"`, not `"exact"`. Use `exclude` for height maps and other images that code reads as data.
- The API and `-o --json` give a shrink that keeps every pixel a `score` of 100, as documented.
- A damaged image is skipped instead of failing every lint as an incomplete run: a PNG or JPEG cut short, one that fails a checksum, or one slimdeer can't read. Lint names it on stderr when code uses it. `--check` lists it, exits 2 and gives the `--exclude` command. Before, a JPEG cut short was shrunk into a valid file with the missing part gray.
- Only the images these fixes touch are measured again, once: PNGs that hold a diagram or 16 bits a channel, JPEGs with no end marker or with 4:2:0 colors in separate scans, and JPEGs whose profile has "sRGB" in its name but other colors or a plain gamma curve. If you use `measure: "never"`, run `--check` once with the same cache directory and target, or they go unchecked, and add any image it can't take to the rule's `exclude`.

### GitHub and Git

- Security: the GitHub Action no longer reads a Git repository that a pull request commits as plain files in a folder. In 0.6.8 to 0.7.0, with `working-directory` set to that folder or one inside it, the repository's config could make Git calls of the Action, such as `git fetch` and `git diff`, run a command on the runner. Workflows that use `pull_request_target` with the pull request's code checked out, or self-hosted runners, had the most to lose. On Windows, the command and the Action no longer run a `git.exe` that a project keeps in the folder they start in.
- The GitHub Action fails with `exit-code` 2 when the check crashes, even with `fail-on-findings: "false"`. An annotation says the check didn't finish and, on a Node older than slimdeer supports, names the version and points to `actions/setup-node`. Before, a report-only job on Node 18 stayed green with nothing checked, and a blocking one failed as if it had found savings.
- `--staged` and `--since` fail (exit 2) on a path or quoted glob that names nothing on disk or in Git before or after the change, as a check without them does. A typo in the Action's `paths` no longer passes, and neither does a pattern there that matches no image, like `docs/*.jpg` where every image is a PNG: name the folder instead. Paths the change deletes or renames still pass. A glob that matches nothing fails `--check` even when `--exclude` is set, unless the exclusions removed everything it matched.
- The Action works in container jobs where another user owns the checkout. It used to check every image and fail pull requests that changed none. With Git older than 2.38 it still checks every image, and now says why and what to run.
- Two uses of the Action on one pull request, with a different `working-directory`, `paths` or `format`, keep a comment each. The comment an earlier version left on an open pull request is taken over by the first one.
- `--check`, `--review`, shrink and the Git modes include images in `.github`, such as README screenshots and the social preview, and find the files there that name an image. Lint still skips that folder.
- `--since` applies `--exclude` and the config's `exclude` before it decides what changed, so an image moved out of an excluded folder is measured. A pure rename into the checked paths counts as a change. The check fails as incomplete when Git can't read an untracked folder in scope.
- `--since` no longer times out when hundreds of images are replaced under new names, and works in a partial clone that can't fetch old images. `--staged` and `--since A..B` read package boundaries with one Git listing in large monorepos, and find images named by a full path that goes through a linked folder.
- When Git refuses to answer, `--staged` and `--since` give Git's own reason, with the command that lets it read a repository another user owns.
- `--config` and `--init` read a shared oxlint config whose `extends` path has no `./` in front, as oxlint does. Before, the check used the default thresholds, and `--init --write` replaced the shared severity and options. When that file is in a package the job didn't install, the Action warns and checks without its options.
- Links to source lines in the job summary point to the commit that is checked out, also under `pull_request_target`. One very long line in a Markdown or CSS file can no longer stall the check. The starter workflow stops after 30 minutes.

### Lint

- The rule warns about more images that code names outright: a whole path after one expression, like `${origin}/og.png`, unless that is `__dirname` or a constant folder like `"/img"`; an image imported from a package linked in the same workspace, like `@acme/assets/logo.png`; and, under ESLint with `svelte-eslint-parser`, images in Svelte markup. Installed packages still get no warnings, and neither does what a linked package builds into its `dist`.
- The lint summary no longer calls an image unused when code builds its path, like `/icons/${id}.png`. The row says `path may be built in src/Icon.tsx`, and the hint to delete it is left out. The path needs its extension written out and enough text to say where it leads. `--format` says the same after writing copies.
- When more images without a warning could be smaller than the summary has rows for, it prints the `--review` command that shows them all on one page. Images that save the same no longer swap places between runs.
- In projects with `@sveltejs/enhanced-img` and no `vite-imagetools`, the note that a framework re-encodes an image also covers imports like `./hero.png?w=800`, and `<enhanced:img src="…">` in Svelte markup. For a PNG, the one about `@nuxt/image` adds that `<NuxtImg>` can still send a PNG when no format or size is set.
- `--flagged` leaves alone two kinds of image it used to shrink: one whose disable comment is an HTML comment in Vue or Svelte markup, under ESLint, and one the lint's `exclude` names from the image's own package when another package imports it.
- `eslint --fix` no longer deletes a disable comment that covers an image not measured yet, and no longer exits 0 when measuring failed and the fix had the file linted again. A file left behind by a killed ESLint run no longer makes a later clean lint fail. A very long line inside a string no longer slows the rule down.

### Review and setup

- The first `--review` or shrink after a lint or `--check` no longer compresses the same images again: on 42 images it went from about 45 seconds to under one. Images that 0.7.0 already measured have no kept file yet, so the first review after upgrading can take as long as before. Outside CI, the smaller files are kept in each package's `node_modules/.cache/slimdeer/previews`, up to about 100 MB, and checked before use. WebP and AVIF copies from `--check --format` are kept too.
- `--review --serve` serves its page only at a secret path in the address it prints. Before, another account on the same computer that found the port could open the page and shrink the listed images.
- After a shrink, the live page updates its heading, totals and text, and the terminal prints the command that puts back each original Git can't restore. A hidden box on the page no longer takes a Tab stop.
- A shrink command copied from the review page can be run again after a partial failure: images it already shrunk are left as they are, and it finishes the rest. An image changed since the review is still refused. A copied `--format` command exits 1 when it leaves an image out, instead of 0 with nothing written.
- Where `package.json` pins pnpm, Yarn or Bun in `devEngines`, npm refuses to run `npx`, so printed commands start with that package manager instead.
- `--init` names the pull request check, `--init --ci`, until a workflow has it. `--init --write` adds its entries to `.oxlintrc.json` in place and keeps the rest of the file's layout.
- In a project that depends on Next.js, Astro, Gatsby, `@nuxt/image` or `vite-imagetools`, `--check` and the review page say that shrinking images the framework re-encodes saves repository size, not page weight.

### Docs

- The [CI guide](docs/ci.md) shows how to keep the Action's measurements between pushes, covers every input, and uses the Action's own `comment: "true"` in place of a script to copy. The framework guide has the same workflow as the others and says that `"unreferenced": "error"` is what fails a lint, not `"flag"`.
- [cli.md](docs/cli.md) says that an HDR photo loses its gain map, and that the mark on a shrunk image holds only while the file stays as written, so run other optimizers before slimdeer.

[Release notes](docs/releases/0.7.1.md)

## 0.7.0 (2026-12-13)

### Image review and writes

- A copied command includes `--reviewed`. It checks every path, source, target, format and preview in that command before writing. Live review checks each selected original and verifies the output too. PNG, JPEG, WebP and AVIF previews carry a local SHA-256 digest.
- `--review` cleans up only its generated files and refuses a linked review folder. `--serve` restricts access to its own page, blocks embedding, refuses writes through links outside the project, reports each card separately and stops after 30 idle minutes. The server runs one preview at a time and respects `--jobs` without queuing original image bytes.
- `-o` backs up destinations Git cannot restore, leaves unreadable PNG and JPEG destinations alone and protects kept originals. `--format` reuses the cached shrink. PNG output preserves `sRGB`, `gAMA`, `cHRM` and `pHYs` chunks. JPEG output keeps pixel density.
- The new [byte API](docs/api.md) copies inputs at submission and uses one shared engine. `close()` cancels outstanding requests and later calls can start a new worker. `IMAGE -o OUT --json` prints one JSON document.
- Errors that stop a run now exit 2 and return `{"schema":1,"error":"…"}` in JSON mode. A stopped engine gets one retry on a fresh worker, including on single-image writes. Transient failures expire after the run.

### GitHub and Git

- `--init --ci` prints a [read-only PR workflow](docs/ci.md#0-zero-install-github-action). Add `--write` to create it. The example reports savings at target 90. The Action still blocks on findings by default, compares a PR merge with its first parent and supports `push` and `merge_group`.
- [GitHub summaries](docs/ci.md#optional-settings-in-070) link to matching Markdown, MDX and CSS lines, including declared aliases, site prefixes and MDX components. Review the three largest savings first or use the full table. The Action accepts `min-saved-bytes` and `min-saved-percent`.
- `--since A..B` and `A...B` read images, package boundaries and dependency metadata from B. `--staged` uses the index and preserves path filters. Review requires matching working copies. `--since REF` counts untracked images and regular images replacing links, and skips pure renames.
- Quoted globs match entire filenames, including paths present only in Git, and report traversal failures. Git and directory scans share default snapshot and build exclusions. `dist/`, `build/` and `vendor/` are skipped at a project's top level and in `public/`.

### Lint and setup

- Lint publishes `--flagged` lists atomically. Bulk commands include `--lint-id` and describe the same selection they use. Incomplete runs and ESLint `--cache` try to remove outdated lists. Overlapping settings apply the strictest qualifying `unreferenced` policy. ESLint respects bulk suppression counts and workers send incremental reports.
- CLI lint reports measurement failures at the configured severity. Cache readers reject inconsistent measurements. The rule supports Vue template references through `vue-eslint-parser` and exact local `package.json` imports such as `#logo` in imports, re-exports and `require`.
- Setup handles Oxlint plugin aliases, workspace configs and ESLint wrapper-only installs. It preserves `package.json` line endings, leaves legacy and custom ESLint configs alone and explains how to verify the rule. `--init --skill` requires `--force` to replace an edited skill. `--config` reports missing relative parents and circular `extends`. Printed commands use the installed package name.

### Distribution

- The demo and maintainer bundles offer a read-only check. The PR helper uses a fresh directory, compares unrounded scores and leaves visual sign-off to the reviewer. Benchmarks verify asset hashes and phase outcomes.
- The release workflow checks both packages before advancing npm's `latest` tag. It publishes the ESLint wrapper at the same version with provenance and guards against moving the major Action tag backwards. The wrapper example works with ESLint 10. Package checks compile API types with automatic ambient types disabled and compare a reviewed write with its preview.

[Release notes](docs/releases/0.7.0.md)

## 0.6.9 (2026-12-08)

- Added warm-lint AST fast-path on files without image references, shared precompiled `WebAssembly.Module` across worker threads, dirty-guarded `eslint --concurrency` thread sharing, and bounded `mtime`-fresh file caching in `mentions.js`.
- Offloaded `--review --serve` target switching and shrinking to the worker pool with local cache/preview reuse, and fixed `done`-card handling, live `low` filter/jump-table updates, `--format` comparison text, and failed target radio revert in the review UI.
- Added `--init --skill` (copies bundled `SKILL.md` into `.agents/skills/` and `.claude/skills/` on Node 20+), `pnpm`/`bun`/`yarn` and workspace detection in `--init`, automatic JSX `parserOptions` in fresh ESLint configs, the short `slimdeer` CLI binary alias, the `eslint-plugin-slimdeer` wrapper package, and [framework recipes](docs/frameworks.md).
- Added `vite-imagetools`, `@sveltejs/enhanced-img`, Vue 3.4 `:src` shorthand, and `package.json#imports` (`#...`) support; fixed `.pre-commit-hooks.yaml` `$PATH` execution in external repos, `--staged` parent paths under symlinked `cwd`, `action.yml` space/glob handling and exit-2 PR summaries, and floating `v0` Action tag updates.

[Release notes](docs/releases/0.6.9.md)

## 0.6.8 (2026-12-01)

- Added a zero-install composite GitHub Action (`action.yml`), `--check --github` PR diff annotations, and `.pre-commit-hooks.yaml` (`slimdeer-check`).
- Added `--review --serve` (loopback-only `127.0.0.1` session for live per-card quality switching and one-click shrinking/WebP/AVIF writing) and polished `--review` accessibility, sticky bar bounds, unticked `--exclude` flags, and Windows CRLF CSP hashes.
- Added Biome detection to `--init` and `--init --write` to create or merge `.oxlintrc.json`, create `eslint.config.mjs`/`.cjs`, or add `"check:images"` for Biome.
- Fixed `astro:assets` (`public/` string paths, `.astro` templates, `getImage`) and `@nuxt/image` (`.vue` SFC templates, `provider: "none"`) re-encoding detection, ESLint handling of `oxlint-disable*` comments, preview reuse with custom `cacheDir`, `exclude: ["/"]`, `jsPlugins` merging across `extends`, and `--staged`/`--since` scoping in monorepos (with optional `[PATH...]` filters). Added the `"unreferenced"` rule option (`"summary" | "flag" | "error"`).

[Release notes](docs/releases/0.6.8.md)

## 0.6.7 (2026-12-01)

- `--check --staged` measures the bytes Git will commit, even when the working copy has changed or is missing. `--review --staged` reports a mismatch before offering to shrink that file.
- `--init` prints a matching CommonJS or ES module snippet for ESLint. The first review now points to setup for editor warnings.
- The documented PR-comment workflow fails the check on findings or errors, updates its comment on a new result and removes the comment when the check passes.

[Release notes](docs/releases/0.6.7.md)

## 0.6.6 (2026-11-30)

- Shrinking an image or writing a WebP/AVIF copy now reuses the verified preview file left by an earlier `--review` when the source bytes, target/quality, and cached measurement still match, avoiding a second compression pass (especially helpful for AVIF).
- Added CLI workflow options: `--config FILE` (reads `target`, thresholds, `exclude`, and `cacheDir` from an oxlint JSON/JSONC config and its relative `extends` chain for `--check` and `--review`), `--init` (prints tailored Vite+, ESLint, or oxlint setup steps without modifying files), `--staged` / `--since REF` / `--stdin` (check or review only changed or piped images), and `--jobs N` / `SLIMDEER_JOBS` (caps worker threads).
- The `--review` page adds a **Hold for before** flicker button (or hold `Space` on a focused card) and a collapsible follow-up helper listing `exclude` JSON and `--exclude` flags for any unticked images.
- The lint rule now notes framework re-encoding for `astro:assets` (`<Image>`, `<Picture>`, `getImage`) and `@nuxt/image` (`<NuxtImg>`, `<NuxtPicture>`) alongside `next/image`.
- Split the reference docs into focused guides (`docs/cli.md`, `docs/webp-avif.md`, `docs/ci.md`, `docs/migration.md`, and `docs/roadmap.md`), refreshed `bench/README.md` numbers for `0.6.5`, and added `npm run test:fast` for fast local test runs.

[Release notes](docs/releases/0.6.6.md)

## 0.6.5 (2026-11-30)

- Before the command shrinks an image in place, it asks git whether it can give back that image's bytes. If git can't (untracked, ignored, changed since the last commit, marked assume-unchanged or skip-worktree, and the like), it copies the original into `node_modules/.cache/slimdeer/originals` first and prints the `cp` (on Windows, `Copy-Item`) that puts it back. If the copy can't be written, the image is left as it is. `--check` and `--review` leave out files in slimdeer's cache folder, so they never list a kept copy or offer to shrink one. The default cache folder gets a `.gitignore` of its own.
- Below quality 80, every line that offers an in-place shrink gives the review page first: the warning (`Lossy, so see it first: … --review …; then, to shrink it, run: …`), the summary, `--check`, `--check --format`, `--review --format`, the `not written:` line of `--format` and the line after a `-o` copy. For one image, the summary and `--check` give the page where they gave a `-o` preview.
- Run bare, the command says what it does and where to start. A mistyped option gets `did you mean`, and an option typed without its dashes (`check`) is a usage mistake. At a terminal, outside CI and coding agents, a check, a review or a shrink ends with a line that links the lint rule's quick start, in a project that doesn't depend on the plugin yet (nor does its workspace root).
- A lint that measures images and flags none ends with one line that says so, with the rule's thresholds.
- slimdeer 0.3.1's two known bugs (flat-color JPEGs, slimdeer#10; fades to transparent at explicit targets, slimdeer#9) are no longer errors: the lint, `--check` and `--review` name each such image once, with the report and the exclusion that leaves it out. `--check` and `--review` no longer exit 2 for them, and `--format` no longer exits 1.
- `--check --json` starts with `"schema": 1`, the version of a stated contract, and lists those images in `leftOut[]`, with `bug`.
- The package ships the agent skill (`skills/oxlint-plugin-slimdeer/SKILL.md`) and has a new npm description. The rule's own description now names the 4 KiB and 10% thresholds.

[Release notes](docs/releases/0.6.5.md)

## 0.6.4 (2026-11-26)

- `--flagged` and `--review --flagged` recheck the lint's content key when reading an image, including when `--target` overrides the lint's target. This catches a replacement that lands after the command reads the list.
- In `srcSet`, a comma inside a URL stays with the URL. Inline block disable and enable comments apply at their column, and the `next/image` note follows the imported component through nested scopes.
- When two qualifying sources would write the same WebP or AVIF path, `--check` and `--review` report both, omit them from suggested commands, and exit 2. Either source can be reviewed by path.
- Cold same-format reviews skip previews below the savings thresholds. Repeated references to an image reuse its cached measurement within a source file.

[Release notes](docs/releases/0.6.4.md)

## 0.6.3 (2026-11-26)

- With nothing cached yet, `--review` saves each same-format preview during measuring instead of compressing every image a second time (4.7 s vs 9.6 s on `example/`).
- Finished worker lanes terminate their engines as soon as no jobs remain, and the memory budget estimates 180 bytes per pixel for PNGs below 8 MP.
- JPEGs with `0xFF` fill bytes before markers are read, marked and compressed; prose strings starting with an image path are no longer mistaken for `srcSet` lists; `%23`/`%26`/`%2B`-escaped filenames resolve while `%2F`/`%5C` stay out of folder paths; `tsconfig.json` `references` keep looking past configs whose `paths` define no folder aliases.
- CMYK JPEGs are detected before starting WebAssembly and included in `--check`'s `--exclude` suggestion.
- The review page sizes already-loaded EXIF-rotated photos right away and cleans up touch tap listeners.
- Lint summary tables and GitHub Actions job summaries print `lossless` for lossless results, avoid sibling path false matches, and fence Markdown command blocks past backticks.

[Release notes](docs/releases/0.6.3.md)

## 0.6.2 (2026-11-18)

- When Vite+ runs the lint or the command (`vp lint`, `vp exec`), the commands they print start with `vp exec` in place of `npx`: the warning's, the summary's, `--check`'s and the review page's. A new Vite+ app pins its package manager, and npm then refuses to run `npx` in it (`EBADDEVENGINES`), so the commands 0.6.1 printed failed there.
- The README's "Quick start with Vite+" installs with `vp install -D oxlint-plugin-slimdeer` and lints with `vp lint`: its `npm install` line failed in a new Vite+ app for the same reason.

[Release notes](docs/releases/0.6.2.md)

## 0.6.1 (2026-11-13)

- The package description fits npm's 250 characters; npm cut 0.6.0's in the middle of a sentence.
- The ESLint peer range stops below 11, as the README says: ESLint 9 or 10.
- The README's "Quick start with ESLint" gives the config object that makes ESLint lint and parse `.jsx` files: without one, the rule warned on nothing in a JSX app.
- Published from GitHub Actions with npm provenance; 0.6.0 was published by hand, to create the package.

## 0.6.0 (2026-11-13)

- `npx oxlint-plugin-slimdeer --review` writes a page that shows each image before and after, with a divider, and gives the command that shrinks the ones you keep ticked. `--review --flagged` does the same for what the last lint flagged. The page has a link that skips to the command, keeps its bar off the images in a short window and on paper, and says when it can't copy; `--open` says when it can't open a browser.
- `--check` now checks every package under the folder in one run, and `--json` prints one JSON document for scripts. Its exit code counts the nested packages too, so a CI step that gates on it may report more after upgrading. A lint reads what `--check` measured for an image of another package, and an image short of its target shows its best quality rounded down.
- `--format webp|avif` writes WebP or AVIF copies next to images, at the same quality score as their PNG or JPEG shrink, never over a file, and lists the code that still names the originals; `--check --format` and `--review --format` compare first. `-o OUT.webp` or `-o OUT.avif` writes one copy to OUT. `-o` now goes by OUT's extension: it refuses an OUT that ends in neither the image's own format nor .webp or .avif, or has no extension, where 0.5.0 wrote the file.
- The automatic target never goes below quality 70. An image that can't reach it is no longer flagged, and the lint and `--check` say how many there are.
- More images are flagged: CSS `url()` in JS, `srcSet` candidates with a query, variants like `logo@2x.png` in React Native and Expo projects, root paths in Nx apps, and Gatsby's `static/` (not its `public/` build output).
- An agent skill, `skills/oxlint-plugin-slimdeer`, has coding agents check the images, show you the review page, shrink only what you approve, and, when you ask, write WebP or AVIF copies and list the code that still names the originals: `npx skills add lndgalante/oxlint-plugin-slimdeer`.
- Safer: exclusions hold through links and letter case, `--flagged` refuses a list left by a lint in another folder, `--flagged` and `--review --flagged` leave out an image that changed since the lint, an image that changed while shrinking is left as it is, `-o` refuses the image itself, a read-only image is left alone, `--review` refuses a review folder that is a link, and a command printed for a file name with control characters, or one that starts with `=`, runs as printed in bash, zsh and ksh.
- In GitHub Actions, the lint and `--check` write a job summary, with the `npx` commands that review and shrink what they found, and the folder to run them in when it isn't the checkout's root.
- The command takes `--option=value`, prints one line for a usage mistake, and no longer crashes when you pipe it into `head`. On Windows, its commands write paths with `/`, and a name like `logo@2x.png` needs no PowerShell.
- A lock left by a run that died is taken over after a minute, not up to 15.
- The engine is slimdeer 0.3.1, with AVIF output. It writes the same PNG and JPEG files as before, so results in a committed cache folder carry over.
- Renamed from oxlint-plugin-pngdeer, after the engine, which HeyDeer renamed from pngdeer to slimdeer: the rule is `slimdeer/compressible-image`, with `settings.slimdeer`, the command `npx oxlint-plugin-slimdeer` and the cache folder `node_modules/.cache/slimdeer`. Images shrunk by any version are still recognized: the command keeps writing the mark `pngdeer <size>`. The lint names old settings, disable comments and cache folders; see [Moving from oxlint-plugin-pngdeer](docs/rules/compressible-image.md#moving-from-oxlint-plugin-pngdeer).
- Upgrading keeps 0.5.0's results in a committed cache folder, except automatic results that scored below 70, which are measured again once; the local cache moved to `node_modules/.cache/slimdeer`, so each machine measures its images again once.

[Release notes](docs/releases/0.6.0.md)

## 0.5.0 (2026-11-02)

- The summary no longer calls an image unused when code the run didn't lint names it, and `--check` at a monorepo's root names the packages it skipped instead of passing.
- A first run that runs out of time reports a problem instead of passing.
- Shrunk PNGs keep their EXIF orientation, and grayscale PNGs with a color profile are left alone.
- `pngdeer.configs.recommended` for ESLint, and oxlint 1.60 or later.
- A new cache format: every image is measured again once.

[Release notes](docs/releases/0.5.0.md)

## 0.4.0 (2026-11-01)

`npx oxlint-plugin-pngdeer --check` measures images without a linter. New rule options `scan` and `exclude`. [Release notes](docs/releases/0.4.0.md)

## 0.3.1 (2026-10-31)

- A lint stopped while it measured no longer keeps the next one waiting.
- On Windows, ESLint `--concurrency` threads no longer trip over each other's cache probe.

## 0.3.0 (2026-10-31)

- Aliases come from tsconfig and jsconfig paths, resolved like TypeScript.
- `settings.pngdeer.cacheDir`: a cache you can commit, so CI and fresh clones don't measure again.
- Quieter repeated warnings, and shrinking runs in parallel.
- ESLint `--concurrency` support and a safer cache.

## 0.2.1 (2026-10-31)

- The summary says where images that no JS or TS names are used, and measures them on any run.

## 0.2.0 (2026-10-31)

- One warning per image, a summary table, and `npx oxlint-plugin-pngdeer --flagged`.
- A quality score per image, and safe ways to turn the rule off.

## 0.1.0 (2026-10-30)

- The `compressible-image` rule for oxlint and ESLint, and `npx oxlint-plugin-pngdeer` to shrink an image.
