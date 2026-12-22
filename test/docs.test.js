// The options, flags and Action inputs the docs must name: each test lists the ones missing.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DEFAULTS, SCHEMA } from "../src/options.js";
import { plugin } from "./helpers.js";

const read = (file) => readFileSync(join(plugin, file), "utf8").replaceAll("\r\n", "\n");

test("the rule page and index.d.ts give every option with its default", () => {
  const page = read("docs/rules/compressible-image.md");
  const types = read("src/index.d.ts");
  assert.deepEqual(Object.keys(DEFAULTS).sort(), Object.keys(SCHEMA[0].properties).sort());
  const example = /^"slimdeer\/compressible-image": \["warn", (\{.*\})\]$/m.exec(page)[1];
  assert.deepEqual(JSON.parse(example), DEFAULTS, "the rule page's example");
  for (const [option, value] of Object.entries(DEFAULTS)) {
    const written = JSON.stringify(value);
    assert.ok(page.includes(`\n| \`${option}\` | \`${written}\` |`), `the rule page's table: ${option}, default ${written}`);
    const comment = types.split(`\n  ${option}?:`)[0].split("/**").pop().replaceAll("`", "");
    assert.ok(comment.includes(`Default ${written}.`), `src/index.d.ts: ${option}, default ${written}`);
  }
});

test("--help and docs/cli.md name every flag", () => {
  const cli = join(plugin, "bin", "slimdeer.js");
  const tables = read("bin/slimdeer.js").split("\nconst SWITCHES")[1].split("\nconst LONG")[0];
  const flags = tables.match(/"--?[a-z-]+"(?=[:,\]])/g).map((flag) => flag.slice(1, -1));
  assert.ok(flags.includes("-o") && flags.includes("--check") && flags.includes("--version"), flags.join(" "));
  const places = { "--help": spawnSync(process.execPath, [cli, "--help"], { encoding: "utf8" }).stdout, "docs/cli.md": read("docs/cli.md") };
  for (const [place, text] of Object.entries(places)) {
    assert.deepEqual(flags.filter((flag) => !new RegExp(`(?<![\\w-])${flag}(?![\\w-])`).test(text)), [], `missing from ${place}`);
  }
});

test("docs/ci.md names every input of the Action", () => {
  const inputs = read("action.yml").split("\ninputs:\n")[1].split("\noutputs:\n")[0].match(/^ {2}[a-z-]+(?=:$)/gm).map((name) => name.trim());
  assert.ok(inputs.includes("fail-on-findings"), inputs.join(" "));
  const guide = read("docs/ci.md");
  // as code, or as a line of a workflow: a word of the prose, or the command's --jobs, isn't the input
  assert.deepEqual(inputs.filter((name) => !new RegExp(`(?:\`|^ +)${name}(?:\`|:)`, "m").test(guide)), []);
});
