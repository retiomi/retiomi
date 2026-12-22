# Retirement planner: instructions for coding agents

Read by any coding agent working in this repository (and by people: it is the short version of `CONVENTIONS.md`). `CLAUDE.md` imports this file.

An open-source, local-first retirement planner: a projection engine, contributed location data, and an assistant that interviews the household instead of making them fill forms. Household data is stored only in the browser; the assistant sends the slices it needs through the stateless proxy to the model provider, and nothing is kept on the server.

## Project context

Read `docs/README.md` first. It indexes `docs/system-map.md` (what exists now), the active spec `docs/retirement-planner-spec.md` (the settled decisions and the acceptance criteria), `docs/gates.md` and `docs/deploy.md`.

## Conventions

Follow `CONVENTIONS.md` in this repository root: spec before code, tests first, gates, boundaries, errors, privacy, secrets, publishable-at-all-times, irreversible operations, code style.

## Rules

- Node 22, pnpm workspaces, TypeScript strict, ES modules.
- The engine (`packages/engine`) is pure: no network, no clock, seeded randomness only, no language model in the calculation path. The UI never computes money.
- The language model proposes; the user accepts; the app commits. The model never writes the plan directly and never scores or ranks levers.
- All household data stays in the browser, encrypted with the household's passphrase. The server has no database. Do not add one.
- Packs are data, validated by closed schemas in CI and again at start-up. Nothing in a pack is executed.
- Every file must be publishable now: no personal data, no third-party product names or artefacts, no brand assets. The hygiene gate enforces a deny-list kept outside the tree.
- Two repositories. Work lands in the maintainers' private working repository; the public repository receives one commit per release, and each push to it needs the owner's word. Phase 1 of the spec is the scope. Do not add a public remote to the working repository or change the visibility of either.
- Money in the engine is a plain number of dollars, unrounded until display; dates are year and month integers.

## Environment

- Deploy target: Google Cloud Run, one service, one instance (min and max 1), see `docs/deploy.md`.
- Secrets: Secret Manager in the deployment project, injected as environment variables at deploy. Never in the tree.
- Brand theme: supplied at deployment from a private location; the tree ships the neutral placeholder only.

## Dev commands

- `pnpm install`
- `pnpm setup:hooks` (once per clone)
- `pnpm test`
- `pnpm typecheck`
- `pnpm pack:check`
- `pnpm hygiene` (needs `PLANNER_DENYLIST` pointing at the deny-list file outside the tree)
