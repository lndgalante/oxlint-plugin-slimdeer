// slimdeer/compressible-image: on each string in the code that names a local PNG or JPEG (imports,
// require, new URL, JSX src and srcSet, CSS url() in styles, plain strings), says how much smaller
// slimdeer would make it. oxlint never lints image files themselves, so the reference is where the
// warning goes.
import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { isatty } from "node:tty";
import { cacheDir, FLOOR, fileKey, read, readFirst, reportable, write } from "./cache.js";
import { neverLine, notice, OLD_RULE, oldCacheLines, oldCommentLines, pluginSettings } from "./compat.js";
import { directives, disabledAt, isESLint } from "./directives.js";
import { optimizers } from "./frameworks.js";
import { knownFailure, knownLine } from "./known.js";
import { EDITOR, MAY_WRAP, NO_INLINE_CONFIG, WRAP } from "./linter.js";
import { DEFAULTS, RULE, SCHEMA } from "./options.js";
import { distinct, physical } from "./paths.js";
import { keptPreviews } from "./previews.js";
import { dependencies, packageImports, projectRoot } from "./project.js";
import { between, finder, imagesIn, linkedFinder, urlsIn } from "./references.js";
import { excluded, projectImages } from "./scan.js";
import { flag, keep, measured, name, owe, owing, requireTarget, seen, settle, share, summarize, watch } from "./summary.js";
import { configAliases } from "./tsconfig.js";
import { fillInBackground, fillSync } from "./sync.js";
import { checkCommand, columns, count, looks, pathFrom, printable, reviewCommand, seeFirst, shrinkCommand, size, smaller } from "./text.js";

