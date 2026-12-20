// The five engine analyses as assistant tools (strategy.compare, benchmark.read, claiming.explore, downturn.explore,
// spenddown.explore):
// each returns the engine's figures with a money token on every amount, writes nothing, carries ready changes that
// plan.propose accepts as a card, and names no choice better.
import { describe, expect, it } from 'vitest';
import { executeTool, toolDefinitions } from '../src/assistant/tools.js';
import { fakeEngine, makeStore, toolContext } from './assistant-harness.js';

const TOKEN = /^\{\{money:-?\d+,-?\d+,\d{4}\}\}$/;
const tokens = (v: unknown): string[] => (typeof v === 'object' && v !== null ? Object.entries(v).flatMap(([k, x]) => (k === 'moneyToken' ? [x as string] : tokens(x))) : []);

async function call(name: string, calls: Record<string, number> = {}) {
  const ctx = toolContext(makeStore(), fakeEngine(calls));
  const r = await executeTool(name, {}, ctx, 'strong');
  expect(r.isError).toBeUndefined();
  return { ctx, out: JSON.parse(r.content) as Record<string, unknown> };
}

async function proposeFrom(ctx: ReturnType<typeof toolContext>, p: { changes: unknown[]; proposeAs: { title: string; impact: string } }) {
  const r = await executeTool('plan.propose', { title: p.proposeAs.title, changes: p.changes, quote: 'we want that one', impact: p.proposeAs.impact }, ctx, 'strong');
  expect(r.isError, r.content).toBeUndefined();
  return JSON.parse(r.content) as { cardId: string };
}

describe('engine analyses as tools', () => {
  it('only the strong tier has them, and every description forbids calling a choice better', () => {
    const strong = toolDefinitions('strong');
    const small = toolDefinitions('small').map((t) => t.name);
    for (const n of ['strategy.compare', 'benchmark.read', 'claiming.explore', 'downturn.explore', 'spenddown.explore']) {
      expect(small).not.toContain(n);
      expect(strong.find((t) => t.name === n)!.description).toMatch(/never/);
    }
  });

  it('strategy.compare: every strategy with tokens and checks; a strategy not in use proposes as a card', async () => {
    const calls: Record<string, number> = {};
    const { ctx, out } = await call('strategy.compare', calls);
    expect(calls['compareStrategies']).toBe(1);
    const list = out['strategies'] as { id: string; inUse: boolean; checks: unknown[]; changes?: unknown[]; proposeAs?: { title: string; impact: string } }[];
    expect(list.map((s) => s.id)).toEqual(expect.arrayContaining(['tax-order', 'guardrails', 'bracket-22']));
    expect(list.filter((s) => s.inUse)).toHaveLength(1);
    for (const t of tokens(out)) expect(t).toMatch(TOKEN);
    expect(tokens(list[0])).toHaveLength(3);
    const g = list.find((s) => s.id === 'guardrails')!;
    expect(g.checks.length).toBeGreaterThan(0);
    const before = JSON.stringify(ctx.store.getState().plans['plan-a']!.strategy);
    await proposeFrom(ctx, g as { changes: unknown[]; proposeAs: { title: string; impact: string } });
    expect(JSON.stringify(ctx.store.getState().plans['plan-a']!.strategy)).toBe(before);
    expect(JSON.stringify(out)).not.toMatch(/\bbest\b|recommend/i);
    // Decision 88: a household on the marketplace is offered the income ceiling, which proposes through the same check
    const c = list.find((s) => s.id === 'income-ceiling')!;
    expect(c).toBeDefined();
    await proposeFrom(ctx, c as { changes: unknown[]; proposeAs: { title: string; impact: string } });
  });

  it('benchmark.read: the rule beside the plan, amounts as tokens in the retirement year', async () => {
    const { out } = await call('benchmark.read');
    const year = out['retirementYear'] as number;
    for (const t of tokens(out)) expect(t).toMatch(new RegExp(`,${year}\\}\\}$`));
    expect((out['rates'] as unknown[]).length).toBeGreaterThanOrEqual(1);
    expect(typeof out['planSavingsLastOnPctOfPaths']).toBe('number');
  });

  it('claiming.explore: current and highest combinations with tokens; a highest one proposes as a card', async () => {
    const { ctx, out } = await call('claiming.explore');
    const highest = out['highestNetWorthAtEnd'] as { changes?: unknown[]; proposeAs?: { title: string; impact: string } };
    for (const t of tokens(out)) expect(t).toMatch(TOKEN);
    expect(Object.keys(out['gridNetWorthAgainstCurrentToday'] as object).length).toBeGreaterThan(1);
    const pick = highest.changes ? highest : (out['highestLifetimeBenefits'] as typeof highest);
    if (pick.changes) await proposeFrom(ctx, pick as { changes: unknown[]; proposeAs: { title: string; impact: string } });
  });

  it('downturn.explore: four stretches, guardrails runs, and guardrails propose as a card', async () => {
    const { ctx, out } = await call('downturn.explore');
    const d = out['downturns'] as { id: string; withGuardrails?: unknown }[];
    expect(d.map((s) => s.id)).toContain('crash-at-retirement');
    expect(d[0]!.withGuardrails).toBeDefined();
    for (const t of tokens(out)) expect(t).toMatch(TOKEN);
    await proposeFrom(ctx, out['useGuardrails'] as { changes: unknown[]; proposeAs: { title: string; impact: string } });
    expect(JSON.stringify(out)).not.toMatch(/likely|recommend|\bbest\b/i);
  });
});

