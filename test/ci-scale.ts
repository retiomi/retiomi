// The time limits in the tests are set on the laptop the spec's criteria describe. The hosted CI runner does the same
// work about twice as slowly and varies widely from run to run (issue 159: the 45 s spend-down search took 45 to 97 s
// there across 20 runs), so where the `CI` environment variable is set each limit is multiplied by one factor. This is
// the only place the vitest factor is written. The browser tests lengthen their own waits where `CI` is set, with
// their own numbers, in apps/web/playwright.config.ts.
export const CI_FACTOR = 3;

type Env = Record<string, string | undefined>;

/** 3 where `CI` is set to a non-empty value, 1 otherwise. */
export const ciScale = (env: Env = process.env): number => (env['CI'] ? CI_FACTOR : 1);

/** A time limit in milliseconds as it applies on this machine. */
export const ciMs = (ms: number, env: Env = process.env): number => ms * ciScale(env);
