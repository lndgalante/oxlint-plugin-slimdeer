// Review page extras: "Hold for before" flicker/toggle controls, unticked follow-up actions,
// sticky footer overflow bounds, and interactive `--review --serve` loopback server.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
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
  assert.match(targetBody.after, /^\/after\/[0-9a-f]{64}\.png$/);

  // 4. One-click shrink (/api/apply) shrinks the image on disk and backs up uncommitted original.
  const applyRes = await request("api/apply", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Slimdeer-Token": srv.token },
    body: JSON.stringify({ picks: [{ index: 0, target: 90 }] }),
  });
  assert.equal(applyRes.status, 200);
  const applyBody = await applyRes.json();
  assert.equal(applyBody.applied.length, 1);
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
  const { buildDemo } = await import("../scripts/build-demo.js");
  const out = join(project({ images: [] }), "demo-site");
  const built = await buildDemo(out);
  assert.ok(built.cards >= 4);
  assert.equal(existsSync(join(out, ".nojekyll")), true);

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
