#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd -- "$script_dir/.." && pwd)"

cd "$repo_root"
# shellcheck source=./emulator-env.sh
source "$script_dir/emulator-env.sh"

node node_modules/tsx/dist/cli.mjs tools/seed.ts
node node_modules/@playwright/test/cli.js test
