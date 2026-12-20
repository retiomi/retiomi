// Decision 73, criterion 37: the reports. The example household's reports open from the plan panel; the money flow
// shows a year and the whole plan, follows the year slider and a click on the yearly bars; the spending rings zoom
// into a group and back; the year-by-year table switches dollar basis and downloads as CSV; printing shows the
// reports alone. REPORT_SHOTS=<dir> saves screenshots of each report for a human look.
import { expect, test } from '@playwright/test';
import { selectTopic, tryWithExample } from './helpers.js';

const SHOTS = process.env.REPORT_SHOTS;

test('reports: flow, rings, yearly bars, net worth, taxes and the table', async ({ page }) => {
  await tryWithExample(page);
  await selectTopic(page, 'reports');
  const reports = page.getByTestId('reports');
  await expect(reports).toBeVisible({ timeout: 30_000 });

  // The money flow: both columns and the hub, with labelled parts.
  const sankey = page.getByTestId('sankey');
  await expect(sankey.locator('[data-node="__hub"]')).toHaveCount(1);
  await expect(sankey.locator('[data-flow]').first()).toBeVisible();
  const firstYear = await page.getByTestId('year-slider').inputValue();

  // The slider moves the flow to another year; the heading follows.
  await page.getByTestId('year-slider').fill(String(Number(firstYear) + 10));
  await expect(page.locator('#report-flow-title')).toContainText(String(Number(firstYear) + 10));

  // Whole plan.
  await page.locator('[data-action="scope-lifetime"]').click();
  await expect(page.locator('#report-flow-title')).toContainText('over the whole plan');
  await expect(page.getByTestId('year-slider')).toBeDisabled();
  if (SHOTS) await page.getByTestId('report-flow').screenshot({ path: `${SHOTS}/flow-lifetime.png` });

  // The rings zoom into the largest group and back out.
  const sun = page.getByTestId('sunburst');
  await expect(sun).toHaveAttribute('data-focus', 'root');
  const firstGroup = sun.locator('[data-testid="sunburst-key"] button:not([disabled])').first();
  const group = await firstGroup.getAttribute('data-key');
  await firstGroup.click();
  await expect(sun).toHaveAttribute('data-focus', group!);
  if (SHOTS) await page.getByTestId('report-spending').screenshot({ path: `${SHOTS}/rings-zoomed.png` });
  await sun.locator('[data-action="zoom-out"]').click();
  await expect(sun).toHaveAttribute('data-focus', 'root');
  if (SHOTS) await page.getByTestId('report-spending').screenshot({ path: `${SHOTS}/rings.png` });

  // A click on the yearly bars chooses that year for the flow.
  const bars = page.getByTestId('cashflow-bars').locator('svg[role="img"]');
  await bars.scrollIntoViewIfNeeded();
  const box = (await bars.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4);
  await expect(page.getByTestId('chart-tip')).toBeVisible();
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4);
  await expect(page.locator('#report-flow-title')).not.toContainText('over the whole plan');
  await expect(page.getByTestId('cashflow-bars').locator('[data-role="selected-year"]')).toHaveCount(1);
  if (SHOTS) {
    await page.getByTestId('report-flow').screenshot({ path: `${SHOTS}/flow-year.png` });
    await page.getByTestId('report-cashflow').screenshot({ path: `${SHOTS}/cashflow.png` });
    await page.getByTestId('report-networth').screenshot({ path: `${SHOTS}/networth.png` });
    await page.getByTestId('report-taxes').screenshot({ path: `${SHOTS}/taxes.png` });
  }

  // Net worth bands and the taxes chart are drawn.
  await expect(page.getByTestId('networth-area').locator('[data-series="taxDeferred"], [data-series="taxable"]').first()).toBeVisible();
  await expect(page.getByTestId('taxes-bars').locator('rect[data-series]').first()).toBeVisible();

  // The table: one row per year, switches to future dollars, downloads as CSV.
  const table = page.getByTestId('year-table');
  const rows = await table.locator('tbody tr').count();
  expect(rows).toBeGreaterThan(20);
  const todayCell = await table.locator('tbody tr').last().locator('td').last().innerText();
  await page.locator('[data-action="basis-future"]').click();
  await expect(table).toHaveAttribute('data-basis', 'future');
  expect(await table.locator('tbody tr').last().locator('td').last().innerText()).not.toBe(todayCell);
  const download = page.waitForEvent('download');
  await page.locator('[data-action="download-csv"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/year-by-year\.csv$/);
  const text = await (await file.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  expect(text.split('\r\n').filter(Boolean)).toHaveLength(rows + 1);
  if (SHOTS) await page.getByTestId('report-table').screenshot({ path: `${SHOTS}/table.png` });
});

test('reports: printing shows the reports alone', async ({ page }) => {
  await tryWithExample(page);
  await selectTopic(page, 'reports');
  await expect(page.getByTestId('reports')).toBeVisible({ timeout: 30_000 });
  // The browser's dialog never opens in a test, and making the PDF below fires "afterprint", which ends printing
  // mode; hold that event back so the PDF shows what the dialog would.
  await page.evaluate(() => {
    window.print = () => {};
    window.addEventListener('afterprint', (e) => e.stopImmediatePropagation(), true);
  });
  await page.locator('[data-action="print-reports"]').click();
  await expect(page.locator('html')).toHaveClass(/print-reports/);
  await page.emulateMedia({ media: 'print' });
  await expect(page.getByTestId('reports-print')).toBeVisible();
  await expect(page.getByTestId('reports')).toBeHidden();
  await expect(page.getByTestId('conversation-panel')).toBeHidden();
  // The printed file holds every report, the year-by-year table's last year included, over several pages.
  const pdf = await page.pdf({ format: 'Letter' });
  const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  expect(pages).toBeGreaterThan(2);
  if (SHOTS) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(`${SHOTS}/reports.pdf`, pdf);
  }
});

