#!/usr/bin/env bash
# One-command testnet demo: deploy fresh contracts, run the spike,
# then the vault demo sequence (waits out the 120s demo hold).
set -euo pipefail
cd "$(dirname "$0")/.."
./scripts/deploy.sh
node scripts/spike.mjs
DEMO_WAIT_EXECUTE="${DEMO_WAIT_EXECUTE:-1}" node scripts/demo.mjs
