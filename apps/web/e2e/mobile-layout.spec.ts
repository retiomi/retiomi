// The layout switch lives in the Settings menu, on a phone as on a wide screen; and layout B pins only the
// ring and the key numbers there, so the plan sections stay reachable under it.
import { expect, test } from '@playwright/test';
import { tryWithExample } from './helpers.js';

test.use({ viewport: { width: 390, height: 844 } });

test('a phone switches between layouts A and B from the Settings menu', async ({ page }) => {
  await tryWithExample(page);
  await expect(page.getByTestId('layout-switch')).toHaveCount(0);
  await page.locator('[data-action="settings-menu"]').click();
  const sw = page.getByTestId('layout-switch');
  await expect(sw).toBeVisible();
  await sw.selectOption('b');
  await expect(page.getByTestId('preview')).toHaveAttribute('data-variant', 'b');
  await sw.selectOption('a');
  await expect(page.getByTestId('preview')).toHaveAttribute('data-variant', 'a');
});

test('layout B on a phone pins a slim strip, and the sections can be reached under it', async ({ page }) => {
  await tryWithExample(page);
  await page.locator('[data-action="settings-menu"]').click();
  await page.getByTestId('layout-switch').selectOption('b');
  await page.locator('[data-action="settings-menu"]').click();
  const pinned = page.getByTestId('plan-pinned');
  await expect(pinned).toBeVisible();
  const box = await pinned.boundingBox();
  expect(box!.height).toBeLessThan(844 * 0.3);
  await expect(page.getByTestId('chart-below-pin')).toBeVisible();
  const sections = page.getByTestId('plan-sections');
  await sections.scrollIntoViewIfNeeded();
  await expect(sections).toBeInViewport();
});
