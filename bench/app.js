import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const plugin = fileURLToPath(new URL("..", import.meta.url));

// How many components, and how many of each kind of image, per size.
export const SIZES = {
  small: { files: 20, take: { "photo-as-png": 2, "3d-icon": 6, diagram: 2, "web-photo": 2, "camera-photo": 0 } },
  medium: { files: 200, take: { "photo-as-png": 8, "3d-icon": 16, diagram: 6, "web-photo": 6, "camera-photo": 0 } },
  large: { files: 1000, take: { "photo-as-png": 8, "3d-icon": 16, diagram: 6, "web-photo": 6, "camera-photo": 2 } },
};

/**
 * Writes the app: images where apps keep them, components naming them every way the rule reads
 * (imports, a tsconfig alias, new URL, JSX src and srcSet, data), a logo named in many files,
 * images only CSS names, unused ones, and tiny icons below the rule's threshold.
 */
export function build(dir, all, { files, take }) {
  const write = (path, text) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const placed = [];
  const place = (image, path) => {
    write(path, readFileSync(image.path));
    placed.push(path);
    return path;
  };
  const pick = (category) => all.filter((image) => image.category === category);
  // one icon is kept out, to change an image with later
  const replacement = pick("3d-icon").at(-1);
  const chosen = (category) => pick(category).filter((image) => image !== replacement).slice(0, take[category]);

  const refs = []; // { path, how, other }: how a component names it (other: srcSet's 2x image)
  const icons = chosen("3d-icon");
  place(icons[0], "src/assets/logo.png");
  icons.slice(1, -2).forEach((image, i) => refs.push({ path: place(image, `src/assets/icons/${image.name}`), how: ["import", "alias", "url"][i % 3] }));
  icons.slice(-2).forEach((image) => place(image, `src/assets/unused/${image.name}`));
  const heroes = chosen("photo-as-png").map((image) => place(image, `public/hero/${image.name}`));
  for (let i = 0; i < heroes.length; i += 2) refs.push(heroes[i + 1] ? { path: heroes[i], how: "srcset", other: heroes[i + 1] } : { path: heroes[i], how: "public" });
  chosen("web-photo").forEach((image) => refs.push({ path: place(image, `public/photos/${image.name}`), how: "public" }));
  chosen("camera-photo").forEach((image) => refs.push({ path: place(image, `public/camera/${image.name}`), how: "data" }));
  const diagrams = chosen("diagram").map((image) => place(image, `src/assets/diagrams/${image.name}`));
  diagrams.slice(0, Math.ceil(diagrams.length / 2)).forEach((path) => refs.push({ path, how: "import" }));
  const css = diagrams.slice(Math.ceil(diagrams.length / 2));
  for (let i = 0; i < 4; i++) {
    const path = `src/assets/tiny/dot-${i}.png`;
    write(path, tiny(i));
    placed.push(path);
    refs.push({ path, how: "import" });
  }
  const bytes = placed.reduce((sum, path) => sum + statSync(join(dir, path)).size, 0);
  let tsx = 0;
  for (let i = 0; i < files; i++) {
    const ts = i % 5 === 4;
    if (ts) tsx++;
    // the first files name the images (each about twice), the rest are plain code
    const own = i < refs.length * 2 ? [refs[i % refs.length]] : [];
    write(`src/components/Card${i}.${ts ? "tsx" : "jsx"}`, component(i, own, i % 10 === 0, ts));
  }
  write("src/styles.css", css.map((path, i) => `.panel-${i} { background: url("../${path.replace(/^src\//, "")}") center / cover; }`).join("\n") + "\n");
  write("package.json", JSON.stringify({ name: `bench-${basename(dir)}`, private: true, type: "module" }, null, 2));
  write("tsconfig.json", JSON.stringify({ compilerOptions: { jsx: "react-jsx", paths: { "@/*": ["./src/*"] } } }, null, 2));
  write(".oxlintrc.base.json", JSON.stringify({ plugins: ["react", "typescript", "oxc"] }, null, 2));
  write(".oxlintrc.json", JSON.stringify({ plugins: ["react", "typescript", "oxc"], jsPlugins: [join(plugin, "src", "index.js")], rules: { "slimdeer/compressible-image": "warn" } }, null, 2));
  const index = JSON.stringify(pathToFileURL(join(plugin, "src", "index.js")).href);
  write("eslint.config.js", `import slimdeer from ${index};\nexport default [{ files: ["**/*.jsx"], languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } }, plugins: { slimdeer }, rules: { "slimdeer/compressible-image": "warn" } }];\n`);
  const api = JSON.stringify(pathToFileURL(join(plugin, "node_modules", "eslint", "lib", "api.js")).href);
  write("eslintServer.mjs", `// ESLint's Node API, named as ESLint's language server is (the rule measures in the background
// there): lints at once, then each second, as an editor does while you type, until the warnings
// are all there.
import { ESLint } from ${api};
const [cwd, expected] = process.argv.slice(2);
const eslint = new ESLint({ cwd });
const count = async () => (await eslint.lintFiles(["src"])).flatMap((r) => r.messages).filter((m) => m.ruleId === "slimdeer/compressible-image").length;
const start = performance.now();
const warnings = await count();
const first = performance.now() - start;
let last = warnings;
while (last < Number(expected) && performance.now() - start < 600e3) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  last = await count();
}
console.log(JSON.stringify({ first, warnings, last, ready: performance.now() - start }));
`);
  const changed = refs.find((ref) => ref.how === "import" && ref.path.includes("/icons/")) ?? refs[0];
  const measurable = placed.length - 4; // four generated dots below the threshold
  const referenced = measurable - css.length - 2; // two unused icons
  return { files, tsx, images: placed.length, measurable, referenced, bytes, replacement: replacement.path, changed: join(dir, changed.path) };
}

