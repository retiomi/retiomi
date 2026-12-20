// Issue 3: an adviser guide is an overlay on the shipped intake guide. Reword, hide, add and order each change the
// result; every malformed overlay is refused with the path and the reason; the result is itself a valid guide; the
// loader uses the shipped guide on 404 and rejects a present but bad overlay with its problems listed.
import { describe, expect, it } from 'vitest';
import { DEFAULT_GUIDE, guideBlock, guideProblems, guideProgress, type IntakeGuide } from '../src/guide/guide.js';
import { evaluateOverlay, loadGuide } from '../src/guide/load.js';
import { applyOverlay, overlayProblems } from '../src/guide/overlay.js';
import { FACT_KEYS, planCoverage } from '../src/state/coverage.js';
import { emptyPlan } from '../src/example/household.js';

const ids = (g: IntakeGuide) => g.steps.map((s) => s.id);
const BASE_IDS = ids(DEFAULT_GUIDE);

const NEW_STEP = {
  op: 'add',
  id: 'assumptions',
  title: 'Growth and inflation you expect',
  goal: 'The return and inflation rates the projection runs with.',
  haveReady: ['A view on long-run returns, or leave the defaults'],
  facts: ['assumptions:returns', 'assumptions:inflation'],
  ask: 'Do you want to set your own return and inflation assumptions, or use the defaults?',
  example: 'Use 5 percent growth and 3 percent inflation.',
};

function overlay(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { schema: 'intake-guide-overlay/1', id: 'acme-advisers', steps: [], ...extra };
}

