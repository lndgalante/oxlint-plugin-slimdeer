# Benchmark

For the current [engine comparison](engines/README.md), we benchmark Blood against the original Slimdeer 0.3.1 and a C prototype compiled by FTLC. It measures in-memory compression, full Oxlint runs with an empty and populated cache, and a lint after one image changes.

Run `npm run bench:startup` for a separate offline test of the packaged CLI. It installs the local tarball in three empty projects with fresh npm caches, then times a first and cached `npm exec` check of the example diagram at target 90 and a review after those checks. The JSON reports wall time in milliseconds, including npm and Node startup. This excludes the registry download, opening the browser and reviewer time. It verifies the measured result, cache reuse, the review command and the unchanged original each time.

On the same M3 Max used for the [Blood benchmarks](engines/README.md), with the first Blood engine (`49b19bb`, slower than the one in 1.0.0), the local package was 1,841,279 bytes compressed and 5,895,577 bytes installed. The [three runs](engines/startup.json) on Node 26.15.1 had medians of 243 ms for installation, 2,399 ms for the first check and 211 ms for a cached check. A review from that cache took 218 ms.

## Lint performance

How long the rule takes in a realistic app, from the first lint, which measures every image, to the cached lints after it.

```bash
npm run bench                      # medium: 200 components, 39 images
npm run bench -- --size small      # 20 components, 16 images
npm run bench -- --size large      # 1,000 components, 41 images, two of them 16–24 MP camera originals
npm run bench -- --json out.json   # the results as JSON too
npm run bench -- --scope-comparison # project vs referenced, full lint and one file
```

The first run downloads the images (20 MB) into `bench/.images`, once. Each run builds the app in your temporary folder, outside this repo, whose `.gitignore` oxlint would follow. The app has:

- components that name images every way the rule reads: imports, a tsconfig `@/` alias, `new URL(…, import.meta.url)`, JSX `src` and `srcSet`, and paths in data;
- a logo named in every tenth file;
- images that only CSS names, and unused images, which only the first run's project scan finds;
- tiny icons below the rule's threshold;
- plain components with no images.

Each row is one command run in the app:

| Row | What it runs |
|---|---|
| oxlint, without the plugin | the same lint without the plugin: the baseline |
| first run | a fresh clone: no cache, so every image is measured |
| later runs | everything cached (median of 3) |
| after one image changed | one image's bytes replaced, so only that image is measured again |
| ESLint | ESLint 10 on the `.jsx` files, cached |
| ESLint's language server | an editor's first lint with no cache: it must return at once, then the warnings arrive as the background measuring fills the cache |
| `--flagged` | shrinking everything the last lint flagged, on a copy of the app |

Peak memory is the whole process's, read from `/usr/bin/time` on macOS and Linux. It includes the plugin's worker threads. The worker budget estimates a quarter of the machine's memory, up to 4 GB; one image can exceed that estimate.

## Historical results

The following measurements used earlier releases. The [Blood comparison](engines/README.md) covers the current engine on the same generated apps and on assets from public projects.

`medium`, oxlint-plugin-slimdeer 0.6.5 (with slimdeer 0.3.1 + AVIF WASM, the quality-70 floor, and early worker termination), on an Apple M3 Max (16 cores, 52 GB), macOS 26 (Darwin 25.6.0), Node 26.13.0, oxlint 1.90.0 and ESLint 10.14.0:

| What | Time | Peak memory | |
|---|---:|---:|---|
| oxlint, without the plugin | 86 ms | 87 MB |  |
| oxlint + the plugin, first run | 17.0 s | 2.7 GB | measured 35 images, 78 warnings |
| oxlint + the plugin, later runs (median of 3) | 202 ms | 118 MB | 78 warnings |
| oxlint + the plugin, after one image changed | 1.0 s | 178 MB | measured 1 image, 78 warnings |
| ESLint + the plugin, later run (.jsx files) | 334 ms | 175 MB | 66 warnings |
| ESLint's language server, first lint, nothing cached | 164 ms | 2.8 GB | 0 warnings at once, all 66 after 18.8 s (measured in the background) |
| npx oxlint-plugin-slimdeer --flagged | 16.8 s | 2.6 GB | shrank 30 images |

Historical `large` measurement (1,000 components and the same images, plus two 16–24 MP camera originals, recorded on 0.3.0 on the same machine): first run 79.8 s at 3.9 GB (the camera originals add about 65 s on their own), later runs 256 ms against 87 ms without the plugin, and an editor's first lint 465 ms.

