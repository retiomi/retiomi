#!/usr/bin/env bash
# Point git at the committed hooks. Run once per clone: `pnpm setup:hooks`.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
git config core.hooksPath .githooks
chmod +x .githooks/pre-push .githooks/lib/run-tests.sh scripts/*.sh
echo "hooks installed: core.hooksPath=.githooks"
command -v gitleaks >/dev/null || echo "warning: gitleaks is not installed; the pre-push gate will refuse to run until it is (brew install gitleaks)"
[ -e "${CAPTOMI_GITHOOKS_HOME:-$HOME/.captomi/githooks}/current" ] || echo "warning: the shared Captomi gate is not installed; the pre-push stub will refuse to run until it is (bash .githooks-shared/install.sh from a Captomi platform clone)"
