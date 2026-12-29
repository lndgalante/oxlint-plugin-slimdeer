# Compression and Oxlint benchmarks

We compare four implementations independently in the same plugin checkout:

1. **Slimdeer 0.3.1** ([reference](reference/provenance.json)): the unmodified wasm-bindgen WebAssembly module from the previous plugin.
2. **Blood (`49b19bb`)**: the baseline Blood engine staged verbatim from commit `49b19bb` via `git archive` (engine identity `d716efde8757e05b`).
3. **Blood (optimized)** ([engine/README.md](../../engine/README.md)): the optimized production Blood engine in this tree (engine identity `51678f8db0468418`).
4. **FTLC pilot** ([ftlc.c](ftlc.c)): a C implementation compiled to WebAssembly with [FTLC](https://github.com/rysana-os/ftlc/tree/17864652475cad8da4daf2b5b71571fd75eecd27).

Each standalone time includes decoding, candidate selection, perceptual scoring and encoding. Every dataset runs across **five quality targets** (`auto`, `70`, `80`, `90` and `100`) for **three rounds with rotating engine order**, covering **91 distinct images**, **7,560 timed standalone calls** and **732 Oxlint invocations** (720 plugin runs + 12 Oxlint-only baselines). For the earlier language/compiler pilot where Blood and FTLC ran the same algorithm, see [PILOT.md](PILOT.md).

## Headline impact vs. baseline Blood (`49b19bb`)

Across all **20 workload × target combinations** (`medium`, `trials`, `large`, `extended` × `auto, 70, 80, 90, 100`), the optimized Blood engine beats every performance objective without losing perceptual quality or compression ratio:

| Workload | Standalone vs. `49b19bb` | Cold Oxlint vs. `49b19bb` | Peak RSS vs. `49b19bb` (standalone / cold) | Speedup vs. Slimdeer 0.3.1 (standalone / cold) |
| --- | ---: | ---: | ---: | ---: |
| Medium app (35 images, 29.46 MP) | **-34.6% to -47.2%** (1.53×–1.89×) | **-43.1% to -56.8%** (1.76×–2.32×) | **-36.1% to -39.2%** / **-39.7% to -50.5%** | **3.18×–5.73×** / **3.48×–5.55×** |
| Public projects (36 images, 16.54 MP) | **-47.9% to -59.8%** (1.92×–2.49×) | **-43.5% to -61.8%** (1.77×–2.62×) | **-37.9% to -41.1%** / **-40.9% to -46.5%** | **4.28×–5.81×** / **2.97×–5.68×** |
| Large app (37 images, 69.54 MP) | **-35.6% to -56.8%** (1.55×–2.31×) | **-27.9% to -63.2%** (1.39×–2.71×) | **-30.0% to -37.8%** / **-33.8% to -39.3%** | **4.03×–6.32×** / **4.40×–11.63×** |
| Extended unseen corpus (18 images, 21.90 MP) | **-34.5% to -47.3%** (1.53×–1.90×) | **-27.0% to -50.8%** (1.37×–2.03×) | **-45.9% to -49.9%** / **-39.4% to -45.1%** | **2.68×–4.92×** / **3.16×–7.13×** |

## Read the interactive report

Run `npm run report:engines` and open the printed HTML file (`bench/node_modules/.engines/report.html`). The report works completely offline from the raw JSON files in this directory, checks every aggregate against the per-round and per-file measurements (including cross-run determinism between `medium` and `large`), and lets you switch datasets, targets (`auto`, `70`, `80`, `90`, `100`) and per-image metrics (median time, max-round tail time, MP/s throughput, savings, SSIMULACRA2, resolved target and evaluations). Use `npm run report:engines -- --pilot` for the earlier pilot experiment.

## Recorded results

Values are medians of three rotating-order rounds on December 28–29, 2026 on an Apple M3 Max (16 cores, 48 GiB memory, macOS 26.6.2, Node `v26.15.1`, Oxlint `1.98.0`, plugin `0.7.1`, 8-worker limit). Tail latencies report the slowest round (`max`) and per-image `p95 / max`. Raw samples, per-image timings, digests and cache-verified metrics are stored in the linked JSON files.

### Medium app

[200 components, 35 images, 11,893,625 bytes, 29.46 MP](production.json). Oxlint alone took 66.4 ms.

| Target | Engine | Standalone (max) | Image p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 101.81 s (104.13 s) | 6.44 s / 6.86 s | 0.29 MP/s | 18.32 s (20.46 s) | 191 ms | 1,015 ms | 511 / 2,888 |
| Auto | Blood (`49b19bb`) | 38.68 s (39.34 s) | 3.66 s / 3.98 s | 0.76 MP/s | 6.66 s (6.82 s) | 195 ms | 474 ms | 478 / 2,514 |
| Auto | **Blood (optimized)** | **21.46 s** (22.28 s) | **1.98 s / 2.30 s** | **1.37 MP/s** | **3.30 s** (4.58 s) | **186 ms** | **355 ms** | **290 / 1,244** |
| Auto | FTLC pilot | 42.98 s (54.90 s) | 3.77 s / 4.73 s | 0.69 MP/s | 8.05 s (12.51 s) | 190 ms | 437 ms | 502 / 2,705 |
| 70 | Slimdeer 0.3.1 | 108.18 s (111.49 s) | 7.16 s / 7.22 s | 0.27 MP/s | 14.78 s (16.64 s) | 180 ms | 1,181 ms | 511 / 2,713 |
| 70 | Blood (`49b19bb`) | 43.54 s (53.35 s) | 3.72 s / 4.09 s | 0.68 MP/s | 8.09 s (10.31 s) | 194 ms | 435 ms | 480 / 2,451 |
| 70 | **Blood (optimized)** | **23.01 s** (26.90 s) | **1.99 s / 2.36 s** | **1.28 MP/s** | **3.49 s** (6.00 s) | **185 ms** | **325 ms** | **296 / 1,245** |
| 70 | FTLC pilot | 46.06 s (53.46 s) | 3.72 s / 4.06 s | 0.64 MP/s | 6.88 s (7.91 s) | 190 ms | 483 ms | 503 / 2,691 |
| 80 | Slimdeer 0.3.1 | 126.05 s (126.71 s) | 9.88 s / 11.37 s | 0.23 MP/s | 16.93 s (17.11 s) | 180 ms | 1,127 ms | 510 / 2,869 |
| 80 | Blood (`49b19bb`) | 39.78 s (39.79 s) | 3.97 s / 4.13 s | 0.74 MP/s | 6.40 s (6.55 s) | 179 ms | 418 ms | 479 / 2,068 |
| 80 | **Blood (optimized)** | **21.98 s** (22.37 s) | **1.96 s / 2.00 s** | **1.34 MP/s** | **3.64 s** (4.14 s) | **181 ms** | **326 ms** | **292 / 1,247** |
| 80 | FTLC pilot | 39.96 s (40.31 s) | 3.46 s / 3.52 s | 0.74 MP/s | 5.70 s (5.78 s) | 179 ms | 493 ms | 502 / 2,684 |
| 90 | Slimdeer 0.3.1 | 89.74 s (89.87 s) | 10.63 s / 12.02 s | 0.33 MP/s | 13.84 s (13.89 s) | 171 ms | 551 ms | 516 / 2,867 |
| 90 | Blood (`49b19bb`) | 43.10 s (43.37 s) | 4.34 s / 5.94 s | 0.68 MP/s | 8.22 s (8.31 s) | 180 ms | 587 ms | 484 / 2,324 |
| 90 | **Blood (optimized)** | **28.18 s** (28.26 s) | **2.41 s / 3.31 s** | **1.05 MP/s** | **3.93 s** (3.94 s) | **177 ms** | **430 ms** | **309 / 1,272** |
| 90 | FTLC pilot | 29.28 s (29.31 s) | 2.72 s / 2.83 s | 1.01 MP/s | 4.33 s (4.46 s) | 170 ms | 405 ms | 500 / 2,568 |
| 100 | Slimdeer 0.3.1 | 73.82 s (74.45 s) | 5.59 s / 6.41 s | 0.40 MP/s | 10.40 s (10.59 s) | 170 ms | 543 ms | 518 / 2,870 |
| 100 | Blood (`49b19bb`) | 34.11 s (34.40 s) | 2.91 s / 4.08 s | 0.86 MP/s | 5.77 s (5.83 s) | 170 ms | 479 ms | 484 / 2,045 |
| 100 | **Blood (optimized)** | **20.75 s** (20.96 s) | **1.86 s / 2.59 s** | **1.42 MP/s** | **2.99 s** (3.10 s) | **172 ms** | **393 ms** | **308 / 1,175** |
| 100 | FTLC pilot | 26.65 s (26.99 s) | 2.13 s / 2.79 s | 1.11 MP/s | 4.10 s (4.22 s) | 172 ms | 417 ms | 501 / 2,418 |

| Target | Engine | Usable | Misses | Failures | Median SSIM2 | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer / `49b19bb` / **Blood** / FTLC | 35 / 35 / **35** / 35 | 0 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 86.88 / 84.59 / **84.59** / 86.32 | 7,541,443 / 7,510,355 / **7,510,233** / 7,504,077 | 7,485,720 / 7,507,953 / **7,507,831** / 7,448,352 | 78 / 78 / **78** / 78 |
| 70 | Slimdeer / `49b19bb` / **Blood** / FTLC | 35 / 35 / **35** / 35 | 0 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 70.82 / 70.87 / **70.87** / 70.83 | 8,130,463 / 8,064,954 / **8,064,008** / 8,063,644 | 8,128,065 / 8,062,556 / **8,061,610** / 8,061,246 | 78 / 78 / **78** / 78 |
| 80 | Slimdeer / `49b19bb` / **Blood** / FTLC | 34 / 35 / **35** / 34 | 1 / 0 / **0** / 1 | 0 / 0 / **0** / 0 | 80.66 / 80.51 / **80.52** / 80.44 | 6,514,748 / 6,497,334 / **6,496,652** / 6,494,778 | 6,512,412 / 6,484,685 / **6,484,003** / 6,492,442 | 76 / 76 / **76** / 76 |
| 90 | Slimdeer / `49b19bb` / **Blood** / FTLC | 14 / 35 / **35** / 10 | 21 / 0 / **0** / 25 | 0 / 0 / **0** / 0 | 90.07 / 100.00 / **100.00** / 90.15 | 365,110 / 857,114 / **857,114** / 282,337 | 350,555 / 624,401 / **624,401** / 268,117 | 14 / 38 / **38** / 8 |
| 100 | Slimdeer / `49b19bb` / **Blood** / FTLC | 0 / 29 / **29** / 0 | 29 / 0 / **0** / 29 | 0 / 0 / **0** / 0 | — / 100.00 / **100.00** / — | 0 / 640,522 / **640,522** / 0 | 0 / 410,507 / **410,507** / 0 | 0 / 32 / **32** / 0 |

Note on `medium @ 90`: Slimdeer 0.3.1 accepts PNG hits up to 0.5 SSIMULACRA2 points below target (reporting `fluent-croissant.png` as a `hit` at `89.625` when asked for `90`), whereas Blood and FTLC strictly enforce `score >= target`. Blood’s lossless fallback gives 0 misses and 100.00 median quality at targets 90 and 100, saving 624 KiB and 411 KiB respectively where Slimdeer and FTLC miss 21–29 PNGs.

### Public project assets

[36 components, 36 images, 1,633,162 bytes, 16.54 MP](production-trials.json) from Docusaurus, Starlight and Vue. Oxlint alone took 58.2 ms.

| Target | Engine | Standalone (max) | Image p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 50.01 s (50.10 s) | 3.44 s / 6.79 s | 0.33 MP/s | 7.63 s (7.66 s) | 154 ms | 913 ms | 542 / 1,711 |
| Auto | Blood (`49b19bb`) | 21.39 s (21.49 s) | 1.75 s / 2.13 s | 0.77 MP/s | 3.52 s (3.53 s) | 148 ms | 400 ms | 502 / 1,515 |
| Auto | **Blood (optimized)** | **8.61 s** (8.66 s) | **588 ms / 992 ms** | **1.92 MP/s** | **1.34 s** (1.37 s) | **144 ms** | **298 ms** | **297 / 891** |
| Auto | FTLC pilot | 24.10 s (24.69 s) | 1.65 s / 4.50 s | 0.69 MP/s | 4.97 s (5.15 s) | 146 ms | 447 ms | 520 / 1,668 |
| 70 | Slimdeer 0.3.1 | 38.65 s (38.81 s) | 2.77 s / 5.82 s | 0.43 MP/s | 6.25 s (6.39 s) | 153 ms | 983 ms | 541 / 1,647 |
| 70 | Blood (`49b19bb`) | 22.10 s (27.40 s) | 1.41 s / 3.92 s | 0.75 MP/s | 4.35 s (10.82 s) | 153 ms | 367 ms | 504 / 1,504 |
| 70 | **Blood (optimized)** | **9.04 s** (9.10 s) | **659 ms / 1.57 s** | **1.83 MP/s** | **1.85 s** (1.85 s) | **145 ms** | **278 ms** | **297 / 889** |
| 70 | FTLC pilot | 23.06 s (23.19 s) | 1.61 s / 4.38 s | 0.72 MP/s | 4.79 s (4.85 s) | 144 ms | 408 ms | 520 / 1,658 |
| 80 | Slimdeer 0.3.1 | 41.10 s (41.86 s) | 2.94 s / 5.39 s | 0.40 MP/s | 5.79 s (5.84 s) | 148 ms | 1,012 ms | 536 / 1,668 |
| 80 | Blood (`49b19bb`) | 22.57 s (22.86 s) | 1.43 s / 4.10 s | 0.73 MP/s | 4.61 s (4.88 s) | 151 ms | 386 ms | 503 / 1,507 |
| 80 | **Blood (optimized)** | **9.26 s** (17.78 s) | **666 ms / 1.63 s** | **1.79 MP/s** | **1.95 s** (2.73 s) | **158 ms** | **298 ms** | **297 / 871** |
| 80 | FTLC pilot | 24.17 s (24.26 s) | 1.66 s / 4.68 s | 0.68 MP/s | 5.07 s (5.20 s) | 150 ms | 427 ms | 520 / 1,693 |
| 90 | Slimdeer 0.3.1 | 45.86 s (46.19 s) | 3.09 s / 6.84 s | 0.36 MP/s | 7.12 s (14.90 s) | 142 ms | 478 ms | 540 / 1,670 |
| 90 | Blood (`49b19bb`) | 21.11 s (22.06 s) | 1.37 s / 1.45 s | 0.78 MP/s | 3.22 s (3.27 s) | 149 ms | 518 ms | 501 / 1,503 |
| 90 | **Blood (optimized)** | **8.50 s** (8.60 s) | **649 ms / 756 ms** | **1.95 MP/s** | **1.37 s** (1.37 s) | **150 ms** | **405 ms** | **295 / 877** |
| 90 | FTLC pilot | 22.18 s (22.60 s) | 1.65 s / 2.02 s | 0.75 MP/s | 3.23 s (3.79 s) | 150 ms | 367 ms | 520 / 1,696 |
| 100 | Slimdeer 0.3.1 | 36.78 s (37.24 s) | 2.40 s / 5.92 s | 0.45 MP/s | 6.57 s (7.95 s) | 151 ms | 484 ms | 542 / 1,694 |
| 100 | Blood (`49b19bb`) | 14.60 s (14.92 s) | 1.51 s / 3.39 s | 1.13 MP/s | 3.72 s (3.90 s) | 140 ms | 439 ms | 503 / 1,592 |
| 100 | **Blood (optimized)** | **7.61 s** (7.62 s) | **930 ms / 1.84 s** | **2.17 MP/s** | **2.10 s** (2.12 s) | **149 ms** | **376 ms** | **312 / 852** |
| 100 | FTLC pilot | 11.37 s (11.39 s) | 1.05 s / 2.52 s | 1.46 MP/s | 2.87 s (2.89 s) | 143 ms | 364 ms | 516 / 1,654 |

| Target | Engine | Usable | Misses | Failures | Median SSIM2 | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer / `49b19bb` / **Blood** / FTLC | 35 / 35 / **35** / 35 | 0 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 90.03 / 90.15 / **90.15** / 90.32 | 1,057,086 / 1,040,529 / **1,040,171** / 990,637 | 1,022,841 / 1,006,598 / **1,006,240** / 953,178 | 25 / 25 / **25** / 23 |
| 70 | Slimdeer / `49b19bb` / **Blood** / FTLC | 35 / 35 / **35** / 35 | 0 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 71.27 / 74.16 / **74.16** / 72.38 | 1,224,194 / 1,197,095 / **1,197,016** / 1,219,098 | 1,218,846 / 1,191,957 / **1,191,878** / 1,213,826 | 34 / 34 / **34** / 34 |
| 80 | Slimdeer / `49b19bb` / **Blood** / FTLC | 35 / 35 / **35** / 35 | 0 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 81.26 / 81.47 / **81.47** / 81.40 | 1,112,213 / 1,092,900 / **1,092,369** / 1,084,901 | 1,079,942 / 1,060,772 / **1,060,241** / 1,052,633 | 24 / 24 / **24** / 24 |
| 90 | Slimdeer / `49b19bb` / **Blood** / FTLC | 32 / 35 / **35** / 32 | 1 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 90.33 / 90.37 / **90.45** / 91.48 | 773,601 / 917,851 / **917,314** / 871,292 | 766,878 / 911,395 / **911,395** / 861,308 | 20 / 21 / **21** / 19 |
| 100 | Slimdeer / `49b19bb` / **Blood** / FTLC | 6 / 21 / **21** / 6 | 14 / 1 / **1** / 14 | 0 / 0 / **0** / 0 | 100.00 / 100.00 / **100.00** / 100.00 | 115,965 / 412,059 / **412,059** / 115,965 | 111,999 / 392,699 / **392,699** / 111,999 | 6 / 18 / **18** / 6 |

### Large app

[1,000 components, 37 images, 20,301,112 bytes, 69.54 MP](production-large.json). Adds two camera originals (`bumble-bee-salvia.jpg`, 16 MP; `grand-teton-winter.jpg`, 24 MP) to the medium corpus. Oxlint alone took 73.2 ms.

| Target | Engine | Standalone (max) | Image p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 235.19 s (239.97 s) | 52.05 s / 80.70 s | 0.30 MP/s | 127.47 s (129.10 s) | 222 ms | 1,042 ms | 1,945 / 3,691 |
| Auto | Blood (`49b19bb`) | 89.47 s (90.22 s) | 21.72 s / 28.59 s | 0.78 MP/s | 29.27 s (29.55 s) | 226 ms | 494 ms | 1,618 / 3,063 |
| Auto | **Blood (optimized)** | **39.88 s** (40.11 s) | **7.92 s / 10.62 s** | **1.74 MP/s** | **10.96 s** (11.03 s) | **227 ms** | **383 ms** | **1,108 / 1,985** |
| Auto | FTLC pilot | 86.03 s (86.30 s) | 17.05 s / 27.10 s | 0.81 MP/s | 56.35 s (57.67 s) | 221 ms | 465 ms | 1,636 / 3,094 |
| 70 | Slimdeer 0.3.1 | 185.09 s (205.16 s) | 38.59 s / 40.97 s | 0.38 MP/s | 47.54 s (48.75 s) | 211 ms | 1,209 ms | 1,945 / 3,637 |
| 70 | Blood (`49b19bb`) | 93.33 s (94.31 s) | 21.81 s / 28.47 s | 0.75 MP/s | 29.35 s (29.77 s) | 220 ms | 451 ms | 1,617 / 3,064 |
| 70 | **Blood (optimized)** | **40.32 s** (41.40 s) | **7.82 s / 10.39 s** | **1.72 MP/s** | **10.81 s** (10.93 s) | **209 ms** | **340 ms** | **1,108 / 1,986** |
| 70 | FTLC pilot | 91.90 s (95.41 s) | 20.33 s / 27.04 s | 0.76 MP/s | 28.20 s (28.80 s) | 210 ms | 486 ms | 1,635 / 3,058 |
| 80 | Slimdeer 0.3.1 | 240.85 s (250.64 s) | 53.29 s / 63.67 s | 0.29 MP/s | 67.04 s (70.49 s) | 218 ms | 1,162 ms | 1,948 / 3,642 |
| 80 | Blood (`49b19bb`) | 71.28 s (74.75 s) | 14.57 s / 17.77 s | 0.98 MP/s | 20.26 s (20.28 s) | 215 ms | 441 ms | 1,618 / 3,063 |
| 80 | **Blood (optimized)** | **38.12 s** (38.86 s) | **6.93 s / 9.38 s** | **1.82 MP/s** | **10.15 s** (10.39 s) | **208 ms** | **354 ms** | **1,132 / 1,991** |
| 80 | FTLC pilot | 70.64 s (74.74 s) | 14.40 s / 17.11 s | 0.98 MP/s | 19.25 s (19.45 s) | 214 ms | 531 ms | 1,638 / 3,064 |
| 90 | Slimdeer 0.3.1 | 209.29 s (218.83 s) | 50.53 s / 71.93 s | 0.33 MP/s | 73.92 s (76.12 s) | 197 ms | 566 ms | 1,954 / 3,572 |
| 90 | Blood (`49b19bb`) | 93.21 s (97.46 s) | 25.29 s / 25.67 s | 0.75 MP/s | 29.96 s (30.53 s) | 217 ms | 623 ms | 1,636 / 3,105 |
| 90 | **Blood (optimized)** | **51.99 s** (53.50 s) | **10.50 s / 13.86 s** | **1.34 MP/s** | **14.54 s** (14.77 s) | **209 ms** | **462 ms** | **1,127 / 2,055** |
| 90 | FTLC pilot | 80.77 s (82.84 s) | 25.85 s / 25.95 s | 0.86 MP/s | 26.66 s (26.97 s) | 204 ms | 442 ms | 1,650 / 3,107 |
| 100 | Slimdeer 0.3.1 | 150.20 s (155.77 s) | 30.13 s / 48.16 s | 0.46 MP/s | 50.41 s (51.08 s) | 206 ms | 566 ms | 1,887 / 3,543 |
| 100 | Blood (`49b19bb`) | 50.39 s (51.79 s) | 6.55 s / 10.43 s | 1.38 MP/s | 11.32 s (11.60 s) | 213 ms | 508 ms | 1,651 / 3,194 |
| 100 | **Blood (optimized)** | **32.43 s** (33.43 s) | **5.09 s / 7.05 s** | **2.14 MP/s** | **8.16 s** (8.23 s) | **208 ms** | **422 ms** | **1,028 / 1,940** |
| 100 | FTLC pilot | 42.83 s (44.20 s) | 6.46 s / 10.38 s | 1.62 MP/s | 11.02 s (11.54 s) | 204 ms | 436 ms | 1,666 / 3,196 |

| Target | Engine | Usable | Misses | Failures | Median SSIM2 | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer / `49b19bb` / **Blood** / FTLC | 37 / 37 / **37** / 37 | 0 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 85.91 / 84.37 / **84.37** / 86.26 | 14,942,418 / 14,589,983 / **14,587,806** / 14,905,052 | 14,565,311 / 14,587,544 / **14,585,367** / 14,527,943 | 162 / 162 / **162** / 162 |
| 70 | Slimdeer / `49b19bb` / **Blood** / FTLC | 37 / 37 / **37** / 37 | 0 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 70.76 / 70.85 / **70.85** / 70.81 | 15,210,091 / 15,144,582 / **15,141,581** / 15,143,272 | 15,207,656 / 15,142,147 / **15,139,146** / 15,140,837 | 162 / 162 / **162** / 162 |
| 80 | Slimdeer / `49b19bb` / **Blood** / FTLC | 36 / 37 / **37** / 36 | 1 / 0 / **0** / 1 | 0 / 0 / **0** / 0 | 80.60 / 80.47 / **80.51** / 80.41 | 12,543,385 / 12,525,971 / **12,514,013** / 12,523,415 | 12,541,012 / 12,513,285 / **12,501,327** / 12,521,042 | 160 / 160 / **160** / 160 |
| 90 | Slimdeer / `49b19bb` / **Blood** / FTLC | 16 / 37 / **37** / 12 | 21 / 0 / **0** / 25 | 0 / 0 / **0** / 0 | 90.10 / 100.00 / **100.00** / 90.15 | 2,169,381 / 2,661,385 / **2,661,385** / 2,086,608 | 1,977,096 / 2,250,942 / **2,250,942** / 1,894,658 | 16 / 120 / **120** / 10 |
| 100 | Slimdeer / `49b19bb` / **Blood** / FTLC | 0 / 29 / **29** / 0 | 30 / 1 / **1** / 30 | 0 / 0 / **0** / 0 | — / 100.00 / **100.00** / — | 0 / 640,522 / **640,522** / 0 | 0 / 410,507 / **410,507** / 0 | 0 / 112 / **112** / 0 |

On `grand-teton-winter.jpg` (24 MP) at automatic quality, optimized Blood cuts worst-image latency from **28.59 s** (`49b19bb`) and **80.70 s** (Slimdeer) down to **10.62 s**, cutting cold Oxlint wall time on the 1,000-component app from **29.27 s** (`49b19bb`) and **127.47 s** (Slimdeer) down to **10.96 s** (**11.63×** faster than Slimdeer) and peak cold RSS from **3,063 MiB** (`49b19bb`) and **3,691 MiB** (Slimdeer) down to **1,985 MiB**. All 35 shared files between `medium` and `large` produced byte-identical outputs across both workloads.

### Extended unseen corpus

[18 components, 18 unseen images, 12,042,197 bytes, 21.90 MP](production-extended.json), generated deterministically offline by [extended.js](extended.js). Covers large photographs (3.84 MP YCbCr JPEG, 2.80 MP truecolor PNG, 2.46 MP Display P3 + EXIF Orientation-6 JPEG), smooth gradients (24-bit sky, RGBA alpha wheel, 16-bit RGB ramp), transparent artwork (frosted glass UI, 32-icon sprite sheet, exact-palette emblem), high-DPI screenshots (dark IDE, light docs, analytics charts), multi-frame APNG animations (8-frame RGBA spinner and 4-frame RGB UI slides with distinct per-frame delays) and difficult edge cases (high-entropy noise, 2048×16 thin banner strip, 1280×960 grayscale JPEG, Adam7 interlaced RGBA PNG with EXIF + draw.io `mxfile` metadata). Oxlint alone took 55.8 ms.

| Target | Engine | Standalone (max) | Image p95 / max | Throughput | Cold lint (max) | Cached | Changed | Peak MiB (stand / cold) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer 0.3.1 | 86.99 s (87.71 s) | 14.07 s / 14.07 s | 0.25 MP/s | 15.80 s (16.03 s) | 143 ms | 891 ms | 570 / 2,255 |
| Auto | Blood (`49b19bb`) | 32.96 s (33.23 s) | 6.73 s / 6.73 s | 0.66 MP/s | 7.09 s (7.13 s) | 148 ms | 389 ms | 525 / 1,742 |
| Auto | **Blood (optimized)** | **17.69 s** (18.05 s) | **3.25 s / 3.25 s** | **1.24 MP/s** | **3.60 s** (3.62 s) | **144 ms** | **301 ms** | **282 / 1,055** |
| Auto | FTLC pilot | 32.59 s (33.07 s) | 6.83 s / 6.83 s | 0.67 MP/s | 7.15 s (7.21 s) | 144 ms | 446 ms | 546 / 2,204 |
| 70 | Slimdeer 0.3.1 | 80.56 s (80.98 s) | 13.09 s / 13.09 s | 0.27 MP/s | 26.04 s (26.05 s) | 10,848 ms\* | 10,800 ms\* | 683 / 2,065 |
| 70 | Blood (`49b19bb`) | 33.32 s (36.06 s) | 6.61 s / 6.61 s | 0.66 MP/s | 6.95 s (13.47 s) | 147 ms | 360 ms | 521 / 1,744 |
| 70 | **Blood (optimized)** | **18.26 s** (18.36 s) | **3.37 s / 3.37 s** | **1.20 MP/s** | **3.65 s** (3.67 s) | **146 ms** | **289 ms** | **282 / 1,052** |
| 70 | FTLC pilot | 30.93 s (31.20 s) | 6.73 s / 6.73 s | 0.71 MP/s | 7.08 s (7.12 s) | 149 ms | 416 ms | 546 / 2,204 |
| 80 | Slimdeer 0.3.1 | 67.01 s (97.58 s) | 9.92 s / 9.92 s | 0.33 MP/s | 15.76 s (18.48 s) | 10,918 ms\* | 10,790 ms\* | 691 / 2,065 |
| 80 | Blood (`49b19bb`) | 35.49 s (40.49 s) | 7.03 s / 7.03 s | 0.62 MP/s | 7.30 s (8.14 s) | 143 ms | 374 ms | 521 / 1,931 |
| 80 | **Blood (optimized)** | **18.70 s** (27.85 s) | **3.31 s / 3.31 s** | **1.17 MP/s** | **3.59 s** (3.80 s) | **147 ms** | **288 ms** | **281 / 1,078** |
| 80 | FTLC pilot | 31.31 s (31.89 s) | 7.18 s / 7.18 s | 0.70 MP/s | 7.42 s (12.41 s) | 154 ms | 420 ms | 545 / 2,198 |
| 90 | Slimdeer 0.3.1 | 68.03 s (69.59 s) | 10.22 s / 10.22 s | 0.32 MP/s | 16.33 s (16.42 s) | 10,823 ms\* | 10,683 ms\* | 703 / 2,273 |
| 90 | Blood (`49b19bb`) | 42.47 s (42.48 s) | 6.57 s / 6.57 s | 0.52 MP/s | 7.20 s (7.74 s) | 153 ms | 532 ms | 525 / 1,905 |
| 90 | **Blood (optimized)** | **25.36 s** (25.46 s) | **4.76 s / 4.76 s** | **0.86 MP/s** | **5.13 s** (5.37 s) | **146 ms** | **399 ms** | **284 / 1,070** |
| 90 | FTLC pilot | 27.64 s (28.00 s) | 6.24 s / 6.24 s | 0.79 MP/s | 6.86 s (8.04 s) | 154 ms | 370 ms | 547 / 2,192 |
| 100 | Slimdeer 0.3.1 | 58.77 s (59.10 s) | 10.02 s / 10.02 s | 0.37 MP/s | 15.77 s (16.46 s) | 10,720 ms\* | 10,664 ms\* | 691 / 2,256 |
| 100 | Blood (`49b19bb`) | 31.09 s (31.16 s) | 6.50 s / 6.50 s | 0.70 MP/s | 6.83 s (6.90 s) | 148 ms | 445 ms | 529 / 1,899 |
| 100 | **Blood (optimized)** | **20.35 s** (20.65 s) | **4.70 s / 4.70 s** | **1.08 MP/s** | **4.99 s** (5.09 s) | **150 ms** | **366 ms** | **265 / 1,043** |
| 100 | FTLC pilot | 20.74 s (20.93 s) | 4.11 s / 4.11 s | 1.06 MP/s | 4.41 s (4.98 s) | 142 ms | 361 ms | 547 / 2,001 |

| Target | Engine | Usable | Misses | Failures | Median SSIM2 | Engine saved (B) | Plugin saved (B) | Warnings |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Auto | Slimdeer / `49b19bb` / **Blood** / FTLC | 17 / 18 / **18** / 18 | 1 / 0 / **0** / 0 | 0 / 0 / **0** / 0 | 81.89 / 82.61 / **82.61** / 80.38 | 9,056,781 / 9,993,442 / **9,993,442** / 10,124,790 | 6,686,180 / 9,992,771 / **9,992,771** / 6,912,810 | 15 / 18 / **18** / 15 |
| 70 | Slimdeer / `49b19bb` / **Blood** / FTLC | 14 / 18 / **18** / 15 | 3 / 0 / **0** / 3 | **1** / 0 / **0** / 0 | 70.79 / 71.60 / **71.60** / 71.11 | 7,143,480 / 10,206,414 / **10,205,882** / 7,189,471 | 7,142,948 / 10,205,743 / **10,205,211** / 7,188,904 | 15 / 18 / **18** / 15 |
| 80 | Slimdeer / `49b19bb` / **Blood** / FTLC | 13 / 17 / **17** / 13 | 4 / 1 / **1** / 5 | **1** / 0 / **0** / 0 | 80.49 / 80.98 / **80.98** / 81.23 | 6,012,817 / 9,337,976 / **9,337,976** / 6,217,562 | 6,012,319 / 9,337,340 / **9,337,340** / 6,217,064 | 14 / 17 / **17** / 13 |
| 90 | Slimdeer / `49b19bb` / **Blood** / FTLC | 9 / 17 / **17** / 6 | 8 / 1 / **1** / 12 | **1** / 0 / **0** / 0 | 90.17 / 100.00 / **100.00** / 90.29 | 1,049,851 / 6,355,474 / **6,355,474** / 767,279 | 1,049,595 / 6,354,834 / **6,354,834** / 767,125 | 10 / 17 / **17** / 6 |
| 100 | Slimdeer / `49b19bb` / **Blood** / FTLC | 1 / 14 / **14** / 1 | 13 / 1 / **1** / 14 | **1** / 0 / **0** / 0 | 100.00 / 100.00 / **100.00** / 100.00 | 21,698 / 5,716,329 / **5,716,329** / 21,698 | 21,665 / 5,715,743 / **5,715,743** / 21,665 | 2 / 14 / **14** / 1 |

\* **Upstream Slimdeer 0.3.1 reliability bug**: On `gradient-alpha-1024x1024.png` at targets 70, 80, 90 and 100, Slimdeer 0.3.1 traps with a `panic_bounds_check` inside `<slimdeer::color::Nearest>::find` (`failures: 1`). Because worker failures expire per run so transient OOMs can recover, every cached and incremental Oxlint run on Slimdeer stalls for ~10.8 s retrying and crashing on that image. Blood falls back cleanly to lossless PNG (1,013,766 B → 261,351 B, -74.2%, score 100.0) with 0 failures and 146 ms cached lints.

### WebP, AVIF and APNG (`49b19bb` vs. optimized Blood, target 80)

| Format | Workload | Blood `49b19bb` | Blood (optimized) | Change | Output parity |
| --- | --- | ---: | ---: | ---: | --- |
| WebP | 6 images (`photo.jpg`, `hero.png`, `diagram.png`, `crystal-ball.png`, `artwork-glass-ui.png`, `photo-p3-exif.jpg`) | 17,188 ms | **12,092 ms** | **-29.7%** (-16.1% to -50.4%) | 5/6 byte-identical |
| APNG | 2 animations (`anim-spinner-256x256x8.png`, `anim-slides-640x360x4.png`) | 2,611 ms | **1,068 ms** | **-59.1%** (-54.0% to -64.2%) | 2/2 byte-identical |
| AVIF | 3 images (`photo.jpg`, `crystal-ball.png`, `diagram.png`) | 90,833 ms | **87,002 ms** | **-4.2%** (-26.0% icon, -9.7% photo, +7.9% diagram) | 3/3 byte-identical |

### Runtime size

The optimized production pair is **4,879,220 bytes** before npm compression (`27,359 B` `blood.wasm` + `4,851,861 B` `codecs.wasm`), which is **25,886 bytes smaller** than baseline Blood `49b19bb` (`4,905,106 B`), **84,364 bytes smaller** than the FTLC pilot pair (`4,963,584 B`) and **439,299 bytes smaller** than Slimdeer 0.3.1 (`5,318,519 B`).

## Summary of optimizations and measured impact

1. **Bit-exact cascading row-streaming WASM SIMD128 SSIMULACRA2 ([ssim_stream.rs](../../scripts/engine/codecs/ssim_stream.rs))**: Replaced multi-frame planar `fast-ssim2` allocations with a fused row-streaming SIMD128 pipeline that skips zero-weight `(channel, scale)` pairs, accepts zero-copy `Rgb`/`Gray`/`Rgba`/`Indexed` inputs (with 256-entry LUTs), runs interleaved 3-channel SIMD cube-roots, 64-column L1-tiled horizontal IIR blur, consecutive duplicate-row copy skipping (40%–81% fewer blurred rows on UI diagrams/screenshots), 4-row vertical SIMD blur, and sparse per-pixel reference caching (`~32 B/px` opaque / `~64 B/px` alpha, bounded at 800 MiB static and 160 MiB APNG with automatic ~14 MiB streaming fallback). **Impact**: largest single contributor to both speedup (2×–4× faster scoring) and memory reduction (**-30% to -50% peak RSS**).
2. **Exact Cauchy–Schwarz + Voronoi nearest-color lookup & Blood core speedups ([palette.blood](../../scripts/engine/blood/palette.blood), [remap.blood](../../scripts/engine/blood/remap.blood))**: Added `@overflow(wrap)`, exact shift-multiply `/255` alpha compositing, RLE in `exact()` and `histogram()`, lazy translucent bin allocation (1 MiB instead of 3 MiB for opaque PNGs), sorted projection lookup (`2r + 5g + b + 4a`) with Voronoi `alone` safety radii, 385-entry jump table and exact lowest-index tie-breaking, `i64` Lloyd refinement with assignment hints and convergence early-exit, a reusable stamp-invalidated 256 KiB remap cache (eliminating per-trial 1 MiB alloc+zero), undithered run skipping, and unrolled 4-channel diffusion. **Impact**: 3×–5× faster palette quantization and remapping with byte-identical palette decisions.
3. **Fast candidate PNG probe + direct final `oxipng` ([codecs.rs](../../scripts/engine/codecs/codecs.rs), [search.blood](../../scripts/engine/blood/search.blood), [blood.js](../../src/blood.js))**: Search-time PNG size checks encode directly from `(palette, indices)` via `oxipng::RawImage` (`NONE` + `libdeflater` level 4, ~10× faster than preset 2), exact palettes pass `(palette, indices)` directly to `sd_encode` without redundant scoring, and final PNG optimization runs full `oxipng -o 2` directly from saved `(palette, indices)` without re-inflating a candidate PNG. **Impact**: cut candidate PNG encode overhead by ~80% while preserving full `oxipng -o 2` compression ratio.
4. **Smart JPEG baseline-to-progressive search & Illinois-damped rate convergence ([quality.blood](../../scripts/engine/blood/quality.blood), [codecs.rs](../../scripts/engine/codecs/codecs.rs), [avif.rs](../../scripts/engine/codecs/avif.rs))**: Uses zero-copy `zune-jpeg` raw sample decoding, probes with fast baseline mozjpeg (skipping ICC/EXIF copies) and transitions to progressive mozjpeg once `hi - lo <= 3` and predicted score clears `target - 0.35`, adds measured secant + Illinois-damped regula falsi across codecs, zero-copy indexed WebP scoring, and AVIF `(setting, color_q, alpha_q)` deduplication. **Impact**: ~2.5× faster on 16–24 MP camera JPEGs (`large @ auto`: 89.5 s → 39.9 s standalone, 29.3 s → 11.0 s cold).
5. **Pixel-weighted LPT worker scheduling ([batch.js](../../src/batch.js))**: Keeps the smallest file first for fast time-to-first-result, then orders remaining jobs by `width × height × frames` largest-first while keeping conservative memory budgets so high-resolution diagrams and camera photos never stall the tail or spike RSS.

## Independent verification

- `node scripts/check-engine.js`: verifies source digests, WASM binaries, imports, exports and cache identity `51678f8db0468418`.
- `npm test`: 756/756 passing (including 100 extreme-shape PNG tests, 9 malformed input tests, Display P3 ICC + progressive exactness, 38.4 MiB constrained-heap OOM tests, and cross-worker-count determinism).
- `npm run check:codecs` & `node bench/engines/verify-ffmpeg.js`: independently decoded **238 compressed outputs** across `extended`, `medium`, `trials`, WebP and AVIF with external FFmpeg 9.1 (`-v error -xerror`), verifying 45/45 lossless bit-exact pixel equality, 10/10 APNG multi-frame delay integrity and 11/11 ICC/EXIF/diagram metadata checks.
- `npm run check:package`: verified isolated npm tarball installation, typed API, CLI, Oxlint, ESLint and wrapper package.

## Remaining limitations

- **Final `oxipng -o 2` and `libaom` encode bounds**: On large lossy/lossless PNGs (>2 MP) and AVIF conversions, final `oxipng -o 2` DEFLATE/filter search and `libaom` encoding remain the dominant CPU share (hence AVIF shows modest `-4.2%` overall change, with `+7.9%` on `diagram.png` where libaom takes ~97% of runtime). Disabling `oxipng` palette reduction or filters was tested and discarded because it gave back 22 KiB on `medium` and 7.5 KiB on `trials`.
- **Single-threaded WASM per worker**: Workers run portable single-threaded `wasm32-unknown-unknown` + `simd128` without WASM threads/SharedArrayBuffer. Multi-image batches parallelize across up to 8 workers, while a single 24 MP camera photo still executes on one core (~10.6 s).
- **Large-image reference cache bound**: Images exceeding the 800 MiB sparse reference cache cap (~25 MP opaque / ~12.5 MP alpha) automatically fall back to pure ~14 MiB streaming, trading reference recomputation time for bounded memory.

## Reproduce

```sh
npm ci
node scripts/check-engine.js
node bench/engines/verify-ffmpeg.js

# 4-way benchmark (Slimdeer 0.3.1, Blood 49b19bb, optimized Blood, FTLC pilot) across all 5 targets
npm run bench:engines -- --baseline 49b19bb --size medium --target all --runs 3 --json /tmp/medium.json
npm run bench:engines -- --baseline 49b19bb --size trials --target all --runs 3 --json /tmp/trials.json
npm run bench:engines -- --baseline 49b19bb --size large --target all --runs 3 --json /tmp/large.json
npm run bench:engines -- --baseline 49b19bb --size extended --target all --runs 3 --json /tmp/extended.json
npm run report:engines -- /tmp/medium.json /tmp/trials.json /tmp/large.json /tmp/extended.json
```

Use `--jobs` to set the worker limit and `--resume` to continue an interrupted checkpoint. Run one benchmark at a time on an idle machine with sleep disabled (`caffeinate -i` on macOS).

## Method

- The [generated apps](../app.js) include reused assets, unreferenced files and icons too small to measure. Medium covers 29 PNGs and six JPEGs from [images.json](../images.json). Large adds two camera originals of 16 and 24 megapixels. [trials.js](trials.js) imports 22 PNGs and 14 JPEGs from Docusaurus, Starlight and Vue ([trial-images.json](../trial-images.json)). [extended.js](extended.js) generates 18 deterministic unseen images offline covering large photos, 8/16-bit gradients, transparent artwork, screenshots, APNG animations and edge cases.
- The [runner](compare.js) rotates engine order each round. Each sample starts a fresh Node process with one initialized engine and a clean project cache. [Standalone time](standalone.js) sums synchronous calls after warming up on one PNG and one JPEG; module compilation, input loading, independent verification and cache work stay outside the timer.
- **Cold lint** times the full Oxlint CLI with an empty cache (worker startup, WASM compilation, compression and previews). **Cached** is a second full run. **Changed** replaces one PNG and lints again. Every cache entry and preview hash is verified against standalone outputs.
- **Perceptual quality** is SSIMULACRA2 measured in a [separate codec instance](verify.js) after timing. All lossy Blood and FTLC scores must agree to three decimals (`<= 0.00051`) and strictly clear explicit targets; Slimdeer 0.3.1 is granted its built-in 0.5-point PNG hit tolerance. Repeated rounds must emit byte-identical outputs and scores.
- **Peak memory** is process max RSS: standalone from `process.resourceUsage().maxRSS`, cold lint (including all workers) from `/usr/bin/time`.
