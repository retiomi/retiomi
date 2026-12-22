# Retiomi

An open-source retirement planner that works through your lifestyle decisions and shows you the numbers behind them. It runs in your browser, keeps your data in your browser, and is not financial advice.

## Why this exists

Most retirement planners do half the job. They take your numbers, show a chart, and then hand you to an adviser for the part that matters: what happens if you move, if you travel half the year, if you pick a different healthcare path, if you convert before or after a move. The good planners sit behind a subscription. Many of the free ones exist to recruit clients for whoever built them.

This project exists so a household can do that second half themselves: say out loud where they want to live, how they want to live, what they have decided and what they have not, and see what each of those decisions costs and which ones actually move the outcome. Every number on screen can be traced back to the ledger that produced it. The assumptions behind every headline are printed beside it.

The point is education. A household that has worked through its own plan here walks into a meeting with its adviser knowing what to ask.

## Not financial advice

This software projects numbers from assumptions you supply and reference data with stated sources. It does not recommend securities, strategies or products, and it does not know your full situation. Decisions about your money belong with you and, if you have one, your own adviser. The maintainers are not advisers and nothing here is a substitute for one.

## Why Apache-2.0 and not MIT

Both licences let anyone use, change, sell and redistribute this code, including in closed products. We chose Apache-2.0 for four things MIT does not spell out.

A patent grant. Every contributor grants users a licence to any patent claims their contribution would infringe, and loses that grant if they sue over the project. Financial-planning software sits in a space with real patent activity. MIT says nothing about patents, so a contributor could in principle contribute code and later assert a patent against the people running it. Apache-2.0 closes that door for everyone, which matters for a project that wants banks, advisers and other companies to deploy it without a legal review of each contributor.

Explicit contribution terms. Apache-2.0 states that anything you intentionally submit for inclusion is licensed under the same terms unless you say otherwise. That removes the need for a separate contributor agreement, which we did not want to ask pack contributors to sign.

A trademark exclusion. The licence says plainly that it grants no rights to the project's names, logos or marks. The code is free; the name is not. That lets the project have a recognisable identity that cannot be borrowed by a fork, which protects users from mistaking someone else's deployment for ours. MIT is silent here and we would have had to add our own clause.

Attribution and change marking. Redistributors must keep the licence and NOTICE file and mark files they changed. For reference data with sources on every row, that chain of attribution is part of the product, not an inconvenience.

The costs are real but small. Apache-2.0 is longer to read, and code under it cannot be combined into a GPLv2-only project (GPLv3 is fine). Neither matters for a browser application whose contributions are data and TypeScript. If the project ever needs to move to MIT, CONTRIBUTING.md already asks contributors to permit relicensing under any OSI-approved permissive licence, so the move needs no per-contributor consent.

Location-pack data files we author are CC-BY-4.0, because Apache-2.0 is written for software and Creative Commons is written for data. Each row in a pack records the licence of its own source, and CI rejects any source outside the allowlist.

## Your data is stored only in your browser

Everything you type or paste is stored in your browser, encrypted with a passphrase you choose. The server hosts the public location data and forwards assistant calls to a model provider; it has no database and keeps no request bodies. Export produces one encrypted file; losing both the passphrase and the file means losing the plan. The health profile from the healthcare interview is sent to the model only in the turn that collects it.

## Contributing a location

A location is a directory of JSON files: prices, housing, healthcare tables, taxes, inflation series, care costs, each value with its source, URL, date and licence. Copy the template, fill the files, run `pnpm pack:check`, open a pull request. No code is needed. The validator rejects missing provenance, out-of-band values and anything that is not plain data; the owner reviews and merges. See CONTRIBUTING.md.

## Status

Open source under Apache-2.0 and in active development; expect changes between releases. Phase 1 of `docs/retirement-planner-spec.md` is built: engine, location packs for the US and a set of states and cities, estimators, encrypted local storage, the web app with conversation, dashboard and forms, and the proxy. `docs/system-map.md` says what exists; `docs/deploy.md` says how the reference deployment runs. Known data gaps: no public source for long-term-care medians or supplemental Medicare plan rates, so households type those.

## Developing

```
pnpm install
pnpm test
pnpm typecheck
pnpm pack:check
```

Maintainers also run `pnpm setup:hooks` once per clone. The pre-push hook it installs needs `gitleaks` and the maintainers' own gate on the machine, and refuses every push without them, so do not run it otherwise.

See `CONVENTIONS.md` for how work is done here and `docs/gates.md` for the checks that block a push.
