// The review page itself: its script, run without a browser, and how it shows the images.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import vm from "node:vm";
import { page } from "../src/review-page.js";
import { checkCommand, shrinkCommand } from "../src/text.js";

const unescape = (text) => text.replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

/** The parts of a page: its data, its script, and per card its paths, both images' URLs and its zoom. */
function parse(html) {
  const data = JSON.parse(/<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1]);
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)[1];
  const cards = [...html.matchAll(/<article class="image[^"]*" id="image-\d+"[\s\S]*?<\/article>/g)].map(([block]) => ({
    path: unescape(/<h2 class="path" id="path-\d+">(.*?)<\/h2>/.exec(block)[1]),
    also: [...(/<p class="also">(.*?)<\/p>/.exec(block)?.[1] ?? "").matchAll(/<code>(.*?)<\/code>/g)].map(([, path]) => unescape(path)),
    before: unescape(/<img class="before" src="(.*?)"/.exec(block)[1]),
    after: unescape(/<img class="after" src="(.*?)"/.exec(block)[1]),
    zoom: /name="zoom-\d+" value="(\d+)" checked/.exec(block)[1],
    zooms: [...block.matchAll(/name="zoom-\d+" value="\d+"(?: checked)?><span>(.*?)<\/span>/g)].map(([, label]) => label),
    figure: /<figure class="(.*?)">/.exec(block)[1],
  }));
  return { data, script, cards };
}

/** The page's script run without a browser: its pure functions. */
function run(script) {
  const context = vm.createContext({});
  vm.runInContext(script, context);
  return context;
}

/**
 * The page's start() on a stand-in for a browser that shows no card, with the Show radio `checked`
 * already, as Firefox restores it on a reload before the script runs: the classes start() gives <main>.
 * `elements` are the ones a test watches, by id.
 */
function started(html, checked, elements = {}) {
  const noop = () => {};
  const element = (more) => ({ classList: { toggle: noop }, style: { setProperty: noop }, dataset: {}, addEventListener: noop, ...more });
  const classes = new Set();
  const main = element({ classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)) } });
  const data = element({ textContent: /<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1] });
  const radios = ["all", "low"].map((value) => element({ value, checked: value === checked }));
  const document = {
    getElementById: (id) => ({ data, main, ...elements })[id] ?? element(),
    querySelector: (selector) => (selector === "input[name=show]:checked" ? radios.find((radio) => radio.checked) : selector === ".bar" ? element() : null),
    querySelectorAll: (selector) => (selector === "input[name=show]" ? radios : []),
    documentElement: element(),
    body: element(),
  };
  const browser = { document, matchMedia: () => element({ matches: false }), ResizeObserver: class { observe() {} }, localStorage: { getItem: () => null } };
  vm.runInContext(parse(html).script, vm.createContext(browser));
  return [...classes];
}

/** A value made in the page's script, as a plain one of this realm, to compare. */
const plain = (value) => JSON.parse(JSON.stringify(value));

/** The page's text with its no-break spaces (between a size's number and unit) as plain ones. */
const spaced = (text) => text.replaceAll("\u00A0", " ");

/** A card for page(), as review.js makes them: `paths` are copies of one image. */
function card(paths, { saved = 5000, score = 90, width = 10, height = 10, alpha = false, outcome = "hit" } = {}) {
  paths = [paths].flat();
  const [original, compressed] = [100000, 100000 - saved];
  return { paths, before: paths[0], after: "x.png", width, height, alpha, original, compressed, outcome, score, total: { original: original * paths.length, compressed: compressed * paths.length } };
}

const model = (cards, more = {}) => ({ cwd: "/project", date: "2026-11-11 12:00", target: undefined, cards, ...more });

