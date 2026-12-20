import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { BrowserStore, DB_NAME, RECORD_KEY, STORE_NAME } from '../src/browser.js';
import { decrypt, encrypt } from '../src/crypto.js';
import { NoStoredDataError, StorageError, WrongPassphraseError } from '../src/errors.js';
import { parseEnvelope, serialiseEnvelope } from '../src/envelope.js';
import { DISTINCTIVE, FAST, stored, utf8 } from './fixture.js';

const decoder = new TextDecoder();

function fresh(): { store: BrowserStore; idb: IDBFactory } {
  const idb = new IDBFactory();
  return { store: new BrowserStore({ indexedDB: idb }), idb };
}

/** Reads the raw record straight out of IndexedDB, bypassing the adapter. */
function rawRecord(idb: IDBFactory): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const open = idb.open(DB_NAME, 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(RECORD_KEY);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        db.close();
        resolve(req.result);
      };
    };
  });
}

describe('BrowserStore over IndexedDB', () => {
  it('starts empty', async () => {
    const { store } = fresh();
    expect(await store.load()).toBeNull();
    expect(await store.info()).toEqual({ bytes: 0, updatedOn: null });
    await expect(store.export()).rejects.toBeInstanceOf(NoStoredDataError);
  });

  it('criterion 23: the plan round-trips through the store and the export file byte for byte (default KDF)', async () => {
    const { store } = fresh();
    const plaintext = utf8.encode(JSON.stringify(stored));
    const envelope = await encrypt(plaintext, 'household passphrase');
    await store.save(envelope);

    const loaded = await store.load();
    expect(loaded).toEqual(envelope);
    expect(await decrypt(loaded!, 'household passphrase')).toEqual(plaintext);

    const file = await store.export();
    expect(file).toEqual(serialiseEnvelope(envelope));
    expect(await decrypt(parseEnvelope(file), 'household passphrase')).toEqual(plaintext);
    expect(JSON.parse(decoder.decode(await decrypt(parseEnvelope(file), 'household passphrase')))).toEqual(stored);
  });

  it('criterion 23: a wrong passphrase fails cleanly and leaves the store intact', async () => {
    const { store } = fresh();
    const envelope = await encrypt(utf8.encode(JSON.stringify(stored)), 'right', FAST);
    await store.save(envelope);
    const before = await store.export();
    await expect(decrypt((await store.load())!, 'wrong')).rejects.toBeInstanceOf(WrongPassphraseError);
    expect(await store.export()).toEqual(before);
    expect(await store.load()).toEqual(envelope);
  });

  it('export then import into a fresh store reproduces the plaintext', async () => {
    const a = fresh();
    await a.store.save(await encrypt(utf8.encode(JSON.stringify(stored)), 'pw', FAST));
    const file = await a.store.export();

    const b = fresh();
    await b.store.import(file);
    expect(await b.store.export()).toEqual(file);
    const plaintext = await decrypt((await b.store.load())!, 'pw');
    expect(JSON.parse(decoder.decode(plaintext))).toEqual(stored);
  });

  it('criterion 23a (browser half): the raw IndexedDB record holds no plaintext fragment', async () => {
    const { store, idb } = fresh();
    const json = JSON.stringify(stored);
    expect(json).toContain(DISTINCTIVE);
    await store.save(await encrypt(utf8.encode(json), 'pw', FAST));

    const raw = (await rawRecord(idb)) as { bytes: Uint8Array; updatedOn: string };
    expect(raw.bytes).toBeInstanceOf(Uint8Array);
    const text = decoder.decode(raw.bytes);
    for (const fragment of [DISTINCTIVE, 'Household A', 'brokerage', 'person-1', '2400000', 'us/ca/fremont', 'piaMonthly']) {
      expect(text, fragment).not.toContain(fragment);
    }
    // The whole record is the serialised envelope, so searching its JSON string is searching every stored byte.
    expect(Object.keys(raw).sort()).toEqual(['bytes', 'updatedOn']);
    expect(text.startsWith('planner-encrypted v1\n')).toBe(true);
  });

  it('import refuses a non-envelope and keeps what was there', async () => {
    const { store } = fresh();
    const envelope = await encrypt(utf8.encode('x'), 'pw', FAST);
    await store.save(envelope);
    await expect(store.import(utf8.encode('garbage'))).rejects.toThrow(/first line must be/);
    expect(await store.load()).toEqual(envelope);
  });

  it('info reports size and the injected clock; clear empties the store', async () => {
    const idb = new IDBFactory();
    let tick = 0;
    const store = new BrowserStore({ indexedDB: idb, now: () => `2026-11-02T00:00:0${tick++}.000Z` });
    const envelope = await encrypt(utf8.encode('x'), 'pw', FAST);
    await store.save(envelope);
    expect(await store.info()).toEqual({ bytes: serialiseEnvelope(envelope).length, updatedOn: '2026-11-02T00:00:00.000Z' });
    await store.save(envelope);
    expect((await store.info()).updatedOn).toBe('2026-11-02T00:00:01.000Z');
    await store.clear();
    expect(await store.load()).toBeNull();
    expect(await store.info()).toEqual({ bytes: 0, updatedOn: null });
  });

  it('errors name the operation', async () => {
    const idb = new IDBFactory();
    const store = new BrowserStore({ indexedDB: idb });
    // Plant a record with the wrong shape straight into the database.
    await store.save(await encrypt(utf8.encode('x'), 'pw', FAST));
    await new Promise<void>((resolve, reject) => {
      const open = idb.open(DB_NAME, 1);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const tx = open.result.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ wrong: true }, RECORD_KEY);
        tx.oncomplete = () => {
          open.result.close();
          resolve();
        };
      };
    });
    const error = await store.load().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).operation).toBe('load');
    expect((error as Error).message).toMatch(/^load: IndexedDB record "current" has an unexpected shape/);
    expect(() => new BrowserStore({ indexedDB: undefined as unknown as IDBFactory })).toThrow(/IndexedDB is not available/);
  });

  it('a 5 MB payload round-trips', async () => {
    const { store } = fresh();
    const big = new Uint8Array(5 * 1024 * 1024);
    for (let i = 0; i < big.length; i++) big[i] = (i * 31 + 7) & 0xff;
    await store.save(await encrypt(big, 'pw', FAST));
    const file = await store.export();
    const b = fresh();
    await b.store.import(file);
    const back = await decrypt((await b.store.load())!, 'pw');
    expect(back.length).toBe(big.length);
    // a byte compare, not a deep toEqual: toEqual on two 5 MB arrays held the event loop for seconds (issue 148)
    expect(Buffer.compare(Buffer.from(back), Buffer.from(big))).toBe(0);
  }, 30_000);
});
