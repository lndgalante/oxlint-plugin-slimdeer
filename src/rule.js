// slimdeer/compressible-image: on each string in the code that names a local PNG or JPEG (imports,
// require, new URL, JSX src and srcSet, CSS url() in styles, plain strings), says how much smaller
// slimdeer would make it. oxlint never lints image files themselves, so the reference is where the
// warning goes.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isatty } from "node:tty";
import { cacheDir, FLOOR, fileKey, read, readFirst, reportable, write } from "./cache.js";
import { neverLine, notice, OLD_RULE, oldCacheLines, oldCommentLines, pluginSettings } from "./compat.js";
import { knownFailure, knownLine } from "./known.js";
import { excluded, physical, projectImages, projectRoot } from "./scan.js";
import { columns, flag, format, keep, measured, name, owe, owing, requireTarget, seen, settle, share, summarize, watch } from "./summary.js";
import { configAliases } from "./tsconfig.js";
import { fillInBackground, fillSync } from "./sync.js";
import { checkCommand, count, looks, pathFrom, printable, reviewCommand, seeFirst, shrinkCommand, size, smaller } from "./text.js";

const RULE = "slimdeer/compressible-image";
const IMAGE = /\.(png|apng|jpe?g)$/i;
// ESLint's --no-inline-config ignores disable comments, so they turn nothing off
const NO_INLINE_CONFIG = process.argv.includes("--no-inline-config");
const REMOTE = /^[a-z][a-z0-9+.-]*:|^\/\//i;
// a comment that turns rules off or on again: its kind, then its rules, if any, and its reason
const DIRECTIVE = /^\s*(?:oxlint|eslint)-(disable-next-line|disable-line|disable|enable)\b(.*)$/s;
const START = { line: 1, column: 0 };
const DEFAULTS = { minSavedBytes: 4096, minSavedPercent: 10, target: "auto", measure: "auto", scan: "project", exclude: [] };
// when neither the settings nor the project's tsconfig/jsconfig define aliases
const ALIASES = { "@/": "src/", "~/": "src/" };
// a CSS url() argument, quoted or not: background: url("/bg.png") center / cover
const URL_ARGUMENT = /\burl\(\s*(?:"([^"]*)"|'([^']*)'|([^\s"'()]+))\s*\)/gi;
// an HTML srcSet descriptor: a width ("400w") or pixel density ("1.5x")
const DESCRIPTOR = /^(?:\d+w|(?:\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?x)$/i;
// the modules whose components render an image through a framework's optimizer
const NEXT_IMAGE = new Set(["next/image", "next/legacy/image", "next/future/image"]);
const NEXT_CONFIGS = ["next.config.js", "next.config.mjs", "next.config.cjs", "next.config.ts", "next.config.mts"];
const ASTRO_ASSETS = "astro:assets";
const ASTRO_COMPONENTS = new Set(["Image", "Picture"]);
const ASTRO_CONFIGS = ["astro.config.mjs", "astro.config.js", "astro.config.ts", "astro.config.mts", "astro.config.cjs"];
const NUXT_IMAGE_MODULES = new Set(["@nuxt/image", "#components"]);
const NUXT_COMPONENTS = new Set(["NuxtImg", "NuxtPicture"]);
// a warning's {{note}}, between its quality and its command, so it starts with the space between them
const reencodedNote = (framework) => ` Here ${framework} re-encodes it for visitors, so shrinking it saves repository and build size.`;

// Editors lint on every keystroke, so there the rule measures in the background and reports on a
// later lint. Everywhere else it waits: a one-off run (the oxlint or eslint command, or a tool calling
// ESLint's Node API, like Nx or xo) would exit before a background batch finished. Neither linter
// has an API for this: it's how oxlint's language server (--lsp), ESLint's (the one VS Code, Zed
// and Neovim use, an Electron child in VS Code) and the eslint_d daemon that editors call start.
const EDITOR = editor(process.argv, process.env);
// A lint whose command line names no format may print oxlint's default output, which wraps a problem's
// text wider than this, its lead ("  ⚠ slimdeer(compressible-image): ") included, after any space,
// hyphen or slash: its 400 columns less 2 (as measured in oxlint 1.90 and 1.93). A command it wraps
// can't be pasted whole. ESLint's own command never wraps one.
const WRAP = 398;
const MAY_WRAP = !EDITOR && !eslintCommand(process.argv) && [undefined, "default"].includes(format());

// Per process (the language server's lasts the whole editor session):
const scanned = new Set(); // project scans already measured or queued, keyed by scope and settings
const failed = new Set(); // outside editors: roots whose batch failed, not tried again this run
const told = new Set(); // outside editors: images already named on stderr
// outside editors: `${image}\0${target}` -> the linted file that got the image's full warning; other
// files get a short one. A file linted again (eslint --fix passes, watch modes) keeps its full one.
const warned = new Map();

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
      incomplete: "slimdeer stopped measuring after {{after}} with {{left}} not measured yet, so this lint is incomplete. Run it again to carry on; in CI, keep the cache between runs (settings.slimdeer.cacheDir).",
    },
    schema: [
      {
        type: "object",
        properties: {
          minSavedBytes: { type: "integer", minimum: 0 },
          minSavedPercent: { type: "number", minimum: 0, maximum: 100 },
          target: { anyOf: [{ const: "auto" }, { type: "number", minimum: 0, maximum: 100 }] },
          measure: { enum: ["auto", "always", "never"] },
          scan: { enum: ["project", "referenced"] },
          exclude: { type: "array", items: { type: "string", minLength: 1 } },
        },
        additionalProperties: false,
      },
    ],
    // Lighthouse flags an image from 4 KiB of savings; 10% keeps already-tight files quiet. Also read
    // in create(), as ESLint before 9.15 ignores defaultOptions.
    defaultOptions: [DEFAULTS],
  },

  create(context) {
    const { minSavedBytes, minSavedPercent, target: option, measure, scan, exclude: excludeOption } = { ...DEFAULTS, ...context.options[0] };
    const target = option === "auto" ? undefined : option;
    const settings = pluginSettings(context.settings, { id: context.id ?? RULE, quiet: EDITOR });
    const from = resolve(context.cwd, context.physicalFilename ?? context.filename);
    // public dirs, aliases and the cache belong to the package, wherever the linter was started
    const root = projectRoot(dirname(from), context.cwd);
    const depends = dependencies(root);
    // Gatsby serves static/, and builds into public/: copies of static/ and the images it generates,
    // which the next build overwrites
    const gatsby = depends.has("gatsby");
    const { publicDirs = gatsby ? ["static"] : ["public", "static"] } = settings;
    const exclude = gatsby && !publicDirs.includes("public") ? [...excludeOption, "public"] : excludeOption;
    const aliases = settings.aliases ?? configAliases(root) ?? ALIASES;
    // the file's own folder and those above it, up to the root: an app's public dir comes first in
    // a workspace whose one package.json serves many apps (Nx)
    const folders = between(dirname(from), root);
    let served; // the public dirs on disk, from the file's folder up to the root's, read on first use
    const servedDirs = () => (served ??= [...folders, root].flatMap((folder) => publicDirs.map((name) => join(folder, name))).filter(isDirectory));
    // Metro serves logo@2x.png, logo@3x.png and logo.ios.png for require("./logo.png")
    const variants = depends.has("react-native") || depends.has("expo") ? metroVariants : null;
    const where = { from, root, servedDirs, aliases, variants };
    // a folder the team commits (settings.slimdeer.cacheDir) keeps CI and fresh clones warm
    const local = cacheDir(root);
    const dir = settings.cacheDir ? resolve(root, settings.cacheDir) : local;
    // the cache folders of the package an image is in, when it isn't this one (../../assets/logo.png):
    // --check measures an image into its own package's, as a cache folder is from each package
    const homes = (file) => {
      const home = projectRoot(dirname(file), context.cwd);
      return home === root ? [] : [settings.cacheDir ? resolve(home, settings.cacheDir) : cacheDir(home), cacheDir(home)];
    };
    // slimdeer failing on an image is kept in `local` only: the failure may be this machine's alone
    // (out of memory), and in a committed folder it would stick for the whole team. A known bug of
    // its engine is the same everywhere (known.js), so it is kept as a result is (batch.js).
    const lookup = (k, file) => {
      const shared = read(dir, k);
      if (shared) return shared;
      const entry = readFirst(k, ...(dir === local ? [] : [local]), ...homes(file));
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
    // as written, or else as a browser reads it ("/my%20photo.png"); [] if it names no file
    const find = (path) => {
      const files = locate(path, where);
      return files.length || !path.includes("%") ? files : locate(decoded(path), where);
    };
    let realRoot; // the root as the filesystem spells it, read on first use
    // An exclusion holds whichever way code reaches the file: as code spells it, or as it is on
    // disk, through a symlinked folder or in another letter case (--flagged rewrites the file itself).
    const off = (file) => excluded(root, file, exclude) || (exclude.length > 0 && excluded((realRoot ??= physical(root)), physical(file), exclude));
    // a path as the person running the linter would type it
    const shown = (file) => pathFrom(context.cwd, file);
    // What a --check the rule prints names, to look where the lint does: the project's folder, or the
    // `homes` of the images it names, from a lint run anywhere else (oxlint in src/, a folder beside
    // it, a monorepo's root, where a bare --check would walk every package). Both ends as the
    // filesystem spells them, or a file named through a link (macOS's /var) gives a long ../ chain.
    const projectPaths = (homes = [root]) => {
      const paths = [...new Set(homes.map((home) => pathFrom(physical(context.cwd), physical(home)) || "."))];
      return paths.length === 1 && paths[0] === "." ? [] : paths;
    };
    const wait = measure === "always" || (measure === "auto" && !EDITOR);
    const found = [];
    const nextImages = new Map(); // local name -> identifier importing next/image's default export
    const astroImages = new Map(); // local name -> identifier importing Image/Picture from astro:assets
    const nuxtImages = new Map(); // local name -> identifier importing NuxtImg/NuxtPicture
    const hasNuxtImage = depends.has("@nuxt/image");

    const reported = new Set(); // images warned about in this file: once each, at their first mention
    let disabled; // whether a comment turns this rule off at a source position, read on first use
    let kept; // whether a comment there says to keep the image, even where the linter ignores it
    if (!EDITOR) watch(root, { minSavedBytes, minSavedPercent, target, dir, scan, exclude, publicDirs }, from);

    function check(node, text, extract = imagesIn) {
      for (const { file, part, offset } of extract(text, find)) {
        if (off(file)) continue;
        const image = fileKey(file, target);
        const loc = part && within(node, part, text, offset);
        if (!EDITOR) {
          name(file);
          disabled ??= disabledAt(context.sourceCode, context.id ?? RULE);
          if (!disabled(loc?.start ?? node.loc.start)) requireTarget(file, target);
        }
        // a file smaller than minSavedBytes can't save that much: not worth measuring
        if (image && image.size >= minSavedBytes) found.push({ node, file, k: image.key, frames: image.frames, loc });
      }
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
      if (!reportable(result, { minSavedBytes, minSavedPercent })) return;
      // one image, however this file and others spell it (logo.png for Logo.png)
      const path = physical(file);
      if (reported.has(path)) return;
      // The linter hides a warning a comment turns off by itself, but the image mustn't count as
      // flagged either, or --flagged would rewrite an image someone chose to keep. ESLint's
      // --no-inline-config shows that warning, but the comment still says to keep the image. So does
      // a comment with the rule's old name, though the linter no longer knows it (compat.js): read
      // apart from the rule's own, as the linter doesn't take an old name's -enable as ending a -disable.
      disabled ??= disabledAt(context.sourceCode, context.id ?? RULE);
      if (!kept) {
        const own = NO_INLINE_CONFIG ? disabledAt(context.sourceCode, context.id ?? RULE, false) : disabled;
        const old = disabledAt(context.sourceCode, context.id ?? RULE, false, [OLD_RULE]);
        kept = (at) => own(at) || old(at);
      }
      const at = loc?.start ?? node.loc.start;
      const suppressed = disabled(at);
      // The linter needs the report even when disabled, to recognize a used directive.
      if (!suppressed) reported.add(path);
      // with the key of the bytes measured (--flagged leaves alone other bytes there since), and the
      // folder it was measured into, unless it's the one --review --flagged reads by default, the
      // image's own package's local one: the settings name another, or the image is another package's
      const home = projectRoot(dirname(file), context.cwd);
      const measuredIn = dir === cacheDir(home) ? undefined : dir;
      if (!EDITOR && !kept(at)) flag(file, from, { original: result.original, compressed: result.compressed, outcome: result.outcome, score: result.score, target, key: k, cacheDir: measuredIn });
      // one a comment keeps: the run can't end saying no image saves enough for a warning (summary.js)
      else if (!EDITOR) keep();
      // the review reads a --cache-dir from the image's own package: the settings' folder as typed, or
      // for another package's image, the way from there to the folder this lint measured it into
      const reviewCache = measuredIn && (home === root ? settings.cacheDir : pathFrom(home, measuredIn));
      const { shrink, review } = commands(shown(file), result, { target, minSavedBytes, minSavedPercent, cacheDir: reviewCache });
      const id = `${path}\0${target}`;
      if (!EDITOR && !suppressed && !warned.has(id)) warned.set(id, from);
      const repeat = !EDITOR && warned.has(id) && warned.get(id) !== from;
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
        const lead = `  ! ${(context.id ?? RULE).replace("/", "(")}): `;
        if (MAY_WRAP && columns(lead + fill(rule.meta.messages[messageId], data)) > WRAP) data.steps = reviewSteps({ review, shrink }, true);
      }
      context.report({ node, loc: loc ?? undefined, messageId, data });
    }

    /**
     * Map of physical image paths -> framework optimizer name ("next/image", "astro:assets", or
     * "@nuxt/image") when every mention of that image in this file goes through that optimizer and
     * the nearest framework config doesn't turn optimization off.
     */
    function reencodedImages() {
      const every = new Map();
      for (const { node, file, frames } of found) {
        const path = physical(file);
        // Optimizers pass animated PNGs through unchanged.
        const framework = frames === 1 ? renderedFramework(node) : null;
        if (!every.has(path)) every.set(path, framework);
        else if (every.get(path) !== framework) every.set(path, null);
      }
      const nextOff = [...every.values()].includes("next/image") && configMentions([...folders, root], NEXT_CONFIGS, /\b(?:unoptimized|loaderFile)\b/);
      const astroOff = [...every.values()].includes("astro:assets") && configMentions([...folders, root], ASTRO_CONFIGS, /\bpassthroughImageService\b/);
      const result = new Map();
      for (const [path, framework] of every) {
        if (!framework) continue;
        if (framework === "next/image" && nextOff) continue;
        if (framework === "astro:assets" && astroOff) continue;
        result.set(path, framework);
      }
      return result;
    }

    /** Which framework optimizer renders every use of `node` (a literal or its import), or null. */
    function renderedFramework(node) {
      if (node.parent?.type !== "ImportDeclaration") return elementFramework(node);
      const uses = context.sourceCode.getDeclaredVariables(node.parent).flatMap((variable) => variable.references);
      if (uses.length === 0) return null;
      const first = elementFramework(uses[0].identifier);
      return first && uses.every((use) => elementFramework(use.identifier) === first) ? first : null;
    }

    /** Which framework optimizer component owns `node` as its whole `src` prop, or null. */
    function elementFramework(node) {
      const attribute = node.parent?.type === "JSXExpressionContainer" ? node.parent.parent : node.parent;
      if (attribute?.type !== "JSXAttribute" || attribute.name.name !== "src") return null;
      const element = attribute.parent;
      if (nextImages.size && boundComponent(element.name, nextImages)) {
        // unoptimized serves the file as it is, and so may a loader of its own or spread props
        return element.attributes.every((other) => other.type === "JSXAttribute" && other.name.name !== "loader" && (other.name.name !== "unoptimized" || isFalse(other.value))) ? "next/image" : null;
      }
      if (astroImages.size && boundComponent(element.name, astroImages)) {
        return element.attributes.every((other) => other.type === "JSXAttribute") ? "astro:assets" : null;
      }
      if ((nuxtImages.size && boundComponent(element.name, nuxtImages)) || (hasNuxtImage && unshadowedComponent(element.name, NUXT_COMPONENTS))) {
        return element.attributes.every((other) => other.type === "JSXAttribute" && !(other.name.name === "provider" && isString(other.value, "none"))) ? "@nuxt/image" : null;
      }
      return null;
    }

    function boundComponent(tag, imports) {
      if (tag.type !== "JSXIdentifier" || !imports.has(tag.name) || /^[a-z]/.test(tag.name)) return false;
      for (let scope = context.sourceCode.getScope(tag); scope; scope = scope.upper) {
        const binding = scope.set.get(tag.name);
        if (binding && binding.isValueVariable !== false) return binding.identifiers.includes(imports.get(tag.name));
      }
      return false;
    }

    function unshadowedComponent(tag, names) {
      if (tag.type !== "JSXIdentifier" || !names.has(tag.name)) return false;
      for (let scope = context.sourceCode.getScope(tag); scope; scope = scope.upper) {
        const binding = scope.set.get(tag.name);
        if (binding && binding.isValueVariable !== false) return false;
      }
      return true;
    }

    // When the lint waits for measuring, says once per image what the warnings can't: why one is
    // missing. A known bug of the engine is said plainly, with the rule's option that leaves it out,
    // once a run however many lint threads name the image (compat.js notice()), and fails nothing,
    // as no failure does; with measure "never" too, outside editors, as it is that image's result.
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

    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateLiteral(node) {
        // a tagged template with an escape JS doesn't read, like CSS's "\201C", has no cooked text
        const text = (quasi) => quasi.value.cooked ?? quasi.value.raw;
        if (node.expressions.length === 0) check(node, text(node.quasis[0]));
        // A path that runs into an expression ("/img/" then a name) is built at runtime, but a CSS
        // url() that closes before one names a whole file: styled.div`background: url("/bg.png"); color: ${c};`
        else for (const quasi of node.quasis) check(quasi, text(quasi), urlsIn);
      },
      ImportDeclaration(node) {
        if (node.importKind === "type") return;
        const source = node.source.value;
        if (NEXT_IMAGE.has(source)) {
          for (const specifier of node.specifiers) {
            const imported = specifier.imported?.name ?? specifier.imported?.value;
            if (specifier.importKind !== "type" && (specifier.type === "ImportDefaultSpecifier" || imported === "default")) nextImages.set(specifier.local.name, specifier.local);
          }
        } else if (source === ASTRO_ASSETS) {
          for (const specifier of node.specifiers) {
            const imported = specifier.imported?.name ?? specifier.imported?.value;
            if (specifier.importKind !== "type" && specifier.type === "ImportSpecifier" && ASTRO_COMPONENTS.has(imported)) astroImages.set(specifier.local.name, specifier.local);
          }
        } else if (NUXT_IMAGE_MODULES.has(source)) {
          for (const specifier of node.specifiers) {
            const imported = specifier.imported?.name ?? specifier.imported?.value;
            if (specifier.importKind !== "type" && specifier.type === "ImportSpecifier" && NUXT_COMPONENTS.has(imported)) nuxtImages.set(specifier.local.name, specifier.local);
          }
        }
      },
      // In project mode, the first file also measures unnamed images in the same parallel batch.
      // Later files find theirs cached, and the summary can list images only CSS or HTML uses.
      "Program:exit"() {
        // a disable comment with the rule's old name, which the linter no longer knows (compat.js),
        // unless the line it covers is off anyway: the comment names the rule both ways, or a bare -disable
        if (!EDITOR && (context.id ?? RULE) !== OLD_RULE && context.sourceCode.text.includes(OLD_RULE)) {
          disabled ??= disabledAt(context.sourceCode, context.id ?? RULE);
          const covered = ({ kind, comment }) => (kind === "disable-next-line" ? { line: comment.loc.end.line + 1, column: 0 } : comment.loc.start);
          const old = directives(context.sourceCode).filter((directive) => directive.kind !== "enable" && directive.rules.includes(OLD_RULE) && !disabled(covered(directive)));
          oldCommentLines(from, old.map(({ comment }) => ({ line: comment.loc.start.line })), context.cwd);
        }
        // the problem of a run that ran out of time, which the file that measured turned off (measureNow)
        const owed = EDITOR ? null : owing();
        if (owed) {
          disabled ??= disabledAt(context.sourceCode, context.id ?? RULE);
          if (!disabled(START)) incomplete(owed);
        }
        const group = JSON.stringify([root, dir, target, minSavedBytes, scan, exclude]);
        const first = scan === "project" && measure !== "never" && !scanned.has(group);
        if (found.length === 0 && !first) {
          if (!EDITOR) share();
          return;
        }
        if (first) scanned.add(group);
        // what the engine has yet to measure: the command's own output (marked) needs none, and gets no entry,
        // so the editor and the command line leave the same files in a cache folder someone commits
        const unmeasured = (file) => {
          const image = fileKey(file, target);
          return image && !image.marked && !lookup(image.key, file);
        };
        // with measure "never" only --check fills the cache: an empty one would report nothing, without a word
        const named = new Set(found.map(({ file }) => file));
        const missing = measure === "never" && !EDITOR ? [...named].filter(unmeasured) : [];
        if (missing.length) {
          // --check measures an image into its own package's folder, where lookup() finds it (homes())
          const paths = projectPaths(missing.map((file) => projectRoot(dirname(file), context.cwd)));
          const command = checkCommand(paths, { target, exclude: excludeOption, minSavedBytes, minSavedPercent, cacheDir: settings.cacheDir });
          neverLine(command, settings.cacheDir ?? pathFrom(root, local));
        }
        // the walk takes a linked image file by the link's own path: an exclusion holds for where it leads too
        const candidates = first ? new Set([...named, ...projectImages(root, minSavedBytes, exclude).filter((file) => !off(file))]) : named;
        const files = measure === "never" ? [] : distinct([...candidates].filter(unmeasured));
        if (files.length) {
          if (!wait) {
            // this file's own images first, in a batch of their own, so its warnings don't wait for
            // the whole project's (a batch measures the smallest image first, then the largest files)
            const own = files.filter((file) => named.has(file));
            if (own.length && own.length < files.length) fillInBackground({ dir, failures: local, target, files: own });
            fillInBackground({ dir, failures: local, target, files });
          } else if (!failed.has(root)) measureNow(files, unmeasured);
        }
        const reencoded = nextImages.size || astroImages.size || nuxtImages.size || hasNuxtImage ? reencodedImages() : new Map();
        const results = new Map();
        for (const ref of found) {
          // Identical bytes can live in packages with different cache folders.
          const id = `${ref.file}\0${ref.k}`;
          const result = results.get(id) ?? lookup(ref.k, ref.file);
          if (result) results.set(id, result);
          tell(ref.file, result);
          if (!EDITOR) seen(ref.file, result, target, { minSavedBytes, minSavedPercent });
          const framework = reencoded.size ? reencoded.get(physical(ref.file)) : undefined;
          report(ref, result, framework ? reencodedNote(framework) : "");
        }
        if (!EDITOR) share();
      },
    };

    /**
     * Measures `files` (none cached yet) while the lint waits. The batch says what the wait is for
     * (fill-worker.js); `unmeasured` tells what's left if it runs out of time.
     */
    function measureNow(files, unmeasured) {
      // on a terminal the batch's line is a count it rewrites, cleared after. Asked of the file
      // descriptor, as the batch does: in ESLint's --concurrency threads, process.stderr isn't a TTY.
      const clear = isatty(2) ? "\r\x1b[K" : "";
      // an old cache folder beside the one the results go into (compat.js), named before the batch's own line
      if (!EDITOR) oldCacheLines([dir], context.cwd);
      try {
        // measure: "always" waits in an editor too: a core stays free for the editor, as in its background batches (sync.js)
        const { computed, declined, ms } = fillSync({ dir, failures: local, target, files, progress: true, minSavedBytes, minSavedPercent, spare: EDITOR ? 1 : 0 });
        if (!EDITOR) measured({ computed, declined, files });
        if (clear) process.stderr.write(clear);
        if (computed) process.stderr.write(`slimdeer: measured ${count(computed, "image")} in ${(ms / 1000).toFixed(1)} s; later runs read the cache\n`);
        // without a word, an image the floor turns down would just be missing: said once, as it's measured
        if (declined) {
          // the --check it gives looks where this batch did (projectPaths()), and without the images the rule leaves out
          const options = { paths: projectPaths(), exclude: excludeOption, minSavedBytes, minSavedPercent, cacheDir: dir === local ? undefined : settings.cacheDir };
          process.stderr.write(`${printable(`slimdeer: ${floorLine(computed, declined, options)}`)}\n`);
        }
      } catch (error) {
        // the images stay unmeasured (and unreported) rather than failing the lint, and the rest
        // of this run doesn't try again
        failed.add(root);
        if (!EDITOR) measured({ stopped: true });
        // in --check's words, and what they mean here: no warning. No count: the images of the files
        // linted after this one, which aren't measured either, aren't known yet. For a folder it may
        // not write, which the error names, the way out is to let it write there: another cacheDir
        // wouldn't do, as the batch writes its failures into the local folder whatever cacheDir says
        const fix = error.code === "EACCES" || error.code === "EPERM" ? "; let this lint write there" : "";
        const line = error.after ? error.message : `measuring failed, so the images not in the cache yet weren't checked: ${error.message}${fix}`;
        process.stderr.write(`${clear}${printable(`slimdeer: ${line}`)}\n`);
        // but a first run that ran out of time is reported, at the rule's severity, so "error" and
        // --deny-warnings don't pass a lint that checked only part of the images
        if (error.after) {
          const data = { after: error.after, left: count(files.filter(unmeasured).length, "image") };
          // ESLint drops a problem where a comment turns the rule off: the next file in this thread
          // that doesn't reports it, or else, if no thread reported one, the summary fails the lint
          disabled ??= disabledAt(context.sourceCode, context.id ?? RULE);
          if (!EDITOR && disabled(START)) owe(data);
          else incomplete(data);
        }
      }
    }

    function incomplete(data) {
      context.report({
        node: context.sourceCode.ast,
        loc: { start: START, end: START },
        messageId: "incomplete",
        data,
      });
      if (!EDITOR) settle();
    }
  },
};

