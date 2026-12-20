// An assistant card that writes an account without its balance used to reach the tray, and one without its
// contributions list blanked the page once accepted and on every unlock after. Now the first is sent back to the
// model, the second is filled on commit, and the plan reopens to the dashboard.
import { expect, test, type Page, type Route } from '@playwright/test';
import { reloadAndOpen, selectTopic, startWithExample } from './helpers.js';

const usage = { inputTokens: 1, outputTokens: 1 };
const propose = (id: string, value: Record<string, unknown>, path = 'accounts[5]', title = '401k') => ({
  message: {
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id,
        name: 'plan.propose',
        input: { title, quote: title, changes: [{ path, value }] },
      },
    ],
  },
  stopReason: 'tool_use',
  usage,
  model: 'fixture',
});
const steps = [
  propose('t1', {
    id: 'k401',
    label: '401k',
    ownerId: 'person-1',
    taxTreatment: 'taxDeferred',
    returnKey: 'equity',
  }),
  propose('t2', {
    id: 'k401',
    label: '401k',
    ownerId: 'person-1',
    taxTreatment: 'taxDeferred',
    balance: 500000,
    returnKey: 'equity',
  }),
  {
    message: { role: 'assistant', content: [{ type: 'text', text: 'Added your 401k.' }] },
    stopReason: 'end',
    usage,
    model: 'fixture',
  },
];

async function fakeAssistant(page: Page, script: unknown[]): Promise<void> {
  const queue = [...script];
  await page.route('**/api/config', (r: Route) =>
    r.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        provider: 'anthropic',
        assistantAvailable: true,
        allowances: { daily: 40, monthly: 400 },
        providersPassing: ['anthropic'],
        version: 'e2e',
      }),
    }),
  );
  await page.route('**/api/assistant', (r: Route) => {
    const s = queue.shift();
    return s
      ? r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(s) })
      : r.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'provider', providerStatus: 599 }),
        });
  });
}

test('a partial account from the assistant never blanks the page, then or after unlock', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await fakeAssistant(page, steps);
  await startWithExample(page);
  const input = page.getByTestId('composer-input');
  await input.fill('we have a 401k with 500k');
  await input.press('Enter');
  const cards = page.getByTestId('fact-card');
  await expect(cards).toHaveCount(1, { timeout: 30_000 });
  await cards.first().locator('[data-action="accept"]').click();
  await expect(page.getByTestId('overview')).toBeVisible();
  await expect(page.getByTestId('plan-sections')).toBeVisible();

  await reloadAndOpen(page);
  await selectTopic(page, 'coverage');
  await expect(page.getByTestId('coverage')).toBeVisible();
  await expect(page.getByTestId('guard')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a taxable account with no tax details and an annuity from the assistant still project', async ({ page }) => {
  // The assistant wrote a brokerage account with no cost basis, dividend or turnover figures; the projection used to
  // fail with "taxable account needs costBasis ...". The details now read as zero (all gain when sold), shown as assumed.
  await fakeAssistant(page, [
    propose('t1', { id: 'brokerage-2', label: 'Second brokerage', ownerId: 'person-1', taxTreatment: 'taxable', balance: 80000, returnKey: 'equity', contributions: [] }, 'accounts[5]', 'Second brokerage'),
    propose('t2', { id: 'annuity-1', label: 'Annuity', ownerId: 'person-1', kind: 'annuity', amountPerYear: 3600, from: { year: 2029, month: 7 }, to: null, colaCategory: 'none', taxable: true }, 'income[2]', 'Annuity'),
    { message: { role: 'assistant', content: [{ type: 'text', text: 'Added both.' }] }, stopReason: 'end', usage, model: 'fixture' },
  ]);
  await startWithExample(page);
  const input = page.getByTestId('composer-input');
  await input.fill('a second brokerage with 80k, and an annuity of $300 a month from 59 and a half');
  await input.press('Enter');
  const cards = page.getByTestId('fact-card');
  await expect(cards).toHaveCount(2, { timeout: 30_000 });
  for (let k = 0; k < 2; k++) await cards.first().locator('[data-action="accept"]').click();
  await expect(page.getByTestId('overview')).toBeVisible();
  await expect(page.getByTestId('dashboard-error')).toHaveCount(0);
  await selectTopic(page, 'income');
  await expect(page.locator('[data-subsection="income-pensions"]')).toBeVisible();
});
