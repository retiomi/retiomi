// Criterion 23 in the browser: export then import round-trips the plan through the encrypted file; a wrong
// passphrase fails cleanly. Also the backup nag, the ephemeral banner, and clear with confirmation.
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { PASSPHRASE, startWithExample, tryWithExample, waitSaved, selectTopic } from './helpers.js';

test('export, clear, import with the wrong then the right passphrase', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'decisions');
  const decisions = page.getByTestId('panel-decisions');
  await decisions.getByTestId('decision-add').click();
  await page.locator('#decision-statement').fill('We keep the six months in Asia');
  await page.getByTestId('decision-save').click();
  await expect(decisions.locator('[data-role="statement"]')).toHaveText('We keep the six months in Asia');
  await waitSaved(page);

  await page.locator('[data-action="settings-menu"]').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('[role="menu"] [data-action="export"]').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^retirement-plan-\d{4}-\d{2}-\d{2}\.planner$/);
  const file = await download.path();
  const bytes = readFileSync(file!);
  expect(bytes.subarray(0, 20).toString('utf8')).toContain('planner-encrypted v1');
  expect(bytes.toString('utf8')).not.toContain('six months in Asia'); // never plaintext

  // clear requires confirmation and offers an export first
  await page.locator('[data-action="clear"]').click();
  const confirm = page.getByTestId('clear-confirm');
  await expect(confirm).toContainText('cannot be undone');
  await expect(confirm.locator('[data-action="export"]')).toBeVisible();
  await confirm.locator('[data-action="confirm-clear"]').click();
  await expect(page.getByTestId('landing')).toBeVisible();
  await expect(page.locator('[data-action="open"]')).toHaveCount(0);

  // import with the wrong passphrase changes nothing and says so
  await page.locator('[data-action="import"]').click();
  await page.locator('#import-file').setInputFiles(file!);
  await page.locator('#import-pass').fill('wrong passphrase');
  await page.locator('[data-action="import-submit"]').click();
  await expect(page.getByTestId('landing-error')).toContainText('does not open this plan');
  await expect(page.getByTestId('import-form')).toBeVisible();

  // the right passphrase restores the plan with its decision
  await page.locator('#import-pass').fill(PASSPHRASE);
  await page.locator('[data-action="import-submit"]').click();
  await expect(page.getByTestId('overview')).toBeVisible({ timeout: 30_000 });
  await selectTopic(page, 'decisions');
  await expect(page.getByTestId('panel-decisions').locator('[data-role="statement"]')).toHaveText(
    'We keep the six months in Asia',
  );
  await waitSaved(page);

  // a second export is byte for byte the same stored record
  await page.locator('[data-action="settings-menu"]').click();
  const again = page.waitForEvent('download');
  await page.locator('[role="menu"] [data-action="export"]').click();
  const bytes2 = readFileSync((await (await again).path())!);
  expect(bytes2.equals(bytes)).toBe(true);
});

test('the backup nag appears after five commits and goes away after an export', async ({ page }) => {
  await startWithExample(page);
  await expect(page.getByTestId('backup-nag')).toHaveCount(0);
  await selectTopic(page, 'decisions');
  const decisions = page.getByTestId('panel-decisions');
  for (let i = 0; i < 5; i++) {
    await decisions.getByTestId('decision-add').click();
    await page.locator('#decision-statement').fill(`Decision ${i + 1}`);
    await page.getByTestId('decision-save').click();
  }
  // the header shows it; pressing it opens Settings, where the warning and the one Export button sit
  await page.getByTestId('backup-nag').locator('[data-action="save-details"]').click();
  await expect(page.getByTestId('menu-backup-warning')).toContainText('5 changes since your last backup');
  const downloadPromise = page.waitForEvent('download');
  await page.locator('[role="menu"] [data-action="export"]').click();
  await downloadPromise;
  await expect(page.getByTestId('backup-nag')).toHaveCount(0);
});

test('try without saving shows the ephemeral banner and stores nothing', async ({ page }) => {
  await tryWithExample(page);
  await expect(page.getByTestId('ephemeral-banner')).toContainText('Not saved');
  await page.getByTestId('ephemeral-banner').locator('[data-action="save-details"]').click();
  await expect(page.getByTestId('menu-backup-warning')).toContainText('Nothing is being saved');
  await page.reload();
  await expect(page.getByTestId('landing')).toBeVisible();
  await expect(page.locator('[data-action="open"]')).toHaveCount(0);
});
