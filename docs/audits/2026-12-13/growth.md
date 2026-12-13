# Grow through screenshot reviews

13 December 2026 · [Code audit](README.md) · [Measurements and file hashes](changes.json) · [Replay](replay.mjs)

> The observations and experiments below predate the changes in this checkout. [See the follow-up](follow-up.md) for the source-link replay, additional sample, public demo checks, local benchmark and remaining release steps.

**Find teams that change documentation screenshots repeatedly and let them try Slimdeer on one pull request.** Start with the read-only Action, show the exact source page and let a reviewer compare text at 100% locally. Offer the editor rule once a contributor wants the same feedback before pushing. Rank teams by eligible changes per month and how they serve the files. A large image folder by itself says little about repeat usage.

Suggested first line for the homepage and Action listing

> Catch oversized screenshots in pull requests. Follow a matching source link, compare the image locally and choose what to keep.

Keep the first command read-only. The proposed flow fits the [existing 30-day pilot](../../pilot.md) and adds a way to distinguish coverage, relevance and reviewer effort.

## 1. Fix the first five minutes

I walked the public links, checked the served HTML, verified both published tarballs and ran the Action's check step locally. The browser host was unavailable, so button interactions and layout still need a visual check.

| Entry point on 13 December | What the user gets | Release check |
| --- | --- | --- |
| [Homepage](https://imagelint.dev/) | The hero has the correct package. Three later examples use `npx slimdeer`. The [bare package endpoint](https://registry.npmjs.org/slimdeer/latest) returned 404. “Copy workflow” contains only `steps` and inherits the Action's blocking default. The page also advertises controls the [live picker](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/6f6194c029276963f6a371859b7433cedf433cf9/src/review-page.js#L256-L262) lacks. | Ship the [existing homepage patch](../../website/README.md) in the site project. Its original HTML hash still matched the served file. Test the copy contents from a clean directory without a local install. Verify a complete workflow with `contents: read`, `target: "90"` and `fail-on-findings: "false"`. |
| [Linked demo](https://imagelint.dev/demo/) vs [GitHub Pages](https://lndgalante.github.io/oxlint-plugin-slimdeer/) | The custom domain offers an in-place shrink command for five example paths. Pages labels examples and offers `npx oxlint-plugin-slimdeer --check`. All ten original and preview assets on Pages matched the fresh local build. Three previews on the custom domain differed. The [Pages deployment](https://github.com/lndgalante/oxlint-plugin-slimdeer/actions/runs/48935213514) succeeded. | Route the custom domain to the current build or point visitors directly to Pages until it is current. Fetch the URL in README after deployment. Check the command itself and all ten before/after assets. A successful build alone missed this problem. |
| [Main npm package](https://registry.npmjs.org/oxlint-plugin-slimdeer/latest), [ESLint wrapper](https://registry.npmjs.org/eslint-plugin-slimdeer/latest) and [Action tag](https://api.github.com/repos/lndgalante/oxlint-plugin-slimdeer/git/ref/tags/v0) | Both npm versions were 0.6.9. The tag pointed at [0.6.9](https://github.com/lndgalante/oxlint-plugin-slimdeer/tree/1667675632f8d25ed1ca85c3730eee9dfab2b318). That CLI rejected `--init --ci` and lacked the `/api` export. [CI docs](../../ci.md) correctly qualify pending features. | After the [write and CI fixes](README.md), reconcile release notes, publish and verify both exact versions, wrapper dependency, API import and Action SHA. Run one PR using the public instructions. Only then promote the new commands. |

**Why the release matters.** I ran the Bash check step of both versions against local merge commits with the [starter settings](../../../src/images.yml). Text-only changes gave job exit 0 and output 0. A qualifying diagram gave job exit 0 and output 1. Invalid image bytes gave job exit 2 and output 2. Both versions also suggested optimizing an isolated Playwright baseline. Limit `paths` to the docs assets in the first trial.

For the same diagram, the published Action's inline annotation suggested a direct write. [The checkout](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/6f6194c029276963f6a371859b7433cedf433cf9/src/check.js#L631-L651) suggested `--review docs/figure.png --target 90` and linked the matching Markdown line in the summary. Test that specific handoff from an actual contributor branch. The local merge simulation did not exercise GitHub permissions or comment posting.

## 2. Choose teams by repeat opportunity

I took the seven most recent default-branch commits touching each linked image directory in a 30-day window ending 11 December UTC, before looking at savings. Fourteen of 28 had at least one added or modified PNG or JPEG. Thirteen of those 14 produced a finding at target 90. The median potential reduction among the 13 was **284,104 bytes per change**.

| Image folder history | Eligible changes out of 7 | With a finding | Images | Input bytes | Auto saved | Target 90 saved | Source links at 90 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [Cloudflare docs](https://api.github.com/repos/cloudflare/cloudflare-docs/commits?path=src/assets/images&since=2026-11-12T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 5 | 5 | 10 | 1,296,409 | 909,608 | 909,608 | 0 / 10 |
| [Supabase docs](https://api.github.com/repos/supabase/supabase/commits?path=apps/docs/public/img&since=2026-11-12T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 5 | 4 | 17 | 1,961,453 | 1,217,768 | 1,459,177 | 0 / 16 |
| [Expo docs](https://api.github.com/repos/expo/expo/commits?path=docs/public/static/images&since=2026-11-12T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 1 | 1 | 10 | 565,321 | 470,711 | 470,711 | 0 / 10 |
| [GitHub Docs](https://api.github.com/repos/github/docs/commits?path=assets/images/help&since=2026-11-12T00:00:00Z&until=2026-12-11T23:59:59Z&per_page=100) | 3 | 3 | 24 | 2,566,216 | 1,667,729 | 1,641,229 | 23 / 23 |
| **Total** | **14 / 28** | **13** | **61** | **6,389,399** | **4,265,816** | **4,480,725** | **23 / 59** |

Both settings flagged 59 files. One Supabase file qualified only at 90 and one GitHub file only at Auto. Preserve Auto as the product default. Target 90 is a good trial for screenshot detail. Check text edges and icons before accepting any change. The score cannot guarantee a reviewer sees no difference.

**Check how the site delivers images.** I fetched the 51 direct PNG URLs I could map across [GitHub Docs](https://docs.github.com/assets/images/help/desktop/mac-commit-account-identity.png), [Supabase](https://supabase.com/docs/img/guides/platform/credit-balance--dark.png) and [Expo](https://docs.expo.dev/static/images/eas-update/build-deployment-field-dark.png). All 51 responses matched the pinned source bytes at the time. At target 90, 49 of those 51 qualified for 3,571,117 bytes of potential reduction out of 5,092,990. I left Cloudflare's build output unverified. A matching direct URL does not establish which variant a browser requests, how often it is transferred or whether a reviewer would accept it.

These are illustrative public changes, with no implied endorsement. The sample deliberately favors active image folders and includes some inputs from the [December 12 study](../2026-12-12/growth.md). Do not combine their totals or use these rates to forecast adoption. Expo and Cloudflare each contributed ten PNGs, yet Cloudflare produced five opportunities to return and Expo only one. Prioritize a site like the Supabase sample, with multiple qualifying changes and evidence of direct delivery.

### Let a team try its own last month before installing a workflow

Offer a “What would this have caught?” example in the docs and launch discussion. On a clean default-branch checkout with full history, this POSIX shell snippet measures images changed between the two endpoints. The first run of `npx` can download the package. Images stay local.

```sh
base=$(git rev-list -1 --before="30 days ago" HEAD)
if [ -n "$base" ]; then
  npx oxlint-plugin-slimdeer --check --since "$base..HEAD" --target 90
else
  echo "No commit that old is available. Try a clean checkout with more history or check one recent image."
fi
```

I tried the CLI arguments with 0.6.9 and this checkout against a temporary history with two images. Both versions checked only the new screenshot, reported 177 kB of potential savings and left the Git worktree clean. A new history returned no base. Exit 1 means savings, 2 means incomplete. This measures the **net change**, so it misses intermediate revisions and reverted images. Ask how many separate PRs introduced the findings. If a team sees one useful file, have them compare that one image and decide whether a read-only PR check would help.

## 3. Make each finding easier to act on

**First product experiment — get the reviewer to the page.** The [current resolver](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/6f6194c029276963f6a371859b7433cedf433cf9/src/mentions.js#L164-L257) linked 23 of 59 target-90 findings to a changed source line. I matched the full literal paths of 34 more by applying the conventions below. Only two lacked such evidence in the changed sources. That sets a 57/59 upper bound for these rules on this sample. A literal can be stale or illustrative, so verify links by hand and leave uncertain rows blank.

| Missing cases | Proposed support | Guard against wrong links |
| --- | --- | --- |
| 10 [Cloudflare Markdown paths](https://github.com/cloudflare/cloudflare-docs/blob/4a385baeaf3bc7de072725266faf117665a9ec82/src/content/changelog/fundamentals/2026-12-10-self-serve-recovery-domain-verification.mdx#L13) | Reuse explicit alias mappings such as `~/` to `src/`. | Only when the project declares the mapping. Preserve ambiguity checks between packages. |
| 10 [Expo component props](https://github.com/expo/expo/blob/da3c2001a65ac387533b975b6f69708152752051/docs/pages/eas-update/debug.mdx#L35-L39) | Read quoted `src` and `darkSrc` across lines within a recognized MDX component. | Keep the existing scan budget. Skip expressions, examples, comments and code fences. |
| 14 [Supabase paths](https://github.com/supabase/supabase/blob/7d4ddcd2a630546d684d0fdb5140a0c585f8867c/apps/docs/content/guides/platform/aws-marketplace/account-setup.mdx#L11-L16) | A configured `/docs/` URL prefix maps to `public/`. Twelve use paired light/dark literals and two use a quoted `src`. | Require explicit base-path and component settings. Do not evaluate MDX or guess from basename alone. |

Begin with the first two groups. Require all 23 existing links to survive, at least 18 of the next 20 to be correct and zero confirmed mislinks before expanding the parser. Hold out a fresh set of changes for validation. Prioritize conventions that at least two pilot teams actually need.

**Second experiment — make a first decision cheap.** The [summary](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/6f6194c029276963f6a371859b7433cedf433cf9/src/check.js#L264-L276) already caps the command at ten images. In this sample, reviewing up to three largest savings per change would show 29 images and 63.6% of total savings. Up to ten shows 54 and 95.6%. Test a “Review the biggest three” shortcut alongside the full table. Keep all paths discoverable. Compare time to first decision, reviewed files and accepted bytes. Drop the shortcut if it hides accepted fixes.

**Third experiment — lower noise on request.** Replaying the recorded per-file savings with `minSavedBytes` at 32 KiB and the same 10% minimum would keep 49 findings and 95.7% of proposed bytes, but lose three of the 13 useful changes. Offer that as an opt-in preset only to teams reporting noise. A retention experiment needs more than a high percentage of bytes retained.

## 4. Test a growth channel, then decide whether to expand

[Main-package downloads](https://api.npmjs.org/downloads/range/2026-11-14:2026-12-11/oxlint-plugin-slimdeer) totaled 7,053 over four complete weeks ending 11 December UTC. Weekly counts were 719, 1,580, 2,484 and 2,270. The last week fell 8.6%. The [ESLint wrapper](https://api.npmjs.org/downloads/range/2026-11-14:2026-12-11/eslint-plugin-slimdeer) had 339 in that window and depends on the main package. Report them separately. The [repository](https://api.github.com/repos/lndgalante/oxlint-plugin-slimdeer) showed 37 stars and [six public discussions](https://api.github.com/repos/lndgalante/oxlint-plugin-slimdeer/discussions?per_page=100) with no replies. Downloads can include CI, npx and repeated installs. Only a team follow-up can establish whether someone reviewed and kept a change.

| When | Experiment | Decision |
| --- | --- | --- |
| First week after fixes | Show a 30-second example of a real job summary and the [bundled diagram](../../../example/src/assets/diagram.png) at 100% with a “Check my project” command. Include the missed hero image to explain why quality matters. Use a release discussion with a concrete question about the last screenshot reviewers rejected. | From a clean project verify the command, the example and the copied workflow. Ask a reviewer to explain the exit code without help. |
| Next five independent teams | Follow the [existing scorecard](../../pilot.md#private-scorecard). Find docs maintainers with two or more recent PNG/JPEG changes. Record who installed it, first review time, correct source links, accepted bytes and a reason for every rejection. Ask one other contributor to try it. | Aim for four of five to reach a comparison within five minutes. Count retention only for teams still enabled at day 30 with a later PR that merged a fix. Expand at three of five. Preserve unknowns and flag months without eligible changes. |
| If reviews repeat | Offer `--init` for earlier editor feedback, including the ESLint entry point. Test a second path for agencies running the [agent skill](../../../skills/oxlint-plugin-slimdeer/SKILL.md), with explicit review before writes. [Kalia](https://github.com/lndgalante/oxlint-plugin-slimdeer/issues/2) reported 370 images across 12 repositories, a single team's expansion. | Track independent teams first and second repositories separately. Publish only permissioned case studies with one accepted example and one rejection. |

For discovery, try one guide focused on “check screenshots in GitHub pull requests” with the exact workflow and a short MDX example. Publish an ESLint-focused setup example using the wrapper name. Check Marketplace eligibility against [GitHub's publishing requirements](https://docs.github.com/en/actions/how-tos/create-and-publish-actions/publish-in-github-marketplace) before investing in a separate Action repository. [Calibre Image Actions](https://github.com/marketplace/actions/image-actions) also offers a mode that skips commits and comments. Qualify the [README comparison](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/6f6194c029276963f6a371859b7433cedf433cf9/README.md#L87) as default behavior and demonstrate Slimdeer's local visual decision and editor feedback.

Attribute sign-ups with one optional “Where did you find this?” field. Use voluntary reports and approved public workflows. Keep the CLI offline. No outreach, publishing or tracking changes were made in this audit.

## Reproduce the study

[changes.json](changes.json) records all 28 commit IDs, associated PR numbers from commit subjects, directory scopes, file paths, SHA-256 hashes, potential savings, source locations and verified public URLs. Each group contains one commit, even when it references a PR with several commits. The sample uses the linked GitHub histories from 12 November through 11 December 2026 UTC, including all three file-list pages for the large Expo release commit. It excludes deletions, pure renames, SVG and WebP changes. All 61 eligible images happened to be PNGs.

For each eligible commit I copied the added or modified images under the selected prefix and the non-deleted Markdown, MDX and CSS files changed within the docs working directory, 52 source files in all. I verified downloaded content against Git blob IDs. Only data files went into an isolated two-commit fixture with a minimal package manifest. No upstream code or build ran. I measured `HEAD^1..HEAD` with the local CLI, default 4,096-byte and 10% thresholds, target 90 and Auto. A warm `--github` pass at 90 supplied the linked lines. The fixtures omit unchanged pages, unrelated packages and production builds. Real links can differ in a full checkout.

`where` stores an actual summary link as a file and line relative to the working directory. `literal` is a separate manual lead for a missing link. `served` records a direct public URL with identical bytes on the audit date. Missing `served` means unverified. A zero saving means no finding at that target. The three-image and 32 KiB estimates use the pinned rows. The updated replay verifies hashes, per-image savings, checked counts, exit codes, both sets of links, the paths offered in the three-image shortcut and the 32 KiB filter. It does not refetch the changing public pages or grade subjective quality.

Run from the repository root. The first command prints the saved results without downloading anything. The second retrieves the pinned data into a fresh directory. The last step uses the local engine and Git offline.

```sh
audit=docs/audits/2026-12-13
node "$audit/replay.mjs"
data="$(mktemp -d)"
node "$audit/replay.mjs" --fetch-only "$data"
node "$audit/replay.mjs" --verify "$data"
```
