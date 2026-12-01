// This package's version, from its package.json: in the plugin's meta (index.js), --version and --json.
import { readFileSync } from "node:fs";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
