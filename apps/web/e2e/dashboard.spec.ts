// Criteria 20 (re-run within 2 s, ribbon), 22 and 22a (dollar mode, no toggle, dual headline), 23b (worker timing),
// 26 (sanity line), 28 (chance-of-success breakdown), 6b (cliff on the healthcare panel); docs/design.md 4.1-4.15
// (headline row, chart labels) and the coverage map.
import { expect, test } from '@playwright/test';
import { openSubsection, selectTopic, startWithExample } from './helpers.js';

test('criterion 20: committing a form edit updates the dashboard within 2 s; the ribbon shows the location per month', async ({
  page,
}) => {
  await startWithExample(page);
  // the card shows a rounded figure ($16.6M); the whole-dollar value is on data-value
  const netWorth = page.getByTestId('headline-net-worth').locator('[data-role="primary"]');
  const before = Number(await netWorth.getAttribute('data-value'));

  await selectTopic(page, 'accounts');
  await openSubsection(page, 'accounts-taxable');
  const list = page.getByTestId('list-accounts-taxable');
  const first = list.locator('li[data-index="0"]');
  await first.locator('[data-action="open"]').click();
  const balance = first.locator('[data-field="balance"] input');
  await expect(balance).toHaveValue('2,400,000');
  const t0 = Date.now();
  await balance.fill('3400000');
  await balance.press('Enter');
  // the headline on this topic re-renders from the new run
  // The criterion names a mid-range laptop (about 400 ms here); a shared CI runner is not that machine, so CI only
  // guards against an order-of-magnitude regression while the 2 s bound holds locally.
  const bound = process.env.CI ? 10_000 : 2_000;
  await expect(netWorth).not.toHaveAttribute('data-value', String(before), { timeout: bound });
  const after = Number(await netWorth.getAttribute('data-value'));
  const elapsed = Date.now() - t0;
  console.log(`criterion 20: dashboard updated ${elapsed} ms after the commit`);
  expect(elapsed).toBeLessThan(bound);
  expect(after).toBeGreaterThan(before);
  await expect(page.getByTestId('panel-net-worth')).toBeVisible();

  // ribbon: the fixture lives in Fremont every month; a pattern with a San Jose segment recolours months 1 to 3
  await selectTopic(page, 'live-travel');
  const ribbonTable = page.getByTestId('ribbon-table');
  await expect(ribbonTable.locator('tbody tr').first().locator('td')).toHaveCount(12);
  const firstRowCells = await ribbonTable.locator('tbody tr').first().locator('td').allInnerTexts();
  expect(new Set(firstRowCells)).toEqual(new Set(['Fremont, California']));

  const patterns = page.getByTestId('entity-list-patterns');
  await patterns.locator('[data-action="add"]').click();
  const pattern = patterns.locator('li[data-index="0"]');
  await expect(pattern.locator('[data-testid="nested-segments"]')).toBeVisible();
  await pattern.locator('[data-action="add-nested"]').click();
  const row2030 = page
    .getByTestId('ribbon-table')
    .locator('tbody tr')
    .filter({ has: page.locator('th', { hasText: '2030' }) });
  await expect(row2030.locator('td').nth(0)).toHaveText('San Jose, California', {
    timeout: process.env.CI ? 30_000 : 5_000,
  });
  await expect(row2030.locator('td').nth(2)).toHaveText('San Jose, California');
  await expect(row2030.locator('td').nth(3)).toHaveText('Fremont, California');
  const row2029 = page
    .getByTestId('ribbon-table')
    .locator('tbody tr')
    .filter({ has: page.locator('th', { hasText: '2029' }) });
  await expect(row2029.locator('td').nth(0)).toHaveText('Fremont, California');
  const ribbon = page.getByTestId('panel-ribbon').locator('svg g[data-year="2030"] rect');
  await expect(ribbon.first()).toHaveAttribute('data-location', 'us/ca/san-jose');
  await expect(ribbon.first()).toHaveAttribute('data-months', '3');
});

