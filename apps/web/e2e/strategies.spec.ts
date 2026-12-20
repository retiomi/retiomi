// Decisions 67 to 69, criterion 40: under Withdrawals and transfers, the Strategies card says which policy runs in
// each slot, Compare strategies prices every preset (the bracket fills among them) on the same market paths with its checks named, nothing is
// called better, and "Use this strategy" commits the preset through a card and survives a reload.
import { expect, test, type Page } from '@playwright/test';
import { reloadAndOpen, selectTopic, startWithExample } from './helpers.js';

test('strategies: compare the presets, use guardrails, and it sticks', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'money-flows');
  const card = page.getByTestId('strategies');
  await expect(card).toBeVisible();
  await expect(card.locator('[data-slot="withdrawal"]')).toHaveText('Tax order');
  await expect(card.locator('[data-slot="spending"]')).toHaveText('Budget as written');

  await card.locator('[data-action="compare-strategies"]').click();
  const results = page.getByTestId('strategy-results');
  await expect(results).toBeVisible({ timeout: 90_000 });
  const items = results.locator('li.strategy-item');
  await expect(items).toHaveCount(7);
  await expect(items.first()).toHaveAttribute('data-strategy', 'tax-order');
  await expect(items.first()).toContainText('In use');
  for (const id of ['tax-order', 'proportional', 'bracket-12', 'bracket-22', 'income-ceiling', 'guardrails', 'proportional-guardrails']) {
    const item = results.locator(`li[data-strategy="${id}"]`);
    await expect(item).toContainText('Net worth at the end');
    await expect(item).toContainText(/Savings last\d+% of paths/);
    await expect(item.locator('.strategy-checks li').first()).toBeVisible();
  }
  await expect(results).not.toContainText(/recommend|optimal|\bbest\b/i);

  await results.locator('li[data-strategy="guardrails"] [data-action="use-strategy"]').click();
  await expect(card.locator('[data-slot="spending"]')).toContainText("Guardrails from");
  await expect(card.locator('[data-slot="spending"]')).toContainText('retirement');
  await expect(results.locator('li[data-strategy="guardrails"]')).toContainText('In use');

  await reloadAndOpen(page);
  await selectTopic(page, 'money-flows');
  await expect(page.getByTestId('strategies').locator('[data-slot="spending"]')).toContainText('Guardrails from', { timeout: 30_000 });
});

// Decision 85, criterion 49: phases edited field by field. A timeline of two withdrawal phases and a spend-down with
// guardrails is typed, a fault blocks saving and names the field, and the saved timeline survives a reload.
test('strategy phases: edit a timeline field by field, a fault blocks saving, and it sticks', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'money-flows');
  const card = page.getByTestId('strategies');
  await card.locator('[data-action="edit-phases"]').click();
  const editor = page.getByTestId('strategy-phases');
  await expect(editor).toBeVisible();
  await expect(editor.locator('[data-action="save-phases"]')).toBeDisabled();

  // Withdrawals: tax order from the start, then the 22% bracket fill from age 70.
  const w = editor.locator('fieldset[data-slot="withdrawal"]');
  await w.locator('[data-action="add-phase"]').click();
  await w.locator('[data-action="add-phase"]').click();
  const w2 = w.locator('li.phase-item').nth(1);
  await w2.locator('[data-field="policy-kind"]').selectOption('bracket');
  await w2.locator('[data-field="bracket"]').selectOption('22');
  await w2.getByLabel('Age').fill('70');

  // Spending: a spend-down to $50,000 by 90 with guardrails, from the start.
  const s = editor.locator('fieldset[data-slot="spending"]');
  await s.locator('[data-action="add-phase"]').click();
  const s1 = s.locator('li.phase-item').first();
  await s1.locator('[data-field="policy-kind"]').selectOption('target');
  await s1.getByLabel('By age').fill('90');
  await s1.getByLabel("Leave in savings, today's dollars").fill('50000');
  await s1.locator('[data-field="target-guardrail"]').check();

  // A cut of 0% is outside what the guardrail can use: the field is named and saving is blocked.
  await s1.getByLabel('Cut by (%)').fill('0');
  await expect(s1.locator('[data-role="phase-problems"]')).toContainText('A cut is from 1% to 50%');
  await expect(editor.locator('[data-action="save-phases"]')).toBeDisabled();
  await s1.getByLabel('Cut by (%)').fill('10');
  await expect(s1.locator('[data-role="phase-problems"]')).toHaveCount(0);

  await editor.locator('[data-action="save-phases"]').click();
  await expect(editor).toHaveCount(0);
  await expect(card.locator('[data-slot="withdrawal"]')).toHaveText(/Tax order from the start, then Fill the 22% bracket from .+'s age 70/);
  await expect(card.locator('[data-slot="spending"]')).toHaveText('Spend down by age 90, with guardrails from the start');

  await reloadAndOpen(page);
  await selectTopic(page, 'money-flows');
  const again = page.getByTestId('strategies');
  await expect(again.locator('[data-slot="spending"]')).toHaveText('Spend down by age 90, with guardrails from the start', { timeout: 30_000 });
  // the editor opens on what was saved, and removing every phase saves the defaults back
  await again.locator('[data-action="edit-phases"]').click();
  const ed = page.getByTestId('strategy-phases');
  await expect(ed.locator('li.phase-item')).toHaveCount(3);
  for (let i = 0; i < 3; i++) await ed.locator('[data-action="remove-phase"]').first().click();
  await ed.locator('[data-action="save-phases"]').click();
  await expect(again.locator('[data-slot="withdrawal"]')).toHaveText('Tax order');
  await expect(again.locator('[data-slot="spending"]')).toHaveText('Budget as written');
});

