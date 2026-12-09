// Keeps packages/eslint-plugin-slimdeer/package.json in lockstep with the root package.json version
// whenever `npm version <version> --no-git-tag-version` runs.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const { version } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const wrapperPath = join(root, "packages", "eslint-plugin-slimdeer", "package.json");
const wrapper = JSON.parse(readFileSync(wrapperPath, "utf8"));
wrapper.version = version;
wrapper.dependencies["oxlint-plugin-slimdeer"] = version;
writeFileSync(wrapperPath, `${JSON.stringify(wrapper, null, 2)}\n`);
