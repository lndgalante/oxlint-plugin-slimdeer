# Contributing

You need Node 20.19+ or 22.13+, and npm (the package checks run npm itself):

```bash
git clone https://github.com/lndgalante/oxlint-plugin-slimdeer
cd oxlint-plugin-slimdeer
npm ci
```

| Command | What it does | Time |
|---|---|---|
| `npm run test:fast` | quick tests of the parts that rarely run the engine: text, scans, paths, `--json`, the docs | about 3 s |
| `npm test` | every test | about 100 s |
| `node --test test/tsconfig.test.js` | one test file | under a second; files that lint a project take longer, like `test/rule.test.js` at about 60 s |
| `node --test test/review.test.js` | `--review` | about 35 s |
| `node --test test/review-page.test.js` | the review page's script and markup, without a browser | under a second |
| `node --test test/lsp.test.js` | oxlint's language server, started as the Oxc extensions start it | about a second |
| `npm run lint` | oxlint on the repo's own code, failing on any warning | under a second |
| `npm run check:package` | packs the package and runs it in a fresh app with oxlint and ESLint | about 20 s |
| `node scripts/check-engine.js` | checks the engine files and runtime against `engine/provenance.json` | instant |
| `npm run check:codecs` | decodes the final PNG, APNG, JPEG, WebP and AVIF files with FFmpeg and checks color and transparency | optional, about 10 s with FFmpeg 9.1 |
| `npm run bench:blood -- --size small --runs 1` | compares Blood with the previous engine in memory and under Oxlint | depends on corpus and hardware |
| `npm run bench:engines` | [three-way benchmark](bench/engines/README.md) including the FTLC pilot after `npm run build:engines` | depends on corpus and hardware |
| `npm run bench` | the benchmark in `bench/README.md` | about a minute, after a 20 MB image download on the first run; the first lint peaks at about 1.3 GB of memory |
| `python3 bench/pr.py` | elapsed time and peak memory for three changed-image PR scenarios on two Linux CPUs | about 5 minutes for nine cold checks, after fetching the fixtures |

Those times are from a 16-core M3 Max. The tests compress real images with up to eight workers. CI takes 3 to 17 minutes per job.

CI runs the tests on Linux, macOS and Windows with Node 20, 22, 24 and 26, and on Linux with Node 20.19.0, the oldest supported. It tests oxlint 1.60 (the oldest supported), 1.89 (which Vite+ 1.4 brings), the version package.json pins and the newest, and ESLint 9.0, the pinned 10 and the newest below 11. It also runs weekly, for new oxlint and ESLint releases. When GitHub had no runner for a job and nothing else failed, the Retry CI workflow starts that job again, up to 3 attempts in all.

To run your clone's command, use node: `node bin/slimdeer.js --check example` from the root, or `node ../bin/slimdeer.js` inside `example/`. There, `npx oxlint-plugin-slimdeer` runs the published version instead, because `example/` has its own package.json. To look at the review page while you work on it, run `node bin/slimdeer.js --review example --open` from the root: it writes the page to the root's `node_modules/.cache/slimdeer/review/index.html` and opens it. Without `--open`, it prints the page's address.

When behavior or options change, update README.md, docs/rules/compressible-image.md, docs/cli.md, docs/webp-avif.md, docs/ci.md, skills/oxlint-plugin-slimdeer/SKILL.md, src/index.d.ts and the `--help` text in bin/slimdeer.js.

## The engine

