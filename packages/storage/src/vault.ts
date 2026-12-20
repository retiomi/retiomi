// The one class the app uses. A Vault wraps an adapter and holds, while unlocked, the derived key and the
// decrypted household in memory. Every `set` encrypts and saves immediately (write-through). `lock` drops
// the key and the plaintext. The plaintext type T is whatever JSON-serialisable object the app defines
// (the Plan plus memory and decisions); the vault never inspects it.

import type { StorageAdapter } from './adapter.js';
import { AlreadyInitialisedError, LockedError, NoStoredDataError, StorageError, WrongPassphraseError } from './errors.js';
import {
  DEFAULT_KDF_ITERATIONS,
  DEFAULT_SCHEMA_VERSION,
  decryptWithKey,
  deriveKey,
  encryptWithKey,
  newKdfSettings,
  type DerivedKey,
  type KdfSettings,
} from './crypto.js';
import { parseEnvelope, type Envelope } from './envelope.js';

export type VaultEvent<T> =
  | { type: 'unlock'; value: T }
  | { type: 'set'; value: T }
  | { type: 'import'; value: T }
  | { type: 'lock' };

export type VaultListener<T> = (event: VaultEvent<T>) => void;

export interface VaultOptions {
  /** PBKDF2 iterations for new keys (create, changePassphrase). Default 600,000. Lower only in tests. */
  iterations?: number;
  /** Recorded in every envelope this vault writes. */
  schemaVersion?: number;
  /** Clock for envelope `createdOn`. */
  now?: () => string;
}

interface Unlocked<T> {
  key: DerivedKey;
  kdf: KdfSettings;
  value: T;
}

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder();