describe('overlayProblems', () => {
  it('accepts an overlay that rewords, hides, adds and orders', () => {
    const o = overlay({
      title: 'Your plan with Acme',
      steps: [
        { op: 'reword', id: 'goals', title: 'Your retirement picture', ask: 'Tell us what you want retirement to look like.' },
        { op: 'hide', id: 'wishes' },
        { ...NEW_STEP, after: 'income' },
      ],
      order: ['goals', 'household', 'where', 'accounts', 'income', 'assumptions', 'spending', 'home', 'debts', 'healthcare'],
    });
    expect(overlayProblems(o)).toEqual([]);
  });

  it('refuses a non-object, a wrong schema, a bad id, an empty title and unknown keys, naming each', () => {
    expect(overlayProblems(null)).toEqual(['the overlay is not an object']);
    expect(overlayProblems([])).toEqual(['the overlay is not an object']);
    expect(overlayProblems(overlay({ schema: 'intake-guide/1' }))).toEqual(['schema must be "intake-guide-overlay/1"']);
    expect(overlayProblems(overlay({ id: 'Acme Advisers' }))).toEqual(['id must be lower-case words joined by dashes']);
    expect(overlayProblems(overlay({ title: ' ' }))).toEqual(['title is empty']);
    expect(overlayProblems(overlay({ rules: [] }))).toEqual(['unknown key "rules"']);
    expect(overlayProblems(overlay({ steps: 'goals' }))).toEqual(['steps must be a list']);
  });

  it('refuses a step that is not an object, has no op, or a malformed or repeated id', () => {
    expect(overlayProblems(overlay({ steps: ['goals'] }))).toEqual(['steps[0] is not an object']);
    expect(overlayProblems(overlay({ steps: [{ id: 'goals' }] }))).toEqual(['steps[0]: op must be reword, hide or add']);
    expect(overlayProblems(overlay({ steps: [{ op: 'hide', id: 'Goals!' }] }))).toEqual(['steps[0]: id must be lower-case words joined by dashes']);
    expect(overlayProblems(overlay({ steps: [{ op: 'hide', id: 'goals' }, { op: 'reword', id: 'goals', title: 'x' }] }))).toEqual([
      'steps[1]: step "goals" is named twice in the overlay',
    ]);
  });

  it('reword: refuses facts, unknown keys, an unknown step, an empty change and empty words', () => {
    expect(overlayProblems(overlay({ steps: [{ op: 'reword', id: 'goals', facts: ['household:goals'] }] }))).toEqual([
      'steps[0]: facts cannot be changed by reword; they tie the step to coverage. Hide the step and add a new one instead',
      'steps[0]: reword changes nothing; give at least one of title, goal, haveReady, ask, example',
    ]);
    expect(overlayProblems(overlay({ steps: [{ op: 'reword', id: 'goals', title: 'x', when: { fact: 'household:goals', is: 'missing' } }] }))).toEqual([
      'steps[0]: unknown key "when"',
    ]);
    expect(overlayProblems(overlay({ steps: [{ op: 'reword', id: 'pets', title: 'x' }] }))).toEqual(['steps[0]: no step "pets" in the guide to reword']);
    expect(overlayProblems(overlay({ steps: [{ op: 'reword', id: 'goals' }] }))).toEqual([
      'steps[0]: reword changes nothing; give at least one of title, goal, haveReady, ask, example',
    ]);
    expect(overlayProblems(overlay({ steps: [{ op: 'reword', id: 'goals', title: '', haveReady: [] }] }))).toEqual([
      'steps[0]: title is empty',
      'steps[0]: haveReady must be a non-empty list of text',
    ]);
  });

  it('reword: refuses wording that reads as advice', () => {
    const problems = overlayProblems(overlay({ steps: [{ op: 'reword', id: 'accounts', ask: 'You should move everything into a Roth this year.' }] }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^steps\[0\]: ask reads as advice \(/);
  });

  it('hide: refuses unknown keys, an unknown step, and hiding every step', () => {
    expect(overlayProblems(overlay({ steps: [{ op: 'hide', id: 'goals', title: 'x' }] }))).toEqual(['steps[0]: unknown key "title"']);
    expect(overlayProblems(overlay({ steps: [{ op: 'hide', id: 'pets' }] }))).toEqual(['steps[0]: no step "pets" in the guide to hide']);
    expect(overlayProblems(overlay({ steps: BASE_IDS.map((id) => ({ op: 'hide', id })) }))).toEqual(['every step is hidden; the guide would be empty']);
  });

  it('add: refuses an existing id, missing fields, an unknown fact, unknown keys and a bad after', () => {
    expect(overlayProblems(overlay({ steps: [{ ...NEW_STEP, id: 'goals' }] }))).toEqual([
      'steps[0]: a step "goals" already exists in the guide; reword it or pick a new id',
    ]);
    const { ask: _ask, ...noAsk } = NEW_STEP;
    expect(overlayProblems(overlay({ steps: [noAsk] }))).toEqual(['steps[0]: ask is empty']);
    expect(overlayProblems(overlay({ steps: [{ ...NEW_STEP, facts: ['pets:any'] }] }))).toEqual(['steps[0]: no fact named "pets:any"']);
    expect(overlayProblems(overlay({ steps: [{ ...NEW_STEP, rules: ['x'] }] }))).toEqual(['steps[0]: unknown key "rules"']);
    expect(overlayProblems(overlay({ steps: [{ ...NEW_STEP, after: 'pets' }] }))).toEqual(['steps[0]: after names no step "pets" in the resulting guide']);
    expect(overlayProblems(overlay({ steps: [{ ...NEW_STEP, after: 'wishes' }, { op: 'hide', id: 'wishes' }] }))).toEqual([
      'steps[0]: after names no step "wishes" in the resulting guide',
    ]);
    expect(overlayProblems(overlay({ steps: [{ ...NEW_STEP, after: 7 }] }))).toEqual(['steps[0]: after must name a step']);
  });

  it('add: a step may sit after another added step and may carry a when condition', () => {
    const second = { ...NEW_STEP, id: 'order-of-draw', facts: ['money-flows:order'], after: 'assumptions', when: { fact: 'accounts:any', is: 'given' } };
    expect(overlayProblems(overlay({ steps: [NEW_STEP, second] }))).toEqual([]);
  });

  it('order: must be a full permutation of the resulting step ids', () => {
    expect(overlayProblems(overlay({ order: 'goals' }))).toEqual(['order must be a list of step ids']);
    expect(overlayProblems(overlay({ order: [...BASE_IDS.slice(1), 'goals'] }))).toEqual([]);
    expect(overlayProblems(overlay({ order: BASE_IDS.slice(1) }))).toEqual(['order is missing "goals"']);
    expect(overlayProblems(overlay({ order: [...BASE_IDS, 'goals'] }))).toEqual(['order repeats "goals"']);
    expect(overlayProblems(overlay({ order: [...BASE_IDS, 'pets'] }))).toEqual(['order names no step "pets" in the resulting guide']);
    expect(overlayProblems(overlay({ steps: [{ op: 'hide', id: 'wishes' }], order: BASE_IDS }))).toEqual(['order names no step "wishes" in the resulting guide']);
    expect(overlayProblems(overlay({ steps: [NEW_STEP], order: BASE_IDS }))).toEqual(['order is missing "assumptions"']);
  });
});

describe('applyOverlay', () => {
  it('rewords only the fields given and leaves facts alone', () => {
    const g = applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ op: 'reword', id: 'goals', title: 'Your retirement picture', haveReady: ['One line on what matters'] }] }));
    const goals = g.steps[0]!;
    const before = DEFAULT_GUIDE.steps[0]!;
    expect(goals.title).toBe('Your retirement picture');
    expect(goals.haveReady).toEqual(['One line on what matters']);
    expect(goals.goal).toBe(before.goal);
    expect(goals.ask).toBe(before.ask);
    expect(goals.facts).toEqual(before.facts);
    expect(ids(g)).toEqual(BASE_IDS);
    expect(g.title).toBe(DEFAULT_GUIDE.title);
    expect(g.id).toBe('acme-advisers');
  });

  it('hides a step', () => {
    const g = applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ op: 'hide', id: 'wishes' }] }));
    expect(ids(g)).toEqual(BASE_IDS.filter((id) => id !== 'wishes'));
  });

  it('adds a step after a named one, or at the end, and after a step added earlier', () => {
    const afterIncome = applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ ...NEW_STEP, after: 'income' }] }));
    expect(ids(afterIncome)).toEqual([...BASE_IDS.slice(0, 5), 'assumptions', ...BASE_IDS.slice(5)]);
    const atEnd = applyOverlay(DEFAULT_GUIDE, overlay({ steps: [NEW_STEP] }));
    expect(ids(atEnd)).toEqual([...BASE_IDS, 'assumptions']);
    const second = { ...NEW_STEP, id: 'order-of-draw', facts: ['money-flows:order'], after: 'assumptions' };
    const chained = applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ ...NEW_STEP, after: 'goals' }, second] }));
    expect(ids(chained).slice(0, 3)).toEqual(['goals', 'assumptions', 'order-of-draw']);
  });

  it('orders the result and takes the overlay title', () => {
    const order = ['household', 'goals', ...BASE_IDS.slice(2).filter((id) => id !== 'wishes'), 'assumptions'];
    const g = applyOverlay(DEFAULT_GUIDE, overlay({ title: 'Planning with Acme', steps: [{ op: 'hide', id: 'wishes' }, NEW_STEP], order }));
    expect(ids(g)).toEqual(order);
    expect(g.title).toBe('Planning with Acme');
  });

  it('the result passes guideProblems and names only facts coverage has', () => {
    const g = applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ op: 'reword', id: 'goals', title: 'x' }, { op: 'hide', id: 'home' }, NEW_STEP], order: [...BASE_IDS.filter((id) => id !== 'home'), 'assumptions'] }));
    expect(guideProblems(g)).toEqual([]);
    for (const s of g.steps) for (const f of s.facts) expect(FACT_KEYS).toContain(f);
  });

  it('is pure: the shipped guide is untouched', () => {
    const snapshot = JSON.stringify(DEFAULT_GUIDE);
    applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ op: 'reword', id: 'goals', haveReady: ['x'] }, { op: 'hide', id: 'wishes' }, NEW_STEP] }));
    expect(JSON.stringify(DEFAULT_GUIDE)).toBe(snapshot);
  });

  it('throws naming every problem when the overlay is invalid', () => {
    expect(() => applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ op: 'hide', id: 'pets' }], order: ['goals'] }))).toThrow(
      /adviser guide: steps\[0\]: no step "pets" in the guide to hide; order is missing "household"/,
    );
  });

  it('the reworded words reach the model through guideBlock and nothing else changes', () => {
    const g = applyOverlay(DEFAULT_GUIDE, overlay({ steps: [{ op: 'reword', id: 'goals', title: 'Your retirement picture', ask: 'What should retirement look like for you?' }] }));
    const block = guideBlock(guideProgress(g, planCoverage(emptyPlan('p', '2026-11-01'), { year: 2026, month: 11 })));
    expect(block).toContain('Current step 1, "Your retirement picture"');
    expect(block).toContain('"What should retirement look like for you?"');
  });
});

