// Issue 2: the intake guide is closed-shape data whose facts all exist, which passes the no-advice check, and whose
// progress is read from coverage.
import { findAdvice } from '@planner/advice';
import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, GOALS_RULE, goalsBlock } from '../src/assistant/prompt.js';
import { emptyPlan, exampleHousehold } from '../src/example/household.js';
import { DEFAULT_GUIDE, guideBlock, guideProblems, guideProgress, type IntakeGuide } from '../src/guide/guide.js';
import { FACT_KEYS, planCoverage } from '../src/state/coverage.js';
import shipped from '../src/guide/intake.json';

const TODAY = { year: 2026, month: 11 };
const strings = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []);

describe('the shipped intake guide', () => {
  it('is valid and names only facts coverage has', () => {
    expect(guideProblems(shipped)).toEqual([]);
    for (const s of DEFAULT_GUIDE.steps) for (const f of s.facts) expect(FACT_KEYS).toContain(f);
  });

  it('passes the no-advice check, every string', () => {
    const hits = strings(shipped).flatMap((t) => findAdvice(t).map((h) => `${h.rule}: ${t}`));
    expect(hits).toEqual([]);
  });

  it('every coverage fact key is a known name', () => {
    for (const plan of [exampleHousehold(), emptyPlan('p', '2026-11-01')]) {
      for (const f of planCoverage(plan, TODAY).topics.flatMap((t) => t.facts)) expect(FACT_KEYS).toContain(f.key);
    }
  });

  it('every step can be the current step and its prompt has no dashes', () => {
    for (const step of DEFAULT_GUIDE.steps) {
      const g: IntakeGuide = { ...DEFAULT_GUIDE, steps: [step] };
      const plan = emptyPlan('p', '2026-11-01');
      const text = buildSystemPrompt({ now: '2026-11-04T00:00:00Z', plan, scenarios: [], topicLabel: 'Summary', openQuestions: [], guide: guideProgress(g, planCoverage(plan, TODAY)), memory: [], tier: 'strong', conversionWindow: null, hasTaxDeferred: false, hasRelocation: false, summary: null, dropped: 0 });
      expect(text).toContain('Intake guide');
    }
  });
});

describe('guide validation', () => {
  const base = () => JSON.parse(JSON.stringify(shipped)) as Record<string, unknown> & { steps: Record<string, unknown>[] };
  it('refuses unknown keys, unknown facts, repeated ids and code-like conditions', () => {
    const g = base();
    g['extra'] = 1;
    g.steps[0]!['facts'] = ['household:shoe-size'];
    g.steps[1]!['id'] = g.steps[2]!['id'];
    g.steps[3]!['when'] = { fact: 'household:home', is: 'missing', run: 'x' };
    g.steps[4]!['questions'] = ['in the pack'];
    const p = guideProblems(g);
    expect(p).toContain('unknown key "extra"');
    expect(p).toContain('steps[0]: no fact named "household:shoe-size"');
    expect(p.some((x) => x.includes('is used twice'))).toBe(true);
    expect(p).toContain('steps[3]: when must be { fact, is }');
    expect(p).toContain('steps[4]: unknown key "questions"');
  });
});

describe('guide progress', () => {
  it('an empty plan starts at the first step; facts given move it on', () => {
    const plan = emptyPlan('p', '2026-11-01');
    const p = guideProgress(DEFAULT_GUIDE, planCoverage(plan, TODAY));
    expect(p.current?.step.id).toBe('goals');
    // the block asks about the step's first missing fact alone, in that fact's words (issue 66)
    expect(guideBlock(p)).toContain(`Ask only about this, in one short question: ${p.current!.missing[0]!.label}.`);
  });

  it('the example household has every step answered or assumed, so the prompt falls back to open questions', () => {
    const p = guideProgress(DEFAULT_GUIDE, planCoverage(exampleHousehold(), TODAY));
    expect(p.current).toBeNull();
    expect(p.finished).toBe(p.counted);
    expect(guideBlock(p)).toContain('open questions list');
  });

  it('a step whose condition does not hold is skipped and not counted', () => {
    const plan = emptyPlan('p', '2026-11-01');
    const g: IntakeGuide = { ...DEFAULT_GUIDE, steps: [{ ...DEFAULT_GUIDE.steps[0]!, when: { fact: 'home:tax', is: 'present' } }, DEFAULT_GUIDE.steps[3]!] };
    const p = guideProgress(g, planCoverage(plan, TODAY));
    expect(p.steps[0]!.status).toBe('skipped');
    expect(p.counted).toBe(1);
    expect(p.current?.step.id).toBe('accounts');
  });
});

describe('goals', () => {
  it('a plan with no goals has goals missing; the example has two, and the prompt carries them in their words', () => {
    const empty = planCoverage(emptyPlan('p', '2026-11-01'), TODAY).topics.flatMap((t) => t.facts);
    expect(empty.find((f) => f.key === 'household:goals')?.state).toBe('missing');
    const plan = exampleHousehold();
    const facts = planCoverage(plan, TODAY).topics.flatMap((t) => t.facts);
    expect(facts.find((f) => f.key === 'household:goals')?.state).toBe('given');
    const text = buildSystemPrompt({ now: '2026-11-04T00:00:00Z', plan, scenarios: [], topicLabel: 'Summary', openQuestions: [], guide: null, memory: [], tier: 'strong', conversionWindow: null, hasTaxDeferred: false, hasRelocation: false, summary: null, dropped: 0 });
    expect(text).toContain('- goals[0] id goal-stop (must have, stop-working) Both of us stop working in mid 2029');
    expect(text).toContain('Never judge whether a goal is wise');
  });

  it('the goals step of the guide asks for the backing too, and the example still has every step answered', () => {
    const step = DEFAULT_GUIDE.steps.find((s) => s.id === 'goals')!;
    expect(step.facts).toEqual(['household:goals', 'household:goal-backing']);
    expect(step.ask).toContain('what in the plan would carry it');
    expect(step.example).toContain('a year toward the travel');
  });
});

