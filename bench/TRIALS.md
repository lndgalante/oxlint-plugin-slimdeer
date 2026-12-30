# Public project asset trials

The `--check` command was run against 36 images from three pinned public repositories on November 1, 2026. These bounded samples exercise a starter site's assets, documentation diagrams and screenshots, and small portraits. Each sample contains every PNG/JPEG under its selected path; selection happened before compression results were known.

All 36 input hashes stayed unchanged, cold and cached checks agreed, and no engine errors occurred. Savings varied substantially by sample, supporting an evaluation step before enabling the rule in a project.

## Sources and scope

| Project | Selected path | Images | Source revision |
|---|---|---:|---|
| Docusaurus | `examples/classic/` | 5 | [6531677](https://github.com/facebook/docusaurus/tree/653167747c8776546c0dd2c25620df1b7f6d7a59/examples/classic) |
| Starlight | `docs/src/assets/testimonials/` | 12 | [6c9ca43](https://github.com/withastro/starlight/tree/6c9ca431629bbd37d969876f5f4281b5f5a34d38/docs/src/assets/testimonials) |
| Vue documentation | `src/guide/` | 19 | [40aa88a](https://github.com/vuejs/docs/tree/40aa88af0094f7bab4aaf786e55c748a6a251d88/src/guide) |

[trial-images.json](trial-images.json) pins every path, byte count and Git blob hash. The harness downloads only those images, copies them into temporary projects, and checks the copies. It does not install or execute the upstream projects. The images retain their upstream terms and are not included in this repository or npm package.

## Results

Development version 0.4.0, engine hash prefix `ad2351d25459d45c`, Node 26.12.0, Apple M3 Max with 16 cores, Darwin 25.6.0. The command used automatic quality and the default thresholds of 4,096 bytes and 10%. Savings below either threshold are excluded from the savings column.

| Sample | Input bytes | Flagged | Estimated savings | Share of input bytes | Cold | Cached |
|---|---:|---:|---:|---:|---:|---:|
| Docusaurus starter | 210,278 | 4 / 5 | 110,772 B | 52.7% | 1.44 s | 64 ms |
| Starlight portraits | 208,935 | 2 / 12 | 14,310 B | 6.8% | 0.74 s | 62 ms |
| Vue guide images | 1,213,949 | 19 / 19 | 898,356 B | 74.0% | 7.11 s | 67 ms |

Version 0.6.1, run again on November 17, 2026 on the same machine, gave the same result for all 36 images: the same compressed size, score and outcome for each, so the same flagged counts and savings. The table and the JSON file are the 0.4.0 run.

The engine in 1.0.0 flags the same number of images in each sample: 112,216 bytes for Docusaurus (53.4%), 14,310 for Starlight (6.8%) and 869,878 for Vue (71.7%). On the same machine the cold checks took 0.47, 0.37 and 1.46 s.

Each cold result is one run with an empty cache; cached time is the median of three later checks. Timings include CLI startup, scanning and measurement, and exclude downloading. The samples ran sequentially without other plugin compression tests. [trials-results.json](trials-results.json) retains per-image sizes, scores, outcomes and SHA-256 hashes.

The four reported Docusaurus images scored 73.1–90.7 on SSIMULACRA2, the two Starlight portraits scored about 78.2, and the Vue candidates scored 89.0–92.6. Those are perceptual estimates from lossy compression. The lower JPEG scores particularly warrant a visual comparison or a higher explicit target before replacing an original.

These figures describe repository assets. They do not measure deployed transfer sizes: an image pipeline or CDN may already re-encode those assets. The trials also do not measure warning placement in each project's linter configuration, visual acceptability, or whether maintainers retain the rule. Those require a maintainer pilot with visual review and observation over time.

## Reproduce

```bash
node bench/trials.js --fetch-only
node bench/trials.js --json /tmp/pngdeer-trials.json
```

The first command fetches the pinned images into ignored `bench/.images/trials/` and verifies their Git blob hashes. The second runs offline against fresh temporary copies and removes those copies and their caches afterward. It verifies image hashes again after both cold and cached checks, and fails if their exit codes disagree. No `--flagged` or in-place compression command is used.

## Sites to invite to the maintainer pilot

On December 1, 2026 (UTC), we checked one deployed asset from each of five prospective sites. Each download matched its pinned source by SHA-256, including the object named by VS Code's Git LFS pointer. These are leads for the [30-day pilot](../docs/showcase.md#try-the-check-for-30-days). Enrollment starts when a maintainer opts in.

| Site and asset | Downloaded bytes | Estimated bytes after compression | Quality score | Evidence |
|---|---:|---:|---:|---|
| Vue docs, accessibility screenshot | 40,186 | 9,198 | 90 | [Source](https://github.com/vuejs/docs/blob/40aa88af0094f7bab4aaf786e55c748a6a251d88/src/guide/best-practices/images/AccessibleLabelChromeDevTools.png) · [Deployed](https://vuejs.org/assets/AccessibleLabelChromeDevTools.Cd99Z50e.png) |
| Docusaurus tutorial, social card | 55,746 | 29,962 | 73 | [Source](https://github.com/facebook/docusaurus/blob/653167747c8776546c0dd2c25620df1b7f6d7a59/examples/classic/static/img/docusaurus-social-card.jpg) · [Deployed](https://tutorial.docusaurus.io/img/docusaurus-social-card.jpg) |
| Jekyll homepage, mascot | 22,360 | 11,701 | 91 | [Source](https://github.com/jekyll/jekyll/blob/97c3bdc822df9d5bea4c269b29a28de5a5e29d70/docs/img/octojekyll.png) · [Deployed](https://jekyllrb.com/img/octojekyll.png) |
| Django admin tutorial, screenshot | 6,578 | 2,080 | 90 | [Source](https://github.com/django/django/blob/aa9584a3492d20ff6f13a1288e44c0c083432552/docs/intro/_images/admin01.png) · [Deployed](https://docs.djangoproject.com/en/6.0/_images/admin01.png) |
| VS Code debugging guide, screenshot | 58,914 | No finding | — | [Source](https://github.com/microsoft/vscode-docs/blob/9c0321a48b86e7529f3d00d07fc95131f14ee077/docs/debugtest/images/debugging/debug-session.png) · [Deployed](https://code.visualstudio.com/assets/docs/debugtest/debugging/debug-session.png) |

To reproduce a row, download the deployed file and run `npx oxlint-plugin-slimdeer@0.6.6 --check --json <file>` with the default thresholds. The estimated sizes describe the local check. Visual approval and any change in deployed bytes depend on what the maintainer chooses to ship.
