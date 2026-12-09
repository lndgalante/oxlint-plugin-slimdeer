# Contributing

You need Node 20.19+ or 22.13+, and npm (the package checks run npm itself):

```bash
git clone https://github.com/lndgalante/oxlint-plugin-slimdeer
cd oxlint-plugin-slimdeer
npm ci
```

| Command | What it does | Time |
|---|---|---|
| `npm run test:fast` | fast unit, CLI config/git, schema and naming tests (no heavy WASM batches) | about 3 s |
| `npm test` | every test | about 100 s |
| `node --test test/tsconfig.test.js` | one test file | under a second; files that lint a project take longer, like `test/rule.test.js` at about 60 s |
| `node --test test/review.test.js` | `--review` | about 35 s |
| `node --test test/review-page.test.js` | the review page's script and markup, without a browser | under a second |
| `node --test test/lsp.test.js` | oxlint's language server, started as the Oxc extensions start it | about a second |
| `npm run lint` | oxlint on the repo's own code, failing on any warning | under a second |
| `npm run check:package` | packs the package and runs it in a fresh app with oxlint and ESLint | a few seconds |
| `node scripts/check-engine.js` | checks the engine files against `engine/provenance.json` | instant |
| `npm run bench` | the benchmark in `bench/README.md` | about a minute, after a 20 MB image download on the first run; peaks at about 3 GB of memory |
| `python3 bench/pr.py` | elapsed time and peak memory for three changed-image PR scenarios on two Linux CPUs | about 5 minutes for nine cold checks, after fetching the fixtures |

Those times are from a 16-core M3 Max. The tests compress real images with up to eight workers. CI takes 3 to 15 minutes per job.

CI runs the tests on Linux, macOS and Windows with Node 20, 22, 24 and 26, and on Linux with Node 20.19.0, the oldest supported. It tests oxlint 1.60 (the oldest supported), 1.89 (which Vite+ 1.4 brings), 1.90 and the newest, and ESLint 9.0 and 10. It also runs weekly, for new oxlint releases.

To run your clone's command, use node: `node bin/slimdeer.js --check example` from the root, or `node ../bin/slimdeer.js` inside `example/`. There, `npx oxlint-plugin-slimdeer` runs the published version instead, because `example/` has its own package.json. To look at the review page while you work on it, run `node bin/slimdeer.js --review example --open` from the root: it writes the page to the root's `node_modules/.cache/slimdeer/review/index.html` and opens it. Without `--open`, it prints the page's address.

When behavior or options change, update README.md, docs/rules/compressible-image.md, docs/cli.md, docs/webp-avif.md, docs/ci.md, skills/oxlint-plugin-slimdeer/SKILL.md, src/index.d.ts and the `--help` text in bin/slimdeer.js.

## The engine

Don't edit `engine/` by hand. It is [slimdeer](https://github.com/heydeer/slimdeer)'s WebAssembly build with AVIF output, rebuilt from pinned source: see [engine/README.md](engine/README.md). An engine that writes other PNG, JPEG, WebP or AVIF files needs a new cache identity, and every image is then measured again ([the cache's identity](engine/README.md#the-caches-identity)). Note any engine change in the release notes. An error that says "a bug in HeyDeer's slimdeer engine" is reported to [slimdeer](https://github.com/heydeer/slimdeer/issues); fixes to the rule or the command come here. `src/known.js` names the bugs already reported, which the lines then say plainly instead: with a new engine, `test/known.test.js` fails until you try its images again and drop the bugs the engine fixes.

## Releasing

The package's new name needs its trusted publisher added on npmjs.com (the release workflow and the `npm` environment, with `npm publish` allowed) right before the next release's tag is pushed; 0.6.0 itself was published by hand.

Right after oxlint-plugin-slimdeer 0.6.0 is published, publish the old name's last version: run `npm publish` in `legacy/oxlint-plugin-pngdeer`, then check that `npm view oxlint-plugin-pngdeer dist-tags.latest` prints 0.6.0. The rule docs' "Moving from oxlint-plugin-pngdeer" counts on it: without it, `npx oxlint-plugin-pngdeer` still runs 0.5.0, and no dependency bot offers the version that says the package moved.

1. Set the version in package.json, package-lock.json, and packages/eslint-plugin-slimdeer/package.json (`npm version <version> --no-git-tag-version` updates all three). Write `docs/releases/<version>.md`, and add the version to CHANGELOG.md with the release date in place of "(unreleased)". If `SCHEMA` in src/check.js went up, the notes' first line says so, as the CLI docs' [JSON](docs/cli.md#json) section promises.
2. Push to main and wait for CI to pass on that commit.
3. Push the tag `v<version>`. The release workflow checks that CI passed on that commit, that the tag matches package.json, that the notes file exists and that CHANGELOG.md dates the version (prereleases aside). It then publishes to npm with provenance, checks the package npm serves, and creates the GitHub Release from the notes file. A prerelease like `v1.2.3-rc.1` goes out under npm's `next` tag.

If a tag published but a later step failed, run the Release workflow by hand (Actions > Release > Run workflow) with that tag. It runs the checks, verifies the published package and creates the GitHub Release, and never publishes.
