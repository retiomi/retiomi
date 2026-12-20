// The assistant end to end against a fake /api/assistant (page.route replaying the recorded fixtures): criterion 16
// (cards in the tray, nothing written before Accept, human values on the cards), 17 (one default-phrased question
// from the open list after Accept, with the default as a quick reply), the jump to the form after Accept, the tray
// staying on screen with five cards at phone width, 23c (the budget-exhausted state shows the reset time and the
// forms still work), 23e (providersPassing drives the picker), 18 (a decision card lands in the Decisions panel and
// survives a new session).
import { expect, test, type Page, type Route } from '@playwright/test';
import { play, SCRIPTS, type FakeRequest, type Step } from './fixtures/assistant/fake-provider.js';
import { openSubsection, reloadAndOpen, selectTopic, startWithExample } from './helpers.js';

const CRITERION_16 = "We're 56 and 54, retiring June 2030, we own in San Mateo with $380k left at 2.75%";

interface Fake {
  requests: FakeRequest[];
  headers: Record<string, string>[];
}

/** Routes /api/config to an assistant-enabled server and /api/assistant to the script, recording every request. */
async function fakeAssistant(page: Page, steps: Step[], config: Record<string, unknown> = {}): Promise<Fake> {
  const fake: Fake = { requests: [], headers: [] };
  const queue = [...steps];
  await page.route('**/api/config', (route: Route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        provider: 'anthropic',
        assistantAvailable: true,
        allowances: { daily: 40, monthly: 400 },
        themeAvailable: false,
        providersPassing: ['anthropic', 'gemini'],
        version: 'e2e',
        ...config,
      }),
    }),
  );
  await page.route('**/api/assistant', (route: Route) => {
    const body = route.request().postDataJSON() as FakeRequest;
    fake.requests.push(body);
    fake.headers.push(route.request().headers());
    const step = queue.shift();
    if (!step)
      return route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'provider', providerStatus: 599, note: 'script exhausted' }),
      });
    const played = play(step, body);
    return route.fulfill({
      status: played.status,
      contentType: 'application/json',
      body: JSON.stringify(played.body),
    });
  });
  return fake;
}

async function send(page: Page, text: string): Promise<void> {
  const input = page.getByTestId('composer-input');
  await input.fill(text);
  await input.press('Enter');
  await expect(page.getByTestId('conversation-panel')).toHaveAttribute('data-running', 'false', {
    timeout: 30_000,
  });
}