export default rule;

// A run's last word, outside editors: what all the warnings add up to (summary.js).
if (!EDITOR) process.once("exit", () => summarize());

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

/**
 * Whether an editor started this linter, from the process's arguments and environment. Only the
 * script's path inside the package that ships it (after the last node_modules) counts, or else its
 * file name: a project at ~/code/yaml-language-server, or CI's checkout of it, still lints as a
 * command. JetBrains IDEs run ESLint in their js-language-service.js.
 */
export function editor(argv, env) {
  const script = (argv[1] ?? "").split(/[\\/]node_modules[\\/]/);
  const path = script.length > 1 ? script.at(-1) : script[0].split(/[\\/]/).at(-1);
  return argv.includes("--lsp") || /eslintServer|language-?serv(?:er|ice)|eslint_d/i.test(path) || env.ELECTRON_RUN_AS_NODE === "1";
}

/**
 * Whether ESLint's own command runs this lint: its script (eslint/bin/eslint.js), or the link to it in
 * node_modules/.bin; or one of its --concurrency threads, whose process.argv names their own script
 * (eslint/lib/eslint/worker.js), and which see no -f either.
 */
export function eslintCommand(argv) {
  return /(?:^|[\\/])(?:eslint[\\/]bin[\\/]eslint\.js|\.bin[\\/]eslint|eslint[\\/]lib[\\/]eslint[\\/]worker\.js)$/i.test(argv[1] ?? "");
}

