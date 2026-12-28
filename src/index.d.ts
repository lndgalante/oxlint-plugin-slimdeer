/**
 * Options of the `slimdeer/compressible-image` rule (docs/rules/compressible-image.md).
 * In srcSet strings, commas inside a URL belong to that URL, including in local filenames.
 */
export interface CompressibleImageOptions {
  /** Report only savings of at least this many bytes. Default 4096. */
  minSavedBytes?: number;
  /** ...and of at least this percent of the file. Default 10. */
  minSavedPercent?: number;
  /**
   * The SSIMULACRA2 score to keep, 0-100, or "auto" (per image, between 70 and 90). Default "auto".
   * The flagged list identifies the measured bytes at this target even if the CLI overrides it.
   */
  target?: "auto" | number;
  /** When to measure images not in the cache. Default "auto". */
  measure?: "auto" | "always" | "never";
  /** Measure all project images or only images named by linted files. Default "project". */
  scan?: "project" | "referenced";
  /**
   * How project images not referenced in linted JS/TS files (e.g. CSS, HTML, Markdown) are handled
   * when `scan` is `"project"`: `"summary"` lists them in the summary only, `"flag"` also includes
   * them in `--flagged`, and `"error"` includes them in `--flagged` and exits 1. Default `"summary"`.
   */
  unreferenced?: "summary" | "flag" | "error";
  /**
   * Excluded image files or directories, relative to the project root; supports *, ** and ?. Default [].
   * In a project that depends on gatsby, public/ (its build output) is excluded too, unless
   * settings.slimdeer.publicDirs includes "public".
   */
  exclude?: string[];
}

/** `settings.slimdeer`, shared by every file. */
export interface SlimdeerSettings {
  /**
   * Folders where "/x.png" paths are looked up: in the linted file's folder and each folder above it,
   * nearest first, up to the project root, then in the root. One may lead out of the package, to the
   * app that serves its images: "../../apps/web/public". Default ["public", "static"], or ["static"]
   * in a project that depends on gatsby.
   */
  publicDirs?: string[];
  /** Path prefixes and the folders they stand for, from the project root or absolute. Default: the project's tsconfig/jsconfig paths, else { "@/": "src/", "~/": "src/" }. */
  aliases?: Record<string, string | string[]>;
  /** Source links in --check --github summaries, read with --config. */
  documentation?: {
    /** Site prefix before a public image URL, for example /docs/. */
    basePath?: string;
    /** MDX components with static image props or a literal light/dark src pair. */
    components?: string[];
  };
  /** Where results are kept, relative to the project root: a folder you can commit. Default node_modules/.cache/slimdeer. */
  cacheDir?: string;
}

// Shaped like an ESLint plugin, so `plugins: { slimdeer }` and `slimdeer.configs.recommended`
// type-check in eslint.config.ts and typescript-eslint configs, without depending on eslint's own
// types (ESLint is optional).
export interface SlimdeerPlugin {
  meta: { name: "slimdeer"; version: string };
  rules: {
    "compressible-image": {
      meta: {
        type: "suggestion";
        docs: { description: string; recommended: boolean; url: string };
        messages: Record<string, string>;
        schema: object[];
        defaultOptions: [Required<CompressibleImageOptions>];
      };
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      create(context: any): Record<string, (node: any) => void>;
    };
  };
  /** For ESLint: turns the rule on for the files the rest of the config lints. */
  configs: {
    recommended: {
      name: "slimdeer/recommended";
      plugins: { slimdeer: SlimdeerPlugin };
      rules: { "slimdeer/compressible-image": "warn" };
    };
  };
}

declare const plugin: SlimdeerPlugin;
export default plugin;
