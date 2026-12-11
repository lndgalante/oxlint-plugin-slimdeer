# CI and Pull Requests

Use `oxlint-plugin-slimdeer` in CI through the built-in GitHub Action (zero `npm install`, works in any language's repo), via `--check`, or through your linter.

## 0. Zero-install GitHub Action

Runs directly from the bundled WebAssembly engine with no `package.json` or `npm ci` required, annotating changed PNGs and JPEGs on PR diffs, writing a Job Summary, and optionally maintaining a sticky PR comment (`comment: "true"`):

```yaml
# .github/workflows/slimdeer.yml
name: Images
on: pull_request
permissions:
  contents: read
  pull-requests: write # only needed when comment: "true"
jobs:
  images:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: lndgalante/oxlint-plugin-slimdeer@v0
        with:
          comment: "true"
```

*(Pin `@v0` to track stable `0.x` releases automatically, or pin an exact release tag or commit SHA.)*

The default checkout is enough: the action fetches the one commit it compares with. On `pull_request`, it checks what the pull request changes, its merge commit against the base branch it merges into (`HEAD^1..HEAD`), however far the base moved since the branch was made. On `push`, it checks the pushed commits (from `github.event.before`), and on `merge_group`, the group's (from its `base_sha`). Elsewhere, or for a new branch's first push, it checks every image and says so in a notice. The `since` input picks another ref, or `all`. It needs `node` on the runner, which GitHub-hosted runners have; elsewhere, add `actions/setup-node` first.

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
    rev: v0.6.10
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

In a monorepo, list each package's cache path (e.g. `packages/*/node_modules/.cache/slimdeer`). For Git LFS repositories, check out with `lfs: true`.
