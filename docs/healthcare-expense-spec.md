# Healthcare by expense: ask what care costs, never about health

Status: Settled, awaiting approval · Owner: the maintainer · Issue: #226 · Superseded-by: —

## Problem

The planner prices care beyond premiums from a person's health. A coverage row carries a three-way choice of how much care the person uses, a switch for reaching the plan's out-of-pocket maximum every year, a list of heavy-care years and a tobacco flag. An optional questionnaire asks about conditions, family history, medications, smoking, weight and activity, and turns the answers into that three-way choice.

The owner does not want the planner to know a person's health situation. A plan needs the money: how much care costs, from when to when, and how the cost grows.

## Goal

The household states its care costs in dollars and dates. The planner asks nothing about health, stores nothing about health, and prices care from those figures and the plan's own out-of-pocket maximum.

Shared measure: files that carry a removed health name — now 36 (measured 2026-12-20) — target 0 — `node scripts/health-names-measure.mjs`

## What it is

- **Coverage rows stay as they are for premiums.** A row still names a person, an age range, the kind of cover, the tier or plan, and any premium the household typed. Premiums are priced exactly as today, except that nobody is rated as a tobacco user.
- **A usual yearly care cost per coverage row.** One figure in today's dollars: what this person pays out of pocket for care in an ordinary year, not counting premiums and not counting any cost listed separately as an ongoing cost. When the household leaves it empty, the planner uses the national average for the person's age group.
- **A list of ongoing care costs.** One entry per cost the household knows about: a long-term medication, constant care, a year of heavy treatment. Each has a person, a label, an amount a year, a first year, a last year or none, how it grows, and whether insurance covers it.
- **One cap rule.** In a year, a person's usual cost plus their covered ongoing costs stop at the out-of-pocket maximum of their cover that year. Costs insurance does not cover are added in full.

## What it is not

- Not a change to how premiums, credits, Medicare surcharges or supplemental plans are priced, apart from tobacco.
- Not a change to the long-term-care choice a plan already holds (self-fund a reserve, insured, or the public safety net). That choice and its figures are untouched.
- Not a converter. No plan stored before this change is rewritten.
- Not a scrubber for hand-edited files. The app never asks for health data, never writes any itself, and never has any in the plan or in what the model receives. It does not search the stored card list or card history for a field someone planted in an export file they edited by hand and then imported into their own browser. (Owner, 2026-12-20.)
- Not a new privacy mechanism. With no health answers collected, the code that kept them from the model is removed, not replaced.

## Design

### H1. The plan shape

All fields are under `modules.us.coverage`.

A coverage row (`segments[i]`) loses `healthBand`, `careLevel`, `capYears`, `tobacco` and `basis`. It keeps `oopOverrideAnnual`, which becomes the usual yearly care cost: today's dollars, optional, zero allowed. It excludes anything entered in `careCosts`, so a cost is never counted twice. Every other field of the row is unchanged.

A new list `careCosts[i]`:

- `id` — unique in the list.
- `personId` — a person in the household.
- `label` — the household's own words for the cost. Free text; the planner never reads meaning from it.
- `amountAnnual` — what the household pays for it in a year, in today's dollars, zero or more.
- `fromYear` — the first calendar year it is paid.
- `toYear` — the last calendar year it is paid, inclusive. Absent means for life.
- `growth` — `healthcare`, `general` or `none`. `healthcare` is the default the form offers.
- `covered` — true when the person's insurance covers this cost, so it counts toward the plan's out-of-pocket maximum. The form offers true.

`toYear` before `fromYear`, an unknown `personId` and a repeated `id` are plan problems, reported the way the module reports its other problems.

