// `--review --serve`'s server: what every answer forbids other sites, the images behind the page's
// secret, "Shrink ticked now" answering for each card (links out of the project refused, each file
// written once), one engine run at a time for previews, the original shown once an image is shrunk,
// and the server stopping by itself.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { cacheDir, key } from "../src/cache.js";
import { marked } from "../src/marker.js";
import { linked } from "../src/previews.js";
import { startReviewServer } from "../src/review-server.js";
import { board, plugin, project, slimdeer } from "./helpers.js";

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** A project of `files` (path -> bytes), reviewed: { dir, folder }, the review folder. */
function reviewed(files, prepare = () => {}) {
  const dir = project({ images: [], files });
  prepare(dir);
  const run = slimdeer(dir, "--review");
  assert.equal(run.status, 0, run.stderr);
  return { dir, folder: join(cacheDir(dir), "review") };
}

/** The card review.js makes for the image at `path` in the project at `dir`, at the automatic target. */
function cardOf({ dir, folder }, path) {
  const file = join(dir, path);
  const bytes = readFileSync(file);
  const after = `${key(bytes)}.png`;
  const preview = readFileSync(join(folder, after));
  const compressed = preview.length;
  const link = linked(file, dir);
  return {
    ownKey: key(bytes), previewHash: sha(preview), paths: [path], excludes: [path], files: [file], links: link ? [{ path, outside: link.outside }] : [], before: path, after,
    width: 64, height: 64, alpha: false, original: bytes.length, compressed, outcome: "hit", score: 90, type: "png", target: undefined,
    total: { original: bytes.length, compressed },
  };
}

/** A server for the cards of `paths` (one, or a list for a card of copies) in `reviewedProject`, closed when the test ends. */
async function serve(t, reviewedProject, paths, more = {}) {
  const { dir, folder } = reviewedProject;
  const cards = paths.map((path) => (Array.isArray(path) ? { ...cardOf(reviewedProject, path[0]), paths: path, excludes: path, files: path.map((copy) => join(dir, copy)) } : cardOf(reviewedProject, path)));
  const srv = await startReviewServer({ folder, root: dir, cards, format: undefined, pageModel: { cwd: dir, date: "2026-12-11 12:00", target: undefined, cards }, ...more });
  t.after(() => srv.close());
  srv.entry = new URL(srv.url).pathname;
  return srv;
}

/** The server's answer to `path`: { status, headers, body } (a Buffer), with the Host it expects unless `headers` say otherwise. */
function ask(srv, path, { method = "GET", headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ hostname: "127.0.0.1", port: srv.port, path, method, headers: { Host: `127.0.0.1:${srv.port}`, ...headers }, signal }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    if (body !== undefined) req.write(JSON.stringify(body));
    req.end();
  });
}

const post = (srv, path, body, { headers, signal } = {}) => ask(srv, path, { method: "POST", headers: { "Content-Type": "application/json", "X-Slimdeer-Token": srv.token, ...headers }, body, signal });
const json = (answer) => JSON.parse(answer.body.toString("utf8"));
const data = (html) => JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
const cardsOf = (html) => [...html.matchAll(/<article class="([^"]*)"[\s\S]*?<\/article>/g)].map(([block, classes]) => ({ block, done: classes.split(" ").includes("done") }));

// Networkless build sandboxes (Nix, Seatbelt) may forbid a TCP connection to 127.0.0.1: these tests
// need one, as a browser does (review-extras.test.js covers the handler without it).
const empty = { dir: tmpdir(), folder: join(tmpdir(), "slimdeer-unused") };
const loopback = await startReviewServer({ folder: empty.folder, root: empty.dir, cards: [], pageModel: { cwd: empty.dir, date: "", cards: [] } }).then(
  (srv) => new Promise((resolve) => {
    const socket = connect(srv.port, "127.0.0.1");
    const done = (ok) => {
      socket.destroy();
      srv.close();
      resolve(ok);
    };
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  }),
  () => false,
);
const skip = loopback ? false : "no TCP connection to 127.0.0.1 here";

