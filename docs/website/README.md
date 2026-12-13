# imagelint.dev homepage patch

[imagelint.dev.patch](imagelint.dev.patch) updates the HTML served at [imagelint.dev](https://imagelint.dev/). It applies to a file named `index.html` at the root of the **homepage** project. This plugin repository builds [the review demo](../../scripts/build-demo.js) separately. The patch leaves the site's existing stylesheet, image files and deployment configuration in place.

The first action runs a local image check. The first setup tab shows the complete, read-only [PR workflow](../../src/images.yml) at target 90. Copy buttons read the visible code. The editor and agent tabs distinguish a setup preview from a file change. The results section links to the [five-team pilot](../showcase.md#try-the-check-for-30-days).

## Apply to the site

Run these commands from this plugin checkout with `site` pointing to the directory containing the site's source HTML.

```sh
site=/path/to/homepage
patch="$PWD/docs/website/imagelint.dev.patch"
git -C "$site" apply --check "$patch"
git -C "$site" apply "$patch"
git -C "$site" diff -- index.html
```

The patch was tested against the public HTML fetched on 13 December 2026. Its SHA-256 before patching was `2122b7d4111d75b8f7aa128aff834ecf8d28aa4216e09d2e91945b99363b0b48`. If the site uses a template to generate HTML or has changed since that date, port the edits to the template and rebuild the site. Keep the existing build and hosting setup.

## Verify before publishing

- Run `node --test test/config-init.test.js` here. It checks that the homepage patch, CLI, README and CI guide carry the same workflow.
- Open the site preview. Check that **Add the PR check** selects the Action tab, even after visiting the editor or skill tabs. Navigate the tabs with the arrow keys, Home and End. Copy the workflow and compare it with `src/images.yml`.
- Check the local command from a clean project. Exit 0 means no findings, 1 means savings found and 2 means an incomplete check. Confirm `--init` prints setup instructions without changing the project.
- Follow the [demo link](https://lndgalante.github.io/oxlint-plugin-slimdeer/) from the navigation, hero, review and footer. Run `npm run check:demo` to compare the public command and all ten image files with a fresh build. Try the comparison slider in a browser. The [demo deployment](../../.github/workflows/pages.yml) is separate from the homepage.
- Keep the links on GitHub Pages until the custom `/demo/` route serves those same assets and a read-only command. The custom path still offered a write on 13 December.

Applying the patch locally changes one HTML file. Publishing the homepage is a separate step.
