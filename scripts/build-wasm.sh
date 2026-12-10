#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/apps/web/src/wasm/pkg"
MODE="${1:-release}"
MAX_WASM_BYTES="${FF_WASM_MAX_BYTES:-1048576}"

mkdir -p "$OUT_DIR"
rm -rf "${OUT_DIR:?}/"*

if [ "$MODE" = "--dev" ] || [ "$MODE" = "dev" ]; then
  WASM_TARGET="$ROOT_DIR/target/wasm32-unknown-unknown/debug/ff_wasm.wasm"
  echo "Building ff-wasm (wasm32-unknown-unknown, dev with debuginfo)..."
  cargo build --manifest-path "$ROOT_DIR/Cargo.toml" -p ff-wasm --target wasm32-unknown-unknown

  echo "Running wasm-bindgen (dev + debug symbols)..."
  wasm-bindgen --target web --debug --keep-debug --out-dir "$OUT_DIR" "$WASM_TARGET"

  SIZE_BYTES=$(wc -c < "$OUT_DIR/ff_wasm_bg.wasm")
  echo "WASM dev build complete: $OUT_DIR/ff_wasm_bg.wasm (${SIZE_BYTES} bytes)"
  exit 0
fi

WASM_TARGET="$ROOT_DIR/target/wasm32-unknown-unknown/release/ff_wasm.wasm"
echo "Building ff-wasm (wasm32-unknown-unknown, release)..."
cargo build --manifest-path "$ROOT_DIR/Cargo.toml" -p ff-wasm --target wasm32-unknown-unknown --release

echo "Running wasm-bindgen..."
wasm-bindgen --target web --out-dir "$OUT_DIR" "$WASM_TARGET"

RAW_BYTES=$(wc -c < "$OUT_DIR/ff_wasm_bg.wasm")

echo "Optimizing with wasm-opt (-Oz)..."
wasm-opt -Oz --enable-bulk-memory --enable-nontrapping-float-to-int \
  "$OUT_DIR/ff_wasm_bg.wasm" -o "$OUT_DIR/ff_wasm_bg.wasm"

OPT_BYTES=$(wc -c < "$OUT_DIR/ff_wasm_bg.wasm")
GZIP_BYTES=$(gzip -c "$OUT_DIR/ff_wasm_bg.wasm" | wc -c)

echo "WASM size report:"
echo "  pre-opt : ${RAW_BYTES} bytes"
echo "  wasm-opt: ${OPT_BYTES} bytes (budget: ${MAX_WASM_BYTES} bytes)"
echo "  gzip    : ${GZIP_BYTES} bytes"

if [ "$OPT_BYTES" -gt "$MAX_WASM_BYTES" ]; then
  echo "ERROR: WASM binary (${OPT_BYTES} bytes) exceeds budget (${MAX_WASM_BYTES} bytes)." >&2
  exit 1
fi

echo "WASM build complete: $OUT_DIR/ff_wasm_bg.wasm"
