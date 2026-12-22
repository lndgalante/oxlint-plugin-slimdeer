import { existsSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { THRESHOLDS } from "./options.js";
import { pinnedManager } from "./project.js";

/** A file size as people read it: decimal kB, MB and GB. */
export function size(bytes) {
  if (bytes < 1000) return `${bytes} B`;
  // the unit and decimals go by the number as it's printed, so 999,600 bytes read 1.0 MB, not 1000 kB
  const kB = bytes / 1000;
  if (Number(kB.toFixed(1)) < 10) return `${kB.toFixed(1)} kB`;
  if (Number(kB.toFixed(0)) < 1000) return `${kB.toFixed(0)} kB`;
  if (Number((bytes / 1e6).toFixed(1)) < 1000) return `${(bytes / 1e6).toFixed(1)} MB`;
  return `${(bytes / 1e9).toFixed(1)} GB`;
}

/**
 * How much smaller `after` bytes are than `before`, in whole percent: 100 only for nothing left, and
 * 0 only for no saving, as rounding would say of a file that keeps 0.3% of its bytes or saves 0.3%.
 */
export function smaller(before, after) {
  const percent = Math.round(100 - (100 * after) / before);
  return after > 0 && after < before ? Math.min(99, Math.max(1, percent)) : percent;
}

/** `file` as typed from `cwd`, with forward slashes on every platform. */
export function pathFrom(cwd, file) {
  return relative(cwd, file).split(sep).join("/");
}

/**
 * How a file at this SSIMULACRA2 score looks next to the original, after "looks", in the metric's
 * own terms: 90 can't be told apart even flipping between them, 80 not side by side, 70 shows
 * artifacts that aren't annoying.
 */
export function looks(score) {
  // the whole number people see (89.5 shows as 90), so the words match it
  const shown = Math.round(score);
  if (shown >= 90) return "identical";
  if (shown >= 80) return "the same side by side";
  if (shown >= 70) return "close, with differences you might spot side by side";
  return "visibly different";
}

/**
 * A target and a best score below it, as a line shows them: the target rounded and the best rounded
 * down (90.5 shown as 91 would reach 91), as whole numbers, or where those are the same, with as many
 * decimals as it takes, up to the engine's three: "no file reaches 87 (the best reaches 87)" would make
 * no sense.
 */
export function apart(target, best) {
  for (let digits = 0; ; digits++) {
    const scale = 10 ** digits;
    const shown = [(Math.round(target * scale) / scale).toFixed(digits), (Math.floor(best * scale) / scale).toFixed(digits)];
    if (shown[0] !== shown[1] || digits === 3) return shown;
  }
}

// Below this quality a difference may show side by side: the images to see before any is shrunk.
export const REVIEW = 80;

/** Whether a result is one to see before it's shrunk: a lossy one below REVIEW, as people see its score. */
export function seeFirst({ outcome = "hit", score }) {
  return outcome === "hit" && Math.round(score) < REVIEW;
}

/**
 * The end of the line that offers the review page, for `low` of `total` images below quality 80
 * (seeFirst()): " (2 below quality 80)", " (all below quality 80)", or "" for none.
 */
export function belowReview(low, total) {
  if (low === 0) return "";
  const which = total === 1 ? "" : low < total ? `${low} ` : total === 2 ? "both " : "all ";
  return ` (${which}below quality ${REVIEW})`;
}

/** What the quality numbers mean, in looks()'s words, for a table that shows the numbers alone. */
export const LEGEND = "quality is SSIMULACRA2, out of 100: 90+ looks identical, 80+ the same side by side, 70+ close, with differences you might spot side by side, below 70 visibly different";

/** An error as one line a person can act on. */
export function plain(error) {
  if (error?.code === "ENOENT") return "no such file or folder";
  if (error?.code === "EACCES" || error?.code === "EPERM") return "permission denied";
  if (error?.code === "EISDIR") return "a folder, not an image";
  return String(error?.message ?? error);
}

// How wide a terminal draws a character: East Asian wide ones and emoji take two columns, and
// combining marks (the accent of an NFD é) and the vowels and finals of a decomposed Hangul syllable
// none, as in Markus Kuhn's wcwidth.
const WIDE = /[\u1100-\u115f\u2329\u232a\u2e80-\u303e\u3040-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}]|\p{Emoji_Presentation}/u;
const ZERO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}\u1160-\u11ff]/u;

