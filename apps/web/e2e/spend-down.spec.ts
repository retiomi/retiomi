// Decision 83, criterion 47: under Withdrawals and transfers, "Spend down by an age" runs the plan with the
// spend-down beside the budget as written, says the extra a year in today's dollars and what savings come to at the
// age, shows the policy's checks, never says the household should spend it, and "Use this spend-down" commits the
// strategy through a card and survives a reload.
import { expect, test } from '@playwright/test';
import { reloadAndOpen, selectTopic, startWithExample } from './helpers.js';

test('spend down: run it, read it, use it, and it sticks', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'money-flows');
  const card = page.getByTestId('spend-down');
  await expect(card).toBeVisible();
  await card.locator('#sd-age').fill('90');
  await card.locator('#sd-floor').fill('250000');
  await card.locator('[data-action="explore-spend-down"]').click();
  const results = page.getByTestId('spend-down-results');
  await expect(results).toBeVisible({ timeout: 60_000 });
  await expect(results.locator('[data-role="lead"]')).toContainText("a year more to spend from");
  await expect(results.locator('[data-role="lead"]')).toContainText(/savings of \$2[45]\dk at the end of/);
  const chart = results.getByTestId('spend-down-chart');
  await expect(chart.locator('path[data-series="plan"]')).toHaveCount(1);
  await expect(chart.locator('path[data-series="spend-down"]')).toHaveCount(1);
  await expect(chart.locator('rect[data-role="shade"]')).toHaveCount(1);
  await expect(results.locator('[data-field="chance"]')).toContainText('simulated futures');
  await expect(results.getByTestId('spend-down-checks').locator('li[data-passed="no"]')).toHaveCount(0);
  await expect(results).not.toContainText(/recommend|optimal|\bbest\b|should/i);

  await results.locator('[data-action="use-spend-down"]').click();
  const strategies = page.getByTestId('strategies');
  await expect(strategies.locator('[data-slot="spending"]')).toContainText('Spend down by age 90');

  await reloadAndOpen(page);
  await selectTopic(page, 'money-flows');
  await expect(page.getByTestId('strategies').locator('[data-slot="spending"]')).toContainText('Spend down by age 90', { timeout: 30_000 });
  await page.getByTestId('spend-down').locator('[data-action="explore-spend-down"]').click();
  await expect(page.getByTestId('spend-down-results').locator('[data-role="in-use"]')).toBeVisible({ timeout: 60_000 });
});

// Decision 85: the spend-down with guardrails. Ticking the box runs it with the guardrail, the footnote says how it
// cuts, and using it names guardrails in the strategy.
test('spend down with guardrails: run it with the box ticked, use it, and the strategy says so', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'money-flows');
  const card = page.getByTestId('spend-down');
  await card.locator('#sd-age').fill('90');
  await card.locator('#sd-floor').fill('250000');
  const box = card.locator('[data-field="spend-down-guardrail"]');
  await expect(box).not.toBeChecked();
  await box.check();
  await card.locator('[data-action="explore-spend-down"]').click();
  const results = page.getByTestId('spend-down-results');
  await expect(results).toBeVisible({ timeout: 60_000 });
  await expect(results).toContainText('a short January cuts them 10%');
  await expect(results).not.toContainText(/recommend|optimal|\bbest\b|should/i);
  await results.locator('[data-action="use-spend-down"]').click();
  await expect(page.getByTestId('strategies').locator('[data-slot="spending"]')).toContainText('Spend down by age 90, with guardrails');
});
