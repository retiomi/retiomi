// Goals are backed by plan entries, not judged from their words: a goal added through the form shows "nothing in the
// plan yet" above the figures until the household links it to an entry, and then names what backs it.
import { expect, test } from '@playwright/test';
import { startWithExample } from './helpers.js';

test('a new goal reads as unbacked until it is linked to a budget line through the form', async ({ page }) => {
  await startWithExample(page);
  const line = page.getByTestId('goals-line');
  await expect(line).toHaveAttribute('data-count', '2');
  // the example household's goals are backed: a retirement date and the leisure line
  await expect(line.getByTestId('goal-backing').first()).toHaveAttribute('data-status', 'backed');
  await expect(line.getByTestId('goal-backing').first()).toHaveText('backed by Person 1 +1 more');

  await line.locator('[data-action="open-goals"]').click();
  const list = page.getByTestId('entity-list-goals');
  await expect(list).toBeVisible();
  await list.locator('[data-action="add"]').click();
  const item = list.locator('li[data-index="2"]');
  await item.locator('[data-field="statement"] input').fill('A sailing course in the first year');
  await item.locator('[data-field="statement"] input').press('Enter');

  await expect(line).toHaveAttribute('data-count', '3');
  const added = line.getByTestId('goal-backing').nth(2);
  await expect(added).toHaveAttribute('data-status', 'unbacked');
  await expect(added).toHaveText('nothing in the plan yet');

  await item.locator('[data-action="add-backing"]').selectOption('budget:leisure');
  await expect(item.locator('.backing-links li')).toHaveCount(1);
  await expect(item.locator('.backing-links li')).toContainText('Leisure, $800 a month');
  await expect(added).toHaveAttribute('data-status', 'backed');
  await expect(added).toHaveText('backed by Leisure');
});