test('criteria 22 and 22a: every axis names the mode, cards show both figures with the primary larger, no toggle exists', async ({
  page,
}) => {
  await startWithExample(page);
  await expect(page.getByTestId('headline-chance').locator('[data-role="primary"]')).toBeVisible({
    timeout: 30_000,
  });
  await selectTopic(page, 'summary');

  // every chart axis label names the dollar mode
  const axes = page.locator('.chart .axis-label');
  expect(await axes.count()).toBeGreaterThanOrEqual(3);
  for (const text of await axes.allTextContents()) expect(text).toMatch(/dollars/i);
  // every line chart names both series at the line ends (docs/design.md 4.10) and has no legend
  for (const chart of await page.locator('[data-testid="line-chart"]').all()) {
    await expect(chart.locator('[data-label="today"]')).toHaveText("Today's dollars");
    await expect(chart.locator('[data-label="future"]')).toHaveText('Future dollars');
    await expect(chart.locator('.legend')).toHaveCount(0);
  }
  // every chart is introduced by one sentence and its table is one click away (4.15)
  for (const id of ['panel-net-worth', 'panel-income-expenses', 'panel-expenses']) {
    await expect(page.getByTestId(id).locator('[data-role="summary"]')).toHaveText(/\.$/);
    await expect(page.getByTestId(id).locator('[data-action="show-table"]')).toBeVisible();
  }
  // no chart text below 14 px on screen
  const sizes = await page
    .locator('.chart svg text')
    .evaluateAll((els) => els.map((e) => parseFloat(getComputedStyle(e).fontSize)));
  expect(Math.min(...sizes)).toBeGreaterThanOrEqual(14);
  // every hidden chart table has a header that names the mode
  for (const header of await page.locator('[data-testid="chart-table"] thead').allInnerTexts())
    expect(header).toMatch(/dollars/i);

  // dual headline: primary present, rounded, and larger than the secondary; today's equals future / deflator.
  // The band, return, inflation and deflator are stated once under the row (docs/design.md 4.1), not on every card.
  for (const id of ['net-worth', 'taxes', 'healthcare']) {
    const card = page.getByTestId(`headline-${id}`);
    const primary = card.locator('[data-role="primary"]');
    const secondary = card.locator('[data-role="secondary"]');
    await expect(primary).toBeVisible();
    await expect(primary).toHaveText(/^\$[\d.]+[kMB]?$/);
    await expect(secondary).toContainText(/in (\d{4}|future) dollars/);
    await expect(card.locator('[data-role="comparison"]')).toBeVisible();
    const sizes = await Promise.all(
      [primary, secondary].map((l) => l.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))),
    );
    expect(sizes[0]!).toBeGreaterThan(sizes[1]!);
    expect(sizes[0]!).toBeGreaterThanOrEqual(32);
  }
  const assumption = page.getByTestId('headline-assumption');
  await expect(assumption).toContainText(
    /band: .*return before inflation, .*inflation\. Future dollars are deflated at [\d.]+% a year/,
  );
  // lifetime spending moved from the row into the spending panel, where its chart is
  await expect(page.getByTestId('lifetime-spending')).toContainText(/Lifetime spending is \$/);
  const nw = page.getByTestId('headline-net-worth');
  const today = Number(await nw.locator('[data-role="primary"]').getAttribute('data-value'));
  const future = Number(await nw.locator('[data-role="secondary"]').getAttribute('data-value'));
  const secondaryText = await nw.locator('[data-role="secondary"]').innerText();
  const deflatorPct = Number(/deflated at ([\d.]+)%/.exec(await assumption.innerText())![1]);
  const year = Number(/in (\d{4}) dollars/.exec(secondaryText)![1]);
  const startYear = new Date().getFullYear();
  const deflator = Math.pow(1 + deflatorPct / 100, year - startYear);
  expect(Math.abs(today - future / deflator) / today).toBeLessThan(0.01);

  // no today/future toggle anywhere
  expect(await page.locator('[role="switch"]').count()).toBe(0);
  for (const select of await page.locator('select').all()) {
    const options = (await select.locator('option').allInnerTexts()).join(' | ').toLowerCase();
    expect(options.includes("today's dollars") && options.includes('future dollars')).toBe(false);
  }
  for (const text of await page.locator('button').allInnerTexts())
    expect(text.trim()).not.toMatch(/^(today'?s?|future|nominal|real) dollars$/i);
  expect(await page.locator('[data-dollar-toggle], [data-testid*="dollar-toggle"]').count()).toBe(0);

  // criterion 26: the sanity line
  await expect(page.getByTestId('sanity-line')).toContainText(
    /Real return [\d.]+% \([\d.]+% nominal less [\d.]+% inflation\)\. Real doubling time .*Horizon \d+ years/,
  );
});

