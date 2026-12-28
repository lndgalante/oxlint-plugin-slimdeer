# Upgrading and Migration

## Upgrading to the Blood engine

- The [Blood engine](../engine/README.md) can change measured savings, quality scores and the files that clear your thresholds. Regenerate any review pages and rerun the lint before using `--flagged`.
- The first check refills the cache. For a committed cache, run `npx oxlint-plugin-slimdeer --check --cache-dir .slimdeer` with your configured path and target. Old entries are ignored. Images marked by earlier versions remain protected against another lossy pass.
- The CLI, rule options and API are unchanged. The engine now measures flat-color JPEGs and PNG fades that used to be skipped. A repeated worker failure counts as a check error.

## Upgrading to 0.7.1

Some images that earlier versions shrank need [restoring from Git](releases/0.7.1.md#images-to-restore-from-git). Then see [what to check when upgrading](releases/0.7.1.md#what-to-check-when-upgrading): a few new cases can fail a lint or a pull request check. Your cache carries over, and a few kinds of image are measured again once.

## Upgrading from 0.6.x to 0.7.0

Update the package you use. The ESLint wrapper pins the matching version of the main package. The [GitHub Action](ci.md#0-zero-install-github-action) follows stable releases on `@v0`. If you pin a version or SHA, update that pin too.

- Run a full lint without ESLint’s `--cache`, then copy the new command including `--lint-id`. Rebuild any local review pages and keep `--reviewed` in commands copied from them. These checks detect a different selection or preview.
- Account for [CLI exit codes](cli.md) in scripts. A completed check with findings exits 1. An incomplete check exits 2. A failed measurement now produces a lint diagnostic at the configured severity.
- Review the [Git scope changes](releases/0.7.0.md#what-to-check-when-upgrading) if you lint generated assets or snapshots. Name skipped paths explicitly.
- Keep your cache. The engine and JSON schema are unchanged. Slimdeer carries forward compatible measurements and rechecks PNGs affected by the metadata changes. If you use `measure: "never"`, run `--check` once with the same cache directory and target to fill missing results.

## Upgrading from 0.5.0 to 0.6.x

Start with [Moving from oxlint-plugin-pngdeer](#moving-from-oxlint-plugin-pngdeer) below if you are upgrading from the former name.

- **Local cache:** moved to `node_modules/.cache/slimdeer`, so each machine measures once on upgrade.
- **`measure: "never"`:** refill your cache once with `npx oxlint-plugin-slimdeer --check` (passing `--cache-dir` and `--target` if configured).
- **`--flagged`:** run the lint once after upgrading to regenerate `flagged.json` with folder and content keys.
- **`--check` in monorepos:** walks nested packages automatically; pass `--exclude 'packages/*'` to match `0.5.0`'s root-only behavior.
- **`-o`:** output extension must match the image format (`.png`/`.jpg`/`.jpeg`) or `.webp`/`.avif`.

Check the release notes before rebuilding a shared cache. Compatible entries may carry over between versions.

## Moving from oxlint-plugin-pngdeer

Until `0.5.0`, this package was named `oxlint-plugin-pngdeer`. Images it shrank need nothing: they carry `pngdeer <size>`, which every version recognizes so none is compressed twice. The old package's `0.6.0` stub only points here.

1. Swap the dependency:
   ```bash
   npm uninstall oxlint-plugin-pngdeer
   npm install --save-dev oxlint-plugin-slimdeer
   ```
2. Update your linter config:
   - **oxlint / Vite+:** `"oxlint-plugin-slimdeer"` in `jsPlugins`, `"slimdeer/compressible-image"` in `rules`/`overrides`, and `"settings": { "slimdeer": { … } }`.
   - **ESLint:** `import slimdeer from "oxlint-plugin-slimdeer"` with `slimdeer.configs.recommended` (or `plugins: { slimdeer }`).
3. Search remaining references with `git grep -n -I pngdeer`:

   | Found | Replace with |
   |---|---|
   | `pngdeer/compressible-image` in disable comments or `eslint-suppressions.json` | `slimdeer/compressible-image` |
   | `oxlint-plugin-pngdeer` in scripts, CI, or docs | `oxlint-plugin-slimdeer` |
   | `node_modules/.cache/pngdeer` in CI cache paths | `node_modules/.cache/slimdeer` |
   | `"pngdeer"` in `settings` | `"slimdeer"` |
   | `.pngdeer` as a `cacheDir` value | leave as is (keeps working) |

4. Lint once, then remove `node_modules/.cache/pngdeer` and commit any new entries added to your `cacheDir`.

Have many disable comments? Keep the old rule id while switching packages: `"jsPlugins": [{ "name": "pngdeer", "specifier": "oxlint-plugin-slimdeer" }]` in oxlint, or `plugins: { pngdeer: slimdeer }` in ESLint.
