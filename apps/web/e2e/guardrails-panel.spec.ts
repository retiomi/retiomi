// Decision 106, criterion 67 (issue 167): "With guardrails" sits in the overview's Charts and details and, after
// "Compared with the 4% rule", under Withdrawals and transfers: both chances with the plan's first, a chart and table for each plan, the
// counterpart named, nothing in it advising, and "Use guardrails from retirement" puts a card without changing the plan.
import { expect, test, type Locator, type Page } from '@playwright/test';
import { selectTopic, startWithExample } from './helpers.js';

test('guardrails sit beside the plan in both places and change nothing until a card is accepted', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'summary');
  const panel = page.locator('[data-section="details"]').getByTestId('panel-guardrails');
  const chance = page.getByTestId('headline-chance').locator('[data-role="primary"]');
  const planChance = (await chance.textContent({ timeout: 60_000 }))!;
  await expect(panel.getByTestId('guardrails-charts')).toBeVisible({ timeout: 120_000 });
  await expect(panel.locator('[data-field="chance"]')).toContainText(`Your plan ${planChance}`);
  await expect(panel.locator('[data-field="chance"]')).toContainText(/With guardrails \d+%, on the same 1,000 simulated futures/);
  await expect(panel.locator('[data-role="counterpart"]')).toHaveAttribute('data-kind', 'guardrailsAdded');
  for (const id of ['guardrails-chart-plan', 'guardrails-chart-other']) {
    await expect(panel.getByTestId(id).locator('path[data-series="today"]')).toHaveCount(1);
    await expect(panel.getByTestId(id).locator('path[data-series="band"]')).toHaveCount(1);
    expect(await panel.getByTestId(id).getByTestId('chart-table').locator('tbody tr').count()).toBeGreaterThan(5);
  }
  // side by side on a wide screen
  await page.setViewportSize({ width: 1440, height: 1000 });
  const [wideA, wideB] = await chartBoxes(panel);
  expect(Math.abs(wideA.y - wideB.y)).toBeLessThan(2);
  expect(wideB.x).toBeGreaterThanOrEqual(wideA.x + wideA.width);
  await expect(panel.locator('[data-field="cuts"]')).toContainText(/simulated future/);
  await expect(panel.locator('[data-field="lifetime"]')).toContainText('difference between the two middle figures');
  await expect(panel).not.toContainText(/recommend|should|better|\bbest\b/i);

  // the same section under Withdrawals and transfers
  await selectTopic(page, 'money-flows');
  const second = page.locator('[data-section="money-flows"]').getByTestId('panel-guardrails');
  await expect(second.getByTestId('guardrails-charts')).toBeVisible({ timeout: 120_000 });

  // the button puts a card; the headline chance is the plan's, unchanged
  await second.locator('[data-action="use-guardrails"]').click();
  await expect(page.getByTestId('pending-cards')).toContainText('guardrails on optional spending from retirement');
  await expect(second.locator('[data-role="counterpart"]')).toHaveAttribute('data-kind', 'guardrailsAdded');
  await expect(chance).toHaveText(planChance);
});

/** The two charts' boxes, the plan's first. */
async function chartBoxes(panel: Locator) {
  const a = await panel.getByTestId('guardrails-chart-plan').boundingBox();
  const b = await panel.getByTestId('guardrails-chart-other').boundingBox();
  return [a!, b!] as const;
}

/** Tabs forward from `from` until `target` has focus; fails if it is never reached. */
async function tabTo(page: Page, from: Locator, target: Locator): Promise<void> {
  await from.focus();
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  expect(await target.evaluate((el) => el === document.activeElement), 'reached by Tab').toBe(true);
}

test.describe('at 360 pixels wide', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  for (const [topic, section] of [['summary', 'details'], ['money-flows', 'money-flows']] as const) {
    test(`${section}: the charts stack, and every control is reached by keyboard`, async ({ page }) => {
      await startWithExample(page);
      await selectTopic(page, topic);
      const panel = page.locator(`[data-section="${section}"]`).getByTestId('panel-guardrails');
      await expect(panel.getByTestId('guardrails-charts')).toBeVisible({ timeout: 120_000 });
      const [a, b] = await chartBoxes(panel);
      expect(b.y).toBeGreaterThanOrEqual(a.y + a.height);
      expect(Math.abs(a.x - b.x)).toBeLessThan(2);
      expect(a.x).toBeGreaterThanOrEqual(0);
      expect(a.x + a.width).toBeLessThanOrEqual(360);

      // keyboard only: each chart, each table toggle and the button, in order; the keys work them
      const plan = panel.getByTestId('guardrails-chart-plan');
      const other = panel.getByTestId('guardrails-chart-other');
      await tabTo(page, plan.locator('svg[role="img"]'), plan.locator('[data-action="show-table"]'));
      await page.keyboard.press('Enter');
      await expect(plan.locator('[data-action="show-table"]')).toHaveAttribute('aria-expanded', 'true');
      await tabTo(page, plan.locator('[data-action="show-table"]'), other.locator('svg[role="img"]'));
      await page.keyboard.press('ArrowRight');
      await expect(other.locator('[data-role="crosshair"]')).toHaveCount(1);
      await tabTo(page, other.locator('svg[role="img"]'), other.locator('[data-action="show-table"]'));
      await page.keyboard.press('Enter');
      await expect(other.locator('[data-action="show-table"]')).toHaveAttribute('aria-expanded', 'true');
      await tabTo(page, other.locator('[data-action="show-table"]'), panel.locator('[data-action="use-guardrails"]'));
      await page.keyboard.press('Enter');
      await expect(page.getByTestId('pending-cards')).toContainText('guardrails on optional spending from retirement');
    });
  }
});
