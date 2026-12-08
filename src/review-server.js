// Local loopback server for `slimdeer --review --serve`: serves the review page on 127.0.0.1 with
// live per-card quality target switching and one-click shrinking or WebP/AVIF writing.
import { randomBytes } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { peakOf, pool } from "./batch.js";
import { convertKey, key, read, saves, valid, write } from "./cache.js";
import { equalTarget, FORMATS, sameText } from "./convert.js";
import { copyOf } from "./copies.js";
import { restorable } from "./git.js";
import { knownLine } from "./known.js";
import { capital } from "./markdown.js";
import { marked } from "./marker.js";
import { previewName } from "./previews.js";
import { page } from "./review-page.js";
import { count, plain, size } from "./text.js";

const MIME = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif" };
const PREVIEW_FILE = /^[0-9a-f]{64}\.(png|jpg|webp|avif)$/;
const MAX_BODY = 64 * 1024;

/**
 * Starts a loopback-only (`127.0.0.1`) HTTP server for `pageModel` and `cards` using previews in
 * `folder`. Returns `{ url, port, token, wait, close }`.
 */
export async function startReviewServer({ folder, cards, format, pageModel }) {
  let port = 0;
  let resolveWait;
  const wait = new Promise((res) => (resolveWait = res));
  const { token, handler } = createReviewHandler({
    folder,
    cards,
    format,
    pageModel,
    expectedHost: () => `127.0.0.1:${port}`,
    onClose: () => close(),
  });

  const server = createServer(handler);

  await new Promise((res, rej) => {
    server.once("error", rej);
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      res();
    });
  });

  function close() {
    server.close(() => resolveWait?.());
    resolveWait?.();
  }

  return { url: `http://127.0.0.1:${port}/`, port, token, wait, close, handler };
}

/**
 * Builds the HTTP `(req, res)` handler and random 256-bit session token for `--review --serve`.
 */
export function createReviewHandler({ folder, cards, format, pageModel, expectedHost, onClose }) {
  const token = randomBytes(32).toString("hex");
  const local = dirname(folder);
  const servedCards = cards.map((card, i) => ({ ...card, before: `/before/${i}`, after: `/after/${card.after}` }));
  const html = page({ ...pageModel, cards: servedCards, serve: { token } });

  async function handler(req, res) {
    try {
      const host = expectedHost();
      if (req.headers.host !== host) return json(res, 403, { error: "Forbidden host" });
      const url = new URL(req.url ?? "/", `http://${host}`);

      if (req.method === "GET" && url.pathname === "/") {
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(html);
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/before/")) {
        const index = Number(url.pathname.slice("/before/".length));
        if (!Number.isInteger(index) || index < 0 || index >= cards.length) return json(res, 404, { error: "Not found" });
        const file = cards[index].files[0];
        const bytes = readFileSync(file);
        res.writeHead(200, { "Content-Type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream", "Cache-Control": "no-store" });
        res.end(bytes);
        return;
      }

      if (req.method === "GET" && url.pathname.startsWith("/after/")) {
        const name = url.pathname.slice("/after/".length);
        if (!PREVIEW_FILE.test(name)) return json(res, 404, { error: "Not found" });
        const bytes = readFileSync(join(folder, name));
        res.writeHead(200, { "Content-Type": MIME[extname(name).toLowerCase()] ?? "application/octet-stream", "Cache-Control": "no-store" });
        res.end(bytes);
        return;
      }

      if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
      if (req.headers["x-slimdeer-token"] !== token) return json(res, 403, { error: "Invalid session token" });
      if (req.headers.origin && req.headers.origin !== `http://${host}`) return json(res, 403, { error: "Forbidden origin" });

      if (url.pathname === "/api/close") {
        json(res, 200, { ok: true });
        onClose?.();
        return;
      }

      const body = await readJson(req);
      if (url.pathname === "/api/target") {
        const result = await repreviewCard(cards, folder, local, format, body);
        return json(res, 200, result);
      }

      if (url.pathname === "/api/apply") {
        const result = await applyCards(cards, format, body);
        return json(res, 200, result);
      }

      return json(res, 404, { error: "Not found" });
    } catch (error) {
      return json(res, 400, { error: plain(error) });
    }
  }

  return { token, handler };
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

function hasPreview(path, expectedSize, expectMarked) {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size !== expectedSize) return false;
    return expectMarked ? marked(readFileSync(path)) : true;
  } catch {
    return false;
  }
}