const START = { line: 1, column: 0 };
// when neither the settings nor the project's tsconfig/jsconfig define aliases
const ALIASES = { "@/": "src/", "~/": "src/" };
// a file without these extensions or string escapes cannot name a PNG or JPEG
const MAY_NAME_IMAGE = /\.(?:png|apng|jpe?g)|\\(?:x[0-9a-f]{2}|u[0-9a-f]{4}|u\{[0-9a-f]+\}|\r?\n)/i;
// a template's start that is an image's path, then the start of its query or hash
const QUERIED = /^\s*[^\s?#]+\.(?:png|apng|jpe?g)[?#]\S*$/i;
// all of a template after the site's address: `${origin}/og.png`
const SERVED = /^\/[^\s?#]+\.(?:png|apng|jpe?g)(?:[?#]\S*)?$/i;
// a warning's {{note}}, between its quality and its command, so it starts with the space between them
const reencodedNote = (framework, file) => {
  // <NuxtImg> asks for no format of its own, and IPX, its default server, then sends a lossless PNG
  const png = framework === "@nuxt/image" && /png$/i.test(file) ? " With no format or size set, <NuxtImg> can still send a PNG, and then visitors download less too." : "";
  return ` Here ${framework} re-encodes it for visitors, so shrinking it saves repository and build size.${png}`;
};

// Per process (the language server's lasts the whole editor session):
const scanned = new Set(); // project scans already measured or queued, keyed by scope and settings
const failed = new Set(); // roots whose batch failed, not tried again this run
const told = new Set(); // images already named on stderr
const unfinished = new Map(); // file -> the "incomplete" problem it got, for eslint --fix's next pass over it
// `${image}\0${target}` -> the linted file that got the image's full warning
const warned = new Map();

// What a lint run hears of each linted file, for what it says as it ends (summary.js), and for the
// lines about the rule's old name (compat.js). An editor's language server has no end to say it at:
// there, each of these does nothing and answers nothing.
const heard = {
  name,
  requireTarget,
  watch,
  seen,
  flag,
  keep,
  measured,
  share,
  owing,
  settle,
  // leaves the "incomplete" problem's `data` to a later file: whether one will report it
  owe: (data) => {
    owe(data);
    return true;
  },
  // Whether an image (`id`) got its full warning in another linted file than `from`: this one gets a
  // short one. A file linted again (eslint --fix passes, watch modes) keeps its full one.
  again: (id, from, suppressed) => {
    if (!suppressed && !warned.has(id)) warned.set(id, from);
    return warned.has(id) && warned.get(id) !== from;
  },
  oldCommentLines,
  oldCacheLines,
  neverLine,
};
const run = EDITOR ? Object.fromEntries(Object.keys(heard).map((key) => [key, () => undefined])) : heard;
// A run's last word: what all the warnings add up to.
if (!EDITOR) process.once("exit", () => summarize());

const rule = {
  meta: {
    type: "suggestion",
    docs: {
      description: "Flag PNGs and JPEGs that slimdeer would make at least 4 KiB and 10% smaller at about the same visual quality",
      recommended: true,
      url: "https://github.com/lndgalante/oxlint-plugin-slimdeer/blob/main/docs/rules/compressible-image.md",
    },
    messages: {
      // {{note}} is empty, or says why the saving may not reach visitors (REENCODED)
      compressible: "{{name}} could be {{percent}}% smaller ({{before}} → {{after}}) and look {{looks}} (quality {{quality}}/100).{{note}} Run{{shell}}: {{command}}",
      // below quality 80 (seeFirst()), {{steps}} gives the page that shows the result before the
      // command that writes it (reviewSteps()): a warning may be all that someone fixing the lint
      // reads, a coding agent included
      review: "{{name}} could be {{percent}}% smaller ({{before}} → {{after}}) and look {{looks}} (quality {{quality}}/100).{{note}} {{steps}}",
      // the same image again, in another file of the same run: its first warning said the rest
      again: "{{name}} could be {{percent}}% smaller ({{before}} → {{after}}), as warned where it's first used.{{note}} Run{{shell}}: {{command}}",
      reviewAgain: "{{name}} could be {{percent}}% smaller ({{before}} → {{after}}), as warned where it's first used.{{note}} {{steps}}",
      lossless: "{{name}} could be {{percent}}% smaller ({{before}} → {{after}}), losslessly.{{note}} Run{{shell}}: {{command}}",
      failed: "slimdeer could not finish measuring images, so this lint is incomplete. {{reason}}",
      unmeasured: "{{name}} isn't measured yet, so this comment may still be needed.",
      incomplete: "slimdeer stopped measuring after {{after}} with {{left}} not measured yet, so this lint is incomplete. Run it again to carry on; in CI, keep the cache between runs (settings.slimdeer.cacheDir).",
    },
    schema: SCHEMA,
    // also read in create(), as ESLint before 9.15 ignores defaultOptions
    defaultOptions: [DEFAULTS],
  },

  create(context) {
    const options = { ...DEFAULTS, ...context.options[0] };
    const { minSavedBytes, minSavedPercent, measure, scan, unreferenced } = options;
    const thresholds = { minSavedBytes, minSavedPercent };
    const target = options.target === "auto" ? undefined : options.target;
    // the rule as the config names the plugin
    const id = context.id ?? RULE;
    const settings = pluginSettings(context.settings, { id, quiet: EDITOR });
    const from = resolve(context.cwd, context.physicalFilename ?? context.filename);
    // public dirs, aliases and the cache belong to the package, wherever the linter was started
    const root = projectRoot(dirname(from), context.cwd);
    const project = projectFor(root, settings, options.exclude);
    const { publicDirs, exclude, off } = project;
    const { dir, local, lookup } = resultsFor(root, settings.cacheDir, context.cwd);
    run.watch(root, { minSavedBytes, minSavedPercent, target, dir, scan, unreferenced, exclude, publicDirs }, from);
    const group = JSON.stringify([root, dir, target, minSavedBytes, scan, exclude]);
    const needsScan = scan === "project" && measure !== "never" && !scanned.has(group);
    const sourceText = context.sourceCode?.text;
    if (
      typeof sourceText === "string" &&
      !needsScan &&
      !run.owing() &&
      !unfinished.has(context.filename) &&
      !(id !== OLD_RULE && sourceText.includes(OLD_RULE)) &&
      !MAY_NAME_IMAGE.test(sourceText) &&
      !(project.exact.size && sourceText.includes("#"))
    ) {
      run.share();
      return {};
    }
    const find = finder(from, root, project);
    const frameworks = optimizers(context, project.depends, [...between(dirname(from), root), root], from);
    // a path as the person running the linter would type it
    const shown = (file) => pathFrom(context.cwd, file);
    // What a --check the rule prints names, to look where the lint does: the project's folder, or the
    // folders of the packages of the images it names, from a lint run anywhere else (oxlint in src/, a
    // folder beside it, a monorepo's root, where a bare --check would walk every package). Both ends as
    // the filesystem spells them, or a file named through a link (macOS's /var) gives a long ../ chain.
    const projectPaths = (homes = [root]) => {
      const paths = [...new Set(homes.map((home) => pathFrom(physical(context.cwd), physical(home)) || "."))];
      return paths.length === 1 && paths[0] === "." ? [] : paths;
    };
    const wait = measure === "always" || (measure === "auto" && !EDITOR);
    const found = [];
    const reported = new Set(); // images warned about in this file: once each, at their first mention
    let offAt; // whether a comment turns this rule off at a source position, read on first use
    const disabled = (at) => (offAt ??= disabledAt(context.sourceCode, id))(at);
    let codeOffAt; // whether one in the code does, not in markup: --fix deletes it when it hides nothing
    const disabledInCode = (at) => (codeOffAt ??= disabledAt(context.sourceCode, id, { markup: false }))(at);
    let keptAt; // whether a comment there says to keep the image, read on first use
    const kept = (at) => (keptAt ??= keeps())(at);

    // The linter hides a warning a comment turns off by itself, but the image mustn't count as
    // flagged either, or --flagged would rewrite an image someone chose to keep. ESLint's
    // --no-inline-config shows that warning, but the comment still says to keep the image. So does
    // a comment with the rule's old name, though the linter no longer knows it (compat.js): read
    // apart from the rule's own, as the linter doesn't take an old name's -enable as ending a -disable.
    function keeps() {
      const own = NO_INLINE_CONFIG ? disabledAt(context.sourceCode, id, { ignores: false }) : disabled;
      const old = disabledAt(context.sourceCode, id, { ignores: false, also: [OLD_RULE] });
      return (at) => own(at) || old(at);
    }

    function check(node, text, extract = imagesIn) {
      // An exact package import can omit the extension. A fragment in an href
      // or a color string with the very same text must remain an ordinary string.
      const parent = node.parent;
      const specifier = parent?.source === node ||
        (parent?.type === "CallExpression" && parent.callee?.name === "require" && parent.arguments[0] === node);
      let refs = specifier && project.exact.has(text) ? find(text).map((file) => ({ file })) : extract(text, find);
      if (specifier && !refs.length) refs = extract(text, linkedFinder(from));
      for (const { file, part, offset } of refs) {
        if (off(file)) continue;
        const image = fileKey(file, target);
        const loc = part && within(node, part, text, offset);
        run.name(file);
        if (!disabled(loc?.start ?? node.loc.start)) run.requireTarget(file, target);
        // a file smaller than minSavedBytes can't save that much: not worth measuring
        if (image && image.size >= minSavedBytes) found.push({ node, file, k: image.key, size: image.size, frames: image.frames, loc });
      }
    }

    /**
     * Checks `text`, a part of a string with expressions in it. A path that runs into an expression
     * ("/img/" then a name) is built at runtime, but a CSS url() that closes before one names a whole
     * file: styled.div`background: url("/bg.png"); color: ${c};`. So does a text that `whole` matches,
     * as it does added with "+": QUERIED for what starts the string, `/ball.png?v=${v}`, or SERVED for
     * what follows its one expression, `${origin}/og.png`.
     */
    function checkPart(node, text, whole) {
      check(node, text, whole && whole.test(text) ? imagesIn : urlsIn);
    }

    /** Whether `node`, before a path in a template, is a folder and not the site's address: __dirname, or a constant like "/img". */
    function isFolder(node) {
      if (node?.type === "MemberExpression") return node.object.type === "MetaProperty" && node.property.name === "dirname";
      if (node?.type !== "Identifier") return false;
      if (node.name === "__dirname") return true;
      let scope = context.sourceCode.getScope?.(node);
      while (scope && !scope.set.has(node.name)) scope = scope.upper;
      // a Vue template's names are its script's
      scope ??= context.sourceCode.scopeManager?.scopes.find(({ type, set }) => type === "module" && set.has(node.name));
      const [{ parent, node: declared } = {}] = scope?.set.get(node.name).defs ?? [];
      if (parent?.kind !== "const" || declared.id?.type !== "Identifier") return false;
      let { init } = declared;
      while (/^TS(?:As|Satisfies)Expression$/.test(init?.type)) init = init.expression;
      const value = init?.type === "TemplateLiteral" && init.expressions.length === 0 ? init.quasis[0].value.cooked : init?.value;
      // "https://example.com" is the site's address, but one with a path isn't
      return typeof value === "string" && value !== "" && !/^(?:[a-z][a-z0-9+.-]*:)?\/\/[^/]*\/?$/i.test(value);
    }

    // Where `part` sits in a string's source, so a warning for one image of a srcSet underlines that
    // image alone; null if the source spells it differently (escapes), and the whole string is used.
    // Where a path starts, not where it ends an earlier one ("/bg.png" in "url(/img/bg.png)"), unless
    // none does (an escape like \n just before it).
    function within(node, part, value, offset) {
      const source = context.sourceCode;
      const text = source.getText(node);
      let at = text.indexOf(part);
      if (offset !== undefined) {
        // An escape before the URL shifts its offset. Match from either end of the quoted source.
        if (text.startsWith(value.slice(0, offset + part.length), 1)) at = 1 + offset;
        else if (text.endsWith(value.slice(offset), text.length - 1)) at = text.length - 1 - (value.length - offset);
        else if (value.indexOf(part) !== value.lastIndexOf(part) || at !== text.lastIndexOf(part)) return null;
      } else {
        while (at > 0 && /[\w./-]/.test(text[at - 1])) at = text.indexOf(part, at + 1);
        if (at < 0) at = text.indexOf(part);
      }
      if (at < 0) return null;
      const start = node.range[0] + at;
      return { start: source.getLocFromIndex(start), end: source.getLocFromIndex(start + part.length) };
    }

    function report({ node, file, k, loc }, result, note) {
      if (!reportable(result, thresholds)) return;
      // one image, however this file and others spell it (logo.png for Logo.png)
      const path = physical(file);
      if (reported.has(path)) return;
      const at = loc?.start ?? node.loc.start;
      const suppressed = disabled(at);
      // The linter needs the report even when disabled, to recognize a used directive.
      if (!suppressed) reported.add(path);
      // with the key of the bytes measured (--flagged leaves alone other bytes there since), and the
      // folder it was measured into, unless it's the one --review --flagged reads by default, the
      // image's own package's local one: the settings name another, or the image is another package's
      const home = projectRoot(dirname(file), context.cwd);
      const measuredIn = dir === cacheDir(home) ? undefined : dir;
      if (!kept(at)) run.flag(file, from, { original: result.original, compressed: result.compressed, outcome: result.outcome, score: result.score, target, key: k, cacheDir: measuredIn }, id);
      // one a comment keeps: the run can't end saying no image saves enough for a warning (summary.js)
      else run.keep();
      // the review reads a --cache-dir from the image's own package: the settings' folder as typed, or
      // for another package's image, the way from there to the folder this lint measured it into
      const reviewCache = measuredIn && (home === root ? settings.cacheDir : pathFrom(home, measuredIn));
      const { shrink, review } = commands(shown(file), result, { target, minSavedBytes, minSavedPercent, cacheDir: reviewCache });
      const repeat = run.again(`${path}\0${target}`, from, suppressed);
      const messageId = review ? (repeat ? "reviewAgain" : "review") : repeat ? "again" : result.outcome === "hit" ? "compressible" : "lossless";
      // a file name's control characters would reach the terminal through the linter's output
      const data = {
        name: printable(basename(file)),
        percent: smaller(result.original, result.compressed),
        before: size(result.original),
        after: size(result.compressed),
        looks: looks(result.score),
        quality: Math.round(result.score),
        command: printable(shrink.text),
        shell: shrink.shell,
        note,
      };
      if (review) {
        data.steps = reviewSteps({ review, shrink });
        // too wide for oxlint's default output, after its lead: each command on a line of its own
        const lead = `  ! ${id.replace("/", "(")}): `;
        if (MAY_WRAP && columns(lead + fill(rule.meta.messages[messageId], data)) > WRAP) data.steps = reviewSteps({ review, shrink }, true);
      }
      context.report({ node, loc: loc ?? undefined, messageId, data });
    }

    // When the lint waits for measuring, says once per image what the warnings can't: why one is
    // missing. A known bug of the engine is said plainly, with the rule's option that leaves it out,
    // once a run however many lint threads name the image (compat.js notice()). Known bugs alone
    // stay advisory, including with measure "never" outside editors.
    function tell(file, result) {
      if (!result?.skipped || (!wait && EDITOR)) return;
      const path = physical(file);
      if (told.has(path)) return;
      let bug;
      try {
        // an entry 0.6.4 wrote says which in the engine's words alone, read with the image's bytes
        bug = knownFailure(result, result.failed && !result.known && readFileSync(file), target);
      } catch {
        // gone since it was measured: the engine's own words
      }
      told.add(path);
      if (!bug) {
        // with measure "never", a lint that measures nothing leaves the rest to --check
        if (wait) process.stderr.write(`${printable(`slimdeer: ${result.failed ? "" : "skipped "}${shown(file)}: ${result.skipped}`)}\n`);
        return;
      }
      // "exclude" takes paths from the project's folder: named when the lint shows them from elsewhere
      const pattern = pathFrom(root, file);
      const start = pattern === shown(file) ? undefined : pathFrom(context.cwd, root) || ".";
      notice(`known ${path}`, `slimdeer: ${shown(file)}: ${knownLine(bug, target, { rule: pattern, start })}`);
    }

    const scriptVisitors = {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateLiteral(node) {
        // a tagged template with an escape JS doesn't read, like CSS's "\201C", has no cooked text
        const text = (quasi) => quasi.value.cooked ?? quasi.value.raw;
        if (node.expressions.length === 0) check(node, text(node.quasis[0]));
        else {
          const follows = node.quasis.length === 2 && text(node.quasis[0]) === "" && !isFolder(node.expressions[0]);
          node.quasis.forEach((quasi, i) => checkPart(quasi, text(quasi), i === 0 ? QUERIED : follows && SERVED));
        }
      },
      // in Svelte markup, with svelte-eslint-parser: all of an attribute, or a part of src="{base}/hero.png"
      SvelteLiteral(node) {
        const parts = node.parent.value;
        if (parts.length === 1) check(node, node.value);
        else {
          const follows = parts.length === 2 && !isFolder(parts[0].expression);
          checkPart(node, node.value, parts[0] === node ? QUERIED : follows && SERVED);
        }
      },
      ImportDeclaration: frameworks.ImportDeclaration,
      // In project mode, the first file also measures unnamed images in the same parallel batch.
      // Later files find theirs cached, and the summary can list images only CSS or HTML uses.
      "Program:exit"() {
        // a disable comment with the rule's old name, which the linter no longer knows (compat.js),
        // unless the line it covers is off anyway: the comment names the rule both ways, or a bare -disable
        if (id !== OLD_RULE && context.sourceCode.text.includes(OLD_RULE)) {
          const covered = ({ kind, comment }) => (kind === "disable-next-line" ? { line: comment.loc.end.line + 1, column: 0 } : comment.loc.start);
          const old = directives(context.sourceCode).filter((directive) => directive.kind !== "enable" && directive.rules.includes(OLD_RULE) && !disabled(covered(directive)));
          run.oldCommentLines(from, old.map(({ comment }) => ({ line: comment.loc.start.line })), context.cwd);
        }
        // A measurement problem that the first file turned off (measureNow).
        const owed = run.owing() ?? unfinished.get(context.filename);
        if (owed) incomplete(owed);
        const first = scan === "project" && measure !== "never" && !scanned.has(group);
        if (found.length === 0 && !first) {
          run.share();
          return;
        }
        if (first) scanned.add(group);
        // what the engine has yet to measure: the command's own output (marked) needs none, and gets no entry,
        // so the editor and the command line leave the same files in a cache folder someone commits
        const unmeasured = (file) => {
          const image = fileKey(file, target);
          return image && !image.marked && !lookup(image.key, file, image.size);
        };
        // with measure "never" only --check fills the cache: an empty one would report nothing, without a word
        const named = new Set(found.map(({ file }) => file));
        const missing = measure === "never" ? [...named].filter(unmeasured) : [];
        if (missing.length) {
          // --check measures an image into its own package's folder, where lookup() finds it
          const paths = projectPaths(missing.map((file) => projectRoot(dirname(file), context.cwd)));
          const command = checkCommand(paths, { target, exclude: options.exclude, minSavedBytes, minSavedPercent, cacheDir: settings.cacheDir });
          run.neverLine(command, settings.cacheDir ?? pathFrom(root, local));
        }
        // the walk takes a linked image file by the link's own path: an exclusion holds for where it leads too
        const candidates = first ? new Set([...named, ...projectImages(root, minSavedBytes, exclude).filter((file) => !off(file))]) : named;
        const files = measure === "never" ? [] : distinct([...candidates].filter(unmeasured));
        if (files.length) {
          const request = { dir, failures: local, target, minSavedBytes, minSavedPercent, keep: keptPreviews(local) };
          if (!wait) {
            // this file's own images first, in a batch of their own, so its warnings don't wait for
            // the whole project's (a batch measures the smallest image first, then the largest files)
            const own = files.filter((file) => named.has(file));
            if (own.length && own.length < files.length) fillInBackground({ ...request, files: own });
            fillInBackground({ ...request, files });
          } else if (!failed.has(root)) measureNow({ ...request, files }, unmeasured);
        }
        const reencoded = frameworks.reencoded(found);
        // a Vue template is walked before its script, wherever it sits in the file: the image's first
        // mention, which gets its warning, is the first in the file
        const start = ({ node, loc }) => loc?.start ?? node.loc.start;
        found.sort((a, b) => start(a).line - start(b).line || start(a).column - start(b).column);
        const results = new Map();
        for (const ref of found) {
          // Identical bytes can live in packages with different cache folders.
          const key = `${ref.file}\0${ref.k}`;
          const result = results.get(key) ?? lookup(ref.k, ref.file, ref.size);
          if (result) results.set(key, result);
          // Until the image is measured, ESLint would call a comment here unused, and --fix delete it.
          // The comment hides this report, unless the config ignores comments.
          if (!result && isESLint(context.sourceCode) && disabledInCode(start(ref)) && unmeasured(ref.file)) {
            context.report({ node: ref.node, loc: ref.loc ?? undefined, messageId: "unmeasured", data: { name: printable(basename(ref.file)) } });
          }
          tell(ref.file, result);
          run.seen(ref.file, result, target, thresholds);
          const framework = reencoded.size ? reencoded.get(physical(ref.file)) : undefined;
          report(ref, result, framework ? reencodedNote(framework, ref.file) : "");
        }
        run.share();
      },
    };
    if (typeof context.sourceCode?.parserServices?.defineTemplateBodyVisitor === "function") {
      return context.sourceCode.parserServices.defineTemplateBodyVisitor(
        {
          VLiteral(node) {
            if (typeof node.value === "string") check(node, node.value);
          },
          Literal: scriptVisitors.Literal,
          TemplateLiteral: scriptVisitors.TemplateLiteral,
        },
        scriptVisitors,
        // vue-eslint-parser walks a Vue template at the script's Program:exit by default, after the
        // one above reports: entering the script instead, the template's images are found by then
        { templateBodyTriggerSelector: "Program" },
      );
    }
    return scriptVisitors;

    /**
     * Measures `request`'s files (none cached yet) while the lint waits. The batch says what the wait is for
     * (fill-worker.js); `unmeasured` tells what's left if it runs out of time.
     */
    function measureNow(request, unmeasured) {
      const { files } = request;
      // on a terminal the batch's line is a count it rewrites, cleared after. Asked of the file
      // descriptor, as the batch does: in ESLint's --concurrency threads, process.stderr isn't a TTY.
      const clear = isatty(2) ? "\r\x1b[K" : "";
      // an old cache folder beside the one the results go into (compat.js), named before the batch's own line
      run.oldCacheLines([dir], context.cwd);
      let problem;
      try {
        // measure: "always" waits in an editor too: a core stays free for the editor, as in its background batches (sync.js)
        const { computed, declined, ms, firstFailure, failed: failures } = fillSync({ ...request, progress: true, spare: EDITOR ? 1 : 0 });
        run.measured({ computed, declined, files, stopped: failures > 0 });
        // A finished pool can still have failed inputs. Keep the other results and
        // measure later batches, but don't publish a partial list.
        if (failures && !EDITOR) {
          const reason = printable(`${shown(firstFailure.file)}: ${firstFailure.reason}`);
          problem = { reason, left: count(failures, "image") };
        }
        if (clear) process.stderr.write(clear);
        if (computed) process.stderr.write(`slimdeer: measured ${count(computed, "image")} in ${(ms / 1000).toFixed(1)} s; later runs read the cache\n`);
        // without a word, an image the floor turns down would just be missing: said once, as it's measured
        if (declined) {
          // the --check it gives looks where this batch did (projectPaths()), and without the images the rule leaves out
          const said = { paths: projectPaths(), exclude: options.exclude, minSavedBytes, minSavedPercent, cacheDir: dir === local ? undefined : settings.cacheDir };
          process.stderr.write(`${printable(`slimdeer: ${floorLine(computed, declined, said)}`)}\n`);
        }
      } catch (error) {
        // Report this failed batch once at the rule's configured severity.
        failed.add(root);
        run.measured({ stopped: true });
        // in --check's words, and what they mean here: no warning. No count: the images of the files
        // linted after this one, which aren't measured either, aren't known yet. For a folder it may
        // not write, which the error names, the way out is to let it write there: another cacheDir
        // wouldn't do, as the batch writes its failures into the local folder whatever cacheDir says
        const fix = error.code === "EACCES" || error.code === "EPERM" ? "; let this lint write there" : "";
        const line = error.after ? error.message : `measuring failed, so the images not in the cache yet weren't checked: ${error.message}${fix}`;
        process.stderr.write(`${clear}${printable(`slimdeer: ${line}`)}\n`);
        if (!EDITOR || error.after) {
          const left = count(files.filter(unmeasured).length, "image");
          problem = error.after ? { after: error.after, left } : { reason: printable(error.message + fix), left };
        }
      }
      if (problem) incomplete(problem);
    }

    // Where a comment hides this problem, a later file can show it. Otherwise the summary fails a run
    // with no visible diagnostic. ESLint gets it there too, or it calls the comment unused and --fix
    // deletes it; oxlint would show it, as it has some comments start at their end.
    function incomplete(data) {
      const hidden = disabled(START) && run.owe(data);
      if (!EDITOR && isESLint(context.sourceCode)) {
        // --fix goes on at once; a later lint in this process (a watch mode) measures again
        unfinished.set(context.filename, data);
        queueMicrotask(() => unfinished.delete(context.filename));
      }
      if (!hidden || isESLint(context.sourceCode)) {
        context.report({
          node: context.sourceCode.ast,
          loc: { start: START, end: START },
          messageId: data.reason ? "failed" : "incomplete",
          data,
        });
      }
      if (!hidden) run.settle();
    }
  },
};

/**
 * What the rule takes of the project at `root`, with its `settings` (settings.slimdeer) and the
 * rule's `exclude` option: what it `depends` on, its `publicDirs`, the exclusions that hold
 * (`exclude`), its path `aliases`, whether Metro serves image variants (`metro`), and `off(file)`,
 * whether an exclusion leaves a file out.
 */
function projectFor(root, settings, excludeOption) {
  const depends = dependencies(root);
  // Gatsby serves static/, and builds into public/: copies of static/ and the images it generates,
  // which the next build overwrites
  const gatsby = depends.has("gatsby");
  const { publicDirs = gatsby ? ["static"] : ["public", "static"] } = settings;
  const exclude = gatsby && !publicDirs.includes("public") ? [...excludeOption, "public"] : excludeOption;
  let real; // the root as the filesystem spells it, read on first use
  const baseAliases = configAliases(root) ?? ALIASES;
  const exact = new Set();
  const subpaths = settings.aliases ? null : packageImports(root, exact);
  return {
    depends,
    publicDirs,
    exclude,
    exact,
    aliases: settings.aliases ?? (subpaths ? { ...subpaths, ...baseAliases } : baseAliases),
    // Metro serves logo@2x.png, logo@3x.png and logo.ios.png for require("./logo.png")
    metro: depends.has("react-native") || depends.has("expo"),
    // An exclusion holds whichever way code reaches the file: as code spells it, or as it is on
    // disk, through a symlinked folder or in another letter case (--flagged rewrites the file itself).
    // For another package's image, the option holds from that package's folder too, as in that package's lint.
    off: (file) => {
      if (exclude.length === 0) return false;
      const path = physical(file);
      return excluded(root, file, exclude) || excluded((real ??= physical(root)), path, exclude) || excluded(projectRoot(dirname(path), real), path, excludeOption);
    },
  };
}

/**
 * Where the lint keeps results for the project at `root`: `dir`, the folder settings.slimdeer.cacheDir
 * (`custom`) names from the root, a folder the team commits, which keeps CI and fresh clones warm, or
 * else `local`, its default one; and `lookup(k, file, original)`, the entry for the cache key `k` of the image
 * at `file`, or null.
 */
function resultsFor(root, custom, cwd) {
  const local = cacheDir(root);
  const dir = custom ? resolve(root, custom) : local;
  // the cache folders of the package an image is in, when it isn't this one (../../assets/logo.png):
  // --check measures an image into its own package's, as a cache folder is from each package
  const homes = (file) => {
    const home = projectRoot(dirname(file), cwd);
    return home === root ? [] : [custom ? resolve(home, custom) : cacheDir(home), cacheDir(home)];
  };
  // slimdeer failing on an image is kept in `local` only: the failure may be this machine's alone
  // (out of memory), and in a committed folder it would stick for the whole team. A known bug of
  // its engine is the same everywhere (known.js), so it is kept as a result is (batch.js).
  const lookup = (k, file, original) => {
    const shared = read(dir, k, { original });
    if (shared) return shared;
    const entry = readFirst(k, { original }, ...(dir === local ? [] : [local]), ...homes(file));
    // measured before cacheDir was set, or in the image's own package: copy it here, as measuring
    // it now would have
    if (entry && (!entry.failed || entry.known)) {
      try {
        write(dir, k, entry);
      } catch {
        // a folder that can't be written: the local result still counts
      }
    }
    return entry;
  };
  return { dir, local, lookup };
}

export default rule;

/**
 * What a batch of `computed` images says of the `declined` ones the quality floor turned down
 * (cache.js floored()), which would otherwise be reported: with a warning, or in the summary's table
 * of images no code names. The --check that names them has the lint's thresholds, `paths` (the
 * project's folder, from a lint run anywhere else), the rule's `exclude`, and the settings' cache
 * folder (`cacheDir`), so it names those images, reading what the lint just measured.
 */
export function floorLine(computed, declined, { paths = [], exclude, minSavedBytes, minSavedPercent, cacheDir } = {}) {
  const one = declined === 1;
  const which = computed === declined ? (one ? "it can't" : "none of them can") : `${declined} of them can't`;
  const check = checkCommand(paths, { exclude, minSavedBytes, minSavedPercent, cacheDir });
  // a folder or pattern only PowerShell takes as typed would need "run in PowerShell", which this
  // sentence can't say: without them, --check still names them, among others it may measure again.
  // The project's folder goes last, only when its own name needs quotes (a ../ chain never does).
  const { text } = [check, checkCommand(paths, { minSavedBytes, minSavedPercent }), checkCommand([], { minSavedBytes, minSavedPercent })].find(({ shell }) => !shell);
  return `${which} be made smaller without a visible difference (${one ? "its" : "their"} best quality is below ${FLOOR}), so ${one ? "it isn't" : "they aren't"} reported; ${text} names ${one ? "it" : "them"}`;
}

/**
 * The commands a warning ends with, for the image at `path` (as typed from where the lint runs) and
 * what measuring it gave, `result`. The shrink is this package's own command (bin/slimdeer.js), at
 * the rule's `target`, so it writes exactly the file the warning promises; named by the package, so
 * npx can't fetch someone else's. Below quality 80 (seeFirst()), `review` is the page to see first,
 * of the same image at the same target, with the rule's thresholds, so the page lists what the warning
 * reports, and `cacheDir`, the folder the lint measured it into (from the image's package, when it
 * isn't that package's local one), so it reads what the lint measured.
 */
export function commands(path, result, { target, minSavedBytes, minSavedPercent, cacheDir } = {}, platform = process.platform) {
  const shrink = shrinkCommand([path], target, platform);
  if (!seeFirst(result)) return { shrink };
  return { shrink, review: reviewCommand([path], { target, minSavedBytes, minSavedPercent, cacheDir }, platform) };
}

/**
 * The end of a warning below quality 80, from commands(): the review, then the shrink, on one line, or
 * with `lines`, each command on a line of its own with nothing after it, as a line copied whole must
 * run (cmd.exe would pass a trailing ";" on to the command). oxlint's format for coding agents puts
 * those lines back on one, a space for each line break.
 */
export function reviewSteps({ review, shrink }, lines = false) {
  const see = `Lossy, so see it first${review.shell}:`;
  const then = `to shrink it, run${shrink.shell}:`;
  if (lines) return `${see}\n${printable(review.text)}\nThen, ${then}\n${printable(shrink.text)}`;
  return `${see} ${printable(review.text)}; then, ${then} ${printable(shrink.text)}`;
}

/** A message with its {{placeholders}} filled from `data`, as the linter fills them. */
function fill(template, data) {
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (placeholder, key) => (key in data ? String(data[key]) : placeholder));
}
