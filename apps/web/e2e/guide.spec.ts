// Issue 2: the intake guide in the chat. A new, empty plan starts at the first step with what to have ready; the
// assistant is given that step's wording; the form button opens the missing fact; the example household has every
// step answered or assumed.
import { expect, test, type Page, type Route } from '@playwright/test';
import { startWithExample } from './helpers.js';

async function fakeAssistant(page: Page, systems: string[]): Promise<void> {
  await page.route('**/api/config', (r: Route) =>
    r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ provider: 'anthropic', assistantAvailable: true, allowances: { daily: 40, monthly: 400 }, providersPassing: ['anthropic'], version: 'e2e' }) }),
  );
  await page.route('**/api/assistant', (r: Route) => {
    const body = r.request().postDataJSON() as { system?: string };
    systems.push(body.system ?? '');
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ message: { role: 'assistant', content: [{ type: 'text', text: 'What do you want retirement to look like?' }] }, stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 }, model: 'fixture' }) });
  });
}

test('an empty plan starts the guide at its first step, and the assistant is given that step', async ({ page }) => {
  const systems: string[] = [];
  await fakeAssistant(page, systems);
  await page.goto('/');
  await page.locator('[data-action="try"]').click();
  const guide = page.getByTestId('guide');
  await expect(guide).toHaveAttribute('data-step', 'goals');
  await expect(guide.locator('summary')).toContainText('Step 1 of');
  await expect(page.getByTestId('guide-step-title')).toHaveText('What you want retirement to be');
  await guide.locator('summary').click();
  await expect(page.getByTestId('guide-ready')).toContainText('When you would like to stop working');
  await expect(page.getByTestId('guide-steps').locator('li')).not.toHaveCount(0);

  await guide.locator('[data-action="guide-ask"]').click();
  await expect(page.getByTestId('assistant-text').last()).toHaveText('What do you want retirement to look like?');
  expect(systems.at(-1)).toContain('Current step 1, "What you want retirement to be"');
  expect(systems.at(-1)).toContain('When would you like to stop working, and what do you want to do with the time?');
  expect(systems.at(-1)).toContain('Goals: none recorded yet.');

  await guide.locator('[data-action="guide-form"]').click();
  await expect(page.getByTestId('preview')).toHaveAttribute('data-topic', 'household');
});

test('the example household has every guide step answered or assumed, the region switch included', async ({ page }) => {
  // The California pack lists home:tax in facts.json (issue 3), but the example household, in Fremont, gives its
  // home's purchase price and date, which the tax rule follows, so the estimate stands and nothing is left (issue 109).
  await startWithExample(page);
  const guide = page.getByTestId('guide');
  await expect(guide).toHaveAttribute('data-step', 'complete');
  await guide.locator('summary').click();
  await expect(page.getByTestId('guide-steps').locator('li[data-status="todo"]')).toHaveCount(0);
});

test('goals sit above the figures and open the household form', async ({ page }) => {
  await startWithExample(page);
  const line = page.getByTestId('goals-line');
  await expect(line).toHaveAttribute('data-count', '2');
  await expect(line).toContainText('Travel abroad for a month or two every year');
  await line.locator('[data-action="open-goals"]').click();
  await expect(page.getByTestId('entity-list-goals')).toBeVisible();
});