/** How many columns a terminal takes to draw `text`. */
export function columns(text) {
  let n = 0;
  for (const char of text) n += ZERO_WIDTH.test(char) ? 0 : WIDE.test(char) ? 2 : 1;
  return n;
}

/** "1 image", "5 images". */
export function count(n, noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * A line for a terminal, with each control character in it (a file name's escape sequence or line
 * break, which would restyle the terminal or break the line) as U+FFFD, a character as wide.
 */
export function printable(text) {
  return text.replace(/\p{Cc}/gu, "\uFFFD");
}

/** A path as a shell argument, for the shell of the platform it's printed on. */
export function quote(arg, platform = process.platform) {
  return literal(arg.startsWith("-") ? `./${arg}` : arg, platform);
}

/** Any text as a shell argument, as quote() writes it. */
export function literal(arg, platform = process.platform) {
  // A control character would print as U+FFFD (printable()) and so name another file, maybe one left
  // out on purpose: each run of them goes as its bytes in $'\x..', which bash, zsh and ksh read (\x, as
  // the bash 3.2 macOS ships has no \u). Windows allows none below U+0020 in a name.
  if (platform !== "win32" && /\p{Cc}/u.test(arg)) {
    return arg.split(/(\p{Cc}+)/u).map((part, i) => (i % 2 ? `$'${Buffer.from(part).toString("hex").replace(/../g, "\\x$&")}'` : part && literal(part, platform))).join("");
  }
  // Windows takes / for \ in a path, and so do --exclude's patterns (scan.js): one typed with
  // backslashes then needs no quotes, and no quoted one ends in a \, which Windows PowerShell 5.1
  // passes on as escaping the quote it adds. No name there holds a \, so one typed there is a separator
  // in a command it prints for a POSIX shell too (a Windows runner's job summary).
  if (platform === "win32" || process.platform === "win32") arg = arg.replaceAll("\\", "/");
  // PowerShell reads an @ only at an argument's start, and cmd.exe never: logo@2x.png needs no
  // quotes. zsh reads an = there as a command's path (=x.png: "x.png not found").
  const safe = platform === "win32" ? /^[\w+=:./-][\w@+=:./-]*$/ : /^[\w@+:,./-][\w@+=:,./-]*$/;
  if (safe.test(arg)) return arg;
  return platform === "win32" ? `'${arg.replace(/['\u2018-\u201b]/g, "$&$&")}'` : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** Whether Vite+ started this process: it sets VP_USER_AGENT ("vp/1.7.0") for what `vp lint` and `vp exec` run. */
export function underVitePlus(env = process.env) {
  return (env.VP_USER_AGENT ?? "").startsWith("vp/");
}

/**
 * How a printed command starts, run from `cwd` (the current folder by default): with npx, unless the
 * project pins another package manager, where npm refuses to run it (project.js pinnedManager()). A new
 * Vite+ app pins one too, so under Vite+ the commands go through `vp exec`.
 */
export function runner(env = process.env, cwd) {
  const { name, run } = startIn(cwd);
  return `${underVitePlus(env) ? "vp exec" : run} ${name}`;
}

/** The command that lints the current folder with the project's own oxlint. */
export function oxlintCommand(env = process.env) {
  return underVitePlus(env) ? "vp lint" : `${startIn().exec} oxlint`;
}

// How each package manager runs an installed package's command, and one it has to fetch
const NPX = ["npx", "npx"];
const RUNNERS = new Map([["pnpm", ["pnpm exec", "pnpm dlx"]], ["yarn", ["yarn", "yarn dlx"]], ["bun", ["bunx", "bunx"]]]);

// The names this package's command goes by, each a package of ours, so npx can't fetch someone
// else's. pnpm links only a project's own dependencies' commands: with just the ESLint wrapper
// installed, there is eslint-plugin-slimdeer's, and npx oxlint-plugin-slimdeer would fetch the
// registry's latest. The wrapper's other name, slimdeer, is no npm package, so it is never printed.
const NAMES = ["oxlint-plugin-slimdeer", "eslint-plugin-slimdeer"];
const starts = new Map(); // folder -> how its commands start

/**
 * How commands start in `cwd`: { name, run, exec }, the name of this package's command that npx finds
 * installed there, looking as it does (in node_modules/.bin from there up, nearest first), what runs it,
 * and what runs any other installed command.
 */
function startIn(cwd) {
  try {
    cwd ??= process.cwd();
  } catch {
    // run in a folder deleted from under the shell: nothing is installed there
    return { name: NAMES[0], run: "npx", exec: "npx" };
  }
  if (!starts.has(cwd)) {
    let found;
    for (let dir = cwd; !found; dir = dirname(dir)) {
      found = NAMES.find((name) => existsSync(join(dir, "node_modules", ".bin", name)));
      if (dirname(dir) === dir) break;
    }
    const [exec, fetch] = RUNNERS.get(pinnedManager(cwd)) ?? NPX;
    // none installed: the plugin itself is fetched
    starts.set(cwd, { name: found ?? NAMES[0], run: found ? exec : fetch, exec });
  }
  return starts.get(cwd);
}

/**
 * A runnable fix command, or with `format` ("webp", "avif") the one that writes copies in that format;
 * unusual Windows paths use PowerShell and bypass npm's batch shim.
 */
export function shrinkCommand(files, target, platform = process.platform, format) {
  return command([], files, { target, format }, platform);
}

/**
 * The command that copies an original the command kept, `kept`, back over `image`, both paths from the
 * current folder: cp, or on Windows PowerShell's Copy-Item, with `shell` " in PowerShell".
 */
export function restoreCommand(kept, image, platform = process.platform) {
  if (platform === "win32") return { text: `Copy-Item -LiteralPath ${quote(kept, platform)} -Destination ${quote(image, platform)}`, shell: " in PowerShell" };
  return { text: `cp ${quote(kept, platform)} ${quote(image, platform)}`, shell: "" };
}

/**
 * The command that checks `paths` (files or folders), run the same way, with the check's options: the
 * ones that differ from the defaults, as given, as the check runs again from the same folder; last,
 * --target and --format, if given.
 */
export function checkCommand(paths, settings = {}, platform = process.platform) {
  return measuring(["--check"], paths, settings, platform);
}

/** The command that writes the review page (review.js) for `paths`, with the options as checkCommand() writes them. */
export function reviewCommand(paths, settings = {}, platform = process.platform) {
  return measuring(["--review"], paths, settings, platform);
}

function measuring(flags, paths, { target, format, exclude = [], cacheDir, minSavedBytes = THRESHOLDS.minSavedBytes, minSavedPercent = THRESHOLDS.minSavedPercent, staged, since }, platform) {
  const options = [
    ...(since === undefined ? [] : [["--since", since]]),
    ...exclude.map((pattern) => ["--exclude", pattern]),
    ...(cacheDir === undefined ? [] : [["--cache-dir", cacheDir]]),
    ...(minSavedBytes === THRESHOLDS.minSavedBytes ? [] : [["--min-saved-bytes", String(minSavedBytes)]]),
    ...(minSavedPercent === THRESHOLDS.minSavedPercent ? [] : [["--min-saved-percent", String(minSavedPercent)]]),
  ];
  return command(staged ? [...flags, "--staged"] : flags, paths, { target, format }, platform, options);
}

function command(flags, files, { target, format }, platform, options = []) {
  const args = [...files.map((file) => quote(file, platform)), ...options.flatMap(([option, value]) => [option, literal(value, platform)])];
  const powershell = platform === "win32" && args.some((arg) => arg.startsWith("'"));
  // npx.cmd adds a cmd.exe parsing pass, which expands percent signs even inside quotes.
  const binary = fileURLToPath(new URL("../bin/slimdeer.js", import.meta.url));
  const start = powershell ? `& ${quote(process.execPath, platform)} ${quote(binary, platform)}` : runner();
  const last = `${target === undefined ? "" : ` --target ${target}`}${format === undefined ? "" : ` --format ${format}`}`;
  return { text: `${[start, ...flags, ...args].join(" ")}${last}`, shell: powershell ? " in PowerShell" : "" };
}
