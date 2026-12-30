// The way from the command to the lint rule: the line that links the README's quick start, after a
// run that listed or shrank images, for a person at a terminal in a project without the rule.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { OLD_PACKAGE } from "../src/compat.js";
import { projectRoot } from "../src/project.js";
import { AGENTS, quickStart, ruleLine } from "../src/setup.js";
import { board, oxlint, plugin, project } from "./helpers.js";

const QUICK_START = "https://github.com/lndgalante/oxlint-plugin-slimdeer#quick-start-with-";
const LINE = `slimdeer: for editor warnings on the next heavy image, run npx oxlint-plugin-slimdeer --init. ${QUICK_START}oxlint`;
// a person at a terminal
const PERSON = { tty: true, env: {}, linted: false };

/** A folder whose package.json is `manifest` (as text when a string). */
function withManifest(manifest) {
  return project({ images: [], files: { "package.json": typeof manifest === "string" ? manifest : JSON.stringify(manifest) } });
}

test("the line is for a person at a terminal: a TTY, no CI, no coding agent", () => {
  const cwd = withManifest({});
  assert.equal(ruleLine({ ...PERSON, cwd }), LINE);
  assert.equal(ruleLine({ ...PERSON, cwd, tty: false }), null);
  assert.equal(ruleLine({ ...PERSON, cwd, env: { CI: "true" } }), null);
  assert.equal(ruleLine({ ...PERSON, cwd, env: { CI: "1" } }), null);
  // how some scripts turn a CI mode off
  assert.equal(ruleLine({ ...PERSON, cwd, env: { CI: "false" } }), LINE);
  assert.equal(ruleLine({ ...PERSON, cwd, env: { CI: "" } }), LINE);
  for (const name of AGENTS) assert.equal(ruleLine({ ...PERSON, cwd, env: { [name]: "1" } }), null, name);
  assert.equal(ruleLine({ ...PERSON, cwd, env: { AI_AGENT: "claude-code_2-1-332_agent" } }), null);
  // Devin names itself in EDITOR, as oxlint reads it; a person's editor is no agent
  assert.equal(ruleLine({ ...PERSON, cwd, env: { EDITOR: "/opt/devin/bin/code --wait" } }), null);
  assert.equal(ruleLine({ ...PERSON, cwd, env: { EDITOR: "vim" } }), LINE);
  // a person's terminal in Replit has REPL_ID too
  assert.equal(ruleLine({ ...PERSON, cwd, env: { REPL_ID: "x" } }), LINE);
  // a lint here runs the rule already
  assert.equal(ruleLine({ ...PERSON, cwd, linted: true }), null);
});

test("the line is for a project where no package.json from here up depends on the plugin", () => {
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const name of ["oxlint-plugin-slimdeer", OLD_PACKAGE]) {
      assert.equal(ruleLine({ ...PERSON, cwd: withManifest({ [field]: { [name]: "^0.6.0" } }) }), null, `${field} ${name}`);
    }
  }
  // this package's own repository
  assert.equal(ruleLine({ ...PERSON, cwd: plugin }), null);
  // not JSON, or no object: what it depends on isn't known
  for (const text of ["{", "null", "[]", '"x"']) assert.equal(ruleLine({ ...PERSON, cwd: withManifest(text) }), null, text);
  // from the current folder up: a folder without its own belongs to its parent's, and a workspace's
  // package to its root's lint, which runs the rule
  const dir = withManifest({ devDependencies: { "oxlint-plugin-slimdeer": "^0.6.0" }, workspaces: ["packages/*"] });
  mkdirSync(join(dir, "src", "assets"), { recursive: true });
  mkdirSync(join(dir, "packages", "web", "public"), { recursive: true });
  writeFileSync(join(dir, "packages", "web", "package.json"), "{}");
  assert.equal(ruleLine({ ...PERSON, cwd: join(dir, "src", "assets") }), null);
  assert.equal(ruleLine({ ...PERSON, cwd: join(dir, "packages", "web", "public") }), null);
  // a package under a root without the plugin gets the line, as the root does
  const bare = withManifest({ workspaces: ["packages/*"] });
  mkdirSync(join(bare, "packages", "web"), { recursive: true });
  writeFileSync(join(bare, "packages", "web", "package.json"), "{}");
  assert.equal(ruleLine({ ...PERSON, cwd: join(bare, "packages", "web") }), LINE);
  assert.equal(ruleLine({ ...PERSON, cwd: bare }), LINE);
  // no package.json at all: no project to add the rule to (where the temporary folder has none above
  // it), but a repository can still check its pull requests
  if (projectRoot(tmpdir(), null) === null) {
    assert.equal(ruleLine({ ...PERSON, cwd: tmpdir() }), null);
    const site = withManifest({});
    rmSync(join(site, "package.json"));
    mkdirSync(join(site, ".git"));
    mkdirSync(join(site, "docs"));
    assert.equal(ruleLine({ ...PERSON, cwd: join(site, "docs") }), "slimdeer: to catch the next heavy image on GitHub pull requests, run npx oxlint-plugin-slimdeer --init --ci");
  }
});

