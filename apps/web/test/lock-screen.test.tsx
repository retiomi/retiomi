// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryStore } from '@planner/storage';
import { SessionContext } from '../src/storage/context.js';
import { LockScreen } from '../src/storage/LockScreen.js';
import { AUTO_LOCK_HOURS, AUTO_LOCK_MS, Session } from '../src/storage/session.js';

describe('the lock screen (issue 161)', () => {
  it('names the time the countdown uses, 24 hours', () => {
    expect(AUTO_LOCK_MS).toBe(AUTO_LOCK_HOURS * 60 * 60 * 1000);
    const session = new Session({ adapter: new MemoryStore() });
    render(
      <SessionContext.Provider value={session}>
        <LockScreen />
      </SessionContext.Provider>,
    );
    expect(screen.getByTestId('lock-screen').textContent).toContain('The plan was locked after 24 hours without activity.');
  });
});
