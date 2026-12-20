import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { autoLock } from '../src/autolock.js';
import { BrowserStore } from '../src/browser.js';
import { AlreadyInitialisedError, IntegrityError, LockedError, NoStoredDataError, WrongPassphraseError } from '../src/errors.js';
import { ENVELOPE_MAGIC, parseEnvelope } from '../src/envelope.js';
import { MemoryStore } from '../src/memory.js';
import { Vault, type VaultEvent } from '../src/vault.js';
import { DISTINCTIVE, FAST, stored, type StoredHousehold } from './fixture.js';

const decoder = new TextDecoder();

describe('Vault', () => {
  it('create, set (write-through), lock, unlock over the browser store', async () => {
    const store = new BrowserStore({ indexedDB: new IDBFactory() });
    const vault = Vault.open<StoredHousehold>(store, FAST);
    expect(vault.locked).toBe(true);
    expect(await vault.exists()).toBe(false);
    await expect(vault.unlock('pw')).rejects.toBeInstanceOf(NoStoredDataError);

    await vault.create('pw', stored);
    expect(vault.locked).toBe(false);
    expect(vault.get()).toEqual(stored);
    expect(await vault.exists()).toBe(true);
    await expect(vault.create('pw', stored)).rejects.toBeInstanceOf(AlreadyInitialisedError);

    const edited: StoredHousehold = { ...stored, memory: [...stored.memory, { key: 'goal', value: 'travel more' }] };
    await vault.set(edited);
    // Write-through: a second vault over the same store sees the edit without any explicit save.
    const again = Vault.open<StoredHousehold>(store, FAST);
    await again.unlock('pw');
    expect(again.get()).toEqual(edited);

    vault.lock();
    expect(vault.locked).toBe(true);
    expect(() => vault.get()).toThrow(LockedError);
    await expect(vault.set(edited)).rejects.toBeInstanceOf(LockedError);
    await expect(vault.changePassphrase('pw', 'x')).rejects.toBeInstanceOf(LockedError);
    await vault.unlock('pw');
    expect(vault.get()).toEqual(edited);
  });

  it('wrong passphrase on unlock throws WrongPassphraseError, stays locked, store intact', async () => {
    const store = new MemoryStore();
    const vault = Vault.open<StoredHousehold>(store, FAST);
    await vault.create('right', stored);
    vault.lock();
    const before = await store.export();
    await expect(vault.unlock('wrong')).rejects.toBeInstanceOf(WrongPassphraseError);
    expect(vault.locked).toBe(true);
    expect(await store.export()).toEqual(before);
    await vault.unlock('right');
    expect(vault.get()).toEqual(stored);
  });

  it('the stored record contains no plaintext and the export file is the record', async () => {
    const store = new MemoryStore();
    const vault = Vault.open<StoredHousehold>(store, FAST);
    await vault.create('pw', stored);
    const file = await vault.exportFile();
    const text = decoder.decode(file);
    expect(text.startsWith(`${ENVELOPE_MAGIC}\n`)).toBe(true);
    expect(text).not.toContain(DISTINCTIVE);
    expect(text).not.toContain('brokerage');
    expect(file).toEqual(await store.export());
  });

  it('exportFile then importFile into a fresh vault reproduces the household; wrong passphrase changes nothing', async () => {
    const a = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    await a.create('pw', stored);
    const file = await a.exportFile();

    const storeB = new MemoryStore();
    const b = Vault.open<StoredHousehold>(storeB, FAST);
    await b.create('other', { ...stored, memory: [] });
    const beforeB = await storeB.export();
    await expect(b.importFile(file, 'wrong')).rejects.toBeInstanceOf(WrongPassphraseError);
    expect(await storeB.export()).toEqual(beforeB);
    expect(b.get()).toEqual({ ...stored, memory: [] });

    await b.importFile(file, 'pw');
    expect(b.locked).toBe(false);
    expect(b.get()).toEqual(stored);
    expect(await storeB.export()).toEqual(file);
    // The imported household is now opened by the file's passphrase, not the old one.
    b.lock();
    await expect(b.unlock('other')).rejects.toBeInstanceOf(WrongPassphraseError);
    await b.unlock('pw');
  });

  it('a check that refuses the payload writes nothing and leaves the vault as it was (issue 16)', async () => {
    const a = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    await a.create('pw', stored);
    const file = await a.exportFile();
    const storeB = new MemoryStore();
    const b = Vault.open<StoredHousehold>(storeB, FAST);
    await b.create('other', { ...stored, memory: [] });
    const beforeB = await storeB.export();
    let seen: unknown;
    await expect(
      b.importFile(file, 'pw', (value) => {
        seen = value;
        throw new Error('bad');
      }),
    ).rejects.toThrow('bad');
    expect(seen).toEqual(stored);
    expect(await storeB.export()).toEqual(beforeB);
    expect(b.get()).toEqual({ ...stored, memory: [] });
    b.lock();
    await b.unlock('other');
  });

  it('importFile refuses a tampered file and a non-file', async () => {
    const a = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    await a.create('pw', stored);
    const file = (await a.exportFile()).slice();
    const b = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    await expect(b.importFile(new TextEncoder().encode('nope'), 'pw')).rejects.toThrow(/first line must be/);
    // Flip one byte inside the ciphertext field of the JSON.
    const text = decoder.decode(file);
    const at = text.indexOf('"ciphertext":"') + 20;
    const tampered = file.slice();
    tampered[at] = text.charCodeAt(at) === 65 ? 66 : 65;
    await expect(b.importFile(tampered, 'pw')).rejects.toBeInstanceOf(IntegrityError);
    expect(b.locked).toBe(true);
  });

  it('changePassphrase re-encrypts under a new salt; the old passphrase then fails', async () => {
    const store = new MemoryStore();
    const vault = Vault.open<StoredHousehold>(store, FAST);
    await vault.create('old', stored);
    const saltBefore = (await store.load())!.kdf.salt;
    await expect(vault.changePassphrase('nope', 'new')).rejects.toBeInstanceOf(WrongPassphraseError);
    await vault.changePassphrase('old', 'new');
    expect((await store.load())!.kdf.salt).not.toEqual(saltBefore);
    expect(vault.get()).toEqual(stored);
    // Later saves use the new key.
    await vault.set({ ...stored, memory: [] });
    vault.lock();
    await expect(vault.unlock('old')).rejects.toBeInstanceOf(WrongPassphraseError);
    await vault.unlock('new');
    expect(vault.get()).toEqual({ ...stored, memory: [] });
  });

  it('honours envelope parameters: a file written with other iterations unlocks and keeps them on save', async () => {
    const store = new MemoryStore();
    const writer = Vault.open<StoredHousehold>(store, { iterations: 3000 });
    await writer.create('pw', stored);
    expect((await store.load())!.kdf.iterations).toBe(3000);
    const reader = Vault.open<StoredHousehold>(store, { iterations: 600_000 });
    await reader.unlock('pw');
    await reader.set(stored);
    // Existing key and salt are kept on write-through; iterations only change with the key (changePassphrase).
    expect((await store.load())!.kdf.iterations).toBe(3000);
    await reader.changePassphrase('pw', 'pw2');
    expect((await store.load())!.kdf.iterations).toBe(600_000);
    expect(parseEnvelope(await store.export()).app.schemaVersion).toBe(1);
  }, 20_000);

  it('a failed save rolls the in-memory value back and rethrows', async () => {
    const store = new MemoryStore();
    const vault = Vault.open<StoredHousehold>(store, FAST);
    await vault.create('pw', stored);
    const boom = new Error('disk full');
    store.save = async () => {
      throw boom;
    };
    await expect(vault.set({ ...stored, memory: [] })).rejects.toBe(boom);
    expect(vault.get()).toEqual(stored);
  });

  it('rejects values that are not JSON-serialisable', async () => {
    const vault = Vault.open<unknown>(new MemoryStore(), FAST);
    await vault.create('pw', { ok: true });
    await expect(vault.set(undefined)).rejects.toThrow(/not JSON-serialisable/);
    await expect(vault.set({ n: 1n })).rejects.toThrow(/not JSON-serialisable/);
    expect(vault.get()).toEqual({ ok: true });
  });

  it('onChange reports unlock, set, import and lock; unsubscribe stops it', async () => {
    const vault = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    const events: string[] = [];
    const off = vault.onChange((e: VaultEvent<StoredHousehold>) => events.push(e.type));
    await vault.create('pw', stored);
    await vault.set(stored);
    vault.lock();
    vault.lock(); // idempotent, no second event
    await vault.unlock('pw');
    const other = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    await other.create('pw', stored);
    await vault.importFile(await other.exportFile(), 'pw');
    expect(events).toEqual(['unlock', 'set', 'lock', 'unlock', 'import']);
    off();
    vault.lock();
    expect(events).toHaveLength(5);
  });

  it('a 5 MB household round-trips through the vault and the browser store', async () => {
    const store = new BrowserStore({ indexedDB: new IDBFactory() });
    const vault = Vault.open<{ blob: string }>(store, FAST);
    const blob = 'x'.repeat(5 * 1024 * 1024);
    await vault.create('pw', { blob });
    vault.lock();
    await vault.unlock('pw');
    expect(vault.get().blob.length).toBe(blob.length);
    expect(vault.get().blob).toBe(blob);
    const fresh = Vault.open<{ blob: string }>(new MemoryStore(), FAST);
    await fresh.importFile(await vault.exportFile(), 'pw');
    expect(fresh.get().blob === blob).toBe(true);
  }, 30_000);
});

