// Issue 85: on the completion ring a topic made only of stated defaults reads "not asked", not "0%".
import { describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CompletionRing, RING_LABEL_PX, ringLayout } from '../src/plan/CompletionRing.js';
import type { TopicId } from '../src/state/topics.js';
import type { PlanSection } from '../src/plan/sections.js';

const section = (id: PlanSection['id'], label: string, given: number, assumed: number, missing: number): PlanSection =>
  ({ id, label, figure: '', coverage: { topic: id, label, facts: [], given, assumed, missing }, known: given / (given + assumed + missing), subsections: [] }) as unknown as PlanSection;
const segment = (html: string, id: string) => html.match(new RegExp(`<g class="ring-seg" data-section="${id}"[\\s\\S]*?</g>`))![0];

describe('the ring marks topics made only of defaults (issue 85)', () => {
  const html = renderToStaticMarkup(h(CompletionRing, { sections: [section('estate', 'Estate', 0, 2, 0), section('healthcare', 'Healthcare', 0, 1, 1), section('household', 'Household', 3, 0, 0)], onOpen: () => undefined }));

  it('a defaults-only topic reads "not asked" and is marked', () => {
    const s = segment(html, 'estate');
    expect(s).toContain('data-defaults="true"');
    expect(s).toContain('not asked');
    expect(s).not.toContain('0%');
    expect(html).toContain('Estate: not asked yet, using defaults');
    expect(s).toContain('<title>Estate: not asked yet, using 2 defaults</title>');
    expect(s).toMatch(/<tspan class="ring-pct"[^>]*>not asked<\/tspan>/);
  });

  it('a topic with something missing still reads as a percentage', () => {
    const s = segment(html, 'healthcare');
    expect(s).not.toContain('data-defaults');
    expect(s).toContain('0%');
  });
});

// Issue 119: the Debts slice had no short name, so the ring printed its id, "debts".
describe('every slice has its short name (issue 119)', () => {
  it('the Debts slice reads "Debts"', () => {
    const html = renderToStaticMarkup(h(CompletionRing, { sections: [section('debts', 'Debts', 0, 1, 0)], onOpen: () => undefined }));
    expect(segment(html, 'debts')).toMatch(/>Debts<\/tspan><tspan class="ring-pct"[^>]*>not asked<\/tspan>/);
  });
});

// Issue 118: the labels spilled past a fixed 64 px margin and the panel clipped them ("wal not asked" on a narrow
// screen). The layout now reserves room for every label inside the SVG's own box.
describe('every ring label fits inside the ring\'s own box (issue 118)', () => {
  const drawn: TopicId[] = ['household', 'accounts', 'home', 'debts', 'income', 'expenses', 'healthcare', 'live-travel', 'money-flows', 'estate', 'assumptions'];
  for (const second of ['not asked', '100%']) {
    it(`all eleven topics, each reading "${second}", at the labelled size`, () => {
      const { box, labels } = ringLayout(drawn.map((id) => ({ id, second })), 200);
      expect(labels).toHaveLength(11);
      for (const l of labels) {
        expect(l.box.x0, l.name).toBeGreaterThanOrEqual(0);
        expect(l.box.y0, l.name).toBeGreaterThanOrEqual(0);
        expect(l.box.x1, l.name).toBeLessThanOrEqual(box);
        expect(l.box.y1, l.name).toBeLessThanOrEqual(box);
      }
      // no label sits on the ring: its box is clear of the ring's outer edge
      for (const l of labels) {
        const nx = Math.max(l.box.x0 - box / 2, 0, box / 2 - l.box.x1);
        const ny = Math.max(l.box.y0 - box / 2, 0, box / 2 - l.box.y1);
        expect(Math.hypot(nx, ny), l.name).toBeGreaterThanOrEqual(100);
      }
    });
  }

  it('the labels stay readable on a 390 px phone, where the SVG is drawn 326 px wide', () => {
    const { box } = ringLayout(drawn.map((id) => ({ id, second: 'not asked' })), 200);
    expect(RING_LABEL_PX * Math.min(1, 326 / box)).toBeGreaterThanOrEqual(11);
  });

  it('the component draws the layout\'s box and both lines', () => {
    const sections = drawn.map((id) => section(id, id, 0, 1, 0));
    const html = renderToStaticMarkup(h(CompletionRing, { sections, size: 200, onOpen: () => undefined }));
    const { box } = ringLayout(drawn.map((id) => ({ id, second: 'not asked' })), 200);
    expect(html).toContain(`viewBox="0 0 ${box} ${box}"`);
    expect(segment(html, 'money-flows')).toMatch(/>Withdrawals<\/tspan><tspan class="ring-pct"[^>]*>not asked<\/tspan>/);
  });
});
