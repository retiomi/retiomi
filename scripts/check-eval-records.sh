#!/usr/bin/env bash
# Eval records at merge (issue 54). Run by test/eval-records-gate.test.ts inside `pnpm test`, which the
# merge gate runs whatever test command this repository declares. On the merge gate's test
# merge (the shared premerge gate builds a commit whose subject starts "premerge-gate: test merge of"),
# the merged tree must carry a passing advice and cards eval record for the hash of the files that
# shape the assistant, so a change to the prompt or tools cannot merge unevaluated and surface at
# release. Elsewhere (an ordinary push) it does nothing: the records are produced once per hash (docs/deploy.md,
# Eval records at release), not on every review round. The statement suite is not checked here:
# its record needs the proxy of the tree deployed, which only the release does.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
subject="$(git log -1 --format=%s HEAD)"
case "$subject" in
  "premerge-gate: test merge of"*) ;;
  *) [ "${PLANNER_EVAL_RECORDS:-}" = check ] || exit 0 ;;
esac
echo "    eval records (merge)"
ok=1
node apps/web/evals/advice/check.mjs || ok=0
node apps/web/evals/cards/check.mjs || ok=0
if [ "$ok" = 0 ]; then
  echo "    the merge result has no passing eval record for its assistant code: run the advice and cards suites for the branch head (docs/deploy.md, Eval records at release) and commit apps/web/evals/results to the branch" >&2
  exit 1
fi
