// A second corpus held out of palette tuning. Keep the asset selection
// and Git blob verification in the existing public-project trial harness.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { hash, root } from "./lab.js";

export function trialImages() {
  execFileSync(process.execPath, [join(root, "bench/trials.js"), "--fetch-only"], { stdio: "inherit" });
  const projects = JSON.parse(readFileSync(join(root, "bench/trial-images.json")));
  return projects.flatMap(({ id, files }) => files.map((file) => {
    const path = join(root, "bench/.images/trials", id, file.path);
    return { name: id + "/" + file.path, path, sha256: hash(readFileSync(path)) };
  }));
}

export function trialApp(cwd, images) {
  mkdirSync(join(cwd, "assets"), { recursive: true });
  let changed;
  images.forEach(({ path }, i) => {
    const file = "assets/" + basename(path);
    copyFileSync(path, join(cwd, file));
    if (!changed && file.endsWith(".png")) changed = join(cwd, file);
    writeFileSync(join(cwd, "Card" + i + ".jsx"), `import image from "./${file}";\nexport default () => <img src={image} alt="" />;\n`);
  });
  writeFileSync(join(cwd, "package.json"), '{"private":true,"type":"module"}\n');
  for (const name of [".oxlintrc.json", ".oxlintrc.base.json"]) {
    writeFileSync(join(cwd, name), '{"plugins":["react","typescript","oxc"],"rules":{}}\n');
  }
  return { files: images.length, measurable: images.length, changed, replacement: join(root, "example/src/assets/crystal-ball.png") };
}
