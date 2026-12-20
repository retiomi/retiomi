# Marketplace years under the line where the premium credit starts, on the contract households

Captured 2026-12-06 about 5:05 PM PT, at main 97abc76, for Decision 107 (issue 169).

Command: a throwaway vitest file in `packages/engine/test` that, for each of `CONTRACT_HOUSEHOLDS`, ran
`runProjection(plan, shippedPacks('2026-11-07'), { band: 'expected', startYear: 2026 })` on the plan as set and on the
plan with `DEFAULT_INCOME_CEILING` from the start in its withdrawal slot, and counted the years with a healthcare row
carrying `cliff`: all of them, those with `medicaid: true`, and those not Medicaid whose row `magi` is under
`cliff.floorIncome`. Run with `pnpm vitest run`; exit status 0 (1 test passed). The file was deleted after the run.

Output:

```
early-retiree | as set | marketplace years 20 | priced as Medicaid 0 | under the line, not Medicaid 0
early-retiree | with the income ceiling | marketplace years 20 | priced as Medicaid 0 | under the line, not Medicaid 0
conversion-window | as set | marketplace years 7 | priced as Medicaid 0 | under the line, not Medicaid 0
conversion-window | with the income ceiling | marketplace years 7 | priced as Medicaid 0 | under the line, not Medicaid 0
claiming-ages | as set | marketplace years 5 | priced as Medicaid 0 | under the line, not Medicaid 0
claiming-ages | with the income ceiling | marketplace years 5 | priced as Medicaid 0 | under the line, not Medicaid 0
sell-the-home | as set | marketplace years 1 | priced as Medicaid 0 | under the line, not Medicaid 0
sell-the-home | with the income ceiling | marketplace years 1 | priced as Medicaid 0 | under the line, not Medicaid 0
medicare-single | as set | marketplace years 0 | priced as Medicaid 0 | under the line, not Medicaid 0
medicare-single | with the income ceiling | marketplace years 0 | priced as Medicaid 0 | under the line, not Medicaid 0
moving-states | as set | marketplace years 6 | priced as Medicaid 0 | under the line, not Medicaid 0
moving-states | with the income ceiling | marketplace years 6 | priced as Medicaid 0 | under the line, not Medicaid 0
spend-to-zero | as set | marketplace years 4 | priced as Medicaid 0 | under the line, not Medicaid 0
spend-to-zero | with the income ceiling | marketplace years 4 | priced as Medicaid 0 | under the line, not Medicaid 0
with-pension | as set | marketplace years 6 | priced as Medicaid 0 | under the line, not Medicaid 0
with-pension | with the income ceiling | marketplace years 6 | priced as Medicaid 0 | under the line, not Medicaid 0
```

Reading: no contract household has a marketplace year under the line, so Decision 107 moves no pinned figure, and its
tests need a hand-made household.

## Second read: unsettled years (about 5:35 PM PT, same commit, same method, exit status 0)

Counted the years with a healthcare row carrying `unsettled: true`.

```
early-retiree | as set | unsettled years 0
early-retiree | with the income ceiling | unsettled years 0
conversion-window | as set | unsettled years 0
conversion-window | with the income ceiling | unsettled years 0
claiming-ages | as set | unsettled years 1 (2027)
claiming-ages | with the income ceiling | unsettled years 1 (2027)
sell-the-home | as set | unsettled years 0
sell-the-home | with the income ceiling | unsettled years 0
medicare-single | as set | unsettled years 0
medicare-single | with the income ceiling | unsettled years 0
moving-states | as set | unsettled years 0
moving-states | with the income ceiling | unsettled years 0
spend-to-zero | as set | unsettled years 0
spend-to-zero | with the income ceiling | unsettled years 0
with-pension | as set | unsettled years 0
with-pension | with the income ceiling | unsettled years 0
```

Reading: `claiming-ages` has one unsettled year (2027) with or without the ceiling; which line it sits at was not read.

## Correction and rerun (2026-12-08 about 12:14 AM PT, at 97abc76 plus this branch's documents; engine source as on main 97abc76)

The first read above says it compared a healthcare row's `magi` with `cliff.floorIncome`. Healthcare rows have no
`magi` field, so that comparison was false for every row and its zero counts proved nothing (found in review of pull
request 173). The read was run again on the right field.

Command: a throwaway vitest file in `packages/engine/test` that, for each of `CONTRACT_HOUSEHOLDS`, printed whether the
plan as set holds an `incomeCeiling` policy, then ran `runProjection(plan, shippedPacks('2026-11-07'), { band:
'expected', startYear: 2026 })` on the plan as set and on the plan with `DEFAULT_INCOME_CEILING` from the start in its
withdrawal slot. For each year with a healthcare row carrying `cliff` it compared the year row's `magi` (`YearRow.magi`,
the committed year's income) with that row's `cliff.floorIncome`, and listed the years whose row carries
`unsettled: true` with the two lines. Run with `pnpm vitest run`; exit status 0 (1 test passed). The file was deleted
after the run.

Output:

```
early-retiree | plan as set holds an income ceiling: false
early-retiree | as set | marketplace years 20 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
early-retiree | with the income ceiling | marketplace years 20 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
conversion-window | plan as set holds an income ceiling: false
conversion-window | as set | marketplace years 7 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
conversion-window | with the income ceiling | marketplace years 7 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
claiming-ages | plan as set holds an income ceiling: false
claiming-ages | as set | marketplace years 5 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 1: 2027 (year row magi 36777, line where the credit starts 21640, line where it is lost 86560)
claiming-ages | with the income ceiling | marketplace years 5 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 1: 2027 (year row magi 36777, line where the credit starts 21640, line where it is lost 86560)
sell-the-home | plan as set holds an income ceiling: false
sell-the-home | as set | marketplace years 1 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
sell-the-home | with the income ceiling | marketplace years 1 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
medicare-single | plan as set holds an income ceiling: false
medicare-single | as set | marketplace years 0 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
medicare-single | with the income ceiling | marketplace years 0 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
moving-states | plan as set holds an income ceiling: false
moving-states | as set | marketplace years 6 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
moving-states | with the income ceiling | marketplace years 6 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
spend-to-zero | plan as set holds an income ceiling: false
spend-to-zero | as set | marketplace years 4 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
spend-to-zero | with the income ceiling | marketplace years 4 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
with-pension | plan as set holds an income ceiling: false
with-pension | as set | marketplace years 6 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
with-pension | with the income ceiling | marketplace years 6 | priced as Medicaid 0 | year row magi under cliff.floorIncome, not Medicaid 0 | unsettled 0
```

A second throwaway file printed the engine's own note for the unsettled year (exit status 0, deleted after the run):

```
claiming-ages | as set | healthcare: 2027 did not settle: priced one way the household's income lands under the line where the premium credit starts and priced the other way it lands over, so the year is priced with no credit and what the household pays depends on which side its income lands
claiming-ages | with the income ceiling | healthcare: 2027 did not settle: priced one way the household's income lands under the line where the premium credit starts and priced the other way it lands over, so the year is priced with no credit and what the household pays depends on which side its income lands
```

Reading:

- No contract household's plan as set holds an income ceiling. The climb is part of that policy, so it never runs on
  the plans as set, and that is why no pinned figure moves.
- With the ceiling applied, no contract household has a marketplace year that settles under the line where the credit
  starts.
- `claiming-ages` in 2027 is unsettled at the line where the premium credit starts, with the ceiling and without it:
  priced with no credit the year's income is over that line (the committed year row shows 36,777 against a line of
  21,640), and priced with the credit it lands under it. The line where the credit is lost (86,560) is not involved.
