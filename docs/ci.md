# CI and Pull Requests

The GitHub Action checks changed images without installing project dependencies. It works in any repository. You can also run [the CLI](#1-fast-pr-only-check-no-committed-cache-needed) or your existing linter.

[Try one screenshot and check the last month of changes](check-screenshots-in-pull-requests.md) before adding a workflow.

## 0. Zero-install GitHub Action

Save this file as `.github/workflows/images.yml` and open a pull request that changes a PNG or JPEG. Check the annotations on the diff and the savings table in the job summary. The job reads the checkout, runs the bundled WebAssembly engine on the runner, and leaves every image unchanged.

```yaml
# .github/workflows/images.yml
name: Image review
on: pull_request
permissions:
  contents: read
jobs:
  images:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 0
          persist-credentials: false
      - uses: lndgalante/oxlint-plugin-slimdeer@v0
        with:
          target: "90"
          fail-on-findings: "false"
```

The example uses the **report-only** setting and a quality target of 90 for screenshots. A clean run returns output `exit-code` 0. A finding returns 1 and leaves this job green. An incomplete check, or one that crashes, returns 2 and fails the job. To reproduce the results locally, use `npx oxlint-plugin-slimdeer --review --target 90 --open` with the paths from the report. Look closely at small labels and text at 100% and 200%.

- **Enforcement** is opt-in in this example. Set `fail-on-findings: "true"` or remove that line to use the Action's existing blocking default.
- **Comments** are off by default. To maintain one summary comment on same-repository PRs, add `pull-requests: write` under `permissions` and `comment: "true"` under the Action's `with`. Keep the read-only version for fork PRs. If a PR runs the Action more than once, each use with its own `working-directory`, `paths` or `format` keeps its own comment.
- **Git LFS** projects should add `lfs: true` to the checkout step. Include `paths` under the image step to focus on a folder, such as `docs`.
- **Paths** are separated by spaces, or one per line when a name has a space in it. A path that isn't in the checkout or in what the change removed returns 2 and fails the job, so a mistyped one can't pass. So does a pattern that matches no image, like `docs/*.jpg` where every image is a PNG: name the folder instead.
- **Versions** follow stable releases of major zero via `@v0`. For reproducible builds, replace it with a reviewed commit SHA. Full checkout history also supports older Action versions and private repos with persisted credentials disabled.

The job stops after 30 minutes. Raise `timeout-minutes` if a PR brings hundreds of large images.

`npx oxlint-plugin-slimdeer --init --ci` prints this workflow. Add `--write` to create it. An existing workflow stays untouched.

### Keep measurements between pushes

By default each push to a PR measures its images again, which takes a few seconds per image. To measure only new ones, add the two cache steps around the Action, after the checkout:

```yaml
      - uses: actions/cache/restore@v6
        with:
          path: "**/node_modules/.cache/slimdeer"
          key: slimdeer-${{ github.run_id }}
          restore-keys: slimdeer-
      - uses: lndgalante/oxlint-plugin-slimdeer@v0
        with:
          target: "90"
          fail-on-findings: "false"
      - uses: actions/cache/save@v6
        if: always()
        with:
          path: "**/node_modules/.cache/slimdeer"
          key: slimdeer-${{ github.run_id }}
```

The path covers every package, with or without an `npm install`. Leave `cache-dir` unset here: a relative one starts at each package, so caching `.slimdeer` at the root misses the others, and an absolute one ends up in the review command contributors copy.

### Which changes count

The Action compares a PR merge commit with its first parent (`HEAD^1..HEAD`). On `push` it starts from `github.event.before` and on `merge_group` from `base_sha`. On a new branch's first push or an event without a base, it checks every image and says so. The `since` input selects another ref, or `all`. The Action runs on the job's own Node, 20.19+ or 22.12+, which GitHub-hosted runners include. On other runners, or in a job that sets up an older Node, add `actions/setup-node` before it. If a check on an older Node doesn't finish, its annotation names the version found.

For a fixed Git range such as `HEAD^1..HEAD`, the check measures the image blobs from the right-hand commit. Worktree edits and removals leave those measurements unchanged. In 0.7.0, the check also reads package boundaries and framework dependencies from that commit. Inferred Git paths skip the same build folders, hidden directories and test snapshots as the regular walk. Name a skipped folder or file explicitly to include it. The review command in a GitHub range report names up to ten images with the biggest savings, so contributors can run it on their own branch. Run it on a checkout containing those files.

A **Where** column appears when the report finds an explicit local image reference in Markdown, MDX or CSS. The link points to the first matching source line in the runner checkout. For example, `![Billing](../images/billing.png)` in `docs/plans.md` can link a reviewer to `docs/plans.md:12`. Ambiguous root URLs, missing matches and remote URLs get no link. This is a best-effort lookup in the checked-out sources, even for a historical range. It reads files up to 1 MB each with a 24 MiB total limit. A missing reference has no effect on the check result.

### Optional settings in 0.7.0

When a complete GitHub check finds more than three candidates, **Review the biggest three** offers a second command for the largest savings. Use the longer command for the rest of a small PR and check the job log for paths beyond the summary limit.

- To configure the [MDX example](check-screenshots-in-pull-requests.md#link-from-a-finding-to-the-page), add `config: ".oxlintrc.json"` to the Action's `with`, or run `--check --github --config .oxlintrc.json`. Explicit `settings.slimdeer.aliases` override TypeScript or JavaScript path mappings. There are no guessed alias prefixes. Set `publicDirs` if the project uses a folder other than `public` or `static`.
- Set `settings.slimdeer.documentation.basePath` to strip a matching site prefix such as `/docs/` from an absolute URL. Add names to `documentation.components` for MDX components that use quoted `src`, `lightSrc` or `darkSrc` props, or a literal pair such as `src={{light: "/docs/a.png", dark: "/docs/b.png"}}`. Expressions are never evaluated. The scan skips fenced examples and comments. Check the linked source and confirm how the site serves that file.
- Start with both defaults of 4,096 bytes and 10%. If small findings distract reviewers, add `min-saved-bytes: "32768"` to the Action's `with` for a 32 KiB minimum. `min-saved-percent: "10"` controls the other threshold. Explicit inputs override matching config values. Try it locally with `npx oxlint-plugin-slimdeer --check --target 90 --min-saved-bytes 32768`. The [sample](audits/2026-12-13/growth.md#3-make-each-finding-easier-to-act-on) retained 49 of 59 findings, but three changes lost every finding.

### What a finding looks like

At the workflow's target of 90, a local check of the six [example files](../example/SOURCES.md) reported three candidates totaling 223,670 bytes of potential savings. Here is one row from the summary.

| Image | Now | After | Saves | Quality |
| --- | ---: | ---: | ---: | ---: |
| `src/assets/diagram.png` | 248 kB | 71 kB | 177 kB | 91 |

The [demo](https://lndgalante.github.io/oxlint-plugin-slimdeer/) uses Auto. Its `public/hero.png` qualifies at Auto and misses at 90. Compare previews at your chosen target before deciding. These figures describe files on disk. Check how your site serves them before claiming a reduction in transfer bytes.

After the first useful finding, run `npx oxlint-plugin-slimdeer --init` in your project. It prints setup instructions for the linter it detects. For images used only in Markdown or CSS, keep the changed-image check.

## 1. Fast PR-only check (no committed cache needed)

Install the CLI with `npm install --save-dev oxlint-plugin-slimdeer` and commit `package.json` and the lockfile. This workflow checks only PNGs and JPEGs added or changed in the pull request. If you use an oxlint config, append `--config .oxlintrc.json` to the check command to reuse its thresholds and exclusions.

```yaml
# .github/workflows/images.yml
name: Images
on: pull_request
permissions:
  contents: read
jobs:
  images:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - run: npx oxlint-plugin-slimdeer --check --since "origin/$GITHUB_BASE_REF"
```

Exit code `0` passes the job. Exit code `1` fails it when the PR introduces a heavy image, and `2` means the check could not finish. Make the job a required status check to block merges on failure.

Keep `--since` on the PR job. The two-core Linux benchmark finished a text-only PR in 31 ms. A 16-megapixel photo took 97 seconds and peaked at 1.31 GiB, so enable cache restoration when contributors push repeatedly to a PR with large photos. On a two-core runner, `--jobs 2` caps how many images run at once. It takes one worker to measure a single photo. [Two-core Linux timings](../bench/README.md#pull-requests-on-two-linux-cpus) · [CI cache setup](#5-caching-in-ci)

## 2. PR summary comment (bypasses GitHub's 10-annotation limit)

This version also posts the image table and review commands on the PR. A clean run removes the previous comment. If the check fails to finish, its comment links to the failed run. Fork and Dependabot PRs get the same check in Actions with a read-only token.

```yaml
# .github/workflows/images-comment.yml
name: Image size check
on: pull_request
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: slimdeer-comment-${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npm ci
      - name: Check changed images
        id: slimdeer
        run: |
          rm -f "$RUNNER_TEMP/slimdeer.md"
          code=0
          npx oxlint-plugin-slimdeer --check --since "origin/$GITHUB_BASE_REF" || code=$?
          echo "code=$code" >> "$GITHUB_OUTPUT"
          if [ "$code" -ne 0 ] && [ -s "$GITHUB_STEP_SUMMARY" ]; then
            cp "$GITHUB_STEP_SUMMARY" "$RUNNER_TEMP/slimdeer.md"
          fi
          exit "$code"
      - name: Update the PR comment
        if: >-
          !cancelled() && steps.slimdeer.outputs.code != '' &&
          github.event.pull_request.head.repo.full_name == github.repository &&
          github.event.pull_request.user.login != 'dependabot[bot]'
        uses: actions/github-script@v7
        env:
          CHECK_CODE: ${{ steps.slimdeer.outputs.code }}
        with:
          script: |
            const fs = require("node:fs");
            const path = require("node:path");
            const marker = "<!-- slimdeer-pr-check -->";
            const issue = { ...context.repo, issue_number: context.issue.number };
            const api = github.rest.issues;
            const comments = await github.paginate(api.listComments, issue);
            const existing = comments.find(c => c.user?.login === "github-actions[bot]" && c.body?.startsWith(marker));
            if (process.env.CHECK_CODE === "0") {
              if (existing) await api.deleteComment({ ...context.repo, comment_id: existing.id });
              return;
            }
            const run = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${context.runId}`;
            const details = `[Full image check](${run})`;
            let report = "The image check could not finish.";
            const file = path.join(process.env.RUNNER_TEMP, "slimdeer.md");
            const summary = fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim() : "";
            if (process.env.CHECK_CODE === "1") {
              // Longer reports fit in the Actions summary.
              report = summary && summary.length < 60000 ? summary : "Heavy images were found.";
            } else if (summary && summary.length < 60000) {
              report = `${report}\n\n${summary}`;
            }
            const body = [marker, report, details].join("\n\n");
            if (existing) {
              await api.updateComment({ ...context.repo, comment_id: existing.id, body });
            } else {
              await api.createComment({ ...issue, body });
            }
```

## 3. Linter annotations on PR lines

```yaml
- run: npx oxlint --format github
# ESLint: npx eslint .
# Vite+:  vp lint --format github
```

Set the rule to `"error"` to block new heavy images while listing existing ones in `exclude`. Both the linter and `--check` also write a Markdown table and copyable commands to `GITHUB_STEP_SUMMARY` automatically (up to 200 rows; skipped with `--quiet`, `--json`, or machine formats).

## 4. Pre-commit / `lint-staged`

Before committing, check the PNG and JPEG bytes staged in the Git index. Later edits to a working copy do not affect this check. For a visual comparison, `--review --staged` needs working copies that match their staged images.

```bash
npx oxlint-plugin-slimdeer --check --staged --config .oxlintrc.json
```

Or with `lint-staged` (and `"scan": "referenced"` if linting changed JS/TS files):

```json
{
  "*.{png,apng,jpg,jpeg}": "oxlint-plugin-slimdeer --check"
}
```

Or with `pre-commit` (`.pre-commit-config.yaml`, works in non-JS repositories too):

```yaml
repos:
  - repo: https://github.com/lndgalante/oxlint-plugin-slimdeer
    rev: v0.7.0
    hooks:
      - id: slimdeer-check
```

## 5. Caching in CI

### Option A: Commit a `cacheDir`

1. Set `"settings": { "slimdeer": { "cacheDir": ".slimdeer" } }` in `.oxlintrc.json` (or ESLint / Vite+ config).
2. Populate it once (reuses existing local measurements):
   ```bash
   npx oxlint-plugin-slimdeer --check --cache-dir .slimdeer
   ```
3. Commit `.slimdeer/` (JSON is Prettier-formatted; Biome users add `!.slimdeer` to `files.includes`).

### Option B: `actions/cache`

`npm ci` wipes `node_modules`, so restore after `npm ci` and save with `if: always()`:

```yaml
- run: npm ci
- uses: actions/cache/restore@v6
  with:
    path: node_modules/.cache/slimdeer
    key: slimdeer-${{ github.run_id }}
    restore-keys: slimdeer-
- run: npx oxlint
- uses: actions/cache/save@v6
  if: always()
  with:
    path: node_modules/.cache/slimdeer
    key: slimdeer-${{ github.run_id }}
```

In a monorepo, list each package's cache path (e.g. `packages/*/node_modules/.cache/slimdeer`). When nothing is cached yet, a `--check` step before the lint is faster, as it fills every package's cache at once instead of one package at a time. For Git LFS repositories, check out with `lfs: true`.
