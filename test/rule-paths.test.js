// The rule under oxlint, end to end: how it finds the images code names, as paths, srcSets, public dirs and aliases.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { eslint, names, oxlint, project } from "./helpers.js";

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
      "",
    ].join("\n"),
  };
  const dir = project({ files, images: ["public/hero.png", "public/photo.jpg", "src/assets/crystal-ball.png"], options: { scan: "referenced" } });
  cpSync(join(dir, "public/hero.png"), join(dir, "public/diagram.png"));
  cpSync(join(dir, "public/hero.png"), join(dir, "public/img.png"));
  const expected = ["crystal-ball.png", "hero.png", "photo.jpg"];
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