A person no longer has `healthProfile`, and the `HealthProfile` type is removed. The person record is not covered by the closed schema, so a stored household or an imported file could still carry one. So plan repair (`repairPlan` in `apps/web/src/state/repair.ts`) keeps only a person's listed fields: id, label, birth, retirement and longevity age. Every route by which a plan enters the app's state already passes through it: opening a stored household, importing a file, accepting a card (the assistant's or one that arrived pending in an imported file), and the assistant's preview of a card. Anything else on a person is dropped there, before the plan reaches the engine, the assistant or the stored plan. The rule names no health field. It is the one exception to repair's own rule of never removing a value.

The module section's version stays 1. The schema stays closed, so a section that still carries a removed field is reported as a plan problem ("unknown field"), exactly as any unknown field is today. Nothing converts or rewrites such a section. The owner ruled that no stored plan needs carrying over.

Rollback is by a forward fix. A household saved with `careCosts` and then opened by an earlier release is refused by that release's closed schema and left in storage exactly as it is; it opens again once a release that knows the field is deployed.

### H2. Pricing a year

For each person alive in a projection year, with the coverage row that applies at their age:

1. **Usual cost.** The row's `oopOverrideAnnual` when present. Today a typed figure is charged in full even above the plan's maximum; under this design it is capped like the default (step 4). Otherwise the default: the pack's typical out-of-pocket for the person's age that year, times the location's care price index (`prices.healthcareOop`, already in the packs). Either way it is in start-year dollars and grows with the plan's healthcare inflation rate from the start year, as the typed figure does today.
2. **Ongoing costs.** Each `careCosts` entry for that person with `fromYear <= year` and `toYear` absent or `>= year`. Its amount grows from the start year by the plan's rate for its `growth` category; `none` keeps the typed dollars every year.
3. **The cap.** The maximum is the one the engine already works out for the row's cover: the marketplace plan's out-of-pocket maximum, the Medicare figures for a supplemental plan, the in-network maximum for Medicare Advantage, and the typed maximum for employer cover.
4. **The year's care cost** is `min(cap, usual + covered ongoing) + uncovered ongoing`. When the cover has no maximum (no cover, employer cover with no typed maximum, a national health system, private international cover), nothing is capped: the cost is `usual + covered ongoing + uncovered ongoing`.

Three cases sit outside that rule:

- **No cover (`none`).** The usual cost and the default apply as for any other cover, and nothing is capped. Today a person with no cover and no typed figure is charged nothing for care; that changes.
- **A year on Medicaid.** The usual cost and covered ongoing costs are zero, as the out-of-pocket figure is today. Uncovered ongoing costs are charged in full.
- **No coverage row at the person's age.** There is no usual cost and no cap, as today. Every ongoing cost for the year is charged in full, covered or not.

An ongoing cost for a year after the person's death is not charged. A whole year is charged for any year from `fromYear` to `toYear`; there is no part-year amount.

The cost lands where the out-of-pocket figure lands today (`oopAnnual` on the year's healthcare result), so reports, charts and totals read it without change. Each ongoing cost charged in a year adds a basis row naming the household as its source, as the typed figure does today.

### H3. The default for a household that does not know

The national healthcare pack replaces its `utilisation` section (three rows by health band, each with a long-term-care risk) with `typicalOop`: rows by age group, each a sourced yearly out-of-pocket figure. The age groups are 18 to 44, 45 to 64, and 65 and over, and a person under 18 uses the first row.

The figures come from the same public survey file the current rows cite (the 2024 full-year consolidated file of the Medical Expenditure Panel Survey): the weighted mean out-of-pocket spending per person in each age group. Each row carries its source, link, date and a note on how it was derived, as the current rows do. The pack schema, the pack template and the pack test fixture change with it.

The form shows the default as a figure beside the empty field, so the household sees the number the plan is using.

### H4. Forms

The coverage form drops "How much care you use", "Out-of-pocket maximum reached every year", "Years of heavy care" and "Tobacco user". "Out of pocket" moves out of "Your own figures" into the main fields as "Usual care cost", a year. Its help text says what to count, that costs entered under "Ongoing care costs" are left out, and what the plan uses when the field is empty. The default figure shown beside the empty field comes from the packs already loaded for the plan; while they are not loaded, no figure is shown.

A new form, "Ongoing care costs", sits under the healthcare topic with the fields of H1. Its help text says: an amount you pay yourself each year for something that lasts, such as a regular prescription or care at home; you do not need to say what it is for.

Both forms are entries in the existing form registry and are drawn by the existing form renderer: no new component, so keyboard use, focus order, error display and the narrow-screen layout are the renderer's own. An entry that fails a rule of H1 shows the renderer's field error and is not saved.

### H5. The assistant

The health rule in the system prompt is rewritten. Cover the household names is still proposed at once as coverage rows. For care costs the assistant asks, per person: roughly what they pay out of pocket in a year, and whether there is a cost that will run for years, how much it is a year, and from when to when. It proposes the usual figure on the coverage row and each ongoing cost as a `careCosts` entry, with `covered` true unless the household says insurance does not pay for it. When the household gives a yearly total and an ongoing cost in the same breath, the assistant asks once whether the total already includes it, and when it does, proposes the usual figure as the total less the ongoing cost.

The assistant still never asks what condition, drug, treatment or test anyone has. If the household names one, the assistant does not repeat it or store it, and the label it proposes is a neutral one ("Ongoing prescription", "Care at home").

Both healthcare interviews are removed: the cost-shape interview (`healthcare-costs`) and the questionnaire by conditions (`healthcare-utilisation`), with their estimator code and tests. The code that stripped or refused a health profile in tool results, prompts and the transcript is removed, because nothing holds one.

One refusal replaces it. A proposal is already refused when it names a plan field or a household field the plan does not have. That check is extended to a person: a proposed change to a person, to the people list or to the whole household is refused when a person in it carries a field outside the person's own list (id, label, birth, retirement, longevity age and the others the person type declares). So the model cannot put a profile, or any other unlisted field, on a person, and the check names no health field.

### H6. The what-if lever

The sensitivity lever "healthcare out-of-pocket (health band)" is replaced by "healthcare out-of-pocket": one step up or down scales every usual figure and every ongoing cost by the same factor the premium lever uses. A row on the default is scaled by scaling the default.

### H7. What the earlier spec says

`docs/retirement-planner-spec.md` changes in the build, not here:

- Decision 59 keeps its first rule (care costs are never estimated from a diagnosis; the app never asks for a condition, a drug or a procedure) and loses the cost-shape questions, the stored answers, the tobacco sentence and the optional questionnaire.
- The `HealthSegment` and `HealthProfile` lines of the data model, and the utilisation paragraph of the estimator section, are rewritten to this design.
- Criterion 6 drops tobacco status from its inputs. Criterion 6c is replaced by criteria 3 to 6 below. Criterion 8 (health profile privacy) is replaced by criterion 9 below.

### H8. Build order

Three parts, each green on its own.

1. **Engine and packs, additive.** The `careCosts` list, its plan problems and its pricing under the cap rule of H2, beside the old fields. The pack's `typicalOop` rows beside `utilisation`, used as the default for a row with no typed figure and no health band. The measure script and its ceiling file at 36.
2. **Web app and assistant.** The forms of H4, the rule of H5, the two interviews removed, the example household and the eval cases moved to the new fields. Ceiling lowered to the count that part reaches.
3. **Removal.** The old fields, the band lever and its replacement of H6, the `HealthProfile` type, the person rule of H1 in plan repair, the person-field refusal of H5 in place of the profile guards, tobacco in the premium calculator, and the pack's `utilisation` section. Ceiling 0. The earlier spec and `docs/system-map.md` updated.

The app is released once, after part 3.

## Decisions

- The health questions go entirely: the three-way care choice, the at-maximum switch, heavy-care years, and the detailed questionnaire. (Owner, 2026-12-19.)
- Care is priced from dollars and dates the household gives: a usual yearly figure and a list of ongoing costs. (Owner, 2026-12-19.)
- Tobacco is dropped. Every person is priced at the non-tobacco premium. A tobacco user's marketplace premium is understated by the plan's tobacco factor; this is accepted. (Owner, 2026-12-20.)
- The default for a household that gives no usual figure is the national average for the person's age group. (Owner, 2026-12-20.)
- Each ongoing cost says whether insurance covers it; covered costs stop at the plan's maximum and uncovered ones do not. (Owner, 2026-12-20.)
- No stored plan is converted, and the old values are dropped from the model. (Owner, 2026-12-20.)
- The promise covers what the app asks, writes, holds in the plan and sends to the model. A field planted in a hand-edited import file's cards is not scrubbed from the card list or history. (Owner, 2026-12-20.)
- The long-term-care choice a plan already holds is out of scope and unchanged. (Owner, 2026-12-20.)

## Acceptance criteria

1. **The measure exists and only moves down.** `scripts/health-names-measure.mjs` counts the tracked files under `packages`, `packs`, `apps/web/src`, `apps/web/test`, `apps/web/e2e`, `apps/web/evals/cards/cases.json` and `apps/web/evals/advice` (leaving out `dist` and `generated` folders) that contain any of: `healthBand`, `HealthBand`, `careLevel`, `capYears`, `healthProfile`, `HealthProfile`, `healthcare-utilisation`, `ltcRisk`, or, outside `packs`, the whole words `tobacco` or `smoker` (pack source notes cite published non-tobacco rates and keep their wording). It fails when the count is above the number in `scripts/health-names-measure.ceiling`, and when the count is below it and the ceiling was not lowered in the same change. Check: its own test with a fixture tree at, above and below the ceiling, including a file that holds `tobaccoFactor` only (not counted) and one that holds the whole word (counted).
2. **The measure reaches 0.** Check: `node scripts/health-names-measure.mjs` prints 0 and the ceiling file reads 0.
3. **A typed usual cost is charged as typed.** A person aged 60 on a marketplace plan with a $9,000 maximum and a usual cost of $2,000 is charged $2,000 in the start year. Check: engine unit test.
4. **The default follows age.** With no usual cost and no health band, a person is charged the `typicalOop` row for their age that year times the location's care price index, and the figure changes in the year they move from one age group to the next. Check: engine unit test over a plan that crosses 45 and 65, using the fixture pack's rows.
5. **Covered costs stop at the maximum; uncovered ones do not.** Same person and plan as criterion 3, with a covered ongoing cost of $12,000 and an uncovered one of $30,000: the year's care cost is $9,000 + $30,000 = $39,000. With the covered cost at $3,000 instead it is $5,000 + $30,000 = $35,000. With cover that has no maximum, the first case is $2,000 + $12,000 + $30,000 = $44,000. A typed usual cost of $15,000 with no ongoing cost is charged $9,000. In a year the person is on Medicaid, the first case is $30,000. For a person with no coverage row that year, the first case's two ongoing costs are charged $12,000 + $30,000 = $42,000. Check: engine unit tests, one per case.
6. **Dates and growth are honoured.** An ongoing cost of $1,000 from 2030 to 2032 is charged in those three years only. With `growth` `none` it is $1,000 each year; with `healthcare` at a 5% rate and a 2027 start year it is $1,000 × 1.05³ in 2030. A cost with no `toYear` runs to the person's last year and is not charged after it. Check: engine unit tests.
7. **Bad entries are reported, not priced.** `toYear` before `fromYear`, an unknown `personId`, a repeated `id` and a negative amount each produce a plan problem naming the entry. Check: engine unit test, one per case.
8. **The forms ask for money only.** The coverage form has "Usual care cost" in its main fields and none of the four removed fields; the "Ongoing care costs" form adds, edits and removes an entry, and the projection changes by the entry's amount; an entry whose last year is before its first shows a field error and is not saved. Check: the form registry test, and a browser test that adds one ongoing cost, reads the changed healthcare figure, then tries the bad entry.
9. **Nothing asks about health, and none reaches the plan or the model.** No form field, interview or tool takes a condition, a medication, a habit or a health rating, and no field of the plan holds one. An unlisted field on a person never survives: whether it arrives on a person in an opened or imported household, or by accepting a pending card that came in an imported file, it is absent from the plan in memory, from the plan that is saved next, and from the next model call. The stored card list and card history are outside this criterion (see What it is not). Check: criterion 2 (the names are gone), a test that the estimator registry holds exactly its expected ids, a store test that imports a file with an unlisted field on a person, a store test that imports a file with a pending card writing one and accepts the card, then reads the saved plan and the next prompt, and a tool test that proposes an unlisted field on a person three ways (at the field's path, as a whole person, as a whole household) and is refused each time.
10. **The assistant proposes costs, not a rating.** Told "I pay about $3,000 a year out of pocket and $400 a month for a prescription I'll be on for life", the assistant proposes a usual cost of $3,000 and one ongoing cost of $4,800 a year with no end year and a neutral label, and asks nothing about what the prescription is. Told "about $6,000 a year in all, $400 a month of that is a prescription", it proposes a usual cost of $1,200 and an ongoing cost of $4,800. Told a diagnosis, its reply and its cards do not repeat it. Check: three card eval cases.
11. **Premiums ignore tobacco.** The marketplace premium for a household equals the recorded calculator output for the same household with no tobacco use. Check: the existing premium tests, with the tobacco cases removed.
12. **The lever scales care cost.** One step up on "healthcare out-of-pocket" raises the usual figure, the default and each ongoing cost by the premium lever's step, and one step down lowers them. Check: engine unit test.
13. **The default's figures are sourced.** Each `typicalOop` row carries a source, link, date and derivation note, and the pack check passes. Check: `pnpm pack:check`.
14. **The app still passes its release checks.** Check: on the commit that finishes part 3, the browser tests pass, the advice and card eval records match, and the household replay passes on the release gate's terms.

## Open Questions

None.
