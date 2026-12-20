// Statement files (Decision 93, criterion 57) at phone width and by keyboard alone: the button opens the sheet, a CSV
// and an OFX file of the same card are read on this device with no request to the statement route or the assistant,
// the cards land in the tray, accepting one writes the budget line and a reload keeps it. The file control is filled
// by the test (a browser's own file picker is not a page element); every other step is a key press.
import { expect, test, type Page, type Route } from '@playwright/test';
import { reloadAndOpen, selectTopic, startWithExample } from './helpers.js';

test.use({ viewport: { width: 390, height: 844 } });

const day = (m: number, d: number) => `2026-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const MONTHS = Array.from({ length: 12 }, (_, i) => i + 1);
const CSV = ['Date,Description,Amount', ...MONTHS.map((m) => `${day(m, 3)},CORNER GROCER,-60.00`)].join('\n');
const OFX = [
  'OFXHEADER:100',
  '<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><CCACCTFROM><ACCTID>4242</CCACCTFROM><BANKTRANLIST>',
  ...MONTHS.map((m) => `<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>${day(m, 3).replace(/-/g, '')}<TRNAMT>-60.00<FITID>t${m}<NAME>CORNER GROCER</STMTTRN>`),
  '</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>',
].join('\n');

/** An assistant-enabled deployment whose statement and assistant routes record every request and refuse them. */
async function recording(page: Page): Promise<string[]> {
  const requests: string[] = [];
  const models = { small: 'small-model', strong: 'strong-model' };
  await page.route('**/api/config', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ provider: 'anthropic', assistantAvailable: true, allowances: { daily: 40, monthly: 400 }, themeAvailable: false, providersPassing: ['anthropic'], models, providerModels: { anthropic: models }, version: 'e2e' }),
    }),
  );
  for (const path of ['assistant', 'statement'])
    await page.route(`**/api/${path}`, (route: Route) => {
      requests.push(path);
      return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'provider', providerStatus: 599 }) });
    });
  return requests;
}

/** On a phone the conversation is one of two tabs; it is reached and the sheet opened with keys alone. */
async function openSheet(page: Page) {
  await page.getByRole('tab', { name: 'Chat' }).focus();
  await page.keyboard.press('Enter');
  const panel = page.getByTestId('conversation-panel');
  await panel.locator('[data-action="add-statement-files"]').last().focus();
  await page.keyboard.press('Enter');
  return panel;
}

const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test('at 390 px and by keyboard: two files of one card become one card, accepted and kept after a reload', async ({ page }) => {
  const requests = await recording(page);
  await startWithExample(page);
  const panel = await openSheet(page);
  const sheet = page.getByRole('dialog', { name: /statement files/i });
  await expect(sheet).toBeVisible();
  // focus starts on the file control, and the sheet says where files go before any is chosen
  await expect(sheet.getByTestId('statement-input')).toBeFocused();
  await expect(sheet.getByTestId('statement-disclosure')).toContainText('CSV and OFX files are read on this device');
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await sheet.getByTestId('statement-input').setInputFiles([
    { name: 'card.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) },
    { name: 'card.ofx', mimeType: 'application/x-ofx', buffer: Buffer.from(OFX) },
  ]);
  await expect(sheet.getByTestId('statement-file-list').locator('li')).toHaveCount(2);

  const tabTo = async (action: string) => {
    for (let i = 0; i < 40; i++) {
      if (await page.evaluate((a) => document.activeElement?.getAttribute('data-action') === a, action)) return;
      await page.keyboard.press('Tab');
    }
    throw new Error(`Tab never reached ${action}`);
  };
  await tabTo('statement-read');
  await page.keyboard.press('Enter');
  await expect(sheet.getByTestId('statement-review')).toBeVisible();
  await expect(sheet.getByTestId('statement-judgement')).toContainText('card.csv and card.ofx');
  await expect(sheet.getByTestId('statement-line')).toHaveCount(1);
  await expect(sheet.getByTestId('statement-line')).toContainText('about $60 a month from 12 rows');
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await tabTo('statement-propose');
  await page.keyboard.press('Enter');
  await expect(sheet).toHaveCount(0);
  const cards = panel.getByTestId('pending-cards').getByTestId('fact-card');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('Corner Grocer');
  // the reply holds counts and no row
  const reply = panel.locator('[data-testid="message"][data-source="rules"]').last();
  await expect(reply).toContainText('2 statement files');
  await expect(reply).not.toContainText(/GROCER/i);

  await cards.first().locator('[data-action="accept"]').focus();
  await page.keyboard.press('Enter');
  await expect(cards).toHaveCount(0);
  expect(requests).toEqual([]);
  expect(await sideways(page)).toBeLessThanOrEqual(0);

  await reloadAndOpen(page);
  await selectTopic(page, 'expenses');
  // the example's $1,400 of groceries a month plus the accepted $60 line
  await expect(page.getByTestId('plan-sections')).toContainText('Groceries$1,460 a month');
});

test('Escape closes the sheet and nothing is proposed', async ({ page }) => {
  await recording(page);
  await startWithExample(page);
  const panel = await openSheet(page);
  const sheet = page.getByRole('dialog', { name: /statement files/i });
  await sheet.getByTestId('statement-input').setInputFiles([{ name: 'card.csv', mimeType: 'text/csv', buffer: Buffer.from(CSV) }]);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(panel.getByTestId('pending-cards').getByTestId('fact-card')).toHaveCount(0);
});
