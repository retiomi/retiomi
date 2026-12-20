import { describe, expect, it } from 'vitest';
import { MemoryStore, Vault, WrongPassphraseError } from '@planner/storage';
import { STORED_VERSION } from '../src/state/store.js';
import { exampleHousehold } from '../src/example/household.js';
import { passphraseStrength, Session } from '../src/storage/session.js';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** `autoLockMs: null` builds the session with no window of its own, so it uses the app's default. */
function makeSession(adapter = new MemoryStore(), autoLockMs: number | null = 1_000) {
  let clock = 0;
  const timers: { cb: () => void; at: number }[] = [];
  const session = new Session({
    adapter,
    vaultOptions: { iterations: 1_000 },
    now: () => '2026-11-02T10:00:00.000Z',
    ...(autoLockMs === null ? {} : { autoLockMs }),
    timers: {
      now: () => clock,
      setTimer: (cb, ms) => {
        const h = { cb, at: clock + ms };
        timers.push(h);
        return h;
      },
      clearTimer: (h) => {
        const i = timers.indexOf(h as { cb: () => void; at: number });
        if (i >= 0) timers.splice(i, 1);
      },
    },
  });
  // Advances the fake clock, fires due timers, then lets the deferred lock (which waits for pending writes) settle.
  const advance = async (ms: number) => {
    clock += ms;
    for (const t of [...timers]) {
      if (t.at <= clock) {
        timers.splice(timers.indexOf(t), 1);
        t.cb();
      }
    }
    await new Promise((r) => setTimeout(r, 0));
  };
  return { session, advance, adapter };
}