/** A component naming `refs` (and the logo, if `logo`), with enough plain code around them to lint. */
function component(i, refs, logo, ts) {
  const imports = [];
  const tags = [];
  const data = [];
  if (logo) {
    imports.push(`import logo from "../assets/logo.png";`);
    tags.push(`<img src={logo} alt="Logo" width="32" />`);
  }
  refs.forEach((ref, n) => {
    const local = `image${n}`;
    const relative = `../${ref.path.replace(/^src\//, "")}`;
    const url = `/${ref.path.replace(/^public\//, "")}`;
    if (ref.how === "import" || ref.how === "alias") {
      const from = ref.how === "import" ? relative : `@/${ref.path.replace(/^src\//, "")}`;
      imports.push(`import ${local} from "${from}";`);
      tags.push(`<img src={${local}} alt="" />`);
    } else if (ref.how === "url") tags.push(`<img src={new URL("${relative}", import.meta.url).href} alt="" />`);
    else if (ref.how === "public") tags.push(`<img src="${url}" alt="" loading="lazy" />`);
    else if (ref.how === "srcset") tags.push(`<img src="${url}" srcSet="${url} 1x, /${ref.other.replace(/^public\//, "")} 2x" alt="" />`);
    else if (ref.how === "data") data.push(`"${url}"`);
  });
  const props = ts ? `{ items = [], title }: { items?: { name: string; price: number }[]; title?: string }` : `{ items = [], title }`;
  return `${imports.join("\n")}
${data.length ? `export const gallery${i} = [${data.join(", ")}];\n` : ""}
function format${i}(price${ts ? ": number" : ""}) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(price);
}

export function Card${i}(${props}) {
  const total = items.reduce((sum, item) => sum + item.price, 0);
  const sorted = [...items].sort((a, b) => a.name.localeCompare(b.name));
  if (sorted.length === 0) return <p className="empty">Nothing here yet</p>;
  return (
    <section className="card card-${i % 7}">
      <h2>{title ?? "Card ${i}"}</h2>
      ${tags.join("\n      ")}
      <ul>
        {sorted.map((item) => (
          <li key={item.name}>
            {item.name}: {format${i}(item.price)}
          </li>
        ))}
      </ul>
      <p className="total">Total: {format${i}(total)}</p>
    </section>
  );
}
`;
}

/** A 16 × 16 PNG, well under the rule's 4 KiB threshold. */
function tiny(seed) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, "latin1");
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const raw = Buffer.alloc((16 * 3 + 1) * 16, 40 + seed * 50);
  for (let y = 0; y < 16; y++) raw[y * 49] = 0;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(16, 0);
  header.writeUInt32BE(16, 4);
  header.set([8, 2], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
