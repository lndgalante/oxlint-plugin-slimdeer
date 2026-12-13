import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { releasePlan } from "../scripts/release-plan.js";

const root = "oxlint-plugin-slimdeer";
const companion = "eslint-plugin-slimdeer";

function packages(version) {
  return [{ name: root, version }, { name: companion, dependencies: { [root]: version }, version }, "v" + version];
}

function registry(main, wrapper = main) {
  return async (url) => {
    const name = url.split("/").pop();
    const versions = { [root]: main, [companion]: wrapper }[name];
    assert.equal(url, "https://registry.npmjs.org/" + name);
    if (!versions) return { ok: false, status: 503 };
    const info = {
      name,
      "dist-tags": { latest: versions[0] },
      versions: Object.fromEntries(versions.map((version) => [version, { name, version }])),
    };
    return { ok: true, json: async () => info };
  };
}

test("npm planning compares both stable versions numerically before publishing either", async () => {
  const plan = (...states) => releasePlan(...packages("0.6.10"), registry(...states));
  assert.deepEqual(await plan(["0.6.9"]), { main: "latest", wrapper: "latest" });
  assert.deepEqual(await plan(["0.6.10"], ["0.6.9"]), { main: "skip", wrapper: "latest" });
  assert.deepEqual(await plan(["0.6.11", "0.6.10"]), { main: "skip", wrapper: "skip" });
  await assert.rejects(plan(["0.6.9"], ["0.7.0"]), /backwards/);
  await assert.rejects(plan(["1.0.0", "0.6.10"], ["0.6.9"]), /backwards/);
  await assert.rejects(plan(["0.10.0"]), /backwards/);
  const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
  assert.match(workflow, /group: slimdeer-npm-publish/);
  assert.match(workflow, /node scripts\/release-plan.js[\s\S]+--tag "\$\{\{ steps.plan.outputs.main \}\}"[\s\S]+--tag "\$\{\{ steps.plan.outputs.wrapper \}\}"/);
});

test("npm planning keeps prereleases on next and stops on lookup or manifest errors", async () => {
  const pkgs = packages("0.6.10-rc.1");
  assert.deepEqual(await releasePlan(...pkgs, registry(["0.6.9"])), { main: "next", wrapper: "next" });
  await assert.rejects(releasePlan(...pkgs, registry(["0.6.9"], null)), /HTTP 503/);
  await assert.rejects(releasePlan(...pkgs, registry(["bad"])));
  await assert.rejects(releasePlan(...pkgs, async () => ({ ok: true, json: () => ({ name: root, "dist-tags": { latest: "0.6.9" } }) })));
  await assert.rejects(releasePlan(...packages("0.6.10-"), registry(["0.6.9"])));
  pkgs[1].dependencies[root] = "0.6.9";
  await assert.rejects(releasePlan(...pkgs, registry(["0.6.9"])));
});
