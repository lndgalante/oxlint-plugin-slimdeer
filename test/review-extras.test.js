// Review page extras: "Hold for before" flicker/toggle controls, unticked follow-up actions,
// sticky footer overflow bounds, and interactive `--review --serve` loopback server.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { homedir } from "node:os";
import { basename, join, sep } from "node:path";
import { Readable } from "node:stream";
import { test } from "node:test";
import vm from "node:vm";
import { marked } from "../src/marker.js";
import { page } from "../src/review-page.js";
import { startReviewServer } from "../src/review-server.js";
import { quote, shrinkCommand } from "../src/text.js";
import { board, project, slimdeer } from "./helpers.js";

function card(paths, { excludes, saved = 5000, score = 75, width = 200, height = 120, alpha = false, outcome = "hit", target } = {}) {
  paths = [paths].flat();
  const [original, compressed] = [100000, 100000 - saved];
  return {
    paths,
    ...(excludes && { excludes: [excludes].flat() }),
    ...(target !== undefined && { target }),
    before: paths[0],
    after: "x.png",
    width,
    height,
    alpha,
    original,
    compressed,
    outcome,
    score,
    total: { original: original * paths.length, compressed: compressed * paths.length },
  };
}

test("review page includes accessible Hold for before controls, bounded sticky bar pre blocks, and valid CSP hashes", () => {
  const html = page({ cwd: "/project", date: "2026-11-30 12:00", target: undefined, cards: [card("public/photo.jpg")] }, "linux");
  assert.match(html, /<button type="button" class="peek" aria-pressed="false" aria-describedby="path-0">Hold for before<\/button>/);
  assert.match(html, /hold Space or “Hold for before” to flicker/);

  const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  assert.match(style, /\.skipped-body pre \{[^}]*max-height: 4\.5em; overflow: auto;/);
  assert.match(style, /@media screen and \(min-height: 481px\) \{ \.bar \{ max-height: 48vh; overflow-y: auto; \} \}/);

  const sha = (text) => `sha256-${createHash("sha256").update(text).digest("base64")}`;
  assert.ok(html.includes(`style-src '${sha(style)}'`));
  assert.ok(html.includes(`script-src '${sha(script)}'`));
});

test("viewer supports AT click toggle on Hold for before and Space/B flicker when focused on zoom radios", () => {
  const html = page({ cwd: "/project", date: "2026-11-30 12:00", target: undefined, cards: [card("public/photo.jpg")] }, "linux");
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const ctx = vm.createContext({ ResizeObserver: class { observe() {} } });
  vm.runInContext(script, ctx);

  const emitter = (extra = {}) => {
    const map = new Map();
    return {
      ...extra,
      addEventListener(type, fn) {
        if (!map.has(type)) map.set(type, []);
        map.get(type).push(fn);
      },
      removeEventListener() {},
      emit(type, event = {}) {
        for (const fn of map.get(type) ?? []) fn(event);
      },
    };
  };
  const classes = new Set();
  const attrs = new Map([["aria-pressed", "false"]]);
  const peek = emitter({
    textContent: "Hold for before",
    setAttribute: (k, v) => attrs.set(k, v),
    setPointerCapture: () => {},
  });
  const radio = emitter({ tagName: "INPUT", type: "radio", value: "2", checked: true });
  const slider = emitter({ value: "50", setAttribute: () => {}, focus: () => {} });
  const pan = emitter({ clientWidth: 200, scrollLeft: 0, scrollTop: 0, scrollWidth: 400, scrollHeight: 240, focus: () => {} });
  const before = emitter({ complete: true, naturalWidth: 200, naturalHeight: 120, getAttribute: (k) => (k === "width" ? "200" : "120") });
  const view = emitter({
    classList: { add: () => {}, remove: () => {} },
    style: { setProperty: () => {} },
    querySelector: (sel) => ({ ".pan": pan, ".before": before, ".slider": slider })[sel],
  });
  const figure = {
    classList: { contains: () => true, toggle: (k, on) => (on ? classes.add(k) : classes.delete(k)) },
    style: { setProperty: () => {} },
    querySelector: (sel) => (sel === ".view" ? view : null),
  };
  const cardEl = emitter({
    querySelector: (sel) => ({ ".compare": figure, ".peek": peek })[sel] ?? null,
    querySelectorAll: () => [radio],
  });

  ctx.viewer(cardEl);

  // Voice Control / keyboard synthesized click (detail === 0) toggles pinned Before on and off.
  peek.emit("click", { detail: 0 });
  assert.equal(classes.has("peeking"), true);
  assert.equal(attrs.get("aria-pressed"), "true");
  assert.equal(peek.textContent, "Showing before");
  peek.emit("click", { detail: 0 });
  assert.equal(classes.has("peeking"), false);
  assert.equal(attrs.get("aria-pressed"), "false");

  // Pressing Space while focused on a Zoom radio flickers Before without scrolling.
  let prevented = false;
  cardEl.emit("keydown", { key: " ", target: radio, preventDefault: () => (prevented = true), stopPropagation: () => {} });
  assert.equal(prevented, true);
  assert.equal(classes.has("peeking"), true);
  cardEl.emit("keyup", { key: " ", target: radio, stopPropagation: () => {} });
  assert.equal(classes.has("peeking"), false);
});

