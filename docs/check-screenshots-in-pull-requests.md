# Check screenshots in GitHub pull requests

A new screenshot can make a page heavier. Before merging, see how much smaller the image could be, open the page that uses it and compare the small print yourself. The check runs on the GitHub runner with read-only permissions. Neither the Action nor the local check uploads an image to a compression service.

[Guía en español](es/revisar-imagenes-en-pull-requests.md) · [Watch the 30-second example](https://lndgalante.github.io/oxlint-plugin-slimdeer/videos/screenshot-review.mp4) · [Compare five examples](https://lndgalante.github.io/oxlint-plugin-slimdeer/) · [Try the 30-day pilot](showcase.md#try-the-check-for-30-days)

## Try one screenshot first

From a checkout with Node 20.19+ or 22.12+, replace the example path with a PNG or JPEG in your project. Run the commands separately. The first `npx` invocation may download the package.

```sh
npx oxlint-plugin-slimdeer --check docs/images/billing.png --target 90
npx oxlint-plugin-slimdeer --review docs/images/billing.png --target 90 --open
```

The check exits **1 when it finds savings**, **0 when nothing qualifies**, and **2 when it cannot finish**. Review opens only if there is something to compare. A high score can still hide a blurry label. At **100%**, drag the divider across the smallest text and hold **Space** to see the original. Try **200%** on thin lines. If in doubt, keep the original.

With a full Git history, try the past month on your default branch. This POSIX shell snippet checks the net change between two commits. It misses screenshots added and removed in between. Ask how many separate pull requests changed the files.

```sh
base=$(git rev-list -1 --before="30 days ago" HEAD)
if [ -n "$base" ]; then
  npx oxlint-plugin-slimdeer --check --since "$base..HEAD" --target 90
else
  echo "No commit that old is available. Check one screenshot or fetch more history."
fi
```

## Add the read-only workflow

Run `npx oxlint-plugin-slimdeer --init --ci` to preview the workflow below. Add `--write` to create `.github/workflows/images.yml` if it’s missing. Open a pull request with a changed screenshot. No lint config or project install is required.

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
      - uses: lndgalante/oxlint-plugin-slimdeer@v1
        with:
          target: "90"
          fail-on-findings: "false"
```

Look for the annotation on the diff and open **Actions → Image review → Summary**. This workflow keeps the job green on findings and fails an incomplete check. Leave `fail-on-findings: "false"` in place during the trial. The Action itself defaults to failing when it finds savings. [Other setups, including Git LFS and comments](ci.md)

## Read a real result in 30 seconds

Here is the savings table from running `node ../bin/slimdeer.js --check --github --target 90` inside this repository's `example/` folder. Four of six files qualified, saving a potential 236,525 bytes.

| Image | Now | After | Saves | Quality |
| --- | ---: | ---: | ---: | ---: |
| [`src/assets/diagram.png`](../example/src/assets/diagram.png) | 248 kB | 62 kB | 186 kB | 90 |
| [`public/photo.jpg`](../example/public/photo.jpg) | 235 kB | 193 kB | 42 kB | 90 |
| [`public/unused-fire.png`](../example/public/unused-fire.png) | 13 kB | 8.1 kB | 4.5 kB | 90 |
| [`src/assets/crystal-ball.png`](../example/src/assets/crystal-ball.png) | 35 kB | 31 kB | 4.2 kB | lossless |

The [30-second walkthrough](https://lndgalante.github.io/oxlint-plugin-slimdeer/videos/screenshot-review.mp4) shows this check and the actual preview in an earlier version, so its numbers differ. It has on-screen text and no audio. Video compression can change fine details. Use the local comparison to judge quality.

1. **Pick a file.** Start with the largest saving. The [diagram](../example/src/assets/diagram.png) has tiny labels and fine lines.
2. **Check the small print.** In this checkout run `node bin/slimdeer.js --review example/src/assets/diagram.png --target 90 --open`. Compare the 247,698-byte original with the 61,876-byte preview at 100%. For a transparent diagram, choose **White** behind the image to read dark labels. These are local file sizes. A site that re-encodes images may deliver different bytes.
3. **Keep the original when needed.** The [509,372-byte hero](../example/public/hero.png) missed 90, so it stays out of this list. The hosted demo uses Auto and includes it. Leave the originals alone until you choose a result.

On your own PR, work on the contributor branch with the same files. Commit or back up originals before any lossy write. Select only the cards you approve and copy the **whole** command from the local review page. Run your site and check the labels at their rendered size. Include the before and after sizes in your PR.

## Link from a finding to the page

**In 0.7.0 and later.** The **Where** column links to a matching Markdown, MDX or CSS line. In a report with more than three findings, **Review the biggest three** opens a smaller selection. The rest of the table stays available.

For Markdown such as `![Billing](../images/billing.png)`, no setting is needed. For a docs site mounted at `/docs/` that uses a custom component, add `config: ".oxlintrc.json"` under the Action's `with`. Merge this into your existing settings or create a JSON file for the check.

```json
{
  "settings": {
    "slimdeer": {
      "aliases": { "~/": "src/" },
      "documentation": {
        "basePath": "/docs/",
        "components": ["Image", "Screenshot"]
      }
    }
  }
}
```

In a `.mdx` file this maps the two URLs to `public/images/billing.png` and `public/images/billing-dark.png`. The Markdown alias maps to `src/assets/settings.png`.

```mdx
<Screenshot
  src="/docs/images/billing.png"
  darkSrc="/docs/images/billing-dark.png"
/>

![Settings](~/assets/settings.png)
```

Keep only settings your site uses. [How source links, thresholds and Git scope work](ci.md#which-changes-count)

## After the first PR

- **Too many small suggestions?** First limit the Action to `paths: "docs/images"`, adjusting the folder to your site. In 0.7.0, try `min-saved-bytes: "32768"` if the team still wants fewer findings. Some PRs will drop out entirely.
- **Want earlier feedback?** [Use ESLint](../packages/eslint-plugin-slimdeer/README.md) or [Oxlint](../README.md#quick-start-with-oxlint) on code that imports images. Keep the Action for screenshots referenced only by Markdown.
- **Did it help twice?** [Share one change you accepted and one you passed on](showcase.md#try-the-check-for-30-days). Leave out private paths and images.
