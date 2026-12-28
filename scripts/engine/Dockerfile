FROM amazonlinux:2023@sha256:b156298161e9ab6392cda59081d016866601f7213a28ec21270d3a75c72f2170

RUN dnf --releasever=2023.12.20261021 install -y \
      gcc gcc-c++ glibc-devel tar gzip xz findutils \
    && dnf clean all

ARG BLOOD_VERSION
ARG BLOOD_SHA256
COPY install-tools.sh /install-tools.sh
RUN sh /install-tools.sh
ENV PATH="/opt/rust/bin:/opt/blood:${PATH}" \
    CARGO_HOME=/opt/cargo \
    CC_wasm32_unknown_unknown=/opt/wasi-sdk-34.0-x86_64-linux/bin/clang \
    AR_wasm32_unknown_unknown=/opt/wasi-sdk-34.0-x86_64-linux/bin/llvm-ar \
    BLOOD_CC=/opt/wasi-sdk-34.0-x86_64-linux/bin/clang \
    BLOOD_WASM_LD=/opt/wasi-sdk-34.0-x86_64-linux/bin/wasm-ld \
    SOURCE_DATE_EPOCH=1793333636 \
    TZ=UTC \
    LC_ALL=C

ARG SOURCE_REVISION
ARG SOURCE_SHA256
ARG CARGO_LOCK_SHA256
RUN curl --fail --location --retry 3 --proto '=https' --tlsv1.2 \
      "https://codeload.github.com/heydeer/slimdeer/tar.gz/$SOURCE_REVISION" -o /slimdeer.tar.gz \
    && echo "$SOURCE_SHA256  /slimdeer.tar.gz" | sha256sum -c - \
    && mkdir /source && tar -xzf /slimdeer.tar.gz --strip-components=1 -C /source \
    && echo "$CARGO_LOCK_SHA256  /source/Cargo.lock" | sha256sum -c - \
    && cd /source && cargo fetch --locked

RUN dnf --releasever=2023.12.20261021 install -y patch && dnf clean all
COPY build.sh /build.sh
COPY codecs/ /codecs/
COPY blood/ /blood/
ENTRYPOINT ["sh", "/build.sh"]
