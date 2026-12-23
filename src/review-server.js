// Local loopback server for `slimdeer --review --serve`: serves the review page on 127.0.0.1 with
// live per-card quality target switching and one-click shrinking or WebP/AVIF writing.
import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { peakOf, pool } from "./batch.js";
import { convertKey, key, read, saves, valid, write } from "./cache.js";
import { baseOf, equalTarget, FORMATS, sameText } from "./convert.js";
import { copyOf } from "./copies.js";
import { restorable } from "./git.js";
import { knownLine } from "./known.js";
import { capital } from "./markdown.js";
import { marked } from "./marker.js";
import { physical, within } from "./paths.js";
import { assertReviewed, homeOf, previewName, readPreview, reviewProofs } from "./previews.js";
import { projectRoot } from "./project.js";
import { page } from "./review-page.js";
import { keptLine } from "./shrinks.js";
import { count, plain, size } from "./text.js";

const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif" };
const PREVIEW_FILE = /^[0-9a-f]{64}\.(png|jpg|webp|avif)$/;
const MAX_BODY = 64 * 1024;
// How long the server waits for a request before it stops by itself: a tab left open for days
// shouldn't keep a server that writes images running.
export const IDLE = 30 * 60 * 1000;
// On every answer: no other site may frame the page (where one click on "Shrink ticked now" would
// shrink every ticked image), load what it serves, or have a type guessed for it.
const SAFE = {
  "X-Frame-Options": "DENY",
  "Cross-Origin-Resource-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};
const NO_FRAMES = "frame-ancestors 'none'";

/**
 * Starts a loopback-only (`127.0.0.1`) HTTP server for `pageModel` and `cards` using previews in
 * `folder`, for the review that runs in the project at `root` (the cwd's, if not given). It stops by
 * itself after `idle` ms without a request; `engine` is what previews an image (tests give their own),
 * and `say` prints how to put back an original git can't restore.
 * Returns `{ url, port, token, wait, close, handler, idleMinutes, idled() }`, idled() saying whether
 * it was the wait that stopped it.
 */
export async function startReviewServer({ folder, root, cards, format, pageModel, workers, idle = IDLE, engine, say }) {
  let port = 0;
  let resolveWait;
  let idled = false;
  const wait = new Promise((res) => (resolveWait = res));
  const { token, entry, handler } = createReviewHandler({
    folder,
    root,
    cards,
    format,
    pageModel,
    workers,
    engine,
    say,
    expectedHost: () => `127.0.0.1:${port}`,
    onClose: () => close(),
  });

  // the idle wait runs only while no request is: a long shrink is no idle time
  let active = 0;
  let timer = null;
  let closed = false;
  const rest = () => {
    clearTimeout(timer);
    timer = null;
    if (active > 0 || closed) return;
    timer = setTimeout(() => {
      idled = true;
      close();
    }, idle);
    // the server holds the process while it listens; the wait alone never should
    timer.unref?.();
  };
  const server = createServer((req, res) => {
    active++;
    rest();
    res.once("close", () => {
      active--;
      rest();
    });
    return handler(req, res);
  });

  await new Promise((res, rej) => {
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      res();
    });
  });
  rest();

  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    server.close(() => resolveWait?.());
    // a browser keeps its connection open: without this, close() would wait for it
    server.closeIdleConnections?.();
    resolveWait?.();
  }

  return { url: `http://127.0.0.1:${port}${entry}`, port, token, wait, close, handler, idleMinutes: Math.round(idle / 60000), idled: () => idled };
}

/**
 * Builds the HTTP `(req, res)` handler and random 256-bit session token for `--review --serve`. The
 * page is at `entry`, a secret path that only the printed address has: another account on the computer
 * can reach the port, and the page holds the token. The images' URLs start with a secret of their own:
 * another site's <img> can't load one to find the server, and an image's address copied out of the page
 * gives no way to write anything.
 */
