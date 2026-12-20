// Decision 79, criterion 43: under Income, Explore claiming ages runs the plan at every open age for both people,
// shows the grid against the plan's current ages with the current square marked, names the highest by each measure
// and each person's break-even age, says nothing is better, and "Use these claiming ages" commits a card.
import { expect, test } from '@playwright/test';
import { selectTopic, startWithExample } from './helpers.js';

test('claiming explorer: the grid, the break-even ages, and using a choice', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1200 });
  await startWithExample(page);
  await selectTopic(page, 'income');
  const card = page.getByTestId('claiming');
  await card.locator('[data-action="explore-claiming"]').click();
  const grid = page.getByTestId('claim-grid');
  await expect(grid).toBeVisible({ timeout: 90_000 });
  const cells = grid.locator('button.claim-cell');
  expect(await cells.count()).toBeGreaterThan(9);
  await expect(grid.locator('button[data-current="yes"]')).toHaveText('now');
  await expect(page.getByTestId('claim-notes')).toContainText('Highest net worth at the end:');
  await expect(page.getByTestId('claim-notes').locator('[data-role="break-even"]').first()).toContainText(/claiming at 70 instead of \d+ (pays the household more in total from age \d+|does not pay more)/);
  await expect(page.getByTestId('claiming-results')).not.toContainText(/recommend|optimal|\bbest\b|you should/i);

  // pick both at 70 and use it
  await grid.locator('button[data-key="70|70"]').click();
  const detail = page.getByTestId('claim-detail');
  await expect(detail).toHaveAttribute('data-key', '70|70');
  await expect(detail).toContainText('Net worth at the end');
  await detail.locator('[data-action="use-claiming"]').click();
  await expect(page.getByTestId('claiming-results')).toHaveCount(0);
  await card.locator('[data-action="explore-claiming"]').click();
  await expect(page.getByTestId('claim-grid').locator('button[data-current="yes"]')).toHaveAttribute('data-key', '70|70', { timeout: 90_000 });
});
