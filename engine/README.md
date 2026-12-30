# Slimdeer’s Blood engine

The CLI, Oxlint and ESLint rule, review page and [JavaScript API](../docs/api.md) use the same two WebAssembly modules. Both ship in the npm package. Using the engine requires no compiler, native add-on, network connection or install script.

| Component | Responsibility | Source |
| --- | --- | --- |
| `blood.wasm` | Chooses the target and candidate files, builds palettes, remaps pixels, distributes quantization error, searches encoder settings and selects the result | [Blood sources](../scripts/engine/blood) |
| `codecs.wasm` | Decodes, scores with streaming SIMD128 SSIMULACRA2, encodes PNG, APNG, JPEG, WebP and AVIF, and optimizes PNGs | [Codec adapter](../scripts/engine/codecs) and [slimdeer v0.3.1](https://github.com/heydeer/slimdeer/tree/38ce560d4ac3016118799db8499487433bfd5d9b) |
| Node host | Transfers pixels and candidates, validates outputs, restores metadata and schedules worker threads | [WebAssembly interface](../src/blood.js), [engine](../src/engine.js), [metadata](../src/marker.js), [batch pool](../src/batch.js), [worker](../src/worker.js) |

The codec adapter uses the underlying codec and scorer routines directly. Blood makes every compression and search decision. The original wasm-bindgen compressor and the FTLC prototype live in the [benchmark directory](../bench/engines). Neither is loaded by the plugin.

## How selection works

- PNG and APNG share one palette across frames. Blood first checks for at most 256 exact colors using run-length skipping. Images with more colors build a histogram of colors composited over middle gray with alpha as a separate dimension. It counts each color exactly up to 16,384 of them, and groups them in a grid (6 bits a channel, or 5 bits and 4 of alpha for translucent pixels) when there are more or the grid still leaves 2,048 groups to choose from. A glow in one hue has few groups and needs its exact colors to fade without rings. The engine splits regions by weighted variance, refines centers with `i64` Lloyd passes, and compares remappings across error-diffusion strengths. Repeated pixels keep their index across adjacent frames. Animation quality is the worst frame’s score. The [APNG patch](../scripts/engine/codecs/apng.patch) keeps separate frame delays even when two indexed frames end up identical.
- Nearest-color lookup during both Lloyd refinement and remapping sorts the palette by weighted luminance (`L = 2r + 5g + b`), precomputes weighted 4-color SIMD128 dot-product coefficients (`-32r, -80g`, `-16b, -64a`), a 256-entry bucket jump table (`L >> 3`), per-chunk luminance bounds and per-entry Voronoi safety radii, and evaluates four colors in parallel with signed SIMD dot products (`i32x4.dot_i16x8_s`) while pruning chunks via exact Cauchy–Schwarz bounds (`(gap_L)^2 > 8 * best_d`) and deterministic lowest-index tie-breaking. Remapping uses a single rolling SIMD error-diffusion row, specialized opaque single-frame loops, a SIMD zero-error run fast path for flat dithered regions, and a reusable stamp-tagged 131,072-entry `u64` cache (1 MiB) hoisted across all dither strengths for the same palette.
- Indexed PNGs and APNGs up to `2,097,152` pixels stay resident in `blood.wasm`. Larger inputs (`width <= 1,048,576`) stream row-aligned 1 Mi-pixel strips through bounds-checked host callbacks (`sd_load_pixels`, `sd_load_indices`, `sd_store_indices`), keeping `blood.wasm` linear memory bounded (~7–15 MiB) while producing byte-identical outputs to resident processing.
- Candidate PNG size probes use a fast single-pass `oxipng::RawImage` (`NONE` filter + `libdeflater` level 4) directly from `(palette, indices)`. Exact palettes skip redundant scoring by passing `(palette, indices)` directly to `sd_encode`. Only the winning PNG runs full `oxipng -o 2` optimization directly from the saved `(palette, indices)` without re-inflating a candidate PNG.
- For automatic PNG quality the best full palette supplies the initial score. On flat artwork the undithered result competes with the best dithered one, which has to score at least 2 points more to raise the target. JPEG quality starts from the pixel count. The automatic target stays between 70 and 90. An explicit target can range from 0 to 100. Quality is compared to the requested value using the reported three-decimal score.
- The initial histogram gives less weight to the most frequent colors so small details get a share of the palette. When a full palette misses the target by a margin that another attempt can close, Blood tries again with the actual color counts, and then with counts weighted by the error each color was left with. An image that needs all 256 colors also gets a remapping that follows every pixel instead of smoothing over neighbors.
- Blood tries lossless PNG optimization when the palette misses, grows, or competes with a smooth gradient. It also tries it when the palette file is over 40% of the original. On a miss, a lossless file takes the palette's place only when it saves at least a tenth. Otherwise the image stays a miss, with the best score found, so the check can say which quality is within reach. The 8-bit search cannot promise exact preservation of a 16-bit input’s low bits.
- An image under 16 pixels on one side and 256 or more on the other keeps every pixel, as PNG or WebP, and such a JPEG stays as it is. The score works on ever smaller copies, and a strip that thin leaves it nothing to compare: it called a gradient of two flat colors identical.
- Rate search brackets the target with measured secant slopes, switches to Illinois-damped regula falsi inside the bracket, and bisects after six steps so flat plateaus converge quickly. JPEG probes with fast baseline encoding (skipping ICC and EXIF copies) and switches to progressive mozjpeg once the bracket narrows (`hi - lo <= 3`) or for final verification, stepping up at most twice if progressive trellis shifts a score slightly below target. A JPEG that comes out under a hundredth of a byte per pixel, or under 2 KiB, is also tried at quality 95, 80 and 65. The first one that reaches the target and is at most a tenth larger replaces it, and on a picture that empty 65 may cost more than that: a low quality can shift the color of the whole background, and the score forgives it. From 65 up no test image moved by more than a level. WebP compares lossy VP8 to indexed and full-color VP8L for PNG inputs and scores indexed palettes directly without expanding RGBA. AVIF compares settings for small images, scouts at speed 8 on larger ones, and deduplicates qualities that map to the same libaom `(setting, color_q, alpha_q)`. AVIF scoring uses the encoder’s reconstruction. These searches are bounded heuristics and can miss a smaller qualifying file.
- Perceptual scoring runs a bit-exact cascaded row-streaming WebAssembly SIMD128 SSIMULACRA2 implementation ([ssim_stream.rs](../scripts/engine/codecs/ssim_stream.rs)). It skips zero-weight `(channel, scale)` pairs, accepts zero-copy `Rgb`, `Gray`, `Rgba` and `Indexed` inputs (with 256-entry LUTs and decode-time alpha detection), uses interleaved 3-channel SIMD cube-roots, 4-row interleaved bit-exact horizontal IIR blur, duplicate-row copy skipping, 4-row vertical SIMD blur and const-specialized hot-mask accumulation. Multi-trial searches cache sparse per-pixel reference data (`~32 B/px` opaque, `~64 B/px` alpha) capped at 800 MiB (160 MiB for multi-frame APNG), falling back automatically to pure ~14 MiB streaming on huge inputs and one-off verifications.
- The plugin compares WebP and AVIF copies with a same-format shrink at matched quality. Its threshold checks include the metadata and marker that a shrink would write. See [what the rule skips](../docs/rules/compressible-image.md#what-it-skips) and [format limits](../docs/webp-avif.md#images-left-out).

## Memory and worker scheduling

The coordinator compiles lazily and shares immutable modules. A worker owns separate instances and memories for search and codecs. The host compares the score of a small built-in image with its known value when it creates an instance and again after each image, and stops with an explanation if they differ. x64 Node under Rosetta 2 on Apple silicon needs this: it once computed wrong scores for the first build, which called ruined images perfect. The codec module has no imports. Blood imports only the eleven callbacks checked by [the manifest](../scripts/engine/manifest.js). Neither module uses WASI, and builds use standard portable `wasm32-unknown-unknown` + `simd128` (no relaxed SIMD or threads).

The [batch pool](../src/batch.js) starts with the smallest job so the first result lands quickly, then schedules remaining jobs by pixel work (`width × height × frames`) largest-first while keeping conservative memory budgets so high-resolution photos and diagrams do not starve the tail or spike RSS. If a call traps, the pool retires the worker and retries the job once on a fresh worker. A repeated failure counts for that run only. Use `--jobs 1` to reduce concurrent memory use.

## The cache's identity

[provenance.json](provenance.json) records the exact source revision, compiler archive and dependency lock hashes, source and runtime digests, binary hashes and `outputIdentity`. The identity is the first 16 hex digits of SHA-256 over the four ordered SHA-256 hex digests for `blood.wasm`, `codecs.wasm`, `src/blood.js` and `src/engine.js`, joined with line feeds. The same value is generated into [cache.js](../src/cache.js). The key also includes image bytes, target and cache format.

After an engine change the first check measures the images again. A cached miss or partial result cannot stand in for the unmarked API output. Output markers from older versions remain readable. Rerun the lint before using `--flagged` and regenerate review pages before applying a selection.

## Verify the shipped files

From a repository checkout with its development dependencies installed, run the following checks.

```sh
node scripts/check-engine.js
node --test test/engine-output.test.js test/engine-quality.test.js test/blood.test.js test/blood-opt.test.js test/engine-convert.test.js
npm test
npm run lint
npm run check:package
```

The first command checks the manifest, WebAssembly imports, required exports and cache identity. Tests pin encoded bytes and scores, reopen final outputs in a separate codec instance, exercise extreme image dimensions and malformed inputs, check animation, metadata and transparency, verify cross-worker determinism, and test worker recovery under a constrained 38.4 MiB heap. The package check installs a local tarball into an isolated project.

For a separate decoder check, run `npm run check:codecs` (or `node bench/engines/verify-ffmpeg.js` across the benchmark corpora) with FFmpeg on your path (tested with 9.1 and libdav1d). It compares lossless pixels across PNG, APNG and WebP, checks APNG frame delays, decodes JPEGs and checks AVIF color and the auxiliary alpha stream. This is an optional development check. The plugin needs no FFmpeg installation.

## Build and compare

Use Docker with Linux x86-64 support. The [Dockerfile](../scripts/engine/Dockerfile) and [tool installer](../scripts/engine/install-tools.sh) pin the base image, Rust 1.99.1, WASI SDK 34 and [Blood v0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25). The [pins](../scripts/engine/pins.json) include the upstream source archive and Cargo.lock digests. The build downloads and verifies its inputs while preparing the image. Two fresh containers then build with networking disabled and separate output directories. No compiler or Docker image is required at runtime.

```sh
node scripts/build-engine.js
# To keep both builds and results.json in a new directory of your choice
node scripts/build-engine.js --output /tmp/slimdeer-engine-build
```

Both commands compare the rebuilt files with this directory. The [engine workflow](../.github/workflows/engine.yml) runs the same comparison on changes to the implementation.

To change the engine, edit the source or pins and run `node scripts/build-engine.js --install`. Installation requires byte-identical builds. Inspect changed fixtures, verify scores against the final files and rerun the package tests. The [benchmark guide](../bench/engines/README.md) includes the reference engine, baseline comparison, extended unseen corpus, timings and memory measurements.

Blood is [early pre-alpha](https://blood-lang.org/). Keep the verified compiler pin until a replacement passes the same checks. For a rollback, restore the last verified engine, runtime, manifest and cache identity together, or pin the previous plugin release in the consuming project. Never mix one release’s search module with another release’s codec module.

## Licenses

The [project license](../LICENSE) includes the slimdeer contributors’ MIT notice. [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) comes from the pinned slimdeer source. [BLOOD_LICENSE.txt](BLOOD_LICENSE.txt) includes Blood’s MIT license, third-party notices and Unicode license. JPEG output uses mozjpeg and is based in part on the work of the Independent JPEG Group. AVIF output uses libaom.
