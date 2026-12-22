import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { marked } from "../src/marker.js";
import { belowReview, checkCommand, printable, quote, restoreCommand, reviewCommand, runner, seeFirst, shrinkCommand, size, smaller } from "../src/text.js";
import { board, project, slimdeer } from "./helpers.js";

test("a size moves to the next unit when its rounding reaches 1000", () => {
  const cases = [
    [999, "999 B"], [1000, "1.0 kB"], [4096, "4.1 kB"], [9949, "9.9 kB"], [9960, "10 kB"], [10_000, "10 kB"],
    [999_499, "999 kB"], [999_500, "1.0 MB"], [999_999, "1.0 MB"], [8_164_066, "8.2 MB"],
    [999_949_999, "999.9 MB"], [999_950_000, "1.0 GB"], [1_234_567_890, "1.2 GB"],
  ];
  for (const [bytes, text] of cases) assert.equal(size(bytes), text, `${bytes}`);
});

test("a percentage says 100 only when nothing is left, and 0 only when nothing is saved", () => {
  assert.equal(smaller(100_000, 30_000), 70);
  assert.equal(smaller(100_000, 400), 99);
  assert.equal(smaller(100_000, 0), 100);
  assert.equal(smaller(100_000, 99_700), 1);
  assert.equal(smaller(100_000, 100_000), 0);
  assert.equal(smaller(100_000, 99_400), 1);
  assert.equal(smaller(100_000, 99_500), 1);
});

test("Windows fix commands use literal PowerShell arguments when a path needs quoting", () => {
  assert.equal(quote("$name's %PATH% `image.png", "win32"), "'$name''s %PATH% `image.png'");
  assert.equal(quote("@image.png", "win32"), "'@image.png'");
  // only a leading @ splats: React Native's scale variants run from cmd.exe and PowerShell alike
  assert.deepEqual(shrinkCommand(["assets/icon@3x.png"], undefined, "win32"), { text: "npx oxlint-plugin-slimdeer assets/icon@3x.png", shell: "" });
  assert.equal(quote("left‘right’low‚reversed‛.png", "win32"), "'left‘‘right’’low‚‚reversed‛‛.png'");
  assert.equal(quote("one,two.png", "win32"), "'one,two.png'");
  assert.equal(shrinkCommand(["public/hero.png"], 90, "win32").text, "npx oxlint-plugin-slimdeer public/hero.png --target 90");
  assert.equal(shrinkCommand(["-image.png"], undefined, "win32").text, "npx oxlint-plugin-slimdeer ./-image.png");
  const command = shrinkCommand(["public/$name's %PATH%.png"], 90, "win32");
  assert.equal(command.shell, " in PowerShell");
  assert.match(command.text, /^& /);
  assert.match(command.text, / 'public\/\$name''s %PATH%\.png' --target 90$/);
  assert.doesNotMatch(command.text, /npx/);
});

test("the command that puts a kept original back is cp, or Copy-Item in PowerShell, quoted for that shell", () => {
  const kept = "node_modules/.cache/slimdeer/originals/5d1c0f2a9b3e7c44/team.jpg";
  assert.deepEqual(restoreCommand(kept, "public/team.jpg", "linux"), { text: `cp ${kept} public/team.jpg`, shell: "" });
  assert.deepEqual(restoreCommand(kept, "public/team.jpg", "win32"), { text: `Copy-Item -LiteralPath ${kept} -Destination public/team.jpg`, shell: " in PowerShell" });
  assert.equal(restoreCommand("o/it's [a] *x*.png", "-it's [a] *x*.png", "darwin").text, `cp 'o/it'\\''s [a] *x*.png' './-it'\\''s [a] *x*.png'`);
  assert.equal(restoreCommand("o/it's [a] $x.png", "public/it's [a] $x.png", "win32").text, "Copy-Item -LiteralPath 'o/it''s [a] $x.png' -Destination 'public/it''s [a] $x.png'");
});

