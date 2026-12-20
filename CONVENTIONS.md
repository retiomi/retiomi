# Conventions

How work is done in this repository. Short on purpose; every rule here has cost something once.

## 1. Spec before code

- Every feature starts from a spec in `docs/`, with numbered decisions and acceptance criteria that are each a runnable test. The spec is settled before the first line of code.
- `docs/system-map.md` is the one durable description of what the system is now. Feature specs are archived when they ship; the change that ships them updates the system map in the same pull request.
- Decisions are recorded in the spec with a date. A decision is reopened by editing the spec, not by quietly building something else.
- Before building anything, search this repository for an existing helper, schema or pattern that already does it. Reuse before build.

## 2. Tests first

- Write the end-to-end test list from the acceptance criteria, make the tests run red, then write code until they are green. Cover the happy path, invalid input, missing data and failure cases.
- Every branch in logic has a unit test. A feature is done when every test passes and every criterion is met, not before and not after.
- Engine behaviour is pinned by golden files: a hand-built ledger the engine must reproduce. A golden file changes only with a stated reason in the commit.
- Never mark a test skipped to get green. Delete it or fix it.

## 3. Gates

- A gate is a check that exits non-zero on violation. Gates run continuously during development and again in the pre-push hook and CI. One definition, two run points.
- The pre-push gate (`.githooks/pre-push`, installed by `pnpm setup:hooks`) is a thin stub that hands the push to the shared Captomi gate installed on the machine. That gate runs the secret scan and its own checks (commit identity, duplication, an advisory code review and a blocking security review), then, unless the diff is docs only, this repository's checks in `.githooks/lib/run-tests.sh`: hygiene, tests, typecheck and the pack check, all blocking. Bypass is for emergencies and is never the default path.
- Every recurring mistake becomes a permanent check, written down in `docs/gates.md` with the reason. A mistake that recurred is a missing gate.
- Before adding a defensive check, state what it catches and what it costs on every run. If the answer is "nothing has gone wrong yet and it would cost every contributor time", write the decision not to build it in `docs/gates.md` instead.

## 4. Boundaries and validation

- Validate every external input at the boundary with a schema: pack files, uploaded or pasted text, assistant tool results, theme files, environment configuration. Schemas are closed: unknown fields are errors.
- The projection engine is a pure library. It has no network access, no clock, no randomness except a seeded generator, and no language model in the calculation path. The UI never computes money.
- The language model never writes to the plan directly. It proposes; the user accepts; the application commits.
- Data contributed to the repository is data. Nothing in a pack is executed, templated or interpreted.

## 5. Errors

- Fail loudly and early. No silent fallbacks, no swallowed exceptions, no default value standing in for a missing one without the user seeing it.
- An error message names the path or field that failed and what was expected.
- A projection that cannot be computed shows that it cannot be computed, never a stale or partial number.

## 6. Logging and privacy

- The server logs request metadata only: route, status, duration, install id. Never a request body, never a plan slice, never a prompt.
- No telemetry by default. Anything optional is off until the user turns it on and says what it sends.
- Household data is stored only in the browser, encrypted with the household's passphrase. Nothing in this repository may add server-side storage of household data.

## 7. Secrets and configuration

- No secret is ever committed: no keys, tokens, passwords, service-account files or `.env` files. The secret scan blocks the push.
- Configuration comes from the environment at deployment: provider key, allowances, theme directory. Code reads it once at start-up and validates it.
- A user's own provider key lives in their browser with the rest of their data and is forwarded unmetered.

## 8. Publishable at all times

- No personal data in fixtures, examples, tests or docs: no real names, addresses, postcodes or account figures. Fixture households are synthetic.
- No artefacts from any other planning product: no screenshots, labels, category trees, copy or data. Ideas are universal; words and structures are ours.
- No brand assets in the tree. The public repository ships a neutral placeholder theme; a deployment supplies its own.
- The hygiene gate enforces these against a deny-list that is kept outside the repository.

## 9. Irreversible operations

- Anything that deletes or overwrites a user's plan requires the user's explicit confirmation in the interface and an export offered first.
- A migration of stored plan data is written as a versioned, tested transform that keeps the previous version readable. No migration is run without a backup path.
- Deployments go from a tagged commit and can be rolled back to the previous revision in one command (`docs/deploy.md`).

## 10. Code style

- TypeScript, strict mode, ES modules, Node 22, pnpm workspaces. Named exports. No `any` without a comment saying why.
- Small pure functions over classes with state. One module, one responsibility.
- Money inside the engine is a plain number of dollars with no rounding until display; identities are asserted to the cent at the year level.
- Dates are ISO strings in storage and `Date`-free in the engine (year and month integers).
- Comments explain why, not what. A file that needs a paragraph to explain itself needs splitting.

## 11. Writing for humans

- Commit messages: one line saying what changed and why; body only if the why is not obvious.
- Pull requests state the intent, the spec section they implement, and how to verify. Reviews are against the source, not the description.
- Docs lead with the answer. No tables of status; the tracker holds status.
