#!/usr/bin/env bash
# Repository hygiene gate. Fails on:
#   1. any tracked text file containing a deny-listed term (whole word, case-insensitive);
#   2. any tracked image or theme file whose sha256 is on the deny-list (lines starting with sha256:);
#   3. a missing LICENSE, NOTICE, TRADEMARKS.md, CONTRIBUTING.md or SECURITY.md;
#   4. a tracked secret-shaped file (.env, *.pem, *.key, service-account json).
# The deny-list lives OUTSIDE the repository so the terms themselves never enter the tree:
#   PLANNER_DENYLIST=/path/to/denylist.txt   (one term or sha256:<hex> per line, # comments allowed)
# Fails closed when the deny-list cannot be read.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
fail=0
say() { printf 'hygiene: %s\n' "$*" >&2; }

list="${PLANNER_DENYLIST:-$HOME/.config/retirement-planner/denylist.txt}"
[ -r "$list" ] || { say "deny-list not readable at $list (set PLANNER_DENYLIST); failing closed"; exit 1; }

for f in LICENSE NOTICE TRADEMARKS.md CONTRIBUTING.md SECURITY.md; do
  [ -f "$f" ] || { say "missing required file $f"; fail=1; }
done

tracked="$(git ls-files -z | tr '\0' '\n')"

while IFS= read -r line; do
  line="${line%%#*}"; line="$(printf '%s' "$line" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"
  [ -n "$line" ] || continue
  case "$line" in
    sha256:*)
      want="${line#sha256:}"
      while IFS= read -r f; do
        case "$f" in *.png|*.jpg|*.jpeg|*.svg|*.gif|*.webp|*.ico|*theme*.json) ;; *) continue;; esac
        [ -f "$f" ] || continue
        have="$(shasum -a 256 "$f" | cut -d' ' -f1)"
        [ "$have" = "$want" ] && { say "deny-listed asset: $f"; fail=1; }
      done <<< "$tracked"
      ;;
    *)
      hits="$(printf '%s\n' "$tracked" | xargs -I{} grep -IHinw --color=never -- "$line" {} 2>/dev/null || true)"
      if [ -n "$hits" ]; then
        say "deny-listed term found (term hidden); offending lines:"
        printf '%s\n' "$hits" | sed -E "s/$(printf '%s' "$line" | sed 's/[][\.*^$/]/\\&/g')/[REDACTED]/Ig" | head -20 >&2
        fail=1
      fi
      ;;
  esac
done < "$list"

secretish="$(printf '%s\n' "$tracked" | grep -Ei '(^|/)\.env($|\.)|\.pem$|\.key$|\.p12$|service-?account.*\.json$|credentials\.json$' || true)"
[ -z "$secretish" ] || { say "secret-shaped files tracked:"; printf '  %s\n' $secretish >&2; fail=1; }

[ "$fail" -eq 0 ] && say "clean"
exit "$fail"
