// Opt-in probes for the 2026-12-12 review. Run after npm ci. No network or listening socket.
// Exit 0 when all probes ran. With --strict, return 1 if any proposed invariant fails.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync as read, readdirSync, renameSync, rmSync, writeFileSync as write } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { prepareOssPr } from "../../../scripts/prepare-oss-pr.js";
import { close, compress, marked } from "../../../src/api.js";
import { cacheDir, key } from "../../../src/cache.js";
import { createReviewHandler } from "../../../src/review-server.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const plugin = "oxlint-plugin-slimdeer";
const wrapper = "eslint-plugin-slimdeer";
const rule = "slimdeer/compressible-image";
const pkg = JSON.parse(read(join(root, "package.json"), "utf8"));
const sample = (name) => read(join(root, "example/src/assets", name + ".png"));
const image = sample("crystal-ball");
const tiny = sample("heart");
const start = process.cwd();
const scratch = mkdtempSync(join(tmpdir(), "slimdeer-probe-"));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT_|GITHUB_|SLIMDEER_|ESLINT_|NODE_OPTIONS$)/.test(name)));
env.GIT_CONFIG_GLOBAL = devNull;
env.GIT_CONFIG_NOSYSTEM = "1";
let findings = 0;

function report(ok, check, evidence) {
  if (!ok) findings++;
  console.log(ok ? "PASS" : "REVIEW", check, JSON.stringify(evidence));
}

function run(binary, ...args) {
  const r = spawnSync(binary, args, { env, encoding: "utf8", timeout: 90_000 });
  if (r.error) throw r.error;
  assert.notEqual(r.status, null, r.stderr);
  return r;
}

function success(r) {
  assert.equal(r.status, 0, r.stderr + r.stdout);
  return r.stdout;
}

const cli = (...args) => run(process.execPath, join(root, "bin/slimdeer.js"), ...args);
const eslint = (...args) => run(process.execPath, join(root, "node_modules/eslint/bin/eslint.js"), ...args);
const oxlint = () => run(process.execPath, join(root, "node_modules/oxlint/bin/oxlint"), "app.js");
const git = (...args) => success(run("git", "-c", "user.name=Audit", "-c", "user.email=audit@example.invalid", ...args));
const flags = () => {
  const list = join(cacheDir(process.cwd()), "flagged.json");
  return existsSync(list) ? JSON.parse(read(list)).images.map((x) => x.file) : [];
};

function project(name, devDependencies = {}) {
  const dir = join(scratch, name);
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  process.chdir(dir);
  write("package.json", JSON.stringify({ type: "module", private: true, devDependencies }));
  write("img.png", image);
  write("app.js", 'export default "./img.png";\n');
}

function installMain(modules = "node_modules") {
  const destination = join(modules, plugin);
  mkdirSync(destination, { recursive: true });
  for (const path of ["src", "bin", "engine", "package.json"]) cpSync(join(root, path), join(destination, path), { recursive: true });
}

async function reviewChange() {
  project("review");
  success(cli("--review", "img.png"));
  const cwd = process.cwd();
  const folder = join(cacheDir(cwd), "review");
  const k = key(image);
  const after = k + ".png";
  const preview = read(join(folder, after));
  const previewHash = createHash("sha256").update(preview).digest("hex");
  const total = { original: image.length, compressed: preview.length };
  // Match the card fields used by the request handler. Use the real worker pool and disk writer.
  const cards = [{ paths: ["img.png"], files: [join(cwd, "img.png")], k, ownKey: k, after, previewHash, type: "png", ...total, total }];
  const host = "127.0.0.1:4141";
  const { handler, token } = createReviewHandler({ root: cwd, folder, cards, pageModel: { cwd, cards }, expectedHost: () => host });
  const replacement = sample("diagram");
  write("img.png", replacement);
  const req = Readable.from([Buffer.from(JSON.stringify({ picks: [{ index: 0 }] }))]);
  req.method = "POST";
  req.url = "/api/apply";
  req.headers = { host, origin: "http://" + host, "x-slimdeer-token": token };
  let response;
  await handler(req, { writeHead() {}, end(body) { response = JSON.parse(body); } });
  assert.ok(response.results?.[0], JSON.stringify(response));
  const now = read("img.png");
  report(now.equals(replacement), "A changed source survives Apply", { status: response.results[0].status, reviewed: image.length, replacement: replacement.length, after: now.length });
}

