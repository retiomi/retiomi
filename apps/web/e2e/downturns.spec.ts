// Decision 80, criterion 44: under Withdrawals and transfers, "If markets fall" runs the named downturns, shows each
// beside the plan as projected with the bad years shaded and the guardrails answer, never calls one likely or a
// response best, and "Use guardrails from retirement" commits the strategy through a card and survives a reload.
import { expect, test } from '@playwright/test';
import { reloadAndOpen, selectTopic, startWithExample } from './helpers.js';

test('downturns: run them, read one, use guardrails, and it sticks', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'money-flows');
  const card = page.getByTestId('downturns');
  await expect(card).toBeVisible();
  await card.locator('[data-action="explore-downturns"]').click();
  const results = page.getByTestId('downturn-results');
  await expect(results).toBeVisible({ timeout: 60_000 });
  await expect(results.locator('[data-scenario="crash-at-retirement"]').first()).toBeVisible();
  await expect(results.locator('label[data-scenario]')).toHaveCount(4);

  const detail = page.getByTestId('downturn-detail');
  await expect(detail).toHaveAttribute('data-scenario', 'crash-at-retirement');
  await expect(detail.getByTestId('downturn-returns')).toContainText('in the worst of those years');
  const chart = detail.getByTestId('downturn-chart');
  await expect(chart.locator('path[data-series="plan"]')).toHaveCount(1);
  await expect(chart.locator('path[data-series="downturn"]')).toHaveCount(1);
  await expect(chart.locator('path[data-series="guardrails"]')).toHaveCount(1);
  await expect(chart.locator('rect[data-role="shade"]')).toHaveCount(1);
  await expect(detail.locator('[data-field="plan"]')).toContainText('against the plan as projected');
  await expect(detail.locator('[data-field="guardrails"]')).toContainText('Optional spending');
  await expect(results).not.toContainText(/recommend|optimal|\bbest\b|likely/i);

  await results.locator('label[data-scenario="weak-decade"] input').check();
  await expect(detail).toHaveAttribute('data-scenario', 'weak-decade');
  await expect(chart.locator('rect[data-role="shade"]')).toHaveCount(10);

  await results.locator('[data-action="use-guardrails"]').click();
  const strategies = page.getByTestId('strategies');
  await expect(strategies.locator('[data-slot="spending"]')).toContainText('Guardrails from');
  await card.locator('[data-action="explore-downturns"]').click();
  await expect(page.getByTestId('downturn-detail')).toContainText('Already in the plan', { timeout: 60_000 });

  await reloadAndOpen(page);
  await selectTopic(page, 'money-flows');
  await expect(page.getByTestId('strategies').locator('[data-slot="spending"]')).toContainText('Guardrails from', { timeout: 30_000 });
});
