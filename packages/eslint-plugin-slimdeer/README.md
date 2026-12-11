# eslint-plugin-slimdeer

An ESLint 9 and 10 flat-config plugin that flags PNG and JPEG images that could be at least 4 KiB and 10% smaller at about the same visual quality. Everything runs locally in WebAssembly ([slimdeer](https://github.com/heydeer/slimdeer)) — nothing is uploaded and linting never modifies your images.

This package is the thin ESLint-named entry point for [`oxlint-plugin-slimdeer`](https://github.com/lndgalante/oxlint-plugin-slimdeer): same rule (`slimdeer/compressible-image`), same `configs.recommended`, same cache, and the same CLI, here named `eslint-plugin-slimdeer` (`--review`, `--check`, `--flagged`, `--format webp|avif`).

[**imagelint.dev →**](https://imagelint.dev) · [**Try the interactive before/after review page →**](https://imagelint.dev/demo/)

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

Run ESLint without `--cache` (`npx eslint .`) so a skipped file does not hide an image change on disk. The plugin's own content-addressed image cache makes repeat runs instant.

## Preview & shrink flagged images

```bash
# Visual before/after slider in your browser (with optional 1-click shrinking via --serve)
npx eslint-plugin-slimdeer --review --flagged --open --serve

# Or shrink everything the last lint flagged in place (lossy, so commit first)
npx eslint-plugin-slimdeer --flagged
```

Run these after installing the package: they use the copy in your `node_modules`.

## Full documentation

- [Main README & options](https://github.com/lndgalante/oxlint-plugin-slimdeer#readme)
- [Rule reference (`slimdeer/compressible-image`)](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md)
- [CLI & WebP/AVIF guide](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/cli.md)
- [CI & zero-install GitHub Action](https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/ci.md)
