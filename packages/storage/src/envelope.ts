// The encrypted-file format. One JSON document behind a one-line magic prefix so a user who opens the
// file in a text editor can tell what it is. Binary fields are base64 inside the JSON and Uint8Array in
// memory. Every parameter the decryptor needs (kdf, iterations, salt, nonce, version) travels inside the
// envelope so the defaults can be raised later without breaking files written before.

import { EnvelopeFormatError } from './errors.js';

export const ENVELOPE_FORMAT = 'planner-encrypted' as const;
export const ENVELOPE_VERSION = 1 as const;
/** First line of every export file. */
export const ENVELOPE_MAGIC = `${ENVELOPE_FORMAT} v${ENVELOPE_VERSION}`;

export interface KdfParams {
  name: 'PBKDF2';
  hash: 'SHA-256';
  iterations: number;
  salt: Uint8Array; // 16 bytes or more
  /**
   * 32-byte HKDF-derived check value (see crypto.ts). Lets a wrong passphrase be reported as such instead
   * of as a generic authentication failure. It reveals nothing usable about the AES key.
   */
  check: Uint8Array;
}

export interface Envelope {
  format: typeof ENVELOPE_FORMAT;
  version: typeof ENVELOPE_VERSION;
  kdf: KdfParams;
  cipher: 'AES-GCM-256';
  nonce: Uint8Array; // 12 bytes, fresh for every save
  ciphertext: Uint8Array; // AES-GCM output including the 16-byte tag
  createdOn: string; // ISO 8601, when this ciphertext was written
  app: { schemaVersion: number };
}

/** The JSON shape inside the file. */
export interface EnvelopeJson {
  format: string;
  version: number;
  kdf: { name: string; hash: string; iterations: number; salt: string; check: string };
  cipher: string;
  nonce: string;
  ciphertext: string;
  createdOn: string;
  app: { schemaVersion: number };
}

/** Iteration counts above this are refused at parse time so a hostile file cannot stall the browser. */
export const MAX_KDF_ITERATIONS = 10_000_000;
export const MIN_SALT_BYTES = 16;
export const NONCE_BYTES = 12;
export const GCM_TAG_BYTES = 16;

const utf8 = new TextEncoder();
const utf8Decoder = new TextDecoder('utf-8', { fatal: true });

export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(text: string, path: string): Uint8Array {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4 !== 0) {
    throw new EnvelopeFormatError(path, 'expected base64');
  }
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function envelopeToJson(envelope: Envelope): EnvelopeJson {
  return {
    format: envelope.format,
    version: envelope.version,
    kdf: {
      name: envelope.kdf.name,
      hash: envelope.kdf.hash,
      iterations: envelope.kdf.iterations,
      salt: toBase64(envelope.kdf.salt),
      check: toBase64(envelope.kdf.check),
    },
    cipher: envelope.cipher,
    nonce: toBase64(envelope.nonce),
    ciphertext: toBase64(envelope.ciphertext),
    createdOn: envelope.createdOn,
    app: { schemaVersion: envelope.app.schemaVersion },
  };
}

/** Magic line, newline, JSON, trailing newline. */
export function serialiseEnvelope(envelope: Envelope): Uint8Array {
  return utf8.encode(`${ENVELOPE_MAGIC}\n${JSON.stringify(envelopeToJson(envelope))}\n`);
}

function expectObject(value: unknown, path: string, keys: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new EnvelopeFormatError(path, 'expected an object');
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!keys.includes(key)) throw new EnvelopeFormatError(`${path}.${key}`, 'unknown field');
  }
  for (const key of keys) {
    if (!(key in record)) throw new EnvelopeFormatError(`${path}.${key}`, 'missing');
  }
  return record;
}

function expectString(value: unknown, path: string): string {
  if (typeof value !== 'string') throw new EnvelopeFormatError(path, 'expected a string');
  return value;
}

