// Conversion options (Decision 103, criterion 64) on the example household, in a real browser with the real engine in
// its worker: while the search runs, only the section is greyed out and inert under a spinning indicator whose
// progress advances, and the rest of the app stays usable; Cancel puts the section back and writes nothing; a finished
// search lists five options under the goal's heading beside the baseline; Use this schedule shows the helper card and
// Accept writes it; the section works by keyboard and at phone width. Exact figures and the accept path per account
// are pinned in test/conversion-options.test.tsx; this file proves the browser behaviour.
import { expect, test, type Page } from '@playwright/test';
import { findAdvice } from '@planner/advice';
import { selectTopic, startWithExample, topicButton } from './helpers.js';

// a full search on the example household runs for tens of seconds in the worker
test.setTimeout(180_000);

// The first progress report comes after the search has prepared the plan and built its first schedule. A shared CI
// runner can be several times slower than a laptop (see playwright.config.ts), so the waits on the progress line get
// longer there; locally they stay short, so a search that never reports fails fast.
const PROGRESS_WAIT = process.env.CI ? 90_000 : 30_000;

async function openSection(page: Page) {
  await startWithExample(page);
  await selectTopic(page, 'money-flows');
  const section = page.getByTestId('conversion-options');
  await section.scrollIntoViewIfNeeded();
  await expect(section).toBeVisible();
  return section;
}

test('while the search runs only the section is greyed out, the progress advances and the rest stays usable; Cancel writes nothing', async ({ page }) => {
  const section = await openSection(page);
  await section.locator('[data-field="goal-estate"]').check();
  const find = section.locator('[data-action="find-options"]');
  await expect(find).toBeEnabled({ timeout: 30_000 });
  await find.click();
  await expect(section).toHaveAttribute('aria-busy', 'true');
  await expect(section.locator('.co-body')).toHaveAttribute('inert', '');
  await expect(section.locator('.spinner')).toBeVisible();
  const progress = section.locator('[data-role="progress"]');
  await expect(progress).toHaveText(/Priced \d+ of \d+ schedules/, { timeout: PROGRESS_WAIT });
  const first = await progress.textContent();
  await expect(progress).not.toHaveText(first!, { timeout: PROGRESS_WAIT });
  // the section's own controls are inert; the rest of the app is not
  const opacity = await section.locator('.co-body').evaluate((el) => Number(getComputedStyle(el).opacity));
  expect(opacity).toBeLessThan(1);
  const outsideInert = await page.getByTestId('composer-input').evaluate((el) => el.closest('[inert]') !== null);
  expect(outsideInert).toBe(false);
  // the plan panel still answers: another section opens and closes while the search runs
  const home = topicButton(page, 'home');
  await home.click();
  await expect(home).toHaveAttribute('aria-expanded', 'true');
  await home.click();
  await expect(home).toHaveAttribute('aria-expanded', 'false');
  await expect(section).toHaveAttribute('aria-busy', 'true');
  await section.locator('[data-action="cancel-search"]').click();
  await expect(section).toHaveAttribute('aria-busy', 'false');
  await expect(section.locator('.co-body')).not.toHaveAttribute('inert', '');
  await expect(section.getByTestId('conversion-options-results')).toHaveCount(0);
  await expect(find).toBeEnabled();
  await expect(page.getByTestId('fill-to-bracket-card')).toHaveCount(0);
});

test('a finished search lists five options under the goal\'s heading beside the baseline; Use this schedule shows the card and Accept writes it', async ({ page }) => {
  const section = await openSection(page);
  await section.locator('[data-field="goal-estate"]').check();
  await expect(section.locator('[data-action="find-options"]')).toBeEnabled({ timeout: 30_000 });
  await section.locator('[data-action="find-options"]').click();
  const results = section.getByTestId('conversion-options-results');
  await expect(results).toBeVisible({ timeout: 150_000 });
  await expect(results.locator('[data-role="heading"]')).toHaveText('Ordered by highest estate after tax');
  await expect(results.locator('li[data-option="baseline"]')).toContainText('No new conversions.');
  const options = results.locator('li[data-option]:not([data-option="baseline"])');
  await expect(options).toHaveCount(5);
  for (let i = 0; i < 5; i++) {
    await expect(options.nth(i).locator('[data-role="sentence"]')).toHaveText(/^Fills the \d+% bracket/);
    await expect(options.nth(i).locator('[data-action="use-option"]')).toHaveText('Use this schedule');
  }
  const text = (await section.textContent()) ?? '';
  expect(text).not.toMatch(/\bbest\b|recommend|optimal/i);
  expect(findAdvice(text)).toEqual([]);

  // choosing an option draws its balances by tax treatment
  await options.nth(0).locator('[data-action="show-balances"]').click();
  const chart = section.getByTestId('conversion-options-chart');
  await expect(chart).toBeVisible({ timeout: 30_000 });
  for (const label of ['Taxable and cash', 'Tax deferred', 'Tax free']) await expect(chart).toContainText(label);

  // Use this schedule computes the helper's card; Accept writes it, and the search is then stale
  await options.nth(1).locator('[data-action="use-option"]').click();
  const card = page.getByTestId('fill-to-bracket-card');
  await expect(card).toBeVisible({ timeout: 60_000 });
  await expect(card).toContainText('in total');
  await card.locator('[data-action="accept"]').click();
  await expect(card).toHaveCount(0);
  await expect(section.locator('[data-role="stale"]')).toBeVisible();
  await expect(results).toHaveCount(0);
});

test.describe('at phone width', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the section fits the screen and runs by keyboard', async ({ page }) => {
    await startWithExample(page);
    // the phone shows one side at a time: the plan side holds the section
    const planToggle = page.locator('[data-action="show-plan"]');
    if (await planToggle.count()) await planToggle.first().click();
    await selectTopic(page, 'money-flows');
    const section = page.getByTestId('conversion-options');
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    const overflow = await section.evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(pageOverflow).toBeLessThanOrEqual(1);
    // keyboard: focus the goal, choose it with Space, Tab through to Find options and press Enter
    await section.locator('[data-field="goal-taxes"]').focus();
    await page.keyboard.press('Space');
    await expect(section.locator('[data-field="goal-taxes"]')).toBeChecked();
    const find = section.locator('[data-action="find-options"]');
    await expect(find).toBeEnabled({ timeout: 30_000 });
    for (let i = 0; i < 12 && !(await find.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press('Tab');
    await expect(find).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(section).toHaveAttribute('aria-busy', 'true');
    const cancel = section.locator('[data-action="cancel-search"]');
    await cancel.focus();
    await page.keyboard.press('Enter');
    await expect(section).toHaveAttribute('aria-busy', 'false');
  });
});
