# Framework & Documentation Site Recipes

Different frameworks handle images differently: some re-encode imported assets at build or request time, while serving `public/` or `static/` files untouched byte-for-byte. This guide shows how to configure `oxlint-plugin-slimdeer` (or `eslint-plugin-slimdeer`) so it catches every unoptimized image visitors actually download without double-compressing assets your framework already converts.

**`.astro`, `.vue` and `.svelte` files under oxlint:** oxlint gives a JS plugin only the file's script block (an Astro file's frontmatter), so an image that only the markup names, like `<img src="/hero.png">`, gets no warning in the editor or the lint output. The lint's summary still lists it, with the file that names it, and with `"unreferenced": "flag"`, `--flagged` and `--review --flagged` include it. Use `"unreferenced": "flag"` in these projects, as the configs below do. `"flag"` never fails the lint: to block such images in CI, use `"unreferenced": "error"`, which also adds them to `--flagged`. Under ESLint, markup gets its warnings with `vue-eslint-parser`, `svelte-eslint-parser` or `astro-eslint-parser`, which the ESLint plugins for Vue, Svelte and Astro set up.

---

## Astro & Starlight

In Astro, images imported from `src/assets/` and rendered with `<Image>` or `<Picture>` (from `astro:assets`) or `getImage()` are re-encoded at build time unless `image.service.entrypoint` is `"astro/assets/services/noop"`. Images in **`public/`** (Open Graph cards, favicons, screenshots referenced as `/hero.png`, and plain `<img src="...">` tags) are **copied untouched to production**.

- **Automatic detection:** The rule lints the frontmatter, and reads the template markup to tell how an imported image is used. When every use of an imported image goes through `astro:assets`, the warning notes that Astro re-encodes it for visitors. An image only the markup names, like a path into `public/` (`<Image src="/hero.png" />` or `<img src="/hero.png" />`), gets no warning under oxlint (see above): the summary lists it, and `"unreferenced": "flag"` adds it to `--flagged`. Astro doesn't optimize `public/` files, so these are the ones visitors download as committed.
- **Recommended `.oxlintrc.json` (focus strictly on `public/` and unoptimized uses):**

```json
{
  "jsPlugins": ["oxlint-plugin-slimdeer"],
  "rules": {
    "slimdeer/compressible-image": ["warn", {
      "exclude": ["src/assets/**"],
      "unreferenced": "flag"
    }]
  }
}
```

Setting `"unreferenced": "flag"` ensures images in `public/` that are only referenced from `.astro` markup or `.md` / `.mdx` docs (common in Starlight) are included in `npx oxlint-plugin-slimdeer --flagged` and `--review --flagged`.

---

## Vite & React / Vue / Preact / Solid

Vite copies **`public/`** verbatim and hashes imported `src/assets/*.png` / `*.jpg` files **without** compressing or converting them (unless you explicitly add a transform query with `vite-imagetools`). Every byte saved in `public/` or `src/assets/` directly reduces browser transfer size.

```bash
npx oxlint-plugin-slimdeer --init --write
```

- **`vite-imagetools` users:** Imports with transform directives (such as `import hero from "./hero.png?w=800&format=webp"` or `?webp`) are recognized automatically by the rule, which notes that `vite-imagetools` re-encodes them. Plain imports without transform queries still get normal warnings.

---

## SvelteKit

SvelteKit serves `static/` and standard imported PNG/JPEG files as committed unless you pass them through `@sveltejs/enhanced-img` (`<enhanced:img src={hero} />` or `import hero from "./hero.png?enhanced"`).

- **Automatic detection:** In projects that depend on `@sveltejs/enhanced-img`, the rule recognizes `?enhanced` query imports, imports with transform directives like `?w=800&format=webp`, and `.svelte` `<enhanced:img>` template usage. An image only the markup names (`<img src="/hero.png">`) gets no warning under oxlint (see above), so `"unreferenced": "flag"` adds it to `--flagged`.
- **Recommended `.oxlintrc.json`:**

```json
{
  "jsPlugins": ["oxlint-plugin-slimdeer"],
  "settings": {
    "slimdeer": {
      "publicDirs": ["static"]
    }
  },
  "rules": {
    "slimdeer/compressible-image": ["warn", { "unreferenced": "flag" }]
  }
}
```

---

## Next.js

`next/image` re-encodes images on demand **unless** `images: { unoptimized: true }` is set in `next.config.*` (common for static exports on Cloudflare Pages or GitHub Pages) or `unoptimized` is passed on `<Image unoptimized />`. Meanwhile, **`public/` Open Graph images, plain `<img>` tags, CSS `url(...)` backgrounds, and raw files linked externally** are served as committed.

- **Automatic detection:**
  - The rule reads `next.config.{js,mjs,cjs,ts,mts}`: if `images.unoptimized` is `true`, warnings treat `<Image>` like a direct download.
  - App Router metadata files (`app/**/opengraph-image.png`, `twitter-image.jpg`, `icon.png`, `apple-icon.png`) are recognized as framework-used rather than unused.
- **Recommended setup:** Keep the rule enabled to catch `public/` assets, `unoptimized` images, and oversized multi-megabyte originals committed to git, or exclude folders dedicated exclusively to `next/image` if you only want browser-transfer warnings.

---

## Nuxt & Vue

In Vue 3 and Nuxt, standard `<img>` tags and `public/` files are served as committed, while `<NuxtImg>` and `<NuxtPicture>` from `@nuxt/image` re-encode images unless `provider="none"` is set on the tag or in `nuxt.config.*`.

- **Automatic detection:** When `oxlint` lints `.vue` script blocks, the rule reads the `<template>` block to tell how an imported image is used (including Vue 3.4+ `:src` same-name shorthand), and `nuxt.config.*` (`image.provider: "none"`). An image only the template names (`<img src="/hero.png">`) gets no warning under oxlint (see above), nor does any image of a `.vue` file without a `<script>` block. With ESLint and `vue-eslint-parser` (which `eslint-plugin-vue` sets up), template strings and attributes get their warnings too.
- **Recommended `.oxlintrc.json`:**

```json
{
  "jsPlugins": ["oxlint-plugin-slimdeer"],
  "rules": {
    "slimdeer/compressible-image": ["warn", { "unreferenced": "flag" }]
  }
}
```

---

## Docusaurus, MkDocs, Hugo, Jekyll & Non-JS Docs

Documentation sites store screenshots and diagrams in `static/img/`, `docs/`, or `assets/` and reference them primarily from Markdown—often in Python, Go, Rust, or Ruby repositories with **no `package.json` at all**.

Add the zero-install GitHub Action to check only the PNGs and JPEGs touched by a pull request, and annotate the PR diff. Findings leave the job green until you set `fail-on-findings: "true"`; the [CI guide](ci.md#0-zero-install-github-action) has the other options, such as a summary comment on the PR.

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

Locally, contributors can inspect and shrink screenshots before pushing with zero setup:

```bash
npx oxlint-plugin-slimdeer --review --since origin/main --target 90 --open --serve
```
