#!/bin/sh
set -eu

# No network access or target artifacts from a previous build.
build=$1
mkdir "$build"
cp -a /source/. "$build/"
cp -a /blood "$build/blood"
cd "$build/blood"
blood build deer.run --emit cdylib --target wasm32-unknown-unknown --release --opt 3 -o /output/blood.wasm
cat /opt/blood/LICENSE /opt/blood/THIRD-PARTY-NOTICES.md /opt/blood/UNICODE-LICENSE.txt > /output/BLOOD_LICENSE.txt

# Only this private copy of the codec library gets the low-level exports.
cd "$build"
patch --fuzz=0 -p1 < /codecs/apng.patch
patch --fuzz=0 -p1 < /codecs/search.patch
cp /codecs/ssim_stream.rs src/ssim_stream.rs
printf '\npub(crate) mod ssim_stream;\n' >> src/lib.rs
for module in jpeg webp avif; do
  file=$module
  if [ "$module" = jpeg ]; then file=codecs; fi
  cp "/codecs/$file.rs" "src/$module-bridge.rs"
  printf '\n#[path = "%s-bridge.rs"] pub(crate) mod bridge;\n' "$module" >> "src/$module.rs"
done

export CARGO_TARGET_DIR=/target
export RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$build=/src --remap-path-prefix=/opt/cargo=/rust"
export CFLAGS_wasm32_unknown_unknown="-msimd128 -ffile-prefix-map=$build=/src -ffile-prefix-map=/opt/cargo=/rust"
cargo rustc --frozen --release --target wasm32-unknown-unknown -p slimdeer \
  --no-default-features --features jpeg,webp,avif,freestanding,oxipng \
  --lib --crate-type cdylib -- -C strip=symbols
cp /target/wasm32-unknown-unknown/release/slimdeer.wasm /output/codecs.wasm
cp web/THIRD_PARTY_LICENSES.txt /output/
chmod 0644 /output/*.wasm
