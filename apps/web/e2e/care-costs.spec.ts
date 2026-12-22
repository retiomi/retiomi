// Healthcare by expense (docs/healthcare-expense-spec.md, section H4; criterion 8): the healthcare topic asks for
// money only. A household adds an ongoing care cost and the first year's out-of-pocket figure rises by it; a last
// year before the first year shows the field's error and is not saved; the coverage form holds "Usual care cost"
// with the plan's default beside it and none of the health questions.
import { expect, test } from '@playwright/test';
import { selectTopic, tryWithExample } from './helpers.js';

test('care costs: the coverage form asks for a usual cost, and an ongoing cost changes the healthcare figure', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await tryWithExample(page);
  await selectTopic(page, 'healthcare');

  // the first coverage row's out-of-pocket figure, as the engine reports it for the first year
  const figure = page.getByTestId('healthcare-costs').locator('.hc-segments > li').first().locator('[data-field="outOfPocket"] strong');
  await expect(figure).toBeVisible({ timeout: 30_000 });
  const read = async () => Number(await figure.getAttribute('data-value'));
  const before = await read();
  expect(before).toBeGreaterThan(0);

  // the coverage form: the usual cost is a main field with the default beside it; no health question is on the page
  const coverage = page.getByTestId('entity-list-healthSegments');
  await coverage.locator('li[data-index="0"] [data-action="open"]').click();
  const usual = coverage.locator('li[data-index="0"] [data-field="oopOverrideAnnual"]');
  await expect(usual.locator('label')).toContainText('Usual care cost');
  await expect(usual.locator('.help')).toContainText(/Empty now means \$[\d,]+ a year at age \d+/);
  await expect(usual.locator('input')).toBeVisible();
  for (const gone of ['How much care you use', 'Out-of-pocket maximum reached', 'Years of heavy care', 'Tobacco user']) await expect(page.getByText(gone)).toHaveCount(0);

  // add one ongoing cost of $1,200 a year for the first person, from this year
  const care = page.getByTestId('entity-list-careCosts');
  await expect(care).toContainText('You do not need to say what it is for.');
  await care.locator('[data-action="add"]').click();
  const entry = care.locator('li').first();
  const amount = entry.locator('[data-field="amountAnnual"] input');
  await amount.fill('1200');
  await amount.press('Enter');
  await expect(entry.locator('[data-role="summary"]')).toContainText('$1,200 a year');
  await expect(async () => expect((await read()) - before).toBeCloseTo(1_200, 0)).toPass({ timeout: 20_000 });

  // a last year before the first year: the field shows its error and nothing is saved
  const first = entry.locator('[data-field="fromYear"] input');
  const firstYear = Number(await first.inputValue());
  const last = entry.locator('[data-field="toYear"]');
  await last.locator('input').fill(String(firstYear - 1));
  await last.locator('input').press('Enter');
  await expect(last.locator('[role="alert"]')).toContainText(`The last year cannot be before the first year, ${firstYear}`);
  await expect(entry.locator('[data-role="summary"]')).toContainText(`from ${firstYear}`);
  expect((await read()) - before).toBeCloseTo(1_200, 0);

  // removing it puts the figure back
  await entry.locator('[data-action="remove"]').click();
  await expect(async () => expect(await read()).toBeCloseTo(before, 0)).toPass({ timeout: 20_000 });
});
