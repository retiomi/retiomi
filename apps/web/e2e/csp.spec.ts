// The app must start under the proxy's content-security-policy (script-src 'self', no 'unsafe-eval'). @planner/packs
// validates with precompiled standalone validators (packages/packs/src/generated), so no schema is compiled in the
// browser; this spec is the gate that keeps it so.
import { expect, test } from '@playwright/test';
import { PORT_STRICT_CSP } from '../playwright.config.js';

test("the app starts and loads the packs under the proxy's strict CSP", async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security Policy/.test(m.text())) violations.push(m.text());
  });
  await page.goto(`http://127.0.0.1:${PORT_STRICT_CSP}/`);
  await expect(page.getByTestId('landing-statements')).toBeVisible({ timeout: 20_000 });
  expect(violations).toEqual([]);
});