async function repreviewCard(cards, folder, local, format, body) {
  const index = body?.index;
  if (!Number.isInteger(index) || index < 0 || index >= cards.length) throw new Error("Invalid card index");
  const rawTarget = body?.target;
  if (rawTarget !== "auto" && !(typeof rawTarget === "number" && Number.isFinite(rawTarget) && rawTarget >= 0 && rawTarget <= 100)) {
    throw new Error("Target must be auto or a number from 0 to 100");
  }
  const target = rawTarget === "auto" ? undefined : rawTarget;
  const card = cards[index];
  const file = card.files[0];
  const bytes = readFileSync(file);
  if (marked(bytes)) throw new Error(`${card.paths[0]} was already shrunk on disk`);

  if (format) {
    const ownKey = key(bytes, target);
    let ownEntry = read(local, ownKey);
    if (!ownEntry || ownEntry.skipped || !valid(ownEntry, bytes.length) || ownEntry.outcome === "output") {
      const reply = await runWorkerJob(bytes, undefined, { file, target });
      if (reply.error) throw new Error(reply.known ? knownLine(reply.known, target) : reply.error);
      ownEntry = { original: reply.original, compressed: reply.compressed, outcome: reply.outcome, score: reply.score };
      if (!read(local, ownKey)) write(local, ownKey, ownEntry);
    }
    const sameFormat = { compressed: ownEntry.compressed, outcome: ownEntry.outcome, score: ownEntry.score };
    const equal = equalTarget(target, sameFormat);
    if (equal === null) throw new Error(`No ${FORMATS[format].name} quality target available at auto`);

    const ck = convertKey(bytes, equal, format);
    const name = previewName(ck, format);
    const previewPath = join(folder, name);
    const same = capital(sameText(sameFormat, bytes.length, target, card.type));
    const cachedCopy = read(local, ck);
    if (cachedCopy && !cachedCopy.skipped && cachedCopy.format === format && cachedCopy.original === bytes.length) {
      if (cachedCopy.outcome !== "hit") throw new Error(`No ${FORMATS[format].name} file reaches quality ${Math.round(equal)}/100`);
      if (hasPreview(previewPath, cachedCopy.compressed, false)) {
        return { after: `/after/${name}`, original: bytes.length, compressed: cachedCopy.compressed, outcome: "hit", score: cachedCopy.score, sameText: same };
      }
    }

    const reply = await runWorkerJob(bytes, format, { file, target: equal, format, out: previewPath });
    if (reply.outcome === undefined) {
      throw new Error(reply.known ? knownLine(reply.known, equal, { format }) : reply.error);
    }
    if (!read(local, ck)) {
      write(local, ck, { format, original: bytes.length, compressed: reply.compressed, outcome: reply.outcome, score: reply.score, target: reply.target });
    }
    if (reply.outcome !== "hit") throw new Error(`No ${FORMATS[format].name} file reaches quality ${Math.round(equal)}/100`);
    if (reply.error) throw new Error(reply.error);
    return { after: `/after/${name}`, original: bytes.length, compressed: reply.compressed, outcome: "hit", score: reply.score, sameText: same };
  }

  const k = key(bytes, target);
  const name = previewName(k, card.type);
  const previewPath = join(folder, name);
  const missError = (score) => new Error(`No smaller file reaches ${target === undefined ? "the automatic quality" : `quality ${target}/100`} (best quality ${Math.floor(score)}/100)`);

  const cachedEntry = read(local, k);
  if (cachedEntry && !cachedEntry.skipped && valid(cachedEntry, bytes.length) && cachedEntry.outcome !== "output") {
    if (!saves(cachedEntry.outcome)) throw missError(cachedEntry.score);
    if (cachedEntry.compressed >= bytes.length) throw new Error("Compressed output is not smaller than the original");
    if (hasPreview(previewPath, cachedEntry.compressed, true)) {
      return { after: `/after/${name}`, original: bytes.length, compressed: cachedEntry.compressed, outcome: cachedEntry.outcome, score: cachedEntry.score };
    }
  }

  const reply = await runWorkerJob(bytes, undefined, { file, target, preview: { dir: folder, minSavedBytes: 0, minSavedPercent: 0 } });
  if (reply.error) throw new Error(reply.known ? knownLine(reply.known, target) : reply.error);
  if (!read(local, k)) {
    write(local, k, { original: reply.original, compressed: reply.compressed, outcome: reply.outcome, score: reply.score });
  }
  if (!saves(reply.outcome)) throw missError(reply.score);
  if (reply.compressed >= bytes.length) throw new Error("Compressed output is not smaller than the original");
  return { after: `/after/${name}`, original: bytes.length, compressed: reply.compressed, outcome: reply.outcome, score: reply.score };
}

