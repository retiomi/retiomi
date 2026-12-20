import { defineConfig, devices } from '@playwright/test';

// Fixture servers over the built dist: placeholder theme, a good fixture theme, a bad-contrast theme, one more on its
// own port for csp.spec.ts, and one with an adviser guide overlay. Every server sends the proxy's exact content security policy (no 'unsafe-eval').
// Run `pnpm -F @planner/web build` first; `pnpm -F @planner/web e2e` starts the servers itself.
export const PORT_PLACEHOLDER = 4173;
export const PORT_THEME_GOOD = 4174;
export const PORT_THEME_BAD = 4175;
/** Same CSP as the others; csp.spec.ts runs against a server no other spec shares. */
export const PORT_STRICT_CSP = 4176;
/** The shipped guide with the fixture adviser overlay applied (guide-overlay.spec.ts). */
export const PORT_GUIDE_ADVISER = 4177;

export default defineConfig({
  testDir: './e2e',
  testMatch: /.*\.spec\.ts/,
  // A shared CI runner is several times slower than the laptop the criteria describe: longer waits there, one retry
  // for timing flakes; locally the bounds stay tight so a regression shows up where it is cheapest to fix.
  timeout: process.env.CI ? 180_000 : 90_000,
  expect: { timeout: process.env.CI ? 45_000 : 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT_PLACEHOLDER}`,
    ...devices['Desktop Chrome'],
    viewport: { width: 1280, height: 900 },
    headless: !process.env.HEADED,
    // Evidence on failure: a screenshot, a video and a trace (open with `pnpm exec playwright show-trace <zip>`).
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    { command: `node e2e/server.mjs`, port: PORT_PLACEHOLDER, env: { PORT: String(PORT_PLACEHOLDER) }, reuseExistingServer: false, timeout: 20_000 },
    { command: `node e2e/server.mjs`, port: PORT_THEME_GOOD, env: { PORT: String(PORT_THEME_GOOD), THEME_DIR: 'e2e/fixtures/theme-good' }, reuseExistingServer: false, timeout: 20_000 },
    { command: `node e2e/server.mjs`, port: PORT_THEME_BAD, env: { PORT: String(PORT_THEME_BAD), THEME_DIR: 'e2e/fixtures/theme-bad' }, reuseExistingServer: false, timeout: 20_000 },
    { command: `node e2e/server.mjs`, port: PORT_STRICT_CSP, env: { PORT: String(PORT_STRICT_CSP) }, reuseExistingServer: false, timeout: 20_000 },
    { command: `node e2e/server.mjs`, port: PORT_GUIDE_ADVISER, env: { PORT: String(PORT_GUIDE_ADVISER), GUIDE_DIR: 'e2e/fixtures/guide-adviser' }, reuseExistingServer: false, timeout: 20_000 },
  ],
});
