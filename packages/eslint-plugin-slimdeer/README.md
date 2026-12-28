# eslint-plugin-slimdeer

An ESLint 9 and 10 flat-config plugin that flags PNG and JPEG images that could be at least 4 KiB and 10% smaller at about the same visual quality. The [Blood engine](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/engine/README.md) runs locally in WebAssembly. Linting leaves images untouched and uploads nothing.

This package is the thin ESLint-named entry point for [`oxlint-plugin-slimdeer`](https://github.com/lndgalante/oxlint-plugin-slimdeer): same rule (`slimdeer/compressible-image`), same `configs.recommended`, same cache, and the same CLI, here named `eslint-plugin-slimdeer` (`--review`, `--check`, `--flagged`, `--format webp|avif`).

[**imagelint.dev →**](https://imagelint.dev) · [**Try the interactive before/after review page →**](https://lndgalante.github.io/oxlint-plugin-slimdeer/)

## Install

```bash
npm install --save-dev eslint-plugin-slimdeer
```

## Configure (`eslint.config.mjs`)

```js
import slimdeer from "eslint-plugin-slimdeer";

export default [
  // ...your config, which parses your JSX or TypeScript
  slimdeer.configs.recommended,
];
```

The recommended config turns the rule on for the files the rest of your config lints. No config for your JSX yet? ESLint then lints no `.jsx` file, and the rule warns on nothing. Put this object before `slimdeer.configs.recommended`:

```js
  { files: ["**/*.{js,jsx}"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
```

For TypeScript, Vue, Svelte or Astro, [add a config object with its parser](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md#eslint-setup).

Verify a file ESLint actually lints. Replace `src/App.jsx` with your path.

```sh
npx eslint --print-config src/App.jsx
npx eslint .
```

Look for `slimdeer/compressible-image` at severity 1 or 2 in the effective config. Run without `--cache` so a skipped file cannot hide a changed image. Slimdeer caches the image measurements separately.

## Preview & shrink flagged images

```bash
# Visual before/after slider in your browser (with optional 1-click shrinking via --serve)
npx eslint-plugin-slimdeer --review --flagged --open --serve

```

Use this command in the folder where ESLint ran. Compare the small print at 100% and select the files you want. Commit or back up originals before applying changes. In 0.7.0, use the full `--review --flagged --lint-id …` command printed by ESLint to verify the selection. Keep `--reviewed` in commands copied from the local review page. If either check fails, repeat the lint and review.

For screenshots that only Markdown references, add a [read-only pull request check](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/check-screenshots-in-pull-requests.md).

## Full documentation

- [Main README & options](https://github.com/lndgalante/oxlint-plugin-slimdeer#readme)
- [Rule reference (`slimdeer/compressible-image`)](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md)
- [CLI & WebP/AVIF guide](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/cli.md)
- [CI & zero-install GitHub Action](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/ci.md)
