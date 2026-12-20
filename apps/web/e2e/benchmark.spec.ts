// Decision 77, criterion 41 (issue 4): the summary shows "Compared with the 4% rule" beside the plan: the rule's
// savings target with the spending it comes from, the plan's savings against it, both chances on the same simulated
// futures with the plan's first, the longer-retirement rate and caveat, and the chart; nothing in it advises.
import { expect, test } from '@playwright/test';
import { selectTopic, startWithExample } from './helpers.js';

test('the 4% benchmark sits beside the plan and changes nothing', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await startWithExample(page);
  const chance = page.getByTestId('headline-chance').locator('[data-role="primary"]');
  await expect(chance).toBeVisible({ timeout: 60_000 });
  const planChance = await chance.textContent();

  await selectTopic(page, 'benchmark');
  const panel = page.getByTestId('panel-benchmark');
  await expect(panel.getByTestId('benchmark-figures')).toBeVisible({ timeout: 60_000 });
  await expect(panel.locator('[data-field="fire-number"]')).toContainText(/\$[\d.]+[kM]: 25 times \$[\d.]+[kM] of spending in \d{4}/);
  await expect(panel.locator('[data-field="savings"]')).toContainText(/past the target|short of it/);
  await expect(panel.locator('[data-field="chance"]')).toContainText(`Your plan ${planChance}`);
  await expect(panel.locator('[data-field="chance"]')).toContainText(/The 4% rule \d+%, at 3.5% \d+%, on the same 1,000 simulated futures/);
  await expect(panel.locator('[data-role="caveat"]')).toContainText('comes from 30-year retirements');
  await expect(panel.getByTestId('benchmark-chart')).toBeVisible();
  await expect(panel).not.toContainText(/recommend|you should|optimal|\bbest\b/i);
  // the headline chance is the plan's, unchanged by the benchmark
  await expect(chance).toHaveText(planChance!);
});