function expectLiteral<T extends string | number>(value: unknown, path: string, expected: T): T {
  if (value !== expected) throw new EnvelopeFormatError(path, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(value)}`);
  return expected;
}

function expectPositiveInteger(value: unknown, path: string, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    throw new EnvelopeFormatError(path, `expected an integer between 1 and ${max}`);
  }
  return value;
}

/** Validates the JSON shape (closed: unknown fields are errors) and decodes it into an Envelope. */
export function envelopeFromJson(value: unknown): Envelope {
  const root = expectObject(value, 'envelope', ['format', 'version', 'kdf', 'cipher', 'nonce', 'ciphertext', 'createdOn', 'app']);
  expectLiteral(root['format'], 'envelope.format', ENVELOPE_FORMAT);
  if (typeof root['version'] === 'number' && root['version'] > ENVELOPE_VERSION) {
    throw new EnvelopeFormatError('envelope.version', `version ${root['version']} was written by a newer app; this app reads up to ${ENVELOPE_VERSION}`);
  }
  expectLiteral(root['version'], 'envelope.version', ENVELOPE_VERSION);
  const kdf = expectObject(root['kdf'], 'envelope.kdf', ['name', 'hash', 'iterations', 'salt', 'check']);
  expectLiteral(kdf['name'], 'envelope.kdf.name', 'PBKDF2');
  expectLiteral(kdf['hash'], 'envelope.kdf.hash', 'SHA-256');
  const iterations = expectPositiveInteger(kdf['iterations'], 'envelope.kdf.iterations', MAX_KDF_ITERATIONS);
  const salt = fromBase64(expectString(kdf['salt'], 'envelope.kdf.salt'), 'envelope.kdf.salt');
  if (salt.length < MIN_SALT_BYTES) throw new EnvelopeFormatError('envelope.kdf.salt', `expected at least ${MIN_SALT_BYTES} bytes`);
  const check = fromBase64(expectString(kdf['check'], 'envelope.kdf.check'), 'envelope.kdf.check');
  if (check.length !== 32) throw new EnvelopeFormatError('envelope.kdf.check', 'expected 32 bytes');
  expectLiteral(root['cipher'], 'envelope.cipher', 'AES-GCM-256');
  const nonce = fromBase64(expectString(root['nonce'], 'envelope.nonce'), 'envelope.nonce');
  if (nonce.length !== NONCE_BYTES) throw new EnvelopeFormatError('envelope.nonce', `expected ${NONCE_BYTES} bytes`);
  const ciphertext = fromBase64(expectString(root['ciphertext'], 'envelope.ciphertext'), 'envelope.ciphertext');
  if (ciphertext.length < GCM_TAG_BYTES) throw new EnvelopeFormatError('envelope.ciphertext', `expected at least ${GCM_TAG_BYTES} bytes`);
  const createdOn = expectString(root['createdOn'], 'envelope.createdOn');
  if (Number.isNaN(Date.parse(createdOn))) throw new EnvelopeFormatError('envelope.createdOn', 'expected an ISO 8601 date');
  const app = expectObject(root['app'], 'envelope.app', ['schemaVersion']);
  const schemaVersion = expectPositiveInteger(app['schemaVersion'], 'envelope.app.schemaVersion', Number.MAX_SAFE_INTEGER);
  return {
    format: ENVELOPE_FORMAT,
    version: ENVELOPE_VERSION,
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt, check },
    cipher: 'AES-GCM-256',
    nonce,
    ciphertext,
    createdOn,
    app: { schemaVersion },
  };
}

/** Reads an export file. Fails loudly on anything that is not a planner-encrypted v1 file. */
export function parseEnvelope(bytes: Uint8Array): Envelope {
  let text: string;
  try {
    text = utf8Decoder.decode(bytes);
  } catch {
    throw new EnvelopeFormatError('file', 'not UTF-8 text; expected a planner-encrypted file');
  }
  const newline = text.indexOf('\n');
  const firstLine = newline === -1 ? text : text.slice(0, newline);
  if (firstLine.trimEnd() !== ENVELOPE_MAGIC) {
    throw new EnvelopeFormatError('file', `first line must be "${ENVELOPE_MAGIC}"`);
  }
  if (newline === -1) throw new EnvelopeFormatError('file', 'no envelope after the first line');
  let json: unknown;
  try {
    json = JSON.parse(text.slice(newline + 1));
  } catch (error) {
    throw new EnvelopeFormatError('file', `envelope is not valid JSON (${error instanceof Error ? error.message : String(error)})`);
  }
  return envelopeFromJson(json);
}