test('criteria 16 and 17: five cards in the tray with human values, nothing written before Accept, then one default-phrased question', async ({
  page,
}) => {
  const fake = await fakeAssistant(page, SCRIPTS.cardsThenAskNext());
  await startWithExample(page);
  const panel = page.getByTestId('conversation-panel');
  await expect(panel.getByTestId('assistant-opening')).toContainText('Here is how this works');
  await expect(panel.getByTestId('welcome-chip')).toHaveCount(5);
  await expect(panel.getByTestId('allowance-line')).toHaveText('40 of 40 calls left today');
  await expect(panel.getByTestId('allowance-line')).toHaveAttribute('title', 'Resets at midnight UTC');
  // the open questions exist before we talk, so the ask-next turn has something to pick from
  await selectTopic(page, 'questions');
  await expect(page.getByTestId('question-list').locator('li').first()).toBeVisible({ timeout: 60_000 });

  await send(page, CRITERION_16);
  const tray = panel.getByTestId('pending-cards');
  const cards = tray.getByTestId('fact-card');
  await expect(cards).toHaveCount(5);
  await expect(cards.nth(0)).toContainText('Ages 56 and 54');
  await expect(cards.nth(0)).toContainText('Mar 1969');
  await expect(cards.nth(0)).toContainText('Jan 1970');
  await expect(cards.nth(0)).toContainText('You said:');
  await expect(cards.nth(0)).toContainText('Proposed by the assistant');
  await expect(cards.nth(2)).toContainText('San Mateo');
  await expect(cards.nth(2)).toContainText('San Francisco Bay Area');
  await expect(cards.nth(3)).toContainText('$400,000');
  await expect(cards.nth(4)).toContainText('3%');
  await expect(tray).not.toContainText('Source:');
  // the tray is pinned: Accept all is on screen without scrolling, and so is the composer
  await expect(tray.locator('[data-action="accept-all"]')).toBeInViewport();
  await expect(panel.getByTestId('composer-input')).toBeInViewport();
  await expect(panel.getByTestId('allowance-line')).toHaveText('39 of 40 calls left today'); // one household message counts once across its tool rounds
  expect(fake.requests[0]!.tier).toBe('small');
  expect(fake.headers[0]!['x-install-id']).toMatch(/^[A-Za-z0-9_-]{32}$/);
  expect(fake.headers[0]!['x-provider-key']).toBeUndefined();

  // nothing written: the household preview still shows the fixture values
  await selectTopic(page, 'household');
  const preview = page.getByTestId('preview');
  await expect(preview).toContainText('born Mar 1969');
  await selectTopic(page, 'summary');

  // accept one: it is written, one "Accepted:" line appears, and the preview jumps to the entity the card changed
  await cards.first().locator('[data-action="accept"]').click();
  await expect(preview).toHaveAttribute('data-topic', 'household');
  await expect(panel.locator('[data-kind="note"]')).toHaveText([
    'Accepted: Ages 56 and 54 (born 1970 and 1972)',
  ]);
  await expect(preview).toContainText('born Jan 1970');
  await expect(preview).not.toContainText('born Mar 1969');

  // accept the rest at once; the last Accept triggers the ask-next turn on the strong tier
  await tray.locator('[data-action="accept-all"]').click();
  await expect(panel.getByTestId('fact-card')).toHaveCount(0);
  await expect(panel).toHaveAttribute('data-running', 'false', { timeout: 30_000 });
  // one line for the single Accept, one disclosure for the four accepted at once
  await expect(panel.locator('[data-kind="note"]')).toHaveCount(2);
  await expect(panel.locator('[data-kind="note"]').nth(1)).toContainText('Accepted 4 cards');
  await expect.poll(() => fake.requests.length).toBe(3);
  const ask = fake.requests[2]!;
  expect(ask.tier).toBe('strong');
  expect(ask.system).toContain('Open questions (highest effect first');
  const passed = [...(ask.system ?? '').matchAll(/^- \[([^\]]+)\] (.+)$/gm)].map((m) => m[2]!);
  expect(passed.length).toBeGreaterThan(0);
  expect(passed.length).toBeLessThanOrEqual(5);
  const texts = await panel.getByTestId('assistant-text').allInnerTexts();
  const last = texts[texts.length - 1]!;
  expect(last.match(/\?/g)).toHaveLength(1);
  expect(passed.some((q) => last.includes(q))).toBe(true);
  expect(last).toContain('That is the current default; yes keeps it.');
  // the default is offered as a quick reply; taking it answers the question with no model call
  const keep = panel.locator('[data-action="keep-default"]');
  await expect(keep).toContainText('Keep the default:');
  await keep.click();
  await expect(panel.getByTestId('quick-replies')).toHaveCount(0);
  await expect(panel.locator('[data-kind="note"]').last()).toContainText('Kept the default:');
  expect(fake.requests).toHaveLength(3);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 400, height: 800 } });
  test('five pending cards at 400 wide: the tray and the composer stay on screen and nothing overflows sideways', async ({
    page,
  }) => {
    await fakeAssistant(page, SCRIPTS.cardsThenAskNext());
    await startWithExample(page);
    await page.locator('[data-tab="conversation"]').click();
    const panel = page.getByTestId('conversation-panel');
    await send(page, CRITERION_16);
    await expect(panel.getByTestId('fact-card')).toHaveCount(5);
    await expect(panel.locator('[data-action="accept-all"]')).toBeInViewport();
    await expect(panel.getByTestId('composer-input')).toBeInViewport();
    await expect(panel.locator('[data-action="send"]')).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth),
    ).toBe(false);
    // the tray scrolls on its own; the panel itself does not grow
    const tray = panel.getByTestId('tray-list');
    expect(await tray.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  });
});

test('criterion 23c: a budget error shows the reset time, pauses the conversation, and the forms still work', async ({
  page,
}) => {
  await fakeAssistant(page, SCRIPTS.exhausted('2026-11-03T00:00:00.000Z'));
  await startWithExample(page);
  await send(page, 'hello');
  const panel = page.getByTestId('conversation-panel');
  await expect(panel.getByTestId('assistant-budget')).toBeVisible();
  await expect(panel.getByTestId('budget-resets-at')).toHaveText('2026-11-03 00:00 UTC');
  await expect(panel.getByTestId('assistant-budget').locator('[data-action="open-settings"]')).toHaveText(
    'Add your own key',
  );
  await expect(panel.getByTestId('allowance-line')).toHaveAttribute(
    'title',
    'Resets at 2026-11-03 00:00 UTC',
  );
  await expect(panel.getByTestId('composer-input')).toBeDisabled();

  // a form edit still writes and the dashboard still re-runs
  await selectTopic(page, 'accounts');
  await openSubsection(page, 'accounts-taxable');
  const first = page.getByTestId('list-accounts-taxable').locator('li[data-index="0"]');
  await first.locator('[data-action="open"]').click();
  const balance = first.locator('[data-field="balance"] input');
  await balance.fill('3400000');
  await balance.press('Enter');
  await expect(page.getByTestId('headline-net-worth').locator('[data-role="primary"]')).toBeVisible();
  await expect(balance).toHaveValue(/^3,?400,?000$/);
});