test("the page's script builds the ticked images' commands as the terminal does: quoted, with the target, split near 6000 characters", () => {
  const paths = ["public/a.png", "public/50% off.png", "src/b.png"];
  const cards = paths.map((path, i) => card(path, { saved: 30000 - i * 1000, score: 75 + i * 5 }));
  for (const platform of ["linux", "win32"]) {
    const { data, script } = parse(page(model(cards, { target: 80 }), platform));
    const { commands, tally } = run(script);
    assert.deepEqual(plain(commands(data, [true, true, true])), { lines: [shrinkCommand(paths, 80, platform).text], shell: shrinkCommand(paths, 80, platform).shell });
    assert.deepEqual(plain(commands(data, [true, false, true]).lines), [shrinkCommand([paths[0], paths[2]], 80, platform).text]);
    assert.deepEqual(plain(commands(data, [false, false, false])), { lines: [], shell: "" });
    assert.equal(spaced(tally(data, [true, false, true])), "2 of 3 images ticked: could save 58 kB (200 kB → 142 kB, 29% smaller)");
    assert.equal(tally(data, [false, false, false]), "None of the 3 images ticked.");
  }
  // on Windows, a path with % goes through PowerShell, and so does the whole command
  assert.equal(parse(page(model(cards), "win32")).data.images[1].powershell, true);
  // quality below 80, in whole numbers as shown: the first only
  assert.deepEqual(parse(page(model(cards))).data.images.map(({ low }) => low), [true, false, false]);
  // one picture, with its copy: both shrink, and count, together
  const copies = parse(page(model([card(["a.png", "b/a.png"], { saved: 30000 })])));
  const { commands, tally } = run(copies.script);
  assert.equal(commands(copies.data, [true]).lines[0], shrinkCommand(["a.png", "b/a.png"]).text);
  assert.equal(spaced(tally(copies.data, [true])), "Ticked: could save 60 kB (200 kB → 140 kB, 30% smaller)");
  assert.equal(tally(copies.data, [false]), "Not ticked.");

  // 300 long paths: several commands, each under the limit, together naming every image in order
  const many = Array.from({ length: 300 }, (_, i) => `public/blog-assets/some-long-post-name-${i}/header-image.png`);
  const big = parse(page(model(many.map((path) => card(path)), { target: 80 })));
  const { lines } = plain(run(big.script).commands(big.data, many.map(() => true)));
  assert.ok(lines.length > 1);
  for (const line of lines) {
    assert.ok(line.length <= 6000, String(line.length));
    assert.match(line, /^npx oxlint-plugin-slimdeer .* --target 80$/);
  }
  assert.deepEqual(lines.flatMap((line) => line.replace(/^npx oxlint-plugin-slimdeer /, "").replace(/ --target 80$/, "").split(" ")), many);
});