describe('rule 16 reaches only the strong tier', () => {
  it('the small prompt has no analyses rule; the strong one does', async () => {
    const { buildSystemPrompt, ANALYSES_RULE } = await import('../src/assistant/prompt.js');
    const { exampleHousehold } = await import('../src/example/household.js');
    const base = { plan: exampleHousehold(), now: '2026-11-09T00:00:00Z', topicLabel: 'All', scenarios: [{ id: 'plan-a', name: 'A', active: true }], openQuestions: [], memory: [], dropped: 0 } as unknown as Parameters<typeof buildSystemPrompt>[0];
    expect(buildSystemPrompt({ ...base, tier: 'small' })).not.toContain(ANALYSES_RULE);
    expect(buildSystemPrompt({ ...base, tier: 'strong' })).toContain(ANALYSES_RULE);
  });

  it('spenddown.explore: the extra a year and savings at the age as tokens, checks, and a card that writes nothing until accepted', async () => {
    const calls: Record<string, number> = {};
    const ctx = toolContext(makeStore(), fakeEngine(calls));
    const r = await executeTool('spenddown.explore', { age: 90, floorToday: 100_000 }, ctx, 'strong');
    expect(r.isError, r.content).toBeUndefined();
    const out = JSON.parse(r.content) as Record<string, unknown> & { changes?: unknown[]; proposeAs?: { title: string; impact: string }; checks: { holds: boolean }[] };
    expect(calls['exploreSpendDown']).toBe(1);
    for (const t of tokens(out)) expect(t).toMatch(TOKEN);
    expect(out['extraEachYear']).not.toBeNull();
    expect(out.checks.length).toBeGreaterThanOrEqual(3);
    expect((out['savingsAtThatAge'] as Record<string, string>)['spendingDown']).toMatch(TOKEN);
    const before = JSON.stringify(ctx.store.getState().plans['plan-a']!.strategy);
    await proposeFrom(ctx, out as { changes: unknown[]; proposeAs: { title: string; impact: string } });
    expect(JSON.stringify(ctx.store.getState().plans['plan-a']!.strategy)).toBe(before);
    expect(JSON.stringify(out)).not.toMatch(/\bbest\b|recommend|should/i);
    const bad = await executeTool('spenddown.explore', { person: 'nobody', age: 90, floorToday: 0 }, ctx, 'strong');
    expect(bad.isError).toBe(true);
    expect(bad.content).toMatch(/no person "nobody"/);
  });

  it('spenddown.explore with a guardrail hands back a spend-down that cuts when savings fall short (Decision 85)', async () => {
    const calls: Record<string, number> = {};
    const ctx = toolContext(makeStore(), fakeEngine(calls));
    const r = await executeTool('spenddown.explore', { age: 90, floorToday: 100_000, guardrail: true }, ctx, 'strong');
    expect(r.isError, r.content).toBeUndefined();
    const out = JSON.parse(r.content) as { withGuardrails: boolean; changes: { value: { spending: { policy: unknown }[] } }[]; proposeAs: { title: string } };
    expect(out.withGuardrails).toBe(true);
    expect(out.changes[0]!.value.spending[0]!.policy).toMatchObject({ kind: 'target', guardrail: { triggerPct: 5, cutPct: 10, maxCutPct: 30 } });
    expect(out.proposeAs.title).toMatch(/, with guardrails$/);
  });

  it('plan.propose sends back a strategy the engine finds unsound, naming the phase and field', async () => {
    const ctx = toolContext(makeStore(), fakeEngine({}));
    const bad = { spending: [{ id: 's1', start: { kind: 'age', personId: 'nobody', age: 70 }, policy: { kind: 'guardrails', upperPct: 20, lowerPct: 20, cutPct: 90, raisePct: 10, maxCutPct: 30, maxRaisePct: 20 } }] };
    const r = await executeTool('plan.propose', { title: 'Strategy', quote: 'set guardrails', changes: [{ path: 'strategy', value: bad }] }, ctx, 'strong');
    expect(r.isError).toBe(true);
    expect(r.content).toMatch(/spending phase 1 start.personId: Names someone the plan does not have/);
    expect(r.content).toMatch(/policy.cutPct: A cut is from 1% to 50%/);
  });
});

