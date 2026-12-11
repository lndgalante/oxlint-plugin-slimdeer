// This package's version, from its package.json: in the plugin's meta (index.js), --version and --json.
import { readFileSync } from "node:fs";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
// The version of --json's contract (the CLI docs, JSON), which check.js's documents and the command's
// errors (bin/slimdeer.js) both start with: raised only by a change that removes, renames or retypes a
// field, or changes what one means; a new field leaves it.
export const SCHEMA = 1;