test("unticked() uses root-relative exclude paths, emits --exclude flags, splits past 6000 chars, and skips --target 90 when already >= 90", () => {
  const cards = [
    card("packages/web/public/photo.jpg", { excludes: "public/photo.jpg" }),
    card(["packages/web/public/hero.png", "packages/web/src/hero-copy.png"], { excludes: ["public/hero.png", "src/hero-copy.png"], score: 87 }),
  ];
  const html = page({ cwd: "/repo", date: "2026-11-30 12:00", target: undefined, cards, settings: { cacheDir: ".slimdeer" } }, "linux");
  const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const ctx = vm.createContext({});
  vm.runInContext(script, ctx);

  assert.deepEqual(JSON.parse(JSON.stringify(ctx.unticked(data, [true, true]))), { count: 0, review: "", exclude: "", flags: "" });

  const one = JSON.parse(JSON.stringify(ctx.unticked(data, [false, true])));
  assert.equal(one.count, 1);
  assert.equal(one.review, `${shrinkCommand([], undefined, "linux").text} --review --cache-dir .slimdeer ${quote("packages/web/public/photo.jpg", "linux")} --target 90`);
  assert.equal(one.exclude, '"exclude": ["public/photo.jpg"]');
  assert.equal(one.flags, "--exclude public/photo.jpg");

  // When already reviewed at target 90, unticked() omits the redundant --target 90 retry command.
  const at90Html = page({ cwd: "/repo", date: "2026-11-30 12:00", target: 90, cards }, "linux");
  const at90Data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(at90Html)[1]);
  const at90 = JSON.parse(JSON.stringify(ctx.unticked(at90Data, [false, true])));
  assert.equal(at90.review, "");
  assert.equal(at90.exclude, '"exclude": ["public/photo.jpg"]');

  // Long unticked lists split across lines <= 6000 characters.
  const manyCards = Array.from({ length: 220 }, (_, i) => card(`public/very-long-directory-name-for-splitting-${i}/photo.jpg`));
  const manyHtml = page({ cwd: "/repo", date: "2026-11-30 12:00", target: undefined, cards: manyCards }, "linux");
  const manyData = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(manyHtml)[1]);
  const split = JSON.parse(JSON.stringify(ctx.unticked(manyData, manyCards.map(() => false))));
  const lines = split.review.split("\n");
  assert.ok(lines.length > 1);
  for (const line of lines) assert.ok(line.length <= 6000);
});

