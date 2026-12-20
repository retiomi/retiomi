// Inactivity auto-lock (Decision 23). Timers and the clock are injected so tests do not wait. Any vault
// event counts as activity, and the app calls `touch()` on user input (pointer, key, focus).

import type { Vault } from './vault.js';

export interface AutoLockOptions {
  /** Inactivity window in milliseconds. */
  afterMs: number;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface AutoLock {
  /** Records activity and restarts the countdown. No-op while the vault is locked. */
  touch(): void;
  /** Stops watching. Does not lock. */
  stop(): void;
  /** Milliseconds until the vault locks, or null when not counting. */
  remainingMs(): number | null;
}

export function autoLock<T>(vault: Vault<T>, options: AutoLockOptions): AutoLock {
  if (!Number.isFinite(options.afterMs) || options.afterMs <= 0) {
    throw new RangeError(`autoLock: afterMs must be a positive number, got ${options.afterMs}`);
  }
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let handle: unknown = null;
  let lastActivity = now();
  let stopped = false;

  const cancel = (): void => {
    if (handle !== null) {
      clearTimer(handle);
      handle = null;
    }
  };

  const schedule = (ms: number): void => {
    cancel();
    handle = setTimer(fire, ms);
  };

  const fire = (): void => {
    handle = null;
    if (stopped || vault.locked) return;
    const idle = now() - lastActivity;
    if (idle >= options.afterMs) {
      vault.lock();
    } else {
      schedule(options.afterMs - idle);
    }
  };

  const touch = (): void => {
    if (stopped || vault.locked) return;
    lastActivity = now();
    schedule(options.afterMs);
  };

  const unsubscribe = vault.onChange((event) => {
    if (event.type === 'lock') {
      cancel();
    } else {
      touch();
    }
  });

  if (!vault.locked) touch();

  return {
    touch,
    stop() {
      stopped = true;
      unsubscribe();
      cancel();
    },
    remainingMs() {
      if (handle === null) return null;
      return Math.max(0, options.afterMs - (now() - lastActivity));
    },
  };
}
