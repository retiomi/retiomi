import { defineConfig } from 'vitest/config';
// The statement suite alone (`pnpm eval:statements`). See evals/statements/statements.eval.ts.
export default defineConfig({ test: { include: ['evals/statements/**/*.eval.ts'], testTimeout: 60 * 60_000, root: '.' } });
