// @planner/storage: encrypted local-first storage for the household. See README.md.

export type { StorageAdapter, StorageInfo } from './adapter.js';
export { BrowserStore, DB_NAME, DB_VERSION, RECORD_KEY, STORE_NAME, type BrowserStoreOptions } from './browser.js';
export { MemoryStore, type MemoryStoreOptions } from './memory.js';
export { Vault, type VaultEvent, type VaultListener, type VaultOptions } from './vault.js';
export { autoLock, type AutoLock, type AutoLockOptions } from './autolock.js';
export {
  DEFAULT_KDF_ITERATIONS,
  DEFAULT_SCHEMA_VERSION,
  decrypt,
  decryptWithKey,
  deriveKey,
  encrypt,
  encryptWithKey,
  newKdfSettings,
  randomBytes,
  type DerivedKey,
  type EncryptOptions,
  type KdfSettings,
} from './crypto.js';
export {
  ENVELOPE_FORMAT,
  ENVELOPE_MAGIC,
  ENVELOPE_VERSION,
  MAX_KDF_ITERATIONS,
  envelopeFromJson,
  envelopeToJson,
  parseEnvelope,
  serialiseEnvelope,
  type Envelope,
  type EnvelopeJson,
  type KdfParams,
} from './envelope.js';
export {
  AlreadyInitialisedError,
  EnvelopeFormatError,
  IntegrityError,
  LockedError,
  NoStoredDataError,
  StorageError,
  WrongPassphraseError,
} from './errors.js';
