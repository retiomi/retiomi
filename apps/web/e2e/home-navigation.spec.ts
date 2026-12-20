// The way back to the start page: the brand in the header and the browser's Back button both return there from an
// open plan, a try-mode plan with changes asks first, and a saved plan stays stored and opens again.
import { expect, test } from '@playwright/test';
import { startWithExample, tryWithExample, unlock, waitSaved, selectTopic } from './helpers.js';

test('from a try-out example, the brand goes home and another example can be tried', async ({ page }) => {
  await tryWithExample(page);
  await page.locator('[data-action="home"]').click();
  await expect(page.getByTestId('landing-choices')).toBeVisible();
  await page.locator('[data-example="with-pension"]').click();
  await page.locator('[data-action="try-example"]').click();
  await expect(page.getByTestId('overview')).toBeVisible({ timeout: 30_000 });
  await page.goBack();
  await expect(page.getByTestId('landing-choices')).toBeVisible();
});

test('leaving a changed try-out plan asks first, by the brand and by Back', async ({ page }) => {
  await tryWithExample(page);
  await selectTopic(page, 'decisions');
  const decisions = page.getByTestId('panel-decisions');
  await decisions.getByTestId('decision-add').click();
  await page.locator('#decision-statement').fill('We keep the house');
  await page.getByTestId('decision-save').click();

  await page.locator('[data-action="home"]').click();
  await expect(page.getByTestId('leave-confirm')).toBeVisible();
  await page.locator('[data-action="stay"]').click();
  await expect(page.getByTestId('leave-confirm')).toBeHidden();
  await expect(page.getByTestId('overview')).toBeVisible();

  await page.goBack();
  await expect(page.getByTestId('leave-confirm')).toBeVisible();
  await expect(page.getByTestId('overview')).toBeVisible();
  await page.locator('[data-action="leave"]').click();
  await expect(page.getByTestId('landing-choices')).toBeVisible();
});

test('Back from a saved plan locks it and returns home; it opens again with the passphrase', async ({ page }) => {
  await startWithExample(page);
  await waitSaved(page);
  await page.goBack();
  await expect(page.getByTestId('landing-choices')).toBeVisible();
  await expect(page.getByTestId('lock-screen')).toHaveCount(0);
  await page.locator('[data-action="open"]').click();
  await unlock(page);
});
