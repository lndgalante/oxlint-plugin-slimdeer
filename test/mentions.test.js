// The lines of a project that still name an image (mentions.js): what the command lists once it has
// written a copy, and what --check --json gives agents.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { builtBy, documentationUses, mentions, namedIn } from "../src/mentions.js";
import { pathFrom } from "../src/text.js";
import { project } from "./helpers.js";

/** `mentions()` of the image at `path` in `dir`, as [file from `dir`, line, text, markdown]. */
const found = (dir, path) => mentions(join(dir, path), dir).map(({ file, line, text, markdown }) => [pathFrom(dir, file), line, text, markdown]);

test("an image is named by a path from its file, from the project, or from a public folder, code before Markdown", () => {
  const files = {
    "README.md": "# Example\n\nThe logo is `src/assets/logo.png`.\n",
    "config.json": '{\n  "icon": "src/assets/logo.png"\n}\n',
    "src/App.jsx": [
      'import logo from "./assets/logo.png";',
      'const name = "logo.png";',
      '  export const Hero = () => <img src="/hero.png" alt="" />;',
      'export const Photo = () => <img src="/my%20photo.png" alt="" />;',
      'export const Robots = () => <img src="/robots.png" alt="" />;',
      'export const Other = () => <img src="/my-hero.png" alt="" />;',
    ].join("\n"),
    "src/styles/site.css": ".a {\n  background: url(../assets/logo.png);\n}\n",
    "public/index.html": '<img src="hero.png">\n',
  };
  const dir = project({ images: [], files });
  assert.deepEqual(found(dir, "src/assets/logo.png"), [
    ["src/styles/site.css", 2, "background: url(../assets/logo.png);", false],
    ["config.json", 2, '"icon": "src/assets/logo.png"', false],
    ["src/App.jsx", 1, 'import logo from "./assets/logo.png";', false],
    ["README.md", 3, "The logo is `src/assets/logo.png`.", true],
  ]);
  // "/hero.png" from public/, and "hero.png" from public/index.html; my-hero.png is another image
  assert.deepEqual(found(dir, "public/hero.png"), [
    ["public/index.html", 1, '<img src="hero.png">', false],
    ["src/App.jsx", 3, 'export const Hero = () => <img src="/hero.png" alt="" />;', false],
  ]);
  assert.deepEqual(found(dir, "public/my photo.png"), [["src/App.jsx", 4, 'export const Photo = () => <img src="/my%20photo.png" alt="" />;', false]]);
  // static/ is a public folder too
  assert.deepEqual(found(dir, "static/robots.png"), [["src/App.jsx", 5, 'export const Robots = () => <img src="/robots.png" alt="" />;', false]]);
  assert.deepEqual(found(dir, "public/missing.png"), []);
});

test("an image is named by its name alone only where no line names it by a path", () => {
  const files = {
    "src/data.js": 'export const icons = ["lonely.png", "my-lonely.png"];\nexport const logo = "logo.png";\n',
    "src/App.jsx": 'import logo from "./assets/logo.png";\n',
  };
  const dir = project({ images: [], files });
  assert.deepEqual(found(dir, "public/lonely.png"), [["src/data.js", 1, 'export const icons = ["lonely.png", "my-lonely.png"];', false]]);
  assert.deepEqual(found(dir, "src/assets/logo.png"), [["src/App.jsx", 1, 'import logo from "./assets/logo.png";', false]]);
});

test("a long line is cut at 100 characters, and Windows line ends count as the others", () => {
  const long = `export const hero = { src: "/hero.png", alt: "${"An arcade stick, ".repeat(10)}" };`;
  const emoji = `// 🕹️ ${"🕹️".repeat(60)} /hero.png`;
  const lines = ["// the hero", long, "", emoji, '<img src="/hero.png" />'];
  const dir = project({ images: [], files: { "src/lf.js": lines.join("\n"), "src/crlf.jsx": lines.join("\r\n") } });
  const result = found(dir, "public/hero.png");
  const shown = [
    [2, `${long.slice(0, 99)}…`],
    [4, `${Array.from(emoji).slice(0, 99).join("")}…`],
    [5, '<img src="/hero.png" />'],
  ];
  assert.deepEqual(result, [...shown.map(([line, text]) => ["src/lf.js", line, text, false]), ...shown.map(([line, text]) => ["src/crlf.jsx", line, text, false])]);
  for (const [, , text] of result) assert.ok(Array.from(text).length <= 100);
});

