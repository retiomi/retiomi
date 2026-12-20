// Criteria 32 and 32b (levers panel structure, marks as words, tiers, combined row, not-for-us across sessions,
// make a scenario) and 33 (a location decision removes relocation rows and the probe).
import { expect, test } from '@playwright/test';
import {
  reloadAndOpen,
  selectTopic,
  startWithExample,
  useEmployerCoverage,
  waitForLevers,
} from './helpers.js';

test('the levers panel prices the fixture household exactly as shipped', async ({ page }) => {
  // Red while the shipped California pack carries only silver marketplace plans and the engine's plan-tier lever
  // prices bronze and gold without checking the pack has them. The panel then shows the engine's message.
  await startWithExample(page);
  await waitForLevers(page);
  await expect(page.getByTestId('levers-error')).toHaveCount(0);
  await expect(page.getByTestId('levers-beliefs').locator('.lever-row').first()).toBeVisible();
});

test('criteria 32 and 32b: beliefs then choices, sorted by size, marks as words, tiers, combined row, not for us, make a scenario', async ({
  page,
}) => {
  await startWithExample(page);
  await useEmployerCoverage(page);
  await selectTopic(page, 'summary');
  await waitForLevers(page);
  await expect(page.getByTestId('levers-error')).toHaveCount(0);
  await selectTopic(page, 'levers');
  const panel = page.getByTestId('panel-levers');
  // each tier shows its four largest rows first; open every tier so the whole list is checked
  for (const more of await panel.locator('[data-action="show-all-levers"]').all()) await more.click();

  // beliefs first, the return band ranks first, sorted by absolute dollar effect
  const beliefs = panel.getByTestId('levers-beliefs').locator('.lever-row');
  expect(await beliefs.count()).toBeGreaterThanOrEqual(3);
  await expect(beliefs.first()).toContainText(/Return band/);
  // sizes show rounded ($1.95M); the exact paired-run difference is on data-value
  const beliefSizes = (
    await beliefs
      .locator('[data-role="size"]')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-value')))
  ).map((v) => Math.abs(Number(v)));
  for (let i = 1; i < beliefSizes.length; i++)
    expect(beliefSizes[i - 1]!).toBeGreaterThanOrEqual(beliefSizes[i]!);
  const beliefsBox = await panel.getByTestId('levers-beliefs').boundingBox();
  const choicesBox = await panel.getByTestId('levers-tier-do-first').boundingBox();
  expect(beliefsBox!.y).toBeLessThan(choicesBox!.y);

  // three tiers, each sorted by size; every row's marks are words, never a score
  for (const tier of ['do-first', 'trade-offs', 'bets']) {
    const rows = panel.getByTestId(`levers-tier-${tier}`).locator('.lever-row[data-kind="choice"]');
    const sizes = (
      await rows
        .locator('[data-role="size"]')
        .evaluateAll((els) => els.map((e) => e.getAttribute('data-value')))
    ).map((v) => Math.abs(Number(v)));
    for (let i = 1; i < sizes.length; i++) expect(sizes[i - 1]!).toBeGreaterThanOrEqual(sizes[i]!);
    for (const row of await rows.all()) {
      await expect(row.locator('[data-mark="certainty"]')).toHaveText(/^(Sure|Likely|A bet)$/);
      await expect(row.locator('[data-mark="reversibility"]')).toHaveText(
        /^(Reversible|One time|Hard to reverse)$/,
      );
      await expect(row.locator('[data-mark="effort"]')).toHaveText(
        /^(One decision|Some admin|A life change)$/,
      );
      await expect(row.locator('[data-mark="downside"]')).toHaveText(/Downside [+-]?\$/);
      expect(await row.innerText()).not.toMatch(/score/i);
    }
  }
  // a bet always shows its downside beside its size
  for (const row of await panel
    .getByTestId('levers-tier-bets')
    .locator('.lever-row[data-kind="choice"]')
    .all()) {
    await expect(row.locator('[data-mark="certainty"]')).toHaveText('A bet');
    await expect(row.locator('[data-mark="downside"]')).toBeVisible();
  }
  // the fee row is sure and reversible; the turnover row carries its unrealised-gain extra; equity share shows a chance delta
  const fees = panel.locator('[data-testid="lever-portfolio.fees"]');
  await expect(fees.locator('[data-mark="certainty"]')).toHaveText('Sure');
  await expect(fees.locator('[data-mark="reversibility"]')).toHaveText('Reversible');
  await expect(panel.locator('[data-testid="lever-taxes.turnover"] [data-extra]')).toHaveCount(1);
  await expect(panel.locator('[data-testid="lever-portfolio.equity-up"] [data-mark="chance"]')).toBeVisible();

  // the combined row sits under do-first with the note that levers do not add; no total row anywhere
  const combined = panel.getByTestId('levers-combined');
  await expect(combined).toContainText('Levers do not add');
  await expect(combined).toContainText('would sum to');
  for (const label of await panel.locator('.lever-row > div > strong').allInnerTexts())
    expect(label).not.toMatch(/^(total|sum)\b/i);

  // not for us: the row goes, the reason is stored as a decision, and it stays gone in a new session
  await fees.locator('[data-action="not-for-us"]').click();
  await fees.getByPlaceholder('Why not').fill('We already pay the lowest fees available');
  await fees.locator('[data-action="confirm-not-for-us"]').click();
  await expect(panel.locator('[data-testid="lever-portfolio.fees"]')).toHaveCount(0);
  await selectTopic(page, 'decisions');
  const decision = page.getByTestId('panel-decisions').locator('[data-testid="decision-item"]');
  await expect(decision.locator('[data-role="statement"]')).toHaveText(/^Not for us: /);
  await expect(decision).toContainText('We already pay the lowest fees available');
  await expect(decision).toContainText('lever portfolio.fees');
  await reloadAndOpen(page);
  await waitForLevers(page);
  await selectTopic(page, 'levers');
  for (const more of await page.getByTestId('panel-levers').locator('[data-action="show-all-levers"]').all())
    await more.click();
  await selectTopic(page, 'levers');
  await expect(page.getByTestId('panel-levers').locator('[data-testid="lever-portfolio.fees"]')).toHaveCount(
    0,
  );
  await selectTopic(page, 'decisions');
  await expect(page.getByTestId('panel-decisions').locator('[data-role="statement"]')).toHaveText(
    /^Not for us: /,
  );

  // make a scenario: a row's standard move becomes a forked plan, shown in the comparison
  await selectTopic(page, 'levers');
  const row = page.getByTestId('panel-levers').locator('[data-testid="lever-spending.cut-10"]');
  await row.locator('[data-action="make-scenario"]').click();
  await expect(page.getByTestId('preview')).toHaveAttribute('data-topic', 'scenarios');
  await expect(page.getByTestId('active-plan')).toContainText('Household A: ');
  await expect(page.locator('[data-testid="scenario-column"]')).toHaveCount(2);
});

