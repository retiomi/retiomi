// Two panels: the conversation on the left, the plan on the right as sections with totals; the chat width persists;
// layouts A and B differ only in where the overview sits; under 840px Chat and Plan tabs along the bottom.
// The try-mode warning lives in the header's save status, not in a banner over the panels.
import { expect, test } from '@playwright/test';
import {
  openSubsection,
  reloadAndOpen,
  selectTopic,
  startWithExample,
  topicButton,
  tryWithExample,
} from './helpers.js';

test('try mode: the warning sits in the one-row header and opens Settings with Export, and no panel is pushed under the footer', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await tryWithExample(page);
  const warning = page.getByTestId('ephemeral-banner');
  await expect(warning).toBeVisible();
  await expect(warning).toContainText('Not saved');
  await expect(warning.locator('[data-action="export"]')).toHaveCount(0);
  const header = (await page.locator('.app-header').boundingBox())!;
  const box = (await warning.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(header.y);
  expect(box.y + box.height).toBeLessThanOrEqual(header.y + header.height);
  const footerTop = (await page.getByTestId('footer').boundingBox())!.y;
  for (const id of ['panel-conversation', 'panel-preview']) {
    const box = (await page.getByTestId(id).boundingBox())!;
    expect(box.y + box.height, `${id} bottom`).toBeLessThanOrEqual(footerTop + 1);
  }
  await warning.locator('[data-action="save-details"]').click();
  const menu = page.getByRole('menu', { name: 'Settings' });
  await expect(menu.getByTestId('menu-backup-warning')).toContainText('Nothing is being saved');
  await expect(menu.locator('[data-action="export"]')).toBeVisible();
});

test('one Settings menu holds the data, the PDF, the theme, the layout and the assistant settings', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await startWithExample(page);
  const header = page.locator('.app-header');
  // nothing else in the header: no layout switch, no theme select, no export
  await expect(header.getByTestId('layout-switch')).toHaveCount(0);
  await expect(header.getByTestId('theme-toggle')).toHaveCount(0);
  await expect(header.locator('[data-action="export"]')).toHaveCount(0);
  await page.locator('[data-action="settings-menu"]').click();
  const menu = page.getByRole('menu', { name: 'Settings' });
  await expect(menu.locator('.menu-title')).toHaveText(['Your data', 'Display', 'Assistant']);
  await expect(menu.locator('[data-action="export"]')).toHaveCount(1);
  await expect(menu.locator('[data-action="print-reports-menu"]')).toHaveText('Save the reports as PDF');
  await expect(menu.getByText('Theme', { exact: true })).toBeVisible();
  await expect(menu.getByTestId('layout-switch')).toBeVisible();
  await menu.locator('[data-action="assistant-settings"]').click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('conversation-panel').getByTestId('assistant-settings')).toBeVisible();
  // the PDF from the menu prints the reports alone
  await page.evaluate(() => {
    window.print = () => {};
  });
  await page.locator('[data-action="settings-menu"]').click();
  await page.locator('[data-action="print-reports-menu"]').click();
  await expect(page.locator('html')).toHaveClass(/print-reports/);
  await expect(page.getByTestId('reports-print').getByTestId('print-report-flow')).toHaveCount(1);
});

test('desktop: two panels, section totals with drill-down, chat scoping, the chat width persists', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await startWithExample(page);
  const shell = page.getByTestId('shell');
  await expect(shell).toHaveAttribute('data-mode', 'two');
  await expect(page.getByTestId('panel-topics')).toHaveCount(0);
  // every plan section has a header row with its figure; Assets carries the account total
  const assets = topicButton(page, 'accounts');
  await expect(assets.locator('.section-label')).toHaveText('Assets');
  await expect(assets.locator('[data-role="figure"]')).toHaveText('$4.25M');
  await expect(topicButton(page, 'expenses').locator('[data-role="figure"]')).toHaveText('$5,120 a month');
  // drill down: Assets, then Retirement, then Roth lists the Roth account with Change and Remove
  await selectTopic(page, 'accounts');
  await expect(page.getByTestId('conversation-panel')).toHaveAttribute('data-topic', 'accounts');
  await openSubsection(page, 'accounts-retirement');
  await expect(
    page.locator('[data-subsection="accounts-retirement"] > .sub-head [data-role="figure"]'),
  ).toHaveText('$1.7M');
  await openSubsection(page, 'accounts-taxFree');
  const roth = page.getByTestId('list-accounts-taxFree');
  await expect(roth.locator('li[data-index="3"] [data-role="summary"]')).toContainText('$200,000');
  await expect(roth.locator('[data-action="add"]')).toHaveText('Add another Roth account');
  // adding from the Roth subsection makes a Roth account, and the header totals follow an edit
  const item = roth.locator('li[data-index="3"]');
  await item.locator('[data-action="open"]').click();
  await item.locator('[data-field="balance"] input').fill('300000');
  await item.locator('[data-field="balance"] input').press('Enter');
  await expect(assets.locator('[data-role="figure"]')).toHaveText('$4.35M');
  // the chat width drags and survives a reload
  const handle = page.locator('[data-handle="middle"]');
  const before = (await page.getByTestId('panel-conversation').boundingBox())!.width;
  const h = (await handle.boundingBox())!;
  await page.mouse.move(h.x + 3, h.y + 200);
  await page.mouse.down();
  await page.mouse.move(h.x + 103, h.y + 200, { steps: 5 });
  await page.mouse.up();
  const after = (await page.getByTestId('panel-conversation').boundingBox())!.width;
  expect(after).toBeGreaterThan(before + 60);
  await reloadAndOpen(page);
  expect(Math.abs((await page.getByTestId('panel-conversation').boundingBox())!.width - after)).toBeLessThan(
    4,
  );
});