test("the --check command it prints picks its shell the same way", () => {
  assert.deepEqual(checkCommand(["packages/docs", "packages/web"], {}, "win32"), { text: "npx oxlint-plugin-slimdeer --check packages/docs packages/web", shell: "" });
  const command = checkCommand(["packages/my app"], { target: 90 }, "win32");
  assert.equal(command.shell, " in PowerShell");
  assert.match(command.text, /^& .+ --check 'packages\/my app' --target 90$/);
  assert.doesNotMatch(command.text, /npx/);
  assert.equal(checkCommand(["packages/my app"], {}, "linux").text, "npx oxlint-plugin-slimdeer --check 'packages/my app'");
  // options at their defaults are left out; values are quoted as values, not as paths
  const options = { exclude: ["**/fixtures/**", "-old.png"], cacheDir: ".slimdeer", minSavedBytes: 4096, minSavedPercent: 30 };
  assert.equal(checkCommand(["packages/web"], options, "linux").text, "npx oxlint-plugin-slimdeer --check packages/web --exclude '**/fixtures/**' --exclude -old.png --cache-dir .slimdeer --min-saved-percent 30");
  // cmd.exe would keep the quotes, so a quoted pattern needs PowerShell
  assert.equal(checkCommand(["packages/web"], options, "win32").shell, " in PowerShell");
});

test("on Windows, paths and patterns typed with backslashes are printed with forward slashes", () => {
  // so cmd.exe runs them too, and no quoted one ends in a backslash, which Windows PowerShell 5.1 garbles
  assert.deepEqual(checkCommand(["public\\images"], { exclude: ["src\\legacy"], cacheDir: ".cache\\slimdeer" }, "win32"), { text: "npx oxlint-plugin-slimdeer --check public/images --exclude src/legacy --cache-dir .cache/slimdeer", shell: "" });
  assert.match(reviewCommand([".\\my images\\"], {}, "win32").text, / --review '\.\/my images\/'$/);
  // and in a command printed there for a POSIX shell (a Windows runner's job summary); elsewhere a
  // backslash is part of a name
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  for (const [running, command] of [["win32", "npx oxlint-plugin-slimdeer --review apps/web --cache-dir .cache/slimdeer"], ["linux", "npx oxlint-plugin-slimdeer --review 'apps\\web' --cache-dir '.cache\\slimdeer'"]]) {
    Object.defineProperty(process, "platform", { ...platform, value: running });
    try {
      assert.equal(reviewCommand(["apps\\web"], { cacheDir: ".cache\\slimdeer" }, "linux").text, command);
    } finally {
      Object.defineProperty(process, "platform", platform);
    }
  }
});

test("the --review command it prints takes the paths and options as the --check one does", () => {
  const options = { exclude: ["**/fixtures/**"], cacheDir: ".slimdeer", minSavedBytes: 1000, minSavedPercent: 10, target: 80 };
  assert.equal(reviewCommand(["public", "src"], options, "linux").text, "npx oxlint-plugin-slimdeer --review public src --exclude '**/fixtures/**' --cache-dir .slimdeer --min-saved-bytes 1000 --target 80");
  assert.deepEqual(reviewCommand([], {}, "linux"), { text: "npx oxlint-plugin-slimdeer --review", shell: "" });
  const windows = reviewCommand(["my app"], {}, "win32");
  assert.equal(windows.shell, " in PowerShell");
  assert.match(windows.text, /^& .+ --review 'my app'$/);
});

test("the commands for WebP and AVIF copies end in --format, after the target, for each platform's shell", () => {
  for (const platform of ["linux", "darwin", "win32"]) {
    assert.deepEqual(shrinkCommand(["public/hero.png", "src/assets/diagram.png"], undefined, platform, "webp"), { text: "npx oxlint-plugin-slimdeer public/hero.png src/assets/diagram.png --format webp", shell: "" });
    assert.equal(shrinkCommand(["public/hero.png"], 87, platform, "avif").text, "npx oxlint-plugin-slimdeer public/hero.png --target 87 --format avif");
    assert.deepEqual(reviewCommand([], { format: "webp" }, platform), { text: "npx oxlint-plugin-slimdeer --review --format webp", shell: "" });
    const options = { format: "avif", target: 80, exclude: ["public/originals"], minSavedBytes: 1000 };
    assert.equal(checkCommand(["packages/web"], options, platform).text, "npx oxlint-plugin-slimdeer --check packages/web --exclude public/originals --min-saved-bytes 1000 --target 80 --format avif");
    // without a format, as before
    assert.equal(shrinkCommand(["public/hero.png"], 87, platform).text, "npx oxlint-plugin-slimdeer public/hero.png --target 87");
  }
  assert.equal(shrinkCommand(["public/my hero.png"], undefined, "linux", "webp").text, "npx oxlint-plugin-slimdeer 'public/my hero.png' --format webp");
  for (const command of [shrinkCommand(["public/my hero.png"], undefined, "win32", "webp"), reviewCommand(["my app"], { format: "webp" }, "win32")]) {
    assert.equal(command.shell, " in PowerShell");
    assert.match(command.text, /^& .+ '(public\/my hero\.png|my app)' --format webp$/);
  }
});

