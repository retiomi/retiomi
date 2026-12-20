// Watches for a long stretch of work without a return to the event loop (issue 150). A vitest worker starts a 60 s
// timer for each update it sends and the timer runs on the worker's own event loop, so a test that computes for 60 s
// without yielding fails the whole run with `Timeout calling "onTaskUpdate"`, every test passing. Load stretches the
// clock, so the watchdog measures processor time, which a busy machine does not stretch: a test over the limit fails
// on a quiet laptop as surely as on a loaded gate.
//
// A timer ticks every intervalMs. It can only run when the event loop turns, so the processor time between two ticks
// is the work of one stretch (plus at most one interval of other work). Relies on vitest's default forks pool: each
// test file runs in its own process, so `process.cpuUsage()` measures that file alone.

export interface StretchWatchdog {
  /** Throws when a stretch since the last check, the one still open included, used more than the limit. */
  check(): void;
  stop(): void;
}

export const processorMs = (): number => {
  const used = process.cpuUsage();
  return (used.user + used.system) / 1000;
};

export function startStretchWatchdog(limitMs: number, intervalMs = 250): StretchWatchdog {
  let since = processorMs();
  let longest = 0;
  const timer = setInterval(() => {
    const now = processorMs();
    longest = Math.max(longest, now - since);
    since = now;
  }, intervalMs);
  timer.unref();
  return {
    check() {
      const now = processorMs();
      const worst = Math.max(longest, now - since);
      longest = 0;
      since = now;
      if (worst > limitMs) {
        throw new Error(
          `held the event loop for ${(worst / 1000).toFixed(1)} s of processor time without yielding ` +
            `(limit ${(limitMs / 1000).toFixed(1)} s); vitest fails the whole run when one stretch reaches 60 s by the ` +
            'clock; yield with setImmediate between engine runs (see issue 146)',
        );
      }
    },
    stop() {
      clearInterval(timer);
    },
  };
}
