// Issue 3: an adviser guide supplied at deployment rewords, reorders, hides and adds intake steps with no code change.
// On the fixture server with GUIDE_DIR set, the guide strip shows the reworded first step, the added step in its
// place, the steps in the overlay's order, and not the hidden step; no rejection banner is shown.
import { expect, test } from '@playwright/test';
import { startWithExample } from './helpers.js';
import { PORT_GUIDE_ADVISER } from '../playwright.config.js';

const BASE = `http://127.0.0.1:${PORT_GUIDE_ADVISER}`;

test('an empty plan starts at the reworded first step', async ({ page }) => {
  await page.goto(`${BASE}/`);
  await page.locator('[data-action="try"]').click();
  await expect(page.getByTestId('guide-rejected')).toHaveCount(0);
  const guide = page.getByTestId('guide');
  await expect(guide).toHaveAttribute('data-step', 'goals');
  await expect(page.getByTestId('guide-step-title')).toHaveText('Your retirement picture (fixture)');
});

test('the example household shows the overlay steps in order, without the hidden one', async ({ page }) => {
  await startWithExample(page, undefined, BASE);
  await expect(page.getByTestId('guide-rejected')).toHaveCount(0);
  const guide = page.getByTestId('guide');
  await guide.locator('summary').click();
  const steps = page.getByTestId('guide-steps').locator('li');
  await expect(steps.first().locator('.guide-step-title')).toHaveText('Your retirement picture (fixture)');
  await expect(page.getByTestId('guide-steps').locator('li[data-step="wishes"]')).toHaveCount(0);
  await expect(page.getByTestId('guide-steps').locator('li[data-step="assumptions"] .guide-step-title')).toHaveText('Growth and inflation you expect');
  const order = await steps.evaluateAll((els) => els.map((e) => e.getAttribute('data-step')));
  expect(order).toEqual(['goals', 'household', 'where', 'income', 'accounts', 'assumptions', 'spending', 'home', 'debts', 'healthcare']);
});

test('the default server still shows the shipped guide', async ({ page }) => {
  await page.goto('/');
  await page.locator('[data-action="try"]').click();
  await expect(page.getByTestId('guide-step-title')).toHaveText('What you want retirement to be');
});