describe('autoLock', () => {
  interface FakeTimers {
    now: () => number;
    setTimer: (cb: () => void, ms: number) => unknown;
    clearTimer: (h: unknown) => void;
    advance: (ms: number) => void;
    pending: () => number;
  }
  function fakeTimers(): FakeTimers {
    let clock = 1_000_000;
    let nextId = 1;
    const timers = new Map<number, { at: number; cb: () => void }>();
    return {
      now: () => clock,
      setTimer: (cb, ms) => {
        const id = nextId++;
        timers.set(id, { at: clock + ms, cb });
        return id;
      },
      clearTimer: (h) => {
        timers.delete(h as number);
      },
      advance(ms) {
        const target = clock + ms;
        for (;;) {
          const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
          if (!due) break;
          clock = due[1].at;
          timers.delete(due[0]);
          due[1].cb();
        }
        clock = target;
      },
      pending: () => timers.size,
    };
  }

  it('locks after the inactivity window and get() then throws LockedError', async () => {
    const t = fakeTimers();
    const vault = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    await vault.create('pw', stored);
    const guard = autoLock(vault, { afterMs: 10 * 60_000, now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(guard.remainingMs()).toBe(600_000);
    t.advance(9 * 60_000);
    expect(vault.locked).toBe(false);
    t.advance(60_000);
    expect(vault.locked).toBe(true);
    expect(() => vault.get()).toThrow(LockedError);
    expect(guard.remainingMs()).toBeNull();
    expect(t.pending()).toBe(0);
  });

  it('activity (touch, set) restarts the countdown; unlock arms it again; stop disarms', async () => {
    const t = fakeTimers();
    const vault = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    const guard = autoLock(vault, { afterMs: 1000, now: t.now, setTimer: t.setTimer, clearTimer: t.clearTimer });
    expect(guard.remainingMs()).toBeNull(); // nothing to lock yet
    await vault.create('pw', stored);
    t.advance(800);
    guard.touch();
    t.advance(800);
    expect(vault.locked).toBe(false);
    await vault.set(stored);
    t.advance(999);
    expect(vault.locked).toBe(false);
    t.advance(1);
    expect(vault.locked).toBe(true);

    await vault.unlock('pw');
    expect(guard.remainingMs()).toBe(1000);
    guard.stop();
    t.advance(5000);
    expect(vault.locked).toBe(false);
    expect(t.pending()).toBe(0);
  });

  it('a timer that fires early (clock skew) reschedules for the remainder instead of locking', async () => {
    const t = fakeTimers();
    let clock = 0;
    const vault = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    await vault.create('pw', stored);
    const fired: (() => void)[] = [];
    autoLock(vault, { afterMs: 1000, now: () => clock, setTimer: (cb) => (fired.push(cb), fired.length), clearTimer: () => undefined });
    clock = 400;
    fired[0]!(); // fired early
    expect(vault.locked).toBe(false);
    expect(fired).toHaveLength(2);
    clock = 1000;
    fired[1]!();
    expect(vault.locked).toBe(true);
    void t;
  });

  it('rejects a non-positive window', async () => {
    const vault = Vault.open<StoredHousehold>(new MemoryStore(), FAST);
    expect(() => autoLock(vault, { afterMs: 0 })).toThrow(RangeError);
  });
});

describe('Vault: lock during an in-flight write', () => {
  it('a lock() that lands before set() resolves leaves a saved envelope the passphrase still opens', async () => {
    const store = new MemoryStore();
    const vault = Vault.open<StoredHousehold>(store, FAST);
    await vault.create('pw', stored);
    const edited: StoredHousehold = { ...stored, memory: [...stored.memory, { key: 'goal', value: 'locked mid-write' }] };
    const events: VaultEvent<StoredHousehold>['type'][] = [];
    vault.onChange((e) => events.push(e.type));

    const pending = vault.set(edited);
    vault.lock(); // zeroes the salt and check the write was reading
    expect(vault.locked).toBe(true);
    await pending;

    // the envelope on disk carries the real salt and check, not zeroes, and opens with the passphrase
    const envelope = parseEnvelope(await store.export());
    expect(envelope.kdf.salt.some((b) => b !== 0)).toBe(true);
    expect(envelope.kdf.check.some((b) => b !== 0)).toBe(true);
    const again = Vault.open<StoredHousehold>(store, FAST);
    await again.unlock('pw');
    expect(again.get()).toEqual(edited);
    // no listener saw plaintext after the lock
    expect(events).toEqual(['lock']);
  });
});
