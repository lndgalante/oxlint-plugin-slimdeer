// Review page extras: "Hold for before" flicker controls and unticked follow-up actions
// (higher-quality --review command and JSON "exclude" snippet).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import vm from "node:vm";
import { page } from "../src/review-page.js";
import { quote, shrinkCommand } from "../src/text.js";

function card(paths, { saved = 5000, score = 75, width = 200, height = 120, alpha = false, outcome = "hit" } = {}) {
  paths = [paths].flat();
  const [original, compressed] = [100000, 100000 - saved];
  return { paths, before: paths[0], after: "x.png", width, height, alpha, original, compressed, outcome, score, total: { original: original * paths.length, compressed: compressed * paths.length } };
}

test("review page includes Hold for before controls and valid CSP hashes", () => {
  const html = page({ cwd: "/project", date: "2026-11-30 12:00", target: undefined, cards: [card("public/photo.jpg")] }, "linux");
  assert.match(html, /<button type="button" class="peek" aria-pressed="false">Hold for before<\/button>/);
  assert.match(html, /hold Space or “Hold for before” to flicker/);

  // Verify inline style and script match the CSP sha256 hashes.
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const sha = (text) => `sha256-${createHash("sha256").update(text).digest("base64")}`;
  assert.ok(html.includes(`style-src '${sha(style)}'`));
  assert.ok(html.includes(`script-src '${sha(script)}'`));
});

test("unticked() generates a --review --target 90 command and JSON exclude snippet for unticked images", () => {
  const cards = [card("public/photo.jpg"), card(["public/hero.png", "src/hero-copy.png"], { score: 87 })];
  const html = page({ cwd: "/project", date: "2026-11-30 12:00", target: undefined, cards }, "linux");
  const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const ctx = vm.createContext({});
  vm.runInContext(script, ctx);

  assert.deepEqual(JSON.parse(JSON.stringify(ctx.unticked(data, [true, true]))), { count: 0, review: "", exclude: "" });

  const one = JSON.parse(JSON.stringify(ctx.unticked(data, [false, true])));
  assert.equal(one.count, 1);
  assert.equal(one.review, `${shrinkCommand([], undefined, "linux").text} --review ${quote("public/photo.jpg", "linux")} --target 90`);
  assert.equal(one.exclude, '"exclude": ["public/photo.jpg"]');

  const all = JSON.parse(JSON.stringify(ctx.unticked(data, [false, false])));
  assert.equal(all.count, 3);
  assert.equal(all.exclude, '"exclude": ["public/photo.jpg","public/hero.png","src/hero-copy.png"]');

  // With --format webp, the retry command preserves --format webp.
  const webpCards = cards.map((item) => ({ ...item, type: "png", sameFormat: { compressed: 50000, outcome: "hit", score: 85 }, base: 50000 }));
  const webpHtml = page({ cwd: "/project", date: "2026-11-30 12:00", target: undefined, format: "webp", cards: webpCards }, "linux");
  const webpData = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(webpHtml)[1]);
  const webpScript = /<script>([\s\S]*?)<\/script>/.exec(webpHtml)[1];
  const webpCtx = vm.createContext({});
  vm.runInContext(webpScript, webpCtx);
  const webpUnticked = JSON.parse(JSON.stringify(webpCtx.unticked(webpData, [false, true])));
  assert.match(webpUnticked.review, /--review public\/photo\.jpg --format webp --target 90$/);
});