test("no line where a GitHub workflow of the repository checks images already", () => {
  const workflow = (text) => ({ ".git/HEAD": "", "package.json": "{}", ".github/workflows/images.yaml": text, "packages/web/package.json": "{}" });
  for (const step of ["- uses: lndgalante/oxlint-plugin-slimdeer@v1", "- run: npx oxlint-plugin-slimdeer --check"]) {
    const dir = project({ images: [], files: workflow(step) });
    assert.equal(ruleLine({ ...PERSON, cwd: dir }), null);
    assert.equal(ruleLine({ ...PERSON, cwd: join(dir, "packages", "web") }), null);
  }
  assert.equal(ruleLine({ ...PERSON, cwd: project({ images: [], files: workflow("- run: npm test") }) }), LINE);
});

test("the starter workflow and the guides use the Action's tag of this major version", () => {
  const read = (path) => readFileSync(join(plugin, path), "utf8");
  const major = "v" + JSON.parse(read("package.json")).version.split(".")[0];
  for (const path of ["src/images.yml", "README.md", "docs/ci.md", "docs/frameworks.md", "docs/check-screenshots-in-pull-requests.md"]) {
    const tags = [...read(path).matchAll(/lndgalante\/oxlint-plugin-slimdeer@(v\d+)/g)].map(([, tag]) => tag);
    assert.ok(tags.length > 0, `${path} uses the Action`);
    assert.deepEqual(new Set(tags), new Set([major]), path);
  }
});

test("the quick start follows the project: Vite+, ESLint without oxlint, else oxlint", () => {
  const cases = [
    [{}, "oxlint"],
    [{ devDependencies: { "vite-plus": "^1.7.0" } }, "vite"],
    [{ dependencies: { "vite-plus": "^1.7.0", eslint: "^10.0.0" } }, "vite"],
    [{ devDependencies: { eslint: "^10.0.0" } }, "eslint"],
    [{ devDependencies: { eslint: "^10.0.0", oxlint: "1.90.0" } }, "oxlint"],
    [{ devDependencies: { oxlint: "1.90.0" } }, "oxlint"],
    [{ peerDependencies: { eslint: ">=9" } }, "eslint"],
  ];
  for (const [manifest, anchor] of cases) {
    const cwd = withManifest(manifest);
    assert.equal(quickStart(cwd, {}), `${QUICK_START}${anchor}`, JSON.stringify(manifest));
    assert.equal(ruleLine({ ...PERSON, cwd }), `${LINE.slice(0, -"oxlint".length)}${anchor}`, JSON.stringify(manifest));
  }
  assert.equal(quickStart(withManifest("{"), {}), `${QUICK_START}oxlint`);
  // run by Vite+, as its commands start with vp exec: a workspace package's own package.json may
  // name no vite-plus, nor oxlint, nor ESLint
  const vp = { VP_USER_AGENT: "vp/1.7.0" };
  for (const manifest of [{}, { devDependencies: { eslint: "^10.0.0" } }]) {
    const cwd = withManifest(manifest);
    assert.equal(quickStart(cwd, vp), `${QUICK_START}vite`, JSON.stringify(manifest));
    assert.equal(ruleLine({ ...PERSON, cwd, env: vp }), `${LINE.slice(0, -"oxlint".length).replace("npx", "vp exec")}vite`, JSON.stringify(manifest));
  }
});