Edit the search in `scripts/engine/blood/` or the codec adapter in `scripts/engine/codecs/`. The [engine guide](engine/README.md) describes their interface. Run `node scripts/build-engine.js --install` to build twice, compare the results and generate the files in `engine/` and the [cache identity](engine/README.md#the-caches-identity). Review changes to the output fixtures and benchmark results before updating the snapshots. Note the one-time cache refill in the release notes.

Please file repeatable engine problems here. Include the image, target, format, package version, Node version, and whether the failure persists with `--jobs 1`. Share only images you have permission to publish. Use the [private reporting process](SECURITY.md) for sensitive reports.

## Releasing

Each release publishes two packages at the same version: oxlint-plugin-slimdeer, and the ESLint-named wrapper eslint-plugin-slimdeer in `packages/`, which pins it exactly. Both name the release workflow and the `npm` environment as their trusted publisher on npmjs.com (Settings > Trusted publishing). A trusted publisher that hasn't published within 2 days of being added expires, so add a missing one right before pushing the tag. The main package's needs only `npm stage publish`, which npm always allows: with `npm publish` turned off there, npm refuses a release that skips step 5. The wrapper's needs `npm publish`. The `npm` environment waits for the owner's approval before it publishes, and only a `v*.*.*` tag can deploy to it. A ruleset lets only repository admins create, move or delete `v*.*.*` tags. The floating Action tag of each major (`v1`) isn't covered: the workflow creates and moves it.

1. Set the version in package.json, package-lock.json, and packages/eslint-plugin-slimdeer/package.json (`npm version <version> --no-git-tag-version` updates all three). Write `docs/releases/<version>.md`, and add the version to CHANGELOG.md with the release date in place of "(unreleased)". If `SCHEMA` in src/version.js went up, the notes' first line says so, as the CLI docs' [JSON](docs/cli.md#json) section promises.
2. Push to main and wait for CI to pass on that commit.
3. Push the tag `v<version>`. The release workflow checks that CI passed on that commit, that the tag matches both package.json files, that the notes file exists and that CHANGELOG.md dates the version (prereleases aside), and runs the tests and the package check.
4. Approve the `npm` deployment (Actions > the Release run > Review deployments). The workflow then stages oxlint-plugin-slimdeer on npm with provenance, where nobody can install it yet.
5. Approve the staged version on npm with 2FA within an hour: in the Staged Packages tab on npmjs.com, or with `npm stage approve <stage-id>` in your own terminal (the job's log shows the id, and so does `npm stage list oxlint-plugin-slimdeer`). The workflow sees npm serve it, publishes the wrapper, checks what npm serves for both, creates the GitHub Release from the notes file (which opens a discussion under Announcements), and points the tag of its major (`v1`) at the release. A prerelease like `v1.2.3-rc.1` goes out under npm's `next` tag and leaves that tag alone.

Every release of the main package needs step 5, so never run `npm publish` for it. pnpm ranks a version approved with 2FA above one from trusted publishing alone, and its [`trustPolicy: no-downgrade`](https://pnpm.io/settings/dependency-resolution#trustpolicy) refuses a version that ranks below an earlier one. 0.6.0 was approved, so projects with that setting can't install 0.6.1 to 0.7.0, and one release without the approval would bring that back. The wrapper has no approved version, so it goes out without one. To check a release, `npm view oxlint-plugin-slimdeer@<version> _npmUser --json` shows an `approver`.

If the hour ran out, approve the version on npm first, then use "Re-run failed jobs" (GitHub allows it for 30 days after the first run) and approve the `npm` deployment again: the main package is skipped because npm has it, and the wrapper is published. Until that run ends, eslint-plugin-slimdeer and `v1` stay at the previous release, so a fix in the Action hasn't reached `@v1` users. A new major has no such tag before that, so the `@v1` in the README and guides fails until the run ends: finish it the same day. npm refuses to stage a version twice, so to stage it again, first remove it with `npm stage reject <stage-id>`. To drop a release, reject its staged version and cancel the run. Never approve one older than npm's `latest`: a staged version keeps the tag it was staged with, and approving applies it.

If the wrapper didn't publish, fix the cause (usually its trusted publisher) and use "Re-run failed jobs". If both packages published but a later step failed, run the Release workflow by hand (Actions > Release > Run workflow) with that tag. It verifies the published packages and creates the GitHub Release if needed. A manual run does not publish packages.

The publish job serializes npm releases. Before either upload, `scripts/release-plan.js` checks both public npm records, verifies the wrapper pin and skips exact versions already present. A registry failure, inconsistent metadata or an older unpublished stable version stops the job. Check both `latest` tags before retrying. A partial release can resume if the missing package is still safe to publish. No credentials are needed for the read-only lookups.

A stable release can advance its major Action tag when the new commit descends from the old one. Rerunning an older release leaves the newer tag alone. Investigate a version or history mismatch before considering a separate manual rollback.

### Check the public instructions

- Run `npm run check:published` at the released commit. It installs both exact versions into a temporary project, compiles the API types and runs the CLI, rule, workflow preview and wrapper-only setup. Compare `npm view oxlint-plugin-slimdeer version` and `npm view eslint-plugin-slimdeer version` with the intended stable release.
- For a stable release, check `git ls-remote --tags origin refs/tags/v1` against the intended stable commit. Check the hook tag in [the CI guide](docs/ci.md) and remove pending-release labels only for features people can install.
- Run `npm run check:demo` to verify the served page and every original and preview against a fresh build. Compare the [homepage instructions](docs/website/README.md) and [demo](https://lndgalante.github.io/oxlint-plugin-slimdeer/) with the installed CLI. Verify the copy buttons, complete workflow and available quality controls. The homepage and demo have separate deployment paths.
