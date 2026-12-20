// @vitest-environment jsdom
// Decision 107 (criterion 68), the form: an income-ceiling phase shows a checkbox "Lift income over the line where the
// premium credit starts", checked when the field is absent, and while it is checked the margin, 2 when absent.
// Unchecking writes `climb: false` and hides the margin; checking removes the field; the margin is written only when it
// is not 2, so a phase left at the defaults is stored as it always was. The Strategies card shows a check's detail when
// the check holds too, which is where the lift is reported.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import type { Plan, StrategyComparison, WithdrawalPolicy } from '@planner/engine';
import { AnalyticsContext, ResultCache } from '../src/analytics/provider.js';
import { exampleHousehold } from '../src/example/household.js';
import { Strategies } from '../src/forms/Strategies.js';
import { StrategyPhases } from '../src/forms/StrategyPhases.js';
import { StoreContext } from '../src/state/hooks.js';
import type { EngineClient } from '../src/worker/client.js';
import { makeStore } from './helpers.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

type Ceiling = Extract<WithdrawalPolicy, { kind: 'incomeCeiling' }>;
const DEFAULTS: Ceiling = { kind: 'incomeCeiling', fplPct: 400, marginToday: 2000 };
const CHECKBOX = 'Lift income over the line where the premium credit starts';
const MARGIN = 'Go over it by, % of the line';

function planWith(policy: Ceiling): Plan {
  return { ...exampleHousehold(), strategy: { withdrawal: [{ id: 'ceiling', start: { kind: 'start' }, policy }] } };
}

function open(policy: Ceiling) {
  const plan = planWith(policy);
  const store = makeStore(plan);
  const view = render(h(StoreContext.Provider, { value: store }, h(StrategyPhases, { plan, onDone: () => undefined })));
  const box = () => view.getByLabelText(CHECKBOX) as HTMLInputElement;
  const margin = () => view.queryByLabelText(MARGIN) as HTMLInputElement | null;
  const save = () => view.container.querySelector('[data-action="save-phases"]') as HTMLButtonElement;
  const saved = (): WithdrawalPolicy => store.getState().plans[plan.id]!.strategy!.withdrawal![0]!.policy;
  return { view, box, margin, save, saved };
}

describe('the phase editor: lifting income over the line (Decision 107)', () => {
  it('a phase with neither field shows the checkbox checked and the margin 2, and has nothing to save', () => {
    const f = open(DEFAULTS);
    expect(f.box().checked).toBe(true);
    expect(f.margin()!.value).toBe('2');
    expect(f.save().disabled).toBe(true);
  });

  it('unchecking writes climb: false and hides the margin', () => {
    const f = open(DEFAULTS);
    fireEvent.click(f.box());
    expect(f.box().checked).toBe(false);
    expect(f.margin()).toBeNull();
    fireEvent.click(f.save());
    expect(f.saved()).toEqual({ kind: 'incomeCeiling', fplPct: 400, marginToday: 2000, climb: false });
  });

  it('unchecking and checking again leaves the phase as it was stored', () => {
    const f = open(DEFAULTS);
    fireEvent.click(f.box());
    fireEvent.click(f.box());
    expect(f.box().checked).toBe(true);
    expect(f.margin()!.value).toBe('2');
    expect(f.save().disabled).toBe(true);
  });

  it('checking removes the field: it never writes climb: true', () => {
    const f = open({ ...DEFAULTS, climb: false });
    expect(f.box().checked).toBe(false);
    expect(f.margin()).toBeNull();
    fireEvent.click(f.box());
    fireEvent.click(f.save());
    expect(f.saved()).toEqual(DEFAULTS);
    expect('climb' in f.saved()).toBe(false);
  });

  it('a margin of 5 is written, and setting it back to 2 removes the field', () => {
    const f = open(DEFAULTS);
    fireEvent.change(f.margin()!, { target: { value: '5' } });
    fireEvent.click(f.save());
    expect(f.saved()).toEqual({ ...DEFAULTS, climbMarginPct: 5 });
    cleanup();

    const g = open({ ...DEFAULTS, climbMarginPct: 5 });
    expect(g.margin()!.value).toBe('5');
    fireEvent.change(g.margin()!, { target: { value: '2' } });
    fireEvent.click(g.save());
    expect(g.saved()).toEqual(DEFAULTS);
    expect('climbMarginPct' in g.saved()).toBe(false);
  });

  it('a margin out of range is named and blocks saving', () => {
    const f = open(DEFAULTS);
    fireEvent.change(f.margin()!, { target: { value: '26' } });
    expect(f.view.container.textContent).toContain('The margin over the line is from 0% to 25% of it');
    expect(f.save().disabled).toBe(true);
  });
});

describe('the Strategies card (Decision 107)', () => {
  it('turning the climb off drops a margin that could not be saved, and keeps one that could', () => {
    const f = open(DEFAULTS);
    fireEvent.change(f.margin()!, { target: { value: '26' } });
    fireEvent.click(f.box());
    expect(f.margin()).toBeNull();
    expect(f.save().disabled).toBe(false);
    fireEvent.click(f.save());
    expect(f.saved()).toEqual({ ...DEFAULTS, climb: false });
    cleanup();
    const g = open({ ...DEFAULTS, climbMarginPct: 5 });
    fireEvent.click(g.box());
    fireEvent.click(g.save());
    expect(g.saved()).toEqual({ ...DEFAULTS, climb: false, climbMarginPct: 5 });
  });

  it("shows the fourth check's detail for a climbing plan, though the check holds", async () => {
    const plan = planWith(DEFAULTS);
    const detail = 'Lifted over the line in 5 years, first 2027';
    const money = { today: 1, todayLived: 1, future: 1 };
    const comparison = {
      passMarkPct: 80,
      paths: 200,
      currentId: 'income-ceiling',
      results: [
        {
          id: 'income-ceiling',
          label: 'Income under the premium-credit limit, budget as written',
          summary: 'summary',
          strategy: plan.strategy!,
          netWorth: money,
          spending: money,
          taxes: money,
          successRatePct: 90,
          yearsCut: 0,
          lowestOptionalPct: 100,
          passes: true,
          checks: [
            { slot: 'withdrawal', phaseId: 'ceiling', check: 'Income stays over the line where the premium credit starts or Medicaid ends', passed: true, detail },
            { slot: 'withdrawal', phaseId: 'ceiling', check: 'Income stays under the level where the premium credit is lost', passed: true, detail: '' },
          ],
        },
      ],
    } as unknown as StrategyComparison;
    const client = { compareStrategies: async () => ({ result: comparison }) } as unknown as EngineClient;
    const view = render(h(StoreContext.Provider, { value: makeStore(plan) }, h(AnalyticsContext.Provider, { value: { client, startYear: 2026, cache: new ResultCache() } }, h(Strategies, { plan }))));
    fireEvent.click(view.container.querySelector('[data-action="compare-strategies"]') as HTMLButtonElement);
    await waitFor(() => expect(view.queryByTestId('strategy-results')).not.toBeNull());
    const items = [...view.container.querySelectorAll('.strategy-checks li')];
    expect(items).toHaveLength(2);
    expect(items[0]!.getAttribute('data-passed')).toBe('yes');
    expect(items[0]!.textContent).toContain(detail);
    // a check with nothing to say shows no stray colon
    expect(items[1]!.querySelector('.muted')).toBeNull();
  });
});
