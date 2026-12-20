# Test suite audit (issue 153)

Measured 2026-12-01 on the owner's Mac at main 4c3014f, load average 2 to 3 (rising to 3.3 during the run), with `npx vitest run --reporter=json`: 174 files, 1,781 tests (1,780 passed, 1 skipped), 333 s of test time summed across workers, about 3.5 minutes on the clock. The file list matches `npx vitest list --filesOnly` (174 files).

## Short version

The count is not the cost. 1,633 of the 1,781 tests take under 0.1 s each. Ten tests take about 65% of the test time, and one file, `packages/engine/test/conversion-search.test.ts`, takes 152 s (46%) on its own. It runs in one worker, so it also sets the suite's clock time.

Two cuts are safe without changing the spec, together about 27 s of test time; the larger one takes 18 s off the file that sets the clock. The rest of the heavy time sits in tests the spec requires (criteria 14, 62 and 63), and shrinking those is a spec decision, listed separately below. The suspected duplicate (the #135 missing-number list against the #140 sweep) is not one. A pattern scan found no tests that check internals rather than behaviour.

## Candidates to approve

Each line is a proposal; nothing has changed. An approved line becomes its own issue.

1. **Over-heavy: the conversion-search "(e) and (j) with a spend-down target" test** (`packages/engine/test/conversion-search.test.ts`, 36 to 43 s). Proposed action: slim it to the three-year plan with both goals, dropping the conversion-window sample's estate search. Saves about 18 s (42.6 s to 24.6 s, measured one after the other). Evidence, run on a temporary copy:
   - the slimmed test passes, including its check that some option is left out as over its limit;
   - with the marketplace limit ignored in `limitLines` (`fill-to-bracket.ts`), the full and the slimmed test both fail on the same assertion;
   - with every limit ignored, both fail.
   One thing neither version catches: with only the Medicare limit ignored, the full test passes too. The separate "(e) Medicare" test in the same file fails on that mutation, so the gap is covered elsewhere, not opened by the slim.
   What is lost: the conversion-window sample's estate search is no longer checked option by option. The same sample is still searched, on the taxes goal, by the timed test "(i) with a spend-down target".

2. **Over-heavy: the assistant tool test "conversion.search … returns the options in the goal's order with a money token"** (`apps/web/test/assistant-tools.test.ts`, 18 to 25 s). Proposed action: run its search with 100 Monte Carlo paths instead of the example household's 1,000. The test checks the tool's output shape and money tokens, not the Monte Carlo figures. Saves about 8.5 s (18.3 s to 9.8 s). Evidence, run on a temporary copy: the slimmed test passes; with the 90th-percentile figure sent without its money token (`apps/web/src/assistant/tools.ts`), the full and the slimmed test both fail on the same assertion (52 tokens against 56).
   Found along the way, a coverage gap rather than a cut: the test's name says a limited option goes through `fillToBracket` to the cent, but the example household's search returns no limited option (0 of 5), so the test always takes its fallback to the first option. The engine test in candidate 1 does check limited options against the helper's card to the cent.

## Heavy tests the spec requires

These are the rest of the heavy time. Cutting any of them needs your word to change the spec criterion first; none is proposed here.

- Spec criterion 14, Monte Carlo at 1,000 paths reproducible, and within one point across five seeds (`packages/engine/test/monte-carlo.test.ts`): 11.9 s and 10.2 s for the two five-seed tests, 10.2 s for reproduction. At fewer paths the five-seed spread widens, so the one-point check would need a looser bound.
- Spec criterion 62(i) and issue 142, the timed searches: the 15-year search within 30 s (18.4 s) and the spend-down search within 45 s (30.8 s). A timing test has to run the real search.
- Spec criterion 62(d), the brute-force check that no candidate beats the first option (17.1 s).
- Spec criterion 63, Monte Carlo figures on the first three options (12.3 s on the 10-year window, 8.6 s for two searches agreeing).

## Looked at, not proposed

- **Suspected duplicate: `packages/engine/test/missing-numbers.test.ts` (#135) against `packages/engine/test/number-sweep.test.ts` (#140).** Not a duplicate. With the budget amount dropped from `checkNumbers`, both fail (2 and 8 tests). With the budget amount refused under the wrong name (`budget.amount` instead of `budget.<id>.amount`), the #135 tests fail and the sweep passes: the sweep accepts any refusal, while the #135 list checks the refusal names the field. Both run in about 6 s together.
- **Checks on internals.** Searched every test file for snapshot matchers (none), mock call counts (16 lines in 3 files), harness call counters (13 lines in 3 files) and tests reading source files. The call counts check behaviour the app relies on: the worker's caching (a second identical request runs nothing) and a tool running nothing when it must ask first. Four tests read files to compare against, each on purpose: `kernel-boundary.test.ts` scans the engine's source to enforce its purity rule; `plan-v2.test.ts` and `packages/packs/test/generated-validators.test.ts` regenerate a generated file and require it to match the committed one byte for byte (gate 6 in `docs/gates.md` for the validators); `contract-households.test.ts` pins each contract household's figures in `contract-households.snap.json`, so a code change that moves a figure is reviewed as a behaviour change. None checks how code is built rather than what it produces. This scan does not prove no such test exists among about 1,270; it found none.
- **The web app's 662 tests.** Almost all are under 0.1 s. Removing any of them would lower the count, not the time.

## Totals if both candidates are approved

- Test time: about 333 s to about 306 s (8% less).
- `conversion-search.test.ts`, the file that sets the clock: about 152 s to about 134 s.
- Test count: unchanged (both are slims, not removals).

The large savings, about 120 s, sit in the spec-required tests above.

## Every test file, slowest first

- 151.8 s, 24 tests: `packages/engine/test/conversion-search.test.ts`
- 38.7 s, 11 tests: `packages/engine/test/monte-carlo.test.ts`
- 26.9 s, 54 tests: `apps/web/test/assistant-tools.test.ts`
- 21.1 s, 8 tests: `packages/engine/test/levers.test.ts`
- 7.5 s, 5 tests: `test/eval-records-gate.test.ts`
- 7.4 s, 40 tests: `packages/engine/test/levers-catalogue.test.ts`
- 7.1 s, 6 tests: `packages/engine/test/conversion-compare.test.ts`
- 6.2 s, 12 tests: `packages/engine/test/shipped-packs.test.ts`
- 5.2 s, 10 tests: `packages/engine/test/benchmark.test.ts`
- 5.0 s, 8 tests: `packages/engine/test/number-sweep.test.ts`
- 4.5 s, 24 tests: `packages/engine/test/levers-us-review.test.ts`
- 4.4 s, 7 tests: `packages/engine/test/levers-data-gaps.test.ts`
- 4.0 s, 13 tests: `packages/engine/test/strategy.test.ts`
- 4.0 s, 12 tests: `packages/engine/test/contract-households.test.ts`
- 4.0 s, 1 test: `packages/advice/test/lever-text.test.ts`
- 3.4 s, 13 tests: `packages/engine/test/spend-down.test.ts`
- 2.8 s, 5 tests: `packages/engine/test/fill-to-bracket.test.ts`
- 2.1 s, 9 tests: `apps/web/test/assistant-analyses.test.ts`
- 2.1 s, 12 tests: `packages/engine/test/kernel-boundary.test.ts`
- 1.8 s, 4 tests: `test/stretch-watchdog.test.ts`
- 1.7 s, 8 tests: `packages/engine/test/estate-after-tax.test.ts`
- 1.5 s, 48 tests: `apps/proxy/test/statement.test.ts`
- 1.4 s, 4 tests: `packages/engine/test/claiming.test.ts`
- 1.1 s, 35 tests: `apps/web/test/assistant-panel.test.ts`
- 1.1 s, 26 tests: `apps/proxy/test/assistant.test.ts`
- 1.1 s, 1 test: `apps/web/test/card-invariant.test.ts`
- 0.9 s, 15 tests: `packages/engine/test/income-ceiling.test.ts`
- 0.6 s, 13 tests: `apps/web/test/conversion-options.test.tsx`
- 0.6 s, 31 tests: `packages/engine/test/kernel-review.test.ts`
- 0.6 s, 6 tests: `apps/web/test/card-queue.test.tsx`
- 0.6 s, 14 tests: `apps/web/test/dateless-groups.test.ts`
- 0.6 s, 3 tests: `apps/web/test/readout-ages.test.tsx`
- 0.5 s, 12 tests: `apps/web/test/answered-inputs.test.ts`
- 0.5 s, 9 tests: `packages/storage/test/browser.test.ts`
- 0.5 s, 4 tests: `packages/engine/test/sensitivity.test.ts`
- 0.5 s, 4 tests: `packages/engine/test/random.test.ts`
- 0.4 s, 17 tests: `packages/storage/test/vault.test.ts`
- 0.4 s, 6 tests: `packages/engine/test/downturn.test.ts`
- 0.4 s, 3 tests: `packages/advice/test/scan.test.ts`
- 0.4 s, 3 tests: `apps/web/test/estate-after-tax-views.test.tsx`
- 0.3 s, 31 tests: `packages/engine/test/state-healthcare.test.ts`
- 0.3 s, 12 tests: `apps/web/test/worker.test.ts`
- 0.3 s, 25 tests: `packages/engine/test/missing-numbers.test.ts`
- 0.3 s, 9 tests: `packages/engine/test/missing-dates.test.ts`
- 0.3 s, 23 tests: `apps/web/test/statement-files.test.tsx`
- 0.2 s, 20 tests: `apps/proxy/test/key-source.test.ts`
- 0.2 s, 7 tests: `apps/web/test/packs.test.ts`
- 0.2 s, 3 tests: `packages/packs/test/generated-validators.test.ts`
- 0.2 s, 40 tests: `apps/web/test/store.test.ts`
- 0.2 s, 16 tests: `packages/engine/test/healthcare.test.ts`
- 0.2 s, 23 tests: `apps/proxy/test/routes.test.ts`
- 0.2 s, 17 tests: `packages/engine/test/marketplace-income-test.test.ts`
- 0.2 s, 6 tests: `packages/engine/test/home-purchase.test.ts`
- 0.2 s, 23 tests: `packages/engine/test/state-packs.test.ts`
- 0.2 s, 8 tests: `packages/engine/test/debts.test.ts`
- 0.2 s, 10 tests: `packages/engine/test/home-running-costs.test.ts`
- 0.1 s, 10 tests: `packages/engine/test/home-costs.test.ts`
- 0.1 s, 2 tests: `packages/engine/test/expiry.test.ts`
- 0.1 s, 10 tests: `apps/web/test/chart-readouts.test.tsx`
- 0.1 s, 10 tests: `apps/proxy/test/metering.test.ts`
- 0.1 s, 41 tests: `packages/packs/test/validate.test.ts`
- 0.1 s, 6 tests: `packages/engine/test/calendar.test.ts`
- 0.1 s, 8 tests: `packages/storage/test/crypto.test.ts`
- 0.1 s, 28 tests: `apps/web/test/assistant-loop.test.ts`
- 0.1 s, 4 tests: `packages/engine/test/attribution.test.ts`
- 0.1 s, 10 tests: `apps/web/test/coverage-map.test.tsx`
- 0.1 s, 6 tests: `packages/engine/test/half-mortgage.test.ts`
- 0.1 s, 41 tests: `packages/engine/test/report.test.ts`
- 0.1 s, 5 tests: `packages/engine/test/conversions.test.ts`
- 0.1 s, 7 tests: `packages/engine/test/purchase-price.test.ts`
- 0.1 s, 2 tests: `apps/proxy/test/privacy.test.ts`
- 0.1 s, 6 tests: `packages/packs/test/expiry.test.ts`
- 0.1 s, 2 tests: `packages/engine/test/performance.test.ts`
- 0.1 s, 3 tests: `packages/engine/test/conversion-sweep.test.ts`
- 0.1 s, 2 tests: `apps/web/test/savings-flows.test.tsx`
- 0.1 s, 14 tests: `apps/web/test/controls.test.tsx`
- 0.1 s, 5 tests: `packages/engine/test/inflation.test.ts`
- 0.1 s, 21 tests: `apps/proxy/test/conformance/conformance.test.ts`
- 0.1 s, 2 tests: `apps/web/test/mortgage-form.test.tsx`
- 0.1 s, 14 tests: `packages/engine/test/solo-401k.test.ts`
- 0.1 s, 1 test: `apps/web/test/state-jurisdictions.test.ts`
- 0.1 s, 7 tests: `apps/web/test/goal-links.test.tsx`
- 0.1 s, 7 tests: `apps/web/test/entity-list.test.tsx`
- 0.1 s, 8 tests: `packages/packs/test/facts.test.ts`
- 0.1 s, 6 tests: `apps/web/test/goals-form.test.tsx`
- 0.1 s, 7 tests: `apps/web/test/registry.test.ts`
- 0.1 s, 2 tests: `apps/web/test/guide-overlay-panel.test.ts`
- 0.1 s, 15 tests: `packages/engine/test/errors.test.ts`
- 0.1 s, 19 tests: `packages/packs/test/load.test.ts`
- 0.1 s, 4 tests: `packages/engine/test/plan-v2.test.ts`
- 0.0 s, 3 tests: `packages/engine/test/pension-detail.test.ts`
- 0.0 s, 15 tests: `apps/web/test/charts.test.ts`
- 0.0 s, 8 tests: `apps/web/test/session.test.ts`
- 0.0 s, 1 test: `packages/engine/test/taxable-defaults.test.ts`
- 0.0 s, 2 tests: `apps/web/test/healthcare-costs-view.test.tsx`
- 0.0 s, 2 tests: `packages/engine/test/abroad-years.test.ts`
- 0.0 s, 30 tests: `apps/web/test/cards-score.test.ts`
- 0.0 s, 6 tests: `apps/proxy/test/guide-routes.test.ts`
- 0.0 s, 6 tests: `packages/packs/test/fetch.test.ts`
- 0.0 s, 2 tests: `apps/web/test/debts-dashboard.test.ts`
- 0.0 s, 12 tests: `packages/engine/test/settle.test.ts`
- 0.0 s, 7 tests: `packages/engine/test/balance-sheet.test.ts`
- 0.0 s, 3 tests: `apps/web/test/examples.test.tsx`
- 0.0 s, 1 test: `apps/web/test/sankey.test.tsx`
- 0.0 s, 12 tests: `apps/web/test/assistant-statement.test.ts`
- 0.0 s, 2 tests: `packages/engine/test/smoke.test.ts`
- 0.0 s, 7 tests: `apps/web/test/reports.test.ts`
- 0.0 s, 2 tests: `apps/web/test/debts-charts.test.tsx`
- 0.0 s, 14 tests: `apps/web/test/repair.test.ts`
- 0.0 s, 23 tests: `apps/web/test/guide-overlay.test.ts`
- 0.0 s, 5 tests: `apps/web/test/advice-guard.test.ts`
- 0.0 s, 1 test: `apps/web/test/guard.test.tsx`
- 0.0 s, 48 tests: `packages/advice/test/rules.test.ts`
- 0.0 s, 2 tests: `packages/engine/test/golden.test.ts`
- 0.0 s, 9 tests: `apps/web/test/plan-panel.test.ts`
- 0.0 s, 19 tests: `apps/web/test/guide.test.ts`
- 0.0 s, 19 tests: `packages/estimators/test/budget-from-text.test.ts`
- 0.0 s, 7 tests: `apps/web/test/restated-values.test.ts`
- 0.0 s, 36 tests: `packages/estimators/test/statement-pool.test.ts`
- 0.0 s, 10 tests: `apps/web/test/assistant-client.test.ts`
- 0.0 s, 1 test: `packages/engine/test/tax.test.ts`
- 0.0 s, 3 tests: `packages/storage/test/envelope.test.ts`
- 0.0 s, 3 tests: `apps/web/test/healthcare-costs-tool.test.ts`
- 0.0 s, 6 tests: `packages/estimators/test/healthcare-costs.test.ts`
- 0.0 s, 23 tests: `apps/web/test/coverage.test.ts`
- 0.0 s, 6 tests: `apps/web/test/region-facts-ci.test.ts`
- 0.0 s, 15 tests: `apps/web/test/conversation-format.test.ts`
- 0.0 s, 4 tests: `apps/web/test/money.test.ts`
- 0.0 s, 5 tests: `apps/web/test/cards-cases.test.ts`
- 0.0 s, 15 tests: `packages/estimators/test/healthcare.test.ts`
- 0.0 s, 5 tests: `packages/engine/test/alaska-guideline.test.ts`
- 0.0 s, 14 tests: `apps/web/test/goals.test.ts`
- 0.0 s, 3 tests: `apps/web/test/prompt-dashes.test.ts`
- 0.0 s, 7 tests: `apps/web/test/replay-checks.test.ts`
- 0.0 s, 11 tests: `apps/web/test/theme.test.ts`
- 0.0 s, 4 tests: `apps/web/test/keep-defaults.test.ts`
- 0.0 s, 11 tests: `packages/estimators/test/travel.test.ts`
- 0.0 s, 10 tests: `apps/proxy/test/statement-sessions.test.ts`
- 0.0 s, 10 tests: `packages/estimators/test/cost-of-living.test.ts`
- 0.0 s, 7 tests: `apps/proxy/test/providers.test.ts`
- 0.0 s, 10 tests: `packages/estimators/test/csv-columns.test.ts`
- 0.0 s, 6 tests: `packages/tax/test/payroll.test.ts`
- 0.0 s, 6 tests: `packages/tax/test/self-employment.test.ts`
- 0.0 s, 3 tests: `apps/web/test/open-questions.test.ts`
- 0.0 s, 10 tests: `packages/packs/test/state-packs.test.ts`
- 0.0 s, 5 tests: `packages/tax/test/working-age.test.ts`
- 0.0 s, 3 tests: `apps/web/test/every-property.test.ts`
- 0.0 s, 4 tests: `apps/proxy/test/config.test.ts`
- 0.0 s, 7 tests: `apps/web/test/ring-defaults.test.ts`
- 0.0 s, 12 tests: `apps/web/test/card-dependencies.test.ts`
- 0.0 s, 3 tests: `packages/engine/test/payroll.test.ts`
- 0.0 s, 4 tests: `apps/web/test/region-facts.test.ts`
- 0.0 s, 6 tests: `packages/tax/test/washington.test.ts`
- 0.0 s, 6 tests: `packages/tax/test/tax.test.ts`
- 0.0 s, 3 tests: `apps/web/test/statement-eval.test.ts`
- 0.0 s, 5 tests: `packages/packs/test/resolve.test.ts`
- 0.0 s, 4 tests: `packages/engine/test/strategy-problems.test.ts`
- 0.0 s, 5 tests: `packages/engine/test/income-entry.test.ts`
- 0.0 s, 5 tests: `apps/proxy/test/classify.test.ts`
- 0.0 s, 4 tests: `apps/web/test/summaries.test.ts`
- 0.0 s, 3 tests: `test/workspace.test.ts`
- 0.0 s, 1 test: `packages/estimators/test/registry.test.ts`
- 0.0 s, 6 tests: `apps/web/test/paths.test.ts`
- 0.0 s, 5 tests: `packages/estimators/test/ofx.test.ts`
- 0.0 s, 2 tests: `apps/web/test/wire-messages.test.ts`
- 0.0 s, 6 tests: `apps/web/test/answer-question.test.ts`
- 0.0 s, 2 tests: `apps/web/test/saving-fact.test.ts`
- 0.0 s, 2 tests: `apps/web/test/example.test.ts`
- 0.0 s, 4 tests: `apps/web/test/marketplace-income.test.ts`
- 0.0 s, 6 tests: `apps/web/test/copy-conversation.test.ts`
- 0.0 s, 3 tests: `apps/web/test/navigation.test.ts`
- 0.0 s, 1 test: `apps/web/test/benefit-income.test.ts`
- 0.0 s, 3 tests: `packages/engine/test/mortgage-entry.test.ts`
- 0.0 s, 1 test: `apps/web/test/wire-contract.test.ts`