test("when the page can't copy the command, the reader sees what to press, not only a screen reader", async () => {
  const html = page(model([card("a.png")]));
  assert.ok(html.includes(`<p id="status" class="hidden" aria-live="polite"></p>`));
  const context = run(parse(html).script);
  // what copy() touches, the status hidden as the page starts it
  const classes = new Set(["hidden"]);
  const status = { textContent: "", classList: { toggle: (name, on) => void (on ? classes.add(name) : classes.delete(name)) } };
  const button = { textContent: "Copy" };
  const shown = {};
  let selected = null;
  Object.assign(context, {
    document: { getElementById: (id) => ({ copy: button, status })[id], createElement: () => ({ select() {}, remove() {} }), body: { append() {} }, execCommand: () => false },
    getSelection: () => ({ selectAllChildren: (node) => void (selected = node) }),
    navigator: { clipboard: { writeText: () => Promise.reject(new Error("denied")) } },
    setTimeout: () => {},
  });
  context.copy(["npx oxlint-plugin-slimdeer a.png"], shown);
  await new Promise(setImmediate);
  assert.equal(selected, shown);
  assert.equal(button.textContent, "Copy");
  assert.match(status.textContent, /^Couldn't copy\. The command is selected: press Ctrl\+C/);
  assert.equal(classes.has("hidden"), false);
  // copied: the button says so, and the line is for screen readers again
  context.navigator.clipboard.writeText = () => Promise.resolve();
  context.copy(["npx oxlint-plugin-slimdeer a.png"], shown);
  await new Promise(setImmediate);
  assert.equal(button.textContent, "Copied");
  assert.equal(status.textContent, "Copied the command.");
  assert.equal(classes.has("hidden"), true);
});

test("the page keeps each size's number and unit on one line, and with one image the tally, and the line under it, speak of its tick", () => {
  const html = page(model([card("a.png", { saved: 30000 })]));
  const { data, script } = parse(html);
  const { instruction, tally, unbroken } = run(script);
  // a no-break space between them, so a phone never starts a line with "kB"; a count still wraps
  assert.equal(unbroken("from 999 B to 1.0 MB, 3 images, 12 GB"), "from 999\u00A0B to 1.0\u00A0MB, 3 images, 12\u00A0GB");
  assert.ok(html.includes("<h1>1 image could be 30\u00A0kB smaller</h1>"));
  assert.ok(html.includes(`<p class="sum">100\u00A0kB → 70\u00A0kB, 30% smaller</p>`));
  assert.ok(html.includes("<p>30% smaller, 100\u00A0kB → 70\u00A0kB <span"));
  // one card: no "1 of 1 image ticked"
  assert.equal(tally(data, [true]), "Ticked: could save 30\u00A0kB (100\u00A0kB → 70\u00A0kB, 30% smaller)");
  assert.ok(html.includes(`<p id="tally" aria-live="polite">Ticked: could save 30\u00A0kB (100\u00A0kB → 70\u00A0kB, 30% smaller)</p>`));
  assert.equal(tally(data, [false]), "Not ticked.");
  assert.equal(instruction(data, 0, 0, ""), "Tick the image to shrink it, and the command that shrinks it appears here.");
  assert.equal(instruction({ ...data, images: [...data.images, ...data.images] }, 0, 0, ""), "Tick the images to shrink, and the command that shrinks them appears here.");
});

test("Copy says what it copied: the command, or the commands", () => {
  const context = run(parse(page(model([card("a.png")]))).script);
  // a browser with no clipboard API, whose old way copies or not
  const said = (lines, copied) => {
    const status = { classList: { toggle() {} } };
    let text;
    context.document = {
      getElementById: (id) => (id === "status" ? status : {}),
      createElement: () => ({ select() {}, remove() {} }),
      body: { append: (area) => (text = area.value) },
      execCommand: () => copied,
    };
    Object.assign(context, { navigator: {}, getSelection: () => ({ selectAllChildren() {} }), setTimeout() {} });
    context.copy(lines, {});
    assert.equal(text, lines.join("\n"));
    return status.textContent;
  };
  assert.equal(said(["npx a"], true), "Copied the command.");
  assert.equal(said(["npx a", "npx b"], true), "Copied the commands.");
  assert.equal(said(["npx a"], false), "Couldn't copy. The command is selected: press Ctrl+C (⌘C on a Mac).");
  assert.equal(said(["npx a", "npx b"], false), "Couldn't copy. The commands are selected: press Ctrl+C (⌘C on a Mac).");
});

test("the page's Copy button copies every command the bar gives", async () => {
  const html = page(model([card("a.png"), { ...card("b.png"), target: 80 }]));
  // a stand-in for a browser with a clipboard, which keeps each element by its id, with its handlers
  const noop = () => {};
  const elements = new Map();
  const element = (id) => {
    const on = {};
    if (!elements.has(id)) elements.set(id, { on, classList: { toggle: noop }, style: { setProperty: noop }, dataset: {}, addEventListener: (type, handler) => (on[type] = handler) });
    return elements.get(id);
  };
  element("data").textContent = /<script type="application\/json" id="data">([\s\S]*?)<\/script>/.exec(html)[1];
  let copied;
  const document = { getElementById: element, querySelector: (selector) => (selector === ".bar" ? element("bar") : null), querySelectorAll: () => [], documentElement: element("root"), body: element("body") };
  const clipboard = { writeText: async (text) => (copied = text) };
  vm.runInContext(parse(html).script, vm.createContext({ document, matchMedia: () => element("media"), ResizeObserver: class { observe() {} }, localStorage: { getItem: () => null }, navigator: { clipboard }, setTimeout: noop }));
  element("copy").on.click();
  // once the clipboard has answered
  await new Promise(setImmediate);
  assert.equal(copied, "npx oxlint-plugin-slimdeer a.png\nnpx oxlint-plugin-slimdeer b.png --target 80");
  assert.equal(element("status").textContent, "Copied the commands.");
});

test("when the ticks change, the line Copy wrote goes: it was about the commands before", () => {
  let change;
  const all = { checked: true, addEventListener: (type, listener) => (change = listener) };
  const classes = new Set(["hidden"]);
  const status = { textContent: "", classList: { toggle: (name, on) => void (on ? classes.add(name) : classes.delete(name)) } };
  started(page(model([card("a.png"), card("b.png")])), "all", { all, status });
  // a Copy that failed said so, and selected the command; then every image is unticked
  status.textContent = "Couldn't copy. The command is selected: press Ctrl+C.";
  classes.delete("hidden");
  all.checked = false;
  change();
  assert.equal(status.textContent, "");
  assert.equal(classes.has("hidden"), true);
});

test("a page of images at several targets says so, marks each card, and gives one command per target", () => {
  const at = (target, ...args) => ({ ...card(...args), target });
  const cards = [at(70, "public/a.png", { saved: 30000, score: 75 }), at(undefined, "public/b.png", { saved: 20000 }), at(70, ["c.png", "d/c.png"], { saved: 10000 })];
  const missed = [{ path: "m.png", original: 7000, score: 89.6, target: 90 }, { path: "n.png", original: 6000, score: 66, target: undefined }];
  const html = page(model(cards, { missed }));
  assert.ok(html.includes("<div><dt>Targets</dt><dd>each image at the target the lint flagged it at: quality 70 for 3 images, automatic (never below quality 70) for 1 image</dd></div>"), html);
  assert.equal(html.match(/<span class="dot" aria-hidden="true">·<\/span> <code>--target 70<\/code><\/p>/g).length, 2);
  assert.equal(html.match(/<span class="dot" aria-hidden="true">·<\/span> automatic target<\/p>/g).length, 1);
  const { data, script } = parse(html);
  const { commands, instruction } = run(script);
  // each target's images in one command, the biggest saving's first, so pasting both shrinks each as the page shows it
  assert.deepEqual(plain(commands(data, [true, true, true]).lines), [shrinkCommand(["public/a.png", "c.png", "d/c.png"], 70).text, shrinkCommand(["public/b.png"]).text]);
  assert.deepEqual(plain(commands(data, [false, true, true]).lines), [shrinkCommand(["public/b.png"]).text, shrinkCommand(["c.png", "d/c.png"], 70).text]);
  assert.deepEqual(plain(commands(data, [true, false, false]).lines), [shrinkCommand(["public/a.png"], 70).text]);
  assert.equal(instruction(data, 4, 2, ""), "To shrink them in place (lossy, so commit first), run these 2 commands");
  // what missed, each with its own target
  assert.ok(html.includes("<summary>2 images aren&#39;t here: no smaller file reaches its target.</summary>\n<ul><li><code>m.png</code>: best quality 89/100, short of --target 90</li><li><code>n.png</code>: best quality 66/100, short of the automatic quality</li></ul>"), html);
  // long lists are split per target, each line ending with its own
  const many = Array.from({ length: 400 }, (_, i) => at(i % 2 ? 70 : undefined, `public/blog-assets/some-long-post-name-${i}/header-image.png`));
  const big = parse(page(model(many)));
  const { lines } = plain(run(big.script).commands(big.data, many.map(() => true)));
  assert.ok(lines.length > 2, String(lines.length));
  for (const line of lines) assert.ok(line.length <= 6000, String(line.length));
  const ends = lines.map((line) => line.endsWith(" --target 70"));
  assert.deepEqual(ends, [...ends].sort(), "each target's commands together");
  // one target: the header says it, and no card does
  const one = page(model([at(90, "a.png"), at(90, "b.png")]));
  assert.ok(one.includes("<div><dt>Target</dt><dd>quality 90 (<code>--target 90</code>)</dd></div>"));
  assert.ok(!one.includes("automatic target") && !one.includes("</span> <code>--target"));
});

test("each image opens at a zoom that shows its pixels: a small icon enlarged, a long strip at 100%, the rest to fit", () => {
  const sizes = [[32, 32], [100, 100], [600, 6000], [6000, 300], [800, 600], [128, 20]];
  const html = page(model(sizes.map(([width, height], i) => card(`${i}.png`, { width, height }))));
  const { cards } = parse(html);
  assert.deepEqual(cards.map(({ zoom }) => zoom), ["8", "2", "1", "1", "0", "1"]);
  assert.deepEqual(cards.map(({ figure }) => figure), ["compare zoomed pixels", "compare zoomed pixels", "compare zoomed", "compare zoomed", "compare", "compare zoomed"]);
  // beyond 200% only where it opens there
  assert.deepEqual(cards[0].zooms, ["Fit", "100%", "200%", "800%"]);
  assert.deepEqual(cards[1].zooms, ["Fit", "100%", "200%"]);
  assert.ok(html.includes("#image-0 { --w: 32; --h: 32; --z: 8; }"));
  assert.ok(html.includes("#image-4 { --w: 800; --h: 600; --z: 1; }"));
});

test("printed, the page ends with the bar instead of covering a card, keeps each card to a page, puts a fitted image's divider in the middle, and gives the command whole", () => {
  const print = /@media print \{\n([\s\S]*?)\n\}/.exec(page(model([card("a.png"), card("b.png")])))?.[1] ?? "";
  assert.match(print, /^ {2}\.bar \{ position: static;/m);
  assert.match(print, /^ {2}\.image \{ break-inside: avoid; \}$/m);
  // the script sets the divider in pixels of the screen's frame, which the paper's isn't; a zoomed
  // image's cut is in pixels of the whole image, so the divider stays over it
  assert.match(print, /^ {2}\.compare:not\(\.zoomed\) \.view \{ --d: 50% !important; --x: 50% !important; \}$/m);
  assert.match(print, /^ {2}\.grip \{ display: none; \}$/m);
  // paper has no scroll bar: the command wraps, all of it in view; Copy and what it said are for the screen
  assert.match(print, /^ {2}#command \{ max-height: none; white-space: pre-wrap; overflow-wrap: anywhere; \}$/m);
  assert.match(print, /^ {2}#copy, #status \{ display: none; \}$/m);
});

test("the divider's grip sits near the top of a tall image, where a laptop's first screen shows it, over the keyboard's slider", () => {
  const style = /<style>([\s\S]*?)<\/style>/.exec(page(model([card("a.png", { width: 1280, height: 758 })])))[1];
  const top = (rule) => new RegExp(`^\\${rule} \\{[^}]*?\\btop: ([^;]+);`, "m").exec(style)[1];
  assert.equal(top(".grip"), "min(50%, 160px)");
  // focus scrolls the slider above the bar, and its ring is drawn on the grip: the two move together
  assert.equal(top(".slider"), top(".grip"));
});

test("the page offers each view only where it does something: a filter, a background, the bulk ticks, a list to jump from", () => {
  const has = (html, text) => html.includes(text);
  const mixed = page(model([card("a.png", { score: 75, alpha: true }), card("b.png", { score: 90 }), card("c.png", { outcome: "lossless", score: 100 })]));
  assert.ok(has(mixed, `<input autocomplete="off" type="radio" name="show" value="low"><span>Quality below 80 (1)</span>`));
  assert.ok(has(mixed, `<legend>Background<span class="hidden"> behind transparent images</span></legend>`));
  assert.ok(has(mixed, `<article class="image low-card" id="image-0"`));
  assert.ok(has(mixed, `id="all" checked> Tick all</label>`));
  assert.ok(!has(mixed, `class="index"`));
  // all below 80, or none: no filter; no transparency: no background
  const opaque = page(model([card("a.png", { score: 75 }), card("b.png", { score: 72 })]));
  assert.ok(!has(opaque, `name="show"`));
  assert.ok(!has(opaque, `name="bg"`));
  // one image: nothing to tick in bulk
  const one = page(model([card("a.png")]));
  assert.ok(!has(one, `id="all"`));
  assert.ok(!has(one, `id="low"`));
  // ten: a list, biggest saving first, each linking to its card
  const ten = page(model(Array.from({ length: 10 }, (_, i) => card(i === 1 ? ["1.png", "copy/1.png"] : `${i}.png`, { saved: 10000 - i }))));
  const links = [...ten.matchAll(/<td><a href="#image-(\d+)">(.*?)<\/a>/g)].map(([, i, path]) => `${i}:${path}`);
  assert.deepEqual(links, Array.from({ length: 10 }, (_, i) => `${i}:${i}.png`));
  // the filter follows the radio checked when the page starts, as Firefox keeps it across a reload
  assert.deepEqual(started(mixed, "low"), ["only-low"]);
  assert.deepEqual(started(mixed, "all"), []);
  // copies: one copy's numbers, as the card's picture is one copy, said to be each one's, as the
  // card's tick shrinks them all
  assert.ok(has(ten, `1.png</a> <span class="muted">(2 copies)</span></td><td>10 kB each</td><td class="size">100 kB → 90 kB each</td>`), ten);
  assert.ok(has(spaced(ten), `<p>10% smaller, 100 kB → 90 kB each <span class="dot"`));
  assert.ok(has(ten, `0.png</a></td><td>10 kB</td><td class="size">100 kB → 90 kB</td>`));
  assert.equal(ten.match(/ each <span class="dot"/g).length, 1);
});

test("the page names what it leaves out: images turned down, with the command to try them lower, ones that missed the target, and errors", () => {
  const hostile = `public/<b>"x" & 'y'.png`;
  const declined = [{ file: "/p/a.png", path: "a.png", original: 5000, score: 65.2 }, { file: "/p/x.png", path: hostile, original: 9000, score: 61 }];
  // rounded down: a miss's best is below its target
  const missed = [{ file: "/p/m.png", path: "m.png", original: 7000, score: 89.6 }];
  const errors = [{ file: "/p/e.png", path: "e <1>.png", message: "not measured: EACCES: permission denied, mkdir '/p/<x>'" }];
  const settings = { exclude: ["fixtures"], cacheDir: undefined, minSavedBytes: undefined, minSavedPercent: undefined };
  for (const platform of ["linux", "win32"]) {
    const html = page(model([card("a.png")], { target: undefined, declined, missed, errors, settings }), platform);
    const command = checkCommand([hostile, "a.png"], { exclude: ["fixtures"], target: 60 }, platform);
    assert.ok(html.includes("<summary>2 images can&#39;t be made smaller without a visible difference (best quality below 70), so they aren&#39;t here.</summary>"));
    assert.ok(html.includes("<li><code>public/&#60;b&#62;&#34;x&#34; &#38; &#39;y&#39;.png</code>: best quality 61/100</li><li><code>a.png</code>: best quality 65/100</li>"));
    assert.ok(html.includes(`<p>To try them at a lower target, run${command.shell}:</p>\n<pre>${command.text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)}</pre>`));
    assert.ok(html.includes("<summary>1 image isn&#39;t here: no smaller file reaches the automatic quality.</summary>\n<ul><li><code>m.png</code>: best quality 89/100</li></ul>"));
    assert.ok(html.includes("<li><code>e &#60;1&#62;.png</code>: not measured: EACCES: permission denied, mkdir &#39;/p/&#60;x&#62;&#39;</li>"));
    assert.ok(!html.includes(`<b>"x"`));
  }
  assert.ok(page(model([card("a.png")], { target: 90, missed })).includes("<summary>1 image isn&#39;t here: no smaller file reaches --target 90.</summary>"));
  // the command to try them lower wraps, all of it in view: a scroll bar may not show
  assert.match(page(model([card("a.png")], { declined })), /\.unlisted pre \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere;/);
});

test("a screen reader hears the new totals after each tick, as the page rewrites them", () => {
  const html = page(model([card("a.png"), card("b.png")]));
  assert.match(html, /<p id="tally" aria-live="polite">2 of 2 images ticked: /);
});

test("the browser puts none of the page's controls back as they were, so a box never shows unticked while the command shrinks its image", () => {
  const html = page(model([card("a.png", { score: 75, alpha: true }), card("b.png", { score: 90 })]));
  const inputs = html.match(/<input\b[^>]*>/g);
  // the ticks, the bulk tick, the filter, the backgrounds, and each card's four zooms and divider
  assert.equal(inputs.length, 2 + 1 + 2 + 3 + 2 * (4 + 1));
  for (const input of inputs) assert.match(input, /^<input autocomplete="off" /);
});

test("the page runs only its own script and style, and loads nothing from the network", () => {
  const cards = [card("a.png", { outcome: "lossless", score: 100, alpha: true, width: 4, height: 3 }), card("b.png", { score: 71 })];
  const html = page(model(cards, { declined: [{ path: "d.png", original: 1, score: 50 }], errors: [{ path: "e.png", message: "no" }] }));
  const policy = /<meta http-equiv="Content-Security-Policy" content="(.*?)">/.exec(html)[1];
  const hash = (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
  assert.ok(policy.startsWith("default-src 'none'; img-src 'self' file:; "), policy);
  assert.ok(policy.includes(`style-src ${hash(/<style>([\s\S]*?)<\/style>/.exec(html)[1])};`));
  assert.ok(policy.includes(`script-src ${hash(/<script>([\s\S]*?)<\/script>/.exec(html)[1])};`));
  // no inline handler or style attribute, which the policy would block
  assert.doesNotMatch(html, /\son[a-z]+=|\sstyle=/);
  assert.match(html, /Lossless: looks identical/);
  assert.match(html, /<dd>automatic, never below quality 70<\/dd>/);
  assert.match(html, /aria-label="Divider for b\.png: before on its left, after on its right"/);
});

test("the bar stays at the bottom of the window, and keyboard focus above it, only where the window has room for an image", () => {
  const html = page(model([card("a.png"), card("b.png")]));
  const { script } = parse(html);
  const style = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
  assert.match(style, /\n\.bar \{ position: sticky; bottom: 0;/);
  assert.match(style, /\n:root \{ scroll-padding-bottom: calc\(var\(--bar, 0px\) \+ 12px\); \}/);
  // a phone on its side, a page zoomed in far: the bar ends the page, and focus isn't padded for it
  const start = style.indexOf("@media (max-height: 480px) {");
  assert.notEqual(start, -1);
  const short = style.slice(start, style.indexOf("\n}", start));
  assert.match(short, /\n {2}\.bar \{ position: static; \}/);
  assert.match(short, /\n {2}:root \{ scroll-padding-bottom: 0; \}/);
  // the script gives the bar's height, not the padding: an inline padding would beat the short window's
  assert.match(script, /setProperty\("--bar", `\$\{bar\.offsetHeight\}px`\)/);
  assert.doesNotMatch(script, /scroll-padding/);
});

test("the first Tab on the page offers to skip every card's controls to the command", () => {
  const html = page(model([card("a.png"), card("b.png")]));
  assert.match(html, /<body>\n<a class="skip" href="#command">Skip to the command<\/a>\n<header/);
  assert.match(html, /<pre id="command" tabindex="0"/);
});

test("viewer fixes an already-loaded EXIF-rotated photo's aspect ratio and cleans up touch tap listeners", () => {
  const html = page(model([card("photo.jpg", { width: 800, height: 600 })]));
  const context = vm.createContext({ ResizeObserver: class { observe() {} } });
  vm.runInContext(parse(html).script, context);
  const emitter = () => {
    const map = new Map();
    return {
      listeners: map,
      addEventListener(type, fn) {
        if (!map.has(type)) map.set(type, new Set());
        map.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        map.get(type)?.delete(fn);
      },
      emit(type, event) {
        for (const fn of new Set(map.get(type))) fn(event);
      },
    };
  };
  const props = new Map();
  const figure = {
    classList: { contains: () => false, toggle: () => {} },
    style: { setProperty: (k, v) => props.set(k, v) },
    querySelector: (sel) => (sel === ".view" ? view : null),
  };
  const view = {
    ...emitter(),
    classList: { add: () => {}, remove: () => {} },
    style: { setProperty: () => {} },
    setPointerCapture: () => {},
    querySelector: (sel) => ({ ".pan": pan, ".before": before, ".slider": slider })[sel],
  };
  const pan = { ...emitter(), clientWidth: 400, scrollLeft: 0, scrollTop: 0, scrollWidth: 400, scrollHeight: 300, getBoundingClientRect: () => ({ left: 0 }) };
  const before = { ...emitter(), complete: true, naturalWidth: 600, naturalHeight: 800, getAttribute: (name) => ({ width: "800", height: "600" })[name] };
  const slider = { ...emitter(), value: "50", setAttribute: () => {}, focus: () => {} };
  const radio = { ...emitter(), value: "0", checked: true };
  const cardEl = { querySelector: (sel) => (sel === ".compare" ? figure : null), querySelectorAll: () => [radio] };

  context.viewer(cardEl);
  assert.deepEqual([props.get("--w"), props.get("--h")], ["600", "800"]);
  assert.equal(before.listeners.get("load")?.size ?? 0, 0);

  // a touch tap (pointerdown then pointerup without dragging) leaves no dangling listeners
  const target = { closest: () => null };
  view.emit("pointerdown", { button: 0, pointerType: "touch", pointerId: 1, clientX: 100, clientY: 100, target });
  assert.equal(view.listeners.get("pointermove")?.size, 1);
  assert.equal(view.listeners.get("pointerup")?.size, 1);
  assert.equal(view.listeners.get("pointercancel")?.size, 1);
  view.emit("pointerup", { pointerId: 1 });
  assert.equal(view.listeners.get("pointermove")?.size, 0);
  assert.equal(view.listeners.get("pointerup")?.size, 0);
  assert.equal(view.listeners.get("pointercancel")?.size, 0);
});

test("a live page's heading, sentence and tally follow what it shrank; one of copies, which leaves the images, keeps its own", () => {
  const { data, script } = parse(page(model([card("a.png", { saved: 30000 }), card(["b.png", "copy/b.png"], { saved: 20000 })], { serve: { token: "t" } })));
  const { heading, changes, tally } = run(script);
  const says = () => ({ ...Object.fromEntries(Object.entries(plain(heading(data))).map(([name, text]) => [name, spaced(text)])), changes: changes(data) });
  assert.deepEqual(says(), { title: "3 images could be 70 kB smaller", sum: "300 kB → 230 kB, 23% smaller", changes: "Nothing was uploaded, and no image file was changed." });
  data.images[1].done = true;
  assert.deepEqual(says(), { title: "1 image could be 30 kB smaller", sum: "100 kB → 70 kB, 30% smaller", changes: "Nothing was uploaded, and this page shrank 2 image files in place." });
  assert.equal(tally(data, [false, false]), "The remaining image isn't ticked.");
  // a card of copies, one of which couldn't be written
  assert.match(changes({ images: [{ count: 1, done: true }, { count: 3, wrote: 2 }, { count: 1 }] }), /this page shrank 3 image files in place\.$/);
  data.images[0].done = true;
  assert.deepEqual(says(), { title: "3 images are 70 kB smaller", sum: "300 kB → 230 kB, 23% smaller", changes: "Nothing was uploaded, and this page shrank 3 image files in place." });
  assert.equal(spaced(heading({ ...data, name: "WebP" }).title), "as WebP, 3 images could be 70 kB smaller");
});

test("the box for unticked images takes no keyboard focus while every image is ticked", () => {
  const html = page(model([card("a.png"), card("b.png")]));
  // hidden by the attribute, which no rule of the page's style shows again
  assert.ok(html.includes(`<details id="skipped" class="skipped" hidden>`));
  assert.doesNotMatch(/<style>([\s\S]*?)<\/style>/.exec(html)[1], /\.skipped \{[^}]*display/);
  let change;
  const box = {};
  const all = { checked: true, addEventListener: (type, listener) => (change = listener) };
  started(html, "all", { all, skipped: box });
  assert.equal(box.hidden, true);
  all.checked = false;
  change();
  assert.equal(box.hidden, false);
});