test("each quick start the line links is a heading of the README, as GitHub makes its anchor", () => {
  const readme = readFileSync(join(plugin, "README.md"), "utf8");
  // headings outside code blocks, where a # starts a comment
  const anchors = new Set(readme.split(/^```[^\n]*\n[\s\S]*?^```$/m).flatMap((part) => [...part.matchAll(/^#{1,6} (.+)$/gm)])
    .map(([, heading]) => heading.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replaceAll(" ", "-")));
  assert.ok(anchors.has("quick-start-with-oxlint"), [...anchors].join(" "));
  for (const manifest of [{}, { devDependencies: { "vite-plus": "1.7.0" } }, { devDependencies: { eslint: "10.0.0" } }]) {
    const anchor = quickStart(withManifest(manifest), {}).split("#")[1];
    assert.ok(anchors.has(anchor), anchor);
  }
});

/**
 * The command's run in `cwd` as a person at a terminal runs it, without CI, a coding agent or Vite+;
 * or with `env` added. `tty` is the stream taken for a terminal ("stdout" or "stderr"), or null for
 * both piped, as a script runs it.
 */
function atTerminal(cwd, args, env = {}, tty = "stdout") {
  const clean = { ...process.env };
  // the tests themselves may run under a coding agent, and then every run would leave the line out
  for (const name of ["CI", ...AGENTS, "CLAUDE_CODE_ENTRYPOINT", "EDITOR", "VP_USER_AGENT"]) delete clean[name];
  const terminal = tty ? ["--import", `data:text/javascript,process.${tty}.isTTY=true`] : [];
  return spawnSync(process.execPath, [...terminal, join(plugin, "bin", "slimdeer.js"), ...args], { cwd, encoding: "utf8", timeout: 300_000, env: { ...clean, ...env } });
}

/** How many times `stderr` gives the line, with its quick start. */
function times(stderr, anchor = "oxlint") {
  return stderr.split("\n").filter((line) => line === `${LINE.slice(0, -"oxlint".length)}${anchor}`).length;
}

test("after a check or a review that lists an image, and a shrink that writes one, the line comes once, last", () => {
  const dir = project({ images: [], files: { "a.png": board(1), "b.png": board(2), "c.png": board(3) } });
  const checked = atTerminal(dir, ["--check"]);
  assert.equal(checked.status, 1, checked.stderr);
  assert.equal(times(checked.stderr), 1);
  assert.equal(checked.stderr.trimEnd().split("\n").at(-1), LINE);
  // never with --json, nor in CI, nor for an agent, nor without a TTY
  assert.equal(times(atTerminal(dir, ["--check", "--json"]).stderr), 0);
  assert.equal(times(atTerminal(dir, ["--check"], { CI: "true" }).stderr), 0);
  assert.equal(times(atTerminal(dir, ["--check"], { CLAUDECODE: "1" }).stderr), 0);
  const piped = atTerminal(dir, ["--check"], {}, null);
  assert.equal(piped.status, 1, piped.stderr);
  assert.equal(times(piped.stderr), 0);
  // the list sent to a file, the lines on stderr still at the terminal
  const listed = atTerminal(dir, ["--check"], {}, "stderr");
  assert.equal(listed.status, 1, listed.stderr);
  assert.equal(times(listed.stderr), 1);
  assert.equal(listed.stderr.trimEnd().split("\n").at(-1), LINE);
  // nothing listed: none
  assert.equal(times(atTerminal(dir, ["--check", "--min-saved-bytes", "100000"]).stderr), 0);

  const reviewed = atTerminal(dir, ["--review"]);
  assert.equal(reviewed.status, 0, reviewed.stderr);
  assert.equal(times(reviewed.stderr), 1);
  assert.equal(times(atTerminal(dir, ["--review", "--min-saved-bytes", "100000"]).stderr), 0);

  const one = atTerminal(dir, ["c.png"]);
  assert.equal(one.status, 0, one.stderr);
  assert.equal(times(one.stderr), 1);
  // an image left as it is, or -o's preview, writes no image here
  assert.equal(times(atTerminal(dir, ["c.png"]).stderr), 0);
  assert.equal(times(atTerminal(dir, ["a.png", "-o", "preview.png"]).stderr), 0);
  const several = atTerminal(dir, ["a.png", "b.png", "c.png"]);
  assert.equal(several.status, 0, several.stderr);
  assert.equal(times(several.stderr), 1);
  // no lint here left a list: the totals end without "Lint again to check."
  assert.match(several.stderr, /^slimdeer: 2 images, 25 kB → \d+ B \(\d+ kB smaller\); kept 2 originals in node_modules\/\.cache\/slimdeer\/originals\.$/m);
  assert.equal(times(atTerminal(dir, ["a.png", "b.png"]).stderr), 0);

  // with ESLint and no oxlint, its quick start
  writeFileSync(join(dir, "package.json"), JSON.stringify({ devDependencies: { eslint: "^10.0.0" } }));
  writeFileSync(join(dir, "d.png"), board(4));
  assert.equal(times(atTerminal(dir, ["--check"]).stderr, "eslint"), 1);
});

test("where a lint left its list, or the project has the plugin, the command offers no rule", () => {
  const files = { "src/App.jsx": 'export const a = <img src="/a.png" />;\nexport const b = <img src="/b.png" />;\n', "public/a.png": board(1), "public/b.png": board(2), "public/c.png": board(3) };
  const dir = project({ images: [], files });
  oxlint(dir);
  const checked = atTerminal(dir, ["--check"]);
  assert.equal(checked.status, 1, checked.stderr);
  assert.equal(times(checked.stderr), 0);
  assert.equal(times(atTerminal(dir, ["--review", "--flagged"]).stderr), 0);
  // the lint's list is there: the totals say to lint again
  const several = atTerminal(dir, ["public/b.png", "public/c.png"]);
  assert.equal(several.status, 0, several.stderr);
  assert.equal(times(several.stderr), 0);
  assert.match(several.stderr, /\(\d+ kB smaller\); kept 2 originals in node_modules\/\.cache\/slimdeer\/originals\. Lint again to check\.$/m);
  const flagged = atTerminal(dir, ["--flagged"]);
  assert.equal(flagged.status, 0, flagged.stderr);
  assert.equal(times(flagged.stderr), 0);

  const installed = project({ images: [], files: { "package.json": JSON.stringify({ devDependencies: { "oxlint-plugin-slimdeer": "^0.6.5" } }), "a.png": board(5) } });
  assert.equal(times(atTerminal(installed, ["--check"]).stderr), 0);
});