test("every answer forbids framing, sniffing and other sites' loads, and the images need the page's own secret", { skip }, async (t) => {
  const reviewedProject = reviewed({ "public/a.png": board(1) });
  const srv = await serve(t, reviewedProject, ["public/a.png"]);
  const safe = (answer) => {
    assert.equal(answer.headers["x-frame-options"], "DENY");
    assert.match(answer.headers["content-security-policy"], /(^|; )frame-ancestors 'none'$/);
    assert.equal(answer.headers["cross-origin-resource-policy"], "same-origin");
    assert.equal(answer.headers["x-content-type-options"], "nosniff");
  };
  const page = await ask(srv, srv.entry);
  assert.equal(page.status, 200);
  // the page holds the token: whoever knows only the port gets neither
  assert.match(srv.entry, /^\/[0-9a-f]{32}\/$/);
  for (const [path, status] of [["/", 403], [`/${"0".repeat(32)}/`, 404], [srv.entry.slice(0, -1), 404]]) {
    const closed = await ask(srv, path);
    assert.equal(closed.status, status, path);
    assert.ok(!closed.body.toString().includes(srv.token));
    safe(closed);
  }
  safe(page);
  const html = page.body.toString("utf8");
  // the page's own policy, as its meta tag gives it, with framing forbidden on top
  const meta = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)[1];
  assert.equal(page.headers["content-security-policy"], `${meta}; frame-ancestors 'none'`);

  // the image URLs the page uses work; without the secret, or with another, nothing does
  const [before, afterImage] = [...html.matchAll(/<img class="(?:before|after)" src="([^"]+)"/g)].map(([, src]) => src);
  assert.match(before, /^\/[0-9a-f]{32}\/before\/0$/);
  assert.match(afterImage, /^\/[0-9a-f]{32}\/after\/[0-9a-f]{64}\.png$/);
  for (const path of [before, afterImage]) {
    const image = await ask(srv, path);
    assert.equal(image.status, 200);
    assert.equal(image.headers["content-type"], "image/png");
    safe(image);
  }
  const secret = before.split("/")[1];
  assert.notEqual(`/${secret}/`, srv.entry);
  for (const path of ["/before/0", afterImage.replace(`/${secret}`, ""), `/${"0".repeat(32)}/before/0`, `/${secret}/before/0/x`, `/${secret}/before/1`]) {
    const refused = await ask(srv, path);
    assert.equal(refused.status, 404, path);
    safe(refused);
  }
  // another Host (DNS rebinding), and a token as long as the session's that isn't it
  const host = await ask(srv, before, { headers: { Host: "evil.example" } });
  assert.equal(host.status, 403);
  safe(host);
  const forged = await post(srv, "/api/apply", { picks: [{ index: 0 }] }, { headers: { "X-Slimdeer-Token": "f".repeat(srv.token.length) } });
  assert.equal(forged.status, 403);
  safe(forged);
  assert.equal(marked(readFileSync(join(reviewedProject.dir, "public/a.png"))), false);
});