test('criteria 23b and 28: the worker completes the projection and 1,000 paths within 3 s; the chance card shows its failing paths', async ({
  page,
}) => {
  await startWithExample(page);
  const chance = page.getByTestId('headline-chance');
  await expect(chance.locator('[data-role="primary"]')).toBeVisible({ timeout: 30_000 });
  const runMs = Number(await page.getByTestId('overview').getAttribute('data-run-ms'));
  const mcMs = Number(await chance.getAttribute('data-mc-ms'));
  expect(await chance.getAttribute('data-mc-cached')).toBe('false');
  expect(runMs).toBeGreaterThanOrEqual(0);
  expect(mcMs).toBeGreaterThan(0);
  // Criterion 23b names a mid-range laptop (about 1.2 s here); CI only guards against an order-of-magnitude regression.
  expect(runMs + mcMs).toBeLessThan(process.env.CI ? 20_000 : 3_000);

  // a percent and a natural frequency (docs/design.md 4.5); the downside in words, never a percentile (4.8)
  const pct = Number(await chance.locator('[data-role="primary"]').getAttribute('data-value'));
  await expect(chance.locator('[data-role="primary"]')).toHaveText(`${pct.toFixed(0)}%`);
  await expect(chance.locator('[data-role="frequency"]')).toHaveText(/^in \d{1,3} of 100 simulated futures$/);
  await expect(chance).toHaveAttribute('data-paths', '1000');
  await expect(chance).toHaveAttribute('data-band', 'expected');
  await expect(page.getByTestId('headline-assumption')).toContainText('Expected band');
  const count = Number(await chance.getAttribute('data-failing'));
  expect(Math.abs(count - 1000 * (1 - pct / 100))).toBeLessThanOrEqual(5);
  if (count > 0)
    await expect(chance.getByTestId('failing-paths')).toHaveText(
      /^In the \d+ of 100 that fall short, savings run out around \d{4}/,
    );
  else
    await expect(chance.getByTestId('ending-band')).toHaveText(
      /^Even in a bad market \(the worst 10 of 100\), about \$[\d.]+[kMB]? is left at the end\.$/,
    );
  expect(await chance.innerText()).not.toMatch(/percentile|seeded|Monte Carlo|paths/i);
  // chance comes first in the row
  await expect(page.getByTestId('headline-cards').locator('.headline').first()).toHaveAttribute(
    'data-testid',
    'headline-chance',
  );
});

test('the coverage map shows what the plan knows per topic, in words, and opens a fact where it is filled', async ({
  page,
}) => {
  await startWithExample(page);
  await selectTopic(page, 'coverage');
  const map = page.getByTestId('coverage');
  await expect(map).toBeVisible();
  const total = map.getByTestId('coverage-total');
  const given = Number(await total.getAttribute('data-given'));
  const assumed = Number(await total.getAttribute('data-assumed'));
  const missing = Number(await total.getAttribute('data-missing'));
  await expect(total).toHaveText(new RegExp(`^${given + assumed + missing} facts: ${given} from you`));
  if (missing === 0) await expect(map.getByTestId('coverage-missing')).toHaveText(/^Nothing is missing\./);
  // one row per topic, each with its counts in words beside the bar (never colour alone)
  const rows = map.locator('[data-topic-row]');
  expect(await rows.count()).toBeGreaterThanOrEqual(10);
  for (const counts of await rows.locator('[data-role="counts"]').allInnerTexts())
    expect(counts).toMatch(/from you|assumed|missing/);
  for (const h of await rows
    .locator('button.cov-row')
    .evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height)))
    expect(h).toBeGreaterThanOrEqual(44);
  // region facts (issue 3) switch property tax on in California, but the Fremont example gives its purchase price and
  // date, so the estimate stands (issue 109): assumed, with the engine's figure, rate and source under it
  await map.locator('[data-topic-row="home"] button.cov-row').click();
  const tax = map.locator('[data-fact="home:tax"]');
  await expect(tax).toHaveAttribute('data-state', 'assumed');
  await expect(tax).toContainText('Estimated from the local tax rule');
  await expect(tax).toContainText(/About \$[\d,]+ in \d{4}: 1\.22% of the assessed value, capped since purchase\. Rate: .+, from the Fremont, California pack\./);
  // the travel topic is all defaults in the example: open it, read the fallback, open the fact in its form
  const travel = map.locator('[data-topic-row="live-travel"]');
  await expect(travel.locator('[data-role="counts"]')).toHaveText('2 assumed');
  await travel.locator('button.cov-row').click();
  const fact = travel.locator('[data-fact="live-travel:year"]');
  await expect(fact).toContainText('At home all year, no trips');
  await expect(fact.locator('[data-action="tell-assistant"]')).toBeVisible();
  await fact.locator('[data-action="open-fact"]').click();
  await expect(page.getByTestId('preview')).toHaveAttribute('data-topic', 'live-travel');
  // that topic's own dashboard carries the compact strip with the same facts
  await expect(page.getByTestId('topic-coverage')).toContainText('At home all year, no trips');
});

