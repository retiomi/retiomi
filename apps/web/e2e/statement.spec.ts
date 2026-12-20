// A pasted statement (Decision 43) is read by rules on this device: the chip, six pasted lines, cards with budget
// categories in the tray, a summary the rules wrote, no request to the assistant and the allowance untouched.
import { expect, test, type Page, type Route } from '@playwright/test';
import type { FakeRequest } from './fixtures/assistant/fake-provider.js';
import { startWithExample } from './helpers.js';

const STATEMENT = ['2026-01-03,CORNER MARKET,-84.20', '2026-01-15,RIVER ELECTRIC CO,-140.00', '2026-02-02,CORNER MARKET,-91.10', '2026-02-11,RIVER ELECTRIC CO,-135.00', '2026-03-04,CORNER MARKET,-78.00', '2026-03-12,RIVER ELECTRIC CO,-150.00'].join('\n');

/** An assistant-enabled /api/config and an /api/assistant that records every request and refuses them all. */
async function recordingAssistant(page: Page): Promise<FakeRequest[]> {
  const requests: FakeRequest[] = [];
  await page.route('**/api/config', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ provider: 'anthropic', assistantAvailable: true, allowances: { daily: 40, monthly: 400 }, themeAvailable: false, providersPassing: ['anthropic'], version: 'e2e' }),
    }),
  );
  await page.route('**/api/assistant', (route: Route) => {
    requests.push(route.request().postDataJSON() as FakeRequest);
    return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'provider', providerStatus: 599, note: 'a statement turn must not reach the provider' }) });
  });
  return requests;
}

test('the statement chip, six pasted lines: budget cards from rules, a summary, and no request to the assistant', async ({ page }) => {
  const requests = await recordingAssistant(page);
  await startWithExample(page);
  const panel = page.getByTestId('conversation-panel');
  await expect(panel.getByTestId('allowance-line')).toHaveText('40 of 40 calls left today');

  await panel.locator('[data-testid="welcome-chip"][data-chip="statement"]').click();
  const input = panel.getByTestId('composer-input');
  await expect(input).toHaveValue(/^Here is a statement; turn each line into a budget line:/);
  const prefill = await input.inputValue();
  await input.fill(`${prefill}${STATEMENT}`);
  await input.press('Enter');
  await expect(panel).toHaveAttribute('data-running', 'false', { timeout: 30_000 });

  const cards = panel.getByTestId('pending-cards').getByTestId('fact-card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('Corner Market (groceries): about $84 a month from 3 lines');
  await expect(cards.nth(0)).toContainText('Proposed by the estimator');
  await expect(cards.nth(1)).toContainText('River Electric Co (utilities): about $142 a month from 3 lines');

  const summary = panel.getByTestId('statement-summary');
  await expect(summary.first()).toContainText('I read 6 lines on this device');
  await expect(summary.first()).toContainText('2 cards');
  await expect(panel.locator('[data-testid="message"][data-source="rules"]')).toHaveCount(1);
  // the household's own message is shown in full
  await expect(panel.getByTestId('user-text').first()).toContainText('CORNER MARKET');

  expect(requests).toHaveLength(0);
  await expect(panel.getByTestId('allowance-line')).toHaveText('40 of 40 calls left today');
});
