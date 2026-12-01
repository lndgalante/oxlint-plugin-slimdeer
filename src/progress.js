import { writeSync } from "node:fs";
import { isatty } from "node:tty";
import { count, size } from "./text.js";

// How slow AVIF is, said when the command measures or writes it.
export const SLOW = "AVIF is slow: often about a minute per image";

/** Writes to stderr, unless the reader is gone (| head; EOF on Windows) or busy: the line goes unread, the work goes on. */
export function say(text) {
  try {
    writeSync(2, text);
  } catch (error) {
    if (!["EPIPE", "EOF", "EAGAIN"].includes(error.code)) throw error;
  }
}

/**
 * A line the next one rewrites with \r, written with the terminal's line wrap off (DECAWM): wider than
 * the terminal, it would wrap, and \r reaches back only to its last row, so each rewrite would leave a
 * row behind. It is cut at the margin instead. A terminal that doesn't know the mode ignores it.
 */
function unwrapped(text) {
  return `\x1b[?7l${text}\x1b[?7h`;
}

/**
 * The line a count starts from: on a terminal, left open for counter()'s first rewrite. `write` and
 * `tty` are where it goes: stderr by its file descriptor, unless the caller writes through its stream.
 */
export function firstLine(line, { write = say, tty = isatty(2) } = {}) {
  write(tty ? unwrapped(line) : `${line}\n`);
}

/**
 * A count for a long run on stderr: on a terminal, one line that `running(...args)` rewrites each time;
 * elsewhere (CI logs), `periodic(...args)` every 30 s at most, so a long first run doesn't look hung or
 * trip a no-output limit (CircleCI's is 10 minutes), unless that gives null. `write` and `tty` as
 * firstLine() takes them.
 */
export function counter(running, periodic, { write = say, tty = isatty(2) } = {}) {
  let last = Date.now();
  return (...args) => {
    if (tty) return void write(unwrapped(`\r${running(...args)}\x1b[K`));
    if (Date.now() - last < 30_000) return;
    const line = periodic(...args);
    if (line === null) return;
    last = Date.now();
    write(`${line}\n`);
  };
}

/** fill()'s onStart: how many images go to the engine (and the largest camera original, if >= 4 MP). */
export function startLine(total, large) {
  const detail = large ? ` (${large.name}, ${Math.round(large.pixels / 1e6)} MP — large photos can take a minute)` : "";
  firstLine(`slimdeer: measuring ${count(total, "image")} not in the cache yet${detail}...`);
}

/**
 * fillConversions()'s onStart: how many images go to the engine as `name` ("WebP", "AVIF"), and how
 * slow AVIF is, as its first run can take many minutes. On a terminal the count then rewrites this line.
 */
export function convertLine(total, name) {
  firstLine(`slimdeer: measuring ${count(total, "image")}${what(name)}${slow(name)}...`);
}

// A batch's count (counter()), for fill()'s progress, with what the images measured so far could
// save. Written straight to stderr, as the thread that would print it may be blocked waiting. With
// `name`, the images go to the engine as that format, which the count keeps saying; on a terminal,
// AVIF's slowness comes after the count, so the margin cuts the note first.
export function progressLine(name) {
  let saved = 0;
  // "could save", as a bare "smaller" reads as done and nothing has changed; never "flagged": it
  // counts images no code names, and ones a comment turns off
  const so = () => (saved ? `, could save ${size(saved)} so far` : "");
  const line = counter(
    (done, total) => `slimdeer: measuring ${count(total, "image")}${what(name)}... ${done}/${total}${so()}${slow(name)}`,
    // the last count is the caller's to tell ("measured 3 images in 2.1 s"): it would come right after
    // this one when a wait for another lint's lock used up the 30 s
    (done, total) => (done === total ? null : `slimdeer: measured ${done} of ${count(total, "image")}${what(name)}${so()}...`),
  );
  return (done, total, { saved: more = 0 } = {}) => {
    saved += more;
    line(done, total);
  };
}

/** What the images are measured as, after "measuring 5 images": nothing for their own format. */
function what(name) {
  return name ? ` as ${name} at the same quality` : "";
}

/** How slow measuring as `name` is, for AVIF. */
function slow(name) {
  return name === "AVIF" ? `; ${SLOW}` : "";
}