test("an image to see first is a lossy result below quality 80 as it's shown, and a line says how many", () => {
  // 79.5 shows as 80; a result with no outcome is lossy, as the summary's entries and --check's copies are
  assert.deepEqual([79.4, 79.5, 80, 64].map((score) => seeFirst({ outcome: "hit", score })), [true, false, false, true]);
  assert.equal(seeFirst({ score: 76 }), true);
  for (const outcome of ["lossless", "exact"]) assert.equal(seeFirst({ outcome, score: 70 }), false);
  assert.deepEqual([[0, 1], [1, 1], [0, 5], [1, 5], [4, 5], [2, 2], [5, 5]].map(([low, total]) => belowReview(low, total)), [
    "",
    " (below quality 80)",
    "",
    " (1 below quality 80)",
    " (4 below quality 80)",
    " (both below quality 80)",
    " (all below quality 80)",
  ]);
});

test("a line for a terminal shows each control character as one replacement character", () => {
  assert.equal(printable("public/a\x1b[31mred\x07\nline.png: ok"), "public/a\uFFFD[31mred\uFFFD\uFFFDline.png: ok");
  assert.equal(printable("tab\there"), "tab\uFFFDhere");
  assert.equal(printable("café → 首页.png"), "café → 首页.png");
});

test("a name's control characters go in a command as escapes, never as the U+FFFD a line shows", () => {
  // printed as U+FFFD, the command would name another file, maybe one left out on purpose
  assert.equal(quote("public/logo\nx.png", "linux"), "public/logo$'\\x0a'x.png");
  // a run of them in one escape, a C1 control as its two UTF-8 bytes, and the rest quoted as usual
  assert.equal(quote("-\x1b[31m\x07\u0085.png", "darwin"), "./-$'\\x1b''[31m'$'\\x07\\xc2\\x85'.png");
  const command = shrinkCommand(["public/it's\n.png"], 90, "linux").text;
  assert.equal(command, "npx oxlint-plugin-slimdeer 'public/it'\\''s'$'\\x0a'.png --target 90");
  assert.equal(printable(command), command);
  // PowerShell and cmd.exe read no $'..' (NTFS allows DEL and C1 controls in a name)
  assert.doesNotMatch(quote("a\x7f\u0085.png", "win32"), /\$'/);
});

// the shells people paste a command into; -f: zsh without the user's startup files
for (const [shell, ...flags] of [["bash"], ["zsh", "-f"]]) {
  const skip = process.platform === "win32" ? "commands on Windows are for PowerShell" : spawnSync(shell, [...flags, "-c", ":"]).error && `no ${shell} here`;
  test(`${shell} reads a quoted name with control characters back as that name`, { skip }, () => {
    // zsh reads a word's leading = as a command's path (=x.png: "x.png not found"), and no other =
    for (const name of ["public/a\x1b[31mred\x07\nline.png", "-\x7f\u0085.png", "caf\u00e9 \t$HOME`x`.png", "=x.png", "a=b,c@2x.png"]) {
      const run = spawnSync(shell, [...flags, "-c", `printf %s ${quote(name, process.platform)}`], { encoding: "utf8" });
      assert.equal(run.stdout, name.startsWith("-") ? `./${name}` : name);
    }
  });
}

for (const shell of ["powershell.exe", "pwsh.exe"]) {
  test(`${shell}: generated Windows commands preserve shell metacharacters without evaluating them`, { skip: process.platform !== "win32" }, () => {
    const dir = project({ images: ["src/assets/crystal-ball.png"] });
    const file = "$(ni injected.txt) %SLIMDEER_TEST% !bang! `tick & quote'‘’‚‛,comma.png";
    writeFileSync(join(dir, file), readFileSync(join(dir, "src/assets/crystal-ball.png")));
    const command = shrinkCommand([file]);
    const run = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command", command.text], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, SLIMDEER_TEST: "expanded" },
      timeout: 60_000,
    });
    assert.equal(run.status, 0, `${run.error ?? ""}\n${run.stderr}\n${run.stdout}`);
    assert.equal(marked(readFileSync(join(dir, file))), true);
    assert.equal(existsSync(join(dir, "injected.txt")), false);
  });

  test(`${shell}: the command that puts a kept original back copies it over the image, names as they are`, { skip: process.platform !== "win32" }, () => {
    const dir = project({ images: [] });
    // [a] as a wildcard would also match a.png, and $x and `t would be read in double quotes
    const image = "public/it's [a] $x `t.png";
    const kept = "node_modules/.cache/slimdeer/originals/5d1c0f2a9b3e7c44/it's [a] $x `t.png";
    mkdirSync(join(dir, dirname(kept)), { recursive: true });
    mkdirSync(join(dir, "public"));
    writeFileSync(join(dir, kept), "original");
    writeFileSync(join(dir, image), "shrunk");
    writeFileSync(join(dir, "public/a.png"), "other");
    const run = spawnSync(shell, ["-NoProfile", "-NonInteractive", "-Command", restoreCommand(kept, image).text], { cwd: dir, encoding: "utf8", timeout: 60_000 });
    assert.equal(run.status, 0, `${run.error ?? ""}\n${run.stderr}\n${run.stdout}`);
    assert.equal(readFileSync(join(dir, image), "utf8"), "original");
    assert.equal(readFileSync(join(dir, "public/a.png"), "utf8"), "other");
    assert.equal(readFileSync(join(dir, kept), "utf8"), "original");
  });
}

