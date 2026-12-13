// The review page (review.js): one HTML file with its style and script inline, so it opens from disk
// with no server and makes no request. Every file name in it is hostile input: escaped in the HTML,
// percent-encoded in a URL, and in the script's data with "<" escaped, so a name can't end the block.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, isAbsolute, relative, sep } from "node:path";
import { FLOOR } from "./cache.js";
// the target --check suggests for the images the automatic target turned down, and how many of the
// biggest its command names; with a format, what it says of copies that wouldn't save enough
import { COMMAND_ROWS, LOWER, shortfall } from "./check.js";
import { FORMATS, own, sameText, SUGGESTED } from "./convert.js";
import { capital } from "./markdown.js";
import { THRESHOLDS } from "./options.js";
import { within } from "./paths.js";
import { commands, copy, follow, instruction, serveControls, start, startDemo, startViews, tally, unbroken, unshown, unticked, viewer } from "./review-client.js";
import { apart, checkCommand, count, literal, looks, pathFrom, quote, REVIEW, seeFirst as low, shrinkCommand, size, smaller } from "./text.js";

// A command longer than this is split in two, and so on: cmd.exe takes at most 8191 characters, and
// npx's shim on Windows passes the arguments through it.
const LIMIT = 6000;
// From this many images, a list to jump from: below it, the cards are the list.
const LIST = 10;
// On every control, so the browser puts none of them back as they were: Chrome does that (going Back
// to the page, for one) after the script has started with every image ticked, and a box would then
// show unticked while the command still shrinks its image.
const UNSAVED = `autocomplete="off"`;
// What an AVIF page shows where a browser can't show its "after".
const UNSHOWN = "This browser can't show AVIF (Safari needs 16.4 or later).";
// Normalize CRLF to LF on Windows checkouts so HTML5 <style>/<script> parsing matches CSP sha256 hashes.
const STYLE = readFileSync(new URL("./review-page.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
// A page of copies adds what to keep in mind before converting, what its command does, and, where an
// "after" can't be shown, a blank right of the divider, where the "after" would be, and the reason under it.
const COPIES_STYLE = readFileSync(new URL("./review-page-copies.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");

/**
 * The page for `cards` (biggest saving first), each one picture: { paths (its copies, the first
 * shown), before, after (URLs from the page's folder), width, height, alpha, original, compressed,
 * outcome, score (of one copy), target, total: { original, compressed } (of all copies) }; with the
 * command pieces for `platform`'s shell. `cwd` is where the command runs; `declined`, `missed` (each
 * with its target), `known` ({ path, reason }: what a known bug of the engine keeps from being
 * measured) and `errors` (as measureAll() gives them) are what isn't shown, and `settings` the
 * options to check them again. A card or missed image without a target of its own has `target`.
 *
 * With `format` ("webp", "avif"), each "after" is the image's copy in that format, and its card has
 * the image's `type`, its own shrink (`sameFormat`) and what that leaves (`base`), as measureAll()
 * gives them; `notWorthIt` (each with its target), `leftOut` and `existing` are the other images not
 * shown, and `cautions(show)` what to keep in mind before converting (check.js cautionsOf()). Without
 * one, `hint` ({ text, shell }) is the command that reviews the images as WebP, if the page offers it.
 */
export function page({ cwd, date, target, cards, declined = [], missed = [], known = [], errors = [], settings = {}, format, notWorthIt = [], leftOut = [], existing = [], cautions = () => [], hint = null, serve = null, bundle = false, demo = bundle }, platform = process.platform) {
  const targetOf = (item) => (Object.hasOwn(item, "target") ? item.target : target);
  // a lint's list may name images at several targets: each card says its own, and each gets a command
  const targets = [...new Set(cards.map(targetOf))];
  const mixed = targets.length > 1;
  const as = format ? FORMATS[format] : null;
  const data = demo ? { images: cards.map(({ paths, total }) => ({ count: paths.length, ...total })) } : scriptData(cards, targetOf, format, settings, serve, platform);
  const { images } = data;
  // a card written from the served page is done, and never ticked again (review-server.js)
  const on = images.map((image) => !image.done);
  const files = images.reduce((sum, image) => sum + image.count, 0);
  const ticked = images.reduce((sum, image, i) => sum + (on[i] ? image.count : 0), 0);
  const original = images.reduce((sum, image) => sum + image.original, 0);
  const compressed = images.reduce((sum, image) => sum + image.compressed, 0);
  const headline = `${as ? `as ${as.name}, ` : ""}${count(files, "image")} could be ${size(original - compressed)} smaller`;
  const sum = `${size(original)} → ${size(compressed)}, ${smaller(original, compressed)}% smaller`;
  const style = `${STYLE}${as ? COPIES_STYLE : ""}${cards.map((card, i) => `#image-${i} { --w: ${card.width}; --h: ${card.height}; --z: ${zoom(card).first || 1}; }`).join("\n")}\n`;
  // an AVIF page says where a browser can't show the copy
  const run = demo ? "startDemo();" : format === "avif" ? `{\n  start();\n  unshown(${JSON.stringify(UNSHOWN)});\n}` : "start();";
  const views = [startViews, viewer, follow, copy];
  const fns = demo ? [startDemo, ...views] : [size, smaller, count, looks, commands, unticked, tally, instruction, unbroken, start, ...views, ...(serve ? [serveControls] : []), ...(format === "avif" ? [unshown] : [])];
  const script = `"use strict";\n${fns.map((fn) => String(fn).replace(/\r\n/g, "\n")).join("\n\n")}\n\nif (typeof document === "object") ${run}\n`;
  const { lines, shell } = demo ? { lines: ["npx oxlint-plugin-slimdeer --check"] } : commands(data, on);
  const lows = cards.filter(low).length;
  const several = cards.length > 1;
  const show = lows > 0 && lows < cards.length ? choice("show", "Show", [["all", "All"], ["low", `Quality below ${REVIEW} (${lows})`]]) : "";
  const backgrounds = cards.some(({ alpha }) => alpha) ? choice("bg", "Background", [["checks", "Checks"], ["white", "White"], ["black", "Black"]], " behind transparent images") : "";
  const connectSrc = serve ? "; connect-src 'self'" : "";
  const applyButton = serve ? `<button type="button" id="apply" class="primary">${as ? `Write ${as.name} files` : "Shrink ticked now"}</button>` : "";
  // the folder as a page passed around or caught in a screenshot may show it: never the person's name
  // in /Users/<name>, nor where else the disk keeps it
  const folder = escape(shown(cwd));

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:; style-src '${hash(style)}'; script-src '${hash(script)}'${connectSrc}; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="light dark">
<meta name="referrer" content="no-referrer">
<title>slimdeer review: ${escape(headline)}</title>
<style>${style}</style>
</head>
<body>
<a class="skip" href="#command">Skip to the command</a>
<header class="top">
<div class="lead">
<p class="tool">${bundle ? "Slimdeer · Review bundle" : demo ? "Slimdeer demo · Example images" : "slimdeer review"}</p>
<h1>${escape(unbroken(capital(headline)))}</h1>
<p class="sum">${escape(unbroken(as ? `${sum}; shrunk in place at the same quality, ${files === 1 ? "it" : "they"} would be ${size(cards.reduce((total, card) => total + card.base * card.paths.length, 0))}` : sum))}</p>
<dl class="meta">
<div><dt>Folder</dt><dd><code>${folder}</code></dd></div>
${as ? `<div><dt>Format</dt><dd>${as.name}, written next to ${files === 1 ? "the original" : "each original"}, which stays</dd></div>\n` : ""}${mixed ? `<div><dt>Targets</dt><dd>${eachTarget(cards, targetOf, as)}</dd></div>` : `<div><dt>Target</dt><dd>${targets[0] === undefined ? automatic(as, files) : `quality ${escape(targets[0])} (<code>--target ${escape(targets[0])}</code>)`}</dd></div>`}
<div><dt>Date</dt><dd>${escape(date)}</dd></div>
${serve ? `<div><dt>Server</dt><dd><span id="server">On this computer only</span> <button type="button" id="stop">Stop</button></dd></div>\n` : ""}</dl>
${as ? cautioned(cautions) : ""}</div>
<div class="notes">
<details class="about" id="about" open><summary>What the numbers mean</summary>
<p>Quality is SSIMULACRA2, out of 100: 90+ looks identical, 80+ the same side by side, 70+ close, with differences you might spot side by side, below 70 visibly different.</p>
${!demo && images[0]?.proofs ? "<p>Keep <code>--reviewed</code> in the command. It checks each path, original, target and preview before writing. Run review again if any changed.</p>\n" : ""}<p>${bundle ? "This bundle shows copies of the files at review time. Run <code>npx oxlint-plugin-slimdeer --review --open</code> in the source checkout to review current files before writing." : demo ? "These examples come from the Slimdeer repository. Try the same comparison in your project with <code>npx oxlint-plugin-slimdeer --review --open</code>. Your images stay on your computer." : as ? about(as, files) : "Each “after” is the file the command writes, byte for byte. Nothing was uploaded, and no image file was changed."}</p>
${hint ? `<p>As WebP or AVIF? <code>${escape(hint.text)}</code>${hint.shell ? ", run in PowerShell," : ""} compares each image as WebP at the same quality as the file above. A new format means a new file name, so the code that uses the image has to change.</p>\n` : ""}</details>
${demo ? "" : unlisted({ declined, missed, known, errors, notWorthIt, leftOut, existing, as, cwd, targetOf, settings }, platform)}
</div>
</header>
<main id="main">
<div class="tools">
<p class="how">Drag the divider to compare, hold Space or “Hold for before” to flicker, or focus the divider and use the arrow keys. Fit can hide differences: 100% and 200% show the pixels.</p>
<div class="views">${show}${backgrounds}</div>
${several && !demo ? `<div class="bulk"><label class="all"><input ${UNSAVED} type="checkbox" id="all" checked> Tick all</label><button type="button" id="low"${lows ? "" : " disabled"}>Untick quality below ${REVIEW}</button></div>` : ""}
</div>
${cards.length >= LIST ? index(cards) : ""}
${cards.map((image, i) => card(image, i, targetOf(image), mixed, as, Boolean(serve), demo)).join("\n")}
</main>
<section class="bar" aria-label="${demo ? "Check my project" : as ? `Write the ticked images as ${as.name}` : "Shrink the ticked images"}">
<div class="bar-in">
${demo ? `<div class="demo-next"><h2>Check my project</h2><a href="https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/ci.md#0-zero-install-github-action">Add the PR check</a></div>
<p class="say">Run in your project folder. No images change. Exit 1 means savings found. Exit 2 means the check was incomplete.</p>` : `<p id="tally" aria-live="polite">${escape(tally(data, on))}</p>
<p class="say"><span id="say">${escape(instruction(data, ticked, lines.length, shell))}</span><span class="where"> in <code>${folder}</code></span><span class="colon">:</span></p>`}
<div class="cmd"><pre id="command" tabindex="0" role="region" aria-label="Command">${escape(lines.join("\n"))}</pre><button type="button" id="copy">Copy</button>${applyButton}</div>
${as ? `<p class="writes">${escape(writes(as, files, lines.length))}</p>\n` : ""}<p id="status" class="hidden" aria-live="polite"></p>
${demo ? "" : `<details id="skipped" class="skipped hidden"><summary id="skipped-summary"></summary><div class="skipped-body"><div id="retry-wrap"><p>Try higher quality (90/100):</p><pre id="retry"></pre></div><p>Or keep as is in <code>exclude</code>:</p><pre id="exclude"></pre><p>CLI flags:</p><pre id="exclude-flags"></pre></div></details>`}
</div>
</section>
${demo ? "" : `<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, "\\u003c")}</script>`}
<script>${script}</script>
</body>
</html>
`;
}

/**
 * How many commands the page gives as it opens, every image ticked: one per target, and a long one
 * split. review.js says "command" or "commands" by it; its cards each have their target, and with
 * `format` the commands write copies in it.
 */
export function commandCount(cards, format, platform = process.platform) {
  const data = scriptData(cards, (card) => card.target, format, {}, null, platform);
  return commands(data, data.images.map(() => true)).lines.length;
}

/**
 * What the page's script needs: the command's pieces, and each card's numbers, at `targetOf(card)`;
 * with `format`, its name, for the tally.
 */
function scriptData(cards, targetOf, format, settings = {}, serve = null, platform = process.platform) {
  const { args, ...runners } = pieces(cards.flatMap((card) => card.paths.map((path) => ({ path, target: targetOf(card) }))), format, platform);
  const optPairs = [
    ...(settings.cacheDir === undefined ? [] : [["--cache-dir", settings.cacheDir]]),
    ...(settings.minSavedBytes === undefined || settings.minSavedBytes === THRESHOLDS.minSavedBytes ? [] : [["--min-saved-bytes", String(settings.minSavedBytes)]]),
    ...(settings.minSavedPercent === undefined || settings.minSavedPercent === THRESHOLDS.minSavedPercent ? [] : [["--min-saved-percent", String(settings.minSavedPercent)]]),
  ];
  const optArgs = optPairs.flatMap(([flag, val]) => [flag, literal(val, platform)]);
  const reviewPowerShell = platform === "win32" && optArgs.some((arg) => arg.startsWith("'"));
  let next = 0;
  const images = cards.map((card) => {
    const own = args.slice(next, (next += card.paths.length));
    const cardTarget = targetOf(card);
    const excludes = card.excludes ?? card.paths;
    const excludeFlags = excludes.map((item) => `--exclude ${literal(item, platform)}`);
    return {
      paths: card.paths,
      proofs: card.proofs,
      excludes,
      excludeFlags,
      canRaise: (cardTarget ?? 0) < 90,
      target: cardTarget ?? "auto",
      args: own.map(({ arg }) => arg),
      powershell: own.some(({ powershell }) => powershell),
      suffix: suffix(cardTarget, format),
      count: card.paths.length,
      ...card.total,
      low: low(card),
      ...(card.done && { done: true }),
    };
  });
  return {
    ...runners,
    limit: LIMIT,
    ...(optArgs.length ? { reviewOptions: optArgs.join(" "), reviewPowerShell } : {}),
    ...(format && { format, name: FORMATS[format].name }),
    ...(serve && { serve: { token: serve.token } }),
    images,
  };
}

/** The Target row of a page at the automatic target: with a format, the target its copies aim at. */
function automatic(as, files) {
  if (!as) return `automatic, never below quality ${FLOOR}`;
  return `the quality ${files === 1 ? "the image's" : "each image's"} PNG or JPEG shrink would have (automatic, never below quality ${FLOOR})`;
}

/** What a page of copies in `as` ({ name }) says its "after" is, of `files` images. */
function about({ name }, files) {
  if (files === 1) return `The “after” is the ${name} file the command writes next to the original, byte for byte. Nothing was uploaded, and no image file was changed. The original stays; the code that names it has to change to use the new file.`;
  return `Each “after” is the ${name} file the command writes next to its original, byte for byte. Nothing was uploaded, and no image file was changed. The originals stay; the code that names them has to change to use the new files.`;
}

/**
 * What the command of a page of copies in `as` ({ extension }) does, under it, as it opens: `files`
 * images each written as a new file, in `lines` commands, and the code to change.
 */
function writes({ extension }, files, lines) {
  if (files === 1) return `It writes it as a new ${extension} file next to the original, which stays, then lists the lines of code that still name the original.`;
  return `${lines > 1 ? "They write" : "It writes"} each one as a new ${extension} file next to its original, which stays, then ${lines > 1 ? "list" : "lists"} the lines of code that still name the originals.`;
}

/**
 * The page's list of what to keep in mind before converting: `cautions(show)` (check.js
 * cautionsOf()) as sentences, each path in them as code.
 */
function cautioned(cautions) {
  const lines = cautions((path) => `<code>${escape(path)}</code>`);
  // their words are the package's own; only the paths come from the project
  return lines.length ? `<ul class="cautions">${lines.map((line) => `<li>${capital(line.slice("slimdeer: ".length))}.</li>`).join("")}</ul>\n` : "";
}

/**
 * The zoom a card opens at, and the enlargement it offers beyond 200%: a small icon opens enlarged up
 * to 256 px, its pixels as they are, where Fit would leave it under the divider's grip; a long strip
 * opens at 100%, to pan, where Fit would make it a sliver.
 */
function zoom({ width, height }) {
  const long = Math.max(width, height);
  const up = long > 0 && long < 128 ? Math.min(8, Math.floor(256 / long)) : 0;
  return { up, first: up || (long > 4 * Math.min(width, height) ? 1 : 0) };
}

/**
 * One card: its path (and its copies'), numbers, the comparison and the tick, at `target`, which it
 * names when the page is `mixed`; with `as` ({ name }), its "after" is the image's copy in that
 * format, set beside what the image's own shrink would do.
 */
function card(image, i, target, mixed, as, served = false, demo = false) {
  const { paths: [path, ...copies], before, after, width, height, original, compressed, outcome, score } = image;
  const quality = outcome === "hit" ? `Quality ${Math.round(score)}/100: looks ${looks(score)}` : "Lossless: looks identical";
  const dot = ` <span class="dot" aria-hidden="true">·</span> `;
  const at = mixed ? `${dot}${target === undefined ? "automatic target" : `<code>--target ${escape(target)}</code>`}` : "";
  // as the command says it of the image's own shrink
  const shrink = as ? `${dot}${escape(unbroken(capital(sameText(image.sameFormat, original, target, image.type))))}` : "";
  // the numbers are one copy's, and the tick shrinks them all
  const each = copies.length ? " each" : "";
  const pick = as ? `Write ${copies.length ? `all ${copies.length + 1} ` : ""}as ${as.name}` : copies.length ? `Shrink all ${copies.length + 1}` : "Shrink this one";
  const { up, first } = zoom(image);
  const levels = [[0, "Fit"], [1, "100%"], [2, "200%"], ...(up > 2 ? [[up, `${up * 100}%`]] : [])];
  const currentTarget = target === undefined ? "auto" : String(target);
  const targetChoices = ["auto", "80", "85", "90"];
  if (!targetChoices.includes(currentTarget)) targetChoices.push(currentTarget);
  // written from the served page already: shown as done, with nothing left to tick or choose
  const { done } = image;
  const off = done ? " disabled" : "";
  const targetControl = served
    ? `<fieldset class="choice target-pick"><legend class="hidden">Quality target for ${escape(path)}</legend>${targetChoices.map((val) => `<label><input ${UNSAVED} type="radio" name="target-${i}" value="${escape(val)}"${val === currentTarget ? " checked" : ""}${off}><span>${val === "auto" ? "Auto" : `Q${escape(val)}`}</span></label>`).join("")}</fieldset>`
    : "";
  const img = (which, src, alt) => `<img class="${which}" src="${escape(src)}" width="${width}" height="${height}" alt="${escape(alt)}" loading="lazy" decoding="async" draggable="false">`;
  return `<article class="image${low(image) ? " low-card" : ""}${done ? " done" : ""}" id="image-${i}" aria-labelledby="path-${i}">
<div class="head">
<h2 class="path" id="path-${i}">${escape(path)}</h2>
${demo ? "" : `<label class="pick"><input ${UNSAVED} type="checkbox"${done ? " disabled" : " checked"} aria-describedby="path-${i}"> ${pick}</label>`}
</div>
${done ? `<p class="done-note">${escape(done.text)}</p>\n` : ""}${copies.length ? `<p class="also">Also at ${copies.map((copy) => `<code>${escape(copy)}</code>`).join(", ")}</p>\n` : ""}${links(image.links, as, served)}<div class="facts">
<p>${escape(unbroken(`${smaller(original, compressed)}% smaller, ${size(original)} → ${size(compressed)}${each}`))}${dot}<span class="quality${low(image) ? " low" : ""}">${escape(quality)}</span>${at}${shrink}</p>
<div class="controls">
${targetControl}<button type="button" class="peek" aria-pressed="false" aria-describedby="path-${i}">Hold for before</button>
<fieldset class="choice zoom"><legend class="hidden">Zoom for ${escape(path)}</legend>
${levels.map(([value, label]) => `<label><input ${UNSAVED} type="radio" name="zoom-${i}" value="${value}"${value === first ? " checked" : ""}><span>${label}</span></label>`).join("")}
</fieldset>
</div>
</div>
<figure class="compare${first ? " zoomed" : ""}${first >= 2 ? " pixels" : ""}">
<div class="labels"><span>Before <b>${escape(size(original))}</b></span><span>After${as ? ` (${as.name})` : ""} <b>${escape(size(compressed))}</b></span></div>
<div class="view">
<div class="pan" role="group" aria-label="${escape(path)}, before and after"><div class="canvas">
${img("before", before, `${path}, before`)}
${img("after", after, demo ? `${path}, after compression` : `${path}, after: the ${as ? `${as.name} ` : ""}file the command writes`)}
</div></div>
<input ${UNSAVED} class="slider" type="range" min="0" max="100" step="1" value="50" aria-label="Divider for ${escape(path)}: before on its left, after on its right" aria-valuetext="50%">
<div class="divider" aria-hidden="true"><span class="grip"></span></div>
</div>
</figure>
</article>`;
}

/**
 * What a card says of its paths that are links (`links`: [{ path, outside }], review.js): the command
 * writes through a link, to the file it leads to, which may be outside the project, where the served
 * page writes nothing; a copy (`as`) is written next to the link.
 */
function links(list = [], as, served) {
  if (list.length === 0) return "";
  const sentences = list.map(({ path, outside }) => {
    const what = `<code>${escape(path)}</code> is a link${outside ? " to a file outside the project" : ""}`;
    if (as) return `${what}; its ${as.name} file goes next to the link.`;
    if (!outside) return `${what}: the command shrinks the file it leads to.`;
    return `${what}: the command shrinks that file${served ? ", and “Shrink ticked now” leaves it as it is" : ""}.`;
  });
  return `<p class="linked">${sentences.join(" ")}</p>\n`;
}

/**
 * The folder `cwd` as the page shows it: in the home folder, from there (~/…); elsewhere, by its name
 * alone. A relative one (the demo's) is shown as it is.
 */
function shown(cwd) {
  if (!isAbsolute(cwd)) return cwd;
  const home = homedir();
  const rest = relative(home, cwd);
  if (home && within(home, cwd)) return rest ? `~${sep}${rest}` : "~";
  return basename(cwd) || cwd;
}

/** A list of every card to jump to, biggest saving first, as a table. */
function index(cards) {
  const rows = cards.map((image, i) => {
    const { paths, original, compressed, outcome, score } = image;
    const copies = paths.length > 1 ? ` <span class="muted">(${paths.length} copies)</span>` : "";
    // one copy's numbers, as on its card
    const each = paths.length > 1 ? " each" : "";
    return `<tr${low(image) ? ` class="low-row"` : ""}><td><a href="#image-${i}">${escape(paths[0])}</a>${copies}</td><td>${escape(`${size(original - compressed)}${each}`)}</td><td class="size">${escape(`${size(original)} → ${size(compressed)}${each}`)}</td><td><span class="quality${low(image) ? " low" : ""}">${outcome === "hit" ? Math.round(score) : "lossless"}</span></td></tr>`;
  });
  return `<details class="index"><summary>Jump to an image</summary>
<table><thead><tr><th scope="col">Image</th><th scope="col">Saves</th><th scope="col" class="size">Size</th><th scope="col">Quality</th></tr></thead>
<tbody>
${rows.join("\n")}
</tbody></table>
</details>`;
}

/** A page-wide choice of radios named `name`, the first checked; `more` ends the legend for screen readers. */
function choice(name, legend, options, more = "") {
  const hidden = more ? `<span class="hidden">${escape(more)}</span>` : "";
  return `<fieldset class="group"><legend>${escape(legend)}${hidden}</legend><span class="choice">${options.map(([value, label], i) => `<label><input ${UNSAVED} type="radio" name="${name}" value="${value}"${i ? "" : " checked"}><span>${escape(label)}</span></label>`).join("")}</span></fieldset>`;
}

/**
 * What was measured but isn't on the page, each in a disclosure that names the images: with a format
 * (`as`), copies that wouldn't save enough beyond their image's own shrink (with the command that
 * shrinks those worth it, as --check gives), images with a file where their copy would go, and images
 * left out; those the automatic target turned down (with the command that tries them lower), those
 * that didn't reach the target, those a known bug of the engine keeps from being measured, and those
 * that couldn't be checked or previewed.
 */
function unlisted({ declined, missed, known, errors, notWorthIt, leftOut, existing, as, cwd, targetOf, settings }, platform) {
  const item = (path, text) => `<li><code>${escape(path)}</code>: ${escape(text)}</li>`;
  // rounded down, as --check says it: a miss's best is below its target
  const best = ({ path, score }) => item(path, `best quality ${Math.floor(score)}/100`);
  const biggest = (list) => [...list].sort((a, b) => b.original - a.original);
  const parts = as ? copyParts({ notWorthIt, leftOut, existing, as, cwd, targetOf, settings }, platform) : [];
  if (declined.length && as) {
    // as --check says it with a format: below the floor, there is no quality for a copy to match
    const one = declined.length === 1;
    const command = checkCommand(biggest(declined).slice(0, COMMAND_ROWS).map(({ path }) => path), { ...settings, target: SUGGESTED }, platform);
    parts.push([
      `${count(declined.length, "image")} ${one ? "isn't" : "aren't"} here: shrunk in place ${one ? "it doesn't" : "they don't"} reach quality ${FLOOR}, so there is no quality to match.`,
      `<ul>${biggest(declined).map(best).join("")}</ul>\n<p>To choose one${declined.length > COMMAND_ROWS ? ` for the ${COMMAND_ROWS} biggest` : ""}, run${command.shell}:</p>\n<pre>${escape(command.text)}</pre>`,
    ]);
  } else if (declined.length) {
    const one = declined.length === 1;
    const which = one ? "it" : declined.length > COMMAND_ROWS ? `the ${COMMAND_ROWS} biggest` : "them";
    const command = checkCommand(biggest(declined).slice(0, COMMAND_ROWS).map(({ path }) => path), { ...settings, target: LOWER }, platform);
    parts.push([
      `${count(declined.length, "image")} can't be made smaller without a visible difference (best quality below ${FLOOR}), so ${one ? "it isn't" : "they aren't"} here.`,
      `<ul>${biggest(declined).map(best).join("")}</ul>\n<p>To try ${which} at a lower target, run${command.shell}:</p>\n<pre>${escape(command.text)}</pre>`,
    ]);
  }
  if (missed.length && as) {
    // a copy aims at its target given, or at the quality of its image's own shrink: apart() keeps the
    // two numbers apart when they round alike, here against the best of the images that ask the same
    const asked = (image) => JSON.stringify([targetOf(image), targetOf(image) === undefined ? image.equal : null, image.type]);
    const top = (image) => Math.max(...missed.filter((other) => asked(other) === asked(image)).map(({ score }) => score));
    const wanted = (image) => (targetOf(image) === undefined ? `quality ${apart(image.equal, top(image))[0]}/100, the ${own(image.type)}'s` : `--target ${targetOf(image)}`);
    const reached = (image) => `best quality ${apart(image.equal, image.score)[1]}/100`;
    // one quality asked of them all is said once
    const one = new Set(missed.map(asked)).size === 1;
    const each = (image) => item(image.path, one ? reached(image) : `${reached(image)}, short of ${wanted(image)}`);
    parts.push([`${count(missed.length, "image")} ${missed.length === 1 ? "isn't" : "aren't"} here: as ${as.name}, no file reaches ${one ? wanted(missed[0]) : "the quality asked"}.`, `<ul>${biggest(missed).map(each).join("")}</ul>`]);
  } else if (missed.length) {
    const wanted = (target) => (target === undefined ? "the automatic quality" : `--target ${target}`);
    const targets = new Set(missed.map(targetOf));
    // at several targets, each says which it missed
    const each = targets.size > 1 ? (image) => item(image.path, `best quality ${Math.floor(image.score)}/100, short of ${wanted(targetOf(image))}`) : best;
    parts.push([`${count(missed.length, "image")} ${missed.length === 1 ? "isn't" : "aren't"} here: no smaller file reaches ${targets.size > 1 ? "its target" : wanted([...targets][0])}.`, `<ul>${biggest(missed).map(each).join("")}</ul>`]);
  }
  if (known.length) {
    const one = known.length === 1;
    parts.push([`${count(known.length, "image")} ${one ? "isn't" : "aren't"} here, for a known bug of slimdeer's engine.`, `<ul>${known.map(({ path, reason }) => item(path, reason)).join("")}</ul>`]);
  }
  if (errors.length) {
    const which = errors.length === 1 ? "1 image or folder" : `${errors.length} images or folders`;
    parts.push([`${which} couldn't be checked or previewed.`, `<ul>${errors.map(({ path, message }) => item(path, message)).join("")}</ul>`]);
  }
  return parts.map(([summary, body]) => `<details class="unlisted"><summary>${escape(summary)}</summary>\n${body}\n</details>`).join("\n");
}