describe('session', () => {
  it('boots to the landing page, creates a plan, writes through, locks and unlocks (criterion 18 persistence)', async () => {
    const { session, advance, adapter } = makeSession();
    await session.boot();
    expect(session.getPhase()).toEqual({ kind: 'landing', hasStored: false });
    await session.createNew('correct horse battery', exampleHousehold());
    expect(session.getPhase()).toEqual({ kind: 'unlocked', mode: 'saved' });
    const store = session.store!;
    store.recordDecision({ planId: 'plan-a', kind: 'money', statement: 'We decided not to sell the condo', source: { kind: 'assistant' } });
    await session.exportFile(); // waits for the write chain
    await session.flushWrites(); // markExported queued one more save
    expect((await adapter.info()).bytes).toBeGreaterThan(0);

    await advance(1_500);
    expect(session.getPhase()).toEqual({ kind: 'locked' });
    expect(session.store).toBeNull();

    await expect(session.unlock('wrong')).rejects.toBeInstanceOf(WrongPassphraseError);
    await session.unlock('correct horse battery');
    expect(session.getPhase()).toEqual({ kind: 'unlocked', mode: 'saved' });
    expect(session.store!.getState().plans['plan-a']!.decisions[0]!.statement).toBe('We decided not to sell the condo');
    expect(session.store!.getState().memory[0]!.kind).toBe('decision');
  });

  it('with the default window stays open for 23 hours 59 minutes without input and locks at 24 hours (issue 161)', async () => {
    const { session, advance } = makeSession(new MemoryStore(), null);
    await session.boot();
    await session.createNew('pass phrase here', exampleHousehold());
    await session.flushWrites();
    await advance(24 * HOUR_MS - MINUTE_MS);
    expect(session.getPhase().kind).toBe('unlocked');
    await advance(MINUTE_MS);
    expect(session.getPhase().kind).toBe('locked');
  });

  it('with the default window input restarts the 24 hours (issue 161)', async () => {
    const { session, advance } = makeSession(new MemoryStore(), null);
    await session.boot();
    await session.createNew('pass phrase here', exampleHousehold());
    await session.flushWrites();
    await advance(23 * HOUR_MS);
    session.touch();
    await advance(HOUR_MS);
    expect(session.getPhase().kind).toBe('unlocked');
    await advance(22 * HOUR_MS);
    expect(session.getPhase().kind).toBe('unlocked');
    await advance(HOUR_MS);
    expect(session.getPhase().kind).toBe('locked');
  });

  it('touch keeps the vault open', async () => {
    const { session, advance } = makeSession();
    await session.boot();
    await session.createNew('pass phrase here', exampleHousehold());
    await advance(800);
    session.touch();
    await advance(800);
    expect(session.getPhase().kind).toBe('unlocked');
    await advance(300);
    expect(session.getPhase().kind).toBe('locked');
  });

  it('export then import round-trips the state; a wrong passphrase on import changes nothing', async () => {
    const a = makeSession();
    await a.session.boot();
    await a.session.createNew('one two three four', exampleHousehold());
    a.session.store!.edit('plan-a', 'x', [a.session.store!.changeFor('plan-a', 'name', 'name', 'Renamed')]);
    const bytes = await a.session.exportFile();
    expect(a.session.store!.getState().commitsSinceExport).toBe(0);

    const b = makeSession();
    await b.session.boot();
    await b.session.createNew('other pass phrase', exampleHousehold());
    await expect(b.session.importFile(bytes, 'nope')).rejects.toBeInstanceOf(WrongPassphraseError);
    await b.session.unlock('other pass phrase');
    expect(b.session.store!.getState().plans['plan-a']!.name).toBe('Household A');
    await b.session.importFile(bytes, 'one two three four');
    expect(b.session.store!.getState().plans['plan-a']!.name).toBe('Renamed');
    const again = await b.session.exportFile();
    expect(Buffer.from(again).equals(Buffer.from(bytes))).toBe(true);
  });

  it('a file whose payload cannot be read is refused before the stored household is replaced (issue 16)', async () => {
    // a hand-made file: current envelope, the right passphrase, but no plans inside
    const maker = Vault.open<unknown>(new MemoryStore(), { iterations: 1_000, schemaVersion: STORED_VERSION });
    await maker.create('one two three four', { version: STORED_VERSION, state: { plans: {}, activePlanId: 'none' } });
    const bytes = await maker.exportFile();

    const b = makeSession();
    await b.session.boot();
    await b.session.createNew('other pass phrase', exampleHousehold());
    b.session.lockNow();
    await new Promise((r) => setTimeout(r, 0));
    const stored = await b.adapter.export();
    await expect(b.session.importFile(bytes, 'one two three four')).rejects.toThrow(/activePlanId/);
    expect(Buffer.from(await b.adapter.export()).equals(Buffer.from(stored))).toBe(true);
    await b.session.unlock('other pass phrase');
    expect(b.session.store!.getState().plans['plan-a']!.name).toBe('Household A');
  });

  it('try without saving uses a memory vault and clearStored returns to an empty landing', async () => {
    const { session } = makeSession();
    await session.boot();
    await session.tryWithoutSaving(exampleHousehold());
    expect(session.getPhase()).toEqual({ kind: 'unlocked', mode: 'ephemeral' });
    const saved = makeSession();
    await saved.session.boot();
    await saved.session.createNew('pass phrase here', exampleHousehold());
    await saved.session.clearStored();
    expect(saved.session.getPhase()).toEqual({ kind: 'landing', hasStored: false });
    expect((await saved.adapter.info()).bytes).toBe(0);
  });

  it('goHome from a saved plan keeps it stored, locks it and lands with no lock screen in between', async () => {
    const { session } = makeSession();
    await session.boot();
    await session.createNew('pass phrase here', exampleHousehold());
    const phases: string[] = [];
    session.subscribe(() => phases.push(session.getPhase().kind));
    expect(session.leaveLosesWork()).toBe(false);
    await session.goHome();
    expect(session.getPhase()).toEqual({ kind: 'landing', hasStored: true });
    expect(phases).not.toContain('locked');
    expect(session.store).toBeNull();
    await session.unlock('pass phrase here');
    expect(session.getPhase()).toEqual({ kind: 'unlocked', mode: 'saved' });
  });

  it('a try-mode plan loses work once anything changes, and not after an export', async () => {
    const { session } = makeSession();
    await session.boot();
    await session.tryWithoutSaving(exampleHousehold());
    expect(session.leaveLosesWork()).toBe(false);
    session.store!.remember({ kind: 'preference', text: 'likes the coast' });
    expect(session.leaveLosesWork()).toBe(true);
    await session.exportFile();
    expect(session.leaveLosesWork()).toBe(false);
    await session.goHome();
    expect(session.getPhase()).toEqual({ kind: 'landing', hasStored: false });
  });

  it('rates passphrases', () => {
    expect(passphraseStrength('short').score).toBe(0);
    expect(passphraseStrength('abcdefghij').score).toBe(1);
    expect(passphraseStrength('Abcdefgh1!').score).toBe(2);
    expect(passphraseStrength('correct horse battery staple').score).toBe(3);
  });
});