/**
 * The image files a string in the code names, as [{ file, part }]: the string itself (part null),
 * else a srcSet's candidates, else a style's url()s, each with the text that names it. `find` gives
 * the files a path names (more than one for Metro's variants).
 */
function imagesIn(text, find) {
  const trimmed = text.trim();
  const whole = strip(trimmed);
  // A whole path first, as file names can hold spaces and commas ("Screenshot … at 10.12.33.png"),
  // with its query or hash; but a srcSet whose first candidate has one goes on after it.
  const files = usable(whole) && !/[\s,]/.test(trimmed.slice(whole.length)) ? find(whole) : [];
  if (files.length) return files.map((file) => ({ file, part: null }));
  const candidates = srcSet(text).flatMap(({ part, offset }) => filesOf(part, find, offset));
  return candidates.length ? candidates : urlsIn(text, find);
}

/** A srcSet URL runs to the next ASCII whitespace. Commas inside it belong to the URL. */
function srcSet(text) {
  const parts = [];
  const urls = /[^,\t\n\f\r ][^\t\n\f\r ]*/g;
  for (let match; (match = urls.exec(text));) {
    let endURL = urls.lastIndex;
    while (text[endURL - 1] === ",") endURL--;
    const part = text.slice(match.index, endURL);
    parts.push({ part, offset: match.index });
    if (endURL < urls.lastIndex) continue;
    const comma = text.indexOf(",", urls.lastIndex);
    const end = comma < 0 ? text.length : comma;
    const descriptor = text.slice(urls.lastIndex, end).trim();
    if (descriptor && !DESCRIPTOR.test(descriptor)) return [];
    urls.lastIndex = end;
  }
  return parts;
}

