// @vitest-environment jsdom
// The two-panel layout's pieces: the chat width default, the layout trial switch, the plan sections' totals and
// completeness, the ring's arcs, and the goals line's backing words.
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { emptyPlan, exampleHousehold } from '../src/example/household.js';
import { GoalsLine } from '../src/plan/PlanPanel.js';
import { clamp, defaultChatWidth, maxChat, MIN_CHAT } from '../src/layout/TwoPanel.js';
import { arcPath, overallKnown } from '../src/plan/CompletionRing.js';
import { knownShare, planSections } from '../src/plan/sections.js';
import { entitiesForTopic } from '../src/forms/registry.js';

const TODAY = { year: 2026, month: 11 };

describe('two-panel layout', () => {
  it('starts the chat at 45% of the window and always leaves the plan 480px', () => {
    expect(defaultChatWidth(1440)).toBe(648);
    expect(defaultChatWidth(900)).toBe(405);
    expect(defaultChatWidth(4000)).toBe(1800);
    expect(maxChat(1440)).toBe(960);
    expect(maxChat(700)).toBe(MIN_CHAT);
    expect(clamp(10, MIN_CHAT, maxChat(1440))).toBe(MIN_CHAT);
  });
});

describe('plan sections', () => {
  it('heads Assets with the account total and breaks it down by tax treatment, Roth and pre-tax under Retirement', () => {
    const s = planSections(exampleHousehold(), TODAY);
    const assets = s.find((x) => x.id === 'accounts')!;
    expect(assets.label).toBe('Assets');
    expect(assets.figure).toBe('$4.25M');
    expect(assets.subsections.map((x) => [x.label, x.figure])).toEqual([
      ['Cash', '$150k'],
      ['Taxable', '$2.4M'],
      ['Retirement', '$1.7M'],
    ]);
    expect(assets.subsections[2]!.children!.map((x) => [x.label, x.figure])).toEqual([
      ['Pre-tax (IRA, 401(k))', '$1.5M'],
      ['Roth', '$200k'],
      ['Early withdrawal penalty', undefined],
      ['Solo 401(k)', undefined],
    ]);
    const roth = assets.subsections[2]!.children![1]!.list!;
    expect(roth.filter!({ taxTreatment: 'taxFree' })).toBe(true);
    expect(roth.filter!({ taxTreatment: 'taxable' })).toBe(false);
    expect(roth.seed).toMatchObject({ taxTreatment: 'taxFree' });
  });

  it('reaches every list of the accounts topic from the Assets panel, the early-withdrawal rules among them', () => {
    const assets = planSections(exampleHousehold(), TODAY).find((x) => x.id === 'accounts')!;
    const lists = (rows: typeof assets.subsections): string[] => rows.flatMap((r) => [...(r.list ? [r.list.entity] : []), ...lists(r.children ?? [])]);
    expect(lists(assets.subsections)).toContain('accountRules');
    // the panel bypasses the topic forms where a section has subsections, so each entity of the topic needs a row
    const shown = new Set(lists(assets.subsections));
    expect(entitiesForTopic('accounts').map((d) => d.key).filter((k) => !shown.has(k))).toEqual([]);
    // Household has no subsections, so its topic forms show the benefits list
    expect(planSections(exampleHousehold(), TODAY).find((x) => x.id === 'household')!.subsections).toEqual([]);
    expect(entitiesForTopic('household').map((d) => d.key)).toContain('benefits');
  });

  it('heads Expenses with the monthly total and groups lines by category', () => {
    const s = planSections(exampleHousehold(), TODAY);
    const ex = s.find((x) => x.id === 'expenses')!;
    expect(ex.figure).toBe('$5,120 a month');
    expect(ex.subsections.find((x) => x.id === 'expenses-groceries')!.figure).toBe('$1,400 a month');
    expect(s.find((x) => x.id === 'income')!.figure).toBe('$430k a year now');
    expect(s.find((x) => x.id === 'home')!.figure).toBe('$1.6M value, $400k owed');
  });

  it("carries each section's completeness, and an empty plan reads as mostly unknown", () => {
    const full = planSections(exampleHousehold(), TODAY);
    expect(full.find((x) => x.id === 'household')!.known).toBe(1);
    const empty = planSections(emptyPlan('p', '2026-11-03'), TODAY);
    expect(empty.find((x) => x.id === 'accounts')!.known).toBe(0);
    expect(empty.find((x) => x.id === 'accounts')!.figure).toBe('$0');
    expect(overallKnown(empty).pct).toBeLessThan(overallKnown(full).pct);
    expect(knownShare(null)).toBeNull();
  });
});

describe('completion ring', () => {
  it('draws arcs clockwise from the top and nothing for an empty span', () => {
    expect(arcPath(50, 50, 40, 0, Math.PI / 2)).toBe('M 50.00 10.00 A 40 40 0 0 1 90.00 50.00');
    expect(arcPath(50, 50, 40, 1, 1)).toBe('');
  });
});

describe('layout variant', () => {
  it('defaults to A', async () => {
    const store = new Map<string, string>();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    (globalThis as { window?: unknown }).window = { location: { search: '?layout=b' } };
    const { readVariant, VARIANT_KEY } = await import('../src/layout/variant.js');
    expect(readVariant()).toBe('b');
    expect(store.get(VARIANT_KEY)).toBe('b');
    (globalThis as { window?: unknown }).window = { location: { search: '' } };
    store.clear();
    expect(readVariant()).toBe('a');
  });
});

describe('goals line', () => {
  const statuses = (html: string) => [...html.matchAll(/data-testid="goal-backing" data-status="([a-z]+)">([^<]*)</g)].map((m) => [m[1], m[2]]);

  it('says what backs each goal: the first entry with a count of the rest, or that nothing in the plan does yet', () => {
    const plan = exampleHousehold();
    plan.goals!.push({ id: 'g3', statement: 'Learn to sail', kind: 'lifestyle', priority: 'want', setOn: '2026-11-01', backedBy: [] });
    plan.goals!.push({ id: 'g4', statement: 'Fix the roof', kind: 'home', priority: 'want', setOn: '2026-11-01', backedBy: [{ entity: 'budget', id: 'leisure' }, { entity: 'oneTime', id: 'gone' }] });
    const html = renderToStaticMarkup(h(GoalsLine, { plan, onOpen: () => undefined }));
    expect(statuses(html)).toEqual([
      ['backed', 'backed by Person 1 +1 more'],
      ['backed', 'backed by Leisure'],
      ['unbacked', 'nothing in the plan yet'],
      ['partly', 'backed by Leisure'],
    ]);
  });

  it('a plan without goals shows the empty words and no status', () => {
    const html = renderToStaticMarkup(h(GoalsLine, { plan: emptyPlan('p', '2026-11-03'), onOpen: () => undefined }));
    expect(html).toContain('No goals yet');
    expect(statuses(html)).toEqual([]);
  });
});