export function createReviewHandler({ folder, root, cards, format, pageModel, workers, expectedHost, onClose, engine = runWorkerJob, say = console.log }) {
  const token = randomBytes(32).toString("hex");
  const entry = `/${randomBytes(16).toString("hex")}/`;
  const secret = randomBytes(16).toString("hex");
  const local = dirname(folder);
  const project = root ?? projectRoot(resolve(pageModel.cwd), resolve(pageModel.cwd));
  // per card: `done` ({ text }) once written from the page, `before` (a file) the original it replaced,
  // and `view`, the target last previewed, so a reload shows the page as it stands
  const state = cards.map(() => ({ wrote: 0, done: null, before: null, view: null }));
  const reviewed = cards.map((card) => ({ key: card.ownKey, target: card.target }));
  const locations = cards.map((card) => card.files.map((file) => physical(resolve(file))));
  // Two identical exports are still different files. Don't accept a link that
  // has been repointed since the server opened, even for a new quality target.
  const originalAt = (index, i) => {
    const file = cards[index].files[i];
    const bytes = readFileSync(file);
    assertReviewed(bytes, { ...reviewed[index], physical: locations[index][i] }, file);
    return bytes;
  };
  const previews = new Map(cards.map(({ after, compressed, previewHash }) => [after, { compressed, previewHash }]));
  const exclusive = gate();
  const previewing = new Map(); // "index target" -> the preview being made, for every request that asks
  const prefix = `/${secret}/`;

  function render() {
    const served = cards.map((card, i) => {
      const { done, view, wrote } = state[i];
      return { ...card, ...view, wrote, before: `${prefix}before/${i}`, after: `${prefix}after/${view?.after ?? card.after}`, ...(done && { done }) };
    });
    return page({ ...pageModel, cards: served, serve: { token } });
  }

  async function handler(req, res) {
    // a request the browser gave up on (a newer target asked for the same card) isn't worked on when
    // its turn comes
    const controller = new AbortController();
    res.once?.("close", () => {
      if (!res.writableFinished) controller.abort();
    });
    try {
      const host = expectedHost();
      if (req.headers.host !== host) return json(res, 403, { error: "Forbidden host" });
      const url = new URL(req.url ?? "/", `http://${host}`);

      if (req.method === "GET" && url.pathname === "/") return json(res, 403, { error: "Open the whole address that the command printed" });
      if (req.method === "GET" && matches(url.pathname, entry)) {
        const html = render();
        // the page's own policy, sent as a header too: frame-ancestors works only there
        const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/.exec(html)?.[1] ?? "default-src 'none'";
        return send(res, 200, { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": `${policy}; ${NO_FRAMES}` }, html);
      }

      // /<secret>/before/<card> and /<secret>/after/<preview>: without the secret, nothing
      const [, first, which, name, ...more] = url.pathname.split("/");
      if (req.method === "GET" && matches(first, secret) && more.length === 0) {
        // once shrunk from here, the image on disk is the after: the before is the original it replaced
        if (which === "before" && /^\d+$/.test(name) && Number(name) < cards.length) {
          const index = Number(name);
          const file = state[index].before ?? cards[index].files[0];
          const bytes = state[index].before ? readFileSync(file) : originalAt(index, 0);
          if (state[index].before) assertReviewed(bytes, reviewed[index]);
          return image(res, file, bytes);
        }
        if (which === "after" && PREVIEW_FILE.test(name) && previews.has(name)) {
          const { compressed, previewHash } = previews.get(name);
          const bytes = readPreview(join(folder, name), compressed, previewHash);
          if (!bytes) return json(res, 409, { error: "Preview changed or unavailable; run --review again" });
          return image(res, name, bytes);
        }
      }
      if (req.method === "GET") return json(res, 404, { error: "Not found" });
      if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
      if (!matches(req.headers["x-slimdeer-token"], token)) return json(res, 403, { error: "Invalid session token" });
      if (req.headers.origin && req.headers.origin !== `http://${host}`) return json(res, 403, { error: "Forbidden origin" });

      if (url.pathname === "/api/close") {
        json(res, 200, { ok: true });
        onClose?.();
        return;
      }

      const body = await readJson(req);
      if (url.pathname === "/api/target") {
        const { index, target } = targetOf(body, cards);
        const result = await shared(`${index} ${target}`, (signal) => exclusive(() => repreview(index, target), signal), controller.signal);
        return json(res, 200, { ...result, after: `${prefix}after/${result.after}` });
      }

      if (url.pathname === "/api/apply") {
        const picks = picksOf(body, cards);
        // once asked for, a write runs even if the page goes away
        return json(res, 200, await exclusive(() => apply(picks)));
      }

      return json(res, 404, { error: "Not found" });
    } catch (error) {
      return json(res, 400, { error: plain(error) });
    }
  }

  /**
   * The preview asked for by the key `id`, made once for every request that asks for it while it's
   * being made; when all of them have given up (`signal`), it isn't started.
   */
  async function shared(id, make, signal) {
    let job = previewing.get(id);
    // one every asker gave up on may still be waiting for its turn, to be skipped: this one starts anew
    if (!job || job.controller.signal.aborted) {
      const made = { wanted: 0, controller: new AbortController() };
      made.result = make(made.controller.signal).finally(() => {
        if (previewing.get(id) === made) previewing.delete(id);
      });
      previewing.set(id, made);
      job = made;
    }
    job.wanted++;
    const leave = () => {
      if (--job.wanted === 0) job.controller.abort();
    };
    if (signal.aborted) leave();
    else signal.addEventListener("abort", leave, { once: true });
    try {
      return await job.result;
    } finally {
      signal.removeEventListener("abort", leave);
    }
  }

  /** The card at `index` previewed at `target` (undefined: automatic), its preview written into the folder. */
  async function repreview(index, target) {
    const card = cards[index];
    const file = card.files[0];
    if (state[index].done) throw new Error(`${card.paths[0]} was written from this page already`);
    const bytes = originalAt(index, 0);
    for (let i = 1; i < card.files.length; i++) originalAt(index, i);
    if (marked(bytes)) throw new Error(`${card.paths[0]} was already shrunk on disk`);
    // Read the originals only when this preview has its turn. Queued requests hold no image bytes.
    const renderPreview = async (message, expected) => {
      const reply = await engine(bytes, message.format, message);
      // the engine read the file again: other bytes would give a preview of another picture
      if (reply.input && reply.input !== expected) {
        if (message.out) rmSync(message.out, { force: true });
        throw new Error(`${card.paths[0]} changed while previewing; choose the target again`);
      }
      return reply;
    };
    let result;
    let sameFormat; // with a format, the image's own shrink at this target
    if (format) {
      const ownKey = key(bytes, target);
      let ownEntry = read(local, ownKey, { original: bytes.length });
      if (!ownEntry || ownEntry.skipped || !valid(ownEntry, bytes.length) || ownEntry.outcome === "output") {
        const reply = await renderPreview({ file, target }, ownKey);
        if (reply.error) throw new Error(reply.known ? knownLine(reply.known, target) : reply.error);
        ownEntry = { original: reply.original, compressed: reply.compressed, outcome: reply.outcome, score: reply.score };
        if (!read(local, ownKey, { original: bytes.length })) write(local, ownKey, ownEntry);
      }
      sameFormat = { compressed: ownEntry.compressed, outcome: ownEntry.outcome, score: ownEntry.score };
      const equal = equalTarget(target, sameFormat);
      if (equal === null) throw new Error(`No ${FORMATS[format].name} quality target available at auto`);

      const ck = convertKey(bytes, equal, format);
      const name = previewName(ck, format);
      const previewPath = join(folder, name);
      const same = capital(sameText(sameFormat, bytes.length, target, card.type));
      const cachedCopy = read(local, ck, { original: bytes.length, format, target: equal });
      if (cachedCopy && !cachedCopy.skipped && cachedCopy.format === format && cachedCopy.original === bytes.length) {
        if (cachedCopy.outcome !== "hit") throw new Error(`No ${FORMATS[format].name} file reaches quality ${Math.round(equal)}/100`);
        if (readPreview(previewPath, cachedCopy.compressed, cachedCopy.previewHash)) result = { after: name, original: bytes.length, compressed: cachedCopy.compressed, outcome: "hit", score: cachedCopy.score, previewHash: cachedCopy.previewHash, sameText: same };
      }
      if (!result) {
        const reply = await renderPreview({ file, target: equal, format, out: previewPath }, ck);
        if (reply.outcome === undefined) throw new Error(reply.known ? knownLine(reply.known, equal, { format }) : reply.error);
        write(local, ck, { format, original: bytes.length, compressed: reply.compressed, outcome: reply.outcome, score: reply.score, target: reply.target, previewHash: reply.previewHash });
        if (reply.outcome !== "hit") throw new Error(`No ${FORMATS[format].name} file reaches quality ${Math.round(equal)}/100`);
        if (reply.error) throw new Error(reply.error);
        result = { after: name, original: bytes.length, compressed: reply.compressed, outcome: "hit", score: reply.score, previewHash: reply.previewHash, sameText: same };
      }
    } else {
      const k = key(bytes, target);
      const name = previewName(k, card.type);
      const previewPath = join(folder, name);
      const missError = (score) => new Error(`No smaller file reaches ${target === undefined ? "the automatic quality" : `quality ${target}/100`} (best quality ${Math.floor(score)}/100)`);
      const cachedEntry = read(local, k, { original: bytes.length });
      if (cachedEntry && !cachedEntry.skipped && valid(cachedEntry, bytes.length) && cachedEntry.outcome !== "output") {
        if (!saves(cachedEntry.outcome)) throw missError(cachedEntry.score);
        if (cachedEntry.compressed >= bytes.length) throw new Error("Compressed output is not smaller than the original");
        if (readPreview(previewPath, cachedEntry.compressed, cachedEntry.previewHash)) result = { after: name, original: bytes.length, compressed: cachedEntry.compressed, outcome: cachedEntry.outcome, score: cachedEntry.score, previewHash: cachedEntry.previewHash };
      }
      if (!result) {
        const reply = await renderPreview({ file, target, preview: { dir: folder, minSavedBytes: 0, minSavedPercent: 0 } }, k);
        if (reply.error) throw new Error(reply.known ? knownLine(reply.known, target) : reply.error);
        write(local, k, { original: reply.original, compressed: reply.compressed, outcome: reply.outcome, score: reply.score, previewHash: reply.previewHash });
        if (!saves(reply.outcome)) throw missError(reply.score);
        if (reply.compressed >= bytes.length) throw new Error("Compressed output is not smaller than the original");
        result = { after: name, original: bytes.length, compressed: reply.compressed, outcome: reply.outcome, score: reply.score, previewHash: reply.previewHash };
      }
    }
    // what a reload of the page shows of this card, until a newer target is previewed
    const { previewHash, ...details } = result;
    if (!previewHash) throw new Error("Could not save the preview; run --review again");
    const { after, compressed, outcome, score } = details;
    if (format && compressed >= baseOf(sameFormat, bytes.length)) throw new Error(`The ${FORMATS[format].name} copy saves nothing over the smaller original format`);
    if (card.proofs) details.proofs = reviewProofs(card.files, key(bytes, target), format, after.slice(0, 64), previewHash, locations[index]);
    previews.set(after, { compressed, previewHash });
    state[index].view = {
      after, compressed, outcome, score, target, previewHash, proofs: details.proofs,
      total: { original: card.total.original, compressed: compressed * card.paths.length },
      ...(sameFormat && { sameFormat, base: baseOf(sameFormat, bytes.length) }),
    };
    return details;
  }

  /**
   * Shrinks the images of the cards picked (or with a format writes their copies), each card once,
   * each file once: { results: [{ index, status ("written", "unchanged", "failed"), text }], summary }.
   * A card's failure is its own: the others are written all the same, and each says what happened. A
   * write that a link would take out of the image's project is refused.
   */
  async function apply(picks) {
    const results = new Map(); // card index -> what happened to its files
    const jobs = [];
    const seen = new Set(); // each file by its path on disk: two picks of it would write it twice
    for (const { index, target } of picks) {
      const card = cards[index];
      const result = { index, files: 0, wrote: 0, failures: [], text: "" };
      results.set(index, result);
      if (state[index].done) continue;
      const view = state[index].view ?? card;
      if (target !== view.target) {
        result.failures.push("quality changed since the last preview; preview this target again");
        continue;
      }
      const members = [];
      card.files.forEach((file, i) => {
        const path = card.paths[i];
        const real = locations[index][i];
        if (seen.has(real)) return;
        seen.add(real);
        result.files++;
        let bytes;
        try {
          bytes = originalAt(index, i);
        } catch (error) {
          result.failures.push(`${path}: ${plain(error)}`);
          return;
        }
        const out = format ? copyOf(file, format) : file;
        // where the write lands, as the disk sees it (both are there, as the image was just read): the
        // image itself, or the folder of its copy
        const lands = format ? physical(dirname(resolve(out))) : real;
        if (!within(physical(homeOf(file, project)), lands)) {
          result.failures.push(format
            ? `${path}: its copy would go through a link to a folder outside the project, where this page writes nothing; run the command if you mean to`
            : `${path}: a link to a file outside the project, which this page leaves as it is; run the command if you mean to shrink it`);
          return;
        }
        const message = format ? { file, target, format, out, mode: "sibling" } : { file, target, out: file };
        message.reviewed = { ...reviewed[index], physical: real, previewHash: view.previewHash, ...(!format && i === 0 && { before: folder }) };
        members.push({ index, first: i === 0, file, path, size: bytes.length, peak: peakOf(bytes, format), message });
      });
      // A single card can stand for many duplicate paths. Never start a partial card known to be stale.
      if (!result.failures.length) for (const member of members) jobs.push(member);
    }
    const answers = format ? new Map() : restorable(jobs.map(({ file }) => resolve(file)));
    for (const job of jobs) job.message.committed = answers.get(resolve(job.file))?.committed;

    let original = 0;
    let written = 0;
    let shrunk = 0;
    let kept = 0;
    const answered = new Set();
    const record = (job, reply) => {
      answered.add(job);
      const result = results.get(job.index);
      if (reply.error) {
        const message = reply.known && !format ? knownLine(reply.known, job.message.target, { writes: true }) : reply.error;
        result.failures.push(`${job.path}: ${message}`);
        return;
      }
      if (format) {
        if (reply.status === "written") {
          original += reply.original;
          written += reply.written;
          shrunk++;
          result.wrote++;
          result.text ||= `Wrote ${FORMATS[format].name}: ${reply.text.split(";")[0]}`;
        } else if (reply.status === "already") {
          result.text ||= `Already written as ${FORMATS[format].name}`;
        } else {
          result.failures.push(`${job.path}: ${reply.reason ?? `${job.message.out} exists already`}`);
        }
        return;
      }
      if (reply.written) {
        original += reply.original;
        written += reply.written;
        shrunk++;
        result.wrote++;
        if (reply.kept) {
          kept++;
          say(keptLine(job.file, reply.kept, answers, physical(resolve(pageModel.cwd))));
        }
        // the before the page shows from now on: the copy shrink() kept, or a copy of the bytes it read
        if (job.first) state[job.index].before = reply.kept ?? reply.before;
      }
      result.text ||= reply.written ? `Shrunk: ${reply.text}` : reply.text;
    };
    try {
      await pool(jobs, { workers, done: record });
    } catch (error) {
      // an engine died: the images it hadn't answered for weren't written
      for (const job of jobs) if (!answered.has(job)) results.get(job.index).failures.push(`${job.path}: ${plain(error)}`);
    }

    const verb = format ? "Wrote" : "Shrunk";
    const answer = [...results.values()].map(({ index, files, wrote, failures, text }) => {
      if (state[index].done) return { index, status: "unchanged", text: state[index].done.text };
      state[index].wrote += wrote;
      if (failures.length) return { index, status: "failed", wrote: state[index].wrote, text: `${wrote ? `${verb} ${wrote} of ${files}; ` : ""}${failures.join("; ")}` };
      state[index].done = { text };
      return { index, status: wrote ? "written" : "unchanged", text };
    });
    const failed = answer.filter(({ status }) => status === "failed").length;
    const notDone = failed ? ` ${count(failed, "image")} ${failed === 1 ? "wasn't" : "weren't"} ${format ? "written" : "shrunk"}: see ${failed === 1 ? "its card" : "their cards"}.` : "";
    if (format) {
      const summary = shrunk ? `Wrote ${count(shrunk, `${FORMATS[format].name} file`)}, saving ${size(original - written)} vs originals (originals kept; update code references).` : failed ? "" : "Selected copies were already written.";
      return { results: answer, summary: `${summary}${notDone}`.trim() };
    }
    const backup = kept ? ` (${count(kept, "uncommitted original")} backed up in node_modules/.cache/slimdeer/originals; the terminal shows the command that puts ${kept === 1 ? "it" : "each"} back)` : "";
    const summary = shrunk ? `Shrank ${count(shrunk, "image")}, saving ${size(original - written)} (${size(original)} → ${size(written)})${backup}.` : failed ? "" : "No changes needed.";
    return { results: answer, summary: `${summary}${notDone}`.trim() };
  }

  return { token, entry, handler };
}

/** The card and target asked for by a /api/target `body`: { index, target }, the automatic one undefined. */
function targetOf(body, cards) {
  const index = body?.index;
  if (!Number.isInteger(index) || index < 0 || index >= cards.length) throw new Error("Invalid card index");
  const target = body?.target;
  if (target !== "auto" && !(typeof target === "number" && Number.isFinite(target) && target >= 0 && target <= 100)) {
    throw new Error("Target must be auto or a number from 0 to 100");
  }
  return { index, target: target === "auto" ? undefined : target };
}

/** The picks of a /api/apply `body`, each card once (its first pick): [{ index, target }]. */
function picksOf(body, cards) {
  const picks = Array.isArray(body?.picks) ? body.picks : [];
  if (picks.length === 0) throw new Error("No images selected");
  const unique = new Map();
  for (const pick of picks) {
    if (!Number.isInteger(pick?.index) || pick.index < 0 || pick.index >= cards.length) throw new Error("Invalid card selection");
    if (pick.target !== undefined && !(typeof pick.target === "number" && Number.isFinite(pick.target) && pick.target >= 0 && pick.target <= 100)) {
      throw new Error("Invalid target");
    }
    if (!unique.has(pick.index)) unique.set(pick.index, { index: pick.index, target: pick.target });
  }
  return [...unique.values()];
}

/**
 * Runs what it's given one at a time, in turn, across requests: each pool() starts engines of its own
 * within the memory budget (batch.js), so two at once would hold twice that. A job whose `signal`
 * aborted before its turn isn't run.
 */
function gate() {
  let last = Promise.resolve();
  return (work, signal) => {
    const turn = last.then(() => {
      if (signal?.aborted) throw new Error("Superseded by a newer request");
      return work();
    });
    last = turn.catch(() => {});
    return turn;
  };
}

/** Whether `given` (a header or a URL's part) is `secret`, compared in constant time. */
function matches(given, secret) {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function runWorkerJob(bytes, format, message) {
  let reply;
  await pool([{ size: bytes.length, peak: peakOf(bytes, format), message }], {
    done: (_job, answer) => {
      reply = answer;
    },
  });
  return reply;
}

function readJson(req) {
  return new Promise((res, rej) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY) {
        req.destroy();
        rej(new Error("Request body too large"));
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => {
      try {
        res(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {});
      } catch {
        rej(new Error("Invalid JSON body"));
      }
    });
    req.on("error", rej);
  });
}

/** Answers with `body` and `headers`, and the headers every answer has (SAFE, no framing). */
function send(res, status, headers, body) {
  res.writeHead(status, { ...SAFE, "Content-Security-Policy": `default-src 'none'; ${NO_FRAMES}`, ...headers });
  res.end(body);
}

function json(res, status, payload) {
  send(res, status, { "Content-Type": "application/json; charset=utf-8" }, JSON.stringify(payload));
}

function image(res, file, bytes) {
  send(res, 200, { "Content-Type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream" }, bytes);
}
