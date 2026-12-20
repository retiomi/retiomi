# Contributing

Thank you for helping. Two kinds of contribution are welcome: location packs (data) and code.

## Location packs

A pack is a directory of JSON files describing a place. The steps, the files and the `validUntil` rule are in `packs/_template/README.md`: copy the template, fill it, run `pnpm pack:check` until it passes, and open a pull request. The maintainer reviews provenance and merges.

Allowed source licences: public-domain government works, government open-data licences, CC0, CC-BY, ODbL. Commercial or copyrighted datasets are rejected by the validator. A weekly job opens a `pack-expiry` issue for every table expired or due within 60 days (Decision 62): picking one up is the easiest way to start contributing.

## Code

- Read `CONVENTIONS.md` first.
- Every change starts from a spec or an issue that states the acceptance criteria.
- Tests first: write the failing test, then the code, then run the whole suite.
- Before you push, run `pnpm test`, `pnpm typecheck` and `pnpm pack:check`. A maintainer runs the full gate on your change before it is merged. CI on a pull request from a fork cannot read the project's private deny-list, so do not rely on it to run these for you.
- `pnpm setup:hooks` is for maintainers only: the pre-push hook it installs needs `gitleaks` and a gate installed on maintainers' machines, and refuses every push without them.
- Keep every file publishable: no personal data, no third-party product names, no brand assets.

## Extension points

Code is contributed by pull request into one of these places, never as code loaded at runtime (Decision 63): the household's data sits decrypted in the browser, and only reviewed code may run beside it.

- Estimators (`packages/estimators/src/`): an interview of plain questions and pure rules that turn the answers into plan values, registered in `ESTIMATORS`. No question may ask for a medical condition, a drug or a treatment.
- Country modules (`packages/engine/src/modules/<country>/`, Decision 64): a country's tax system, retirement benefits, account rules, healthcare system and real-estate rules, implementing the interface in `packages/engine/src/country.ts` and registered in `modules/index.ts`, with their tables in that country's packs. The US module is `modules/us/`.
- Report views (`apps/web/src/`): views over the engine's output. The UI never computes money; every figure comes from the engine.

The engine stays pure: no network, no clock, seeded randomness only and no language model in the calculation path. A country module's contract is the interface in `country.ts`, the kernel boundary test and the contract households (Decision 71); other extension points are to get theirs, and until then the existing tests beside each module are the contract.

## Licensing of contributions

By submitting a contribution you agree that it is licensed under the Apache License, Version 2.0 for code and CC-BY-4.0 for pack data, as stated in `LICENSE` and `NOTICE`, and that the maintainers may relicense the project, including your contribution, under any permissive licence approved by the Open Source Initiative. You confirm you have the right to contribute it.

## Conduct

Be direct and kind. Review the work, not the person.
