// The storage-adapter interface (spec D1, Decision 28). An adapter stores and returns encrypted envelopes
// and never sees plaintext or a key. The browser adapter over IndexedDB is the only one shipped in phase 1;
// a hosted adapter can sit behind this same interface later.

import type { Envelope } from './envelope.js';

export interface StorageInfo {
  /** Size of the stored encrypted record in bytes; 0 when nothing is stored. */
  bytes: number;
  /** ISO 8601 time of the last save or import; null when nothing is stored. */
  updatedOn: string | null;
}

export interface StorageAdapter {
  /** The current envelope, or null on first run. */
  load(): Promise<Envelope | null>;
  /** Replaces the stored envelope. */
  save(envelope: Envelope): Promise<void>;
  /** The stored record as export-file bytes (magic line + JSON). Throws NoStoredDataError when empty. */
  export(): Promise<Uint8Array>;
  /** Validates the bytes as an envelope and replaces the stored record with them. Overwrites: the caller confirms with the user first (CONVENTIONS 9). */
  import(bytes: Uint8Array): Promise<void>;
  /**
   * Removes the stored record. Irreversible. Call only after the user has explicitly confirmed in the
   * interface and has been offered an export first (CONVENTIONS 9); this method does not ask.
   */
  clear(): Promise<void>;
  info(): Promise<StorageInfo>;
}
