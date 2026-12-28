// Pinned, local builds. Compiler downloads and intermediates stay out of
// the package, in bench/node_modules/.engines. See README.md for prerequisites.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build, digest, here, provenance, sources, stage } from "./lab.js";

const hosts = {
  "darwin-arm64": ["macos-arm64", "d480f13c805a11a829297fd5dcc9cb0cef71fbcbbacae87725dd3edaabdbe566",
    "a64-macos", "d96bbd240e80345edba86c61dd2a474fac6a87b543df386fc92f0a9bd8c8deba"],
  "linux-x64": ["linux-x86_64", "0c5e90877eda2a174500dbe02f37b35b0c5e771a7e60919b3eb42cb517fd7e84",
    "x64-linux", "aa745a5c199ed656c109e4dc41fb6d251168a2a8b29cbc4eab0aae382271665c"],
  "linux-arm64": ["linux-arm64", "68a0dd09f4386ee8a39c4120857e015fc94afa1830ca98341bb7a0fb294b2249",
    "a64-linux", "fec8eab0f11e528699080b9fb5a4b015d2828ad5bbcffb417e34193aec99351f"],
};
const host = hosts[process.platform + "-" + process.arch];
assert.ok(host, "Build on Apple silicon or Linux x64/arm64");
const [bloodHost, bloodHash, ftlcHost, ftlcHash] = host;
const bloodVersion = "0.0.25";
const ftlcVersion = "0.4.28";
const revision = "17864652475cad8da4daf2b5b71571fd75eecd27";
const triple = "wasm32-unknown-unknown";
const run = (cmd, args, cwd = build, env = {}) => execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });
const read = (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8" }).trim();
const rust = read("rustc", "-Vv");
const sysroot = read("rustc", "--print", "sysroot");
const native = /^host: (.+)$/m.exec(rust)[1];
const bin = join(sysroot, "lib/rustlib", native, "bin");
const cc = process.env.BLOOD_CC || read("which", "clang");
const ld = process.env.BLOOD_WASM_LD || join(bin, "gcc-ld/wasm-ld");

mkdirSync(build, { recursive: true });
const work = mkdtempSync(join(build, "source-"));
try {
  const tools = { blood: bloodVersion, ftlc: ftlcVersion, ftlcSource: revision, slimdeer: provenance.source.revision,
    rust: rust.split("\n")[0], clang: read(cc, "--version").split("\n")[0] };
  const bloodName = "blood-" + bloodVersion + "-" + bloodHost + ".tar.gz";
  const blood = unpack(download(bloodName, "https://github.com/anomalyco/blood/releases/download/v" + bloodVersion + "/" + bloodName, bloodHash), "blood", 0);
  const ftlc = download("ftlc-" + ftlcHost, "https://rysana.com/ftlc/releases/" + ftlcVersion + "/ftlc-" + ftlcHost, ftlcHash);
  chmodSync(ftlc, 0o755);
  const source = unpack(download("ftlc-pin.tar.gz", "https://codeload.github.com/rysana-os/ftlc/tar.gz/" + revision,
    "c6a35627fa7662cf9be22f834262ce8b57a0eea2c61019c0d608325890dde9c5"), "ftlc");
  const upstream = unpack(download("slimdeer.tar.gz", "https://codeload.github.com/heydeer/slimdeer/tar.gz/" + tools.slimdeer,
    "303370ce54eabc7cf0c219014b4663a5b1855d5b0e7193b4829b63d87711d76c"), "slimdeer");
  assert.equal(digest(join(upstream, "Cargo.lock")), provenance.source.cargoLockSha256);

  // FTLC has a separate compiler per target. Build the WASI cross-compiler
  // with the release compiler following upstream's docs/build.md.
  const flags = ["-std=c++23", "-O3", "-DFTL_ARCH_WASM32", "-DFTL_OS_WASI", "-Isrc", "-Ibuild/gen"];
  mkdirSync(join(source, "build/gen"), { recursive: true });
  run(ftlc, ["-std=c++23", "-O3", "src/tools/mkembed.cpp", "-o", "build/mkembed"], source);
  run("./build/mkembed", ["src", "build/gen", "wasm32-wasi"], source);
  run(ftlc, [...flags, "src/tools/mkimage.cpp", "-o", "build/mkimage"], source);
  run("./build/mkimage", ["build/gen/libimage.bin", "build/gen/libimage_embed.cpp"], source);
  run(ftlc, [...flags, "src/unity.cpp", "-static", "-o", "build/cross"], source);
  run(join(source, "build/cross"), ["-O3", "-Wall", "-Wextra", "-mexec-model=reactor", "-Wl,--export=malloc,--export=free",
    join(here, "ftlc.c"), "-o", join(build, "ftlc.wasm")]);

  run(join(blood, "blood"), ["build", "deer.run", "--emit", "cdylib", "--target", triple, "--release", "--opt", "3",
    "-o", join(build, "blood.wasm")], join(here, "blood"), { BLOOD_CC: cc, BLOOD_WASM_LD: ld });

  // Access private metadata and codec helpers only in this disposable
  // tree. Each bridge offers one encode per requested quality.
  for (const codec of ["jpeg", "webp", "avif"]) {
    const bridge = codec === "jpeg" ? "codecs.rs" : codec + ".rs";
    copyFileSync(join(here, bridge), join(upstream, "src/" + codec + "-lab.rs"));
    appendFileSync(join(upstream, "src/" + codec + ".rs"), '\n#[path = "' + codec + '-lab.rs"] pub(crate) mod lab;\n');
  }
  // Cargo's C build scripts cache absolute include paths into this tree.
  const target = join(work, "cargo");
  const ar = process.env.AR_wasm32_unknown_unknown || (existsSync(join(bin, "llvm-ar")) ? join(bin, "llvm-ar")
    : join(component("llvm-tools-preview", native), "lib/rustlib", native, "bin/llvm-ar"));
  const std = existsSync(join(sysroot, "lib/rustlib", triple)) ? sysroot : component("rust-std", triple);
  const rustFlags = ["--sysroot=" + std, "--remap-path-prefix=" + upstream + "=/slimdeer"];
  run("cargo", ["rustc", "--locked", "--release", "--target", triple, "--target-dir", target, "-p", "slimdeer",
    "--no-default-features", "--features", "jpeg,webp,avif,freestanding,oxipng", "--lib", "--crate-type", "cdylib", "--", "-C", "strip=symbols"],
    upstream, { CC_wasm32_unknown_unknown: cc, AR_wasm32_unknown_unknown: ar, CARGO_ENCODED_RUSTFLAGS: rustFlags.join("\x1f") });
  copyFileSync(join(target, triple, "release/slimdeer.wasm"), join(build, "codecs.wasm"));
  const modules = Object.fromEntries(["blood.wasm", "ftlc.wasm", "codecs.wasm"].map((file) => [file, digest(join(build, file))]));
  writeFileSync(join(build, "build.json"), JSON.stringify({ tools, sources: sources(), modules }, null, 2) + "\n");
  console.log(modules);
  const plugins = join(build, "plugins");
  stage(plugins);
  console.log("Local plugin builds in " + plugins);
} finally {
  rmSync(work, { recursive: true, force: true });
}

// If missing, unpack the components matching the local rustup toolchain
// without changing it. Use rustup's own release manifest and SHA-256 pins.
function component(pkg, arch) {
  const toml = readFileSync(join(sysroot, "lib/rustlib/multirust-channel-manifest.toml"), "utf8");
  const entry = toml.split("[pkg." + pkg + ".target." + arch + "]\n")[1]?.split("\n[")[0];
  const url = /^xz_url = "(https:\/\/static\.rust-lang\.org\/dist\/[^"]+)"/m.exec(entry)?.[1];
  const sha = /^xz_hash = "([0-9a-f]{64})"/m.exec(entry)?.[1];
  assert.ok(url && sha, "Missing rustup manifest entry for " + pkg + " on " + arch);
  const file = download(url.split("/").at(-1), url, sha);
  return join(unpack(file, pkg), pkg === "rust-std" ? pkg + "-" + arch : pkg);
}

function download(name, url, sha) {
  const file = join(build, name);
  if (!existsSync(file)) {
    const part = join(work, name);
    run("curl", ["-fsSL", "--retry", "3", "--proto", "=https", "-o", part, url]);
    assert.equal(digest(part), sha, name);
    renameSync(part, file);
  }
  assert.equal(digest(file), sha, "Unexpected checksum for " + file);
  return file;
}

function unpack(file, name, strip = 1) {
  const dir = join(work, name);
  mkdirSync(dir);
  run("tar", ["-xf", file, "--strip-components=" + strip, "-C", dir]);
  return dir;
}
