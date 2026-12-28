# Roadmap to 1.0.0

`oxlint-plugin-slimdeer` is in the `0.7.x` series. The CLI JSON contract (`--check --json`, `"schema": 1`), rule options, cache layout, and safety guarantees are already designed for production use, while a few upstream milestones remain before tagging `1.0.0`.

We're also testing whether teams keep the check enabled after their first cleanup. Five independent maintainers can try it on image pull requests for 30 days and report which changes they shipped. [Join the maintainer pilot](showcase.md#try-the-check-for-30-days)

[Try the workflow on one screenshot](check-screenshots-in-pull-requests.md). The [pilot](pilot.md) tracks whether reviewers reach a comparison, open the right page and merge a second fix. Keep file savings separate from measured network savings and count a team's additional repositories separately.

## What 1.0.0 waits on

1. **oxlint JS plugins reaching stability:** oxlint's `jsPlugins` API is currently alpha and not covered by semver. `1.0.0` tracks a stable `jsPlugins` contract (and tracks upstream memory improvements such as [oxc#20331](https://github.com/oxc-project/oxc/issues/20331)).
2. **Engine compatibility.** Continue testing Blood against the reference engine and public image sets. The flat JPEG and transparent fade regressions are covered. Outstanding format work includes grayscale PNGs with color profiles and converting PNGs with eXIf rotation.
3. **Retiring migration shims.** Review the old package name compatibility layer in `src/compat.js` for 1.0.0.
4. **WebAssembly size.** Track both compiled modules and the packed plugin. Any smaller build must pass the same reproducibility, image and quality checks.

## Stability guarantees today

- **`--check --json` (`schema: 1`):** no documented field is removed, renamed, or changed in type or meaning without incrementing `schema` and noting it on the first line of the release notes.
- **Image safety:** linting, `--check`, and `--review` never modify images; in-place shrinks copy any image git cannot restore into `node_modules/.cache/slimdeer/originals` first; atomic writes prevent truncated files.
- **Zero install scripts, zero network uploads:** everything runs locally in WebAssembly.

## Explicit non-goals (protecting scope)

To keep the plugin fast, zero-dependency, and predictable, we intentionally do **not** plan to add:
- Image resizing or cropping (dimensions always stay intact).
- SVG or GIF optimization (dedicated tools like SVGO already do this well).
- Lossy re-encoding of images that are already WebP or AVIF.
- Multi-platform native binary matrices (`napi-rs`) unless real-world adoption shows WASM speed is a hard blocker.
