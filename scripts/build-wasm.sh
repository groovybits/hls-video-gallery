#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
if [ -n "${TARGET_SYSROOT:-}" ]; then set -- --sysroot "$TARGET_SYSROOT"; else set --; fi
rustc --edition=2021 --target wasm32-unknown-unknown "$@" --crate-type cdylib -C opt-level=s -C strip=symbols -C panic=abort -C lto -C link-arg=--max-memory=2097152 -o web/catalog.wasm src/catalog.rs
chmod 644 web/catalog.wasm
