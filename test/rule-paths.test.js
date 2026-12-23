// The rule under oxlint, end to end: how it finds the images code names, as paths, srcSets, public dirs and aliases.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { imagesIn } from "../src/references.js";
import { board, eslint, names, oxlint, project } from "./helpers.js";

test("paths with spaces are found and quoted for the platform's shell", () => {
  const dir = project({ files: { "src/App.jsx": 'import shot from "./assets/My Shot, final.png";\n' }, images: ["src/assets/crystal-ball.png"] });
  cpSync(join(dir, "src/assets/crystal-ball.png"), join(dir, "src/assets/My Shot, final.png"));
  const [found] = oxlint(dir).found;
  if (process.platform === "win32") {
    assert.match(found.message, /Run in PowerShell: & /);
    assert.ok(found.message.endsWith(" 'src/assets/My Shot, final.png'"), found.message);
  } else {
    assert.ok(found.message.endsWith("Run: npx oxlint-plugin-slimdeer 'src/assets/My Shot, final.png'"), found.message);
  }
});

test("%-escaped paths resolve as a browser reads them", () => {
  // in a srcSet, %20 is the only way to write a space; reserved chars (#, &, +) are %-escaped too,
  // while %2F stays in the name rather than becoming a folder and a malformed escape is just not found
  const files = {
    "src/App.jsx": [
      'export const a = <img srcSet="/my%20ball.png 1x, /bad%zz.png 2x" />;',
      'export const b = "/me%20%26%20you.png";',
      'export const c = "/photo%231%2B2.png";',
      'export const d = "/sub%2Fhidden.png";',
      "",
    ].join("\n"),
  };
  const dir = project({ files, images: [] });
  mkdirSync(join(dir, "public/sub"), { recursive: true });
  const ball = new URL("../example/src/assets/crystal-ball.png", import.meta.url);
  for (const name of ["my ball.png", "me & you.png", "photo#1+2.png", "sub/hidden.png"]) cpSync(ball, join(dir, "public", name));
  const result = oxlint(dir);
  assert.deepEqual(result.found.map((d) => d.message.split(" could be ")[0]).sort(), ["me & you.png", "my ball.png", "photo#1+2.png"]);
  const myBall = result.found.find((d) => d.message.startsWith("my ball.png "));
  assert.match(myBall.message, /^my ball\.png could be \d+% smaller/);
  assert.ok(myBall.message.endsWith(" 'public/my ball.png'"), myBall.message);
  assert.deepEqual([myBall.labels[0].span.column, myBall.labels[0].span.length], [31, 14]);
});

