// Decision 75, criterion 39: the Debts section lists the mortgage (edited on its property) and each kind of debt,
// draws the paydown over every loan, and the reports carry the debt payments and the paydown.
import { expect, test } from '@playwright/test';
import { openSubsection, selectTopic, tryWithExample } from './helpers.js';

const paidOffYear = (text: string) => Number(/paid off in (\d{4})/.exec(text)?.[1]);

test('debts: the mortgage and a credit card, the paydown chart, and the reports', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await tryWithExample(page);
  await selectTopic(page, 'debts');
  const section = page.locator('[data-section="debts"]');
  await expect(section.locator('.section-head [data-role="figure"]')).toHaveText('$400k owed, $2,800 a month');

  // the example's mortgage alone: the chart shows it and when it ends
  const chart = page.getByTestId('debts-chart');
  await expect(chart).toBeVisible({ timeout: 30_000 });
  const before = paidOffYear((await chart.locator('[data-role="summary"]').textContent())!);
  expect(before).toBeGreaterThan(2026);

  // an extra payment on the mortgage, entered in Debts, lands on the property's loan and ends it sooner
  await openSubsection(page, 'debts-mortgages');
  const extra = page.getByTestId('mortgage-forms').locator('[data-field="mortgage.extraMonthly"] input');
  await extra.fill('1000');
  await extra.press('Enter');
  await expect(async () => {
    const after = paidOffYear((await chart.locator('[data-role="summary"]').textContent())!);
    expect(after).toBeLessThan(before);
  }).toPass({ timeout: 20_000 });
  await selectTopic(page, 'home');
  await openSubsection(page, 'home-primary');
  const home = page.getByTestId('list-home-primary').locator('li[data-index="0"]');
  await expect(home.locator('[data-role="summary"]')).toContainText('mortgage $400,000');
  await home.locator('[data-action="open"]').click();
  await expect(home.locator('[data-field="mortgage.extraMonthly"] input')).toHaveValue('1,000');

  // a credit card under Credit cards
  await openSubsection(page, 'debts-cards');
  const cards = page.getByTestId('list-debts-cards');
  await cards.locator('[data-action="add"]').click();
  const card = cards.locator('li').first();
  for (const [field, value] of [['balance', '12000'], ['ratePct', '22'], ['paymentMonthly', '400']] as const) {
    const box = card.locator(`[data-field="${field}"] input`);
    await box.fill(value);
    await box.press('Enter');
  }
  await expect(card.locator('[data-role="summary"]')).toHaveText('Credit card · $12,000 owed at 22.0% · $400 a month');
  await expect(section.locator('.section-head [data-role="figure"]')).toHaveText('$412k owed, $4,200 a month');
  await expect(page.locator('[data-subsection="debts-cards"] .sub-figure')).toHaveText('$12k owed');
  await expect(chart.locator('[data-role="legend"]')).toContainText('Credit card');

  // the reports: debt payments in the money flow, the card below the line in net worth, and the paydown
  await page.locator('[data-section="reports"] > .section-head').click();
  await expect(page.getByTestId('reports')).toBeVisible({ timeout: 30_000 });
  // the card is paid off before retirement, so its payments show over the whole plan
  await page.locator('[data-action="scope-lifetime"]').click();
  await expect(page.getByTestId('sankey').locator('[data-node="out:debtPayments"]')).toHaveCount(1);
  await expect(page.getByTestId('report-debts')).toContainText('Paying off debts');
  await expect(page.getByTestId('networth-area').locator('[data-role="legend"]')).toContainText('Debts owed');
  await expect(page.getByTestId('year-table').locator('thead')).toContainText('Debts owed');
});
