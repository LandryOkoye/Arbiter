#!/usr/bin/env bash
set -euo pipefail

# Protocol 30 Soroban Wasm size cap: 128 KiB (131,072 bytes)
MAX_BYTES=131072
SEARCH_DIR="${1:-contracts/soroban/target}"

if [[ ! -d "$SEARCH_DIR" ]]; then
  echo "No Soroban build directory found at $SEARCH_DIR — skipping Wasm size check."
  exit 0
fi

mapfile -t WASM_FILES < <(find "$SEARCH_DIR" -path "*/release/*.wasm" -not -path "*/deps/*" | sort)

if [[ ${#WASM_FILES[@]} -eq 0 ]]; then
  echo "No release .wasm artifacts found under $SEARCH_DIR — skipping."
  exit 0
fi

failed=0
for file in "${WASM_FILES[@]}"; do
  size=$(wc -c < "$file")
  pct=$(awk "BEGIN { printf \"%.1f\", ($size / $MAX_BYTES) * 100 }")
  if (( size > MAX_BYTES )); then
    echo "FAIL  $file: ${size} bytes (${pct}% of 128 KiB cap — EXCEEDS LIMIT)"
    failed=1
  else
    echo "PASS  $file: ${size} bytes (${pct}% of 128 KiB cap)"
  fi
done

exit "$failed"