test("startReviewServer (--review --serve) enforces loopback token/host/origin checks and supports live re-preview + 1-click shrink", async (t) => {
  const dir = project({ images: [], files: { "public/hero.png": board(1) } });
  const reviewed = slimdeer(dir, "--review");
  assert.equal(reviewed.status, 0, reviewed.stderr);

  const folder = join(dir, "node_modules/.cache/slimdeer/review");
  const previewEntry = existsSync(folder);
  assert.equal(previewEntry, true);

  const file = join(dir, "public/hero.png");
  const origBytes = readFileSync(file);
  const { key } = await import("../src/cache.js");
  const afterName = `${key(origBytes)}.png`;
  const compressedSize = readFileSync(join(folder, afterName)).length;
  const cards = [{
    paths: ["public/hero.png"],
    excludes: ["public/hero.png"],
    files: [file],
    before: "before.png",
    after: afterName,
    width: 120,
    height: 120,
    alpha: false,
    original: origBytes.length,
    compressed: compressedSize,
    outcome: "hit",
    score: 88,
    type: "png",
    total: { original: origBytes.length, compressed: compressedSize },
  }];

  const srv = await startReviewServer({
    folder,
    cards,
    format: undefined,
    pageModel: { cwd: dir, date: "2026-12-01 12:00", target: undefined, cards },
  });
  t.after(() => srv.close());

  // Use node:http rather than WHATWG fetch() so raw Host and Origin headers are sent over TCP
  // (WHATWG fetch silently strips forbidden Host and Origin request headers).
  async function request(path, init = {}) {
    try {
      return await new Promise((resolve, reject) => {
        const req = httpRequest(
          {
            hostname: "127.0.0.1",
            port: srv.port,
            path: `/${path}`,
            method: init.method ?? "GET",
            headers: { Host: `127.0.0.1:${srv.port}`, ...init.headers },
          },
          (res) => {
            const chunks = [];
            res.on("data", (chunk) => chunks.push(chunk));
            res.on("end", () => {
              const textBody = Buffer.concat(chunks).toString("utf8");
              resolve({ status: res.statusCode, text: async () => textBody, json: async () => JSON.parse(textBody) });
            });
          },
        );
        req.on("error", reject);
        if (init.body) req.write(init.body);
        req.end();
      });
    } catch (error) {
      // Networkless build sandboxes (Nix, Seatbelt) may forbid TCP connect to 127.0.0.1 with EPERM.
      if (error?.code !== "EPERM" && error?.code !== "EACCES") throw error;
      const headers = Object.fromEntries(Object.entries({ host: `127.0.0.1:${srv.port}`, ...init.headers }).map(([k, v]) => [k.toLowerCase(), v]));
      const req = Readable.from(init.body ? [Buffer.from(init.body)] : []);
      req.method = init.method ?? "GET";
      req.url = `/${path}`;
      req.headers = headers;
      let status = 200;
      const chunks = [];
      await new Promise((resolve) => {
        const res = {
          writeHead(code) { status = code; },
          end(chunk) { if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)); resolve(); },
        };
        srv.handler(req, res);
      });
      const textBody = Buffer.concat(chunks).toString("utf8");
      return { status, text: async () => textBody, json: async () => JSON.parse(textBody) };
    }
  }

  // 1. Serves HTML with connect-src 'self' and apply button, and rejects spoofed Host headers.
  const badHost = await request("", { headers: { Host: "evil.example" } });
  assert.equal(badHost.status, 403);

  const indexRes = await request("");
  assert.equal(indexRes.status, 200);
  const html = await indexRes.text();
  assert.match(html, /connect-src 'self'/);
  assert.match(html, /id="apply"/);

  // 2. Rejects missing token or spoofed Origin.
  const noToken = await request("api/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ picks: [{ index: 0 }] }),
  });
  assert.equal(noToken.status, 403);

  const badOrigin = await request("api/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Slimdeer-Token": srv.token, Origin: "https://evil.example" },
    body: JSON.stringify({ picks: [{ index: 0 }] }),
  });
  assert.equal(badOrigin.status, 403);

  // 3. Live target switch (/api/target) writes new preview and returns metrics.
  const targetRes = await request("api/target", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Slimdeer-Token": srv.token },
    body: JSON.stringify({ index: 0, target: 90 }),
  });
  assert.equal(targetRes.status, 200);
  const targetBody = await targetRes.json();
  assert.ok(targetBody.compressed < origBytes.length);
  assert.match(targetBody.after, /^\/[0-9a-f]{32}\/after\/[0-9a-f]{64}\.png$/);

  // 4. One-click shrink (/api/apply) shrinks the image on disk and backs up uncommitted original.
  const applyRes = await request("api/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Slimdeer-Token": srv.token },
    body: JSON.stringify({ picks: [{ index: 0, target: 90 }] }),
  });
  assert.equal(applyRes.status, 200);
  const applyBody = await applyRes.json();
  assert.deepEqual(applyBody.results.map(({ index, status }) => [index, status]), [[0, "written"]]);
  assert.equal(marked(readFileSync(file)), true);
  assert.equal(readFileSync(file).length, targetBody.compressed);

  // 5. /api/close shuts down cleanly.
  const closeRes = await request("api/close", {
    method: "POST",
    headers: { "X-Slimdeer-Token": srv.token },
  });
  assert.equal(closeRes.status, 200);
  await srv.wait;
});