function encodeValue(value: unknown): Uint8Array {
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch (error) {
    throw new StorageError('set', `value is not JSON-serialisable: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (json === undefined) throw new StorageError('set', 'value is not JSON-serialisable (undefined)');
  return utf8.encode(json);
}

function decodeValue<T>(operation: string, bytes: Uint8Array): T {
  try {
    return JSON.parse(utf8Decoder.decode(bytes)) as T;
  } catch (error) {
    throw new StorageError(operation, `decrypted household is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export class Vault<T> {
  private state: Unlocked<T> | null = null;
  private readonly listeners = new Set<VaultListener<T>>();
  private readonly iterations: number;
  private readonly schemaVersion: number;
  private readonly now: () => string;

  private constructor(
    readonly adapter: StorageAdapter,
    options: VaultOptions,
  ) {
    this.iterations = options.iterations ?? DEFAULT_KDF_ITERATIONS;
    this.schemaVersion = options.schemaVersion ?? DEFAULT_SCHEMA_VERSION;
    this.now = options.now ?? (() => new Date().toISOString());
  }

  /** A locked vault over the adapter. Nothing is read until `unlock`, `create` or `exists`. */
  static open<T>(adapter: StorageAdapter, options: VaultOptions = {}): Vault<T> {
    return new Vault<T>(adapter, options);
  }

  get locked(): boolean {
    return this.state === null;
  }

  /** Whether the adapter already holds a household (decides between `unlock` and `create` on start-up). */
  async exists(): Promise<boolean> {
    return (await this.adapter.load()) !== null;
  }

  /** First run: derive a fresh key from the passphrase and save `initial`. Refuses to overwrite an existing household. */
  async create(passphrase: string, initial: T): Promise<void> {
    if (await this.exists()) throw new AlreadyInitialisedError('create');
    const kdf = newKdfSettings(this.iterations);
    const key = await deriveKey(passphrase, kdf);
    this.state = { key, kdf, value: initial };
    await this.persist('create');
    this.emit({ type: 'unlock', value: initial });
  }

  /** Loads the envelope, derives the key from its recorded parameters, decrypts into memory. */
  async unlock(passphrase: string): Promise<void> {
    const envelope = await this.adapter.load();
    if (!envelope) throw new NoStoredDataError('unlock');
    const value = await this.decryptInto(envelope, passphrase, 'unlock');
    this.emit({ type: 'unlock', value });
  }

  private async decryptInto(envelope: Envelope, passphrase: string, operation: string): Promise<T> {
    const opened = await this.decrypt(envelope, passphrase, operation);
    this.state = opened;
    return opened.value;
  }

  /** Decrypts an envelope without touching the vault's state or storage. */
  private async decrypt(envelope: Envelope, passphrase: string, operation: string): Promise<{ key: Awaited<ReturnType<typeof deriveKey>>; kdf: KdfSettings; value: T }> {
    const kdf: KdfSettings = { iterations: envelope.kdf.iterations, salt: envelope.kdf.salt };
    const key = await deriveKey(passphrase, kdf);
    const plaintext = await decryptWithKey(envelope, key);
    try {
      return { key, kdf, value: decodeValue<T>(operation, plaintext) };
    } finally {
      plaintext.fill(0);
    }
  }

  /** The in-memory household. Throws LockedError when locked. */
  get(): T {
    if (!this.state) throw new LockedError('get');
    return this.state.value;
  }

  /**
   * Replaces the household, encrypts and saves before resolving. A lock() that lands while the write is in flight
   * cannot corrupt it: the write holds its own reference to the unlocked state and encryptWithKey copies the salt
   * and check before its first await. The 'set' event is not emitted once the vault has been locked meanwhile, so
   * no listener sees plaintext after a lock.
   */
  async set(value: T): Promise<void> {
    const state = this.state;
    if (!state) throw new LockedError('set');
    const previous = state.value;
    state.value = value;
    try {
      await this.persist('set', state);
    } catch (error) {
      state.value = previous;
      throw error;
    }
    if (this.state === state) this.emit({ type: 'set', value });
  }

  /** Drops the key and the plaintext. The key is a non-extractable CryptoKey; dropping the reference is all the platform allows. */
  lock(): void {
    if (!this.state) return;
    this.state.kdf.salt.fill(0);
    this.state.key.check.fill(0);
    this.state = null;
    this.emit({ type: 'lock' });
  }

  /** The stored encrypted record as file bytes. Works locked or unlocked: it needs no key. */
  exportFile(): Promise<Uint8Array> {
    return this.adapter.export();
  }

  /**
   * Replaces the stored household with the file's contents and unlocks it. The passphrase must open the
   * file; a wrong one changes nothing. Overwrites whatever is stored: the caller confirms with the user and
   * offers an export first (CONVENTIONS 9). `check` reads the decrypted contents and throws to refuse them; a refused
   * file, like a wrong passphrase or a failed write, changes neither what is stored nor what is unlocked (issue 16).
   */
  async importFile(bytes: Uint8Array, passphrase: string, check?: (value: T) => void): Promise<void> {
    const envelope = parseEnvelope(bytes);
    const opened = await this.decrypt(envelope, passphrase, 'import');
    check?.(opened.value);
    await this.adapter.import(bytes);
    this.state = opened;
    this.emit({ type: 'import', value: opened.value });
  }

  /** Verifies the old passphrase against the stored envelope, then re-encrypts under a new salt and key. */
  async changePassphrase(oldPassphrase: string, newPassphrase: string): Promise<void> {
    if (!this.state) throw new LockedError('changePassphrase');
    const oldKey = await deriveKey(oldPassphrase, this.state.kdf);
    if (!sameCheck(oldKey.check, this.state.key.check)) throw new WrongPassphraseError('changePassphrase');
    const kdf = newKdfSettings(this.iterations);
    const key = await deriveKey(newPassphrase, kdf);
    const previous = { key: this.state.key, kdf: this.state.kdf };
    this.state.key = key;
    this.state.kdf = kdf;
    try {
      await this.persist('changePassphrase');
    } catch (error) {
      this.state.key = previous.key;
      this.state.kdf = previous.kdf;
      throw error;
    }
  }

  onChange(listener: VaultListener<T>): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private async persist(operation: string, state: Unlocked<T> | null = this.state): Promise<void> {
    if (!state) throw new LockedError(operation);
    const plaintext = encodeValue(state.value);
    try {
      const envelope = await encryptWithKey(plaintext, state.key, state.kdf, { schemaVersion: this.schemaVersion, now: this.now });
      await this.adapter.save(envelope);
    } finally {
      plaintext.fill(0);
    }
  }

  private emit(event: VaultEvent<T>): void {
    for (const listener of this.listeners) listener(event);
  }
}

function sameCheck(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}