/**
 * The disclosures of a page of copies in `as` ({ name }), as unlisted() gives them: copies that
 * wouldn't save enough beyond their image's own shrink, at each target, by the thresholds in
 * `settings` (check.js shortfall()); images with a file where their copy would go, the biggest saving
 * first; images left out, each with its reason.
 */
function copyParts({ notWorthIt, leftOut, existing, as, cwd, targetOf, settings }, platform) {
  const parts = [];
  const groups = new Map(); // target -> its images
  for (const image of notWorthIt) groups.set(targetOf(image), [...(groups.get(targetOf(image)) ?? []), image]);
  for (const [target, group] of groups) {
    const { images, why, command, which, review } = shortfall(group, { ...settings, target }, platform);
    const one = images.length === 1;
    // a shrink that leaves the image as it is gives no smaller file to name
    const sizes = ({ path, original, compressed, base }) => `<li><code>${escape(path)}</code>: ${escape(`${size(compressed)} as ${as.name}, ${size(base)} ${base === original ? "as it is" : "shrunk in place"}`)}</li>`;
    const run = (say, { text, shell }) => `\n<p>${escape(say)}, run${shell}:</p>\n<pre>${escape(text)}</pre>`;
    // below quality 80 shrunk in place, the page of that shrink first, as the terminal says it
    const next = review ? `${run(`To see ${which} shrunk in place first${review.below}`, review.command)}${run(`Then, to shrink ${which} in place`, command)}` : command ? run(`To shrink ${which} in place instead`, command) : "";
    parts.push([
      `${count(images.length, "image")} ${one ? "isn't" : "aren't"} here: as ${as.name} ${one ? "it" : "they"} ${why} shrinking ${one ? "it" : "them"} in place.`,
      `<ul>${images.map(sizes).join("")}</ul>${next}`,
    ]);
  }
  if (existing.length) {
    const one = existing.length === 1;
    const done = [...existing].sort((a, b) => b.base - b.compressed - (a.base - a.compressed));
    parts.push([
      one ? `1 image already has ${as.article} ${as.name} file next to it, which the command never replaces, so it isn't here.` : `${existing.length} images already have ${as.article} ${as.name} file next to them, which the command never replaces, so they aren't here.`,
      `<ul>${done.map(({ path, output }) => `<li><code>${escape(path)}</code> → <code>${escape(pathFrom(cwd, output))}</code></li>`).join("")}</ul>`,
    ]);
  }
  if (leftOut.length) {
    parts.push([`${count(leftOut.length, "image")} ${leftOut.length === 1 ? "is" : "are"} left out:`, `<ul>${leftOut.map(({ path, reason }) => `<li><code>${escape(path)}</code> (${escape(reason)})</li>`).join("")}</ul>`]);
  }
  return parts;
}