test("a project's files are read once, packages inside it too, leaving out build output and large files", () => {
  const files = {
    "src/App.jsx": 'import hero from "../public/hero.png";\n',
    // build output, and a file too large to be where people name images
    "dist/index.html": '<img src="/hero.png">\n',
    "data.json": `{ "hero": "/hero.png", "pad": "${"x".repeat(1.1e6)}" }`,
    // a package inside the project may use its images
    "packages/web/package.json": "{}",
    "packages/web/index.html": '<img src="../../public/hero.png">\n',
  };
  const dir = project({ images: [], files });
  const named = [["packages/web/index.html", 1, '<img src="../../public/hero.png">', false], ["src/App.jsx", 1, 'import hero from "../public/hero.png";', false]];
  assert.deepEqual(found(dir, "public/hero.png"), named);
  // the command asks for every image it wrote, and the files are read on the first
  writeFileSync(join(dir, "src/Late.jsx"), 'import hero from "../public/hero.png";\n');
  assert.deepEqual(found(dir, "public/hero.png"), named);
});

test("from a monorepo's root, the lines of its other packages are found too", (t) => {
  const files = {
    "package.json": '{ "workspaces": ["packages/*"] }',
    "assets/shared.png": "",
    "packages/web/package.json": "{}",
    "packages/web/src/shared.js": 'import shared from "../../../assets/shared.png";\n',
    "packages/web/public/hero.png": "",
    "packages/web/src/App.jsx": '<img src="/hero.png" />\n',
    "packages/docs/package.json": "{}",
    "packages/docs/guide.md": "The hero is `../web/public/hero.png`.\n",
  };
  const dir = project({ images: [], files });
  const cwd = process.cwd();
  t.after(() => process.chdir(cwd));
  process.chdir(dir);
  const root = process.cwd();
  const web = join(root, "packages/web");
  const at = (image, from) => mentions(join(root, image), from).map(({ file, line }) => `${pathFrom(root, file)}:${line}`);
  assert.deepEqual(at("assets/shared.png", root), ["packages/web/src/shared.js:1"]);
  assert.deepEqual(at("packages/web/public/hero.png", web), ["packages/web/src/App.jsx:1", "packages/docs/guide.md:1"]);
  // from inside a package, its own lines alone
  process.chdir(web);
  assert.deepEqual(at("packages/web/public/hero.png", web), ["packages/web/src/App.jsx:1"]);
  // from the folder given, wherever the process is: --check's, say
  const from = (cwd) => mentions(join(root, "packages/web/public/hero.png"), web, undefined, cwd).map(({ file, line }) => `${pathFrom(root, file)}:${line}`);
  assert.deepEqual(from(root), ["packages/web/src/App.jsx:1", "packages/docs/guide.md:1"]);
  process.chdir(root);
  assert.deepEqual(from(web), ["packages/web/src/App.jsx:1"]);
});

test("the files of a .github folder name the images it shows, for the commands and not for the lint", () => {
  const files = {
    ".github/README.md": "![shot](images/shot.png)\n",
    ".github/images/shot.png": "",
    // other hidden folders are still left out
    ".vscode/notes.md": "![shot](../.github/images/shot.png)\n",
  };
  const dir = project({ images: [], files });
  const shot = join(dir, ".github/images/shot.png");
  assert.deepEqual(found(dir, ".github/images/shot.png"), [[".github/README.md", 1, "![shot](images/shot.png)", true]]);
  assert.deepEqual([...documentationUses([shot], dir)], [[shot, { file: join(dir, ".github/README.md"), line: 1 }]]);
  assert.equal(namedIn(shot, [dir]), null);
});

test("for an image no line names, the commands find the file that may build its path, in any package they look in", () => {
  const files = {
    "package.json": '{ "workspaces": ["packages/*"] }',
    "packages/web/package.json": "{}",
    "packages/ui/package.json": "{}",
    "packages/ui/src/Icon.jsx": "export const Icon = ({ id }) => <img src={`${base}/icons/${id}.png`} />;\n",
    "packages/ui/README.md": "Icons are in `/icons/${id}.png`.\n",
  };
  const dir = project({ images: [], files });
  const web = join(dir, "packages/web");
  const from = (image, cwd) => builtBy(join(web, image), web, undefined, cwd);
  assert.equal(from("public/icons/github.png", dir), join(dir, "packages/ui/src/Icon.jsx"));
  assert.equal(from("public/logos/github.png", dir), undefined);
  assert.equal(from("public/icons/github.png", web), undefined);
});

