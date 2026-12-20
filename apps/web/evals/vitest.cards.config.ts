import { defineConfig } from 'vitest/config';
// The cards suite alone (`pnpm eval:cards`). See evals/cards/cards.eval.ts.
export default defineConfig({ test: { include: ['evals/cards/**/*.eval.ts'], testTimeout: 30 * 60_000, root: '.' } });
