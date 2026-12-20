#!/bin/sh
# Runs the advice suite, then the cards suite, then the statement suite, prints each one's output, uploads the records
# and the logs under EVAL_REF/EVAL_RUN/ in EVAL_BUCKET (upload.mjs), and exits non-zero unless all three passed. Each
# runs even when an earlier one fails, so one job gives the whole picture.
set -u
: "${EVAL_BUCKET:?EVAL_BUCKET is required}"
: "${EVAL_REF:?EVAL_REF is required}"
cd /repo/apps/web
PATH="/repo/apps/web/node_modules/.bin:/repo/node_modules/.bin:$PATH"
OUT="$(mktemp -d)"
vitest run --config evals/vitest.advice.config.ts > "$OUT/advice.log" 2>&1
ADVICE=$?
cat "$OUT/advice.log"
vitest run --config evals/vitest.cards.config.ts > "$OUT/cards.log" 2>&1
CARDS=$?
cat "$OUT/cards.log"
vitest run --config evals/vitest.statements.config.ts > "$OUT/statements.log" 2>&1
STATEMENTS=$?
cat "$OUT/statements.log"
node evals/cloud/upload.mjs "$OUT" "$ADVICE" "$CARDS" "$STATEMENTS" || exit 3
[ "$ADVICE" -eq 0 ] && [ "$CARDS" -eq 0 ] && [ "$STATEMENTS" -eq 0 ]
