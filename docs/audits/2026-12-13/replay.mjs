// No arguments prints the recorded totals. Download and replay are separate, opt-in steps.
// node replay.mjs --fetch-only DIR     then     node replay.mjs --verify DIR
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const holdout = args[0] === "--holdout";
if (holdout) args.shift();
const sample = JSON.parse(readFileSync(new URL(holdout ? "./holdout.json" : "./changes.json", import.meta.url)));
const cli = fileURLToPath(new URL("../../../bin/slimdeer.js", import.meta.url));
const [mode, directory] = args;
if (args.length && (args.length !== 2 || !["--fetch-only", "--verify"].includes(mode) || !directory)) {
  throw new Error("usage: node replay.mjs [--holdout] [--fetch-only DIR | --verify DIR]");
}
const sum = (items, field) => items.reduce((n, item) => n + item[field], 0);
const relative = (row, item) => (row.scope === "." ? "" : row.scope) + item.path;

function show(repo, rows) {
  const files = rows.flatMap((row) => row.images);
  const matched = files.filter((file) => file.served);
  console.log(repo, JSON.stringify({
    changes: rows.length, eligible: rows.filter((row) => row.images.length).length,
    withFindings: rows.filter((row) => row.images.some((file) => file.q90Saved)).length,
    images: files.length, bytes: sum(files, "bytes"),
    autoHits: files.filter((file) => file.autoSaved).length, autoSaved: sum(files, "autoSaved"),
    q90Hits: files.filter((file) => file.q90Saved).length, q90Saved: sum(files, "q90Saved"),
    where: files.filter((file) => file.where).length, additionalLiterals: files.filter((file) => file.literal).length,
    matchedAtAudit: matched.length, matchedBytes: sum(matched, "bytes"), matchedQ90Saved: sum(matched, "q90Saved"),
  }));
}

async function input(row, item) {
  assert.match(row.repo, /^[\w.-]+\/[\w.-]+$/);
  assert.match(row.sha, /^[a-f0-9]{40}$/);
  assert.match(item.sha256, /^[a-f0-9]{64}$/);
  const path = relative(row, item);
  assert.ok(path.split("/").every((part) => part !== "." && part !== ".." && /^[\w.@+ -]+$/.test(part)));
  assert.match(path, /\.(?:png|apng|jpe?g|mdx?|css)$/i);
  const file = join(directory, item.sha256);
  const missing = !existsSync(file);
  let bytes;
  if (missing && mode === "--fetch-only") {
    const url = "https://raw.githubusercontent.com/" + row.repo + "/" + row.sha + "/" + path.split("/").map(encodeURIComponent).join("/");
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(url + " HTTP " + response.status);
    bytes = Buffer.from(await response.arrayBuffer());
  } else bytes = readFileSync(file);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), item.sha256, path);
  if (missing) writeFileSync(file, bytes, { flag: "wx" });
  return bytes;
}

// The fixture contains only changed files. Explicitly supply the site's URL and component
// conventions for a second run. The original run still verifies unconfigured behavior.
const settings = {
  "cloudflare/cloudflare-docs": { aliases: { "~/": "src/" } },
  "expo/expo": { documentation: { components: ["ContentSpotlight"] } },
  "supabase/supabase": { documentation: { basePath: "/docs/", components: ["Image"] } },
};
let configuredLinks = 0;

