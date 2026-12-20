# @planner/estimators

Interviews and rules that turn a household's answers plus location-pack rows into an estimate with a band and a basis. The assistant asks the questions (or a form does); this package computes. There is no model call in here and nothing in here writes to a plan: every result is a proposal the household accepts or edits.

Spec: `docs/retirement-planner-spec.md` D4 and Decisions 4, 12, 15, 25, 43; criteria 6c and 12.

## What is in it

- `types.ts`: the `Estimator` contract. An estimator has an `id`, an `interview` (a list of plain-English `Question`s with fixed options where there are options), `validate(answers)` naming what is missing, and `estimate(answers, ctx)` returning an `Estimate`: the value, an optional low / expected / high band, a confidence, an `EstimateBasis` (the answers and the pack rows used, each with pack id, path and date) and `notes` (plain-English caveats for the card, such as a fallback taken).
- `healthcare.ts` (`healthcare-utilisation`): the estimated half of healthcare. Conditions and family history from fixed lists, medications band, tobacco, how often care is used, weight band, activity. Rules give a health band (good / managed / complex) and a long-term-care risk band (low / medium / high), with the reasons that moved them. Expected out-of-pocket is the pack's utilisation row for the band times the location's healthcareOop price index, bounded by the plan's out-of-pocket maximum (the benchmark silver plan unless a plan or tier is named) through the engine's `expectedOutOfPocket`. The premium is the engine's job (the US module, `packages/engine/src/modules/us/healthcare.ts`); the card shows both parts side by side.
- `cost-of-living.ts` (`cost-of-living`): a starting monthly budget by category from the project's baseline values times a lifestyle multiplier (modest 0.8, comfortable 1.0, generous 1.35) times the home location's price index for that category times a household-size factor (one person 0.65). Scope and essential flags are defaulted per category and the household's own essential list wins. A rent line from the pack's median rent appears only when renting.
- `travel.ts` (`travel`): an itinerary draft. Lodging per night is the style's baseline times the destination's rent index (overall index when none exists, said in the notes). Daily spend per category is the household's follows-me budget lines rebased to the destination (when a plan is given) or the travel baseline, times the destination index, times the style multiplier (hostel 0.6, mid-range 1.0, premium 1.6). A cruise is one per-night rate for cabin and meals plus excursions as leisure. Transport between legs is left at 0 for the household to type. A destination with no pack falls back to its parent id and the notes say so.
- `budget-from-text.ts`: the "paste a statement" normaliser. `parseStatementText` reads CSV with a header, tab-separated lines and free text, with ISO, US and month-name dates, parentheses or minus negatives, and skips payment, balance and fee lines by keyword. `categorise` maps descriptions to budget categories with a table of generic words (never a real merchant). `rollUp` turns lines covering N months into monthly lines for merchants seen in three or more distinct months and one yearly line per category for the rest, collapsing identical charges across cards; `rollUpDetailed` is the same with the raw lines that fed each budget line. `budgetFromText` chains the three, leaves lines no keyword placed out of the roll-up and returns them as `uncategorised` for the household to name. The web app runs it on a pasted statement before any model call (`apps/web/src/assistant/statement.ts`).
- `baselines.ts`: the starting numbers. They are the project's own round values at US national price level 1.00, not a sourced dataset, and are always shown as a draft to adjust.
- `defaults.ts`: scope and essential defaults by category, shared by the cost-of-living draft and the statement roll-up.
- `index.ts`: everything above plus `ESTIMATORS`, a registry keyed by id for the assistant's `interview.start` tool.

## Rules the household should be able to read

Health band. Good: no conditions, or one minor condition (high blood pressure, high cholesterol, asthma or COPD, arthritis, depression or anxiety, thyroid) with at most two medications, no tobacco and care at most yearly. Complex: three or more conditions, or heart disease, cancer history or kidney disease together with another condition, or five or more medications, or monthly care. Managed: everything in between (one or two conditions, three to four medications, tobacco, quarterly care).

Long-term-care risk. Dementia in the family counts two points; heart disease, kidney disease, type 2 diabetes or depression or anxiety count one each (at most two); low activity one; the obese weight band one; high activity takes one off. Zero or less is low, one or two is medium, three or more is high. The result is never lower than the pack's utilisation row says for the band.

## Errors

Every estimator fails loudly: an unknown location names the id and the chain searched; a missing pack value names the path; an answer outside its fixed list names the question and the allowed values. Nothing substitutes a silent default.

## Tests

`pnpm vitest run packages/estimators`. The tests reuse the engine's synthetic fixture packs and household and add a Portugal fixture of their own for criterion 12.
