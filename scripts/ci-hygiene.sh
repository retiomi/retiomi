#!/usr/bin/env bash
# The CI Hygiene step's decision (issue 175). Reads two values from the environment:
#   HYGIENE_DENYLIST  the deny-list's text (a repository secret); empty when the repository has none,
#                     and always empty on a pull request from a fork
#   REPO_PRIVATE      "true" or "false": whether the repository is private
# With a deny-list it runs the gate. Without one it fails in a private repository, and skips with a
# notice in a public one, which has no deny-list to hold. Told neither true nor false, it fails.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"

if [ -n "${HYGIENE_DENYLIST:-}" ]; then
  file="$(mktemp)"
  trap 'rm -f "$file"' EXIT
  printf '%s\n' "$HYGIENE_DENYLIST" > "$file"
  PLANNER_DENYLIST="$file" bash "$here/check-hygiene.sh"
  exit 0
fi

case "${REPO_PRIVATE:-}" in
  false) echo "hygiene: skipped. This is a public repository and holds no deny-list; the gate ran on these files before they were published."; exit 0;;
  true) echo "hygiene: HYGIENE_DENYLIST secret is not set in a private repository; failing"; exit 1;;
  *) echo "hygiene: no deny-list, and REPO_PRIVATE is neither true nor false; failing"; exit 1;;
esac