test('a provider failure shows a banner with Retry, and the retry re-sends the kept message once', async ({
  page,
}) => {
  const fake = await fakeAssistant(page, [
    { status: 502, body: { error: 'provider', providerStatus: 500 } },
    ...SCRIPTS.decision(),
  ]);
  await startWithExample(page);
  await send(page, 'we decided not to sell the condo');
  const panel = page.getByTestId('conversation-panel');
  await expect(panel.getByTestId('assistant-error')).toContainText('try again');
  await panel.locator('[data-action="retry"]').click();
  await expect(panel).toHaveAttribute('data-running', 'false', { timeout: 30_000 });
  await expect(panel.getByTestId('assistant-error')).toHaveCount(0);
  await expect(panel.getByTestId('user-text')).toHaveCount(1);
  await expect(panel.getByTestId('fact-card')).toHaveCount(1);
  expect(fake.requests).toHaveLength(3);
  expect(fake.requests[1]!.messages.filter((m) => m.role === 'user')).toHaveLength(1);
});

test('criterion 23e: the provider picker lists the providers that passed conformance and the key stays in the vault', async ({
  page,
}) => {
  await fakeAssistant(page, [], { providersPassing: ['anthropic', 'gemini'] });
  await startWithExample(page);
  const panel = page.getByTestId('conversation-panel');
  await page.locator('[data-action="settings-menu"]').click();
  await page.locator('[role="menu"] [data-action="assistant-settings"]').click();
  const picker = panel.getByTestId('provider-picker');
  await expect(picker.locator('option')).toHaveText(['Anthropic', 'Gemini']);
  await picker.selectOption('gemini');
  await panel.getByTestId('own-key-input').fill('sk-own-key-for-e2e');
  await panel.locator('[data-action="save-key"]').click();
  await expect(panel.getByTestId('key-status')).toHaveText('Saved.');
  await expect(panel.getByTestId('allowance-line')).toContainText('own key');
  // never in localStorage
  const stored = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  expect(stored).not.toContain('sk-own-key-for-e2e');
});

test('not configured: the pane says so with the next step and the forms work', async ({ page }) => {
  await fakeAssistant(page, [], { assistantAvailable: false, providersPassing: [] });
  await startWithExample(page);
  const panel = page.getByTestId('conversation-panel');
  await expect(panel.getByTestId('assistant-unavailable')).toContainText(
    'The assistant is not configured on this server. Add your own key in Settings or use the forms.',
  );
  await expect(panel.getByTestId('composer-input')).toBeDisabled();
  await panel.getByTestId('assistant-unavailable').locator('[data-action="open-settings"]').click();
  await expect(panel.getByTestId('no-providers')).toBeVisible();
});

test('criterion 18 through the assistant: a decision card lands in the Decisions panel and is still there in a new session', async ({
  page,
}) => {
  await fakeAssistant(page, SCRIPTS.decision());
  await startWithExample(page);
  await send(page, 'we decided not to sell the condo');
  const panel = page.getByTestId('conversation-panel');
  const card = panel.getByTestId('fact-card');
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('Decision: We do not sell the condo');
  await selectTopic(page, 'decisions');
  await expect(page.getByTestId('panel-decisions').locator('[data-testid="decision-item"]')).toHaveCount(0);
  await card.locator('[data-action="accept"]').click();
  await selectTopic(page, 'decisions');
  await expect(page.getByTestId('panel-decisions').locator('[data-role="statement"]')).toHaveText(
    'We do not sell the condo',
  );
  await expect(panel.locator('[data-kind="note"]')).toContainText(
    'Accepted: Decision: We do not sell the condo',
  );
  await reloadAndOpen(page);
  await selectTopic(page, 'decisions');
  await expect(page.getByTestId('panel-decisions').locator('[data-role="statement"]')).toHaveText(
    'We do not sell the condo',
  );
  // the transcript came back with the vault, the note included
  await expect(page.getByTestId('conversation-panel').getByTestId('user-text').first()).toHaveText(
    'we decided not to sell the condo',
  );
  await expect(page.getByTestId('conversation-panel').locator('[data-kind="note"]')).toHaveCount(1);
});
