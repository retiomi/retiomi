// In-memory adapter: for tests and for a "try without saving" mode where nothing persists past the tab.

import type { StorageAdapter, StorageInfo } from './adapter.js';
import { NoStoredDataError } from './errors.js';
import { parseEnvelope, serialiseEnvelope, type Envelope } from './envelope.js';

export interface MemoryStoreOptions {
  now?: () => string;
}

export class MemoryStore implements StorageAdapter {
  private record: { bytes: Uint8Array; updatedOn: string } | null = null;
  private readonly now: () => string;

  constructor(options: MemoryStoreOptions = {}) {
    this.now = options.now ?? (() => new Date().toISOString());
  }

  async load(): Promise<Envelope | null> {
    return this.record ? parseEnvelope(this.record.bytes) : null;
  }

  async save(envelope: Envelope): Promise<void> {
    this.record = { bytes: serialiseEnvelope(envelope), updatedOn: this.now() };
  }

  async export(): Promise<Uint8Array> {
    if (!this.record) throw new NoStoredDataError('export');
    return this.record.bytes.slice();
  }

  async import(bytes: Uint8Array): Promise<void> {
    parseEnvelope(bytes); // fail loudly before anything is replaced
    this.record = { bytes: bytes.slice(), updatedOn: this.now() };
  }

  /** See StorageAdapter.clear: only after the user has confirmed. */
  async clear(): Promise<void> {
    this.record = null;
  }

  async info(): Promise<StorageInfo> {
    return this.record ? { bytes: this.record.bytes.length, updatedOn: this.record.updatedOn } : { bytes: 0, updatedOn: null };
  }
}