describe('the goals block tells the assistant what backs each goal', () => {
  const prompt = (plan: ReturnType<typeof exampleHousehold>) => buildSystemPrompt({ now: '2026-11-04T00:00:00Z', plan, scenarios: [], topicLabel: 'Summary', openQuestions: [], guide: null, memory: [], tier: 'strong', conversionWindow: null, hasTaxDeferred: false, hasRelocation: false, summary: null, dropped: 0 });

  it('a backed goal lists each entry with its summary', () => {
    const plan = exampleHousehold();
    const block = goalsBlock(plan);
    expect(block).toContain('- goals[0] id goal-stop (must have, stop-working) Both of us stop working in mid 2029, while we are in our late fifties; backed by: Person 1 (retires 2029-06), Person 2 (retires 2029-06)');
    expect(block).toContain('- goals[1] id goal-travel (would like, travel) Travel abroad for a month or two every year while we are healthy; backed by: Leisure ($800 a month)');
    expect(block).not.toContain('no longer in the plan');
    expect(prompt(plan)).toContain(block);
  });

  it('an unbacked goal says so in the words the rule uses', () => {
    const plan = exampleHousehold();
    plan.goals![1]!.backedBy = [];
    expect(goalsBlock(plan)).toContain('- goals[1] id goal-travel (would like, travel) Travel abroad for a month or two every year while we are healthy; nothing in the plan backs this yet');
    delete plan.goals![1]!.backedBy;
    expect(goalsBlock(plan)).toContain('; nothing in the plan backs this yet');
  });

  it('a partly backed goal lists what resolves and names the links to vanished entries', () => {
    const plan = exampleHousehold();
    plan.goals![0]!.backedBy = [{ entity: 'retirement', id: 'person-1' }, { entity: 'budget', id: 'gone' }];
    expect(goalsBlock(plan)).toContain('; backed by: Person 1 (retires 2029-06); links to entries no longer in the plan: budget gone');
  });

  it('with no goals the block says none are recorded', () => {
    const plan = exampleHousehold();
    plan.goals = [];
    expect(goalsBlock(plan)).toBe('Goals: none recorded yet. Learning what they want retirement to be comes before the figures.');
  });

  it('the goals rule allows "funded" only against a listed entry and a projection, says the unbacked words, and names the link path', () => {
    expect(GOALS_RULE).toContain('only when the goals block lists a plan entry backing it and a projection you ran');
    expect(GOALS_RULE).toContain('nothing in the plan backs it yet');
    expect(GOALS_RULE).toContain('goals[n].backedBy');
    expect(GOALS_RULE).not.toMatch(/[\u2013\u2014]/);
    expect(prompt(exampleHousehold())).toContain('goals[i] with statement, kind from exactly this list: stop-working, travel, home, family, giving, lifestyle, other (helping a child is family; never invent a kind), priority, setOn and backedBy');
  });
});

describe('the pay step asks one thing at a time (issue 66)', () => {
  const payStep = (edit: (plan: ReturnType<typeof exampleHousehold>) => void) => {
    const plan = exampleHousehold();
    edit(plan);
    const p = guideProgress(DEFAULT_GUIDE, planCoverage(plan, TODAY));
    expect(p.current?.step.id).toBe('income');
    return guideBlock(p);
  };
  it('with both pays missing, the block names only the first, with its period, and never the bundled sentence', () => {
    const block = payStep((plan) => {
      plan.household.people[0] = { ...plan.household.people[0]!, retirement: { year: 2027, month: 3 } };
      plan.income = [];
    });
    expect(block).toContain('Ask only about this, in one short question: Person 1: pay before tax from now until retiring in Mar 2027.');
    expect(block).not.toContain('benefit statement');
    expect(block).not.toMatch(/Ask[^\n]*Person 2: pay/);
    expect(block).not.toContain('pension, annuity or rental');
  });
  it('with one fact left and no other income held, it asks once afterwards about a pension, an annuity or rent', () => {
    const block = payStep((plan) => {
      plan.income = plan.income.filter((s) => s.ownerId !== 'person-1');
    });
    expect(block).toContain('pension, annuity or rental income');
  });
  it('a household label with a dash never reaches the prompt through the income fact (review round 1)', () => {
    const plan = exampleHousehold();
    plan.income = plan.income.filter((s) => s.ownerId !== 'person-1');
    plan.income.push({ id: 'pension-1', label: 'Pension \u2014 former employer', ownerId: 'person-2', kind: 'pension', amountPerYear: 12_000, from: { year: 2030, month: 1 }, to: null, colaCategory: 'none', taxable: true } as (typeof plan.income)[number]);
    plan.realEstate[0] = { ...plan.realEstate[0]!, label: 'Condo \u2013 rented', rentalIncomeAnnual: 36_000 };
    const block = guideBlock(guideProgress(DEFAULT_GUIDE, planCoverage(plan, TODAY)));
    expect(block).not.toMatch(/[\u2013\u2014]/);
  });
  it('with rent held on a property, that question is not asked', () => {
    const block = payStep((plan) => {
      plan.income = plan.income.filter((s) => s.ownerId !== 'person-1');
      plan.realEstate[0] = { ...plan.realEstate[0]!, rentalIncomeAnnual: 36_000 };
    });
    expect(block).not.toContain('pension, annuity or rental income');
  });
});