test('layouts A and B: the overview sits on top in A and stays pinned in B; the ring opens a section', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await startWithExample(page);
  const panel = page.getByTestId('preview');
  await expect(panel).toHaveAttribute('data-variant', 'a');
  await expect(page.getByTestId('completion-ring')).toBeVisible();
  await expect(page.getByTestId('projection-bars')).toBeVisible();
  await expect(page.getByTestId('headline-chance')).toBeVisible();
  // a ring part opens its section
  await page.locator('[data-testid="completion-ring"] [data-section="expenses"] .ring-hit').click();
  await expect(topicButton(page, 'expenses')).toHaveAttribute('aria-expanded', 'true');

  await page.locator('[data-action="settings-menu"]').click();
  await page.getByTestId('layout-switch').selectOption('b');
  await page.keyboard.press('Escape');
  await expect(panel).toHaveAttribute('data-variant', 'b');
  const pinned = page.getByTestId('plan-pinned');
  await expect(pinned.getByTestId('key-chance')).toHaveText(/\d+ in 100/);
  await expect(pinned.getByTestId('projection-bars')).toBeVisible();
  // scrolling the plan keeps the overview in view
  await page.getByTestId('panel-preview').evaluate((el) => el.scrollTo(0, 2000));
  const top = (await page.getByTestId('panel-preview').boundingBox())!.y;
  const box = (await pinned.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(top);
  expect(box.y).toBeLessThan(top + 120);
  // the choice is kept per browser, and ?layout=a picks A again
  await page.reload();
  await page.locator('[data-action="open"]').click();
  await page.locator('#unlock-pass').fill('correct horse battery staple');
  await page.locator('[data-action="unlock"]').click();
  await expect(page.getByTestId('preview')).toHaveAttribute('data-variant', 'b');
  await page.goto('/?layout=a');
  await page.locator('[data-action="open"]').click();
  await page.locator('#unlock-pass').fill('correct horse battery staple');
  await page.locator('[data-action="unlock"]').click();
  await expect(page.getByTestId('preview')).toHaveAttribute('data-variant', 'a');
});

test('under 840px: a Chat | Plan toggle along the bottom, the layout switch hidden', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startWithExample(page);
  await expect(page.getByTestId('shell')).toHaveAttribute('data-mode', 'tabs');
  for (const name of ['Chat', 'Plan']) {
    const tab = page.getByRole('tab', { name });
    await expect(tab).toBeVisible();
    expect((await tab.boundingBox())!.height).toBeGreaterThanOrEqual(48);
  }
  await expect(page.getByRole('tab')).toHaveCount(2);
  await expect(page.getByTestId('layout-switch')).toBeHidden();
  await expect(page.getByTestId('panel-preview')).toBeVisible();
  await page.getByRole('tab', { name: 'Chat' }).click();
  await expect(page.getByTestId('panel-conversation')).toBeVisible();
  await expect(page.getByTestId('panel-preview')).toBeHidden();
  await expect(page.getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true');
  // the toggle's other side goes back: tapping Plan closes the chat
  await page.getByRole('tab', { name: 'Plan' }).click();
  await expect(page.getByTestId('panel-preview')).toBeVisible();
  await expect(page.getByTestId('panel-conversation')).toBeHidden();
  // nothing scrolls sideways
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