test("the lines of each kind come by file path, whatever order the file system lists them in", () => {
  const files = Object.fromEntries(["src/z.js", "src/a.js", "lib/m.js", "z.md", "a.md", "public/b.html", "a.css"].map((path) => [path, 'const hero = "/hero.png";\n']));
  const dir = project({ images: [], files });
  assert.deepEqual(found(dir, "public/hero.png").map(([file]) => file), ["a.css", "public/b.html", "lib/m.js", "src/a.js", "src/z.js", "a.md", "z.md"]);
});

test("a path that leads to another image of the same name is not one that names it", () => {
  // from public/, "hero.png" is this one, "img/hero.png" another
  const site = project({ images: [], files: { "public/page.html": '<img src="img/hero.png">\n<img src="./hero.png">\n' } });
  assert.deepEqual(found(site, "public/hero.png"), [["public/page.html", 2, '<img src="./hero.png">', false]]);
  // from the project's root, "./other/hero.png" and "../hero.png" are others, "/hero.png" this one
  const app = project({ images: [], files: { "app.js": 'import other from "./other/hero.png";\nconst root = "/hero.png";\nconst up = "../hero.png";\n' } });
  assert.deepEqual(found(app, "hero.png"), [["app.js", 2, 'const root = "/hero.png";', false]]);
});

test("a line is shown with its tabs as spaces, and where letter case doesn't count, named in any case", () => {
  const files = { "src/App.jsx": '\thero:\t\t"/Hero.PNG",\t// banner\nimport logo from "./Assets/logo.png";\n' };
  const dir = project({ images: [], files });
  const caseless = process.platform === "darwin" || process.platform === "win32";
  // public/hero.png and src/assets/logo.png, typed in other cases: code on a server that tells case
  // apart would miss them, but here they are these images
  assert.deepEqual(found(dir, "PUBLIC/HERO.png"), caseless ? [["src/App.jsx", 1, 'hero: "/Hero.PNG", // banner', false]] : []);
  assert.deepEqual(found(dir, "SRC/ASSETS/Logo.png"), caseless ? [["src/App.jsx", 2, 'import logo from "./Assets/logo.png";', false]] : []);
  const other = project({ images: [], files: { "src/App.jsx": '\thero:\t"/hero.png",\t// banner\n' } });
  assert.deepEqual(found(other, "public/hero.png"), [["src/App.jsx", 1, 'hero: "/hero.png", // banner', false]]);
});

/** Which file namedIn() gives for the image at `path`, where the project holds `files`: [file, whether it only may build the path], or null. */
function builder(path, files) {
  const dir = project({ images: [], files });
  const found = namedIn(join(dir, path), [dir], ["public"]);
  return found && [pathFrom(dir, found.page), found.built];
}

test("a file that builds an image's path at runtime may lead to it, however the path is put together", () => {
  const built = {
    "src/Icon.tsx": [
      "<img src={`/icons/${id}.png`} />",
      "<img srcSet={`/icons/${id}.png 1x, /icons/${id}@2x.png 2x`} />",
      "const src = `/icons/${ids.map((id) => { return `${id}`; })}.png?v=2`;",
      "const style = `url(/icons/${\n  dark ? \"moon\" : \"github\"\n}.png)`;",
      'const src = "/icons/" + id + ".png";',
      "const src='/icons/'+(dark?'moon':t.id)+'.png'",
      'const src = "/icons/" +\n  user?.name +\n  "-" + size + ".png";',
      "const src = `/icons/git${rest}.png`;",
      // from its own file, a public folder's name, a bare folder
      "const src = require(`../public/icons/${id}.png`);",
      "const src = `public/icons/${id}.png`;",
      "const src = `icons/${id}.png`;",
      // after a base: a folder's name says where it leads
      "const src = `${base}/icons/${id}.png`;",
      "const src = `${import.meta.env.BASE_URL}icons/${id}.png`;",
      'const src = base + "/icons/" + id + ".png";',
      "const src = `https://${host}/icons/${id}.png`;",
      "const src = require(`@/icons/${id}.png`);",
    ],
    "src/Icon.svelte": ['<img src="/icons/{id}.png" alt="">', "<img src=/icons/{icon.id}.png alt=''>"],
    "src/Icon.vue": ["<img :src=\"'/icons/' + id + '.png'\">", '<img :src="`/icons/${id}.png`">'],
    "src/icons.html": ['<img src="/icons/{{ icon.id }}.png">'],
    "src/icons.scss": [".#{$name} { background: url('/icons/#{$name}.png'); }", 'a { background: url("/icons/" + $name + ".png"); }'],
    "src/icons.less": ['.icon { background: url("/icons/@{name}.png"); }'],
  };
  for (const [page, texts] of Object.entries(built)) {
    const image = "public/icons/github-64.png";
    for (const text of texts) assert.deepEqual(builder(image, { [page]: text }), [page, true], text);
  }
});