test("srcSet lists, public and static paths resolve, each image underlined on its own", () => {
  const files = { "src/App.jsx": 'export const a = <img srcSet="./assets/crystal-ball.png 1x, /photo.jpg 2x" />;\nexport const b = "/hero.png";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  mkdirSync(join(dir, "static"));
  cpSync(join(dir, "src/assets/crystal-ball.png"), join(dir, "static/hero.png"));
  const result = oxlint(dir);
  assert.deepEqual(names(result), ["crystal-ball.png", "hero.png", "photo.jpg"]);
  const span = (name) => result.found.find((d) => d.message.startsWith(name)).labels[0].span;
  assert.deepEqual([span("crystal-ball.png").column, span("crystal-ball.png").length], [31, 25]);
  assert.deepEqual([span("photo.jpg").column, span("photo.jpg").length], [61, 10]);
});

test("a template whose expressions are in the path's query or hash names the image, as a concatenation does", () => {
  const files = {
    "src/App.jsx": [
      "const v = 3;",
      "export const A = () => <img src={`/hero.png?v=${v}`} />;",
      'export const B = () => <img src={"/photo.jpg?v=" + v} />;',
      "export const C = `./assets/crystal-ball.png#${v}`;",
      // built at runtime: the expression is in the path itself
      "export const D = () => <img src={`${base}diagram.png?v=${v}`} />;",
      "export const E = `/img/${v}.png?v=1`;",
      // a whole path after one expression, the site's address, but not after two, or after more of a path
      "export const F = `${origin}/og.png`;",
      "export const G = `${origin}/${v}/two.png`;",
      "export const H = `/img${v}/three.png`;",
      "export const I = `${host}//cdn.example/four.png`;",
      "",
    ].join("\n"),
  };
  const dir = project({ files, images: ["public/hero.png", "public/photo.jpg", "src/assets/crystal-ball.png"], options: { scan: "referenced" } });
  cpSync(join(dir, "public/hero.png"), join(dir, "public/diagram.png"));
  for (const name of ["img", "og", "two", "three", "four"]) cpSync(join(dir, "public/hero.png"), join(dir, `public/${name}.png`));
  const expected = ["crystal-ball.png", "hero.png", "og.png", "photo.jpg"];
  assert.deepEqual(names(oxlint(dir)), expected);
  assert.deepEqual(names(eslint(dir, "src")), expected);
});

test("a folder whose package.json only sets its module type takes /x paths from the project's public dir", () => {
  const files = {
    "src/legacy/package.json": JSON.stringify({ type: "commonjs" }),
    "src/legacy/c.jsx": 'export const C = () => <img src="/hero.png" />;\n',
  };
  const dir = project({ files, images: ["public/hero.png"] });
  assert.deepEqual(names(oxlint(dir)), ["hero.png"]);
});

test("an import from a package linked in the workspace names its image, and one from an installed package doesn't", () => {
  const files = {
    "package.json": '{ "workspaces": ["apps/*", "packages/*"] }',
    "apps/web/package.json": "{}",
    "apps/web/src/App.jsx": [
      'import linked from "@acme/assets/linked.png?url";',
      'const required = require("@acme/assets/required.png");',
      'import installed from "icons/installed.png";',
      'import outside from "elsewhere/outside.png";',
      // no import: a path to who knows where
      'export const label = "@acme/assets/label.png";',
      "",
    ].join("\n"),
    "packages/assets/package.json": "{}",
  };
  const dir = project({ files, images: ["public/hero.png"], options: { scan: "referenced" } });
  const other = project({ images: ["public/hero.png"] });
  const hero = join(dir, "public/hero.png");
  for (const path of ["packages/assets/linked.png", "packages/assets/required.png", "packages/assets/label.png", "node_modules/.pnpm/icons/node_modules/icons/installed.png"]) {
    cpSync(hero, join(dir, path));
  }
  cpSync(hero, join(other, "outside.png"));
  mkdirSync(join(dir, "node_modules/@acme"));
  symlinkSync(join(dir, "packages/assets"), join(dir, "node_modules/@acme/assets"), "junction");
  symlinkSync(join(dir, "node_modules/.pnpm/icons/node_modules/icons"), join(dir, "node_modules/icons"), "junction");
  symlinkSync(other, join(dir, "node_modules/elsewhere"), "junction");
  const result = oxlint(dir);
  assert.deepEqual(names(result), ["linked.png", "required.png"]);
  // in the workspace's own folder, not through node_modules
  assert.match(result.found.find((d) => d.message.startsWith("linked.png")).message, / packages\/assets\/linked\.png$/);
  assert.deepEqual(names(eslint(dir, "apps")), ["linked.png", "required.png"]);
  // without a workspace around both, a link may lead to any project on this machine
  writeFileSync(join(dir, "package.json"), "{}");
  assert.deepEqual(names(oxlint(dir)), []);
  writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages: [apps/*, packages/*]\n");
  assert.deepEqual(names(oxlint(dir)), ["linked.png", "required.png"]);
});

test("a public dir may lead out of the package, to the app that serves its images", () => {
  const files = {
    "apps/web/package.json": "{}",
    "packages/ui/package.json": "{}",
    "packages/ui/src/People.jsx": 'export const People = () => <img src="/hero.png" />;\n',
  };
  const dir = project({ files, images: ["public/hero.png"], options: { scan: "referenced" } });
  cpSync(join(dir, "public"), join(dir, "apps/web/public"), { recursive: true });
  assert.deepEqual(names(oxlint(dir)), []);
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { publicDirs: ["public", "../../apps/web/public"] } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  const result = oxlint(dir);
  assert.deepEqual(names(result), ["hero.png"]);
  assert.match(result.found[0].message, / apps\/web\/public\/hero\.png$/);
});

test("a long line of # and ? is read once, and text that goes on after a query's line break names no image", () => {
  const find = (path) => (path === "./logo.png" ? ["logo.png"] : []);
  assert.equal(imagesIn("./logo.png?v=1#top", find).length, 1);
  assert.equal(imagesIn("./logo.png? yes.\nThen no", find).length, 0);
  assert.equal(imagesIn("#logo.png", () => ["logo.png"]).length, 1);
  const start = performance.now();
  imagesIn(`${".a{color:#fff}".repeat(100_000)}\n.b{}`, find);
  assert.ok(performance.now() - start < 2000);
});

test("runs from a parent directory find the same images", () => {
  const files = { "src/App.jsx": 'import ball from "./assets/crystal-ball.png";\nexport const photo = "/photo.jpg";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  assert.deepEqual(names(oxlint(join(dir, ".."), join(dir, "src"))), ["crystal-ball.png", "photo.jpg"]);
});

test("aliases resolve, including subpath imports that start with #", () => {
  const files = { "src/App.jsx": 'import a from "@/assets/crystal-ball.png";\nimport b from "#img/photo.jpg";\n' };
  const dir = project({ files, images: ["src/assets/crystal-ball.png", "public/photo.jpg"] });
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { aliases: { "@/": "src/", "#img/": "public/" } } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  assert.deepEqual(names(oxlint(dir)), ["crystal-ball.png", "photo.jpg"]);
  // or absolute, as an ESLint config writes them with path.resolve(import.meta.dirname, "src")
  config.settings = { slimdeer: { aliases: { "@/": join(dir, "src"), "#img/": [join(dir, "missing"), join(dir, "public")] } } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  assert.deepEqual(names(oxlint(dir)), ["crystal-ball.png", "photo.jpg"]);
});

test("exact image subpaths resolve without an extension only in module specifiers", () => {
  const imports = {
    "#logo": "./src/assets/crystal-ball.png", "#other": "./module.js", "#icon": { default: "./public/unused-fire.png" },
    "#variant": { browser: "./src/assets/crystal-ball.png", default: "./public/unused-fire.png" },
    "#mixed": { browser: "./public/unused-fire.png", default: "other-package" },
  };
  const dir = project({
    images: ["src/assets/crystal-ball.png", "public/unused-fire.png"],
    options: { scan: "referenced" },
    files: {
      "package.json": JSON.stringify({ type: "module", imports }),
      "module.js": "export default 42;",
      "src/main.js": 'import logo from "#logo";\nexport { default as icon } from "#icon";\nimport x from "#other";',
    },
  });
  for (const lint of [eslint, oxlint]) {
    assert.deepEqual(names(lint(dir, "src")), ["crystal-ball.png", "unused-fire.png"]);
  }
  writeFileSync(join(dir, "src/main.js"), 'const link = "#logo"; const href = "#icon"; import x from "#logo-extra"; import "#variant"; import "#mixed";');
  for (const lint of [eslint, oxlint]) assert.deepEqual(names(lint(dir, "src")), []);
  writeFileSync(join(dir, "src/main.js"), 'const logo = require("#logo"); const icon = import("#icon");');
  for (const lint of [eslint, oxlint]) assert.deepEqual(names(lint(dir, "src")), ["crystal-ball.png", "unused-fire.png"]);
});

test("aliases come from the project's tsconfig paths, through references and comments", () => {
  const files = {
    "src/App.jsx": 'import ball from "@assets/crystal-ball.png";\n',
    // Vite's templates keep paths in a referenced config; tsconfig files take comments and trailing commas
    "tsconfig.json": '{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }\n',
    "tsconfig.app.json": '{\n  // where images live\n  "compilerOptions": { "paths": { "@assets/*": ["./src/assets/*"], }, },\n}\n',
  };
  const dir = project({ files, images: ["src/assets/crystal-ball.png"] });
  assert.deepEqual(names(oxlint(dir)), ["crystal-ball.png"]);
  // settings win over the tsconfig
  const config = JSON.parse(readFileSync(join(dir, ".oxlintrc.json"), "utf8"));
  config.settings = { slimdeer: { aliases: { "@/": "src/" } } };
  writeFileSync(join(dir, ".oxlintrc.json"), JSON.stringify(config));
  assert.deepEqual(oxlint(dir).found, []);
});

test("the most specific tsconfig alias wins, with fallbacks only inside that mapping", () => {
  const dir = project({
    files: {
      "src/App.jsx": 'import photo from "@/assets/photo.jpg";\nimport hero from "@fallback/hero.png";\n',
      "tsconfig.json": JSON.stringify({ compilerOptions: { paths: {
        "@/*": ["./src/*"],
        "@/assets/*": ["./public/*"],
        "@fallback/*": ["./missing/*", "./public/*"],
      } } }),
    },
    images: ["public/photo.jpg", "public/hero.png"],
  });
  mkdirSync(join(dir, "src/assets"), { recursive: true });
  cpSync(join(dir, "public/photo.jpg"), join(dir, "src/assets/photo.jpg"));
  const { found } = oxlint(dir);
  assert.equal(found.length, 2);
  assert.ok(found.some(({ message }) => message.endsWith("run: npx oxlint-plugin-slimdeer public/photo.jpg")));
  assert.ok(found.some(({ message }) => message.endsWith("Run: npx oxlint-plugin-slimdeer public/hero.png")));
  rmSync(join(dir, "public/photo.jpg"));
  assert.deepEqual(names(oxlint(dir)), ["hero.png"], "a missing specific mapping must not use the broader alias");
});

test("commands for leading-hyphen filenames use an explicit relative path", () => {
  const dir = project({ files: { "src/App.jsx": 'import hero from "../-hero.png";\n' }, images: ["public/hero.png"] });
  cpSync(join(dir, "public/hero.png"), join(dir, "-hero.png"));
  assert.match(oxlint(dir).found[0].message, /Run: npx oxlint-plugin-slimdeer \.\/-hero\.png$/);
});

test("an image of another package keeps to that package's exclusions and its built folders", () => {
  const files = {
    "package.json": '{ "workspaces": ["apps/*", "packages/*"] }',
    "apps/web/package.json": "{}",
    "apps/web/src/App.jsx": [
      'import master from "../../../packages/assets/brand/master.png";',
      'import logo from "../../../packages/assets/logo.png";',
      'import built from "@acme/assets/dist/built.png";',
      'import served from "@acme/assets/public/build/built.png";',
      "",
    ].join("\n"),
    "packages/assets/package.json": "{}",
  };
  ["brand/master.png", "logo.png", "dist/built.png", "public/build/built.png"].forEach((path, i) => (files[`packages/assets/${path}`] = board(i)));
  const dir = project({ files, images: [], options: { scan: "referenced", exclude: ["brand/**"] } });
  mkdirSync(join(dir, "node_modules/@acme"), { recursive: true });
  symlinkSync(join(dir, "packages/assets"), join(dir, "node_modules/@acme/assets"), "junction");
  assert.deepEqual(names(oxlint(dir)), ["logo.png"]);

  // a Gatsby site builds into its own public/, not into another package's
  writeFileSync(join(dir, "apps/web/package.json"), '{"dependencies":{"gatsby":"5"}}');
  writeFileSync(join(dir, "apps/web/src/App.jsx"), 'import icon from "../../../packages/assets/public/icon.png";\nimport own from "../public/own.png";\n');
  for (const [i, path] of ["packages/assets/public/icon.png", "apps/web/public/own.png"].entries()) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), board(5 + i));
  }
  assert.deepEqual(names(oxlint(dir)), ["icon.png"]);
});

test("a path after a folder in a template isn't one from the site's root", () => {
  const files = {
    "src/paths.js": [
      'const IMG = "/img";',
      'const SITE = "https://example.com";',
      "const CDN = `https://cdn.example.com/img`;",
      'const { DIR = "/img" } = SITE;',
      "export const a = `${IMG}/hero.png`;",
      "export const b = `${__dirname}/hero.png`;",
      "export const c = `${import.meta.dirname}/hero.png`;",
      "export const d = `${SITE}/photo.png`;",
      "export const e = (base) => `${base}/icon.png`;",
      "export const f = `${CDN}/hero.png`;",
      "export const g = `${DIR}/other.png`;",
      "",
    ].join("\n"),
  };
  ["hero", "photo", "icon", "other"].forEach((name, i) => (files[`public/${name}.png`] = board(i)));
  const dir = project({ files, images: [], options: { scan: "referenced" } });
  for (const lint of [oxlint, eslint]) assert.deepEqual(names(lint(dir, "src")), ["icon.png", "other.png", "photo.png"], lint.name);
});
