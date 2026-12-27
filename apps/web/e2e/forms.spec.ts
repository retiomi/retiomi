// The forms after the UX round: money boxes carry a "$" prefix and thousands separators, entity rows show a summary
// line that follows an edit, year-month fields are a month select and a year box, selects show names not ids, and
// the landing's example card drives the start and try choices.
import { expect, test } from '@playwright/test';
import { openSubsection, reloadAndOpen, selectTopic, startEmptyHousehold, startWithExample, tryWithExample } from './helpers.js';

test('every money field has a "$" prefix and formats while typing; the summary line follows the edit', async ({
  page,
}) => {
  await tryWithExample(page);
  await selectTopic(page, 'accounts');
  await openSubsection(page, 'accounts-taxable');
  const list = page.getByTestId('list-accounts-taxable');
  const first = list.locator('li[data-index="0"]');
  await expect(first.locator('[data-role="summary"]')).toHaveText('Brokerage · Taxable · $2,400,000 · Joint');
  await first.locator('[data-action="open"]').click();

  // every money box on the open form has a prefix of "$" and right-aligned digits
  const moneyFields = first.locator('[data-field].kind-money');
  expect(await moneyFields.count()).toBeGreaterThanOrEqual(2);
  for (const f of await moneyFields.all()) {
    await expect(f.locator('.control.money .prefix')).toHaveText('$');
    expect(await f.locator('.control.money input').evaluate((el) => getComputedStyle(el).textAlign)).toBe(
      'right',
    );
  }
  // percent boxes carry a "%" suffix
  for (const f of await first.locator('[data-field].kind-percent').all())
    await expect(f.locator('.control.percent .suffix')).toHaveText('%');

  // typing 1500000 shows 1,500,000 and the summary updates after the commit
  const balance = first.locator('[data-field="balance"] input');
  await balance.fill('');
  await balance.pressSequentially('1500000');
  await expect(balance).toHaveValue('1,500,000');
  await balance.press('Enter');
  await expect(first.locator('[data-role="summary"]')).toHaveText('Brokerage · Taxable · $1,500,000 · Joint');
  // pasting "$2,400,000" lands the same value as typing it
  await balance.fill('$2,400,000');
  await balance.press('Enter');
  await expect(first.locator('[data-role="summary"]')).toHaveText('Brokerage · Taxable · $2,400,000 · Joint');
  // rare fields (cost basis, the return key) wait under "More options", closed until asked for (design 3.20)
  const more = first.locator('details.advanced');
  await expect(more.locator('summary')).toHaveText('More options');
  expect(await more.getAttribute('open')).toBeNull();
  await more.locator('summary').click();
  // a minus never lands in a box whose schema forbids a negative; the digits stay
  const cost = first.locator('[data-field="taxable.costBasis"] input');
  await cost.fill('-5');
  await expect(cost).toHaveValue('5');
  await cost.press('Escape');

  // the owner select shows people and Joint by name, never an id
  const ownerOptions = await first.locator('[data-field="ownerId"] select option').allInnerTexts();
  expect(ownerOptions).toEqual(['Joint', 'Person 1', 'Person 2']);
  // the internal return key is behind Advanced and never shown as a raw name
  await expect(first.locator('[data-field="returnKey"]')).toHaveCount(1);
  expect(await first.innerText()).not.toMatch(/returnKey|Return profile key/);

  // no money box anywhere on the preview renders without its prefix
  for (const topic of ['home', 'income', 'expenses', 'healthcare', 'estate']) {
    await selectTopic(page, topic);
    const rows = page.locator('[data-testid^="entity-list-"] li[data-index="0"] [data-action="open"]');
    if ((await rows.count()) > 0) await rows.first().click();
    for (const f of await page.locator('[data-field].kind-money').all())
      await expect(f.locator('.control.money .prefix')).toHaveText('$');
    expect(await page.getByTestId('preview').innerText()).not.toMatch(
      /person-[12]|Decision \d|returnKey|taxDeferred|follows-me/,
    );
  }
});

