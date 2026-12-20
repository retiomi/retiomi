// Criterion 20b: a fixture theme changes colours, logo and footer with no code change; no theme means the
// placeholder; a bad-contrast theme is rejected naming the token; light and dark both render.
import { expect, test } from '@playwright/test';
import { PORT_THEME_BAD, PORT_THEME_GOOD } from '../playwright.config.js';

const token = (page: import('@playwright/test').Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

test('no theme directory: the neutral placeholder renders', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('brand-wordmark')).toHaveText('Retirement Planner');
  await expect(page.getByTestId('footer-line')).toHaveText(
    'Open-source planner. Demonstration only.',
  );
  await expect(page.getByTestId('theme-rejected')).toHaveCount(0);
  expect(await token(page, '--color-primary-700')).toBe('#2b4a6f');
  expect(await page.locator('link[data-theme-font]').count()).toBe(0);
});

test('a fixture theme changes every colour, the logo and the footer', async ({ page }) => {
  await page.goto(`http://127.0.0.1:${PORT_THEME_GOOD}/`);
  await expect(page.getByTestId('brand-logo')).toBeVisible();
  await expect(page.getByTestId('brand-logo')).toHaveAttribute('src', '/theme/logo.svg');
  await expect(page.getByTestId('footer-line')).toHaveText('Fixture footer line for the end-to-end suite.');
  // the disclaimer belongs to the app, not the theme: a theme cannot remove it
  await expect(page.getByTestId('footer-disclaimer')).toContainText('talk to a licensed professional');
  await expect(page.locator('h1')).toHaveText('Fixture Planner');
  await expect(page).toHaveTitle('Fixture Planner');
  expect(await token(page, '--color-primary-700')).toBe('#1f5a35');
  expect(await token(page, '--color-bg')).toBe('#fbfdfb');
  expect(await token(page, '--radius-card')).toBe('4px');
  expect(await token(page, '--font-family')).toContain('Georgia');
  const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  expect(bodyBg).toBe('rgb(251, 253, 251)');

  // dark variant from the manual toggle, persisted
  await page.getByTestId('theme-toggle').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await token(page, '--color-bg')).toBe('#0b1a11');
  expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(11, 26, 17)');
  await expect(page.getByTestId('brand-logo')).toHaveAttribute('src', '/theme/logo-dark.svg');
  await page.reload();
  await expect(page.getByTestId('landing-statements')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await token(page, '--color-bg')).toBe('#0b1a11');
  await page.getByTestId('theme-toggle').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByTestId('brand-logo')).toHaveAttribute('src', '/theme/logo.svg');
  expect(await token(page, '--color-bg')).toBe('#fbfdfb');
});

test('the system preference picks the variant when no choice is made', async ({ browser }) => {
  const context = await browser.newContext({ colorScheme: 'dark' });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await token(page, '--color-bg')).toBe('#0f1620');
  await context.close();
});

test('a theme failing the contrast check is rejected naming the token and the placeholder is shown with a banner', async ({
  page,
}) => {
  await page.goto(`http://127.0.0.1:${PORT_THEME_BAD}/`);
  const banner = page.getByTestId('theme-rejected');
  await expect(banner).toContainText('palette.light.muted on palette.light.bg');
  await expect(banner).toContainText('below 4.5:1');
  await expect(page.getByTestId('brand-wordmark')).toHaveText('Retirement Planner');
  await expect(page.getByTestId('footer-line')).toHaveText(
    'Open-source planner. Demonstration only.',
  );
  expect(await token(page, '--color-primary-700')).toBe('#2b4a6f');
});
