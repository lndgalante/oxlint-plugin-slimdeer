import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { releasePlan } from "../scripts/release-plan.js";
import { approved } from "../scripts/wait-for-approval.js";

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

test("only the wrapper goes out without the owner's approval on npm, and only after the main package", () => {
  const workflow = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n"); // Git checks it out with CRLF on Windows
  const publish = workflow.split("\n  publish:\n")[1].split("\n  check-published:\n")[0];
  const order = [/npm stage publish .*outputs\.main \}\}"/, /node scripts\/wait-for-approval\.js/, /npm publish .*outputs\.wrapper \}\}"/].map((step) => publish.search(step));
  assert.ok(order[0] > 0 && order[0] < order[1] && order[1] < order[2], order.join(" "));
  assert.equal(publish.match(/(?:if ! |run: )npm publish/g).length, 1);
});

test("the wait ends when npm serves the approved version, whatever lookups fail before", async () => {
  const main = { name: root, version: "0.7.1" };
  const wait = async (answers, minutes = 60) => {
    const said = [];
    const get = async (url) => {
      assert.equal(url, "https://registry.npmjs.org/oxlint-plugin-slimdeer/0.7.1");
      const answer = answers.shift();
      if (answer instanceof Error) throw answer;
      const [status, info] = answer;
      return { status, ok: status === 200, json: async () => info };
    };
    return { result: await approved(main, { get, pause: async () => {}, log: (line) => said.push(line), minutes }), said, left: answers.length };
  };
  const served = (user) => [200, { ...main, _npmUser: user }];
  const { result, said, left } = await wait([[404], [503], new Error("socket hang up"), [200, { name: root, version: "0.7.0" }], [404], served({ approver: { name: "owner" }, trustedPublisher: { id: "github" } }), [404]]);
  assert.deepEqual([result, left], [true, 1]);
  assert.deepEqual(said.map((line) => line.replace(/^Waiting up to 60 minutes .*/, "waiting")), ["waiting", "npm registry lookup failed (HTTP 503), trying again", "npm registry lookup failed (socket hang up), trying again", "npm registry lookup failed (the answer is about another version), trying again"]);
  // published some other way: npm serves it, and pnpm ranks it below 0.6.0
  assert.equal((await wait([served({ trustedPublisher: { id: "github" } })])).result, false);
  await assert.rejects(wait([[404]], 0), /wasn't approved on npm within 0 minutes\. Approve it there first, then re-run/);
});