test("Shrink ticked now writes each card it can, says for each what happened, refuses a link out of the project, and writes a file once", { skip }, async (t) => {
  // a link to a file outside the project, which "Shrink ticked now" once rewrote
  const outside = mkdtempSync(join(tmpdir(), "slimdeer-outside-"));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  writeFileSync(join(outside, "secret.png"), board(4));
  let links = true;
  const reviewedProject = reviewed({ "public/a.png": board(1), "public/b.png": board(2), "public/c.png": board(3) }, (dir) => {
    try {
      symlinkSync(join(outside, "secret.png"), join(dir, "public/linked.png"));
    } catch (error) {
      // Windows without the privilege to make one
      if (process.platform !== "win32") throw error;
      links = false;
    }
  });
  if (!links) return t.skip("no symbolic links here");
  const { dir } = reviewedProject;
  const lines = [];
  const srv = await serve(t, reviewedProject, ["public/a.png", "public/linked.png", "public/c.png", "public/b.png"], { say: (line) => lines.push(line) });
  const original = readFileSync(join(dir, "public/a.png"));
  const secret = sha(readFileSync(join(outside, "secret.png")));
  // a file gone since the review: its card fails, the others are written all the same
  rmSync(join(dir, "public/c.png"));

  const applied = await post(srv, "/api/apply", { picks: [{ index: 0 }, { index: 1 }, { index: 0 }, { index: 2 }, { index: 3 }] });
  assert.equal(applied.status, 200, applied.body.toString());
  const { results, summary } = json(applied);
  assert.deepEqual(results.map(({ index, status }) => [index, status]), [[0, "written"], [1, "failed"], [2, "failed"], [3, "written"]]);
  assert.match(results[0].text, /^Shrunk: /);
  assert.equal(results[1].text, "public/linked.png: a link to a file outside the project, which this page leaves as it is; run the command if you mean to shrink it");
  assert.equal(results[2].text, "public/c.png: no such file or folder");
  assert.match(summary, /^Shrank 2 images, saving .* \(2 uncommitted originals backed up in node_modules\/\.cache\/slimdeer\/originals; the terminal shows the command that puts each back\)\. 2 images weren't shrunk: see their cards\.$/);
  const kept = `node_modules/.cache/slimdeer/originals/${sha(original).slice(0, 16)}/a.png`;
  assert.deepEqual(readFileSync(join(dir, kept)), original);
  assert.equal(lines.length, 2);
  assert.ok(lines.includes(`slimdeer: git can't restore public/a.png (not in a git repository), so its original is kept; to put it back, run: cp ${kept} public/a.png`) || process.platform === "win32", lines.join("\n"));
  assert.equal(sha(readFileSync(join(outside, "secret.png"))), secret);
  assert.equal(marked(readFileSync(join(dir, "public/a.png"))), true);
  assert.equal(marked(readFileSync(join(dir, "public/b.png"))), true);

  // a reload shows the cards written as done, unticked, and the original as their before
  const html = (await ask(srv, srv.entry)).body.toString("utf8");
  assert.deepEqual(data(html).images.map((image) => Boolean(image.done)), [true, false, false, true]);
  assert.match(html, /<h1>2 images could be /);
  assert.match(html, /<span id="changes">Nothing was uploaded, and this page shrank 2 image files in place\.<\/span>/);
  const cards = cardsOf(html);
  assert.deepEqual(cards.map(({ done }) => done), [true, false, false, true]);
  assert.match(cards[0].block, /<input autocomplete="off" type="checkbox" disabled/);
  assert.match(cards[0].block, /<p class="done-note">Shrunk: /);
  assert.match(cards[1].block, /<input autocomplete="off" type="checkbox" checked/);
  assert.match(cards[1].block, /<p class="linked"><code>public\/linked\.png<\/code> is a link to a file outside the project: the command shrinks that file, and “Shrink ticked now” leaves it as it is\.<\/p>/);
  const before = /<img class="before" src="([^"]+)"/.exec(cards[0].block)[1];
  assert.deepEqual((await ask(srv, before)).body, original);

  // asked again, a card written is left as it is, and can't be previewed at another target
  const mtime = statSync(join(dir, "public/a.png")).mtimeMs;
  const again = json(await post(srv, "/api/apply", { picks: [{ index: 0 }] }));
  assert.deepEqual(again.results.map(({ index, status }) => [index, status]), [[0, "unchanged"]]);
  assert.equal(statSync(join(dir, "public/a.png")).mtimeMs, mtime);
  const preview = await post(srv, "/api/target", { index: 0, target: 90 });
  assert.equal(preview.status, 400);
  assert.match(json(preview).error, /written from this page already/);
});

test("a card of copies that is written in part counts them, now and after a reload", { skip }, async (t) => {
  const reviewedProject = reviewed({ "public/a.png": board(1), "copy/a.png": board(1) });
  const srv = await serve(t, reviewedProject, [["public/a.png", "copy/a.png"]]);
  chmodSync(join(reviewedProject.dir, "copy/a.png"), 0o444);
  const [result] = json(await post(srv, "/api/apply", { picks: [{ index: 0 }] })).results;
  assert.deepEqual([result.status, result.wrote], ["failed", 1]);
  const html = (await ask(srv, srv.entry)).body.toString("utf8");
  assert.equal(data(html).images[0].wrote, 1);
  assert.match(html, /<span id="changes">Nothing was uploaded, and this page shrank 1 image file in place\.<\/span>/);
});