/** The image files the CSS url()s in a text name, as imagesIn() gives them: background: url("/bg.png"). */
function urlsIn(text, find) {
  return [...text.matchAll(URL_ARGUMENT)]
    .map((match) => match[1] ?? match[2] ?? match[3])
    .flatMap((part) => filesOf(part, find));
}

/** The image files one `part` of a text names, as imagesIn() gives them; none if it can't name a local image. */
function filesOf(part, find, offset) {
  const path = strip(part);
  return usable(path) ? find(path).map((file) => ({ file, part, offset })) : [];
}

/** A path without its query or hash; a leading # is a subpath import ("#assets/x.png"), not a hash. */
function strip(path) {
  return path.replace(/(?!^)[?#].*$/, "");
}

/** Whether a path may name a local image: a PNG or JPEG name, with no scheme. */
function usable(path) {
  return IMAGE.test(path) && !REMOTE.test(path);
}

/**
 * Whether a comment turns this rule off at a source position: `oxlint-` or `eslint-disable-next-line` above it,
 * `-disable-line` on it, or a `-disable` block around it, for this rule (`id`, as the config names
 * the plugin, or any name in `also`) or for all rules. Nowhere when the linter `ignores` such comments.
 */
function disabledAt(source, id, ignores = NO_INLINE_CONFIG, also = []) {
  if (ignores) return () => false;
  const names = [id, RULE, ...also];
  const lines = new Set();
  const blocks = [];
  let open = null;
  for (const { kind, rules, comment } of directives(source)) {
    if (rules.length && !rules.some((rule) => names.includes(rule))) continue;
    if (kind === "disable-next-line") lines.add(comment.loc.end.line + 1);
    else if (kind === "disable-line") lines.add(comment.loc.start.line);
    else if (kind === "disable") open ??= comment.loc.start;
    else if (open !== null) {
      blocks.push([open, comment.loc.start]);
      open = null;
    }
  }
  if (open !== null) blocks.push([open, null]);
  const compare = (a, b) => a.line - b.line || a.column - b.column;
  return (at) => lines.has(at.line) || blocks.some(([from, to]) => compare(from, at) <= 0 && (!to || compare(at, to) < 0));
}

/** The comments in a file that turn rules off or on again, as { kind, rules, comment }: `rules` empty for all of them. */
function directives(source) {
  return source.getAllComments().flatMap((comment) => {
    const directive = DIRECTIVE.exec(comment.value);
    if (!directive) return [];
    const [, kind, rest] = directive;
    return [{ kind, rules: rest.split("--")[0].split(",").map((rule) => rule.trim()).filter(Boolean), comment }];
  });
}

/**
 * The files a path in `from` names, or []: relative to the file; or "/x" in a public dir, the file's
 * own and those above it first (`servedDirs()`), then in the root itself; or through an alias. With
 * `variants`, a file comes with its variants on disk, and names them even when it doesn't exist itself.
 */
function locate(path, { from, root, servedDirs, aliases, variants }) {
  const tries = [];
  if (path.startsWith("./") || path.startsWith("../")) tries.push(resolve(dirname(from), path));
  else if (path.startsWith("/")) tries.push(...servedDirs().map((dir) => join(dir, path)), join(root, path));
  else {
    const prefix = Object.keys(aliases).filter((prefix) => path.startsWith(prefix)).sort((a, b) => b.length - a.length)[0];
    if (prefix !== undefined) {
      for (const target of [].concat(aliases[prefix])) tries.push(join(root, target, path.slice(prefix.length)));
    }
  }
  for (const file of tries) {
    const files = (variants ? [file, ...variants(file)] : [file]).filter(isFile);
    if (files.length) return files;
  }
  return [];
}

/** The folders from `dir` up to `root`, nearest first, without `root`; none if `dir` isn't inside it. */
function between(dir, root) {
  const folders = [];
  for (let at = dir; at !== root; at = dirname(at)) {
    // the filesystem's root: a file linted from outside the project
    if (dirname(at) === at) return [];
    folders.push(at);
  }
  return folders;
}

/**
 * The files Metro, React Native's bundler, serves for an image besides the file itself, by scale and
 * platform: logo@2x.png, logo@3x.png, logo.ios.png, logo@2x.android.png for logo.png.
 */
function metroVariants(file) {
  const name = basename(file);
  return (metroGroups(dirname(file)).get(name) ?? []).filter((entry) => entry !== name).map((entry) => join(dirname(file), entry));
}

// a file name as Metro reads it: the name code requires, then a scale and a platform before its extension
const METRO_NAME = /^(.+?)(?:@\d+(?:\.\d+)?x)?(?:\.(?:ios|android|native|web))?(\.[^.]+)$/;
const listings = new Map(); // folder -> { mtimeMs, groups }

/**
 * A folder's files by the name code requires them by (logo.png for logo@2x.ios.png), sorted: read
 * once, and again when the folder changes, as an app names hundreds of images in one folder.
 */
function metroGroups(dir) {
  const mtimeMs = mtimeOf(dir);
  const memo = listings.get(dir);
  if (memo && memo.mtimeMs === mtimeMs) return memo.groups;
  const groups = new Map();
  let entries = [];
  try {
    entries = readdirSync(dir).sort();
  } catch {
    // no such folder: no variants
  }
  for (const entry of entries) {
    const match = METRO_NAME.exec(entry);
    if (!match) continue;
    const group = groups.get(match[1] + match[2]) ?? [];
    group.push(entry);
    groups.set(match[1] + match[2], group);
  }
  listings.set(dir, { mtimeMs, groups });
  return groups;
}

const reads = new Map(); // project file -> { mtimeMs, value }

/** What `parse` makes of a project file's text (null if there's none), read again when it changes: an editor runs for hours. */
function readProject(path, parse) {
  const mtimeMs = mtimeOf(path);
  const memo = reads.get(path);
  if (memo && memo.mtimeMs === mtimeMs) return memo.value;
  let text = null;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    // none, or unreadable: as if there were none
  }
  const value = parse(text);
  reads.set(path, { mtimeMs, value });
  return value;
}

/** The names the project's package.json depends on, in dependencies or devDependencies. */
function dependencies(root) {
  return readProject(join(root, "package.json"), (text) => {
    try {
      const manifest = JSON.parse(text);
      return new Set([...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]);
    } catch {
      // the linter's folder stands in for a project without one, or it isn't JSON
      return new Set();
    }
  });
}

/** Whether the nearest framework config in `folders` (nearest first) matches `pattern`. */
function configMentions(folders, names, pattern) {
  for (const dir of folders) {
    for (const name of names) {
      const mentions = readProject(join(dir, name), (text) => (text === null ? null : pattern.test(text)));
      if (mentions !== null) return mentions;
    }
  }
  return false;
}

/** Whether a JSX attribute's value is the literal false: unoptimized={false}. */
function isFalse(value) {
  return value?.type === "JSXExpressionContainer" && value.expression.type === "Literal" && value.expression.value === false;
}

/** Whether a JSX attribute's value is the string literal `expected` (provider="none" or provider={"none"}). */
function isString(value, expected) {
  const literal = value?.type === "JSXExpressionContainer" ? value.expression : value;
  return literal?.type === "Literal" && literal.value === expected;
}

function mtimeOf(path) {
  try {
    return statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? -1;
  } catch {
    return -1;
  }
}

/** `path` with its %-escapes decoded, as a browser or server reads a URL; as it is if one is malformed. */
function decoded(path) {
  try {
    // keep encoded path separators (%2F, %5C) from turning into folders
    return path.replace(/(?:%(?!2f|5c)[0-9a-f]{2})+/gi, decodeURIComponent);
  } catch {
    return path;
  }
}

/** `files` with each file once, where code spells it in another case or Unicode form than the disk (macOS, Windows). */
function distinct(files) {
  const paths = new Set();
  return files.filter((file) => {
    const path = physical(file);
    if (paths.has(path)) return false;
    paths.add(path);
    return true;
  });
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDirectory(path) {
  try {
    // no exception for a folder that isn't there, as most files have no public dir beside them
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;
  } catch {
    return false;
  }
}
