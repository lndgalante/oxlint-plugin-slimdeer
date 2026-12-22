// The publish job stages oxlint-plugin-slimdeer on npm, where nobody can install it until the owner
// approves it there with 2FA. This waits for that approval, because the wrapper that is published
// next pins this exact version. It runs without npm ci. The workflow's npm token can stage a package
// but not list or approve staged ones, so npm's public record has to tell.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EVERY = 15; // seconds between lookups
const WAIT = 60; // minutes

/**
 * Resolves once npm serves the version of `main` (its package.json) to everyone: to true, or to false
 * when npm's record names nobody who approved it, which pnpm's `trustPolicy: no-downgrade` reads as a
 * weaker release than 0.6.0 and refuses. Rejects after `minutes`.
 */
export async function approved({ name, version }, { get = fetch, pause = sleep, log = console.log, minutes = WAIT } = {}) {
  const end = Date.now() + minutes * 60000;
  let told = false;
  for (;;) {
    const { published, approver, problem } = await lookup(name, version, get);
    if (published) return Boolean(approver);
    // one failed lookup says nothing about the approval: the next may answer
    if (problem) log(`npm registry lookup failed (${problem}), trying again`);
    else if (!told) {
      log(`Waiting up to ${minutes} minutes for the owner to approve ${name}@${version} with 2FA: in the Staged Packages tab on npmjs.com, or with "npm stage approve <stage-id>" in a terminal (the step above printed the id).`);
      told = true;
    }
    if (Date.now() >= end) break;
    await pause(EVERY * 1000);
  }
  throw new Error(`${name}@${version} wasn't approved on npm within ${minutes} minutes. Approve it there first, then re-run the failed jobs: they skip what npm already has. If you rejected it, re-running them stages it again.`);
}

async function lookup(name, version, get) {
  try {
    const response = await get(`https://registry.npmjs.org/${name}/${version}`, { signal: AbortSignal.timeout(20000) });
    if (response.status === 404) return { published: false };
    if (!response.ok) return { problem: `HTTP ${response.status}` };
    const info = await response.json();
    if (info.name !== name || info.version !== version) return { problem: "the answer is about another version" };
    return { published: true, approver: info._npmUser?.approver };
  } catch (error) {
    return { problem: error.message };
  }
}

function sleep(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const main = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const spec = `${main.name}@${main.version}`;
  try {
    if (await approved(main)) console.log(`${spec} is approved, and npm serves it.`);
    else console.log(`::warning::npm serves ${spec}, but its record names no approver. pnpm projects with "trustPolicy: no-downgrade" will refuse it: see Releasing in CONTRIBUTING.md.`);
  } catch (error) {
    console.log(`::error::${error.message}`);
    process.exitCode = 1;
  }
}
