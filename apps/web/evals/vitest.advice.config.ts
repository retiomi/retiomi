import { defineConfig } from 'vitest/config';
// The advice suite alone (`pnpm eval:advice`). See evals/advice/advice.eval.ts.
export default defineConfig({ test: { include: ['evals/advice/**/*.eval.ts'], testTimeout: 30 * 60_000, root: '.' } });
