# Archived Blood and FTLC pilots

These measurements predate the switch to [the production Blood engine](../../engine/README.md). See the [current comparison](README.md) for that version. The reproduction commands below still select the two pilots with the checkout’s current plugin code.

[Blood](https://blood-lang.org/) and [C compiled with FTLC](https://github.com/rysana-os/ftlc) implement the same new compression algorithm. The baseline is the plugin's [original Slimdeer 0.3.1](reference/provenance.json). All three run single-threaded WebAssembly per worker on Node. The plugin used the original engine when we recorded these samples.

## Results

Both prototypes cut cold lint time on the medium app by 56% at automatic quality and 65% at target 80. They produced byte-identical files to each other. Slimdeer saved more bytes in total. The difference between Blood and FTLC was small compared with the effect of changing the search algorithm.

The two pilots missed two useful warnings on the public assets. That result prompted changes to Blood’s handling of indexed images and screenshots.

Measurements are medians of three rounds on December 28, 2026 with an Apple M3 Max (16 cores, 48 GiB), macOS 26.6.2, Node 26.15.1, Oxlint 1.98.0, plugin 0.7.1 and a limit of eight workers. Standalone runs on one thread. Each Oxlint time covers the entire lint command. Changing one image includes rechecking the rest of the app against its cache.

### Medium app

[Raw samples and per-image measurements](results.json) cover 200 components and 35 measured images totaling 11,893,625 bytes. Oxlint alone took 58 ms.

| Target | Engine | Standalone | Cold lint | Cached | One PNG changed | Peak RSS, cold |
|---|---|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 99.32 s | 16.82 s | 178 ms | 969 ms | 2,518 MiB |
| Auto | Blood | 39.49 s | 7.33 s | 181 ms | 397 ms | 2,715 MiB |
| Auto | FTLC | 40.08 s | 7.36 s | 179 ms | 411 ms | 2,739 MiB |
| 80 | Slimdeer | 123.88 s | 16.65 s | 177 ms | 1,108 ms | 2,436 MiB |
| 80 | Blood | 38.17 s | 5.89 s | 183 ms | 463 ms | 2,196 MiB |
| 80 | FTLC | 38.77 s | 5.88 s | 180 ms | 482 ms | 2,218 MiB |

Quality is the median SSIMULACRA2 score of usable standalone outputs. Standalone savings count every successful shrink. Plugin savings count only files that clear both reporting thresholds after the plugin applies its quality floor and retains metadata. Percentages use the full measured input size.

| Target | Engine | Usable | Quality | Standalone saved | Eligible | Plugin saved | Warnings |
|---|---|---:|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 35 | 86.880 | 7,541,443 B | 35 | 7,485,720 B (62.94%) | 78 |
| Auto | Blood and FTLC | 35 | 86.318 | 7,504,077 B | 35 | 7,448,352 B (62.62%) | 78 |
| 80 | Slimdeer | 34 | 80.663 | 6,514,748 B | 34 | 6,512,412 B (54.76%) | 76 |
| 80 | Blood and FTLC | 34 | 80.441 | 6,494,778 B | 34 | 6,492,442 B (54.59%) | 76 |

- With automatic quality, the prototypes ran 2.48–2.51× as fast standalone and 2.28–2.30× as fast in a cold lint. They saved 37,368 fewer bytes and used about 8–9% more memory during the cold lint. Cached runs measured zero images. The engines made little difference there.
- At the common target of 80, all three missed only `kodak-23-parrots.png`. Slimdeer scored 76.548 and both prototypes scored 73.854. None counted it as a saving. The prototypes saved 19,970 fewer bytes across the remaining files. The largest score drop on an accepted file was from 83.965 to 80.740 on the Culex diagram.
- The six JPEG outputs matched Slimdeer byte for byte at both targets. In auto, the prototypes tried 21 JPEG candidates in total versus 48 for Slimdeer. For PNG the reported counts were 126 versus 555. The cost per candidate varies with the image and the use of previews. The Blood and FTLC modules themselves took an estimated 3.93 s and 4.62 s respectively in auto. Shared work, including codecs and perceptual scoring, accounted for about 90% of standalone time.

Treat these as measurements on one machine. Automatic cold times ranged from 16.77 to 16.91 s for Slimdeer, 7.32 to 7.33 s for Blood and 7.29 to 7.52 s for FTLC. The ranges for the two prototypes overlap.

### Public project assets

[Raw samples and per-image measurements](trials.json) cover 22 PNGs and 14 JPEGs totaling 1,633,162 bytes. This separate set of Docusaurus, Starlight and Vue images was held out of palette tuning. Oxlint alone took 53 ms.

| Target | Engine | Standalone | Cold lint | Cached | One PNG changed | Peak RSS, cold |
|---|---|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 48.88 s | 7.17 s | 151 ms | 891 ms | 1,629 MiB |
| Auto | Blood | 23.76 s | 4.94 s | 149 ms | 435 ms | 1,594 MiB |
| Auto | FTLC | 23.92 s | 4.92 s | 146 ms | 436 ms | 1,627 MiB |
| 80 | Slimdeer | 40.62 s | 5.86 s | 144 ms | 1,007 ms | 1,641 MiB |
| 80 | Blood | 23.24 s | 4.88 s | 148 ms | 400 ms | 1,594 MiB |
| 80 | FTLC | 23.32 s | 4.84 s | 142 ms | 408 ms | 1,628 MiB |

With automatic quality the prototypes ran 2.04–2.06× as fast standalone and 1.45–1.46× as fast in a cold lint. At target 80 the cold speedup fell to 1.20–1.21×. Changing one PNG still saved about 0.6 s at that target.

| Target | Engine | Usable | Quality | Standalone saved | Eligible | Plugin saved | Warnings |
|---|---|---:|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 35 | 90.034 | 1,057,086 B | 25 | 1,022,841 B (62.63%) | 25 |
| Auto | Blood and FTLC | 35 | 90.322 | 990,637 B | 23 | 953,178 B (58.36%) | 23 |
| 80 | Slimdeer | 35 | 81.259 | 1,112,213 B | 24 | 1,079,942 B (66.13%) | 24 |
| 80 | Blood and FTLC | 35 | 81.396 | 1,084,901 B | 24 | 1,052,633 B (64.45%) | 24 |

In automatic mode the prototypes saved 69,663 fewer bytes. Two Docusaurus screenshots account for 34,647 bytes of that gap. The prototypes chose lossless palettes for `docsVersionDropdown.png` and `localeDropdown.png`, saving 2,046 and 1,322 bytes after metadata. Neither cleared the 4 KiB threshold. Slimdeer scored 90.664 and 90.175 and flagged both. The other 35,016 bytes came from the 19 Vue images. All 14 JPEG files matched Slimdeer at both targets, including the one unchanged portrait.

At target 80 all engines flagged the same 24 files. Slimdeer saved 27,309 more bytes. The automatic target often exceeds 80 on screenshots, so lowering it to 80 can increase savings. On larger photos, the same setting can raise the target instead.

### Large app with camera photos

The [large run](large.json) tests the default automatic setting on 1,000 components. It adds two camera JPEGs to the 35 medium images, for 20,301,112 input bytes. Each of the 35 shared images had the same outcome, score and output hash as in the medium app for the corresponding engine. Oxlint alone took 68 ms.

| Target | Engine | Standalone | Cold lint | Cached | One PNG changed | Peak RSS, cold |
|---|---|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 228.04 s | 124.29 s | 230 ms | 1,014 ms | 3,684 MiB |
| Auto | Blood | 81.90 s | 54.96 s | 215 ms | 433 ms | 3,096 MiB |
| Auto | FTLC | 83.81 s | 55.31 s | 213 ms | 442 ms | 3,094 MiB |

| Target | Engine | Usable | Quality | Standalone saved | Eligible | Plugin saved | Warnings |
|---|---|---:|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 37 | 85.905 | 14,942,418 B | 37 | 14,565,311 B (71.75%) | 162 |
| Auto | Blood and FTLC | 37 | 86.259 | 14,905,052 B | 37 | 14,527,943 B (71.56%) | 162 |

Cold lint was 2.25–2.26× as fast with either prototype and used about 16% less peak memory. The two camera originals alone took a median of 127.99 s standalone for Slimdeer, 42.39 s for Blood and 43.06 s for FTLC.

On each camera original, the prototypes found the same file in four standalone JPEG attempts that Slimdeer found in twelve. The plugin retried both images at its quality floor of 70. All three engines also produced the same bytes after that retry.

| Camera image | Input | Standalone score | Plugin score | Final size with metadata |
|---|---:|---:|---:|---:|
| `bumble-bee-salvia.jpg` (4928 × 3264) | 4,070,661 B | 63.643 | 70.021 | 248,016 B |
| `grand-teton-winter.jpg` (6000 × 4000) | 4,336,826 B | 62.505 | 70.584 | 1,079,880 B |

## Inspect individual images

Run `npm run report:engines -- --pilot` to read the saved measurements without building the engines. Open the printed path in a browser. The file works offline. Switch between workloads and quality targets, then compare time, standalone or plugin savings, output quality or candidate counts for each image. The largest differences appear first.

## Reproduce

Use Node 22.12 or later, the repo's npm dependencies, rustup with a recent stable Rust, Clang with the wasm32 backend, curl and tar. The build has host pins for Apple silicon and for x64 and arm64 Linux. The recorded run used Apple silicon.

```sh
npm ci
npm run build:engines
npm run test:engines
npm run bench:pilots -- --size medium --runs 3 --target both --json /tmp/medium.json
npm run bench:pilots -- --size trials --runs 3 --target both --json /tmp/trials.json
npm run bench:pilots -- --size large --runs 3 --target auto --json /tmp/large.json
npm run report:engines -- /tmp/medium.json /tmp/trials.json /tmp/large.json
```

For a shorter run use `npm run bench:pilots -- --size small --runs 1 --target 80`. The defaults are small, three rounds, both targets and a limit of eight workers. `--jobs` changes the limit. `large` adds two 16–24 MP camera originals. Use a quiet machine and run benchmarks one at a time.

With `--json`, each complete sample replaces the checkpoint atomically. If interrupted, repeat the command with the same flags and add `--resume`. The runner checks the workload, input hashes, machine, toolchain, binaries and measurement dependencies before skipping finished samples. A change to the runner itself is logged with both hashes. The report accepts only completed runs.

[build.js](build.js) verifies SHA-256 pins for [Blood 0.0.25](https://github.com/anomalyco/blood/releases/tag/v0.0.25), FTLC 0.4.28, [FTLC source](https://github.com/rysana-os/ftlc/tree/17864652475cad8da4daf2b5b71571fd75eecd27), [Slimdeer source](https://github.com/heydeer/slimdeer/tree/38ce560d4ac3016118799db8499487433bfd5d9b) and its Cargo.lock. It builds FTLC's experimental wasm32-wasi compiler from source using its [cross-build instructions](https://github.com/rysana-os/ftlc/blob/17864652475cad8da4daf2b5b71571fd75eecd27/docs/build.md). Blood targets wasm32-unknown-unknown. Both use release optimization at level 3. The build uses rustup's wasm-ld and, when missing, unpacks matching LLVM tools and wasm32 Rust libraries locally using the installed rustup manifest. Set `BLOOD_CC`, `BLOOD_WASM_LD` or `AR_wasm32_unknown_unknown` to override tool paths.

Build artifacts and verified downloads live in ignored `bench/node_modules/.engines/`. The first build needs network access, as does the first fetch of each image set. Neither the image files nor compiler binaries go into the npm package. The FTLC module uses Node's experimental WASI support, which may print a warning.

The recorded builds used Rust 1.100.1 and Apple Clang 21.0.0 for the shared module. Two clean builds produced identical SHA-256 hashes on this Mac. The [original Slimdeer build](reference/provenance.json) used a separate toolchain. The sizes below are uncompressed WebAssembly files and exclude JavaScript glue.

| Build | Engine | Shared codecs | Total |
|---|---:|---:|---:|
| Original Slimdeer | 5,318,519 B | included | 5,318,519 B |
| Blood | 20,000 B | 4,900,602 B | 4,920,602 B |
| FTLC | 62,982 B | 4,900,602 B | 4,963,584 B |

## Try a local build

After building, point `jsPlugins` in a temporary Oxlint configuration at the absolute path to `bench/node_modules/.engines/plugins/blood/src/index.js` or `bench/node_modules/.engines/plugins/ftlc/src/index.js`. Use the usual `slimdeer/compressible-image` rule. To try the same engine in the plugin's worker API from the repository root, run

```sh
node --input-type=module <<'JS'
import { readFileSync } from "node:fs";
import { compress, close } from "./bench/node_modules/.engines/plugins/blood/src/api.js";
try {
  const { original, compressed, outcome, score } =
    await compress(readFileSync("example/src/assets/crystal-ball.png"), { target: 80 });
  console.log({ original, compressed, outcome, score });
} finally {
  await close();
}
JS
```

Each build also has a local CLI. To measure a shrink or try a WebP or AVIF copy without modifying the original, run

```sh
node bench/node_modules/.engines/plugins/blood/bin/slimdeer.js --check example/src/assets/crystal-ball.png --target 80
node bench/node_modules/.engines/plugins/ftlc/bin/slimdeer.js example/src/assets/crystal-ball.png -o /tmp/crystal-ball.webp --target 80
```

Build again after changing sources. Use disposable projects for experiments. Suggestions printed by the rule still name the published CLI. For `--flagged`, use the CLI from the same local build that produced the warnings. The check command exits 1 if it finds a reportable saving.

## What runs

- [Blood](blood/) and [FTLC](ftlc.c) own the histogram, palette generation, pixel mapping, quality targets, candidate search, byte comparisons and fallback decisions. Neither calls a Slimdeer compression entry point.
- For PNG, the engines try lossless indexing for up to 256 distinct colors. Otherwise they group opaque and translucent pixels separately, represent each pixel as RGB over gray plus alpha and reserve a transparent entry when needed. When at least half the pixels repeat their predecessor, the engines treat the image as flat artwork and keep the observed color frequencies. For other images they raise each count to ¾ to give rarer colors more influence, and prefer a neighboring palette index on close matches to create longer runs.
- The engines split the region with the greatest weighted squared error and refine centroids with Lloyd iterations. A full palette gets six iterations and smaller ones normally get two. The PNG search tries Floyd–Steinberg diffusion at 75%, then at 50% (zero for flat artwork), then at 87.5% if both miss. APNG uses a shared palette, stable indices for unchanged pixels and the worst frame score.
- The search predicts a smaller palette from the score margin, then interpolates between misses and hits, trying up to five palette sizes. Automatic PNG quality is the first dithered score minus 0.5, capped at 90, or 90 for exact palettes. A lossless palette gets a 15% size preference. If optimizing the selected file fails to beat the input, the engines try lossless optimization of the input and finally keep the original.
- For JPEG, the engine estimates the initial quality, tries one encode at a time and interpolates between measured scores until the target is bracketed by adjacent qualities or higher quality would be too large. The automatic target follows Slimdeer's image-area formula. JPEG uses progressive mozjpeg with table 2 and 4:2:0 chroma.
- The CLI's WebP and AVIF conversions use the same interpolation loop. The [WebP bridge](webp.rs) also encodes a PNG's original pixels losslessly for the guest to compare with lossy candidates. The [AVIF bridge](avif.rs) uses one 10-bit libaom setting at speed 8. These paths are tested separately. The lint rule measures only same-format compression.
- [codecs.rs](codecs.rs) exposes the same upstream building blocks to both modules through [adapter.js](adapter.js). These include PNG and APNG I/O, oxipng, zune-jpeg, mozjpeg, color metadata helpers and full-resolution SSIMULACRA2 with Slimdeer's small-image enlargement. Rust and C perform this shared work. The experiments pay for transferring pixels and indices between the two WebAssembly memories.
- Original Slimdeer uses its own palette strategy, search budget and large-image previews. The comparison measures complete compressor designs. It cannot isolate compiler speed from the algorithm, runtime or shared codecs.

## Measurement and checks

Across the three workloads there are 73 distinct inputs (51 PNGs and 22 JPEGs). The results cover 1,611 timed standalone compressions and 144 Oxlint invocations, including nine without the plugin. Warmup, verification and any discarded runs are excluded from those counts.

The recorded timings use AC power. An earlier medium run was interrupted by low battery and an earlier public run encountered substantial background CPU use. Both sets were repeated in full. We checked all 426 combinations of image, target and engine against the earlier outputs. File hashes, scores, eligibility, savings and warnings matched. Only the new runs contribute to those timings.

The Mac went to sleep during the third round of the large run, producing a cold time of 837 s that included sleep. We retained the first two rounds and reran the entire third round, including Oxlint alone and all three engines. The `resumed` record in [large.json](large.json) marks that boundary.

[compare.js](compare.js) rotates the engine order across rounds. Each engine and target gets a fresh Node process and a fresh project cache. [lab.js](lab.js) stages the same plugin sources with the experimental module and adapter in place of the original module and glue. It assigns distinct cache identities derived from all three files. The rule, batching, workers, thresholds and metadata handling are unchanged. Each worker loads the shared codec module when it starts the experimental engine. This cost is included in the plugin timings.

- **Standalone** is the sum of synchronous compression calls over the corpus on one initialized engine. [standalone.js](standalone.js) preloads the inputs and warms up with one PNG and one JPEG. The clock includes extracting output bytes and parsing the report. Loading, compilation, file I/O, validation, hashing and plugin policy are outside the clock.
- **Core time** estimates the part of standalone time spent in the experimental module's `sd_run`. The adapter subtracts the wall time of host callbacks, including codecs, scoring and buffer copies. The result includes WebAssembly boundary and timer overhead. The original Slimdeer module has no equivalent timing boundary. Plugin runs have profiling disabled.
- **Cold** runs the real Oxlint CLI on the full app with an empty plugin cache. **Cached** runs it again in a new process. **Changed** replaces one PNG and reruns the full lint. Wall time includes process startup, discovery, worker startup, measurement and cache work. The harness checks the exact measurement counts and stable warning counts on the cached run.
- **Peak RSS** covers the entire process. Standalone uses Node's peak before output validation, including the preloaded inputs and retained outputs. Cold Oxlint uses `/usr/bin/time` and includes workers.
- **Quality** is SSIMULACRA2 on the decoded output against the original, measured after timing. For lossy files the reported score must agree to three decimals. For original and lossless outcomes the recheck must exceed 99.99. Blood and FTLC must emit identical output hashes. Repetitions must match in every per-image field other than timing.
- **Savings** in the plugin count each reportable image once, including retained metadata and the plugin marker. Misses and originals save zero. A candidate must save both 4,096 bytes and 10%. A warning can occur at multiple references. In automatic mode the plugin retries a hit whose rounded score falls below 70. The harness independently predicts that retry and verifies each cache record and the bytes of every retained preview. An automatic target may differ between engines. Target 80 is a common quality requirement, though successful outputs can exceed it by different amounts.

The main corpus comes from [images.json](../images.json) and uses the same [generated app](../app.js) as `npm run bench`. Medium has 200 JSX/TSX components, 29 measured PNGs and six JPEGs. Four synthetic dots exercise the threshold and are excluded from standalone timing. Some of these images were used during development. The second corpus uses [36 separately pinned public-project assets](../TRIALS.md) from Docusaurus, Starlight and Vue docs. It generates one importing component per asset and runs no upstream project code.
