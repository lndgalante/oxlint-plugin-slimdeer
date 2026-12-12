# Get a second image pull request

12 December 2026 · [Code audit](README.md) · [Measurements and hashes](samples.csv)

The findings below describe the audit baseline. The [starter workflow](../../ci.md#0-zero-install-github-action), [homepage patch](../../website/README.md), [demo generator](../../../scripts/build-demo.js) and [pilot instructions](../../pilot.md) are prepared in this checkout. The pinned example below records the version tested at audit time.

**Start with teams that regularly ship documentation screenshots directly from their repositories.** Offer one read-only check on a real image PR, with quality 90 as a trial setting and a human deciding what ships. Measure how many teams still run it when a different contributor adds another image. The existing [five-team pilot](../../showcase.md#try-the-check-for-30-days) already asks the right retention question.

Suggested first line for the homepage and Action.

> Catch oversized screenshots in pull requests. See how many bytes you could save, compare the result locally, and choose what to keep.

This is useful even to teams that use neither supported linter. [Calibre Image Actions](https://github.com/marketplace/actions/image-actions) leads with automatic compression. Slimdeer can lead with a review decision, a quality estimate and no repository write permission. Offer editor diagnostics after the team has seen a useful PR result. [Oxlint still describes JS plugins as alpha](https://oxc.rs/docs/guide/usage/linter/js-plugins), so the CLI and Action also make a useful independent entry point.

## What the numbers support

During the 28 complete days from November 13 through December 10 UTC, [npm recorded 7,056 main-package downloads](https://api.npmjs.org/downloads/range/2026-11-13:2026-12-10/oxlint-plugin-slimdeer). The four consecutive seven-day totals were 952, 1,460, 2,522 and 2,122. The last was down 15.9% week over week. That is a short, volatile history. [The ESLint wrapper](https://api.npmjs.org/downloads/range/2026-11-13:2026-12-10/eslint-plugin-slimdeer) recorded 322 in the last two days and [the former name](https://api.npmjs.org/downloads/range/2026-11-13:2026-12-10/oxlint-plugin-pngdeer) recorded 368 over the 28 days. Keep the series separate. The wrapper depends on the main package and automated builds can download either.

The [public repository](https://api.github.com/repos/lndgalante/oxlint-plugin-slimdeer) had 37 stars. The [six visible discussion threads](https://api.github.com/repos/lndgalante/oxlint-plugin-slimdeer/discussions?per_page=50) were a welcome and five release announcements with no replies. This tells us little about private adoption. [Kalia's report](https://github.com/lndgalante/oxlint-plugin-slimdeer/issues/2) covers about 370 images in 12 repositories from **one** team. [Multabot](../../showcase.md) offers a separate example. Neither establishes 30-day retention across independent teams. No private analytics were used.

### Which images give someone a reason to keep the check?

I ran 0.6.10 on 48 files at Auto, 85 and 90, keeping the default minimum of both 4,096 bytes and 10%. Each cell shows **images reported / estimated bytes saved**. Percentages use all input bytes in the row, including images left alone.

| Bounded sample | Files | Input bytes | Auto | Target 85 | Target 90 | Share at 90 |
|---|---:|---:|---:|---:|---:|---:|
| Docusaurus starter | 5 | 210,278 | 4 / 110,714 | 3 / 56,951 | 2 / 34,647 | 16.5% |
| Starlight portraits | 12 | 208,935 | 2 / 14,310 | 1 / 5,576 | 0 / 0 | 0% |
| Vue guide images | 19 | 1,213,949 | 19 / 897,817 | 19 / 947,977 | 18 / 732,231 | 60.3% |
| Supabase docs | 9 | 1,454,623 | 7 / 867,713 | 9 / 1,164,249 | 8 / 1,109,122 | 76.2% |
| Cloudflare docs | 3 | 344,738 | 3 / 257,038 | 3 / 268,557 | 3 / 257,038 | 74.6% |

The strongest new example is the Supabase sample. All nine direct public URL responses matched the pinned source bytes by SHA-256, including [this source screenshot](https://github.com/supabase/supabase/blob/7d4ddcd2a630546d684d0fdb5140a0c585f8867c/apps/docs/public/img/guides/platform/credit-balance--dark.png) and [its public file](https://supabase.com/docs/img/guides/platform/credit-balance--dark.png). The eight findings come from a single billing update. This is evidence of a useful change to review. A direct URL match does not establish browser format negotiation, page traffic, actual transfer savings, visual approval or adoption by Supabase. No deployment comparison was made for Cloudflare.

Auto and a fixed target can find different encodings. For `upgrade-to-pro-plan-modal--light.png`, Auto missed at 89.417 and target 90 found a 90.255 result saving 241,409 bytes. A higher target does not guarantee more savings. Keep the product default. Test 90 on text-heavy screenshots, compare edges and small type at 100%, and record refusals. [SSIMULACRA2](https://github.com/cloudinary/ssimulacra2) estimates perception under specific viewing conditions. Reserve “identical pixels” for verified lossless results.

### Recruit for frequency as well as savings

I checked public default-branch commits touching selected folders over the 90 days through December 11 UTC. The five [existing prospects](../../../bench/TRIALS.md#sites-to-invite-to-the-maintainer-pilot) have good individual examples. Their specific directories showed few changes.

| Folder or group | Commits returned | Practical implication |
|---|---:|---|
| [Vue best-practices images](https://api.github.com/repos/vuejs/docs/commits?path=src/guide/best-practices/images&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100), [Docusaurus starter images](https://api.github.com/repos/facebook/docusaurus/commits?path=examples/classic/static/img&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100), [Jekyll docs images](https://api.github.com/repos/jekyll/jekyll/commits?path=docs/img&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 0 each | Good examples for explaining savings. Verify broader activity before asking for a month-long trial. |
| [Django intro images](https://api.github.com/repos/django/django/commits?path=docs/intro/_images&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100), [VS Code debugging images](https://api.github.com/repos/microsoft/vscode-docs/commits?path=docs/debugtest/images&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 1 and 2 | A quiet month is plausible. Check for LFS and existing optimization. |
| [GitHub help images](https://api.github.com/repos/github/docs/commits?path=assets/images/help&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 18 | The latest three matching commits changed SVGs in that folder. Directory activity can overstate PNG/JPEG opportunity. |
| [Supabase docs public images](https://api.github.com/repos/supabase/supabase/commits?path=apps/docs/public/img&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 13 | Two of the latest three updates added or modified eligible files. The billing change alone had eight large screenshots. |
| [Cloudflare docs assets](https://api.github.com/repos/cloudflare/cloudflare-docs/commits?path=src/assets/images&since=2026-09-13T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | At least 100 | The first API page was full. Two of the latest three updates added eligible PNGs. Confirm the build pipeline before promising delivery savings. |

Folders differ in size. Use these commit counts only to screen for active folders. Individual PRs can include multiple commits. For the pilot, ask for at least two recent eligible image PRs in 30 days, a known delivery path and a willing reviewer. Recruit small independent teams with those characteristics. Public examples imply no endorsement. No outreach or PRs were sent.

**Reproduction.** The first 36 files come from [the pinned manifest](../../../bench/trial-images.json). For the other 12 I took the three most recent commits in each linked GitHub help, Supabase and Cloudflare query, keeping every added or modified PNG/JPEG. [Supabase icon](https://github.com/supabase/supabase/commit/74fac61c688bdd6e82f8fee048b116742a1156fd), [Supabase billing](https://github.com/supabase/supabase/commit/7d4ddcd2a630546d684d0fdb5140a0c585f8867c), [Cloudflare recovery](https://github.com/cloudflare/cloudflare-docs/commit/4a385baeaf3bc7de072725266faf117665a9ec82) and [Cloudflare rules](https://github.com/cloudflare/cloudflare-docs/commit/6ffd9593c9ae616304876591e6839ea78f5d98c2) contributed files. Each [CSV row](samples.csv) pins the repository, commit, path, Git blob and SHA-256. Download the raw file at that commit, verify the hashes, copy it under its listed path in an empty temporary package and run `node /path/to/checkout/bin/slimdeer.js --check --json --target 90 .`, substituting `auto` and `85` for the other runs. Scores come from the unrounded cache entries. Zero savings means no report at that setting. All three runs checked 48 files with zero errors and unchanged input hashes. No upstream code was installed or run.

## Remove the first-run obstacles

**First two days, docs and website.** I reviewed the served [homepage](https://imagelint.dev/) and [demo](https://imagelint.dev/demo/) on December 12. This checkout builds the review demo. The homepage copy is a separate surface.

| What a new user encounters | Change to ship | Test |
|---|---|---|
| The homepage shows `npx slimdeer` in three places before installation. The hero's full package name is correct. | Use `npx oxlint-plugin-slimdeer --check` consistently. Explain that exit 1 means savings were found, 2 means incomplete. Use `--init` to preview setup before `--write`. Explain that skill installation can also configure tooling. | Test every copied command from an empty project with no local binary. [npm executable resolution](https://docs.npmjs.com/cli/v11/commands/npm-exec/) makes the spelling important. |
| “Copy workflow” supplies a `steps` fragment. The [CI guide](../../ci.md) leads with a commenting job and write permission. | Offer a complete [workflow](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax) with read-only permissions and no comments. Show optional enforcement and comments afterward. | Run a text-only PR, a qualifying image and an invalid image. Confirm the job summary and failure behavior. |
| The [demo generator](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/5b53afcba5a481b950d1b03283f74b850d17308f/scripts/build-demo.js#L74) shows commands for `public/hero.png` and other example paths. Visitors have no clear next step. | Give the hosted demo an “Example images” label, replace the write command with “Check my project” and offer “Add the PR check”. Keep normal local reviews private and fully functional. | Assert the demo never offers a write command for a visitor's paths and its first copied command only measures. |
| The homepage promises Markdown editor diagnostics and live 75, lossless and format switching. | Match [actual coverage](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/5b53afcba5a481b950d1b03283f74b850d17308f/README.md?plain=1#L231) and [live controls](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/5b53afcba5a481b950d1b03283f74b850d17308f/src/review-page.js#L254). Markdown-only usage goes into summaries. The served page offers Auto, 80, 85, 90 and a supplied target. Format is chosen when starting the review. | Make the published command examples and UI choices a small release checklist shared by site and repo. |
| [npm main](https://registry.npmjs.org/oxlint-plugin-slimdeer/latest), [wrapper](https://registry.npmjs.org/eslint-plugin-slimdeer/latest) and [the v0 Action](https://api.github.com/repos/lndgalante/oxlint-plugin-slimdeer/git/ref/tags/v0) were on 0.6.9 during the audit. Main documents the new API, changed Action behavior and [a 0.6.10 hook](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/5b53afcba5a481b950d1b03283f74b850d17308f/docs/ci.md?plain=1#L165). | Label unreleased features, use tagged documentation for released entry points and verify version, imports, hook ref and Action tag together after release. | Start from the published tarball and the public install snippets, including a wrapper-only layout. Keep the published and checkout checks separate. |

### First PR workflow

Place this in `.github/workflows/images.yml`. Both references are pinned to commits. This uses the audited [0.6.9 Action](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/1667675632f8d25ed1ca85c3730eee9dfab2b318/action.yml) and full history for its base-branch calculation. Refresh the pin after the next verified release. Run directly after checkout. Add `lfs: true` to checkout for Git LFS assets.

```yaml
name: Image review
on: pull_request
permissions:
  contents: read
jobs:
  images:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: lndgalante/oxlint-plugin-slimdeer@1667675632f8d25ed1ca85c3730eee9dfab2b318 # v0.6.9
        with:
          target: "90"
          fail-on-findings: "false"
```

I ran the composite check's Bash step from both revisions against temporary local Git merges with this setting. A text change produced output code 0 and step status 0. A qualifying PNG produced 1 and 0 with a review command. Invalid PNG content produced 2 and 2. Inputs stayed unchanged. This validates local step behavior. Hosted checkout, runner annotations and permissions still need a real pilot PR. Leave the job optional during the trial.

## A 30-day experiment with a decision at the end

| When | Work | Evidence and decision |
|---|---|---|
| Days 1–3 | Ship the copy and demo fixes. Link the [existing sign-up](../../showcase.md#try-the-check-for-30-days) immediately after one real before/after example. Ask five developers unfamiliar with the project to run the check on a fixture. | Aim for four of five explaining exit 1 and finding the next step unaided within five minutes. If they stall, fix the first confusing step before driving more traffic. |
| Week 1 | Invite opt-in trials via the existing developer audience. Share a short comparison of a screenshot that qualifies and a portrait that does not, using images cleared for reuse. Publish Spanish and English versions as suggested by the [project voice guide](../../tone-and-voice.md). | Count replies from teams with recent eligible PRs, trials started and first completed checks. Ask for a short reason from people who decline. Avoid opening unsolicited optimization PRs. |
| Weeks 2–4 | Help five independent teams run the report-only job. Offer an editor recipe only after their first useful PR. Ask for one example accepted and one rejected, including visual issues, latency and existing CDN processing. | Track first completed check, enabled workflow, subsequent eligible PRs, findings, merged fixes, bytes of accepted files, elapsed time, disable reason and unknowns. Record a quiet month separately. |
| Day 30 for each team | Use the [existing pilot target](../../showcase.md#try-the-check-for-30-days). Ask permission before quoting a team or showing images. | Expand if at least three of five still run it and a later PR led to at least one merged fix. If teams keep it without another eligible PR, extend observation. If findings are rejected, investigate quality and delivery first. If setup stalls, prioritize the workflow and alias fixes. |

A lightweight record per team is enough. Keep filenames and private repository details out of the tally. Treat command copies as interest only. Count adoption through opt-in confirmations or public workflow PRs. Preserve the local tool's no-upload promise.

```text
Team code | Start date | Version and target | Direct delivery confirmed?
First check completed? | Workflow enabled? | Later image PRs | PRs with findings
Merged fixes | Accepted before/after bytes | Rejection reasons | Day-30 status
```

### Next product bets, in order

1. **A complete workflow from the CLI.** Add a preview-only `--init --ci` option if first-time users struggle with YAML. Reuse one tested template across the site, docs and command. Never silently add enforcement or write permissions.
2. **Show where a documentation screenshot is used.** Reuse [mention discovery](../../../src/mentions.js) to link unambiguous Markdown, MDX and CSS references in the job summary. Leave ambiguous matches as plain image paths. Measure whether reviewers locate the right source and act on a second PR.
3. **Turn a useful PR into an editor install.** Once [setup is reliable](README.md#make-ci-results-and-follow-up-commands-trustworthy), offer one tested ESLint or Oxlint snippet based on the existing project. Pilot a reusable configuration with one multi-repository team. Count the team once and report repository expansion separately.
4. **Defer broader distribution until retention is visible.** If teams keep the Action, assess [GitHub Marketplace's packaging requirements](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace) and publish a permissioned case study. Avoid adding another package name, codec or native build matrix to solve onboarding. The current [roadmap](../../roadmap.md) already draws useful limits.
