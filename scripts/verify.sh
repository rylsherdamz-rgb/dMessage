#!/usr/bin/env bash
# Builds the contracts and compares them with the hashes in deployment.json.
# Hashes depend on the exact compiler and target, so both are fixed here to what
# reproduced a deployed contract. New deployments use wasm32v1-none (deploy.sh).
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLCHAIN=1.96.0
TARGET=wasm32-unknown-unknown
WASM_DIR="$REPO_DIR/contracts/gasless/target/$TARGET/release"

rustup toolchain install "$TOOLCHAIN" --profile minimal --target "$TARGET"
CARGO_TARGET_DIR="$REPO_DIR/contracts/gasless/target" cargo "+$TOOLCHAIN" build --release --locked \
  --target "$TARGET" --manifest-path "$REPO_DIR/contracts/gasless/Cargo.toml"

failed=0

for name in user_registry social_graph messages; do
  read -r id expected < <(python3 - "$REPO_DIR/deployment.json" "$name" <<'PY'
import json, sys
contract = json.load(open(sys.argv[1]))["contracts"][sys.argv[2]]
print(contract["id"], contract["wasm_sha256"])
PY
  )
  actual="$(sha256sum "$WASM_DIR/${name}_gasless.wasm" | cut -d' ' -f1)"
  if [ "$actual" = "$expected" ]; then
    echo "✓ $name matches ($id)"
  else
    echo "✗ $name differs ($id)"
    echo "    recorded: $expected"
    echo "    built:    $actual"
    failed=1
  fi
done

exit "$failed"
