// @vitest-environment jsdom
// Issue 188: a reply's line breaks reach the screen, numbered and dash lines render as lists, and the help answer
// gives its steps one per line with no header.
import { afterEach, describe, expect, it } from 'vitest';
import { createElement as h } from 'react';
import { cleanup, render } from '@testing-library/react';
import { AssistantText, messageText } from '../src/conversation/ConversationPanel.js';
import { exampleHousehold } from '../src/example/household.js';
import { toolDefinitions } from '../src/assistant/tools.js';
import { buildSystemPrompt, DATES_RULE, DOLLAR_RULE, HELP_RULE, STYLE_RULE, VERDICT_RULE } from '../src/assistant/prompt.js';

afterEach(cleanup);

const mount = (text: string) => render(h(AssistantText, { text })).container;
const promptInput = (tier: 'small' | 'strong') =>
  ({ plan: exampleHousehold(), now: '2026-12-15T00:00:00Z', topicLabel: 'All', scenarios: [{ id: 'plan-a', name: 'A', active: true }], openQuestions: [], memory: [], dropped: 0, tier }) as unknown as Parameters<typeof buildSystemPrompt>[0];

describe('assistant reply rendering (issue 188)', () => {
  it('a blank line starts a new paragraph and a single newline stays a line break', () => {
    const root = mount('You have two accounts.\n\nShall I add the third?');
    const ps = root.querySelectorAll('p');
    expect(ps).toHaveLength(2);
    expect(ps[0]!.textContent).toBe('You have two accounts.');
    expect(ps[1]!.textContent).toBe('Shall I add the third?');
    const one = mount('a\nb');
    expect(one.querySelectorAll('p')).toHaveLength(1);
    expect(one.querySelectorAll('p br')).toHaveLength(1);
  });

  it('numbered lines become one numbered list, the lead before it a paragraph', () => {
    const root = mount('Lead.\n1. Tell me about your household.\n2. Accept or reject the cards.\n3. Read the dashboard.');
    const ol = root.querySelectorAll('ol');
    expect(ol).toHaveLength(1);
    const items = [...ol[0]!.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual(['Tell me about your household.', 'Accept or reject the cards.', 'Read the dashboard.']);
    const p = root.querySelector('p');
    expect(p?.textContent).toBe('Lead.');
    expect(p!.compareDocumentPosition(ol[0]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a list, then a paragraph after it, keeps both', () => {
    const root = mount('1. One.\n2. Two.\n3. Three.\n\nWhen would you like to stop working?');
    expect(root.querySelectorAll('ol li')).toHaveLength(3);
    expect(root.querySelector('p')?.textContent).toBe('When would you like to stop working?');
  });

  it('numbers written inline in a sentence stay prose', () => {
    const root = mount('Three steps: 1. Tell me. 2. Accept. 3. Read.');
    expect(root.querySelectorAll('ol')).toHaveLength(0);
    expect(root.querySelector('p')?.textContent).toBe('Three steps: 1. Tell me. 2. Accept. 3. Read.');
  });

  it('dash lines become a bullet list', () => {
    const root = mount('Missing:\n- goals\n- people');
    const items = [...root.querySelectorAll('ul li')].map((li) => li.textContent);
    expect(items).toEqual(['goals', 'people']);
    expect(root.querySelector('p')?.textContent).toBe('Missing:');
  });

  it('"1)" and "*" markers are lists too, and a list keeps its first number', () => {
    const root = mount('1) One.\n2) Two.\n\nThen:\n3. Three.\n\n* a\n* b');
    const ols = root.querySelectorAll('ol');
    expect(ols).toHaveLength(2);
    expect(ols[0]!.getAttribute('start')).toBeNull();
    expect(ols[1]!.getAttribute('start')).toBe('3');
    expect([...root.querySelectorAll('ul li')].map((li) => li.textContent)).toEqual(['a', 'b']);
  });

  it('money figures still render as figures inside a list item', () => {
    const root = mount('1. Spend {{money:60000,90000,2040}} a year.\n2. Keep the rest.');
    const money = root.querySelector('li [data-testid="money"]');
    expect(money?.getAttribute('data-today')).toBe('60000');
    expect(money?.textContent).toBe("about $60k in today's dollars ($90k in 2040 dollars)");
  });
});

describe('the help rule (issue 188)', () => {
  it('asks for the steps one per line, numbered, with no lead-in line', () => {
    expect(HELP_RULE).toMatch(/one per line/);
    expect(HELP_RULE).toMatch(/no lead-in/);
    expect(HELP_RULE).not.toMatch(/answer in three numbered steps:/);
  });

  it('the style rule names the help answer as the exception to its lead-in line', () => {
    expect(STYLE_RULE).toMatch(/lead-in line/);
    expect(STYLE_RULE).toMatch(/the steps for how to use the app/);
    expect(STYLE_RULE).toMatch(/with no lead-in line/);
  });
});

describe('sub-points and bold (issue 193)', () => {
  it('an indented bullet becomes a sub-point inside the item above it', () => {
    const root = mount('- Savings last to age 95.\n  - In all 1,000 simulated paths the money never runs out.');
    const top = root.querySelectorAll(':scope > ul');
    expect(top).toHaveLength(1);
    const items = top[0]!.querySelectorAll(':scope > li');
    expect(items).toHaveLength(1);
    const nested = items[0]!.querySelectorAll(':scope > ul > li');
    expect(nested).toHaveLength(1);
    expect(nested[0]!.textContent).toBe('In all 1,000 simulated paths the money never runs out.');
    expect(items[0]!.firstChild!.textContent).toBe('Savings last to age 95.');
  });

  it('several sub-points stay under their own item, and the next top-level item starts a new one', () => {
    const root = mount('- First.\n  - a\n  - b\n- Second.\n  - c');
    const items = root.querySelectorAll(':scope > ul > li');
    expect(items).toHaveLength(2);
    expect([...items[0]!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['a', 'b']);
    expect([...items[1]!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['c']);
  });

  it('a blank line ends a list, so two lists a blank line apart stay two', () => {
    const root = mount('This assumes:\n- Retire January 2027.\n- Rent from the condo.\n\n- **Property tax:** not entered.\n- Dining is not counted.');
    const lists = root.querySelectorAll(':scope > ul');
    expect(lists).toHaveLength(2);
    expect(lists[0]!.querySelectorAll('li')).toHaveLength(2);
    expect(lists[1]!.querySelectorAll('li')).toHaveLength(2);
  });

  it('a numbered sub-point under a numbered item nests too', () => {
    const root = mount('1. One.\n   1. Detail.');
    expect(root.querySelectorAll('ol ol li')).toHaveLength(1);
  });

  it('bold renders as bold, with no asterisks left', () => {
    const root = mount('- **Property tax:** not entered yet.');
    const strong = root.querySelector('li strong');
    expect(strong?.textContent).toBe('Property tax:');
    expect(root.textContent).toBe('Property tax: not entered yet.');
  });

  it('a lone pair of asterisks with no partner stays as typed', () => {
    expect(mount('a ** b').textContent).toBe('a ** b');
    expect(mount('a ** b').querySelector('strong')).toBeNull();
  });

  it('money tokens still render inside a sub-point and inside bold', () => {
    const root = mount('- Left at the end:\n  - About {{money:55000000,202000000,2070}} is left.\n- **{{money:3000,4000,2030}}** a month');
    const money = root.querySelectorAll('[data-testid="money"]');
    expect(money).toHaveLength(2);
    expect(money[0]!.closest('ul ul')).not.toBeNull();
    expect(money[1]!.closest('strong')).not.toBeNull();
  });
});

describe('the verdict rule (issue 193)', () => {
  it('names the three parts and the assumptions line', () => {
    expect(VERDICT_RULE).toMatch(/whether the money lasts|can retire/);
    expect(VERDICT_RULE).toContain('This assumes:');
    expect(VERDICT_RULE).toMatch(/sub-point/);
    expect(VERDICT_RULE).toMatch(/still missing/);
  });

  it('the style rule names the verdict answer as an exception, and the rule is in both tiers\' prompts', () => {
    expect(STYLE_RULE).toMatch(/verdict/i);
    for (const tier of ['small', 'strong'] as const) {
      expect(buildSystemPrompt(promptInput(tier))).toContain(VERDICT_RULE);
    }
  });
});

// Issue 203: the money token already reads "about ...", so an "about" written right before it is not repeated.
describe('one "about" before a money token (issue 203)', () => {
  const token = '{{money:37000000,136000000,2070}}';
  const countAbout = (s: string) => (s.match(/\babout\b/gi) ?? []).length;

  it('drops the "about" the model wrote before a token', () => {
    const text = mount(`net worth after the heirs' tax is about ${token} after tax.`).textContent ?? '';
    expect(text).not.toMatch(/about\s+about/i);
    expect(countAbout(text)).toBe(1);
    expect(text).toContain("is about $37M in today's dollars");
  });

  it('keeps every other word before a token', () => {
    expect(mount(`roughly ${token}`).textContent).toMatch(/^roughly about \$37M/);
    expect(mount(`Spending is ${token}`).textContent).toMatch(/^Spending is about \$37M/);
    expect(mount(`a stakeabout ${token}`).textContent).toContain('stakeabout about $37M');
  });

  it('a capitalised "About" at the start keeps the capital on the figure', () => {
    expect(mount(`About ${token} is left.`).textContent).toMatch(/^About \$37M in today's dollars/);
  });

  it('the copied reply has the same single "about"', () => {
    const message = { id: 'm1', role: 'assistant', kind: 'chat', at: '2026-12-15T00:00:00Z', content: [{ type: 'text', text: `and about ${token} after the heirs' tax` }] } as unknown as Parameters<typeof messageText>[0];
    const copied = messageText(message) ?? '';
    expect(copied).not.toMatch(/about\s+about/i);
    expect(copied).toContain("and about $37M in today's dollars ($136M in 2070 dollars) after the heirs' tax");
  });

  it('the money rule tells the model the token supplies "about"', () => {
    expect(DOLLAR_RULE).toMatch(/already reads "about/);
    for (const tier of ['small', 'strong'] as const) expect(buildSystemPrompt(promptInput(tier))).toContain(DOLLAR_RULE);
  });
});

// Issue 205: a cost the household has now starts now; pay runs to retirement; a cost tied to an event starts then.
describe('the start-date rule (issue 205)', () => {
  it('names the current month, retirement and pay, and is in both tiers', () => {
    expect(DATES_RULE).toMatch(/current month/);
    expect(DATES_RULE).toMatch(/retire/);
    expect(DATES_RULE).toMatch(/pay/i);
    expect(DATES_RULE).toMatch(/never (leave|drop)/i);
    for (const tier of ['small', 'strong'] as const) expect(buildSystemPrompt(promptInput(tier))).toContain(DATES_RULE);
  });
});

describe('pay always gets an end (issue 205)', () => {
  it('the rule and the propose tool both say a work income needs to, because one without it runs for life', () => {
    expect(DATES_RULE).toMatch(/no to runs for life/);
    for (const tier of ['small', 'strong'] as const) expect(JSON.stringify(toolDefinitions(tier))).toMatch(/to when it stops/);
  });
});
