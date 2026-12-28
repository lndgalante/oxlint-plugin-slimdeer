# Slimdeer’s Blood engine

The CLI, Oxlint and ESLint rule, review page and [JavaScript API](../docs/api.md) use the same two WebAssembly modules. Both ship in the npm package. Using the engine requires no compiler, native add-on, network connection or install script.

| Component | Responsibility | Source |
| --- | --- | --- |
| `blood.wasm` | Chooses the target and the candidate files, builds palettes, remaps pixels, distributes quantization error, searches encoder settings and selects the result | [Blood sources](../scripts/engine/blood) |
| `codecs.wasm` | Decodes, scores with SSIMULACRA2, encodes PNG, APNG, JPEG, WebP and AVIF, and optimizes PNGs | [Codec adapter](../scripts/engine/codecs) and [slimdeer v0.3.1](https://github.com/heydeer/slimdeer/tree/38ce560d4ac3016118799db8499487433bfd5d9b) |
| Node host | Transfers pixels and candidates, validates the result, restores metadata and manages workers | [WebAssembly interface](../src/blood.js), [engine](../src/engine.js), [metadata](../src/marker.js), [worker](../src/worker.js) |

The codec adapter uses the underlying codec and scorer routines directly. Blood makes the search decisions. The original wasm-bindgen compressor and the FTLC prototype live in the [benchmark directory](../bench/engines). Neither is loaded by the plugin.

## How selection works

- PNG and APNG share one palette across frames. Blood first checks for at most 256 exact colors. Images with more colors use a histogram of colors composited over gray with alpha as a separate dimension. The engine splits regions by weighted variance, refines their centers, and compares remappings with different amounts of error diffusion. Repeated pixels retain their index across adjacent frames. Animation quality is the worst frame’s score. The [APNG patch](../scripts/engine/codecs/apng.patch) preserves separate delays even when two indexed frames end up identical.
- For automatic PNG quality the first full palette supplies the initial score. JPEG quality starts from the pixel count. The automatic target stays between 70 and 90. An explicit target can range from 0 to 100. Quality is compared to the requested value using the reported three-decimal score.
- The initial histogram gives less weight to the most frequent colors so that small details get a share of the palette. When a full palette misses a lossy target on flat artwork, Blood makes one more attempt with the actual color counts.
- Blood tries lossless PNG optimization when the palette misses, grows, or competes with a smooth gradient. It keeps a genuinely smaller lossless file over a miss. The 8-bit search cannot promise exact preservation of a 16-bit input’s low bits.
- The rate search brackets the target, refines the estimate and then bisects. JPEG quality starts at 1. WebP compares lossy VP8 to indexed and full-color VP8L for PNG inputs. AVIF compares settings for small images and uses a fast first pass on larger ones. AVIF scoring uses the encoder’s reconstruction. These searches are bounded heuristics and can miss a smaller qualifying file.
- The plugin compares WebP and AVIF copies with a same-format shrink at matched quality. Its threshold checks include the metadata and marker that a shrink would write. See [what the rule skips](../docs/rules/compressible-image.md#what-it-skips) and [format limits](../docs/webp-avif.md#images-left-out).

The coordinator compiles lazily and shares immutable modules. A worker owns separate instances and memories for search and codecs. The codec module has no imports. Blood imports only the callbacks checked by [the manifest](../scripts/engine/manifest.js). Neither module uses WASI. If a call traps, the pool retires the worker and retries the job once on a fresh worker. A repeated failure counts for that run only. Use `--jobs 1` to reduce concurrent memory use.

## The cache's identity

[provenance.json](provenance.json) records the exact source revision, compiler archive and dependency lock hashes, source and runtime digests, binary hashes and `outputIdentity`. The identity is the first 16 hex digits of SHA-256 over the four ordered SHA-256 hex digests for `blood.wasm`, `codecs.wasm`, `src/blood.js` and `src/engine.js`, joined with line feeds. The same value is generated into [cache.js](../src/cache.js). The key also includes image bytes, target and cache format.

After an engine change the first check measures the images again. A cached miss or partial result cannot stand in for the unmarked API output. Output markers from older versions remain readable. Rerun the lint before using `--flagged` and regenerate review pages before applying a selection.

## Verify the shipped files

From a repository checkout with its development dependencies installed, run the following checks.

```sh
node scripts/check-engine.js
node --test test/engine-output.test.js test/blood.test.js test/engine-convert.test.js
npm test
npm run check:package
```

The first command checks the manifest, WebAssembly imports, required exports and cache identity. Tests pin encoded bytes and scores, reopen final outputs in a separate codec instance, check animation and transparency, and exercise worker recovery under a constrained heap. The package check installs a local tarball into an isolated project.

For a separate decoder check, run `npm run check:codecs` with FFmpeg on your path (tested with 9.1 and libdav1d). It compares lossless pixels across PNG, APNG and WebP, decodes a photo and checks AVIF color and the auxiliary alpha stream. This is an optional development check. The plugin needs no FFmpeg installation.

## Build and compare

Use Docker with Linux x86-64 support. The [Dockerfile](../scripts/engine/Dockerfile) and [tool installer](../scripts/engine/install-tools.sh) pin the base image, Rust 1.99.1, WASI SDK 34 and [Blood v0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25). The [pins](../scripts/engine/pins.json) include the upstream source archive and Cargo.lock digests. The build downloads and verifies its inputs while preparing the image. Two fresh containers then build with networking disabled and separate output directories. No compiler or Docker image is required at runtime.

```sh
node scripts/build-engine.js
# To keep both builds and results.json in a new directory of your choice
node scripts/build-engine.js --output /tmp/slimdeer-engine-build
```

Both commands compare the rebuilt files with this directory. The [engine workflow](../.github/workflows/engine.yml) runs the same comparison on changes to the implementation.

To change the engine, edit the source or pins and run `node scripts/build-engine.js --install`. Installation requires byte-identical builds. Inspect changed fixtures, verify scores against the final files and rerun the package tests. The [benchmark guide](../bench/engines/README.md) includes the reference engine, test images, timings and memory measurements.

Blood is [early pre-alpha](https://blood-lang.org/). Keep the verified compiler pin until a replacement passes the same checks. For a rollback, restore the last verified engine, runtime, manifest and cache identity together, or pin the previous plugin release in the consuming project. Never mix one release’s search module with another release’s codec module.

## Licenses

The [project license](../LICENSE) includes the slimdeer contributors’ MIT notice. [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) comes from the pinned slimdeer source. [BLOOD_LICENSE.txt](BLOOD_LICENSE.txt) includes Blood’s MIT license, third-party notices and Unicode license. JPEG output uses mozjpeg and is based in part on the work of the Independent JPEG Group. AVIF output uses libaom.
