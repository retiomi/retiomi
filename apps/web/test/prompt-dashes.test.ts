// Issue 69: a dash the household or the model wrote never stops the assistant; the app's own wording keeps the no-dash rule.
import { describe, expect, it } from 'vitest';
import { buildSystemPrompt, decisionsBlock, goalsBlock, openQuestionsBlock, planSummary, type PromptInput } from '../src/assistant/prompt.js';
import { exampleHousehold } from '../src/example/household.js';
import { DEFAULT_GUIDE, guideBlock, guideProgress } from '../src/guide/guide.js';
import { planCoverage } from '../src/state/coverage.js';

const EM = '—';
const EN = '–';
const DASH = /[–—]/;
const TODAY = { year: 2026, month: 11 };

function input(over: Partial<PromptInput> = {}): PromptInput {
  const plan = exampleHousehold();
  return { now: '2026-11-04T00:00:00Z', plan, scenarios: [], topicLabel: 'Summary', openQuestions: [], guide: null, memory: [], tier: 'strong', conversionWindow: null, hasTaxDeferred: false, hasRelocation: false, summary: null, dropped: 0, ...over };
}

describe('dashes in household text (issue 69)', () => {
  it('a plan with a dash in every household field builds a prompt, each dash shown as a hyphen', () => {
    const plan = exampleHousehold();
    plan.name = `Plan ${EM} main`;
    plan.goals![0] = { ...plan.goals![0]!, statement: `Stop working ${EM} mid 2029` };
    plan.accounts[0] = { ...plan.accounts[0]!, label: `Brokerage ${EN} joint` };
    plan.realEstate[0] = { ...plan.realEstate[0]!, label: `Home ${EM} main` };
    plan.household.people[0] = { ...plan.household.people[0]!, label: `Person ${EN} one` };
    plan.decisions = [{ id: 'd1', kind: 'lifestyle', statement: `Keep the home ${EM} for now`, rationale: `Family ${EN} reasons`, affects: [], madeOn: '2026-11-01' }];
    const text = buildSystemPrompt(
      input({
        plan,
        scenarios: [{ id: 'plan-a', name: `Base ${EM} case`, active: true }],
        memory: [{ id: 'm1', kind: 'preference', text: `Prefers cash ${EM} always`, madeOn: '2026-11-01' }],
        summary: `They retire soon ${EN} both of them.`,
      }),
    );
    expect(text).not.toMatch(DASH);
    expect(text).toContain('Stop working - mid 2029');
    expect(text).toContain('Prefers cash - always');
    expect(text).toContain('They retire soon - both of them.');
    expect(text).toContain('Base - case');
  });

  it('the app\'s own words are still held to the rule', () => {
    expect(() => buildSystemPrompt(input({ topicLabel: `Summary ${EM} all` }))).toThrow('an em or en dash reached the system prompt');
  });

  it('the blocks built from state add no dash of their own for the example household', () => {
    const plan = exampleHousehold();
    plan.decisions = [{ id: 'd1', kind: 'lifestyle', statement: 'Keep the home', rationale: 'Family reasons', affects: [], madeOn: '2026-11-01' }];
    const blocks = [planSummary(plan), goalsBlock(plan), decisionsBlock(plan), openQuestionsBlock([]), guideBlock(guideProgress(DEFAULT_GUIDE, planCoverage(plan, TODAY)))];
    for (const b of blocks) expect(b).not.toMatch(DASH);
  });
});