async function applyCards(cards, format, body) {
  const picks = Array.isArray(body?.picks) ? body.picks : [];
  if (picks.length === 0) throw new Error("No images selected");
  for (const pick of picks) {
    if (!Number.isInteger(pick?.index) || pick.index < 0 || pick.index >= cards.length) throw new Error("Invalid card selection");
    if (pick.target !== undefined && !(typeof pick.target === "number" && Number.isFinite(pick.target) && pick.target >= 0 && pick.target <= 100)) {
      throw new Error("Invalid target");
    }
  }

  const jobs = [];
  const resultsByCard = new Map(picks.map(({ index }) => [index, []]));
  const allFiles = format ? [] : picks.flatMap(({ index }) => cards[index].files.map((file) => resolve(file)));
  const gitAnswers = format ? new Map() : restorable(allFiles);

  for (const { index, target } of picks) {
    const card = cards[index];
    for (const file of card.files) {
      const bytes = readFileSync(file);
      const out = format ? copyOf(file, format) : file;
      const message = format
        ? { file, target, format, out, mode: "sibling" }
        : { file, target, out: file, committed: gitAnswers.get(resolve(file))?.committed };
      jobs.push({ index, file, out, size: bytes.length, peak: peakOf(bytes, format), message });
    }
  }

  await pool(jobs, {
    done: (job, reply) => {
      resultsByCard.get(job.index).push({ job, reply });
    },
  });

  const applied = [];
  let totalOriginal = 0;
  let totalWritten = 0;
  let filesCount = 0;
  let keptCount = 0;

  if (format) {
    for (const { index } of picks) {
      const card = cards[index];
      let firstText = "";
      for (const { job, reply } of resultsByCard.get(index)) {
        if (reply.error) throw new Error(`${card.paths[0]}: ${reply.error}`);
        if (reply.status === "written") {
          totalOriginal += reply.original;
          totalWritten += reply.written;
          filesCount++;
          firstText ||= `Wrote ${FORMATS[format].name}: ${reply.text.split(";")[0]}`;
        } else if (reply.status === "already") {
          firstText ||= `Already written as ${FORMATS[format].name}`;
        } else {
          throw new Error(`${card.paths[0]}: ${reply.reason ?? `${job.out} exists already`}`);
        }
      }
      applied.push({ index, text: firstText });
    }
    const saved = totalOriginal - totalWritten;
    const summary = filesCount
      ? `Wrote ${count(filesCount, `${FORMATS[format].name} file`)}, saving ${size(saved)} vs originals (originals kept; update code references).`
      : "Selected copies were already written.";
    return { applied, summary };
  }

  for (const { index, target } of picks) {
    const card = cards[index];
    let firstText = "";
    for (const { reply } of resultsByCard.get(index)) {
      if (reply.error) {
        const msg = reply.known ? knownLine(reply.known, target, { writes: true }) : reply.error;
        throw new Error(`${card.paths[0]}: ${msg}`);
      }
      if (reply.written) {
        totalOriginal += reply.original;
        totalWritten += reply.written;
        filesCount++;
        if (reply.kept) keptCount++;
      }
      firstText ||= reply.written ? `Shrunk: ${reply.text}` : reply.text;
    }
    applied.push({ index, text: firstText });
  }
  const backup = keptCount ? ` (${count(keptCount, "uncommitted original")} backed up in node_modules/.cache/slimdeer/originals)` : "";
  const summary = filesCount
    ? `Shrank ${count(filesCount, "image")}, saving ${size(totalOriginal - totalWritten)} (${size(totalOriginal)} → ${size(totalWritten)})${backup}.`
    : "No changes needed.";
  return { applied, summary };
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

function json(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}