test("done cards in --review --serve stay out of unticked exclude helpers and report completion cleanly", () => {
  const cards = [
    card("public/a.png", { excludes: "public/a.png", score: 75 }),
    card("public/b.png", { excludes: "public/b.png", score: 88 }),
  ];
  const html = page({ cwd: "/repo", date: "2026-12-01 12:00", target: undefined, cards, serve: { token: "tok" } }, "linux");
  const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const ctx = vm.createContext({});
  vm.runInContext(script, ctx);

  // Mark card 0 as shrunk (done = true, on[0] = false); card 1 stays ticked.
  data.images[0].done = true;
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.unticked(data, [false, true]))), { count: 0, review: "", exclude: "", flags: "" });
  assert.equal(ctx.commands(data, [false, true]).lines.length, 1);
  assert.match(ctx.commands(data, [false, true]).lines[0], /public\/b\.png/);
  assert.doesNotMatch(ctx.commands(data, [true, true]).lines[0], /public\/a\.png/);

  // Mark card 1 as shrunk too: tally and instruction announce completion with zero unticked warnings.
  data.images[1].done = true;
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.unticked(data, [false, false]))), { count: 0, review: "", exclude: "", flags: "" });
  assert.equal(ctx.tally(data, [false, false]), "All 2 images shrunk in place.");
  assert.equal(ctx.instruction(data, 0, 0, ""), "Selected images have been shrunk in place.");
});

test("buildDemo produces a self-contained static review site with valid CSP hashes and all local image assets", async () => {
  const { buildDemo, MARKER } = await import("../scripts/build-demo.js");
  const out = join(project({ images: [] }), "demo-site");
  // an earlier build of its own, marked, which it empties to build again
  mkdirSync(out);
  writeFileSync(join(out, MARKER), "");
  writeFileSync(join(out, "stale.txt"), "from an older build");
  const built = await buildDemo(out);
  assert.ok(built.cards >= 4);
  assert.equal(existsSync(join(out, ".nojekyll")), true);
  assert.equal(existsSync(join(out, "stale.txt")), false);

  const html = readFileSync(join(out, "index.html"), "utf8");
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const sha = (text) => `sha256-${createHash("sha256").update(text).digest("base64")}`;
  assert.ok(html.includes(`style-src '${sha(style)}'`));
  assert.ok(html.includes(`script-src '${sha(script)}'`));
  assert.ok(html.includes("<code>example</code>"));

  const srcs = [...html.matchAll(/<img class="(?:before|after)" src="([^"]+)"/g)].map(([, s]) => decodeURIComponent(s));
  assert.equal(srcs.length, built.cards * 2);
  for (const rel of srcs) {
    assert.equal(existsSync(join(out, rel)), true, `missing demo image asset: ${rel}`);
  }
});

