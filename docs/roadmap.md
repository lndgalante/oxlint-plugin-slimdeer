# What 1.x keeps stable, and what comes next

1.0.0 came out on December 30, 2026. From here on, a change that breaks your setup waits for 2.0.0.

## What stays the same through 1.x

- **`--check --json` (`schema: 1`):** no documented field is removed, renamed, or changed in type or meaning. New fields can appear.
- **The rule's options and settings**, the command's flags and exit codes, the [GitHub Action](ci.md)'s inputs, and the [API](api.md#stability).
- **Image safety:** linting, `--check`, and `--review` never modify images. In-place shrinks first copy any image Git cannot restore into `node_modules/.cache/slimdeer/originals`. Atomic writes prevent truncated files.
- **No install scripts and no uploads:** everything runs locally in WebAssembly.
- **The old name:** `settings.pngdeer` and the image marks from `oxlint-plugin-pngdeer` keep working. Disable comments need the new rule name, unless your config [keeps the old one](migration.md#moving-from-oxlint-plugin-pngdeer).

## What can change in a 1.x release

- **Results.** A better search or codec can change an image's size, score and warnings, and then images are measured again once. The release notes say so when it happens. To choose when that hits your CI, pin the version and [commit the cache](ci.md#5-caching-in-ci).
- **Support for oxlint.** oxlint's JS plugins are [still alpha and not covered by semver](https://oxc.rs/docs/guide/usage/linter/js-plugins.html), so an oxlint update can break any JS plugin, this one included. Pin oxlint's version. Fixes for new oxlint versions ship in 1.x. ESLint 9 and 10, the command and the Action don't depend on that API.
- **Words.** Messages, the review page and the job summary are for people. Read the JSON or the exit code in scripts.

## What we're working on

1. **More image kinds.** Grayscale PNGs with a color profile, and PNGs that EXIF rotates when converting to WebP or AVIF, are still left out.
2. **A smaller package.** The two WebAssembly modules are about 5 MB unpacked. A smaller build must pass the same image, quality and reproducibility checks.
3. **oxlint's memory use.** We follow [oxc#20331](https://github.com/oxc-project/oxc/issues/20331), which can make any JS plugin run out of memory on some small Linux machines.
4. **Whether teams keep it on.** Five independent maintainers can try the check on image pull requests for 30 days and report which changes they shipped. [Join the maintainer pilot](showcase.md#try-the-check-for-30-days), or [try the workflow on one screenshot](check-screenshots-in-pull-requests.md). The [pilot guide](pilot.md) says what it measures.

## What we won't add

- Image resizing or cropping (dimensions always stay intact).
- SVG or GIF optimization (dedicated tools like SVGO already do this well).
- Lossy re-encoding of images that are already WebP or AVIF.
- Native binaries for each platform, unless WebAssembly's speed turns out to block people.
