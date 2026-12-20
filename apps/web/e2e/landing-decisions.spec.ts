// D9 landing statements; criterion 18: a decision added in one session appears in the Decisions panel and is still
// there after a reload and unlock (a new session).
import { expect, test } from '@playwright/test';
import { PASSPHRASE, reloadAndOpen, startWithExample, waitSaved, selectTopic } from './helpers.js';

test('the landing page states the three things before anything else', async ({ page }) => {
  await page.goto('/');
  const statements = page.getByTestId('landing-statements').locator('li');
  await expect(statements).toHaveCount(3);
  await expect(statements.nth(0)).toContainText('only in this browser');
  await expect(statements.nth(1)).toContainText('allowance is limited and resets daily');
  await expect(statements.nth(2)).toContainText('is financial advice');
  // the statements come before the choices in the document
  const box1 = await page.getByTestId('landing-statements').boundingBox();
  const box2 = await page.getByTestId('landing-choices').boundingBox();
  expect(box1!.y).toBeLessThan(box2!.y);
  await expect(page.getByTestId('lost-passphrase-warning')).toHaveCount(0);
  await page.locator('[data-action="new"]').click();
  await expect(page.getByTestId('lost-passphrase-warning')).toContainText(
    'Nobody can recover a lost passphrase',
  );
  await page.locator('#new-pass-1').fill('short');
  await expect(page.getByTestId('strength-hint')).toHaveAttribute('data-score', '0');
  await page.locator('#new-pass-1').fill(PASSPHRASE);
  await expect(page.getByTestId('strength-hint')).toHaveAttribute('data-score', '3');
});

test('criterion 18: a decision appears in the Decisions panel and persists across reload and unlock', async ({
  page,
}) => {
  await startWithExample(page);
  await selectTopic(page, 'decisions');
  const decisions = page.getByTestId('panel-decisions');
  await decisions.getByTestId('decision-add').click();
  await page.locator('#decision-kind').selectOption('money');
  await page.locator('#decision-statement').fill('We decided not to sell the condo');
  await page.getByTestId('decision-save').click();
  await expect(decisions.locator('[data-testid="decision-item"] [data-role="statement"]')).toHaveText(
    'We decided not to sell the condo',
  );
  await expect(decisions.locator('[data-testid="decision-item"] .pill').first()).toHaveText('Money');

  // a new session: reload, the stored plan is offered, a wrong passphrase fails cleanly, the right one opens it
  await waitSaved(page);
  await page.reload();
  await page.locator('[data-action="open"]').click();
  await page.locator('#unlock-pass').fill('not the passphrase');
  await page.locator('[data-action="unlock"]').click();
  await expect(page.getByTestId('landing-error')).toContainText('does not open this plan');
  await page.locator('#unlock-pass').fill(PASSPHRASE);
  await page.locator('[data-action="unlock"]').click();
  await expect(page.getByTestId('overview')).toBeVisible({ timeout: 30_000 });
  await selectTopic(page, 'decisions');
  await expect(page.getByTestId('panel-decisions').locator('[data-role="statement"]')).toHaveText(
    'We decided not to sell the condo',
  );

  // edit and delete go through confirmation
  const item = page.locator('[data-testid="decision-item"]');
  await item.locator('[data-action="edit"]').click();
  await item.locator('input[id^="s-"]').fill('We keep the condo');
  await item.locator('[data-action="save"]').click();
  await expect(item.locator('[data-role="statement"]')).toHaveText('We keep the condo');
  await item.locator('[data-action="delete"]').click();
  await expect(item).toContainText('Delete this decision?');
  await item.locator('[data-action="confirm-delete"]').click();
  await expect(page.locator('[data-testid="decision-item"]')).toHaveCount(0);
  await reloadAndOpen(page);
  await expect(page.locator('[data-testid="decision-item"]')).toHaveCount(0);
});