function previewIntegrity() {
  project("reuse");
  for (const ext of ["png", "webp"]) {
    success(cli("--review", ...(ext === "png" ? [] : ["--format", ext]), "img.png"));
    const dir = join(cacheDir(process.cwd()), "review");
    const file = join(dir, readdirSync(dir).find((x) => x.endsWith("." + ext)));
    const good = read(file);
    const damaged = Buffer.from(good);
    damaged[Math.floor(good.length / 2)] ^= 1;
    write(file, damaged);
    const out = "copy." + ext;
    const r = cli("img.png", "-o", out);
    const propagated = existsSync(out) && read(out).equals(damaged);
    report(!propagated && (r.status !== 0 || read(out).equals(good)), "Reject or regenerate damaged " + ext, { exit: r.status, propagated, stillMarked: marked(damaged) });
  }
}

function backups() {
  project("backups");
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    write("old.png", tiny);
    chmodSync("old.png", 0o200);
    const r = cli("img.png", "-o", "old.png", "--json");
    chmodSync("old.png", 0o600);
    const unchanged = read("old.png").equals(tiny);
    report(unchanged && r.status !== 0, "Preserve an unreadable destination", { exit: r.status, unchanged, kept: JSON.parse(r.stdout).kept });
  } else console.log("SKIP write-only permissions require non-root POSIX");
  success(cli("img.png"));
  const journal = join(cacheDir(process.cwd()), "originals/index.jsonl");
  const { copy } = JSON.parse(read(journal, "utf8").trim().split("\n").at(-1));
  assert.ok(read(copy).equals(image));
  write("tiny.png", tiny);
  const r = cli("tiny.png", "-o", copy, "--json");
  report(read(copy).equals(image), "A kept original cannot be its own backup", { exit: r.status, intact: read(copy).equals(image) });
}

function revisions() {
  project("revisions");
  git("init", "-q");
  git("add", "package.json");
  git("commit", "-qm", "base");
  git("add", "img.png");
  git("commit", "-qm", "image");
  const check = () => {
    const r = cli("--check", "--json", "--since", "HEAD^..HEAD");
    return [r.status, JSON.parse(r.stdout).totals.saved];
  };
  const clean = check();
  assert.equal(clean[0], 1);
  write("img.png", tiny);
  const edited = check();
  renameSync("img.png", "removed.png");
  const missing = check();
  report([edited, missing].every(([code, saved]) => code === clean[0] && saved === clean[1]), "A fixed range measures the same bytes", { clean, edited, missing });
  write("a.png", image);
  write("b.png", image);
  git("add", "a.png", "b.png");
  const r = cli("--check", "--staged", "a.png");
  assert.equal(r.status, 1);
  const hint = (r.stdout + r.stderr).split("\n").find((line) => line.includes("--review"));
  report(hint?.includes("a.png"), "Review hint retains staged scope", hint);
}

function setup() {
  project("alias", { oxlint: pkg.devDependencies.oxlint, [plugin]: pkg.version });
  installMain();
  write(".oxlintrc.json", JSON.stringify({ jsPlugins: [{ name: "photos", specifier: plugin }], rules: { "photos/compressible-image": "warn" } }));
  success(oxlint());
  const init = cli("--init", "--write");
  const after = oxlint();
  report(after.status === 0, "Oxlint alias survives setup", { before: 0, init: init.status, after: after.status, rules: Object.keys(JSON.parse(read(".oxlintrc.json")).rules) });

  project("nested", { eslint: pkg.devDependencies.eslint, [wrapper]: pkg.version });
  const nested = join("node_modules", wrapper);
  cpSync(join(root, "packages", wrapper), nested, { recursive: true });
  installMain(join(nested, "node_modules"));
  const generated = cli("--init", "--write");
  const lint = eslint("app.js");
  write("eslint.config.mjs", 'import p from "eslint-plugin-slimdeer"; export default [p.configs.recommended];');
  success(eslint("app.js"));
  report(lint.status === 0, "Wrapper-only ESLint setup resolves", { init: generated.status, generatedConfig: lint.status, wrapperImport: 0 });
}