describe('loadGuide', () => {
  const respond = (body: string, status = 200) => (async () => new Response(body, { status })) as typeof fetch;

  it('404 means the shipped guide, with nothing rejected', async () => {
    const r = await loadGuide('/guide', respond('', 404));
    expect(r).toEqual({ guide: DEFAULT_GUIDE, source: 'shipped', problems: [] });
  });

  it('a network failure or another status falls back loudly', async () => {
    const down = (async () => {
      throw new Error('offline');
    }) as typeof fetch;
    expect((await loadGuide('/guide', down)).rejected).toBe('/guide/overlay.json: offline');
    expect((await loadGuide('/guide', respond('', 500))).rejected).toBe('/guide/overlay.json returned 500');
  });

  it('invalid JSON is rejected naming the file', async () => {
    const r = await loadGuide('/guide', respond('{not json'));
    expect(r.source).toBe('shipped');
    expect(r.guide).toBe(DEFAULT_GUIDE);
    expect(r.rejected).toBe('/guide/overlay.json is not valid JSON');
  });

  it('an invalid overlay is rejected with every problem listed and the shipped guide used', async () => {
    const r = await loadGuide('/guide', respond(JSON.stringify(overlay({ steps: [{ op: 'hide', id: 'pets' }], extra: 1 }))));
    expect(r.source).toBe('shipped');
    expect(r.guide).toBe(DEFAULT_GUIDE);
    expect(r.rejected).toBe('/guide/overlay.json has 2 problems');
    expect(r.problems).toEqual(['unknown key "extra"', 'steps[0]: no step "pets" in the guide to hide']);
  });

  it('a valid overlay is applied', async () => {
    const r = await loadGuide('/guide', respond(JSON.stringify(overlay({ steps: [{ op: 'reword', id: 'goals', title: 'Your retirement picture' }, { op: 'hide', id: 'wishes' }] }))));
    expect(r.source).toBe('deployment');
    expect(r.problems).toEqual([]);
    expect(r.rejected).toBeUndefined();
    expect(r.guide.steps[0]!.title).toBe('Your retirement picture');
    expect(ids(r.guide)).not.toContain('wishes');
    expect(guideProblems(r.guide)).toEqual([]);
  });

  it('evaluateOverlay works against a given base', () => {
    const r = evaluateOverlay(overlay({ steps: [{ op: 'hide', id: 'goals' }] }), '/guide/overlay.json');
    expect(r.source).toBe('deployment');
    expect(ids(r.guide)).toEqual(BASE_IDS.slice(1));
  });
});
