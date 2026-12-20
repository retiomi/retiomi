// Browser adapter over IndexedDB. Database "planner", one object store "household", one record under the
// key "current" holding the serialised envelope bytes plus the time they were written. The record is the
// export file byte for byte, so what is on disk is exactly what a backup contains and never plaintext.
// Works in the browser and under fake-indexeddb in tests (pass the factory in).

import type { StorageAdapter, StorageInfo } from './adapter.js';
import { NoStoredDataError, StorageError } from './errors.js';
import { parseEnvelope, serialiseEnvelope, type Envelope } from './envelope.js';

export const DB_NAME = 'planner';
export const DB_VERSION = 1;
export const STORE_NAME = 'household';
export const RECORD_KEY = 'current';

interface StoredRecord {
  bytes: Uint8Array;
  updatedOn: string;
}

export interface BrowserStoreOptions {
  /** Defaults to globalThis.indexedDB. Tests pass `new IDBFactory()` from fake-indexeddb. */
  indexedDB?: IDBFactory;
  dbName?: string;
  now?: () => string;
}

function describe(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  if (error && typeof error === 'object' && 'name' in error && 'message' in error) {
    return `${String((error as { name: unknown }).name)}: ${String((error as { message: unknown }).message)}`;
  }
  return String(error);
}

function requestToPromise<T>(operation: string, request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new StorageError(operation, `IndexedDB request failed: ${describe(request.error)}`));
  });
}

function transactionDone(operation: string, tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(new StorageError(operation, `IndexedDB transaction failed: ${describe(tx.error)}`));
    tx.onabort = () => reject(new StorageError(operation, `IndexedDB transaction aborted: ${describe(tx.error)}`));
  });
}

export class BrowserStore implements StorageAdapter {
  private readonly factory: IDBFactory;
  private readonly dbName: string;
  private readonly now: () => string;

  constructor(options: BrowserStoreOptions = {}) {
    const factory = options.indexedDB ?? globalThis.indexedDB;
    if (!factory) throw new StorageError('BrowserStore', 'IndexedDB is not available in this environment');
    this.factory = factory;
    this.dbName = options.dbName ?? DB_NAME;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  private openDb(operation: string): Promise<IDBDatabase> {
    return new Promise<IDBDatabase>((resolve, reject) => {
      let request: IDBOpenDBRequest;
      try {
        request = this.factory.open(this.dbName, DB_VERSION);
      } catch (error) {
        reject(new StorageError(operation, `IndexedDB open threw: ${describe(error)}`));
        return;
      }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new StorageError(operation, `IndexedDB open failed: ${describe(request.error)}`));
      request.onblocked = () => reject(new StorageError(operation, 'IndexedDB open blocked by another open connection'));
    });
  }

  private async withStore<T>(operation: string, mode: IDBTransactionMode, work: (store: IDBObjectStore) => Promise<T>): Promise<T> {
    const db = await this.openDb(operation);
    try {
      const tx = db.transaction(STORE_NAME, mode);
      const done = transactionDone(operation, tx);
      const result = await work(tx.objectStore(STORE_NAME));
      await done;
      return result;
    } finally {
      db.close();
    }
  }

  private async readRecord(operation: string): Promise<StoredRecord | null> {
    const raw = await this.withStore(operation, 'readonly', (store) => requestToPromise<unknown>(operation, store.get(RECORD_KEY)));
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== 'object' || !(('bytes' in raw) && (raw as StoredRecord).bytes instanceof Uint8Array) || typeof (raw as StoredRecord).updatedOn !== 'string') {
      throw new StorageError(operation, `IndexedDB record "${RECORD_KEY}" has an unexpected shape`);
    }
    return raw as StoredRecord;
  }

  private writeRecord(operation: string, bytes: Uint8Array): Promise<void> {
    const record: StoredRecord = { bytes, updatedOn: this.now() };
    return this.withStore(operation, 'readwrite', async (store) => {
      await requestToPromise(operation, store.put(record, RECORD_KEY));
    });
  }

  async load(): Promise<Envelope | null> {
    const record = await this.readRecord('load');
    return record ? parseEnvelope(record.bytes) : null;
  }

  async save(envelope: Envelope): Promise<void> {
    await this.writeRecord('save', serialiseEnvelope(envelope));
  }

  async export(): Promise<Uint8Array> {
    const record = await this.readRecord('export');
    if (!record) throw new NoStoredDataError('export');
    return record.bytes.slice();
  }

  async import(bytes: Uint8Array): Promise<void> {
    parseEnvelope(bytes); // fail loudly before anything is replaced
    await this.writeRecord('import', bytes.slice());
  }

  /** See StorageAdapter.clear: only after the user has confirmed and been offered an export. */
  async clear(): Promise<void> {
    await this.withStore('clear', 'readwrite', async (store) => {
      await requestToPromise(('clear'), store.delete(RECORD_KEY));
    });
  }

  async info(): Promise<StorageInfo> {
    const record = await this.readRecord('info');
    return record ? { bytes: record.bytes.length, updatedOn: record.updatedOn } : { bytes: 0, updatedOn: null };
  }
}
