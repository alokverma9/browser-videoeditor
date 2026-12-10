#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/apps/web/src/wasm/pkg"
WASM_TARGET="$ROOT_DIR/target/wasm32-unknown-unknown/release/ff_wasm.wasm"

echo "Building ff-wasm (wasm32-unknown-unknown, release)..."
cargo build --manifest-path "$ROOT_DIR/Cargo.toml" -p ff-wasm --target wasm32-unknown-unknown --release

mkdir -p "$OUT_DIR"
rm -rf "${OUT_DIR:?}/"*

echo "Running wasm-bindgen..."
wasm-bindgen --target web --out-dir "$OUT_DIR" "$WASM_TARGET"

echo "Optimizing with wasm-opt..."
wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int \
  "$OUT_DIR/ff_wasm_bg.wasm" -o "$OUT_DIR/ff_wasm_bg.wasm"

SIZE_BYTES=$(wc -c < "$OUT_DIR/ff_wasm_bg.wasm")
echo "WASM build complete: $OUT_DIR/ff_wasm_bg.wasm (${SIZE_BYTES} bytes)"
