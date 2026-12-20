// Passphrase -> key -> AES-GCM, on WebCrypto only (globalThis.crypto; the same API in Node 22 and the browser).
//
// Key schedule: PBKDF2-SHA256 (600,000 iterations by default, random 16-byte salt) stretches the passphrase
// into 32 bytes of master material. HKDF-SHA256 then splits that into two independent outputs: the AES-GCM
// 256 key (info "planner/aes-gcm") and a 32-byte check value (info "planner/check") stored in the envelope.
// On decrypt the check value is compared first: a mismatch is a wrong passphrase, reported as
// WrongPassphraseError before any decryption is attempted. A matching check followed by a GCM failure means
// the ciphertext or its bound header was altered, reported as IntegrityError. The two never return garbage.
// The header (format, version, kdf name/hash/iterations, cipher, schemaVersion) is bound as additional
// authenticated data, so changing any of those fields in the file also fails authentication.

import { IntegrityError, StorageError, WrongPassphraseError } from './errors.js';
import {
  ENVELOPE_FORMAT,
  ENVELOPE_VERSION,
  MAX_KDF_ITERATIONS,
  MIN_SALT_BYTES,
  NONCE_BYTES,
  type Envelope,
  type KdfParams,
} from './envelope.js';

export const DEFAULT_KDF_ITERATIONS = 600_000;
export const DEFAULT_SCHEMA_VERSION = 1;

const utf8 = new TextEncoder();

function webcrypto(): Crypto {
  const c = globalThis.crypto;
  if (!c || !c.subtle) throw new StorageError('crypto', 'WebCrypto (globalThis.crypto.subtle) is not available');
  return c;
}

export function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length);
  webcrypto().getRandomValues(out);
  return out;
}

/** The unlocked key material a vault keeps while open. `aesKey` is non-extractable. */
export interface DerivedKey {
  aesKey: CryptoKey;
  check: Uint8Array;
}

export interface KdfSettings {
  iterations: number;
  salt: Uint8Array;
}

export function newKdfSettings(iterations: number = DEFAULT_KDF_ITERATIONS): KdfSettings {
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_KDF_ITERATIONS) {
    throw new StorageError('deriveKey', `iterations must be an integer between 1 and ${MAX_KDF_ITERATIONS}, got ${iterations}`);
  }
  return { iterations, salt: randomBytes(MIN_SALT_BYTES) };
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  // WebCrypto wants a BufferSource backed by a plain ArrayBuffer; copy so a view over a shared buffer is safe.
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  return copy.buffer;
}

export async function deriveKey(passphrase: string, kdf: KdfSettings): Promise<DerivedKey> {
  if (typeof passphrase !== 'string' || passphrase.length === 0) {
    throw new StorageError('deriveKey', 'passphrase must be a non-empty string');
  }
  const subtle = webcrypto().subtle;
  const passKey = await subtle.importKey('raw', toBuffer(utf8.encode(passphrase)), 'PBKDF2', false, ['deriveBits']);
  const masterBits = new Uint8Array(
    await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: toBuffer(kdf.salt), iterations: kdf.iterations }, passKey, 256),
  );
  try {
    const hkdfKey = await subtle.importKey('raw', toBuffer(masterBits), 'HKDF', false, ['deriveKey', 'deriveBits']);
    const aesKey = await subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: toBuffer(kdf.salt), info: toBuffer(utf8.encode('planner/aes-gcm')) },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
    const check = new Uint8Array(
      await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: toBuffer(kdf.salt), info: toBuffer(utf8.encode('planner/check')) }, hkdfKey, 256),
    );
    return { aesKey, check };
  } finally {
    masterBits.fill(0);
  }
}

export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

interface HeaderFields {
  iterations: number;
  schemaVersion: number;
}

function additionalData(h: HeaderFields): ArrayBuffer {
  return toBuffer(utf8.encode(`${ENVELOPE_FORMAT}|v${ENVELOPE_VERSION}|PBKDF2|SHA-256|${h.iterations}|AES-GCM-256|schema${h.schemaVersion}`));
}

export interface EncryptOptions {
  /** PBKDF2 iterations; default 600,000. Lower only in tests. */
  iterations?: number;
  /** Plaintext schema version recorded in the envelope. */
  schemaVersion?: number;
  /** Clock for `createdOn`; default `new Date().toISOString()`. */
  now?: () => string;
}

/**
 * Encrypts with an already-derived key (write-through saves reuse the salt and key; the nonce is always fresh).
 * Every byte array the envelope needs (salt, check, plaintext) is copied before the first await: a Vault.lock()
 * that zeroes the caller's salt and check while the cipher runs must not reach the saved envelope.
 */
export async function encryptWithKey(
  plaintext: Uint8Array,
  key: DerivedKey,
  kdf: KdfSettings,
  options: Pick<EncryptOptions, 'schemaVersion' | 'now'> = {},
): Promise<Envelope> {
  const schemaVersion = options.schemaVersion ?? DEFAULT_SCHEMA_VERSION;
  const iterations = kdf.iterations;
  const salt = kdf.salt.slice();
  const check = key.check.slice();
  const aesKey = key.aesKey;
  const nonce = randomBytes(NONCE_BYTES);
  const plaintextBuffer = toBuffer(plaintext);
  const ciphertext = new Uint8Array(
    await webcrypto().subtle.encrypt({ name: 'AES-GCM', iv: toBuffer(nonce), additionalData: additionalData({ iterations, schemaVersion }), tagLength: 128 }, aesKey, plaintextBuffer),
  );
  const params: KdfParams = { name: 'PBKDF2', hash: 'SHA-256', iterations, salt, check };
  return {
    format: ENVELOPE_FORMAT,
    version: ENVELOPE_VERSION,
    kdf: params,
    cipher: 'AES-GCM-256',
    nonce,
    ciphertext,
    createdOn: (options.now ?? (() => new Date().toISOString()))(),
    app: { schemaVersion },
  };
}

/** Fresh salt, fresh key, fresh nonce. */
export async function encrypt(plaintext: Uint8Array, passphrase: string, options: EncryptOptions = {}): Promise<Envelope> {
  const kdf = newKdfSettings(options.iterations);
  const key = await deriveKey(passphrase, kdf);
  return encryptWithKey(plaintext, key, kdf, options);
}

/** Decrypts with a key already derived for this envelope's salt and iterations. */
export async function decryptWithKey(envelope: Envelope, key: DerivedKey): Promise<Uint8Array> {
  if (!constantTimeEqual(envelope.kdf.check, key.check)) throw new WrongPassphraseError();
  try {
    return new Uint8Array(
      await webcrypto().subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toBuffer(envelope.nonce),
          additionalData: additionalData({ iterations: envelope.kdf.iterations, schemaVersion: envelope.app.schemaVersion }),
          tagLength: 128,
        },
        key.aesKey,
        toBuffer(envelope.ciphertext),
      ),
    );
  } catch {
    throw new IntegrityError();
  }
}

/** Derives the key from the envelope's own parameters, then decrypts. Wrong passphrase -> WrongPassphraseError. */
export async function decrypt(envelope: Envelope, passphrase: string): Promise<Uint8Array> {
  const key = await deriveKey(passphrase, { iterations: envelope.kdf.iterations, salt: envelope.kdf.salt });
  return decryptWithKey(envelope, key);
}
