# Slimdeer audit follow-up

13 December 2026 · [Original findings](README.md) · [Growth study](growth.md) · [Release notes](../../releases/0.7.0.md)

The 12 fixes and regression tests from the 0.6.10 development checkout are included in 0.7.0. Both audit suites pass. The separate homepage and team trial are tracked independently. The strongest change for a reviewer is that a copied command checks the files and previews they actually selected.

## What changed

| Finding | Behavior now | Regression coverage |
| --- | --- | --- |
| A1 · Review | A copied `--reviewed` command checks every selected source, physical path, preview, target and format before the first write. Duplicate cards cover every path. Writers check again, including WebP and AVIF copies. Live review refuses a retargeted path even when the bytes match. | [Copied commands](../../../test/review.test.js), [live review](../../../test/review-server.test.js), [format copies](../../../test/review-format.test.js) |
| A2 · Old list | Lint publishes through a temporary sibling and rename. A failed refresh warns and withholds bulk advice. Incomplete runs and ESLint `--cache` try to retire the prior selection. Generated `--flagged` commands carry `--lint-id` so a different selection cannot replace the intended one. | [Publication and overlapping lints](../../../test/summary.test.js), [ESLint cache](../../../test/eslint.test.js) |
| A3 · Counts | Terminal and GitHub totals describe the saved selection, including eligible unreferenced images with `"flag"` or `"error"`. The warning breakdown stays separate. | [Mixed and unreferenced-only selections](../../../test/summary.test.js) |
| A4 · Incomplete lint | CLI lint reports batch failures and unexpected individual decode failures at rule severity. It withholds the list even for an unreferenced failure. Editor background work and handling of known engine limitations remain separate. | [Both linters, blocked cache and damaged image](../../../test/rule-measuring.test.js) |
| A5 · Cache | Readers validate the result shape, sizes and applicable target, score and format. Invalid data leads to a fresh measurement or a reported error. | [Lint, direct check and conversion](../../../test/cache.test.js) |
| A6 · Scan scope | Git and disk skip inferred snapshots, hidden folders and build output consistently. Request a fixture file or directory explicitly to include it. | [Git and folder cases](../../../test/changed.test.js) |
| A7 · Type changes | `--since REF` counts a regular image replacing a link and skips a link replacing an image. | [Both directions](../../../test/changed.test.js) |
| A8 · Git metadata | Fixed ranges use the end tree for project boundaries and framework detection. Staged checks use the index. An untracked `package.json` cannot change those decisions. | [Staged and fixed ranges](../../../test/changed.test.js) |
| A9 · Glob scope | A positive glob must match the full path. A folder called `art.png` cannot bring its nested JPEG into `'public/*.png'`. Exclusions still apply to descendants. | [Disk, writes, Git and literal wildcards](../../../test/changed.test.js) |
| A10 · Traversal | An inaccessible subtree that may match makes the check incomplete with exit 2. Discovery errors stop glob writes before any file changes. | [Permission failure](../../../test/changed.test.js) |
| B1 · Package imports | Exact local image aliases such as `#logo` work for imports, re-exports and `require`. An unrelated string or ambiguous mapping is insufficient. | [Module specifiers](../../../test/rule-paths.test.js) |
| B2 · ESLint setup | Setup recognizes its own unchanged starter. It preserves custom code and gives a `--print-config` check for a real file. A comment cannot certify setup. | [Setup and workflow parity](../../../test/config-init.test.js) |

**Write boundaries.** Keep the entire generated command. A direct path command still acts on the current file. A manually typed `--flagged` uses the last readable selection, which can survive if permissions block both refresh and deletion. A generated ID identifies a selection, so identical selections can share an ID. Each copied review command has its own preflight. Separate commands, subsequent I/O failures and concurrent edits have no cross-file rollback. Back up originals before lossy writes. Git-based selection still uses the supplied CLI configuration. Local review requires working copies matching the selected bytes.

## Can a reviewer find the page?

