#!/bin/sh
set -eu

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

install_rust() {
  component=$1
  checksum=$2
  curl --fail --location --retry 3 --proto '=https' --tlsv1.2 \
    "https://static.rust-lang.org/dist/2026-10-15/$component.tar.xz" -o component.tar.xz
  echo "$checksum  component.tar.xz" | sha256sum -c -
  tar -xf component.tar.xz
  sh "$component/install.sh" --prefix=/opt/rust --disable-ldconfig
}

install_rust rustc-1.99.1-x86_64-unknown-linux-gnu 2ff05ff9c08a90861e7f6e4065b40a8b87463b4576186fd613871c3e37f2091f
install_rust cargo-1.99.1-x86_64-unknown-linux-gnu 53f3521949404d595efb06a55c12c5658d4ed1c75566f33d3d514eaebe70bd8a
install_rust rust-std-1.99.1-x86_64-unknown-linux-gnu 109b074225bf5b9ea3820890876bfdf4ed161adbfaf94b2b4b5984c85ee5d958
install_rust rust-std-1.99.1-wasm32-unknown-unknown 5f628f857dd00a8aa3fcac2e275665d2782066a5795274ed124c5b560f46423c

curl --fail --location --retry 3 --proto '=https' --tlsv1.2 \
  "https://github.com/anomalyco/blood/releases/download/v$BLOOD_VERSION/blood-$BLOOD_VERSION-linux-x86_64.tar.gz" -o blood.tar.gz
echo "$BLOOD_SHA256  blood.tar.gz" | sha256sum -c -
mkdir -p /opt/blood
tar -xzf blood.tar.gz -C /opt/blood
# clang and llvm-ar that target wasm32, for the C code (libdeflate, libwebp, mozjpeg, libaom): the
# LLVM 23 that slimdeer's own build uses (web/vercel-build.sh). Upstream says Amazon Linux's clang 15
# builds libaom's SIMD into code that writes other AVIF files.
curl --fail --location --retry 3 --proto '=https' --tlsv1.2 \
  https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-34/wasi-sdk-34.0-x86_64-linux.tar.gz -o wasi-sdk.tar.gz
echo 'b761e3a0721dbae9c09a0059e5fdb2bf917d1b4a8a7b430fb3b5aafb0984b2c4  wasi-sdk.tar.gz' | sha256sum -c -
tar -xzf wasi-sdk.tar.gz -C /opt
/opt/rust/bin/rustc --version
/opt/blood/blood --version
/opt/wasi-sdk-34.0-x86_64-linux/bin/clang --version
