import { describe, expect, it } from 'vitest';
import { processorMs, startStretchWatchdog } from './stretch-watchdog';

// Busy for ms of processor time, not clock time, so the test holds on a loaded machine.
function busy(ms: number): void {
  const end = processorMs() + ms;
  while (processorMs() < end) {
    // spin
  }
}
const yieldOnce = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('the stretch watchdog (issue 150)', () => {
  it('fails a stretch over the limit that is still open at the check', () => {
    const watchdog = startStretchWatchdog(200, 50);
    try {
      busy(400);
      expect(() => watchdog.check()).toThrow(/held the event loop for .* s of processor time without yielding/);
    } finally {
      watchdog.stop();
    }
  });

  it('fails a stretch over the limit that ended before the check', async () => {
    const watchdog = startStretchWatchdog(200, 50);
    try {
      busy(400);
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(() => watchdog.check()).toThrow(/without yielding/);
    } finally {
      watchdog.stop();
    }
  });

  it('passes the same work split by setImmediate', async () => {
    const watchdog = startStretchWatchdog(200, 50);
    try {
      for (let i = 0; i < 8; i++) {
        busy(50);
        await yieldOnce();
      }
      expect(() => watchdog.check()).not.toThrow();
    } finally {
      watchdog.stop();
    }
  });

  it('starts afresh after a check', () => {
    const watchdog = startStretchWatchdog(200, 50);
    try {
      busy(400);
      expect(() => watchdog.check()).toThrow();
      expect(() => watchdog.check()).not.toThrow();
    } finally {
      watchdog.stop();
    }
  });
});
