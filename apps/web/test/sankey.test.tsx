// @vitest-environment jsdom
// The money flow draws a source and a use that share a key ("other" income and "other" spending) as two nodes; one
// shared node id made d3-sankey throw "circular link" and took the reports down.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { Sankey, type FlowItem } from '../src/charts/Sankey.js';

afterEach(cleanup);

const item = (key: string, label: string, value: number): FlowItem => ({ key, label, value, future: value, fill: '#336699' });

describe('Sankey', () => {
  it('keeps a source and a use with the same key apart', () => {
    const { container } = render(
      <Sankey title="Money flow" hubLabel="Household cash" scopeLabel="in 2030" sources={[item('work', 'Work', 50_000), item('other', 'Other income', 10_000)]} uses={[item('living', 'Living costs', 45_000), item('other', 'Other spending', 15_000)]} />,
    );
    expect(container.querySelector('[data-node="in:other"]')).not.toBeNull();
    expect(container.querySelector('[data-node="out:other"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-flow]')).toHaveLength(4);
    expect(container.querySelector('svg')!.getAttribute('role')).toBe('group');
  });
});