test("where a project pins another package manager, which npm refuses npx for, commands start with that one", () => {
  const pins = (packageManager, more) => JSON.stringify({ devEngines: { packageManager }, ...more });
  const starts = (files, folder = ".", installed = false) => {
    const dir = project({ images: [], files: { ...files, ...(installed && { "node_modules/.bin/oxlint-plugin-slimdeer": "" }) } });
    mkdirSync(join(dir, folder), { recursive: true });
    return runner({}, join(dir, folder)).replace(/ oxlint-plugin-slimdeer$/, "");
  };
  // as pnpm 12's init writes it, before the plugin is installed and after
  const pnpm = { name: "pnpm", version: "12.30.1", onFail: "download" };
  assert.equal(starts({ "package.json": pins(pnpm) }), "pnpm dlx");
  assert.equal(starts({ "package.json": pins(pnpm) }, "src", true), "pnpm exec");
  assert.equal(starts({ "package.json": pins({ name: "yarn" }) }), "yarn dlx");
  assert.equal(starts({ "package.json": pins({ name: "yarn" }) }, ".", true), "yarn");
  assert.equal(starts({ "package.json": pins({ name: "bun" }) }), "bunx");
  assert.equal(starts({ "package.json": pins([{ name: "pnpm" }, { name: "yarn" }]) }), "pnpm dlx");
  // where npm runs it: a pin that only warns, npm among them, or the packageManager field alone
  for (const packageManager of [{ ...pnpm, onFail: "warn" }, [{ name: "npm" }, pnpm], { name: "npm", version: "11" }, [], null, "pnpm", { name: "constructor" }]) {
    assert.equal(starts({ "package.json": pins(packageManager) }), "npx", JSON.stringify(packageManager));
  }
  assert.equal(starts({ "package.json": '{"packageManager":"pnpm@12.30.1"}' }, ".", true), "npx");
  // a package goes by the root that lists its workspaces, or by its own package.json
  const packages = (more) => ({ "package.json": pins({ name: "bun" }, more), "packages/web/package.json": "{}" });
  assert.equal(starts(packages({ workspaces: ["packages/*"] }), "packages/web"), "bunx");
  assert.equal(starts(packages(), "packages/web"), "npx");

  const dir = project({ images: [], files: { "package.json": pins(pnpm), "a.png": board(1) } });
  const check = slimdeer(dir, "--check");
  assert.equal(check.status, 1, check.stderr);
  assert.match(check.stdout, /, run: pnpm dlx oxlint-plugin-slimdeer --review$/m);
  assert.match(check.stdout, /, run: pnpm dlx oxlint-plugin-slimdeer a\.png$/m);
  assert.doesNotMatch(check.stdout, /npx/);
  assert.match(slimdeer(dir, "--flagged").stderr, /lint in this folder first \(pnpm exec oxlint, /);
});