/**
 * The command's pieces, for the page's script to join: each path (with its target) quoted as text.js
 * quotes it for `platform`, whether that path needs PowerShell there, and the runner for each case.
 * With each card's suffix(), the page's commands are the terminal's (shrinkCommand(), with `format`
 * the one that writes copies in it) for any choice of images.
 */
function pieces(paths, format, platform) {
  const without = (text, tail) => text.slice(0, text.length - tail.length);
  let powershell = null;
  const args = paths.map(({ path, target }) => {
    const arg = quote(path, platform);
    const one = shrinkCommand([path], target, platform, format);
    if (one.shell) powershell = without(one.text, ` ${arg}${suffix(target, format)}`);
    return { arg, powershell: Boolean(one.shell) };
  });
  return { plain: shrinkCommand([], undefined, platform).text, powershell, args };
}

/** How a command ends for `target` and `format`, as shrinkCommand() ends it. */
function suffix(target, format) {
  return `${target === undefined ? "" : ` --target ${target}`}${format === undefined ? "" : ` --format ${format}`}`;
}

/**
 * The targets of a page's cards in plain words: how many images are at each, in the order they come;
 * with a format (`as`), the automatic one is that of each image's own shrink.
 */
function eachTarget(cards, targetOf, as) {
  const files = new Map(); // target -> how many images
  for (const card of cards) files.set(targetOf(card), (files.get(targetOf(card)) ?? 0) + card.paths.length);
  const automatic = as ? `automatic (the quality of its PNG or JPEG shrink, never below quality ${FLOOR})` : `automatic (never below quality ${FLOOR})`;
  const each = [...files].map(([target, n]) => `${target === undefined ? automatic : `quality ${escape(target)}`} for ${count(n, "image")}`);
  return `each image at the target the lint flagged it at: ${each.join(", ")}`;
}

/** `text` safe in HTML text and in a quoted attribute. */
function escape(text) {
  return String(text).replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

/** The CSP source for an inline block: its SHA-256, so nothing else inline runs. */
function hash(text) {
  return `sha256-${createHash("sha256").update(text).digest("base64")}`;
}