The [screenshot guide](../../check-screenshots-in-pull-requests.md) includes a read-only workflow, a one-image trial, a 30-day net diff, a [30-second walkthrough](https://raw.githubusercontent.com/lndgalante/oxlint-plugin-slimdeer/v0.7.0/docs/images/screenshot-review.mp4) and explicit MDX settings. The [source matcher](../../../src/documentation.js) reads literals in Markdown, MDX and CSS in the checkout. The replay fixtures contain only changed sources. A site can declare aliases, a URL base path and component names. Unresolved and ambiguous references stay blank. Use the local comparison to judge text at 100%.

| Target 90, 4,096 bytes and 10% | Original sample | Additional sample |
| --- | ---: | ---: |
| Commits touching selected folders | 28 | 51 |
| With eligible images | 14 | 23 |
| With findings | 13 | 18 |
| PNG occurrences / changed sources in replay | 61 / 52 | 35 / 60 |
| Findings / potential bytes saved | 59 / 4,480,725 | 25 / 2,579,157 |
| Correct source links without site settings | 23 / 59 | 0 / 25 |
| Correct source links with site settings | **57 / 59** | **22 / 25** |
| With a 32 KiB minimum, findings / commits with findings | 49 / 10 | 20 / 15 |
| With a 32 KiB minimum, potential bytes saved | 4,289,646 | 2,440,506 |

All 23 previous links survived. The extra 34 in the first sample match the [manually identified literals](growth.md#3-make-each-finding-easier-to-act-on). In the additional sample I checked all 22 new links against the full literal and line. Nineteen use the [Cloudflare alias](https://github.com/cloudflare/cloudflare-docs/blob/f76631219cc1bdfbdbed7ee0a9655a3efc18456f/src/content/changelog/workers/2026-11-10-user-scoped-github-repositories.mdx#L13) and three use [Supabase's site prefix and MDX](https://github.com/supabase/supabase/blob/f1b7c0aa4d071ff530ef71501afe83afc3e0a758/apps/docs/content/guides/platform/compute-and-disk.mdx#L45-L46). Two images in [Cloudflare](https://github.com/cloudflare/cloudflare-docs/commit/6ef58e783e08cb9e5fa95c20a13ec1fc259e3550) and one in [GitHub Docs](https://github.com/github/docs/commit/841308525efb1a0f005369d83c54183068bb65d2) had no matching changed source. The additional sample had no eligible Expo PNGs. The original sample and test fixtures cover that component.

- The **Review the biggest three** shortcut appears for complete reports with more than three findings. Taking up to three per change would cover 29 of the original 59 findings and 2,849,852 potential bytes (63.6%). Keep the full report available.
- The higher minimum retained 95.7% of the first sample's potential bytes but removed three entire opportunities to review. It also removed three changes in the additional sample. The Action exposes both thresholds and keeps the original defaults.

### Sample and reproduction

The [original data](changes.json) uses the [four folder histories and selection method](growth.md#reproduce-the-study). The [additional data](holdout.json) uses different commits and no overlapping image digests. It has 34 unique images across 35 occurrences. For `next` I took up to five more results per folder in the same 12 November–11 December UTC window, yielding 11 commits. I then targeted the three sites needing settings. For `november` I added Cloudflare positions 13–32 in that window. For `october` I took up to five most recent per site from 13 October–11 November (13 commits). For `september` I took up to four each from Expo and Supabase from 13 September–12 October (seven commits).

These are targeted checks on pinned data. They cannot establish adoption, accepted savings, transfer size or whether a deployed page still displays a literal. Only changed images and selected changed sources were copied into small Git fixtures. No upstream build or code was run. Initial collection checked Git blob IDs. The [replay](replay.mjs) verifies SHA-256 hashes, CLI exits, individual savings at Auto and 90, the higher threshold, shortcut choices, and both sets of GitHub file and line links. The first two commands print saved totals. Only `--fetch-only` downloads data.

```sh
audit=docs/audits/2026-12-13
node "$audit/replay.mjs"
node "$audit/replay.mjs" --holdout
data="$(mktemp -d)"
node "$audit/replay.mjs" --fetch-only "$data"
node "$audit/replay.mjs" --holdout --fetch-only "$data"
node "$audit/replay.mjs" --verify "$data"
node "$audit/replay.mjs" --holdout --verify "$data"
```

## Performance and packaging

The [worker probe](worker-traffic.mjs) reports logical JSON bytes for one worker seeing a new referring file each time. [Incremental reports](../../../src/summary.js) append one record with a sequence number. Missing or damaged records prevent publishing a partial list. Completed references can still be read. The [regression test](../../../test/summary.test.js) checks growth and incomplete reporting.

| Referring files | Original, approximate | After, one run |
| ---: | ---: | ---: |
| 100 | 0.56 MB | 92,652 B |
| 200 | 2.01 MB | 184,952 B |
| 400 | 7.62 MB | 369,552 B |
| 800 | 29.6 MB | 738,752 B |

The last increment at 800 files was 923 bytes. Temp paths and IDs affect lengths. This measures serialization volume, excluding filesystem overhead and elapsed lint time.

The [startup benchmark](../../../bench/startup.js) installed the pre-release 0.6.10 tarball into three empty projects with fresh caches. Median wall times on macOS arm64, Node 26.15.0 and npm 11.21.3 were **273 ms** to install, **2,597 ms** for the first check, **2,872 ms** for the combined steps, **233 ms** for the cached check and **1,912 ms** to build a review after checking. Each median is computed independently. These include npm startup, exclude network and browser time, and use just the bundled diagram at target 90. An earlier run on this checkout took 2,515 ms for install and first check. Expect local variation.

The dry pack had 61 files, 2,059,467 compressed bytes and 6,252,521 unpacked bytes. The unchanged local engine accounts for 5,318,519 unpacked bytes of WASM. The video and audit fixtures stay out of npm. The [API guide](../../api.md) demonstrates sequential processing to avoid retaining every input while one worker runs.

## Checks completed locally

- `npm test` on Node 26.15.0 with ESLint 10.17.0 and Oxlint 1.90.0 ran 668 tests. 664 passed, four Windows PowerShell tests skipped and none failed. Both strict audits passed, 17 checks from 12 December and 15 from 13 December.
- Package smoke tests passed on Node 20.19.0, 22.12.0 and 26.15.0, including a copied review command checked against its preview, the typed API, the sequential example and the isolated ESLint wrapper. The focused Node 20 run passed all 69 tests. On Node 22 with ESLint 9.0.0 and Oxlint 1.60.0, 170 of 178 passed. Seven needed ESLint concurrency. The remaining wrapper test passed separately when run through npm.
- In a disposable two-parent merge, the Action's shell step reported four linked findings in a docs package. It skipped a snapshot and a file added only to the base. I ran its three-image command without opening the browser in a separate checkout of the contributor branch using the packed CLI. The copied write changed exactly those three files, each matching a preview byte for byte. The fourth remained untouched. [A regression test](../../../test/check.test.js) now keeps equal savings in the same path order across the summary, JSON, shortcut and review.
- The [development dependency patch](dev-dependencies.patch) is applied. The refreshed lockfile returned zero npm audit findings on the review date. The main package still has no runtime dependencies. [Grouped npm updates](../../../.github/dependabot.yml) complement the oldest-peer jobs. Lint, engine integrity checks, local documentation links, YAML parsing and both sample replays passed.
- The [public demo](https://lndgalante.github.io/oxlint-plugin-slimdeer/) matched a fresh build apart from the build time. The read-only command and ten image hashes matched. Browser checks covered 100% zoom, the keyboard divider and copying the command. The [Pages workflow](../../../.github/workflows/pages.yml) now verifies the deployed result. The [homepage patch](../../website/README.md) was checked on a copy of the served HTML.

Run from this checkout after `npm ci`. The strict probes need a non-root POSIX environment with symlinks, permission checks and loopback access. The last two checks contact the npm registry and GitHub Pages.

```sh
npm test
npm run lint
node scripts/check-engine.js
npm run check:package
audit=docs/audits/2026-12-13
node docs/audits/2026-12-12/probe.mjs --strict
node "$audit/probe.mjs" --strict
node "$audit/worker-traffic.mjs"
npm run bench:startup
npm audit
npm run check:demo
```

## Before inviting teams

1. Run the hosted matrix, especially Windows, and exercise the [workflow](../../../src/images.yml) on real PRs. Expect job success with output 0 for text only, success with output 1 for savings, and failure with output 2 for an incomplete check. Check the annotation, summary, source link and local command on a contributor branch.
2. Check the [changelog](../../../CHANGELOG.md) against the tag date. The [publish plan](../../../scripts/release-plan.js) checks both npm packages before publishing and refuses to send an older stable version to `latest`. Verify the published versions, wrapper dependency, API and floating Action tag after release. Both public packages were at 0.6.9 during the audit. The new flags require the updated package.
3. Apply and preview the [homepage changes](../../website/README.md) in the site project. Keep linking to GitHub Pages until the custom demo serves the same result. Verify the copied command and full starter workflow from a clean project.
4. Use the [private scorecard and invitation drafts](../../pilot.md) with five independent consenting teams. Aim for four unaided comparisons in five minutes or less and three teams still enabled with a later merged fix by day 30. Record unknowns. Check Marketplace eligibility and owner agreement before listing. The audit collected no telemetry and contacted no teams.
