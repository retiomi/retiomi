// Criterion 21: forking a scenario and the side-by-side comparison. Criterion 27: rates belong to the scenario;
// the comparison normalises every column to one band with a visible label and re-renders when it changes.
import { expect, test } from '@playwright/test';
import { money, selectTopic, startWithExample } from './helpers.js';

test('criteria 21 and 27: fork, compare, change the band in B only', async ({ page }) => {
  await startWithExample(page);
  // the headline shows a rounded figure ($16.6M); its exact whole-dollar value is on data-value
  const baselineToday = Number(
    await page.getByTestId('headline-net-worth').locator('[data-role="primary"]').getAttribute('data-value'),
  );

  await selectTopic(page, 'scenarios');
  await page.locator('[data-action="fork"]').click();
  await expect(page.getByTestId('active-plan')).toContainText('Household A (copy)');
  const columns = page.locator('[data-testid="scenario-column"]');
  await expect(columns).toHaveCount(2);
  await expect(page.getByTestId('comparison-label')).toHaveText(
    'All columns are shown under the Expected band with the general deflator unless a column says own rates.',
  );
  const colA = columns.filter({ has: page.locator('h3', { hasText: /^Household A\s*baseline/ }) });
  const colB = columns.filter({ has: page.locator('h3', { hasText: 'Household A (copy)' }) });
  await expect(colA.locator('[data-role="net-worth-today"]')).toHaveText(/\$/);
  await expect(colB.locator('[data-role="net-worth-today"]')).toHaveText(/\$/);
  const aBefore = money(await colA.locator('[data-role="net-worth-today"]').innerText());
  const bBefore = money(await colB.locator('[data-role="net-worth-today"]').innerText());
  expect(aBefore).toBe(bBefore); // a fresh fork under the same band

  // change the band in scenario B only (the Assumptions form of the active scenario, never a global control)
  await selectTopic(page, 'assumptions');
  await expect(page.getByTestId('active-plan')).toContainText('Household A (copy)');
  await page.locator('[data-field="forecastMode"] select').selectOption('pessimistic');
  await expect(page.getByTestId('headline-assumption')).toContainText('Pessimistic band');
  const bOwn = Number(
    await page.getByTestId('headline-net-worth').locator('[data-role="primary"]').getAttribute('data-value'),
  );
  expect(bOwn).toBeLessThan(baselineToday);

  // A is unchanged: in the comparison under the shared band, and under its own rates
  await selectTopic(page, 'scenarios');
  await expect(colA.locator('[data-role="net-worth-today"]')).toHaveText(/\$/);
  expect(money(await colA.locator('[data-role="net-worth-today"]').innerText())).toBe(aBefore);
  expect(money(await colB.locator('[data-role="net-worth-today"]').innerText())).toBe(bBefore); // normalised to the shared band
  await colB.locator('[data-action="own-rates"]').check();
  await expect(colB.locator('[data-role="column-label"]')).toContainText(
    'Pessimistic band, general deflator (own rates)',
  );
  await expect(colB.locator('[data-role="net-worth-today"]')).toHaveText(`$${bOwn.toLocaleString('en-US')}`);
  await expect(colA.locator('[data-role="column-label"]')).toContainText('Expected band');
  await colB.locator('[data-action="own-rates"]').uncheck();

  // switching the shared band re-renders both columns with the label updated
  await page.getByTestId('comparison-band').selectOption('pessimistic');
  await expect(page.getByTestId('comparison-label')).toContainText('under the Pessimistic band');
  await expect(colA.locator('[data-role="net-worth-today"]')).toHaveText(`$${bOwn.toLocaleString('en-US')}`);
  await expect(colB.locator('[data-role="net-worth-today"]')).toHaveText(`$${bOwn.toLocaleString('en-US')}`);

  // switch back to A: its own dashboard is still on the expected band
  await colA.locator('[data-action="activate"]').click();
  await selectTopic(page, 'summary');
  await expect(page.getByTestId('active-plan')).toContainText('Household A');
  await expect(page.getByTestId('headline-assumption')).toContainText('Expected band');
  expect(
    Number(
      await page
        .getByTestId('headline-net-worth')
        .locator('[data-role="primary"]')
        .getAttribute('data-value'),
    ),
  ).toBe(baselineToday);
});

test('Decision 71: start from an example opens it as a new scenario and leaves the saved plan as it was', async ({ page }) => {
  await startWithExample(page);
  const before = Number(await page.getByTestId('headline-net-worth').locator('[data-role="primary"]').getAttribute('data-value'));
  await selectTopic(page, 'scenarios');
  await page.getByTestId('example-select').selectOption('early-retiree');
  await page.locator('[data-action="start-from-example"]').click();
  await expect(page.getByTestId('active-plan')).toContainText('Example: Early retiree, $2M taxable');
  const example = Number(await page.getByTestId('headline-net-worth').locator('[data-role="primary"]').getAttribute('data-value'));
  expect(example).not.toBe(before);
  // the comparison still holds only the household's own scenario
  await expect(page.locator('[data-testid="scenario-column"]')).toHaveCount(1);
});
