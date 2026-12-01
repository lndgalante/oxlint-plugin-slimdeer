// Local loopback server for `slimdeer --review --serve`: serves the review page on 127.0.0.1 with
// live per-card quality target switching and one-click shrinking or WebP/AVIF writing.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { convertKey, key, read, write } from "./cache.js";
import { convertImage, equalTarget, FORMATS } from "./convert.js";
import { copyOf } from "./copies.js";
import { compress, convert } from "./engine.js";
import { restorable } from "./git.js";
import { keepOrientation, mark } from "./marker.js";
import { previewName } from "./previews.js";
import { page } from "./review-page.js";
import { save, shrink } from "./shrink.js";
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
        const result = repreviewCard(cards, folder, local, format, body);
        return json(res, 200, result);
      }

      if (url.pathname === "/api/apply") {
        const result = applyCards(cards, format, body);
        return json(res, 200, result);
      }

      return json(res, 404, { error: "Not found" });
    } catch (error) {
      return json(res, 400, { error: plain(error) });
    }
  }

  return { token, handler };
}

function repreviewCard(cards, folder, local, format, body) {
  const index = body?.index;
  if (!Number.isInteger(index) || index < 0 || index >= cards.length) throw new Error("Invalid card index");
  const rawTarget = body?.target;
  if (rawTarget !== "auto" && !(typeof rawTarget === "number" && Number.isFinite(rawTarget) && rawTarget >= 0 && rawTarget <= 100)) {
    throw new Error("Target must be auto or a number from 0 to 100");
  }
  const target = rawTarget === "auto" ? undefined : rawTarget;
  const card = cards[index];
  const bytes = readFileSync(card.files[0]);

  if (format) {
    const shrunk = compress(bytes, target);
    const sameFormat = {
      compressed: shrunk.outcome === "original" ? bytes.length : mark(keepOrientation(bytes, shrunk.output)).length,
      outcome: shrunk.outcome,
      score: shrunk.score,
    };
    const equal = equalTarget(target, sameFormat);
    if (equal === null) throw new Error(`No ${FORMATS[format].name} quality target available at auto`);
    const copy = convert(bytes, format, equal);
    if (copy.outcome !== "hit") throw new Error(`No ${FORMATS[format].name} file reaches quality ${Math.round(equal)}/100`);
    const ownKey = key(bytes, target);
    const ck = convertKey(bytes, equal, format);
    const name = previewName(ck, format);
    save(join(folder, name), copy.output);
    if (!read(local, ownKey)) write(local, ownKey, { original: bytes.length, ...sameFormat });
    if (!read(local, ck)) write(local, ck, { format, original: bytes.length, compressed: copy.output.length, outcome: "hit", score: copy.score, target: equal });
    return { after: `/after/${name}`, original: bytes.length, compressed: copy.output.length, outcome: "hit", score: copy.score };
  }

  const measured = compress(bytes, target);
  if (measured.outcome === "miss" || measured.outcome === "original") {
    throw new Error(`No smaller file reaches ${target === undefined ? "the automatic quality" : `quality ${target}/100`} (best quality ${Math.floor(measured.score)}/100)`);
  }
  const final = mark(keepOrientation(bytes, measured.output));
  if (final.length >= bytes.length) throw new Error("Compressed output is not smaller than the original");
  const k = key(bytes, target);
  const name = previewName(k, card.type);
  save(join(folder, name), final);
  if (!read(local, k)) write(local, k, { original: bytes.length, compressed: final.length, outcome: measured.outcome, score: measured.score });
  return { after: `/after/${name}`, original: bytes.length, compressed: final.length, outcome: measured.outcome, score: measured.score };
}

function applyCards(cards, format, body) {
  const picks = Array.isArray(body?.picks) ? body.picks : [];
  if (picks.length === 0) throw new Error("No images selected");
  for (const pick of picks) {
    if (!Number.isInteger(pick?.index) || pick.index < 0 || pick.index >= cards.length) throw new Error("Invalid card selection");
    if (pick.target !== undefined && !(typeof pick.target === "number" && Number.isFinite(pick.target) && pick.target >= 0 && pick.target <= 100)) {
      throw new Error("Invalid target");
    }
  }

  const applied = [];
  let totalOriginal = 0;
  let totalWritten = 0;
  let filesCount = 0;
  let keptCount = 0;

  if (format) {
    for (const { index, target } of picks) {
      const card = cards[index];
      let firstText = "";
      for (const file of card.files) {
        const out = copyOf(file, format);
        const res = convertImage(file, out, { format, target, mode: "sibling" });
        if (res.status === "written") {
          totalOriginal += res.original;
          totalWritten += res.written;
          filesCount++;
          firstText ||= `Wrote ${FORMATS[format].name}: ${res.text.split(";")[0]}`;
        } else if (res.status === "already") {
          firstText ||= `Already written as ${FORMATS[format].name}`;
        } else {
          throw new Error(`${card.paths[0]}: ${res.reason ?? `${out} exists already`}`);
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

  const allFiles = picks.flatMap(({ index }) => cards[index].files.map((file) => resolve(file)));
  const gitAnswers = restorable(allFiles);
  for (const { index, target } of picks) {
    const card = cards[index];
    let firstText = "";
    for (const file of card.files) {
      const committed = gitAnswers.get(resolve(file))?.committed;
      const res = shrink(file, file, target, undefined, committed);
      if (res.written) {
        totalOriginal += res.original;
        totalWritten += res.written;
        filesCount++;
        if (res.kept) keptCount++;
      }
      firstText ||= res.written ? `Shrunk: ${res.text}` : res.text;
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