// Decision 81, criterion 45: the 4% rule as a dashed reference line on the money in and out and net worth charts,
// from the first retirement year, named in the legend and the table, and hidden by its toggle.
test('reports: the 4% rule as a reference line, and its toggle', async ({ page }) => {
  await tryWithExample(page);
  await selectTopic(page, 'reports');
  await expect(page.getByTestId('reports')).toBeVisible({ timeout: 30_000 });
  const bars = page.getByTestId('cashflow-bars');
  const area = page.getByTestId('networth-area');
  await expect(bars.locator('path[data-series="reference"]')).toHaveCount(1);
  await expect(area.locator('path[data-series="reference"]')).toHaveCount(1);
  await expect(bars.locator('[data-role="legend"]')).toContainText('In, on the 4% rule');
  await expect(area.locator('[data-role="legend"]')).toContainText('Net worth, on the 4% rule');
  await expect(page.getByTestId('report-cashflow').locator('[data-role="summary"]')).toContainText(/The rule draws \$[\d.]+[kM]? a year from \d{4}/);
  await expect(page.getByTestId('report-networth').locator('[data-role="summary"]')).not.toContainText(/recommend|should/i);
  await expect(page.getByTestId('networth-area-table').locator('th', { hasText: 'Net worth, on the 4% rule' })).toHaveCount(1);
  if (SHOTS) {
    await page.getByTestId('report-cashflow').screenshot({ path: `${SHOTS}/rule-cashflow.png` });
    await page.getByTestId('report-networth').screenshot({ path: `${SHOTS}/rule-networth.png` });
  }
  await page.locator('[data-action="toggle-rule"]').uncheck();
  await expect(bars.locator('path[data-series="reference"]')).toHaveCount(0);
  await expect(area.locator('path[data-series="reference"]')).toHaveCount(0);
});

test('reports are their own bundle: a bundle the server no longer has shows a reload, not a blank section', async ({ page }) => {
  // A tab left open across a release asks for the old bundle name, which the new deployment does not serve.
  await page.route(/\/assets\/Reports-[^/]+\.js$/, (route) => route.fulfill({ status: 404, body: 'gone' }));
  await tryWithExample(page);
  await selectTopic(page, 'reports');
  const gone = page.getByTestId('reports-unavailable');
  await expect(gone).toBeVisible({ timeout: 30_000 });
  await expect(gone).toContainText('Reload');
  await expect(page.getByTestId('reports')).toHaveCount(0);
});
