// Yield to the event loop before every test (issue 15). A vitest worker allows 60 s for the main process's reply to
// each update it sends, and reads replies only from the event loop; tests chained through promises never return to
// it, so a file with over 60 s of synchronous engine work failed with `Timeout calling "onTaskUpdate"` after passing.
//
// A yield between tests does nothing for a long stretch inside one (issues 146 and 148), so the stretch watchdog
// (issue 150) fails any hook or test that used more than 15 s of processor time without returning to the event loop.
// Today's longest stretch is about 9 s; load has stretched the clock up to about 3.5 times.
import { afterAll, afterEach, beforeEach } from 'vitest';
import { ciMs } from './ci-scale';
import { startStretchWatchdog } from './stretch-watchdog';

/** 15 s on the laptop; three times that on the hosted CI runner, whose cores are slower (issue 159). */
export const WATCHDOG_LIMIT_MS = ciMs(15_000);
const watchdog = startStretchWatchdog(WATCHDOG_LIMIT_MS);

beforeEach(() => new Promise<void>((resolve) => setImmediate(resolve)));
// before each test: catches a long beforeAll, or the gap since the last test
beforeEach(() => watchdog.check());
afterEach(() => watchdog.check());
afterAll(() => {
  try {
    watchdog.check();
  } finally {
    watchdog.stop();
  }
});
