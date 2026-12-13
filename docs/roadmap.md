# Roadmap to 1.0.0

`oxlint-plugin-slimdeer` is in the `0.7.x` series. The CLI JSON contract (`--check --json`, `"schema": 1`), rule options, cache layout, and safety guarantees are already designed for production use, while a few upstream milestones remain before tagging `1.0.0`.

We're also testing whether teams keep the check enabled after their first cleanup. Five independent maintainers can try it on image pull requests for 30 days and report which changes they shipped. [Join the maintainer pilot](showcase.md#try-the-check-for-30-days)

[Try the workflow on one screenshot](check-screenshots-in-pull-requests.md). The [pilot](pilot.md) tracks whether reviewers reach a comparison, open the right page and merge a second fix. Keep file savings separate from measured network savings and count a team's additional repositories separately.

## What 1.0.0 waits on

1. **oxlint JS plugins reaching stability:** oxlint's `jsPlugins` API is currently alpha and not covered by semver. `1.0.0` tracks a stable `jsPlugins` contract (and tracks upstream memory improvements such as [oxc#20331](https://github.com/oxc-project/oxc/issues/20331)).
2. **Upstream `heydeer/slimdeer` fixes:** once upstream releases fixes for:
   - flat-color JPEGs ([slimdeer#10](https://github.com/heydeer/slimdeer/pull/10)),
   - PNG fades to transparent at explicit targets ([slimdeer#9](https://github.com/heydeer/slimdeer/pull/9)),
   - PNG eXIf orientation preservation ([slimdeer#11](https://github.com/heydeer/slimdeer/issues/11)),
   - grayscale PNGs with color profiles ([slimdeer#12](https://github.com/heydeer/slimdeer/issues/12)),
   - and native output recognition / idempotence so recompression never degrades an already-compressed image,

   we can update `engine/`, drop `src/known.js` workarounds, and simplify the warning/check output.
3. **Retiring `0.5.0` migration shims:** drop the old-name compatibility layer (`src/compat.js` and legacy `0.5.0` cache carryover) cleanly at `1.0.0`.
4. **WASM size optimization:** reduce the vendored WASM footprint (e.g., `wasm-opt`, stripping name sections, and deduplicating mozjpeg's `jpeg_nbits_table` upstream) once upstream build flags allow reproducible builds.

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
