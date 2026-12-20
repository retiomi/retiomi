// Decision 87, criterion 51: a home bought later. Typed as another property with a planned purchase, it reads back
// "to buy", hides the owned-home fields, is left out of today's property total, and the purchase shows in the
// plan's milestones and in the reports' money out.
import { expect, test } from '@playwright/test';
import { openSubsection, reloadAndOpen, selectTopic, startWithExample } from './helpers.js';

test('a home bought later: typed, read back, kept out of today\'s total, and bought in its month', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'home');
  const section = page.locator('[data-section="home"]');
  const before = await section.locator('.section-head [data-role="figure"]').textContent();
  await openSubsection(page, 'home-other');
  const list = page.getByTestId('list-home-other');
  await list.locator('[data-action="add"]').click();
  const row = list.locator('li.entity-row').last();
  await expect(row.locator('[data-action="open"]')).toHaveAttribute('aria-expanded', 'true');
  const value = row.locator('[data-field="value"] input');
  await value.fill('400000');
  await value.press('Tab');
  await row.locator('details.more-options summary').click();
  await row.locator('[data-field="plannedPurchase.when"] select').selectOption('6');
  const year = row.locator('[data-field="plannedPurchase.when"] input');
  await year.fill('2031');
  await year.press('Tab');
  await row.locator('[data-field="plannedPurchase.fromAccountId"] select').selectOption('brokerage');
  // the household's own running costs and loan terms, typed
  for (const [field, v] of [['insuranceAnnual', '1500'], ['maintenancePctOfValue', '1'], ['plannedPurchase.loan.sharePct', '50'], ['plannedPurchase.loan.ratePct', '6'], ['plannedPurchase.loan.termYears', '30']] as const) {
    const box = row.locator(`[data-field="${field}"] input`);
    await box.fill(v);
    await box.press('Tab');
  }
  // an owned home's purchase price and mortgage are not asked of a home still to buy
  await expect(row.locator('[data-field="purchasePrice"]')).toHaveCount(0);
  await expect(row.locator('[data-field="mortgage.balance"]')).toHaveCount(0);
  await expect(row.locator('[data-role="summary"]')).toContainText('to buy Jun 2031 with a 50.0% loan');
  await expect(section.locator('.section-head [data-role="figure"]')).toContainText('$400k to buy');
  // today's value is the same as before: the planned home is not counted yet
  expect((await section.locator('.section-head [data-role="figure"]').textContent())!.startsWith(before!.split(',')[0]!)).toBe(true);

  await reloadAndOpen(page);
  await selectTopic(page, 'home');
  await expect(page.locator('[data-section="home"] .section-head [data-role="figure"]')).toContainText('$400k to buy', { timeout: 30_000 });

  // the purchase is a milestone, and the reports' money out has it in its year
  await selectTopic(page, 'details');
  await expect(page.getByTestId('panel-milestones').first()).toContainText('buy Rental', { timeout: 30_000 });
  await selectTopic(page, 'reports');
  await expect(page.getByTestId('reports')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('year-slider').fill('2031');
  await expect(page.getByTestId('sankey')).toContainText('Home bought');
});
