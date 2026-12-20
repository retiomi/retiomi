// @vitest-environment jsdom
// A part of the screen that throws while drawing shows a message in its place; the rest of the page stays.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, render } from '@testing-library/react';
import { Guard } from '../src/layout/Guard.js';

afterEach(cleanup);

function Boom(): never {
  throw new TypeError("Cannot read properties of undefined (reading 'length')");
}

describe('Guard', () => {
  it('replaces only the failing part with the message and keeps its siblings', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const view = render(h('div', null, h(Guard, { area: 'The topic list', children: h(Boom) }), h('p', { 'data-testid': 'sibling' }, 'still here')));
    expect(view.getByTestId('guard').textContent).toContain('The topic list could not be shown');
    expect(view.getByTestId('guard').textContent).toContain('reading \'length\'');
    expect(view.getByTestId('sibling').textContent).toBe('still here');
    spy.mockRestore();
  });
});