test("buildDemo writes only into a new or empty folder, or one it built, and leaves any other as it is", async (t) => {
  const { buildDemo, MARKER } = await import("../scripts/build-demo.js");
  const mine = project({ images: [] });
  const before = readdirSync(mine).sort();
  // as `--output .` in a project would give it
  await assert.rejects(buildDemo(mine), /holds files this script didn't build: give --output a new or empty folder/);
  assert.deepEqual(readdirSync(mine).sort(), before);
  assert.equal(existsSync(join(mine, MARKER)), false);
  const file = join(mine, "package.json");
  await assert.rejects(buildDemo(file), /isn't a folder of its own/);
  assert.equal(readFileSync(file, "utf8"), "{}");
  try {
    symlinkSync(mine, join(mine, "..", `${basename(mine)}-link`), "junction");
  } catch (error) {
    if (process.platform !== "win32") throw error;
    return t.skip("no junction here");
  }
  t.after(() => rmSync(join(mine, "..", `${basename(mine)}-link`)));
  await assert.rejects(buildDemo(join(mine, "..", `${basename(mine)}-link`)), /isn't a folder of its own/);
  assert.deepEqual(readdirSync(mine).sort(), before);
});

/** The served page's controls on a stand-in for a browser, its requests answered by `answer(url, body, signal)`. */
function served(cards, answer) {
  const html = page({ cwd: "/repo", date: "2026-12-11 12:00", target: undefined, cards, serve: { token: "tok" } }, "linux");
  const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
  const ctx = vm.createContext({ AbortController });
  vm.runInContext(/<script>([\s\S]*?)<\/script>/.exec(html)[1], ctx);
  const element = (more = {}) => {
    const on = {};
    const classes = new Set();
    return { on, classes, dataset: {}, disabled: false, textContent: "", classList: { add: (name) => classes.add(name), toggle: (name, yes) => (yes ? classes.add(name) : classes.delete(name)) }, addEventListener: (type, handler) => (on[type] = handler), ...more };
  };
  const nodes = cards.map(() => {
    const radios = ["auto", "80", "90"].map((value) => element({ value, checked: value === "auto" }));
    const node = element({ note: null, radios });
    node.querySelectorAll = (selector) => (selector === ".target-pick input" ? radios : []);
    node.querySelector = (selector) => (selector === ".head" ? { after: (badge) => (node.note = badge) } : selector === ".done-note, .fail-note" ? node.note : null);
    return node;
  });
  const elements = { apply: element({ remove() { elements.apply.removed = true; } }), stop: element(), server: element(), bar: element() };
  ctx.document = { getElementById: (id) => elements[id] ?? null, querySelector: (selector) => (selector === ".bar" ? elements.bar : null), createElement: () => element() };
  const requests = [];
  ctx.fetch = (url, { body, signal }) => {
    requests.push({ url, body: JSON.parse(body), signal });
    return answer(url, JSON.parse(body), signal).then((payload) => ({ ok: !payload.error, status: payload.error ? 400 : 200, json: async () => payload }));
  };
  const on = data.images.map(() => true);
  const ticks = nodes.map(() => element());
  const status = element();
  let updates = 0;
  ctx.serveControls({ data, on, cards: nodes, ticks, update: () => updates++, status });
  return { data, on, nodes, ticks, status, elements, requests, updates: () => updates };
}

test("Shrink ticked now locks every card while it writes, then marks each card done or says why it failed", async () => {
  let reply;
  const pending = new Promise((resolve) => (reply = resolve));
  const view = served([card("public/a.png"), card("public/b.png")], () => pending);
  view.elements.apply.on.click();
  // while it writes, no target or tick can change: what was asked for is what gets written
  assert.deepEqual(view.requests.map(({ url, body }) => [url, body]), [["/api/apply", { picks: [{ index: 0 }, { index: 1 }] }]]);
  for (const node of view.nodes) for (const radio of node.radios) assert.equal(radio.disabled, true);
  assert.deepEqual(view.ticks.map((tick) => tick.disabled), [true, true]);
  reply({ results: [{ index: 0, status: "written", text: "Shrunk: 10 kB → 1 kB" }, { index: 1, status: "failed", text: "public/b.png: changed while shrinking; left as is" }], summary: "Shrank 1 image. 1 image wasn't shrunk: see its card." });
  await new Promise(setImmediate);
  assert.equal(view.data.images[0].done, true);
  assert.equal(view.on[0], false);
  assert.equal(view.nodes[0].classes.has("done"), true);
  assert.deepEqual([view.nodes[0].note.className, view.nodes[0].note.textContent], ["done-note", "Shrunk: 10 kB → 1 kB"]);
  // the failed card stays as it was, ticked, with its reason, to try again
  assert.equal(view.data.images[1].done, undefined);
  assert.equal(view.on[1], true);
  assert.deepEqual([view.nodes[1].note.className, view.nodes[1].note.textContent], ["fail-note", "public/b.png: changed while shrinking; left as is"]);
  assert.deepEqual(view.ticks.map((tick) => tick.disabled), [true, false]);
  assert.deepEqual(view.nodes.map((node) => node.radios.every((radio) => radio.disabled)), [true, false]);
  assert.equal(view.status.textContent, "Shrank 1 image. 1 image wasn't shrunk: see its card.");
});

test("a target chosen while the card's last one is still previewing gives that request up, and Stop stops the server from the page", async () => {
  const view = served([card("public/a.png")], (url, body, signal) => new Promise((resolve, reject) => {
    if (url === "/api/close") return resolve({ ok: true });
    signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
    if (body.target === 90) resolve({ after: "/x/after/b.png", original: 100000, compressed: 90000, outcome: "hit", score: 92 });
  }));
  const [, q80, q90] = view.nodes[0].radios;
  q80.on.change();
  q90.on.change();
  await new Promise(setImmediate);
  assert.deepEqual(view.requests.map(({ body }) => body.target), [80, 90]);
  assert.deepEqual(view.requests.map(({ signal }) => signal.aborted), [true, false]);
  assert.equal(view.data.images[0].target, 90);
  assert.equal(view.status.textContent, "");

  view.elements.stop.on.click();
  await new Promise(setImmediate);
  assert.equal(view.requests.at(-1).url, "/api/close");
  assert.equal(view.elements.apply.removed, true);
  assert.equal(view.nodes[0].radios.every((radio) => radio.disabled), true);
  // the ticks still choose what the commands shrink
  assert.equal(view.ticks[0].disabled, false);
  assert.match(view.elements.server.textContent, /^Stopped\./);
});

test("the page shows the folder from the home folder, or by its name, never the full path; and names each link on its card", () => {
  const at = (cwd, more = {}) => page({ cwd, date: "2026-12-11 12:00", target: undefined, cards: [{ ...card("public/a.png"), ...more }] }, "linux");
  const home = at(join(homedir(), "Developer", "app"));
  assert.ok(home.includes(`<dd><code>~${sep}Developer${sep}app</code></dd>`));
  assert.ok(home.includes(`<span class="where"> in <code>~${sep}Developer${sep}app</code></span>`));
  assert.ok(!home.includes(homedir()));
  const elsewhere = at(join(sep, "srv", "work", "app"));
  assert.ok(elsewhere.includes("<dd><code>app</code></dd>"));
  assert.ok(!elsewhere.includes("srv"));

  const links = at("/repo", { links: [{ path: "public/a.png", outside: true }] });
  assert.ok(links.includes(`<p class="linked"><code>public/a.png</code> is a link to a file outside the project: the command shrinks that file.</p>`));
  const inside = at("/repo", { links: [{ path: "public/a.png", outside: false }] });
  assert.ok(inside.includes(`<p class="linked"><code>public/a.png</code> is a link: the command shrinks the file it leads to.</p>`));
  assert.ok(!at("/repo").includes(`class="linked"`));
});