test("a built path that says too little of where it leads, or leads elsewhere, leaves an image unnamed", () => {
  const texts = [
    // any file at all: no extension, or no folder
    "`/icons/${id}`", "`src/${file}`", "`${folder}/${file}`", "`${folder}/${id}.png`", "`/${folder}/${id}.png`", "`${id}.png`", 'id + ".png"', "`@/${id}.png`", "`${id}@2x.png`", "`logo-${id}.png`",
    // another folder, name or kind of file
    "`/img/${id}.png`", "`/icons/dark/${id}.png`", "`./icons/${id}.jpg`", "`../icons/${id}.png`", "`/icons/${id}.jpg`", "`/icons/${id}-dark.png`", "`/icons/bit${id}.png`", "`/icons/${id}.png.webp`",
    // another host
    "`https://cdn.example.com/icons/${id}.png`", "`//cdn.example.com/icons/${id}.png`", "`https://${bucket}.example.com/icons/${id}.png`", '"https://cdn.example.com" + "/icons/" + id + ".png"',
    // globs, regular expressions, and strings no "+" joins
    '"icons/{github,gitlab}.png"', '"**/icons/*.{png,jpg}"', '"icons/**/" + id + ".png"', "new RegExp(`/icons/${id}\\\\.png`)", '["/icons/", id + ".png"]', "`bg-${color}-500 text-${size}`",
  ];
  for (const text of texts) assert.equal(builder("public/icons/github.png", { "src/Icon.tsx": `export const icon = ${text};\n` }), null, text);
  // nor does what follows a glob's "**/" start a path of its own
  assert.equal(builder("public/github.png", { "src/Icon.tsx": '"icons/**/" + id + ".png"' }), null);
  // Markdown only shows how one is built
  assert.equal(builder("public/icons/github.png", { "README.md": "<img src={`/icons/${id}.png`} />\n" }), null);
});

test("a built path starts where a path written whole would, and a file that names the image comes first", () => {
  const near = { "src/ui/logo.js": "const logo = `logo-${theme}.png`;\nconst icon = require(`./${id}.png`);\n" };
  assert.deepEqual(builder("src/ui/logo-dark.png", near), ["src/ui/logo.js", true]);
  assert.deepEqual(builder("src/ui/github.png", near), ["src/ui/logo.js", true]);
  assert.equal(builder("public/logo-dark.png", near), null);
  // an alias may lead to any folder, so a file's name alone says too little after one
  assert.equal(builder("public/logo-dark.png", { "src/App.jsx": "<img src={require(`@/logo-${theme}.png`)} />" }), null);
  // a public folder's own images
  assert.deepEqual(builder("public/github.png", { "src/App.jsx": "<img src={`/${id}.png`} />" }), ["src/App.jsx", true]);
  assert.deepEqual(builder("public/logo-dark.png", { "src/App.jsx": "<img src={`${base}/logo-${theme}.png`} />" }), ["src/App.jsx", true]);
  assert.equal(builder("src/assets/github.png", { "src/App.jsx": "<img src={`/${id}.png`} /><img src={`${base}/git${id}.png`} />" }), null);
  const files = { "src/Icon.jsx": "<img src={`/icons/${id}.png`} />", "src/icons.ts": 'export const icons = ["github.png"];\n' };
  assert.deepEqual(builder("public/icons/github.png", files), ["src/icons.ts", false]);

  // from another linted project, "/" is still the image's own site
  const dir = project({ images: [], files: { "packages/web/package.json": "{}", "packages/ui/package.json": "{}", "packages/ui/Icon.jsx": "<img src={`/icons/${id}.png`} />" } });
  const [web, ui] = ["packages/web", "packages/ui"].map((path) => join(dir, path));
  assert.deepEqual(namedIn(join(web, "public/icons/github.png"), [web, ui], ["public"]), { page: join(ui, "Icon.jsx"), built: true });
  assert.equal(namedIn(join(web, "src/icons/github.png"), [web, ui], ["public"]), null);
});