function policies() {
  project("policy");
  installMain();
  write("a.js", "export const a = 1;");
  write("b.js", "export const b = 2;");
  const header = 'import p from "oxlint-plugin-slimdeer"; export default [p.configs.recommended, ';
  write("eslint.config.mjs", header + '{files:["a.js"], rules:{"slimdeer/compressible-image":["warn",{unreferenced:"error"}]}}];');
  // Repeat the first order on the warm cache so an order effect is distinct from a cache miss.
  const orders = [["a.js", "b.js"], ["b.js", "a.js"], ["a.js", "b.js"]].map((files) => {
    const r = eslint("-f", "json", ...files);
    JSON.parse(r.stdout);
    return { files, exit: r.status, flags: flags() };
  });
  report(orders.every((r) => r.exit === 1 && r.flags.length === 1), "Both orders enforce the stricter policy", orders);
  write("eslint.config.mjs", header + '{rules:{"slimdeer/compressible-image":"error"}}];');
  success(eslint("app.js", "--suppress-rule", rule));
  const [result] = JSON.parse(success(eslint("app.js", "-f", "json")));
  assert.ok(result.suppressedMessages.some((m) => m.ruleId === rule));
  const manifest = flags();
  const apply = cli("--flagged");
  const changed = !read("img.png").equals(image);
  report(manifest.length === 0 && !changed, "Bulk-suppressed images stay out of --flagged", {
    visible: result.messages.length, suppressed: result.suppressedMessages.length, flags: manifest, applyExit: apply.status, changed,
  });
  write("img.png", image);
  write("parent.json", '{"extends":["./missing.json"]}');
  const r = cli("--check", "--config", "parent.json", "--json", "img.png");
  report(r.status === 2, "A missing relative config is surfaced", { exit: r.status });
}

async function api() {
  const input = new Uint8Array(image);
  const pending = compress(input);
  structuredClone(input.buffer, { transfer: [input.buffer] });
  const result = await pending;
  report(result.original === image.length, "Transferred input retains its size", { actual: image.length, reported: result.original });
  await close();
  const requests = Promise.allSettled([compress(image), compress(image)]);
  await new Promise((resolve) => setImmediate(resolve));
  await close();
  const states = (await requests).map((r) => r.status);
  report(states.every((s) => s === "rejected"), "Close stops active and queued work", states);
}

async function helper() {
  project("maintainer");
  write("img.png", sample("diagram"));
  const out = join(scratch, "nonempty-output");
  mkdirSync(out);
  const sentinel = join(out, "unrelated.txt");
  write(sentinel, "disposable sentinel");
  const dry = run(process.execPath, join(root, "scripts/prepare-oss-pr.js"), ".", "--out", out);
  report(existsSync(sentinel), "Dry run preserves unrelated output files", { exit: dry.status, intact: existsSync(sentinel) });
  const draft = await prepareOssPr({ repoDir: process.cwd(), outDir: join(scratch, "fresh-output"), minScore: 90 });
  const scores = draft.qualified.map((row) => row.score);
  report(scores.every((score) => score >= 90), "Apply the score floor before rounding", scores);
  report(!draft.prBody.includes("and visually inspected"), "Leave inspection for the reviewer to confirm", { inspectionClaim: draft.prBody.includes("and visually inspected") });
}

try {
  console.log(pkg.name, pkg.version, process.version, process.platform);
  await helper();
  await reviewChange();
  previewIntegrity();
  backups();
  revisions();
  setup();
  policies();
  await api();
  console.log(findings, "observations for review");
  if (findings && process.argv.includes("--strict")) process.exitCode = 1;
} finally {
  await close();
  process.chdir(start);
  rmSync(scratch, { recursive: true, force: true });
}