## Pull requests on two Linux CPUs

Run `python3 bench/pr.py` on Linux with Git, Node and two available logical CPUs. In GitHub Actions, run **PR image benchmark** to put the results in the job summary. The benchmark pins its process and children to two CPUs. It downloads the two fixtures before timing, or uses the existing copies in `bench/.images`, and checks their hashes against the benchmark manifests.

Each row adds a commit to a temporary Git repository that already contains a photo. The three commits change text alone, add the Vue Devtools screenshot (1200 × 648 PNG, 97,880 bytes), and add a camera photo (4928 × 3264 JPEG, 4,070,661 bytes). Each check compares that commit to its parent with `--check --since HEAD^ --jobs 2 --json`. The harness verifies how many images the CLI actually measured.

The reported time covers Node startup, Git selection and measurement for one check, using the median of three runs with fresh Slimdeer caches. Peak RSS is the largest Linux high-water mark across those runs and includes the CLI's WebAssembly worker threads. Git setup, fixture downloads and dependency installation fall outside the timed command. The three cases measure the cost of checking individual PRs. Comparing worker counts requires a PR with multiple images.

Measured on December 1, 2026, using Slimdeer 0.6.6 (`64aefc9`) and Node 24.22.3 in Debian Bookworm on OrbStack Linux 7.2.12 (arm64, Apple M3 Max host). The offline container had a two-CPU quota, a 4 GiB memory limit, and a read-only copy of the checkout. Each photo check took between 96.76 and 96.92 seconds.

| PR | Cold median | Highest peak RSS | Images measured |
|---|---:|---:|---:|
| Text change only | 31 ms | 54.7 MiB | 0 |
| One screenshot | 3.42 s | 215.4 MiB | 1 |
| One camera photo | 96.89 s | 1,341.9 MiB | 1 |

Use `--since` on PRs to avoid spending the cost of that camera photo on unrelated changes. A PR that adds a camera original still needs enough time and memory for that image. The benchmark workflow records the individual samples in the job log so you can inspect variation on your own runner.

## Comparing scan scopes

```bash
npm run bench -- --scope-comparison --size medium --json /tmp/slimdeer-scopes.json
```

This runs both `"scan": "project"` and `"scan": "referenced"` over the same generated app. Each scope gets a full lint and a lint of `Card0.jsx`, which references two images. Each cold scenario starts with an empty cache; cached times are the median of three runs. The command reports time, peak memory, images measured and warning count. It does not compress files in place.

The comparison matters because referenced mode does less work for a targeted lint, but discovers images one source file at a time during a full lint. Project mode can measure more images faster by batching them in parallel. Use the result for the workflow you run most often; cached timings matter after the first measurement too.