test("neither a live review nor its copied command follows a retargeted link to identical bytes", { skip }, async (t) => {
  const bytes = board(7);
  const item = reviewed({ "a.png": bytes, "b.png": bytes });
  const { dir, folder } = item;
  const link = join(dir, "alias.png");
  try {
    symlinkSync("a.png", link);
  } catch (error) {
    if (error.code === "EPERM" || error.code === "EACCES") return t.skip("no symbolic links here");
    throw error;
  }
  const page = slimdeer(dir, "--review", "alias.png");
  assert.equal(page.status, 0, page.stderr);
  const html = readFileSync(join(folder, "index.html"), "utf8");
  const id = data(html).images[0].proofs[0];
  const srv = await serve(t, item, ["alias.png"]);
  rmSync(link);
  symlinkSync("b.png", link);
  assert.equal(slimdeer(dir, "--reviewed", id, "alias.png").status, 2);
  const changed = await post(srv, "/api/target", { index: 0, target: 80 });
  assert.equal(changed.status, 400);
  assert.match(json(changed).error, /changed since review/);
  const applied = await post(srv, "/api/apply", { picks: [{ index: 0 }] });
  assert.equal(json(applied).results[0].status, "failed");
  assert.match(json(applied).results[0].text, /changed since review/);
  for (const path of ["a.png", "b.png"]) assert.deepEqual(readFileSync(join(dir, path)), bytes);
});

test("an image git can give back, shrunk from the page, keeps its original as the before, which the next review removes", { skip }, async (t) => {
  const git = (dir, ...args) => {
    const run = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
  };
  const reviewedProject = reviewed({ "public/a.png": board(5) }, (dir) => {
    git(dir, "init", "-q");
    git(dir, "config", "user.name", "slimdeer tests");
    git(dir, "config", "user.email", "tests@example.com");
    git(dir, "add", "-A");
    git(dir, "-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", "images");
  });
  const { dir, folder } = reviewedProject;
  const original = readFileSync(join(dir, "public/a.png"));
  const srv = await serve(t, reviewedProject, ["public/a.png"]);
  const { results, summary } = json(await post(srv, "/api/apply", { picks: [{ index: 0 }] }));
  assert.deepEqual(results.map(({ status }) => status), ["written"]);
  // git holds it: no copy in originals/
  assert.doesNotMatch(summary, /backed up/);
  const kept = join(folder, `before-${sha(original)}.png`);
  assert.deepEqual(readFileSync(kept), original);
  const before = /<img class="before" src="([^"]+)"/.exec((await ask(srv, srv.entry)).body.toString("utf8"))[1];
  assert.deepEqual((await ask(srv, before)).body, original);
  srv.close();
  // nothing left to review, and the before goes with the rest of the folder
  assert.equal(slimdeer(dir, "--review").status, 0);
  assert.equal(existsSync(kept), false);
});

