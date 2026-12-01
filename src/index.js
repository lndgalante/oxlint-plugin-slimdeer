import { RULE } from "./options.js";
import compressibleImage from "./rule.js";
import { VERSION } from "./version.js";

const plugin = {
  // ESLint's --cache keys on the plugin's version, so a new version (and engine) is linted afresh
  meta: { name: "slimdeer", version: VERSION },
  rules: { "compressible-image": compressibleImage },
};

// No `files`: it runs on the files the rest of the config lints, so it never pulls in JSX or
// TypeScript the config can't parse. oxlint ignores it.
plugin.configs = {
  recommended: {
    name: "slimdeer/recommended",
    plugins: { slimdeer: plugin },
    rules: { [RULE]: "warn" },
  },
};

export default plugin;