test("a megabyte of holes, quotes or brackets left open is read once", () => {
  const image = "public/icons/github.png";
  for (const text of ["${", "}", "{", '"+', '"', "(", ")", "a + ", "{}", " ", ".png[", "${.png", '}.png"+', "../"]) {
    const page = `${text.repeat(990_000 / text.length)}".png"`;
    const start = performance.now();
    assert.equal(builder(image, { "src/app.min.js": page }), null, text);
    // a few milliseconds; reading back to the start from each one would take minutes
    assert.ok(performance.now() - start < 5000, text);
  }
});

test("PR references resolve explicit Markdown, MDX and CSS URLs in one pass without guessing basenames", () => {
  const files = {
    "docs/guide.md": '# Guide\n\n![screen](../img/screen%20shot.png?version=1#fragment "caption")\n![detail](<../img/second shot.jpg>)',
    "docs/widget.mdx": 'import asset from "../img/import.png"\n\n<Image src="/demo.jpg" />\n<img src="./preview.png" />',
    "styles/layout.css": 'body {\n  background: url("../img/texture.png");\n}',
    "docs/other.md": '![missing](none/preview.png)\n![external](https://example.org/img/missing.png)\n![remote](//example.org/img/wrong.png)\n![bad](%XX.png)\nThe logo.png file.\n![ambiguous](/logo.png)\n`![example](../img/example.png)`\n~~~\n![example](../img/example.png)\n~~~',
    "public/logo.png": "one", "static/logo.png": "two",
    "nested/package.json": '{"name":"nested"}',
    "nested/guide.mdx": '![other](/demo.jpg)',
    "dist/out.css": 'a{background:url("../img/build.png")}',
  };
  const images = ["img/screen shot.png", "img/second shot.jpg", "img/import.png", "public/demo.jpg", "docs/preview.png", "img/texture.png", "img/missing.png", "img/wrong.png", "public/logo.png", "img/example.png", "nested/public/demo.jpg", "img/build.png"];
  const dir = project({ images: [], files: { ...Object.fromEntries(images.map((path) => [path, "fixture"])), ...files } });
  const uses = documentationUses(images.map((path) => join(dir, path)), dir);
  assert.deepEqual(Object.fromEntries([...uses].map(([file, use]) => [pathFrom(dir, file), [pathFrom(dir, use.file), use.line]])), {
    "img/screen shot.png": ["docs/guide.md", 3],
    "img/second shot.jpg": ["docs/guide.md", 4],
    "img/import.png": ["docs/widget.mdx", 1],
    "public/demo.jpg": ["docs/widget.mdx", 3],
    "docs/preview.png": ["docs/widget.mdx", 4],
    "img/texture.png": ["styles/layout.css", 2],
    "nested/public/demo.jpg": ["nested/guide.mdx", 1],
  });
});

test("PR links skip comments and handle a literal pair of parentheses in an image name", () => {
  const dir = project({ images: [], files: {
    "guide.md": "<!--\n![skip](img.png)\n--> ![active](shot(1).png)",
    "setup.mdx": '{/* <Image src="./img.png" /> */}\n<img src="./img.png" />',
    "style.css": '/* background: url(logo.png)\n*/ .nav { background: url(logo.png) }',
    "examples.md": "![[".repeat(5000) + ".png",
    "img.png": "", "logo.png": "", "shot(1).png": "",
  } });
  const images = ["img.png", "logo.png", "shot(1).png"].map((name) => join(dir, name));
  const uses = documentationUses(images, dir);
  assert.deepEqual(images.map((file) => uses.get(file)), [
    { file: join(dir, "setup.mdx"), line: 2 }, { file: join(dir, "style.css"), line: 2 }, { file: join(dir, "guide.md"), line: 3 },
  ]);
});