test("previews run one at a time across requests, once for the same card and target, and not at all once every request for one gave up", { skip }, async (t) => {
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const calls = [];
  let running = 0;
  let most = 0;
  // an engine that holds its turn until released, and answers as the real one does
  const engine = async (bytes, _format, { target }) => {
    calls.push(target);
    most = Math.max(most, ++running);
    await held;
    running--;
    return { input: key(bytes, target), original: bytes.length, compressed: bytes.length - 100, outcome: "hit", score: 85, previewHash: sha(bytes.subarray(100)) };
  };
  const reviewedProject = reviewed({ "public/d.png": board(6), "public/e.png": board(7), "public/f.png": board(8) });
  const srv = await serve(t, reviewedProject, ["public/d.png", "public/e.png", "public/f.png"], { engine });
  // targets nothing measured yet, so the engine is asked
  const first = post(srv, "/api/target", { index: 0, target: 61 });
  const given = new AbortController();
  const superseded = post(srv, "/api/target", { index: 1, target: 62 }, { signal: given.signal }).catch((error) => error);
  const same = Array.from({ length: 5 }, () => post(srv, "/api/target", { index: 2, target: 63 }));
  // the page gives up on a request while it waits for its turn
  await new Promise((resolve) => setTimeout(resolve, 300));
  given.abort();
  assert.equal((await superseded).name, "AbortError");
  await new Promise((resolve) => setTimeout(resolve, 100));
  release();
  const answers = await Promise.all([first, ...same]);
  for (const answer of answers) assert.equal(answer.status, 200, answer.body.toString());
  assert.deepEqual(calls, [61, 63]);
  assert.equal(most, 1);
  assert.equal(new Set(answers.slice(1).map((answer) => answer.body.toString())).size, 1);
  assert.match(json(answers[1]).after, /^\/[0-9a-f]{32}\/after\/[0-9a-f]{64}\.png$/);
  // a reload shows the target last previewed
  const html = (await ask(srv, srv.entry)).body.toString("utf8");
  assert.deepEqual(data(html).images.map(({ target }) => target), [61, "auto", 63]);
});

test("the server stops by itself after its idle time, and says it did", { skip }, async (t) => {
  const srv = await serve(t, reviewed({ "public/a.png": board(9) }), ["public/a.png"], { idle: 200 });
  assert.equal(srv.idled(), false);
  await srv.wait;
  assert.equal(srv.idled(), true);
  await assert.rejects(ask(srv, srv.entry));
});


test("the CLI serves the selected WebP bytes and applies them only to the reviewed source", { skip, timeout: 180_000 }, async (t) => {
  const path = "src/assets/crystal-ball.png";
  const dir = project({ images: [path] });
  const file = join(dir, path);
  const copy = join(dir, "src/assets/crystal-ball.webp");
  const original = readFileSync(file);
  const child = spawn(process.execPath, [join(plugin, "bin/slimdeer.js"), "--review", "--serve", "--format", "webp", "--target", "85", "--jobs", "1"], { cwd: dir });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let log = "";
  child.stderr.on("data", (chunk) => { log += chunk; });
  const exited = once(child, "exit");
  const url = await new Promise((resolve, reject) => {
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const match = /http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]{32}\//.exec(output);
      if (match) resolve(new URL(match[0]));
    });
    exited.then(() => reject(new Error(output + log)), reject);
  });
  const srv = { port: Number(url.port), entry: url.pathname };
  const html = (await ask(srv, srv.entry)).body.toString();
  srv.token = data(html).serve.token;
  assert.equal(data(html).images[0].target, 85);
  const changed = await post(srv, "/api/target", { index: 0, target: "auto" });
  assert.equal(changed.status, 200, changed.body.toString());
  const { after, compressed } = json(changed);
  const preview = await ask(srv, after);
  assert.equal(preview.headers["content-type"], "image/webp");
  assert.equal(preview.body.length, compressed);
  const reload = (await ask(srv, srv.entry)).body.toString();
  assert.equal(data(reload).images[0].target, "auto");
  assert.match(json(changed).proofs[0], /^[a-f0-9]{64}-[a-f0-9]{32}$/);
  assert.notDeepEqual(json(changed).proofs, data(html).images[0].proofs);
  assert.deepEqual(json(changed).proofs, data(reload).images[0].proofs);
  assert.doesNotMatch(reload, /NaN kB/);

  const apply = async () => json(await post(srv, "/api/apply", { picks: [{ index: 0 }] })).results[0];
  writeFileSync(file, board(2));
  assert.match((await apply()).text, /changed since review/);
  assert.equal(existsSync(copy), false);
  writeFileSync(file, original);
  const result = await apply();
  assert.equal(result.status, "written", result.text);
  assert.deepEqual(readFileSync(file), original);
  assert.deepEqual(readFileSync(copy), preview.body);
  assert.equal((await post(srv, "/api/close")).status, 200);
  assert.equal((await exited)[0], 0, log);
});