/** From a fresh example plan: open the phase editor and add one withdrawal phase set to the income ceiling. */
async function addCeilingPhase(page: Page) {
  await startWithExample(page);
  await selectTopic(page, 'money-flows');
  const card = page.getByTestId('strategies');
  await card.locator('[data-action="edit-phases"]').click();
  const editor = page.getByTestId('strategy-phases');
  const w = editor.locator('fieldset[data-slot="withdrawal"]');
  await w.locator('[data-action="add-phase"]').click();
  const w1 = w.locator('li.phase-item').first();
  await w1.locator('[data-field="policy-kind"]').selectOption('incomeCeiling');
  return { card, editor, w1 };
}

// Decision 88, criterion 52: the income ceiling is a withdrawal policy with its own two numbers; a ceiling under the
// poverty level is refused by name, and the saved phase reads in words.
test('strategy phases: keep income under the premium-credit limit', async ({ page }) => {
  const { card, editor, w1 } = await addCeilingPhase(page);
  await expect(w1.getByLabel('Ceiling, % of the poverty level')).toHaveValue('400');
  await expect(w1.getByLabel("Stay under it by, today's dollars")).toHaveValue('2,000');
  await w1.getByLabel('Ceiling, % of the poverty level').fill('50');
  await expect(w1.locator('[data-role="phase-problems"]')).toContainText('from 100% to 1000% of the poverty level');
  await expect(editor.locator('[data-action="save-phases"]')).toBeDisabled();
  await w1.getByLabel('Ceiling, % of the poverty level').fill('300');
  await editor.locator('[data-action="save-phases"]').click();
  await expect(card.locator('[data-slot="withdrawal"]')).toHaveText('Income under 300% of the poverty level on the marketplace from the start');
});

// Decision 107, criterion 68: the income ceiling's two climb controls are reached and changed by keyboard on a phone
// width. Unchecking the box hides the margin and the phase saves; the saved phase opens unchecked.
test('strategy phases: the climb checkbox and its margin by keyboard at 360 pixels wide', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  const { card, editor, w1 } = await addCeilingPhase(page);
  const box = w1.getByLabel('Lift income over the line where the premium credit starts');
  const margin = w1.getByLabel('Go over it by, % of the line');
  await expect(box).toBeChecked();
  await expect(margin).toHaveValue('2');

  // from the field above it, Tab reaches the checkbox and then the margin; both sit inside the 360-pixel page
  await w1.getByLabel("Stay under it by, today's dollars").focus();
  await page.keyboard.press('Tab');
  await expect(box).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(margin).toBeFocused();
  for (const control of [box, margin]) {
    const b = (await control.boundingBox())!;
    expect(b.x).toBeGreaterThanOrEqual(0);
    expect(b.x + b.width).toBeLessThanOrEqual(360);
  }

  // the margin is typed, an out-of-range figure is named, and a figure in range clears it
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('26');
  await expect(w1.locator('[data-role="phase-problems"]')).toContainText('from 0% to 25%');
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type('5');
  await expect(margin).toHaveValue('5');
  await expect(w1.locator('[data-role="phase-problems"]')).toHaveCount(0);

  // back to the checkbox: Space unchecks it and the margin goes
  await page.keyboard.press('Shift+Tab');
  await expect(box).toBeFocused();
  await page.keyboard.press('Space');
  await expect(box).not.toBeChecked();
  await expect(margin).toHaveCount(0);

  await editor.locator('[data-action="save-phases"]').click();
  await expect(card.locator('[data-slot="withdrawal"]')).toHaveText('Income under 400% of the poverty level on the marketplace from the start');
  await card.locator('[data-action="edit-phases"]').click();
  const again = page.getByTestId('strategy-phases').locator('fieldset[data-slot="withdrawal"] li.phase-item').first();
  await expect(again.getByLabel('Lift income over the line where the premium credit starts')).not.toBeChecked();
});
