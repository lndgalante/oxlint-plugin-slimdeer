# Upgrading and Migration

## Upgrading from 0.5.0 to 0.6.x

Start with [Moving from oxlint-plugin-pngdeer](#moving-from-oxlint-plugin-pngdeer) below if you are upgrading from the former name.

- **Engine & committed cache:** `0.6.0` upgraded to slimdeer 0.3.1 (with AVIF support), which writes the same PNG and JPEG bytes as `0.5.0`. Existing entries in a committed `cacheDir` carry over automatically, except automatic-target results that scored below quality `70` (measured again once because of the quality floor).
- **Local cache:** moved to `node_modules/.cache/slimdeer`, so each machine measures once on upgrade.
- **`measure: "never"`:** refill your cache once with `npx oxlint-plugin-slimdeer --check` (passing `--cache-dir` and `--target` if configured).
- **`--flagged`:** run the lint once after upgrading to regenerate `flagged.json` with folder and content keys.
- **`--check` in monorepos:** walks nested packages automatically; pass `--exclude 'packages/*'` to match `0.5.0`'s root-only behavior.
- **`-o`:** output extension must match the image format (`.png`/`.jpg`/`.jpeg`) or `.webp`/`.avif`.

A future release whose engine produces different bytes or changes the cache format will note it in the release notes; delete any committed `cacheDir` and regenerate it then.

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