**Which scan to use.** Keep `"project"` for a full lint. Use `"referenced"` for focused lints like `lint-staged` when only the files being linted matter. A referenced scan cannot report images missing from those references. For image-only changes on a PR, use the [changed-image check](../docs/ci.md#0-zero-install-github-action).

The December 12 audit follow-up used the `medium` app with 200 files and 39 images. Both modes produced the same warning counts here. The focused run linted one component that names two images. On this Apple M3 Max (16 cores, 52 GB, Darwin 25.6.0), Node 26.15.0 and oxlint 1.90.0 gave these results on the patched checkout. Cold measurements are single runs and memory is peak RSS.

| Scope and lint | Cold | Peak memory, cold | Cached (median of 3) | Images measured cold | Warnings |
|---|---:|---:|---:|---:|---:|
| Project, full lint | 17.4 s | 2.5 GB | 183 ms | 35 | 78 |
| Referenced, full lint | 96.2 s | 591 MB | 172 ms | 30 | 78 |
| Project, one file | 16.8 s | 2.6 GB | 121 ms | 35 | 2 |
| Referenced, one file | 937 ms | 173 MB | 113 ms | 2 | 2 |

Measured on November 1, 2026, with the development build adding scan controls: `small`, 20 components and 16 images (3 MB), Apple M3 Max (16 cores, 52 GB), Darwin 25.6.0, Node 26.12.0, oxlint 1.90.0 and ESLint 10.14.0:

| Scope and lint | Cold | Peak memory, cold | Cached (median of 3) | Images measured cold | Warnings |
|---|---:|---:|---:|---:|---:|
| Project, full lint | 5.6 s | 1.7 GB | 138 ms | 12 | 18 |
| Referenced, full lint | 16.8 s | 492 MB | 139 ms | 9 | 18 |
| Project, one file | 5.7 s | 1.6 GB | 110 ms | 12 | 2 |
| Referenced, one file | 922 ms | 167 MB | 108 ms | 2 | 2 |

The full lint without the plugin took 63 ms and peaked at 80 MB. These are one cold run per scenario on this corpus and machine, measured outside the execution sandbox so macOS could report peak memory. They support keeping project scanning as the default while offering referenced mode for targeted lints and lower memory use.

## Images

[images.json](images.json) lists each file's URL, SHA-256, size and license. Each run checks the SHA-256 of every cached or downloaded file before timing. A mismatch stops the run. Restore the pinned image, or review and commit an updated manifest and establish a new baseline. Every timed command must succeed. The runner also checks measurement counts, warm-cache warnings, editor readiness and the images written by `--flagged`.

| Files | Source | License |
|---|---|---|
| `kodak-*.png`: 8 photos saved as PNG | [Kodak Lossless True Color Image Suite](https://r0k.us/graphics/kodak/), Eastman Kodak Company, hosted by Rich Franzen | Released by Kodak for unrestricted use |
| `fluent-*.png`: 16 3D icons | [Microsoft Fluent Emoji](https://github.com/microsoft/fluentui-emoji), © Microsoft Corporation | MIT |
| `*-diagram*-1280.png`, `entamoeba-histolytica-life-cycle-en-1280.png`: 6 diagrams rendered at 1280 px | Mariana Ruiz Villarreal (LadyofHats) on Wikimedia Commons: [mature flower](https://commons.wikimedia.org/wiki/File:Mature_flower_diagram.svg), [digestive system](https://commons.wikimedia.org/wiki/File:Digestive_system_diagram_en.svg) (with edits by Jmarchn), [Culex pipiens](https://commons.wikimedia.org/wiki/File:Culex_pipiens_diagram_en.svg), [endomembrane system](https://commons.wikimedia.org/wiki/File:Endomembrane_system_diagram_en.svg), [Entamoeba histolytica](https://commons.wikimedia.org/wiki/File:Entamoeba_histolytica_life_cycle-en.svg), [flagellum base](https://commons.wikimedia.org/wiki/File:Flagellum_base_diagram-en.svg) | Public domain |
| `citrus-fruits.jpg` | [Scott Bauer, USDA Agricultural Research Service](https://commons.wikimedia.org/wiki/File:Citrus_fruits.jpg) | Public domain |
| `lenticular-clouds.jpg` | [NOAA Earth System Research Laboratory](https://commons.wikimedia.org/wiki/File:Lenticular_clouds_in_Boulder_CO_-_NOAA_Earth_System_Research_Laboratory.jpg) | Public domain |
| `melvin-dogs-portrait.jpg` | [Robert Markowitz, NASA](https://commons.wikimedia.org/wiki/File:NASA_astronaut_Leland_D._Melvin_with_his_dogs_Jake_and_Scout.jpg) | Public domain |
| `loc-great-hall.jpg` | [Carol M. Highsmith, Library of Congress](https://commons.wikimedia.org/wiki/File:Great_Hall,_view_of_second_floor_with_Minerva_in_distance._Library_of_Congress_Thomas_Jefferson_Building,_Washington,_D.C._LCCN2007687181.jpg) | Public domain |
| `houston-skyline.jpg` | [Carol M. Highsmith, Library of Congress](https://commons.wikimedia.org/wiki/File:Aerial_views_of_the_Houston,_Texas,_skyline_in_2014_LCCN2014632225.jpg) | Public domain |
| `saam-teapot.jpg` | [Smithsonian American Art Museum](https://commons.wikimedia.org/wiki/File:Teapot-saam_1946.6.1.jpg) | CC0 1.0 |
| `grand-teton-winter.jpg` | [A. Falgoust, National Park Service](https://commons.wikimedia.org/wiki/File:Grand_Teton_and_Mount_Owen_in_Winter_(52098524701).jpg) | Public domain |
| `bumble-bee-salvia.jpg` | [Mara Koenig, U.S. Fish and Wildlife Service](https://commons.wikimedia.org/wiki/File:Bumble_bee_in_a_salvia_bloom_(48821113636).jpg) | Public domain |
