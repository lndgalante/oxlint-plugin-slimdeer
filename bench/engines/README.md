# Compression and Oxlint benchmarks

## The engine in 1.0.0

A first lint, with nothing in the cache, with the two published packages as npm installs them: 0.7.1, which runs slimdeer 0.3.1, and 1.0.0, one build before the released one (engine identity `046c4ae5ffa7b008`). The released `e3f2cf7c5114f05e` differs only for nearly empty or very small JPEGs and for some animated PNGs, and writes the same bytes for each of these images. Medians of three runs that took turns at going first, at the default quality with 8 workers, on December 30, 2026 on an Apple M3 Max (16 cores, 48 GiB, macOS 26.6.2, Node `v26.15.1`, Oxlint 1.98.0).

| App | Version | First lint (slowest) | Peak memory | Warnings | Smaller by | Mean score |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 200 components, 35 images | 0.7.1 | 16.77 s (16.80 s) | 2.45 GiB | 78 | 62.9% | 83.5 |
|  | **1.0.0** | 2.75 s (2.75 s) | 1.21 GiB | 78 | 62.8% | 82.4 |
| 36 images from public projects | 0.7.1 | 7.11 s (7.13 s) | 1.59 GiB | 25 | 64.6% | 86.2 |
|  | **1.0.0** | 1.41 s (1.41 s) | 0.86 GiB | 25 | 63.0% | 86.4 |
| 1,000 components, 37 images with 16 and 24 MP photos | 0.7.1 | 122.14 s (122.24 s) | 3.60 GiB | 162 | 71.7% | 82.8 |
|  | **1.0.0** | 8.95 s (8.95 s) | 1.92 GiB | 162 | 71.7% | 81.8 |

"Smaller by" counts every file a shrink would write, whatever the thresholds. The mean score counts files with every pixel kept as 100. [release.json](release.json) has each run, and each image's size, score and finishing time. To repeat it on a Mac:

```bash
mkdir old new
npm install --prefix old oxlint-plugin-slimdeer@0.7.1 oxlint@1.98.0
npm install --prefix new oxlint-plugin-slimdeer@1.0.0 oxlint@1.98.0
node bench/engines/release.js old new --json release.json
```

**The rest of this page describes an earlier build.** The comparison of six implementations below was recorded with the engine at `72418ad` (identity `d061dc67b70a5a43`). 1.0.0 changed the search after that: it counts colors exactly in images that have few, dithers more gradients, tries a full palette up to three times and keeps a miss a miss. It also fixed the scorer for emulated x64 machines. Its files and times differ from the ones below, and the Zerolang and `86498b1` builds no longer match it byte for byte.

## Six implementations

We compare six implementations independently in the same plugin checkout:

