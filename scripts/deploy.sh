#!/usr/bin/env bash
# Deploys the current (gasless) contracts to testnet as NEW contracts. Existing
# usernames and messages do not move over. The app keeps using the old ones until
# deployment.json is updated with the ids printed at the end.
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RPC="${SOROBAN_RPC:-https://soroban-testnet.stellar.org}"
PASSPHRASE="${SOROBAN_PASSPHRASE:-Test SDF Network ; September 2015}"
# A key alias from `stellar keys`. Avoid passing a secret key: other programs on
# this machine can read command-line arguments.
SOURCE="${SOROBAN_SECRET_KEY:-dmessage-deployer}"

CONTRACTS=(user_registry social_graph messages)
WASM_DIR="$REPO_DIR/contracts/gasless/target/wasm32v1-none/release"

cargo build --release --target wasm32v1-none \
  --manifest-path "$REPO_DIR/contracts/gasless/Cargo.toml"

echo "Deploying to $RPC"
declare -A IDS HASHES
for name in "${CONTRACTS[@]}"; do
  wasm="$WASM_DIR/${name}_gasless.wasm"
  HASHES[$name]="$(sha256sum "$wasm" | cut -d' ' -f1)"
  # Progress goes to stderr; stdout is only the new contract id.
  IDS[$name]="$(stellar contract deploy \
    --wasm "$wasm" \
    --source "$SOURCE" \
    --rpc-url "$RPC" \
    --network-passphrase "$PASSPHRASE")"
  echo "  $name -> ${IDS[$name]}"
done

echo
echo "Update \"contracts\" in deployment.json:"
for name in "${CONTRACTS[@]}"; do
  echo "  $name: id ${IDS[$name]}, wasm_sha256 ${HASHES[$name]}"
done
