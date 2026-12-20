#!/usr/bin/env bash
# Stage 2: this repo's own checks, run by the shared Captomi gate that .githooks/pre-push delegates
# to. The shared gate owns the secret scan and skips this stage for a docs-only range, so neither is
# repeated here. Order matches CI (.github/workflows/ci.yml): hygiene, tests, typecheck, pack check.
# Hygiene needs the deny-list outside the tree (PLANNER_DENYLIST, default
# ~/.config/retirement-planner/denylist.txt) and fails closed without it.
# A clone that has never installed the dependencies installs them first, so the gate fails on a red
# test and never on a missing module.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
command -v pnpm >/dev/null || { echo "    pnpm is not installed" >&2; exit 1; }
echo "    hygiene"
bash scripts/check-hygiene.sh
if [ ! -d node_modules ]; then
  echo "    node_modules missing; running pnpm install --frozen-lockfile"
  pnpm install --frozen-lockfile
fi
echo "    test";       pnpm -s test
echo "    typecheck";  pnpm -s typecheck
echo "    pack:check"; pnpm -s pack:check