async function verify(row) {
  const workspace = mkdtempSync(join(tmpdir(), "slimdeer-replay-"));
  try {
    const cwd = join(workspace, row.scope);
    mkdirSync(cwd, { recursive: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_|GITHUB_|SLIMDEER_|NODE_OPTIONS$)/.test(name)));
    Object.assign(env, {
      GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1", GIT_ALLOW_PROTOCOL: "file",
      GITHUB_WORKSPACE: workspace, GITHUB_REPOSITORY: row.repo, GITHUB_SERVER_URL: "https://github.com", GITHUB_SHA: row.sha,
    });
    function run(binary, args, expected, vars = {}) {
      const r = spawnSync(binary, args, { cwd, env: { ...env, ...vars }, encoding: "utf8", timeout: 300_000 });
      if (r.error) throw r.error;
      assert.equal(r.status, expected, row.sha + " " + r.stderr + r.stdout);
      return r.stdout;
    }
    const git = (...args) => run("git", ["-c", "user.name=Audit", "-c", "user.email=audit@example.invalid", "-c", "core.autocrlf=false", ...args], 0);
    git("init", "-q", workspace);
    writeFileSync(join(cwd, "package.json"), '{"private":true}\n');
    git("add", "package.json");
    git("commit", "-qm", "Empty project");
    for (const item of [...row.images, ...row.sources]) {
      const bytes = await input(row, item);
      const dest = join(cwd, item.path);
      mkdirSync(dirname(dest), { recursive: true });
      writeFileSync(dest, bytes);
      if (item.bytes !== undefined) assert.equal(bytes.length, item.bytes);
    }
    git("add", "-A");
    git("commit", "-qm", "Image change");
    for (const [target, field] of [["90", "q90Saved"], ["auto", "autoSaved"]]) {
      const args = [cli, "--check", "--since", "HEAD^1..HEAD", "--target", target, "--jobs", "3"];
      const expected = row.images.filter((file) => file[field] > 0);
      const status = expected.length ? 1 : 0;
      const result = JSON.parse(run(process.execPath, [...args, "--json"], status));
      assert.equal(result.counts.checked, row.images.length);
      assert.equal(result.counts.errors, 0);
      assert.deepEqual(new Map(result.images.map((file) => [file.file, file.saved])), new Map(expected.map((file) => [file.path, file[field]])));
      if (target !== "90" || !status) continue;
      const quieter = expected.filter((file) => file.q90Saved >= 32768);
      const quietRun = JSON.parse(run(process.execPath, [...args, "--min-saved-bytes", "32768", "--json"], quieter.length ? 1 : 0));
      assert.deepEqual(new Map(quietRun.images.map(({ file, saved }) => [file, saved])), new Map(quieter.map((file) => [file.path, file.q90Saved])));
      for (const configured of [false, true]) {
        const file = join(workspace, configured ? "custom.md" : "summary.md");
        const extra = configured ? ["--config", "links.json"] : [];
        if (configured) writeFileSync(join(cwd, "links.json"), JSON.stringify({ settings: { slimdeer: settings[row.repo] ?? {} } }));
        run(process.execPath, [...args, "--github", ...extra], status, { GITHUB_STEP_SUMMARY: file });
        const summary = readFileSync(file, "utf8").split("\n");
        assert.equal(summary.some((line) => line.includes("Review the biggest three")), expected.length > 3);
        if (expected.length > 3) {
          const shortcut = summary.find((line) => line.includes("--review") && line.endsWith("--open"));
          assert.ok(shortcut, row.sha);
          const first = [...expected].sort((a, b) => b.q90Saved - a.q90Saved || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
            .slice(0, 3).map(({ path }) => path);
          assert.deepEqual(result.images.slice(0, 3).map(({ file }) => file), first);
          // The first three paths in these pinned fixtures are simple shell words.
          assert.ok(shortcut.endsWith(`--review ${first.join(" ")} --target 90 --open`), shortcut);
          const table = summary.filter((line) => line.startsWith("| `"));
          first.forEach((path, index) => assert.ok(table[index]?.startsWith("| `" + path + "` |"), path));
        }
        for (const image of expected) {
          const line = summary.find((str) => str.startsWith("|") && str.includes(image.path));
          assert.ok(line, image.path);
          const label = line.match(/\]\(https:\/\/github\.com\/[^)]+\/blob\/[a-f0-9]{40}\/([^)]+)#L(\d+)\)/);
          if (label) assert.ok(label[0].startsWith("](https://github.com/" + row.repo + "/blob/" + row.sha + "/"), image.path);
          const where = label ? decodeURIComponent(label[1]) + ":" + label[2] : undefined;
          const expectedLink = configured ? image.where ?? image.literal : image.where;
          assert.equal(where, expectedLink && (row.scope === "." ? "" : row.scope) + expectedLink, image.path);
          if (configured && where) configuredLinks++;
        }
      }
    }
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
}

if (mode === "--fetch-only") mkdirSync(directory, { recursive: true });
if (mode) for (const row of sample) {
  if (!row.images.length) continue;
  assert.ok([".", "docs/", "apps/docs/"].includes(row.scope));
  if (mode === "--verify") await verify(row);
  else for (const item of [...row.images, ...row.sources]) await input(row, item);
  console.log("Verified", row.repo, row.sha);
}
if (mode === "--verify") {
  const defaults = sample.flatMap((row) => row.images).filter((file) => file.where && file.q90Saved).length;
  assert.equal(defaults, holdout ? 0 : 23);
  assert.equal(configuredLinks, holdout ? 22 : 57);
  console.log(`Verified ${defaults} default and ${configuredLinks} configured source links at target 90.`);
}
for (const repo of new Set(sample.map((row) => row.repo))) show(repo, sample.filter((row) => row.repo === repo));
show("All", sample);