test('criterion 6b UI: the healthcare panel shows the cliff distance for each pre-65 year', async ({
  page,
}) => {
  await startWithExample(page);
  await selectTopic(page, 'healthcare');
  const table = page.getByTestId('cliff-table');
  await expect(table).toBeVisible();
  const rows = table.locator('tbody tr');
  expect(await rows.count()).toBeGreaterThan(10);
  await expect(rows.first()).toHaveAttribute('data-year', String(new Date().getFullYear()));
  for (const d of await table.locator('[data-role="cliff-distance"]').allInnerTexts())
    expect(d).toMatch(/^[+-]\$[\d,]+$/);
});

test('why this number opens the attribution waterfall with the per-year table', async ({ page }) => {
  await startWithExample(page);
  await page.getByTestId('why-net-worth').click();
  const why = page.getByTestId('why-panel');
  await expect(why).toBeVisible();
  await expect(why.getByTestId('waterfall-table')).toContainText('Deflation to today');
  expect(await why.getByTestId('attribution-table').locator('tbody tr').count()).toBeGreaterThan(30);
  await why.getByRole('button', { name: 'Close' }).click();
  await expect(why).toHaveCount(0);
});

test('a new empty plan says what the projection needs and shows what is missing, never an engine error', async ({
  page,
}) => {
  await page.goto('/');
  await page.locator('[data-action="try"]').click();
  const empty = page.getByTestId('dashboard-empty');
  await expect(empty).toBeVisible();
  await expect(empty).toContainText('Your projection appears here');
  await expect(page.getByTestId('dashboard-error')).toHaveCount(0);
  await expect(page.getByTestId('coverage-missing')).toBeVisible();
  await empty.locator('[data-action="add-first-person"]').click();
  await expect(page.getByTestId('preview')).toHaveAttribute('data-topic', 'household');
  // issue 200: the click adds a person and opens the form, its first field ready to type in
  const people = page.getByTestId('entity-list-people');
  await expect(people.locator('li')).toHaveCount(1);
  const field = people.locator('li input, li select, li textarea').first();
  await expect(field).toBeFocused();
  await expect(field).toBeInViewport();
});

test('issue 195: the Summary shows net worth over income and spending by year under the headline numbers, without a click', async ({ page }) => {
  await startWithExample(page);
  const panel = page.getByTestId('preview').getByTestId('panel-money-lasts');
  await expect(panel).toBeVisible();
  // it comes before the completion ring and the topic list, not inside "Charts and details"
  const order = await page.getByTestId('preview').evaluate((root) => {
    const at = (sel: string) => [...root.querySelectorAll('*')].indexOf(root.querySelector(sel)!);
    return { panel: at('[data-testid="panel-money-lasts"]'), ring: at('[data-testid="completion"]'), sections: at('[data-testid="plan-sections"]') };
  });
  expect(order.panel).toBeGreaterThanOrEqual(0);
  expect(order.panel).toBeLessThan(order.ring);
  expect(order.panel).toBeLessThan(order.sections);
  await expect(panel.locator('[data-role="summary"]')).toContainText(/income|spending/i);
  // a year's readout covers both plots
  await panel.locator('svg[role="img"]').focus();
  await page.keyboard.press('Home');
  const tip = panel.getByTestId('chart-tip');
  await expect(tip).toContainText('Income');
  await expect(tip).toContainText('Spending');
  await expect(tip).toContainText(/Shortfall|Surplus/);
  await expect(tip).toContainText('Net worth at year end');
});
