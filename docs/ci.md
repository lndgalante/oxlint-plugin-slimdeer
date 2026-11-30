# CI and Pull Requests

Use `oxlint-plugin-slimdeer` in CI either through your linter (inline annotations on PR diffs) or via `--check` (works on all images, including CSS/HTML/Markdown, with zero linter config).

## 1. Fast PR-only check (no committed cache needed)

On large repositories, `--since` checks only PNGs and JPEGs added or changed in the pull request, using `--config .oxlintrc.json` to reuse your rule's `exclude` and `target`:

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
      - run: npx oxlint-plugin-slimdeer --check --since "origin/${{ github.base_ref }}" --config .oxlintrc.json
```

Exit code `1` fails the job when a PR introduces a heavy image; `0` passes cleanly when no image was changed or all changed images are already compact. On memory-constrained or shared runners, add `--jobs 2` (or set `SLIMDEER_JOBS=2`).

## 2. PR summary comment (bypasses GitHub's 10-annotation limit)

GitHub Actions caps inline annotations at 10 warnings per step, and job summaries live on the Actions tab. To post or update a compact table directly on the PR whenever heavy images are added:

```yaml
# .github/workflows/images-comment.yml
name: Image size check
on: pull_request
permissions:
  contents: read
  pull-requests: write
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
      - name: Measure changed images
        id: slimdeer
        run: |
          set +e
          npx oxlint-plugin-slimdeer --check --json --since "origin/${{ github.base_ref }}" > slimdeer.json
          echo "code=$?" >> "$GITHUB_OUTPUT"
      - name: Comment on PR
        if: steps.slimdeer.outputs.code == '1'
        uses: actions/github-script@v7
        with:
          script: |
            const fs = require("node:fs");
            const data = JSON.parse(fs.readFileSync("slimdeer.json", "utf8"));
            const marker = "<!-- slimdeer-pr-check -->";
            const rows = data.images.slice(0, 20).map((img) =>
              `| \`${img.file}\` | ${(img.original / 1000).toFixed(1)} kB | ${(img.compressed / 1000).toFixed(1)} kB | -${img.percent}% | ${img.quality ?? "lossless"} |`
            ).join("\n");
            const body = [
              marker,
              `### Heavy images in this PR (${data.totals.images} could save ${(data.totals.saved / 1000).toFixed(1)} kB, -${data.totals.percent}%)`,
              "",
              "| Image | Now | After | Saves | Quality |",
              "|---|---:|---:|---:|---:|",
              rows,
              "",
              "Preview locally before shrinking:",
              "```bash",
              `npx oxlint-plugin-slimdeer --review --since origin/${context.payload.pull_request.base.ref} --open`,
              "```",
            ].join("\n");
            const { data: comments } = await github.rest.issues.listComments({
              ...context.repo, issue_number: context.issue.number,
            });
            const existing = comments.find((c) => c.body?.includes(marker));
            if (existing) {
              await github.rest.issues.updateComment({ ...context.repo, comment_id: existing.id, body });
            } else {
              await github.rest.issues.createComment({ ...context.repo, issue_number: context.issue.number, body });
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

Check only staged PNGs and JPEGs before committing:

```bash
npx oxlint-plugin-slimdeer --check --staged --config .oxlintrc.json
```

Or with `lint-staged` (and `"scan": "referenced"` if linting changed JS/TS files):

```json
{
  "*.{png,apng,jpg,jpeg}": "oxlint-plugin-slimdeer --check"
}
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