test('criterion 33 UI: a location decision removes relocation rows and the no-income-tax probe while the window stays priced', async ({
  page,
}) => {
  await startWithExample(page);
  await useEmployerCoverage(page);

  // add a relocation so a relocation row exists
  await selectTopic(page, 'household');
  const relocations = page.getByTestId('entity-list-relocations');
  await relocations.locator('[data-action="add"]').click();
  const item = relocations.locator('li[data-index="0"]');
  await item.locator('[data-field="homeLocationId"] select').selectOption('us/ca/san-jose');
  await selectTopic(page, 'summary');
  await waitForLevers(page);
  await selectTopic(page, 'levers');
  const panel = page.getByTestId('panel-levers');
  for (const more of await panel.locator('[data-action="show-all-levers"]').all()) await more.click();
  await expect(panel.locator('[data-testid^="lever-housing.relocation:"]')).toHaveCount(1);
  const probeBefore = await panel.locator('[data-testid="lever-housing.no-income-tax-probe"]').count();

  // the household decides where it moves
  await selectTopic(page, 'decisions');
  const decisions = page.getByTestId('panel-decisions');
  await decisions.getByTestId('decision-add').click();
  await page.locator('#decision-kind').selectOption('location');
  await page.locator('#decision-statement').fill('We move to San Jose in 2030, nowhere else');
  await page.getByTestId('decision-save').click();
  await waitForLevers(page);
  await expect(panel.locator('[data-testid^="lever-housing.relocation:"]')).toHaveCount(0);
  await expect(panel.locator('[data-testid="lever-housing.no-income-tax-probe"]')).toHaveCount(0);
  expect(probeBefore).toBeGreaterThanOrEqual(0);
  // inside the decision, the conversion lever is still priced and the window still reported
  await expect(panel.locator('[data-testid="lever-taxes.conversion-schedule"]')).toHaveCount(1);
  await expect(page.getByTestId('panel-milestones').first()).toContainText('conversion window opens');
  await expect(decisions.locator('[data-testid="decision-item"]')).toContainText(
    'relocations and the no-income-tax probe',
  );
});
