#!/usr/bin/env bash
# Build + deploy spike and vault contracts to Stellar TESTNET.
# Writes deployments/testnet.json. No real funds, ever.
set -euo pipefail
cd "$(dirname "$0")/.."

# Toolchain installed under ~/workspace/.tools in this workspace; harmless
# if stellar/cargo are already on PATH elsewhere.
export PATH="$HOME/workspace/.tools/cargo/bin:$HOME/workspace/.tools/bin:$PATH"
export RUSTUP_HOME="${RUSTUP_HOME:-$HOME/workspace/.tools/rustup}"
export CARGO_HOME="${CARGO_HOME:-$HOME/workspace/.tools/cargo}"

stellar contract build
node scripts/deploy.mjs
