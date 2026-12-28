# Compression and Oxlint benchmarks

We compare three engines in the same plugin checkout. [Blood](../../engine/README.md) is the production path in this tree. The [Slimdeer reference](reference/provenance.json) is the unmodified 0.3.1 WebAssembly from the previous plugin. The [FTLC pilot](ftlc.c) is a C implementation compiled to WebAssembly with [FTLC](https://github.com/rysana-os/ftlc/tree/17864652475cad8da4daf2b5b71571fd75eecd27).

Each standalone time includes image decoding, candidate selection, perceptual scoring and encoding. The production Blood engine has its own palette search and quality policy. For a closer look at language and compiler differences, see the [original experiment](PILOT.md), where the Blood and FTLC pilots used the same algorithm and produced identical files.

With automatic quality, Blood takes **5.72 s** to lint the medium app with an empty cache, compared with **16.78 s** for Slimdeer and **7.26 s** for FTLC. Blood and Slimdeer report the same files on all three workloads. Blood’s memory use and total savings depend on the image mix. On the public assets it saves 1.59% fewer bytes. On the two generated apps it saves slightly more at a lower median quality. At a fixed target of 80 the three engines produce the same warning counts.

These comparisons cover 73 distinct images, 1,611 timed standalone calls and 144 Oxlint invocations. Three rounds on one machine can show large differences. Small timing gaps may be noise.

## Read the results

Run `npm run report:engines` and open the printed HTML file. The report works offline with the JSON in this directory. Select a dataset and target to see each file’s time, savings, actual quality or chosen target. The report checks its totals against the per-round and per-file data. Use `npm run report:engines -- --pilot` for the earlier experiment.

## Recorded results

Times are medians of three rounds on December 28, 2026. The host was an Apple M3 Max with 16 cores and 48 GiB of memory, macOS 26.6.2, Node 26.15.1 and Oxlint 1.98.0. We used the development checkout of the plugin with version 0.7.1 in package.json, engine identity `d716efde8757e05b` and an eight-worker limit. The published 0.7.1 package predates the Blood engine. The JSON files include the plugin and engine hashes, raw samples and per-file results.

At automatic quality each engine chooses its target. Use the 80 rows to compare at a common quality requirement. Times include the selected engine’s own search budget. The savings columns measure bytes removed. For a precise definition of usable outputs, misses, eligible images, quality and memory, see the [method](#method).

### Medium app

[200 components, 35 images, 11,893,625 bytes](production.json). Oxlint alone took 59 ms.

| Target | Engine | Standalone | Cold lint | Cached | Changed | Peak MiB, standalone / cold |
|---|---|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 98.85 s | 16.78 s | 179 ms | 971 ms | 505 / 2,511 |
| Auto | Blood | 37.18 s | 5.72 s | 176 ms | 425 ms | 478 / 2,528 |
| Auto | FTLC pilot | 39.83 s | 7.26 s | 180 ms | 405 ms | 501 / 2,737 |
| 80 | Slimdeer | 122.12 s | 16.62 s | 177 ms | 1,090 ms | 509 / 2,433 |
| 80 | Blood | 38.50 s | 6.18 s | 174 ms | 400 ms | 479 / 2,069 |
| 80 | FTLC pilot | 38.56 s | 5.86 s | 176 ms | 482 ms | 501 / 2,217 |

| Target | Engine | Usable | Misses | Median quality | Engine saved (B) | Eligible | Plugin saved (B) | Warnings |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 35 | 0 | 86.88 | 7,541,443 | 35 | 7,485,720 | 78 |
| Auto | Blood | 35 | 0 | 84.59 | 7,510,355 | 35 | 7,507,953 | 78 |
| Auto | FTLC pilot | 35 | 0 | 86.32 | 7,504,077 | 35 | 7,448,352 | 78 |
| 80 | Slimdeer | 34 | 1 | 80.66 | 6,514,748 | 34 | 6,512,412 | 76 |
| 80 | Blood | 35 | 0 | 80.51 | 6,497,334 | 34 | 6,484,685 | 76 |
| 80 | FTLC pilot | 34 | 1 | 80.44 | 6,494,778 | 34 | 6,492,442 | 76 |

Blood is faster on all 35 images at both settings. In automatic mode, the three cold lints took 5,705–5,727 ms for Blood, 16,759–16,795 ms for Slimdeer and 7,258–7,260 ms for the FTLC pilot. Cached times are close. Blood saves 22,233 more bytes than Slimdeer in the plugin, with a median standalone quality score 2.29 points lower. Automatic targets differ particularly on diagrams.

At target 80, Blood saves 27,727 fewer bytes than Slimdeer, a difference of 0.43%. The FTLC pilot finishes the cold lint 0.32 s ahead of Blood. Blood finds a lossless improvement on `kodak-23-parrots.png` where both other engines miss. That improvement saves only 1.8% after the plugin marker, below the 10% threshold. All three flag the same 34 files.

### Public project assets

[36 components, 36 images, 1,633,162 bytes](production-trials.json). Oxlint alone took 57 ms.

| Target | Engine | Standalone | Cold lint | Cached | Changed | Peak MiB, standalone / cold |
|---|---|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 48.49 s | 7.18 s | 150 ms | 875 ms | 542 / 1,633 |
| Auto | Blood | 20.69 s | 3.39 s | 150 ms | 379 ms | 502 / 1,518 |
| Auto | FTLC pilot | 23.73 s | 4.87 s | 151 ms | 438 ms | 520 / 1,630 |
| 80 | Slimdeer | 40.37 s | 5.86 s | 148 ms | 997 ms | 536 / 1,644 |
| 80 | Blood | 21.72 s | 4.25 s | 143 ms | 367 ms | 502 / 1,504 |
| 80 | FTLC pilot | 23.17 s | 4.83 s | 149 ms | 407 ms | 519 / 1,629 |

| Target | Engine | Usable | Misses | Median quality | Engine saved (B) | Eligible | Plugin saved (B) | Warnings |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 35 | 0 | 90.03 | 1,057,086 | 25 | 1,022,841 | 25 |
| Auto | Blood | 35 | 0 | 90.15 | 1,040,529 | 25 | 1,006,598 | 25 |
| Auto | FTLC pilot | 35 | 0 | 90.32 | 990,637 | 23 | 953,178 | 23 |
| 80 | Slimdeer | 35 | 0 | 81.26 | 1,112,213 | 24 | 1,079,942 | 24 |
| 80 | Blood | 35 | 0 | 81.47 | 1,092,900 | 24 | 1,060,772 | 24 |
| 80 | FTLC pilot | 35 | 0 | 81.40 | 1,084,901 | 24 | 1,052,633 | 24 |

At automatic quality, Blood flags exactly the same 25 assets as Slimdeer, including the two dropdown screenshots missed by the FTLC pilot (`docsVersionDropdown.png` and `localeDropdown.png`). It saves 16,243 fewer bytes overall. Blood is faster on 34 of the 36 images. The median quality of its usable outputs is 90.15, compared with 90.03 for Slimdeer. At 80, all three flag the same 24 assets. Blood saves 19,170 fewer bytes than Slimdeer.

### Large app

[1,000 components, 37 images, 20,301,112 bytes](production-large.json). Oxlint alone took 73 ms.

| Target | Engine | Standalone | Cold lint | Cached | Changed | Peak MiB, standalone / cold |
|---|---|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 227.43 s | 124.13 s | 209 ms | 1,007 ms | 1,950 / 3,685 |
| Auto | Blood | 84.57 s | 28.64 s | 210 ms | 468 ms | 1,618 / 3,064 |
| Auto | FTLC pilot | 82.26 s | 54.37 s | 211 ms | 446 ms | 1,640 / 3,105 |

| Target | Engine | Usable | Misses | Median quality | Engine saved (B) | Eligible | Plugin saved (B) | Warnings |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| Auto | Slimdeer | 37 | 0 | 85.91 | 14,942,418 | 37 | 14,565,311 | 162 |
| Auto | Blood | 37 | 0 | 84.37 | 14,589,983 | 37 | 14,587,544 | 162 |
| Auto | FTLC pilot | 37 | 0 | 86.26 | 14,905,052 | 37 | 14,527,943 | 162 |

The two camera JPEGs explain why the large app ranks the engines differently. FTLC finishes the standalone batch first. Both legacy searches choose targets below 70 on the camera originals, so the plugin runs a second search on each. Blood applies the minimum in its first search. All three plugins produce byte-identical previews for each of the two photographs, including metadata and the marker.

| Camera original | Input | Slimdeer and FTLC standalone score | Blood standalone and all plugin scores | Final bytes |
|---|---:|---:|---:|---:|
| `bumble-bee-salvia.jpg` | 4,070,661 | 63.643 | 70.021 | 248,016 |
| `grand-teton-winter.jpg` | 4,336,826 | 62.505 | 70.584 | 1,079,880 |

The other 35 files have identical outputs to the medium run for each corresponding engine. Blood reduces cold lint time by 77% and peak memory by about 622 MiB relative to Slimdeer. With a populated cache, all three finish within 2 ms of one another at the median.

### Runtime size

The production build contains 22,922 bytes of Blood search code and 4,882,184 bytes of codecs in WebAssembly, totaling 4,905,106 bytes before npm compression. The original module is 5,318,519 bytes. The FTLC pilot and its separate codec module total 4,963,584 bytes. Only the production pair ships. See the [packaged CLI measurements](../README.md#benchmark) for installation and startup costs.

## Reproduce

To compare Blood and the original Slimdeer, use the checked-in binaries. The first run downloads the pinned image set. These commands assume Node 22.12 or newer.

```sh
npm ci
node scripts/check-engine.js
npm run bench:blood -- --size small --runs 1 --target auto --json /tmp/blood.json
npm run report:engines -- /tmp/blood.json
```

To include FTLC, install the [pilot build prerequisites](PILOT.md#reproduce). Only the developer benchmark uses the experimental WASI runtime. The plugin requires neither the compilers nor WASI.

```sh
npm run build:engines
npm run test:engines
npm run bench:engines -- --size medium --target both --runs 3 --json /tmp/medium.json
npm run bench:engines -- --size trials --target both --runs 3 --json /tmp/trials.json
npm run bench:engines -- --size large --target auto --runs 3 --json /tmp/large.json
npm run report:engines -- /tmp/medium.json /tmp/trials.json /tmp/large.json
```

Use `--jobs` to set the worker limit. If interrupted, add `--resume` to the same benchmark command. The runner checkpoints after each complete sample and checks the input hashes and build before continuing. Run one benchmark at a time on an idle machine with sleep disabled.

## Method

- The [generated apps](../app.js) include reused assets, unreferenced files and icons too small to measure. Medium covers 29 PNGs and six JPEGs from [the image manifest](../images.json). Large adds two camera originals of 16 and 24 megapixels. A [separate app](trials.js) imports 22 PNGs and 14 JPEGs from the [Docusaurus, Starlight and Vue asset sets](../trial-images.json). We used all three workloads during development. They are regression samples.
- The [runner](compare.js) rotates engine order. Each sample starts a new Node process with one initialized engine and a separate project cache. [Standalone time](standalone.js) sums synchronous calls after warming up with one PNG and one JPEG. It includes copying the output and reading the report. Input loading, module compilation, rechecking the output and cache work are outside this timer.
- **Cold lint** times the whole Oxlint CLI with an empty image cache, including worker startup, WASM compilation, compression and previews. **Cached** is another full invocation. **Changed** replaces one PNG and lints the full app again. The harness checks that the three runs measure every image, no images and one image respectively. It verifies preview hashes and cache contents against independent calls.
- The standalone automatic target can differ by engine. Blood applies the quality floor of 70 during its search. The [legacy adapter](legacy.js) reproduces the previous plugin’s automatic retry when a hit rounds below 70. That retry counts toward lint time. At target 80 all three engines must meet the same minimum.
- **Usable** counts smaller standalone outputs that passed the search. A miss and an unchanged original both save zero. **Median quality** is SSIMULACRA2 on the usable files, decoded again after timing in a [separate codec instance](verify.js). All lossy scores must agree to three decimals. Repetitions must return identical output digests and scores.
- **Eligible** images save at least 4,096 bytes and 10% after the plugin’s quality checks, marker and metadata restoration. **Plugin savings** count each eligible image once. A file referenced in many components can yield multiple **warnings**.
- **Peak memory** is process RSS. Standalone includes the loaded source and retained output buffers, measured before verification. Cold lint includes the workers, reported by `/usr/bin/time` on macOS and Linux. These measurements cover same-format PNG and JPEG compression. The plugin’s optional WebP and AVIF copies are tested separately.