1. **Slimdeer 0.3.1** ([reference](reference/provenance.json)): the unmodified wasm-bindgen WebAssembly module from the previous plugin.
2. **Blood (`49b19bb`)**: the initial production Blood engine staged verbatim from commit `49b19bb` via `git archive` (engine identity `d716efde8757e05b`).
3. **Blood (`86498b1`)**: the previous optimized Blood baseline staged verbatim from commit `86498b1` via `git archive` (engine identity `51678f8db0468418`).
4. **Blood (optimized)** ([engine/README.md](../../engine/README.md)): the production Blood engine at commit `72418ad` (engine identity `d061dc67b70a5a43`), before the last changes for 1.0.0.
5. **FTLC pilot** ([ftlc.c](ftlc.c)): a C implementation compiled to WebAssembly with [FTLC](https://github.com/rysana-os/ftlc/tree/17864652475cad8da4daf2b5b71571fd75eecd27).
6. **Zerolang `0.20.0`**: the experimental Zerolang pixel/search WASM implementation (`pixels.wasm` + `search.wasm` + `strips.js` + `86498b1` `codecs.wasm`, engine identity `d3a9660a5dc5f988`), staged alongside the same plugin runtime and cache verifier.

Each standalone time includes decoding, candidate selection, perceptual scoring and encoding. Every dataset runs across **five quality targets** (`auto`, `70`, `80`, `90` and `100`) for **three rounds with rotating engine order**, covering **91 distinct images**, **11,340 timed standalone calls** and **1,092 Oxlint invocations** (1,080 plugin runs + 12 Oxlint-only baselines). Across all **630 workload × image × target pairs** (**455 unique image × target pairs**), optimized Blood matches both `86498b1` and Zerolang with **630/630 byte-identical SHA-256 outputs**, identical outcomes, and **0.000 max SSIMULACRA2 score difference**. For the earlier language/compiler pilot where Blood and FTLC ran the same algorithm, see [PILOT.md](PILOT.md).

## Headline impact vs. `86498b1` baseline, Zerolang, `49b19bb` and Slimdeer 0.3.1

Optimized Blood is the **fastest engine on all 20 workload × target combinations** for both standalone compression and cold Oxlint execution, beating `86498b1`, Zerolang `0.20.0`, `49b19bb`, FTLC and Slimdeer 0.3.1 across every suite while preserving byte-identical output and keeping standalone peak memory below Zerolang on every run.

| Workload | PNG-only vs. `86498b1` | Overall standalone vs. `86498b1` | Overall standalone vs. Zerolang | Cold Oxlint vs. `86498b1` | Standalone vs. `49b19bb` / Slimdeer 0.3.1 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Medium app (35 images, 29.46 MP) | **-6.7% to -27.2%** | **-4.4% to -21.6%** | **-3.4% to -21.2%** | **-3.8% to -19.3%** | **-44.6% to -51.9%** / **3.74×–6.07×** |
| Medium photographic PNGs (8 Kodak PNGs) | **-15.5% to -33.6%** | **-15.5% to -33.6%** | **-8.6% to -30.7%** | — | — |
| Public projects (36 images, 16.54 MP) | **-1.4% to -22.2%** | **-1.5% to -20.4%** | **-2.8% to -21.6%** | **-1.2% to -19.3%** | **-58.6% to -60.2%** / **4.33×–6.07×** |
| Large app (37 images, 69.54 MP) | **-6.7% to -27.0%** | **-3.5% to -12.6%** | **-3.1% to -13.0%** | **-1.4% to -8.2%** | **-43.8% to -56.7%** / **4.41×–6.65×** |
| Extended unseen corpus (18 images, 21.90 MP) | **-9.8% to -25.6%** | **-8.5% to -23.5%** | **-7.4% to -23.4%** | **-2.2% to -29.8%** | **-49.4% to -51.1%** / **3.28×–5.39×** |

**Variability & measurement stability**: Round-to-round `(max - min) / median` spread across the 3 rotating rounds was **0.0%–0.3%** on `medium`, `trials` and `extended`, and **1.9%–4.0%** on `large` (driven by thermal variance across the 16–24 MP camera JPEGs).

**Photographic PNGs (the workload where Zerolang previously led `86498b1` by ~9–10%)**: Across the 8 Kodak photographic PNGs in `medium` / `large`, optimized Blood cuts total time from `2.99 s` (`86498b1`) and `2.74 s` (Zerolang) down to **`2.46 s`** at `auto` (**-17.8%** vs. `86498b1`, **-10.4%** faster than Zerolang), and from `4.14 s` (`86498b1`) and `3.97 s` (Zerolang) down to **`2.75 s`** at target `90` (**-33.6%** vs. `86498b1`, **-30.7%** faster than Zerolang). Across the unseen photographic/gradient PNGs in `extended` (`photo-macro`, `gradient-sky`, `gradient-16bit`), optimized Blood is **-6.0% to -28.9%** faster than `86498b1` and **-5.7% to -29.0%** faster than Zerolang.

**Honest assessment against stretch objectives**:
- **10–20% faster PNG compression**: Achieved or exceeded on `extended` (-9.8% to -25.6%), Kodak photographic PNGs (-15.5% to -33.6%), and targets `90`/`100` across all 4 workloads (-22.2% to -27.2%). On `trials` at `auto`/`70`/`80` (mostly tiny flat UI screenshots/diagrams where `oxipng -o 2` and SSIMULACRA2 blur dominate ~98% of runtime), PNG gains are a more modest -1.4% to -1.6% vs. `86498b1` (-3.0% to -3.3% vs. Zerolang).
- **5–10% faster overall standalone**: Achieved or exceeded on `extended` (-8.5% to -23.5%), `medium @ 80/90/100` (-5.2% to -21.6%), `large @ 90/100` (-8.1% to -12.6%), and `trials @ 100` (-20.4%). On JPEG-heavy `large @ auto/70/80` (72.5% JPEG time) and `medium @ auto/70` (50% JPEG time), overall gains are -3.5% to -4.5% because `mozjpeg` entropy/trellis encoding is largely fixed once SSIMULACRA2 is optimized.
- **5–10% faster cold plugin execution**: Achieved or exceeded on `medium @ auto/70/90/100` (-6.8% to -19.3%), `extended @ 90/100` (-29.5% to -29.8%), `trials @ 100` (-19.3%), and `large @ 100` (-8.2%). On workloads gated by a single straggler JPEG (`grand-teton-winter.jpg` on `large`) or small flat PNGs (`trials @ auto/70/80`), cold lint gains are -1.2% to -3.8%.
- **Lower peak memory usage**: Standalone peak RSS is **13–37 MiB lower than Zerolang** on all 20 runs and lower than or within 4 MiB of `86498b1` across all 20 runs (up to **-80 MiB** lower cold RSS on `medium @ 100`). For large PNGs (>2 Mi pixels), bounded strip streaming cuts `blood.wasm` linear memory by **-53.6% to -90.3%** (capped at **7.2–7.7 MiB** at 2.8–16 MP).
- **Equal or better than Zerolang on photographic PNGs**: Exceeded by **8.6%–30.7%** on every Kodak target and **5.7%–29.0%** on unseen extended photo/gradient PNGs.
- **Zero correctness regressions**: Verified (**630/630** byte-identical to `86498b1` and Zerolang, **760/760** tests, **238/238** FFmpeg checks).

## Read the interactive report

Run `npm run report:engines` and open the printed HTML file (`bench/node_modules/.engines/report.html`). The report works completely offline from the raw JSON files in this directory, checks every aggregate against the per-round and per-file measurements (including cross-run determinism between `medium` and `large`), and lets you switch datasets, targets (`auto`, `70`, `80`, `90`, `100`) and per-image metrics (median time, max-round tail time, MP/s throughput, savings, SSIMULACRA2, resolved target and evaluations) across all six engines. Use `npm run report:engines -- --pilot` for the earlier pilot experiment.

## Recorded results

Values are medians of three rotating-order rounds on December 30, 2026 on an Apple M3 Max (16 cores, 48 GiB memory, macOS 26.6.2, Node `v26.15.1`, Oxlint `1.98.0`, plugin `0.7.1`, 8-worker limit). Tail latencies report the slowest round (`max`) and per-image `p50 / p95 / max`. Raw samples, per-image timings, digests and cache-verified metrics are stored in the linked JSON files.

### Medium app

[200 components, 35 images, 11,893,625 bytes, 29.46 MP](production.json). Oxlint alone took 57.2 ms.

| Target | Engine | Standalone (max) | Image p50 / p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 97.21 s (97.34 s) | 3.06 s / 6.23 s / 6.60 s | 0.30 MP/s | 16.22 s (16.25 s) | 163 ms | 945 ms | 510 / 2,887 |
| Auto | Blood (`49b19bb`) | 36.53 s (36.56 s) | 696 ms / 3.47 s / 3.71 s | 0.81 MP/s | 5.60 s (5.65 s) | 161 ms | 412 ms | 479 / 2,552 |
| Auto | Blood (`86498b1`) | 20.16 s (20.16 s) | 327 ms / 1.87 s / 2.19 s | 1.46 MP/s | 3.14 s (3.15 s) | 159 ms | 310 ms | 289 / 1,241 |
| Auto | **Blood (optimized)** | **19.25 s** (19.25 s) | **266 ms / 1.85 s / 2.15 s** | **1.53 MP/s** | **2.92 s** (2.93 s) | **161 ms** | **306 ms** | **288 / 1,234** |
| Auto | FTLC pilot | 39.39 s (39.41 s) | 774 ms / 3.43 s / 4.20 s | 0.75 MP/s | 7.30 s (7.33 s) | 162 ms | 392 ms | 501 / 2,711 |
| Auto | Zerolang `0.20.0` | 19.94 s (19.97 s) | 296 ms / 1.87 s / 2.19 s | 1.48 MP/s | 3.03 s (3.04 s) | 165 ms | 308 ms | 316 / 1,246 |
| 70 | Slimdeer 0.3.1 | 102.04 s (102.10 s) | 3.15 s / 6.76 s / 6.79 s | 0.29 MP/s | 14.40 s (14.94 s) | 164 ms | 1,130 ms | 513 / 2,705 |
| 70 | Blood (`49b19bb`) | 40.48 s (40.53 s) | 996 ms / 3.47 s / 3.77 s | 0.73 MP/s | 6.10 s (6.14 s) | 162 ms | 383 ms | 478 / 2,447 |
| 70 | Blood (`86498b1`) | 21.58 s (21.61 s) | 430 ms / 1.87 s / 2.19 s | 1.36 MP/s | 3.28 s (3.30 s) | 157 ms | 292 ms | 294 / 1,242 |
| 70 | **Blood (optimized)** | **20.63 s** (20.63 s) | **378 ms / 1.85 s / 2.16 s** | **1.43 MP/s** | **3.04 s** (3.07 s) | **164 ms** | **287 ms** | **292 / 1,236** |
| 70 | FTLC pilot | 43.22 s (43.25 s) | 1.04 s / 3.46 s / 3.80 s | 0.68 MP/s | 6.67 s (6.68 s) | 162 ms | 433 ms | 501 / 2,696 |
| 70 | Zerolang `0.20.0` | 21.36 s (21.38 s) | 411 ms / 1.87 s / 2.19 s | 1.38 MP/s | 3.15 s (3.15 s) | 163 ms | 285 ms | 323 / 1,245 |
| 80 | Slimdeer 0.3.1 | 120.13 s (120.20 s) | 3.15 s / 9.28 s / 10.76 s | 0.25 MP/s | 16.51 s (16.58 s) | 161 ms | 1,065 ms | 515 / 2,863 |
| 80 | Blood (`49b19bb`) | 37.76 s (37.82 s) | 967 ms / 3.71 s / 3.93 s | 0.78 MP/s | 6.05 s (6.06 s) | 161 ms | 382 ms | 481 / 2,078 |
| 80 | Blood (`86498b1`) | 20.87 s (20.88 s) | 409 ms / 1.86 s / 1.90 s | 1.41 MP/s | 3.42 s (3.43 s) | 158 ms | 292 ms | 292 / 1,252 |
| 80 | **Blood (optimized)** | **19.78 s** (19.78 s) | **349 ms / 1.84 s / 1.88 s** | **1.49 MP/s** | **3.29 s** (3.32 s) | **162 ms** | **290 ms** | **292 / 1,240** |
| 80 | FTLC pilot | 38.14 s (38.14 s) | 992 ms / 3.22 s / 3.31 s | 0.77 MP/s | 5.59 s (5.59 s) | 159 ms | 466 ms | 502 / 2,685 |
| 80 | Zerolang `0.20.0` | 20.74 s (20.76 s) | 386 ms / 1.86 s / 1.90 s | 1.42 MP/s | 3.39 s (3.40 s) | 163 ms | 289 ms | 319 / 1,249 |
| 90 | Slimdeer 0.3.1 | 84.88 s (84.91 s) | 1.82 s / 9.95 s / 11.41 s | 0.35 MP/s | 12.31 s (12.39 s) | 155 ms | 510 ms | 518 / 2,866 |
| 90 | Blood (`49b19bb`) | 40.90 s (40.91 s) | 815 ms / 4.08 s / 5.57 s | 0.72 MP/s | 7.29 s (7.29 s) | 160 ms | 552 ms | 484 / 2,323 |
| 90 | Blood (`86498b1`) | 26.93 s (26.94 s) | 486 ms / 2.32 s / 3.18 s | 1.09 MP/s | 3.84 s (3.86 s) | 158 ms | 398 ms | 312 / 1,276 |
| 90 | **Blood (optimized)** | **22.67 s** (22.68 s) | **316 ms / 2.13 s / 2.58 s** | **1.30 MP/s** | **3.28 s** (3.29 s) | **156 ms** | **354 ms** | **311 / 1,284** |
| 90 | FTLC pilot | 28.12 s (28.16 s) | 663 ms / 2.60 s / 2.69 s | 1.05 MP/s | 4.24 s (4.25 s) | 157 ms | 386 ms | 503 / 2,582 |
| 90 | Zerolang `0.20.0` | 26.90 s (26.93 s) | 454 ms / 2.42 s / 3.19 s | 1.10 MP/s | 3.85 s (3.86 s) | 159 ms | 391 ms | 336 / 1,278 |
| 100 | Slimdeer 0.3.1 | 69.43 s (69.44 s) | 1.82 s / 5.31 s / 5.88 s | 0.42 MP/s | 10.09 s (10.20 s) | 154 ms | 513 ms | 517 / 2,871 |
| 100 | Blood (`49b19bb`) | 32.27 s (32.27 s) | 816 ms / 2.77 s / 3.86 s | 0.91 MP/s | 5.61 s (5.61 s) | 161 ms | 449 ms | 483 / 2,052 |
| 100 | Blood (`86498b1`) | 19.79 s (19.80 s) | 486 ms / 1.79 s / 2.48 s | 1.49 MP/s | 2.89 s (2.90 s) | 158 ms | 365 ms | 310 / 1,174 |
| 100 | **Blood (optimized)** | **15.52 s** (15.52 s) | **316 ms / 1.36 s / 1.90 s** | **1.90 MP/s** | **2.33 s** (2.33 s) | **160 ms** | **332 ms** | **309 / 1,094** |
| 100 | FTLC pilot | 25.35 s (25.37 s) | 671 ms / 1.99 s / 2.60 s | 1.16 MP/s | 3.85 s (3.86 s) | 154 ms | 386 ms | 501 / 2,482 |
| 100 | Zerolang `0.20.0` | 19.69 s (19.72 s) | 454 ms / 1.83 s / 2.49 s | 1.50 MP/s | 2.88 s (2.88 s) | 156 ms | 366 ms | 336 / 1,180 |

| Target | Engines (Slimdeer / `49b19bb` / `86498b1` / **Blood** / FTLC / Zerolang) | Usable | Misses | Failures | Median SSIM2 | Output bytes (Blood) | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | All 6 | 35 / 35 / 35 / **35** / 35 / 35 | 0 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 86.88 / 84.59 / 84.59 / **84.59** / 86.32 / 84.59 | 4,383,392 | 7,541,443 / 7,510,355 / 7,510,233 / **7,510,233** / 7,504,077 / 7,510,233 | 7,485,720 / 7,507,953 / 7,507,831 / **7,507,831** / 7,448,352 / 7,507,831 | 78 / 78 / 78 / **78** / 78 / 78 |
| 70 | All 6 | 35 / 35 / 35 / **35** / 35 / 35 | 0 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 70.82 / 70.87 / 70.87 / **70.87** / 70.83 / 70.87 | 3,829,617 | 8,130,463 / 8,064,954 / 8,064,008 / **8,064,008** / 8,063,644 / 8,064,008 | 8,128,065 / 8,062,556 / 8,061,610 / **8,061,610** / 8,061,246 / 8,061,610 | 78 / 78 / 78 / **78** / 78 / 78 |
| 80 | All 6 | 34 / 35 / 35 / **35** / 34 / 35 | 1 / 0 / 0 / **0** / 1 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 80.66 / 80.51 / 80.52 / **80.52** / 80.44 / 80.52 | 5,396,973 | 6,514,748 / 6,497,334 / 6,496,652 / **6,496,652** / 6,494,778 / 6,496,652 | 6,512,412 / 6,484,685 / 6,484,003 / **6,484,003** / 6,492,442 / 6,484,003 | 76 / 76 / 76 / **76** / 76 / 76 |
| 90 | All 6 | 9 / 30 / 30 / **30** / 5 / 30 | 21 / 0 / 0 / **0** / 25 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 90.07 / 100.00 / 100.00 / **100.00** / 90.15 / 100.00 | 11,036,511 | 365,110 / 857,114 / 857,114 / **857,114** / 282,337 / 857,114 | 350,555 / 624,401 / 624,401 / **624,401** / 268,117 / 624,401 | 14 / 38 / 38 / **38** / 8 / 38 |
| 100 | All 6 | 0 / 29 / 29 / **29** / 0 / 29 | 29 / 0 / 0 / **0** / 29 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | — / 100.00 / 100.00 / **100.00** / — / 100.00 | 11,253,103 | 0 / 640,522 / 640,522 / **640,522** / 0 / 640,522 | 0 / 410,507 / 410,507 / **410,507** / 0 / 410,507 | 0 / 32 / 32 / **32** / 0 / 32 |

Note on `medium @ 90`: Slimdeer 0.3.1 accepts PNG hits up to 0.5 SSIMULACRA2 points below target (reporting `fluent-croissant.png` as a `hit` at `89.625` when asked for `90`), whereas Blood, Zerolang and FTLC strictly enforce `score >= target`. Blood’s lossless fallback gives 0 misses and 100.00 median quality at targets 90 and 100, saving 624 kB and 411 kB respectively where Slimdeer and FTLC miss 21–29 PNGs.

### Public project assets

[36 components, 36 images, 1,633,162 bytes, 16.54 MP](production-trials.json) from Docusaurus, Starlight and Vue. Oxlint alone took 53.5 ms.

| Target | Engine | Standalone (max) | Image p50 / p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 47.69 s (47.70 s) | 833 ms / 3.28 s / 6.44 s | 0.35 MP/s | 6.99 s (7.13 s) | 135 ms | 862 ms | 541 / 1,711 |
| Auto | Blood (`49b19bb`) | 20.34 s (20.35 s) | 212 ms / 1.68 s / 1.98 s | 0.81 MP/s | 3.35 s (3.35 s) | 135 ms | 370 ms | 503 / 1,446 |
| Auto | Blood (`86498b1`) | 8.23 s (8.23 s) | 135 ms / 565 ms / 950 ms | 2.01 MP/s | 1.31 s (1.31 s) | 137 ms | 282 ms | 297 / 888 |
| Auto | **Blood (optimized)** | **8.09 s** (8.11 s) | **133 ms / 546 ms / 954 ms** | **2.04 MP/s** | **1.29 s** (1.32 s) | **135 ms** | **283 ms** | **289 / 883** |
| Auto | FTLC pilot | 23.32 s (23.32 s) | 234 ms / 1.60 s / 4.29 s | 0.71 MP/s | 4.70 s (4.70 s) | 135 ms | 421 ms | 521 / 1,664 |
| Auto | Zerolang `0.20.0` | 8.33 s (8.33 s) | 136 ms / 591 ms / 956 ms | 1.99 MP/s | 1.33 s (1.33 s) | 138 ms | 280 ms | 303 / 895 |
| 70 | Slimdeer 0.3.1 | 37.12 s (37.13 s) | 668 ms / 2.64 s / 5.55 s | 0.45 MP/s | 6.04 s (6.06 s) | 134 ms | 936 ms | 541 / 1,649 |
| 70 | Blood (`49b19bb`) | 21.08 s (21.10 s) | 222 ms / 1.35 s / 3.66 s | 0.78 MP/s | 4.06 s (4.07 s) | 136 ms | 342 ms | 504 / 1,502 |
| 70 | Blood (`86498b1`) | 8.71 s (8.71 s) | 117 ms / 636 ms / 1.53 s | 1.90 MP/s | 1.79 s (1.80 s) | 134 ms | 262 ms | 294 / 889 |
| 70 | **Blood (optimized)** | **8.57 s** (8.57 s) | **114 ms / 620 ms / 1.52 s** | **1.93 MP/s** | **1.77 s** (1.77 s) | **135 ms** | **263 ms** | **286 / 888** |
| 70 | FTLC pilot | 22.22 s (22.23 s) | 234 ms / 1.55 s / 4.17 s | 0.74 MP/s | 4.54 s (4.55 s) | 135 ms | 391 ms | 521 / 1,658 |
| 70 | Zerolang `0.20.0` | 8.82 s (8.82 s) | 117 ms / 673 ms / 1.54 s | 1.87 MP/s | 1.78 s (1.79 s) | 134 ms | 261 ms | 302 / 892 |
| 80 | Slimdeer 0.3.1 | 39.76 s (39.82 s) | 687 ms / 2.84 s / 5.19 s | 0.42 MP/s | 5.66 s (5.69 s) | 134 ms | 968 ms | 537 / 1,686 |
| 80 | Blood (`49b19bb`) | 21.35 s (21.35 s) | 228 ms / 1.36 s / 3.72 s | 0.77 MP/s | 4.12 s (4.14 s) | 133 ms | 353 ms | 504 / 1,505 |
| 80 | Blood (`86498b1`) | 8.74 s (8.74 s) | 123 ms / 636 ms / 1.54 s | 1.89 MP/s | 1.80 s (1.81 s) | 134 ms | 268 ms | 297 / 868 |
| 80 | **Blood (optimized)** | **8.61 s** (8.62 s) | **121 ms / 614 ms / 1.54 s** | **1.92 MP/s** | **1.77 s** (1.78 s) | **133 ms** | **267 ms** | **287 / 861** |
| 80 | FTLC pilot | 22.78 s (22.78 s) | 240 ms / 1.57 s / 4.28 s | 0.73 MP/s | 4.67 s (4.68 s) | 133 ms | 393 ms | 521 / 1,692 |
| 80 | Zerolang `0.20.0` | 8.85 s (8.85 s) | 124 ms / 669 ms / 1.55 s | 1.87 MP/s | 1.79 s (1.80 s) | 134 ms | 266 ms | 304 / 870 |
| 90 | Slimdeer 0.3.1 | 43.88 s (43.89 s) | 807 ms / 2.99 s / 6.42 s | 0.38 MP/s | 6.95 s (6.96 s) | 134 ms | 463 ms | 541 / 1,671 |
| 90 | Blood (`49b19bb`) | 19.98 s (19.99 s) | 353 ms / 1.32 s / 1.37 s | 0.83 MP/s | 3.16 s (3.16 s) | 133 ms | 490 ms | 501 / 1,502 |
| 90 | Blood (`86498b1`) | 8.13 s (8.13 s) | 152 ms / 629 ms / 735 ms | 2.04 MP/s | 1.34 s (1.34 s) | 135 ms | 374 ms | 295 / 877 |
| 90 | **Blood (optimized)** | **7.98 s** (8.00 s) | **149 ms / 605 ms / 736 ms** | **2.07 MP/s** | **1.31 s** (1.31 s) | **133 ms** | **340 ms** | **287 / 872** |
| 90 | FTLC pilot | 21.44 s (21.44 s) | 305 ms / 1.60 s / 1.94 s | 0.77 MP/s | 3.15 s (3.15 s) | 133 ms | 346 ms | 521 / 1,697 |
| 90 | Zerolang `0.20.0` | 8.23 s (8.23 s) | 152 ms / 660 ms / 739 ms | 2.01 MP/s | 1.33 s (1.33 s) | 134 ms | 373 ms | 303 / 882 |
| 100 | Slimdeer 0.3.1 | 35.63 s (35.65 s) | 439 ms / 2.30 s / 5.69 s | 0.46 MP/s | 6.17 s (6.18 s) | 131 ms | 460 ms | 542 / 1,727 |
| 100 | Blood (`49b19bb`) | 14.18 s (14.19 s) | 196 ms / 1.47 s / 3.26 s | 1.17 MP/s | 3.58 s (3.59 s) | 134 ms | 420 ms | 504 / 1,593 |
| 100 | Blood (`86498b1`) | 7.37 s (7.37 s) | 88 ms / 906 ms / 1.79 s | 2.24 MP/s | 2.04 s (2.05 s) | 132 ms | 347 ms | 310 / 862 |
| 100 | **Blood (optimized)** | **5.87 s** (5.88 s) | **76 ms / 628 ms / 1.42 s** | **2.82 MP/s** | **1.65 s** (1.65 s) | **132 ms** | **319 ms** | **305 / 838** |
| 100 | FTLC pilot | 11.01 s (11.01 s) | 145 ms / 1.02 s / 2.40 s | 1.50 MP/s | 2.69 s (2.70 s) | 131 ms | 344 ms | 517 / 1,653 |
| 100 | Zerolang `0.20.0` | 7.49 s (7.49 s) | 88 ms / 948 ms / 1.80 s | 2.21 MP/s | 2.03 s (2.04 s) | 133 ms | 346 ms | 318 / 855 |

| Target | Engines (Slimdeer / `49b19bb` / `86498b1` / **Blood** / FTLC / Zerolang) | Usable | Misses | Failures | Median SSIM2 | Output bytes (Blood) | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | All 6 | 35 / 35 / 35 / **35** / 35 / 35 | 0 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 90.03 / 90.15 / 90.15 / **90.15** / 90.32 / 90.15 | 592,991 | 1,057,086 / 1,040,529 / 1,040,171 / **1,040,171** / 990,637 / 1,040,171 | 1,022,841 / 1,006,598 / 1,006,240 / **1,006,240** / 953,178 / 1,006,240 | 25 / 25 / 25 / **25** / 23 / 25 |
| 70 | All 6 | 35 / 35 / 35 / **35** / 35 / 35 | 0 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 71.27 / 74.16 / 74.16 / **74.16** / 72.38 / 74.16 | 436,146 | 1,224,194 / 1,197,095 / 1,197,016 / **1,197,016** / 1,219,098 / 1,197,016 | 1,218,846 / 1,191,957 / 1,191,878 / **1,191,878** / 1,213,826 / 1,191,878 | 34 / 34 / 34 / **34** / 34 / 34 |
| 80 | All 6 | 35 / 35 / 35 / **35** / 35 / 35 | 0 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 81.26 / 81.47 / 81.47 / **81.47** / 81.40 / 81.47 | 540,793 | 1,112,213 / 1,092,900 / 1,092,369 / **1,092,369** / 1,084,901 / 1,092,369 | 1,079,942 / 1,060,772 / 1,060,241 / **1,060,241** / 1,052,633 / 1,060,241 | 24 / 24 / 24 / **24** / 24 / 24 |
| 90 | All 6 | 23 / 24 / 24 / **24** / 24 / 24 | 1 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 90.33 / 90.37 / 90.45 / **90.45** / 91.48 / 90.45 | 715,848 | 773,601 / 917,851 / 917,314 / **917,314** / 871,292 / 917,314 | 766,878 / 911,395 / 911,395 / **911,395** / 861,308 / 911,395 | 20 / 21 / 21 / **21** / 19 / 21 |
| 100 | All 6 | 8 / 21 / 21 / **21** / 8 / 21 | 14 / 1 / 1 / **1** / 14 / 1 | 0 / 0 / 0 / **0** / 0 / 0 | 100.00 / 100.00 / 100.00 / **100.00** / 100.00 / 100.00 | 1,219,250 | 115,965 / 412,059 / 412,059 / **412,059** / 115,965 / 412,059 | 111,999 / 392,699 / 392,699 / **392,699** / 111,999 / 392,699 | 6 / 18 / 18 / **18** / 6 / 18 |

### Large app

[1,000 components, 37 images, 20,301,112 bytes, 69.54 MP](production-large.json). Adds two camera originals (`bumble-bee-salvia.jpg`, 16 MP; `grand-teton-winter.jpg`, 24 MP) to the medium corpus. Oxlint alone took 67.4 ms.

| Target | Engine | Standalone (max) | Image p50 / p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 221.76 s (225.29 s) | 3.07 s / 48.73 s / 75.77 s | 0.31 MP/s | 119.97 s (122.69 s) | 199 ms | 981 ms | 1,945 / 3,693 |
| Auto | Blood (`49b19bb`) | 82.89 s (86.77 s) | 815 ms / 20.12 s / 26.26 s | 0.84 MP/s | 27.85 s (28.52 s) | 200 ms | 453 ms | 1,615 / 3,066 |
| Auto | Blood (`86498b1`) | 37.58 s (38.89 s) | 329 ms / 7.47 s / 9.98 s | 1.85 MP/s | 10.73 s (10.84 s) | 198 ms | 349 ms | 1,107 / 1,990 |
| Auto | **Blood (optimized)** | **36.28 s** (37.15 s) | **268 ms / 7.28 s / 9.75 s** | **1.92 MP/s** | **10.53 s** (10.64 s) | **202 ms** | **343 ms** | **1,108 / 1,991** |
| Auto | FTLC pilot | 79.97 s (81.43 s) | 893 ms / 15.65 s / 24.93 s | 0.87 MP/s | 53.19 s (54.49 s) | 199 ms | 429 ms | 1,635 / 3,096 |
| Auto | Zerolang `0.20.0` | 37.42 s (38.57 s) | 303 ms / 7.49 s / 10.01 s | 1.86 MP/s | 10.73 s (10.83 s) | 200 ms | 344 ms | 1,134 / 1,990 |
| 70 | Slimdeer 0.3.1 | 178.58 s (182.72 s) | 3.18 s / 36.90 s / 39.60 s | 0.39 MP/s | 47.01 s (47.72 s) | 201 ms | 1,174 ms | 1,946 / 3,637 |
| 70 | Blood (`49b19bb`) | 86.92 s (89.48 s) | 1.08 s / 20.15 s / 26.25 s | 0.80 MP/s | 27.89 s (28.43 s) | 201 ms | 422 ms | 1,616 / 3,061 |
| 70 | Blood (`86498b1`) | 39.05 s (40.54 s) | 474 ms / 7.48 s / 9.99 s | 1.78 MP/s | 10.74 s (10.89 s) | 200 ms | 332 ms | 1,110 / 1,990 |
| 70 | **Blood (optimized)** | **37.65 s** (38.95 s) | **397 ms / 7.29 s / 9.75 s** | **1.85 MP/s** | **10.54 s** (10.77 s) | **200 ms** | **324 ms** | **1,107 / 1,990** |
| 70 | FTLC pilot | 88.70 s (90.74 s) | 1.15 s / 19.65 s / 25.84 s | 0.78 MP/s | 27.52 s (27.99 s) | 199 ms | 474 ms | 1,637 / 3,060 |
| 70 | Zerolang `0.20.0` | 38.86 s (39.81 s) | 440 ms / 7.49 s / 10.00 s | 1.79 MP/s | 10.79 s (10.81 s) | 201 ms | 323 ms | 1,135 / 1,991 |
| 80 | Slimdeer 0.3.1 | 232.89 s (241.64 s) | 3.32 s / 50.66 s / 61.60 s | 0.30 MP/s | 66.06 s (66.75 s) | 207 ms | 1,103 ms | 1,947 / 3,643 |
| 80 | Blood (`49b19bb`) | 68.56 s (70.95 s) | 973 ms / 14.09 s / 16.76 s | 1.01 MP/s | 19.40 s (19.92 s) | 199 ms | 419 ms | 1,619 / 3,064 |
| 80 | Blood (`86498b1`) | 36.45 s (37.19 s) | 421 ms / 6.61 s / 8.97 s | 1.91 MP/s | 10.03 s (10.20 s) | 199 ms | 330 ms | 1,132 / 1,990 |
| 80 | **Blood (optimized)** | **35.04 s** (35.80 s) | **356 ms / 6.46 s / 8.77 s** | **1.98 MP/s** | **9.82 s** (10.05 s) | **198 ms** | **324 ms** | **1,134 / 1,991** |
| 80 | FTLC pilot | 68.40 s (71.80 s) | 1.04 s / 13.92 s / 16.39 s | 1.02 MP/s | 18.63 s (19.06 s) | 203 ms | 498 ms | 1,636 / 3,069 |
| 80 | Zerolang `0.20.0` | 36.36 s (37.25 s) | 399 ms / 6.63 s / 9.00 s | 1.91 MP/s | 10.01 s (10.12 s) | 199 ms | 326 ms | 1,158 / 1,994 |
| 90 | Slimdeer 0.3.1 | 207.40 s (207.78 s) | 1.87 s / 48.96 s / 71.13 s | 0.34 MP/s | 72.45 s (73.47 s) | 195 ms | 543 ms | 1,953 / 3,572 |
| 90 | Blood (`49b19bb`) | 92.03 s (92.17 s) | 885 ms / 25.16 s / 25.30 s | 0.76 MP/s | 29.64 s (30.17 s) | 197 ms | 587 ms | 1,634 / 3,103 |
| 90 | Blood (`86498b1`) | 51.24 s (51.79 s) | 524 ms / 10.28 s / 13.65 s | 1.36 MP/s | 14.53 s (14.59 s) | 197 ms | 451 ms | 1,128 / 2,055 |
| 90 | **Blood (optimized)** | **47.08 s** (47.16 s) | **332 ms / 10.23 s / 13.48 s** | **1.48 MP/s** | **14.32 s** (14.42 s) | **200 ms** | **417 ms** | **1,126 / 2,060** |
| 90 | FTLC pilot | 78.98 s (79.50 s) | 679 ms / 25.08 s / 25.16 s | 0.88 MP/s | 26.51 s (26.66 s) | 196 ms | 439 ms | 1,651 / 3,106 |
| 90 | Zerolang `0.20.0` | 51.63 s (52.00 s) | 478 ms / 10.39 s / 13.80 s | 1.35 MP/s | 14.52 s (14.61 s) | 200 ms | 440 ms | 1,152 / 2,055 |
| 100 | Slimdeer 0.3.1 | 146.90 s (147.56 s) | 1.86 s / 29.13 s / 47.06 s | 0.47 MP/s | 49.41 s (49.53 s) | 200 ms | 562 ms | 1,887 / 3,546 |
| 100 | Blood (`49b19bb`) | 49.77 s (50.56 s) | 901 ms / 6.38 s / 10.20 s | 1.40 MP/s | 11.28 s (11.30 s) | 203 ms | 492 ms | 1,652 / 3,198 |
| 100 | Blood (`86498b1`) | 31.99 s (32.22 s) | 520 ms / 5.01 s / 6.97 s | 2.17 MP/s | 8.08 s (8.19 s) | 202 ms | 418 ms | 1,031 / 1,946 |
| 100 | **Blood (optimized)** | **27.96 s** (28.06 s) | **331 ms / 5.03 s / 7.12 s** | **2.49 MP/s** | **7.42 s** (7.47 s) | **198 ms** | **371 ms** | **1,025 / 1,948** |
| 100 | FTLC pilot | 41.91 s (42.31 s) | 679 ms / 6.31 s / 10.14 s | 1.66 MP/s | 10.98 s (10.98 s) | 195 ms | 433 ms | 1,666 / 3,194 |
| 100 | Zerolang `0.20.0` | 32.14 s (32.42 s) | 478 ms / 5.05 s / 6.98 s | 2.16 MP/s | 8.14 s (8.17 s) | 205 ms | 407 ms | 1,049 / 1,942 |

| Target | Engines (Slimdeer / `49b19bb` / `86498b1` / **Blood** / FTLC / Zerolang) | Usable | Misses | Failures | Median SSIM2 | Output bytes (Blood) | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | All 6 | 37 / 37 / 37 / **37** / 37 / 37 | 0 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 85.91 / 84.37 / 84.37 / **84.37** / 86.26 / 84.37 | 5,713,306 | 14,942,418 / 14,589,983 / 14,587,806 / **14,587,806** / 14,905,052 / 14,587,806 | 14,565,311 / 14,587,544 / 14,585,367 / **14,585,367** / 14,527,943 / 14,585,367 | 162 / 162 / 162 / **162** / 162 / 162 |
| 70 | All 6 | 37 / 37 / 37 / **37** / 37 / 37 | 0 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 70.76 / 70.85 / 70.85 / **70.85** / 70.81 / 70.85 | 5,159,531 | 15,210,091 / 15,144,582 / 15,141,581 / **15,141,581** / 15,143,272 / 15,141,581 | 15,207,656 / 15,142,147 / 15,139,146 / **15,139,146** / 15,140,837 / 15,139,146 | 162 / 162 / 162 / **162** / 162 / 162 |
| 80 | All 6 | 36 / 37 / 37 / **37** / 36 / 37 | 1 / 0 / 0 / **0** / 1 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 80.60 / 80.47 / 80.51 / **80.51** / 80.41 / 80.51 | 7,787,099 | 12,543,385 / 12,525,971 / 12,514,013 / **12,514,013** / 12,523,415 / 12,514,013 | 12,541,012 / 12,513,285 / 12,501,327 / **12,501,327** / 12,521,042 / 12,501,327 | 160 / 160 / 160 / **160** / 160 / 160 |
| 90 | All 6 | 11 / 32 / 32 / **32** / 7 / 32 | 21 / 0 / 0 / **0** / 25 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 90.10 / 100.00 / 100.00 / **100.00** / 90.15 / 100.00 | 17,639,727 | 2,169,381 / 2,661,385 / 2,661,385 / **2,661,385** / 2,086,608 / 2,661,385 | 1,977,096 / 2,250,942 / 2,250,942 / **2,250,942** / 1,894,658 / 2,250,942 | 16 / 120 / 120 / **120** / 10 / 120 |
| 100 | All 6 | 0 / 29 / 29 / **29** / 0 / 29 | 30 / 1 / 1 / **1** / 30 / 1 | 0 / 0 / 0 / **0** / 0 / 0 | — / 100.00 / 100.00 / **100.00** / — / 100.00 | 19,193,092 | 0 / 640,522 / 640,522 / **640,522** / 0 / 640,522 | 0 / 410,507 / 410,507 / **410,507** / 0 / 410,507 | 0 / 112 / 112 / **112** / 0 / 112 |

All 35 shared files between `medium` and `large` produced byte-identical outputs across both workloads (`report.js` cross-run determinism verified). On `grand-teton-winter.jpg` (24 MP) at automatic quality, worst-image latency drops from `75.77 s` (Slimdeer), `26.26 s` (`49b19bb`) and `9.98 s` (`86498b1`) down to **`9.75 s`**, cutting cold Oxlint wall time on the 1,000-component app to **`10.53 s`** (**11.39×** faster than Slimdeer).

### Extended unseen corpus

[18 components, 18 unseen images, 12,042,197 bytes, 21.90 MP](production-extended.json), generated deterministically offline by [extended.js](extended.js). Covers large photographs (3.84 MP YCbCr JPEG, 2.80 MP truecolor PNG, 2.46 MP Display P3 + EXIF Orientation-6 JPEG), smooth gradients (24-bit sky, RGBA alpha wheel, 16-bit RGB ramp), transparent artwork (frosted glass UI, 32-icon sprite sheet, exact-palette emblem), high-DPI screenshots (dark IDE, light docs, analytics charts), multi-frame APNG animations (8-frame RGBA spinner and 4-frame RGB UI slides with distinct per-frame delays) and difficult edge cases (high-entropy noise, 2048×16 thin banner strip, 1280×960 grayscale JPEG, Adam7 interlaced RGBA PNG with EXIF + draw.io `mxfile` metadata). Oxlint alone took 52.9 ms.

| Target | Engine | Standalone (max) | Image p50 / p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 84.23 s (84.24 s) | 4.12 s / 13.55 s / 13.55 s | 0.26 MP/s | 15.69 s (15.70 s) | 135 ms | 859 ms | 570 / 2,238 |
| Auto | Blood (`49b19bb`) | 31.66 s (31.67 s) | 1.45 s / 6.41 s / 6.41 s | 0.69 MP/s | 6.83 s (6.88 s) | 135 ms | 368 ms | 521 / 1,741 |
| Auto | Blood (`86498b1`) | 17.12 s (17.13 s) | 730 ms / 3.14 s / 3.14 s | 1.28 MP/s | 3.48 s (3.53 s) | 135 ms | 282 ms | 280 / 1,063 |
| Auto | **Blood (optimized)** | **15.63 s** (15.65 s) | **610 ms / 3.05 s / 3.05 s** | **1.40 MP/s** | **3.37 s** (3.38 s) | **134 ms** | **279 ms** | **279 / 1,050** |
| Auto | FTLC pilot | 31.74 s (31.74 s) | 1.47 s / 6.66 s / 6.66 s | 0.69 MP/s | 6.98 s (7.01 s) | 134 ms | 422 ms | 546 / 2,203 |
| Auto | Zerolang `0.20.0` | 16.91 s (16.93 s) | 746 ms / 3.07 s / 3.07 s | 1.30 MP/s | 3.51 s (3.53 s) | 134 ms | 279 ms | 316 / 1,084 |
| 70 | Slimdeer 0.3.1 | 78.12 s (78.19 s) | 3.79 s / 12.71 s / 12.71 s | 0.28 MP/s | 25.09 s (25.12 s) | 10,366 ms\* | 10,336 ms\* | 683 / 2,063 |
| 70 | Blood (`49b19bb`) | 31.97 s (32.01 s) | 1.45 s / 6.30 s / 6.30 s | 0.68 MP/s | 6.72 s (6.72 s) | 134 ms | 340 ms | 525 / 1,742 |
| 70 | Blood (`86498b1`) | 17.36 s (17.37 s) | 730 ms / 3.23 s / 3.23 s | 1.26 MP/s | 3.57 s (3.57 s) | 136 ms | 261 ms | 276 / 1,054 |
| 70 | **Blood (optimized)** | **15.89 s** (15.90 s) | **634 ms / 3.15 s / 3.15 s** | **1.38 MP/s** | **3.46 s** (3.47 s) | **133 ms** | **262 ms** | **280 / 1,044** |
| 70 | FTLC pilot | 29.90 s (29.91 s) | 1.43 s / 6.45 s / 6.45 s | 0.73 MP/s | 6.77 s (6.83 s) | 133 ms | 386 ms | 545 / 2,202 |
| 70 | Zerolang `0.20.0` | 17.17 s (17.19 s) | 747 ms / 3.17 s / 3.17 s | 1.28 MP/s | 3.50 s (3.51 s) | 134 ms | 260 ms | 315 / 1,079 |
| 80 | Slimdeer 0.3.1 | 64.70 s (64.75 s) | 2.98 s / 9.60 s / 9.60 s | 0.34 MP/s | 15.32 s (15.33 s) | 10,359 ms\* | 10,331 ms\* | 691 / 2,064 |
| 80 | Blood (`49b19bb`) | 33.51 s (33.52 s) | 1.33 s / 6.64 s / 6.64 s | 0.65 MP/s | 7.08 s (7.08 s) | 135 ms | 351 ms | 525 / 1,896 |
| 80 | Blood (`86498b1`) | 18.04 s (18.04 s) | 671 ms / 3.18 s / 3.18 s | 1.21 MP/s | 3.51 s (3.53 s) | 134 ms | 269 ms | 281 / 1,080 |
| 80 | **Blood (optimized)** | **16.39 s** (16.39 s) | **554 ms / 3.11 s / 3.11 s** | **1.34 MP/s** | **3.44 s** (3.44 s) | **135 ms** | **265 ms** | **281 / 1,079** |
| 80 | FTLC pilot | 30.08 s (30.08 s) | 1.33 s / 6.84 s / 6.84 s | 0.73 MP/s | 7.11 s (7.14 s) | 135 ms | 394 ms | 545 / 2,203 |
| 80 | Zerolang `0.20.0` | 18.01 s (18.02 s) | 685 ms / 3.16 s / 3.16 s | 1.22 MP/s | 3.46 s (3.48 s) | 135 ms | 268 ms | 316 / 1,099 |
| 90 | Slimdeer 0.3.1 | 65.11 s (65.16 s) | 2.89 s / 9.70 s / 9.70 s | 0.34 MP/s | 15.41 s (15.42 s) | 10,365 ms\* | 10,319 ms\* | 704 / 2,271 |
| 90 | Blood (`49b19bb`) | 40.41 s (40.43 s) | 1.80 s / 6.20 s / 6.20 s | 0.54 MP/s | 6.68 s (6.69 s) | 133 ms | 491 ms | 530 / 1,904 |
| 90 | Blood (`86498b1`) | 24.31 s (24.31 s) | 906 ms / 4.53 s / 4.53 s | 0.90 MP/s | 4.89 s (4.90 s) | 133 ms | 372 ms | 284 / 1,071 |
| 90 | **Blood (optimized)** | **19.88 s** (19.88 s) | **778 ms / 3.11 s / 3.11 s** | **1.10 MP/s** | **3.45 s** (3.46 s) | **134 ms** | **340 ms** | **280 / 1,079** |
| 90 | FTLC pilot | 26.45 s (26.58 s) | 876 ms / 5.96 s / 5.96 s | 0.83 MP/s | 6.39 s (6.40 s) | 134 ms | 343 ms | 548 / 2,192 |
| 90 | Zerolang `0.20.0` | 24.32 s (24.33 s) | 929 ms / 4.49 s / 4.49 s | 0.90 MP/s | 4.87 s (4.88 s) | 135 ms | 374 ms | 316 / 1,095 |
| 100 | Slimdeer 0.3.1 | 56.66 s (56.66 s) | 2.72 s / 9.73 s / 9.73 s | 0.39 MP/s | 15.33 s (15.33 s) | 10,359 ms\* | 10,326 ms\* | 692 / 2,255 |
| 100 | Blood (`49b19bb`) | 29.77 s (29.78 s) | 1.17 s / 6.19 s / 6.19 s | 0.74 MP/s | 6.58 s (6.61 s) | 136 ms | 418 ms | 525 / 1,897 |
| 100 | Blood (`86498b1`) | 19.69 s (19.70 s) | 749 ms / 4.54 s / 4.54 s | 1.11 MP/s | 4.87 s (4.88 s) | 136 ms | 351 ms | 267 / 1,041 |
| 100 | **Blood (optimized)** | **15.07 s** (15.07 s) | **568 ms / 3.11 s / 3.11 s** | **1.45 MP/s** | **3.42 s** (3.43 s) | **133 ms** | **318 ms** | **269 / 1,032** |
| 100 | FTLC pilot | 19.89 s (19.93 s) | 852 ms / 3.89 s / 3.89 s | 1.10 MP/s | 4.25 s (4.25 s) | 133 ms | 341 ms | 547 / 2,001 |
| 100 | Zerolang `0.20.0` | 19.68 s (19.68 s) | 767 ms / 4.52 s / 4.52 s | 1.11 MP/s | 4.83 s (4.84 s) | 133 ms | 346 ms | 301 / 1,060 |

| Target | Engines (Slimdeer / `49b19bb` / `86498b1` / **Blood** / FTLC / Zerolang) | Usable | Misses | Failures | Median SSIM2 | Output bytes (Blood) | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | All 6 | 17 / 18 / 18 / **18** / 18 / 18 | 1 / 0 / 0 / **0** / 0 / 0 | 0 / 0 / 0 / **0** / 0 / 0 | 81.89 / 82.61 / 82.61 / **82.61** / 80.38 / 82.61 | 2,048,755 | 9,056,781 / 9,993,442 / 9,993,442 / **9,993,442** / 10,124,790 / 9,993,442 | 6,686,180 / 9,992,771 / 9,992,771 / **9,992,771** / 6,912,810 / 9,992,771 | 15 / 18 / 18 / **18** / 15 / 18 |
| 70 | All 6 | 14 / 18 / 18 / **18** / 15 / 18 | 3 / 0 / 0 / **0** / 3 / 0 | 1 / 0 / 0 / **0** / 0 / 0 | 70.79 / 71.60 / 71.60 / **71.60** / 71.11 / 71.60 | 1,836,315 | 7,143,480 / 10,206,414 / 10,205,882 / **10,205,882** / 7,189,471 / 10,205,882 | 7,142,948 / 10,205,743 / 10,205,211 / **10,205,211** / 7,188,904 / 10,205,211 | 15 / 18 / 18 / **18** / 15 / 18 |
| 80 | All 6 | 13 / 17 / 17 / **17** / 13 / 17 | 4 / 1 / 1 / **1** / 5 / 1 | 1 / 0 / 0 / **0** / 0 / 0 | 80.49 / 80.98 / 80.98 / **80.98** / 81.23 / 80.98 | 2,191,089 | 6,012,817 / 9,337,976 / 9,337,976 / **9,337,976** / 6,217,562 / 9,337,976 | 6,012,319 / 9,337,340 / 9,337,340 / **9,337,340** / 6,217,064 / 9,337,340 | 14 / 17 / 17 / **17** / 13 / 17 |
| 90 | All 6 | 9 / 17 / 17 / **17** / 6 / 17 | 8 / 1 / 1 / **1** / 12 / 1 | 1 / 0 / 0 / **0** / 0 / 0 | 90.17 / 100.00 / 100.00 / **100.00** / 90.29 / 100.00 | 5,173,591 | 1,049,851 / 6,355,474 / 6,355,474 / **6,355,474** / 767,279 / 6,355,474 | 1,049,595 / 6,354,834 / 6,354,834 / **6,354,834** / 767,125 / 6,354,834 | 10 / 17 / 17 / **17** / 6 / 17 |
| 100 | All 6 | 1 / 14 / 14 / **14** / 1 / 14 | 13 / 1 / 1 / **1** / 14 / 1 | 1 / 0 / 0 / **0** / 0 / 0 | 100.00 / 100.00 / 100.00 / **100.00** / 100.00 / 100.00 | 5,812,736 | 21,698 / 5,716,329 / 5,716,329 / **5,716,329** / 21,698 / 5,716,329 | 21,665 / 5,715,743 / 5,715,743 / **5,715,743** / 21,665 / 5,715,743 | 2 / 14 / 14 / **14** / 1 / 14 |

\* **Upstream Slimdeer 0.3.1 reliability bug**: On `gradient-alpha-1024x1024.png` at targets 70, 80, 90 and 100, Slimdeer 0.3.1 traps with a `panic_bounds_check` inside `<slimdeer::color::Nearest>::find` (`failures: 1`). Because worker failures expire per run so transient OOMs can recover, every cached and incremental Oxlint run on Slimdeer stalls for ~10.4 s retrying and crashing on that image. Blood falls back cleanly to lossless PNG (1,013,766 B → 261,351 B, -74.2%, score 100.0) with 0 failures and 133–135 ms cached lints.

### WebP, APNG and AVIF (`49b19bb` vs. `86498b1` vs. optimized Blood, target 80, median of 3 rounds)

| Format | Workload | Blood `49b19bb` | Blood `86498b1` | Blood (optimized) | vs. `86498b1` / `49b19bb` | Parity vs. `86498b1` |
| --- | --- | ---: | ---: | ---: | ---: | --- |
| WebP | 6 images (`photo.jpg`, `hero.png`, `diagram.png`, `crystal-ball.png`, `artwork-glass-ui-1024x1024.png`, `photo-p3-exif-1920x1280.jpg`) | 16,927 ms | 11,906 ms | **11,776 ms** | **-1.1%** / **-30.4%** | **6/6** byte-identical |
| APNG | 2 animations (`anim-spinner-256x256x8.png`, `anim-slides-640x360x4.png`) | 2,516 ms | 1,020 ms | **1,007 ms** | **-1.3%** / **-60.0%** | **2/2** byte-identical |
| AVIF | 3 images (`photo.jpg`, `crystal-ball.png`, `diagram.png`) | 90,252 ms | 85,746 ms | **85,528 ms** | **-0.3%** / **-5.2%** | **3/3** byte-identical |

### Large-PNG bounded strip memory (`86498b1` resident vs. optimized bounded strips, target 80)

For indexed PNGs and APNGs exceeding `2,097,152` pixels (`width <= 1,048,576`), Blood streams pixels and indices in row-aligned 1 Mi-pixel strips through bounds-checked callbacks, keeping `blood.wasm` linear memory flat regardless of image resolution:

| Image | `blood.wasm` memory (`86498b1` resident) | `blood.wasm` memory (optimized strips) | Memory change | Time (`86498b1` → optimized) | Output parity |
| --- | ---: | ---: | ---: | ---: | --- |
| `photo-macro-2000x1400.png` (2.8 MP) | 15.5 MiB | **7.2 MiB** | **-53.6%** | 3,287 ms → **3,213 ms** (-2.3%) | Byte-identical |
| Synthetic 3200×2500 gradient (8.0 MP) | 40.8 MiB | **7.6 MiB** | **-81.3%** | 11,286 ms → **6,658 ms** (-41.0%) | Byte-identical |
| Synthetic 4000×4000 gradient (16.0 MP) | 78.9 MiB | **7.7 MiB** | **-90.3%** | 20,820 ms → **11,680 ms** (-43.9%) | Byte-identical |

### Runtime size

The optimized production pair is **4,945,643 bytes** before npm compression (`51,255 B` `blood.wasm` + `4,894,388 B` `codecs.wasm`), still smaller than the FTLC pilot pair (`4,963,584 B`) and **372,876 bytes smaller** than Slimdeer 0.3.1 (`5,318,519 B`).

## Accepted and rejected optimizations

Every optimization below was profiled first, implemented independently, checked for WASM codegen (`llvm-objdump -d`) and exact output parity against `86498b1`, and kept only when measurements justified it.

### Accepted optimizations (on top of `86498b1`)

1. **Cauchy–Schwarz luminance-pruned SIMD128 4-color nearest-color search ([palette.blood](../../scripts/engine/blood/palette.blood))**:
   - Adapted Zerolang's 4-color parallel signed dot-product distance evaluation (`std.simd.i16x8.madd` → `i32x4.dot_i16x8_s`) with precomputed weighted palette coefficients (`-32r, -80g`, `-16b, -64a`) and packed `(sq << 8) | orig_idx` norms for exact lowest-index tie-breaking.
   - Combined it with Blood's sorted luminance ordering (`L = 2r + 5g + b`), a 256-entry bucket jump table (`bucket[L >> 3]`), per-chunk `[min_l, max_l]` bounds, Voronoi `alone` safety radii, and provably exact Cauchy–Schwarz chunk pruning (`(gap_L)^2 > 8 * best_d`, valid for both opaque and translucent RGBA since `(2dr + 5dg + db)^2 <= 8 * (2dr^2 + 5dg^2 + db^2) <= 8 * D`).
   - Verified via `llvm-objdump -d engine/blood.wasm`: **36** `i32x4.dot_i16x8_s`, **34** `i32x4.min_s`, **20** `i32x4.max_s`, **75** `i32x4.add`, **32** `i32x4.mul`, **4** `i32x4.bitmask`, and zero relaxed-SIMD instructions.
   - **Measured impact**: Cut `bloodSelf` by **-42.2%** across all 45 benchmark PNGs, **-50.5%** on Kodak photographic PNGs, and **-65.3%** on synthetic high-entropy `edge-noise`, pushing Kodak PNGs **-17.8% to -33.6%** ahead of `86498b1` and **-8.6% to -30.7%** ahead of Zerolang.
2. **Remapping overhaul: single rolling SIMD error row, 131K hoisted cache & flat-dithered run fast path ([remap.blood](../../scripts/engine/blood/remap.blood))**:
   - Replaced two full-width error rows with a single rolling `width + 1` `simd<i32, 4>` row (with a zero sentinel at slot 0), branchless signed-shift rounding `(prod + ((prod >> 31) & 255)) >> 8`, and specialized opaque single-frame row loops (row 0 / interior / last).
   - Expanded the reusable stamp-tagged remap cache to 131,072 `u64` entries (1 MiB, reusing freed `opaque_slots` memory with zero extra WASM pages), packing `(stamp:4 << 60) | (dist:20 << 40) | (index:8 << 32) | key:32` and hoisting the cache across all three dither strengths sharing the same palette.
   - Added a SIMD zero-error run check (`!std.simd.boolx4.any(above != v0)`) for flat dithered regions and an `a == 255` fast path in `histogram()`.
   - **Measured impact**: Cut `bloodSelf` down to **1.4%–7.1%** of total standalone runtime across all workloads (`-33% to -44%` remap time on flat diagrams/screenshots at target 90).
3. **Lossless-first `MISS` fallback ([search.blood](../../scripts/engine/blood/search.blood))**:
   - On a palette `MISS`, runs `sd_optimize(1)` (lossless original) first and skips `sd_optimize(0)` (optimizing the missed lossy candidate) whenever lossless already shrinks below the original file size.
   - **Measured impact**: 100% byte-identical; delivered **-15.8% to -23.5%** standalone and **-14.7% to -29.8%** cold Oxlint speedups across targets `90` and `100` where lossless wins.
4. **Bounded strip streaming for large PNGs & APNGs ([palette.blood](../../scripts/engine/blood/palette.blood), [remap.blood](../../scripts/engine/blood/remap.blood), [search.blood](../../scripts/engine/blood/search.blood), [blood.js](../../src/blood.js), [manifest.js](../../scripts/engine/manifest.js))**:
   - Images at or below `2,097,152` pixels stay resident with zero callback overhead. Larger PNGs/APNGs (`width <= 1,048,576`) stream row-aligned 1 Mi-pixel strips through three bounds-checked host callbacks (`sd_load_pixels`, `sd_load_indices`, `sd_store_indices`) with a prepended sentinel row for exact Floyd–Steinberg and cross-frame reuse parity.
   - **Measured impact**: Capped `blood.wasm` linear memory at **7.2–7.7 MiB** (-53.6% to -90.3% on 2.8–16 MP PNGs) while preserving 0/134 byte mismatches across resident vs. forced-strip vs. default-strip modes.
5. **Bit-exact 4-row interleaved horizontal Gaussian blur & SSIMULACRA2 micro-optimizations ([ssim_stream.rs](../../scripts/engine/codecs/ssim_stream.rs), [codecs.rs](../../scripts/engine/codecs/codecs.rs))**:
   - Added 4-row interleaved `horiz_blur_4rows_exact<HAS_B, WRITE_FOURTH>` keeping the exact 4-wide polynomial expansion and FP rounding order of `fast-ssim2` (0 ULP drift, 2× instruction-level parallelism).
   - Reduced register pressure in `lin_row_to_xyb` by reloading `i - 4` from L1 instead of keeping 6 `v128` vectors live across `cube_root_3ch_v128`.
   - Const-specialized `accumulate_maps_row` and `accumulate_maps_row_cached` for all six hot Scale 0/1 masks (`4, 12, 34, 43, 46, 47`), eliminated `Vec` zero-memset in `ChannelRefCache` via `Vec::with_capacity` + SIMD `record_row`, added unchecked direct `SideLut::fill_row` loops, cached `pixels_has_alpha` at decode time, and skipped redundant `indices.iter().any(|&i| i >= 256)` validation when `colors == 256`.
   - **Measured impact**: **-1.5% to -2.6%** faster JPEG scoring (cutting `large` 16–24 MP camera JPEGs directly) and additional **-2% to -3%** across PNG, WebP and APNG scoring with 0.000 max SSIM2 delta.

### Rejected optimizations (tested and discarded with evidence)

1. **8-byte `Point` struct & residual `u32` histogram (`exp2`)**: Regressed screenshot workloads by `+2 ms` with no measurable photo speedup; discarded.
2. **48-byte interleaved `Chunk` struct + 4× loop unroll + split `remap` functions (`exp3c`)**: Increased code size and I-cache pressure, regressing total PNG time by `+22 ms` vs. the unsplit layout; discarded.
3. **Embedding `i64` `Moments` inside `Region` + partition-fused subtraction (`exp6`)**: Bloated `Region` from 40 B to 112 B, hurting cache density and regressing `kodak-23-parrots` by `+18.2 ms` (`428.5 → 446.7 ms`); discarded.
4. **Branch-guarded chunk minimum update (`boolx4.any(rv < best_v)`) & split `lum < mid` loops in `nearest_simd_pruned` (`exp8`)**: Branch mispredictions and code bloat slowed Kodak PNGs (`2,455.3 → 2,478.8 ms`) and `edge-noise` (`282.5 → 295.3 ms`); discarded.
5. **Non-bit-exact floating-point shortcuts in `ssim_stream.rs` (`codecs-c1`, `c2`, `c4`, `c5`)**: Pure `f64x2` Gaussian without `f32` step rounding shifted scores up to `1.75` SSIM2 points; `f32x4` `lin_row_to_xyb` / `cube_root` NR0..2 shifted scores by `0.01–0.22` (exhaustive check across all 67,627,147 floats in `[0.003793, 1.0038]` confirmed 895,703 ULP diffs); 1-step `horiz_blur_4rows_v128` drifted `0.01–0.37` due to unit-circle poles (`|z| = 1`) in Charalampidis's recursive filter. All rejected to preserve 0.000 SSIM2 and byte parity.
6. **Zero-copy `std::mem::swap` for `even_lin1`/`even_lin2` in `Workspace::push_scale_row`**: Broke enlarged small-image scoring (`heart.png @ 80`: `80.310 → 81.333`) because `score_pass` skips `fill_row` when `sy == last_sy` and reuses `ws.lin[0]` from the previous row. Reverted to `copy_from_slice` (exact `80.310`).
7. **Persistent `candidate_samples` buffer in `Session` (`codecs-c1`)**: Added `+57 MiB` peak WASM memory on 24 MP `grand-teton-winter.jpg` (`15,729 → 16,652` pages); discarded.
8. **Compact `f32` `VertBlur::state` (`codecs-c3`), 3-subpass `horiz_blur` (`codecs-c7`), and branchy zero-div early-out in `accumulate_maps_row_cached` (`codecs-c8`)**: Each regressed throughput (`+0.7%` on JPEG for `c3`, `-4.1%` vs. `-4.2%` for `c7`, `-3.5%` vs. `-4.2%` for `c8` due to branch mispredictions and row-compare overhead); discarded.
9. **WASM Relaxed SIMD**: Non-deterministic across CPU architectures; rejected by design.

### Prior foundational optimizations (`49b19bb` → `86498b1`, retained)

- Cascaded row-streaming WASM SIMD128 SSIMULACRA2 with sparse per-pixel reference caching (`~32 B/px` opaque / `~64 B/px` alpha, capped at 800 MiB static / 160 MiB APNG with ~14 MiB streaming fallback), duplicate-row copy skipping and zero-weight `(channel, scale)` skipping.
- Fast single-pass `oxipng::RawImage` (`NONE` + `libdeflater` level 4) candidate PNG probes and direct final `oxipng -o 2` from saved `(palette, indices)`.
- Zero-copy `zune-jpeg` decoding, fast baseline-to-progressive mozjpeg search, Illinois-damped regula falsi rate search, zero-copy indexed WebP scoring, AVIF `(setting, color_q, alpha_q)` deduplication, and pixel-weighted LPT worker scheduling ([batch.js](../../src/batch.js)).

## Independent verification

- `node scripts/check-engine.js`: verifies source digests, WASM binaries, 11 Blood imports, exports and cache identity `d061dc67b70a5a43`.
- `npm test`: **760/760 passing** (4 Windows-only PowerShell skips), including all 17 pinned byte/score fixtures in [engine-output.test.js](../../test/engine-output.test.js), plus new differential, randomized palette/tie-breaking, stamp wrap-around, lossless-first `MISS`, and bounded-strip memory/parity tests in [blood-opt.test.js](../../test/blood-opt.test.js).
- `npm run lint`: 0 warnings and 0 errors across 137 files.
- `npm run test:engines`: 9/9 passing across pilot and production staging.
- `npm run check:codecs` & `node bench/engines/verify-ffmpeg.js`: independently decoded **238 compressed outputs** across `extended`, `medium`, `trials`, WebP and AVIF with external FFmpeg 9.1 (`-v error -xerror`), verifying 45/45 lossless bit-exact pixel equality, 10/10 APNG multi-frame delay integrity and 11/11 ICC/EXIF/diagram metadata checks.
- `npm run check:package`: verified isolated npm tarball installation, typed API, CLI, Oxlint, ESLint and wrapper package.

## Remaining limitations

- **Final `oxipng -o 2`, `mozjpeg` and `libaom` encode bounds**: With `bloodSelf` now down to 1.4%–7.1% of runtime (`host_copy` ~0.0%), ~85%–95% of remaining wall time sits inside final `oxipng -o 2` DEFLATE/filter search, `mozjpeg` trellis/entropy encoding, bit-exact Charalampidis Gaussian blur, and `libaom` AVIF encoding.
- **Single-threaded WASM per worker**: Workers run portable single-threaded `wasm32-unknown-unknown` + `simd128` without WASM threads or Relaxed SIMD. Multi-image batches parallelize across up to 8 workers, while a single 24 MP camera photo still executes on one core (~9.75 s).
- **Large-image reference cache bound**: Images exceeding the 800 MiB sparse reference cache cap (~25 MP opaque / ~12.5 MP alpha) automatically fall back to pure ~14 MiB streaming, trading reference recomputation time for bounded memory.

## Reproduce

```sh
npm ci
node scripts/check-engine.js
node bench/engines/verify-ffmpeg.js

# 6-way benchmark (Slimdeer 0.3.1, Blood 49b19bb, Blood 86498b1, optimized Blood, FTLC pilot, optional Zerolang)
npm run bench:engines -- --baseline 49b19bb,86498b1 --size medium --target all --runs 3 --json /tmp/medium.json
npm run bench:engines -- --baseline 49b19bb,86498b1 --size trials --target all --runs 3 --json /tmp/trials.json
npm run bench:engines -- --baseline 49b19bb,86498b1 --size large --target all --runs 3 --json /tmp/large.json
npm run bench:engines -- --baseline 49b19bb,86498b1 --size extended --target all --runs 3 --json /tmp/extended.json
npm run report:engines -- /tmp/medium.json /tmp/trials.json /tmp/large.json /tmp/extended.json
```

Pass `--zero /path/to/bench/zerolang` to include the experimental Zerolang engine when available locally. Use `--jobs` to set the worker limit and `--resume` to continue an interrupted checkpoint. Run one benchmark at a time on an idle machine with sleep disabled (`caffeinate -i` on macOS).

## Method

- The [generated apps](../app.js) include reused assets, unreferenced files and icons too small to measure. Medium covers 29 PNGs and six JPEGs from [images.json](../images.json). Large adds two camera originals of 16 and 24 megapixels. [trials.js](trials.js) imports 22 PNGs and 14 JPEGs from Docusaurus, Starlight and Vue ([trial-images.json](../trial-images.json)). [extended.js](extended.js) generates 18 deterministic unseen images offline covering large photos, 8/16-bit gradients, transparent artwork, screenshots, APNG animations and edge cases.
- The [runner](compare.js) rotates engine order each round. Each sample starts a fresh Node process with one initialized engine and a clean project cache. [Standalone time](standalone.js) sums synchronous calls after warming up on one PNG and one JPEG; module compilation, input loading, independent verification and cache work stay outside the timer.
- **Cold lint** times the full Oxlint CLI with an empty cache (worker startup, WASM compilation, compression and previews). **Cached** is a second full run. **Changed** replaces one PNG and lints again. Every cache entry and preview hash is verified against standalone outputs.
- **Perceptual quality** is SSIMULACRA2 measured in a [separate codec instance](verify.js) after timing. All lossy Blood, Zerolang and FTLC scores must agree to three decimals (`<= 0.00051`) and strictly clear explicit targets; Slimdeer 0.3.1 is granted its built-in 0.5-point PNG hit tolerance. Repeated rounds must emit byte-identical outputs and scores.
- **Peak memory** is process max RSS: standalone from `process.resourceUsage().maxRSS`, cold lint (including all workers) from `/usr/bin/time`.