test("PR links use only declared aliases, including TypeScript paths, and reject ambiguous fallback targets", () => {
  const dir = project({ images: [], files: {
    "src/asset.png": "", "src/other.png": "", "other/asset.png": "", "nested/package.json": "{}",
    "docs/page.md": "![logo](~/asset.png)\n![other](~/other.png)",
    "nested/page.md": "![nested](~/asset.png)",
    "nested/src/asset.png": "",
  } });
  const paths = ["src/asset.png", "src/other.png", "nested/src/asset.png"].map((name) => join(dir, name));
  assert.equal(documentationUses(paths, dir).size, 0);
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { paths: { "~/*": ["src/*", "other/*"] } } }));
  assert.deepEqual([...documentationUses(paths, dir)], [[paths[1], { file: join(dir, "docs/page.md"), line: 2 }]]);
  const mapped = documentationUses(paths, dir, { aliases: { "~/": "src/" } });
  assert.equal(mapped.size, 3);
  assert.deepEqual(mapped.get(paths[2]), { file: join(dir, "nested/page.md"), line: 1 });
});

test("MDX component links point at each literal line and skip unconfigured and dynamic code", () => {
  const lines = [
    "<Showcase", '  alt="this is a screenshot"', '  src="/static/one.png"', "  darkSrc='/static/two.png'", "/>",
    "<Image", "  src={{", "    dark: '/docs/img/dark.png',", "    light: '/docs/img/light.png',", "  }}", "  width={350}", "/>",
    "<Image src={{dark: source, light: '/docs/img/dynamic.png'}} />",
    '<Image src={staticPath + "/docs/img/dynamic.png"} />',
    '<Example src="/static/unknown.png" />',
    '<Image title=\'example src="/static/unused.png"\' />',
    '<Showcase src="/static/unused.png" {...props} />',
    '{/* <Showcase', '  src="/static/unused.png" /> */}',
    "<Showcase", "~~~js", 'src="/static/unused.png"', "~~~", "/>",
    "<Image", '  src="/docs/img/last.png"', "/>",
    '<Image src="/docsmith/img/dynamic.png" />',
    'export const example = \'<Image src="/static/unused.png" />\'',
    'export const sample = "![example](/static/unused.png)"',
  ];
  const paths = ["static/one.png", "static/two.png", "img/dark.png", "img/light.png", "img/last.png", "img/dynamic.png", "static/unknown.png", "static/unused.png"];
  const dir = project({ images: [], files: { "show.mdx": lines.join("\n"), ...Object.fromEntries(paths.map((path) => ["public/" + path, ""])) } });
  const files = paths.map((path) => join(dir, "public", path));
  assert.equal(documentationUses(files, dir).size, 0);
  const used = documentationUses(files, dir, { basePath: "/docs", components: ["Image", "Showcase"] });
  assert.deepEqual(files.map((file) => used.get(file)?.line), [3, 4, 8, 9, 26, undefined, undefined, undefined]);
});

test("one long line can't stall the search for source links, and the usual forms of a link are all found", () => {
  const files = ["a.png", "b_(1)_c.png", "d e.png", "f.png"];
  const dir = project({ images: [], files: Object.fromEntries(files.map((file) => [file, "fixture"])) });
  const paths = files.map((file) => join(dir, file));
  // each made the time grow with the square of the line's length
  for (const [file, line] of [["page.md", `![a](${" ".repeat(200_000)}x.png`], ["page.md", `${"![a](<".repeat(50_000)}x.png`], ["page.css", `${"url(".repeat(50_000)}x.png`]]) {
    writeFileSync(join(dir, file), line);
    const started = performance.now();
    assert.equal(documentationUses(paths, dir).size, 0);
    assert.ok(performance.now() - started < 1000, `${line.slice(0, 12)}: ${Math.round(performance.now() - started)} ms`);
    writeFileSync(join(dir, file), "");
  }
  writeFileSync(join(dir, "page.md"), '![]( a.png )![b](b_(1)_c.png "title")\n![d](<d e.png>)\n');
  writeFileSync(join(dir, "page.css"), "a { background: url( f.png ) }\n");
  assert.deepEqual([...documentationUses(paths, dir)].map(([file, { line }]) => [pathFrom(dir, file), line]).sort(), [["a.png", 1], ["b_(1)_c.png", 1], ["d e.png", 2], ["f.png", 1]]);
});
