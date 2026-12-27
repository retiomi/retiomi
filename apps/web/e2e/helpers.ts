import { expect, type Locator, type Page } from '@playwright/test';

export const PASSPHRASE = 'correct horse battery staple';

/** From a fresh browser: landing, save the first example (Household A) as a new plan with the passphrase, wait for the dashboard. */
export async function startWithExample(page: Page, passphrase = PASSPHRASE, baseURL?: string): Promise<void> {
  await page.goto(baseURL ? `${baseURL}/` : '/');
  await expect(page.getByTestId('landing-statements')).toBeVisible();
  await page.locator('[data-action="new-example"]').click();
  await page.locator('#new-pass-1').fill(passphrase);
  await page.locator('#new-pass-2').fill(passphrase);
  await page.locator('[data-action="create"]').click();
  await expect(page.getByTestId('overview')).toBeVisible({ timeout: 30_000 });
}

/** From a fresh browser: a new plan with nothing in it, the Household topic open. Returns that topic's coverage strip. */
export async function startEmptyHousehold(page: Page): Promise<Locator> {
  await page.goto('/');
  await page.locator('[data-action="new"]').click();
  await page.locator('#new-pass-1').fill(PASSPHRASE);
  await page.locator('#new-pass-2').fill(PASSPHRASE);
  await page.locator('[data-action="create"]').click();
  await expect(page.getByTestId('dashboard-empty')).toBeVisible({ timeout: 30_000 });
  await selectTopic(page, 'household');
  return page.locator('[data-section="household"]').getByTestId('topic-coverage');
}

export async function tryWithExample(page: Page): Promise<void> {
  await page.goto('/');
  await page.locator('[data-action="try-example"]').click();
  await expect(page.getByTestId('overview')).toBeVisible({ timeout: 30_000 });
}

export async function unlock(page: Page, passphrase = PASSPHRASE): Promise<void> {
  await page.locator('#unlock-pass').fill(passphrase);
  await page.locator('[data-action="unlock"]').click();
  await expect(page.getByTestId('overview')).toBeVisible({ timeout: 30_000 });
}

/** Waits until the vault holds the latest state (every reload in a test goes through this). */
export async function waitSaved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-state', 'saved', { timeout: 20_000 });
}

export async function reloadAndOpen(page: Page, passphrase = PASSPHRASE): Promise<void> {
  await waitSaved(page);
  await page.reload();
  await expect(page.getByTestId('landing')).toBeVisible();
  await page.locator('[data-action="open"]').click();
  await unlock(page, passphrase);
}

/** The plan panel's section for a topic ("summary" is the Charts and details section). */
export function sectionId(topic: string): string {
  return topic === 'summary' ? 'details' : topic;
}

export function topicButton(page: Page, topic: string) {
  return page.locator(`[data-section="${sectionId(topic)}"] > .section-head`);
}

/** Opens the topic's section in the plan panel (leaves it open if it already is). */
export async function selectTopic(page: Page, topic: string): Promise<void> {
  const head = topicButton(page, topic);
  // a form still holding focus commits on blur and can shift the rows under the pointer: retry until open
  await expect(async () => {
    if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
    await expect(head).toHaveAttribute('aria-expanded', 'true', { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
}

/** Opens a subsection inside an open section (Assets → Retirement → Roth). */
export async function openSubsection(page: Page, id: string): Promise<void> {
  const head = page.locator(`[data-subsection="${id}"] > .sub-head`);
  if ((await head.getAttribute('aria-expanded')) !== 'true') await head.click();
}

export function money(text: string): number {
  const m = /-?\$([\d,]+)/.exec(text);
  if (!m) throw new Error(`no dollar figure in "${text}"`);
  return Number(m[1]!.replace(/,/g, '')) * (text.trim().startsWith('-') ? -1 : 1);
}

/** Switches the pre-65 marketplace segments to an employer plan: the shipped CA pack carries only silver plans, so
 *  the engine's plan-tier lever cannot price bronze or gold on the fixture as shipped. */
export async function useEmployerCoverage(page: Page): Promise<void> {
  await selectTopic(page, 'healthcare');
  const list = page.getByTestId('entity-list-healthSegments');
  for (const index of [0, 2]) {
    const item = list.locator(`li[data-index="${index}"]`);
    await item.locator('[data-action="open"]').click();
    await item.locator('[data-field="coverage"] select').selectOption('employer');
    await item.locator('[data-field="employerPremiumMonthly"] input').fill('600');
    await item.locator('[data-field="employerPremiumMonthly"] input').press('Enter');
    await item.locator('[data-action="open"]').click();
  }
}

export async function waitForLevers(page: Page): Promise<void> {
  await selectTopic(page, 'levers');
  const panel = page.getByTestId('panel-levers');
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId('levers-beliefs').or(panel.getByTestId('levers-error'))).toBeVisible({
    timeout: 60_000,
  });
}
