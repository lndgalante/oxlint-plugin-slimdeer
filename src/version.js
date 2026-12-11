// This package's version, from its package.json: in the plugin's meta (index.js), --version and --json.
import { readFileSync } from "node:fs";

export const VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
// The version of --json's contract (the CLI docs, JSON), which every document it prints starts with
// (check.js, -o's in shrinks.js, the errors in bin/slimdeer.js): raised only by a change that removes,
// renames or retypes a field, or changes what one means; a new field leaves it.
export const SCHEMA = 1;
