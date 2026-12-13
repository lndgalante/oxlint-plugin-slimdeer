// The publish job runs without npm ci. Decide both tags before writing either package.
import assert from "node:assert/strict";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function newer(left, right) {
  const parts = right.split(".");
  for (const [i, value] of left.split(".").entries()) {
    if (value !== parts[i]) return BigInt(value) > BigInt(parts[i]);
  }
  return false;
}

export async function releasePlan(main, wrapper, tag, get = fetch) {
  const { version } = main;
  assert.equal(main.name, "oxlint-plugin-slimdeer");
  assert.equal(wrapper.name, "eslint-plugin-slimdeer");
  assert.equal(wrapper.version, version);
  assert.equal(wrapper.dependencies[main.name], version);
  assert.equal(tag, "v" + version);
  const [base, ...suffix] = version.split("-");
  assert.match(base, stable);
  if (suffix.length) {
    for (const id of suffix.join("-").split(".")) assert.match(id, /^(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)$/);
  }
  const channel = suffix.length ? "next" : "latest";

  const states = await Promise.all([main, wrapper].map(async ({ name }) => {
    const response = await get(`https://registry.npmjs.org/${name}`, { signal: AbortSignal.timeout(20000) });
    assert.ok(response.ok, `npm registry lookup failed for ${name} (HTTP ${response.status})`);
    const info = await response.json();
    const latest = info["dist-tags"]?.latest;
    assert.equal(info.name, name);
    assert.match(latest, stable);
    assert.equal(info.versions?.[latest]?.version, latest, `Inconsistent latest version for ${name}`);
    const published = Object.hasOwn(info.versions, version);
    if (published) assert.equal(info.versions[version].version, version);
    return { name, latest, published };
  }));
  if (channel === "latest" && states.some((s) => !s.published)) {
    for (const { name, latest } of states) {
      assert.ok(!newer(latest, version), `Refusing to move latest backwards. ${name} already serves ${latest}.`);
    }
  }
  const [first, second] = states.map(({ published }) => published ? "skip" : channel);
  return { main: first, wrapper: second };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  const plan = await releasePlan(read("../package.json"), read("../packages/eslint-plugin-slimdeer/package.json"), process.env.RELEASE_TAG);
  for (const [name, action] of Object.entries(plan)) {
    console.log(`${name} → ${action}`);
    appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${action}\n`);
  }
}