test('year-month fields are a month select and a year box; location and jurisdiction selects show names', async ({
  page,
}) => {
  await tryWithExample(page);
  await selectTopic(page, 'household');
  const people = page.getByTestId('entity-list-people');
  await expect(people.locator('li[data-index="0"] [data-role="summary"]')).toHaveText(
    'Person 1 · born Mar 1969 · retires Jun 2029 · to age 95',
  );
  await people.locator('li[data-index="0"] [data-action="open"]').click();
  const birth = people.locator('li[data-index="0"] [data-field="birth"]');
  await expect(birth.locator('select')).toHaveValue('3');
  await expect(birth.locator('input')).toHaveValue('1969');
  await birth.locator('select').selectOption('5');
  await expect(people.locator('li[data-index="0"] [data-role="summary"]')).toHaveText(
    'Person 1 · born May 1969 · retires Jun 2029 · to age 95',
  );

  const home = page.locator('[data-field="homeLocationId"] select');
  await expect(home.locator('option:checked')).toHaveText('Fremont, California');
  for (const o of await home.locator('option').allInnerTexts()) expect(o).not.toMatch(/^us\//);
  await expect(page.locator('[data-field="taxResidence"] select option:checked')).toHaveText('California');

  // the checkbox sits beside its label, not under it
  await selectTopic(page, 'healthcare');
  const check = page.locator('[data-field="assumeEnhancedCreditsExtended"] label.check');
  const box = await check.locator('input').boundingBox();
  const text = await check.locator('span').boundingBox();
  expect(Math.abs(box!.y + box!.height / 2 - (text!.y + text!.height / 2))).toBeLessThan(6);
  expect(text!.x).toBeGreaterThan(box!.x + box!.width);
});

test('one column: label, hint, then a box sized to the answer; optional marks, sentence-case groups, aligned pairs', async ({
  page,
}) => {
  await tryWithExample(page);
  await selectTopic(page, 'household');
  const person = page.getByTestId('entity-list-people').locator('li[data-index="0"]');
  await person.locator('[data-action="open"]').click();
  // label above the box, the hint between them and read with the box (design 3.1, 3.5)
  const age = person.locator('[data-field="longevityAge"]');
  const label = (await age.locator('label').boundingBox())!;
  const hint = age.locator('.help');
  const hintBox = (await hint.boundingBox())!;
  const input = age.locator('input');
  const inputBox = (await input.boundingBox())!;
  expect(hintBox.y).toBeGreaterThan(label.y);
  expect(inputBox.y).toBeGreaterThan(hintBox.y);
  expect(await input.getAttribute('aria-describedby')).toBe(await hint.getAttribute('id'));
  // a two-digit age gets a narrow box, money a medium one, a name a wider one (3.3)
  expect((await age.locator('.control').boundingBox())!.width).toBeLessThan(120);
  // the retirement benefit is the country module's field, in its own list (Decision 94)
  const benefit = page.getByTestId('entity-list-benefits').locator('li[data-index="0"]');
  await benefit.locator('[data-action="open"]').click();
  const money = (await benefit.locator('[data-field="piaMonthly"] .control').boundingBox())!.width;
  expect(money).toBeGreaterThan(150);
  expect(money).toBeLessThan(300);
  // one column: every field in the person's form starts on the same left edge (2.4, 3.2)
  const lefts = new Set<number>();
  for (const f of await person.locator('.entity-body > .form > .field-stack > .field').all())
    lefts.add(Math.round((await f.boundingBox())!.x));
  expect(lefts.size).toBe(1);
  // optional fields say so (3.7)
  await expect(benefit.locator('[data-field="colaCategory"] label')).toHaveText('Benefit grows with (optional)');
  // nothing in the form uses type="number" (3.11)
  await expect(person.locator('input[type="number"]')).toHaveCount(0);

  // amount and how often share a row, their boxes level although only the amount has a hint (3.2)
  await selectTopic(page, 'expenses');
  await openSubsection(page, 'expenses-groceries');
  const line = page.getByTestId('list-expenses-groceries').locator('li[data-index="0"]');
  await line.locator('[data-action="open"]').click();
  // group headings are sentence case (2.12): the group under "More options" on a budget line (issue 224)
  await line.locator('summary', { hasText: 'More options' }).click();
  const legend = line.locator('fieldset.field-group > legend').first();
  await expect(legend).toHaveText('Only for part of the plan');
  expect(await legend.evaluate((el) => getComputedStyle(el).textTransform)).toBe('none');
  const amount = (await line.locator('[data-field="amount"] .control').boundingBox())!;
  const often = (await line.locator('[data-field="frequency"] .control').boundingBox())!;
  expect(Math.abs(amount.y - often.y)).toBeLessThan(1);
  expect(often.x).toBeGreaterThan(amount.x + amount.width);
  // a required field left empty says how to fix it, above the box, and keeps the box red (3.16)
  const name = line.locator('[data-field="label"]');
  await name.locator('input').fill('');
  await name.locator('input').press('Tab');
  await expect(name.locator('.error')).toHaveText('Error: Enter name');
  expect((await name.locator('.error').boundingBox())!.y).toBeLessThan(
    (await name.locator('.control').boundingBox())!.y,
  );
  await expect(name.locator('input')).toHaveAttribute('aria-invalid', 'true');
});

test('add opens the new row, remove happens at once with an Undo, and the summary page links to topics', async ({
  page,
}) => {
  await tryWithExample(page);
  await selectTopic(page, 'expenses');
  await openSubsection(page, 'expenses-dining');
  const budget = page.getByTestId('list-expenses-dining');
  // every row shows Change and Remove without hovering (design 6.7), each at least 44px tall and 8px apart (6.3, 6.4)
  const row = budget.locator('li[data-index="1"]');
  await expect(row.locator('[data-action="open"]')).toBeVisible();
  await expect(row.locator('[data-action="remove"]')).toBeVisible();
  const change = (await row.locator('[data-action="open"]').boundingBox())!;
  const remove = (await row.locator('[data-action="remove"]').boundingBox())!;
  expect(change.height).toBeGreaterThanOrEqual(44);
  expect(remove.x - (change.x + change.width)).toBeGreaterThanOrEqual(8);
  await expect(row.locator('[data-action="open"]')).toHaveAccessibleName(/^Change Dining out/);
  // Add sits below the list and names the thing (3.23, 3.24)
  const add = budget.locator('[data-action="add"]');
  await expect(add).toHaveText('Add another dining line');
  expect((await add.boundingBox())!.y).toBeGreaterThan(
    (await budget.locator('ul.entity-rows').boundingBox())!.y,
  );
  await add.click();
  const added = budget.locator('li[data-index="8"]');
  await expect(added.locator('[data-action="open"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(added.locator('[data-role="summary"]')).toHaveText('Dining · $0 a month · everywhere');
  // Remove happens at once and offers Undo (3.26), which brings the row back
  await added.locator('[data-action="remove"]').click();
  await expect(budget.locator('li')).toHaveCount(1);
  await expect(budget.getByTestId('undo-remove')).toContainText('Removed Dining');
  await expect(budget.locator('[data-action="undo-remove"]')).toBeFocused();
  await budget.locator('[data-action="undo-remove"]').click();
  await expect(budget.locator('li')).toHaveCount(2);
  await expect(budget.locator('li[data-index="8"] [data-role="summary"]')).toHaveText(
    'Dining · $0 a month · everywhere',
  );
  await expect(budget.getByTestId('undo-remove')).toHaveCount(0);
  await budget.locator('li[data-index="8"] [data-action="remove"]').click();
  await expect(budget.locator('li')).toHaveCount(1);

  await selectTopic(page, 'coverage');
  // the coverage map opens the form for a defaulted fact
  const travel = page.getByTestId('coverage').locator('[data-topic-row="live-travel"]');
  await travel.locator('.cov-row').click();
  await travel.locator('[data-action="open-fact"]').first().click();
  await expect(page.getByTestId('preview')).toHaveAttribute('data-topic', 'live-travel');
});

test('the assumptions page: compact selects, the inflation table with % boxes and the preset note, the return table', async ({
  page,
}) => {
  await tryWithExample(page);
  await selectTopic(page, 'assumptions');
  await expect(page.locator('[data-field="forecastMode"] select option:checked')).toHaveText('Expected');
  const inflation = page.getByTestId('inflation-table');
  await expect(inflation.locator('[data-role="preset-note"]')).toContainText('Official preset');
  expect(await inflation.locator('.rate-row').count()).toBe(10);
  for (const r of await inflation.locator('.rate-row').all())
    await expect(r.locator('.suffix')).toHaveText('%');
  const housing = inflation.locator('[data-category="housing"] input');
  await housing.fill('4.5');
  await housing.press('Enter');
  await expect(inflation.locator('[data-role="preset-note"]')).toContainText('Custom rates');
  await expect(page.locator('[data-field="inflationProfile.preset"] select option:checked')).toHaveText(
    'Custom',
  );
  const returns = page.getByTestId('return-table');
  await expect(returns.locator('table').first().locator('tbody tr')).toHaveCount(2);
  await expect(returns.locator('tr[data-return-key="equity"] th')).toContainText('Brokerage');
  // every control is the shared 44px height (design 3.8), none stretched
  for (const c of await page.getByTestId('topic-forms-assumptions').locator('.control:visible').all()) {
    expect(Math.round((await c.boundingBox())!.height)).toBe(44);
  }
  // numbers right-aligned under right-aligned headers, tabular figures (2.19, 2.20); headers in sentence case (2.12)
  const head = inflation.locator('thead th.num');
  expect(await head.evaluate((el) => getComputedStyle(el).textAlign)).toBe('right');
  expect(await head.evaluate((el) => getComputedStyle(el).textTransform)).toBe('none');
  const box = inflation.locator('[data-category="general"] input');
  expect(await box.evaluate((el) => getComputedStyle(el).textAlign)).toBe('right');
  expect(await box.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toContain('tabular-nums');
  const headRight = (await head.boundingBox())!;
  const boxRight = (await inflation.locator('[data-category="general"] .control').boundingBox())!;
  expect(Math.abs(headRight.x + headRight.width - (boxRight.x + boxRight.width))).toBeLessThan(2);
});

test('the landing page offers two panels, and an example is picked from a list and tried directly', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('landing-own').locator('[data-action="new"]')).toBeVisible();
  const examples = page.getByTestId('landing-examples').locator('[role="radio"]');
  // Household A and the eight contract households (Decision 71)
  await expect(examples).toHaveCount(9);
  await expect(examples.first()).toHaveAttribute('aria-checked', 'true');
  // the panels sit side by side on a wide screen and do not overlap
  const own = (await page.getByTestId('landing-own').boundingBox())!;
  const ex = (await page.getByTestId('landing-examples').boundingBox())!;
  expect(own.x + own.width).toBeLessThanOrEqual(ex.x);
  const pension = page.locator('[data-example="with-pension"]');
  await pension.click();
  await expect(pension).toHaveAttribute('aria-checked', 'true');
  await expect(examples.first()).toHaveAttribute('aria-checked', 'false');
  await page.locator('[data-action="try-example"]').click();
  await expect(page.getByTestId('overview')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('body')).toContainText('pension');
});

test('an annuity typed as $300 a month from age 59½ reads back that way and starts the month the owner turns 59½', async ({ page }) => {
  await tryWithExample(page);
  await selectTopic(page, 'income');
  await openSubsection(page, 'income-pensions');
  const list = page.getByTestId('list-income-pensions');
  await list.locator('[data-action="add"]').click();
  const row = list.locator('li.entity-row').last();
  await expect(row.locator('[data-action="open"]')).toHaveAttribute('aria-expanded', 'true');
  await row.locator('[data-field="kind"] select').selectOption('annuity');
  await row.locator('[data-field="amountBasis"] select').selectOption('month');
  const monthly = row.locator('[data-field="amountPerMonth"] input');
  await monthly.fill('300');
  await monthly.press('Tab');
  await row.locator('[data-field="startBasis"] select').selectOption('age');
  const age = row.locator('[data-field="fromAge"] input');
  await age.fill('59.5');
  await age.press('Tab');
  // the example's Person 1 was born in March 1969, so 59½ is September 2028
  await expect(row.locator('[data-role="summary"]')).toContainText('$300 a month');
  await expect(row.locator('[data-role="summary"]')).toContainText('from age 59½ (Sep 2028)');
  await expect(page.locator('[data-subsection="income-pensions"]')).toBeVisible();
});

// Decision 86: pension details. The three fields are offered on a pension, and what is typed stays after a reload.
test('a pension takes a set yearly rise, a taxable share and a lump-sum offer, and keeps them', async ({ page }) => {
  await startWithExample(page);
  await selectTopic(page, 'income');
  await openSubsection(page, 'income-pensions');
  const list = page.getByTestId('list-income-pensions');
  await list.locator('[data-action="add"]').click();
  const row = list.locator('li.entity-row').last();
  await row.locator('[data-field="kind"] select').selectOption('pension');
  for (const [field, value] of [['colaFixedPct', '2'], ['taxablePct', '85'], ['lumpSumOffer', '650000']] as const) {
    const box = row.locator(`[data-field="${field}"] input`);
    await box.fill(value);
    await box.press('Tab');
  }
  await expect(row.locator('[data-field="lumpSumOffer"] input')).toHaveValue('650,000');
  await reloadAndOpen(page);
  await selectTopic(page, 'income');
  await openSubsection(page, 'income-pensions');
  const again = page.getByTestId('list-income-pensions').locator('li.entity-row').last();
  if ((await again.locator('[data-action="open"]').getAttribute('aria-expanded')) !== 'true') await again.locator('[data-action="open"]').click();
  await expect(again.locator('[data-field="colaFixedPct"] input')).toHaveValue('2');
  await expect(again.locator('[data-field="taxablePct"] input')).toHaveValue('85');
});

test('issue 200: Open on a missing list adds the item and opens its form, first field focused and in view', async ({ page }) => {
  const strip = await startEmptyHousehold(page);
  await strip.locator('[data-fact="household:goals"] [data-action="open-fact"]').click();
  const goals = page.getByTestId('entity-list-goals');
  await expect(goals.locator('li')).toHaveCount(1);
  const goalField = goals.locator('li input, li select, li textarea').first();
  await expect(goalField).toBeFocused();
  await expect(goalField).toBeInViewport();
  // the household types straight away
  await page.keyboard.type('Stop working at 55');
  await expect(goalField).toHaveValue('Stop working at 55');
  // and the same for the people list from the same strip
  await strip.locator('[data-fact="household:people"] [data-action="open-fact"]').click();
  const people = page.getByTestId('entity-list-people');
  await expect(people.locator('li')).toHaveCount(1);
  const personField = people.locator('li input, li select, li textarea').first();
  await expect(personField).toBeFocused();
  await expect(personField).toBeInViewport();
});

test('issue 223: a click still lands when saving the field it leaves moves the button', async ({ page }) => {
  const strip = await startEmptyHousehold(page);
  await strip.locator('[data-fact="household:goals"] [data-action="open-fact"]').click();
  const goalField = page.getByTestId('entity-list-goals').locator('li input, li select, li textarea').first();
  await expect(goalField).toBeFocused();
  // long enough that the row naming the goal, above the people row, wraps onto more lines in any font
  const goal = 'Stop working at 55 and spend every summer by the sea with the grandchildren, then every winter at home';
  await page.keyboard.type(goal);
  const open = strip.locator('[data-fact="household:people"] [data-action="open-fact"]');
  await open.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const before = (await open.boundingBox())!;
  await page.mouse.move(before.x + before.width / 2, before.y + 4);
  await page.mouse.down();
  // a person holds the button for about this long; the page must not move under the pointer meanwhile
  await page.waitForTimeout(150);
  expect((await open.boundingBox())!.y).toBeCloseTo(before.y, 0);
  await page.mouse.up();
  await expect(page.getByTestId('entity-list-people').locator('li')).toHaveCount(1);
  await expect(strip.getByText(goal).first()).toBeVisible();
});

test('issue 223: a button clicked straight after typing acts on what was typed', async ({ page }) => {
  const strip = await startEmptyHousehold(page);
  await strip.locator('[data-fact="household:goals"] [data-action="open-fact"]').click();
  const goals = page.getByTestId('entity-list-goals');
  await expect(goals.locator('li input').first()).toBeFocused();
  await page.keyboard.type('Stop working at 55');
  // the undo bar names the row as the Remove button's handler saw it
  await goals.locator('[data-action="remove"]').click();
  await expect(goals.getByTestId('undo-remove')).toContainText('Removed Stop working at 55');
});
