import { defineConfig } from 'vitest/config';
import { ciMs } from './test/ci-scale';
export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,tsx}', 'packages/*/test/**/*.test.{ts,tsx}', 'apps/*/test/**/*.test.{ts,tsx}'],
    // Monte Carlo and shipped-pack tests run 1,000 projections; a shared CI runner needs the headroom.
    // Both timeouts are the laptop's; the hosted CI runner gets three times each (issue 159). 10 s is vitest's default
    // for a hook.
    testTimeout: ciMs(60000),
    hookTimeout: ciMs(10000),
    setupFiles: ['test/setup-yield.ts'],
  },
});
