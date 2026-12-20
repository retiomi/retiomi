import { describe, expect, it } from 'vitest';
import { DEFAULT_KDF_ITERATIONS, decrypt, encrypt } from '../src/crypto.js';
import { IntegrityError, WrongPassphraseError } from '../src/errors.js';
import { ENVELOPE_FORMAT, ENVELOPE_VERSION } from '../src/envelope.js';
import { FAST, utf8 } from './fixture.js';

describe('crypto', () => {
  it('round-trips bytes with the default parameters', async () => {
    const plaintext = utf8.encode('Household A, plain words');
    const envelope = await encrypt(plaintext, 'correct horse');
    expect(envelope.format).toBe(ENVELOPE_FORMAT);
    expect(envelope.version).toBe(ENVELOPE_VERSION);
    expect(envelope.kdf.iterations).toBe(DEFAULT_KDF_ITERATIONS);
    expect(envelope.kdf.salt.length).toBe(16);
    expect(envelope.nonce.length).toBe(12);
    expect(envelope.ciphertext.length).toBe(plaintext.length + 16);
    expect(await decrypt(envelope, 'correct horse')).toEqual(plaintext);
  });

  it('a wrong passphrase throws WrongPassphraseError and never returns bytes', async () => {
    const envelope = await encrypt(utf8.encode('secret'), 'right', FAST);
    await expect(decrypt(envelope, 'wrong')).rejects.toBeInstanceOf(WrongPassphraseError);
    await expect(decrypt(envelope, 'Right')).rejects.toBeInstanceOf(WrongPassphraseError);
    await expect(decrypt(envelope, 'right ')).rejects.toBeInstanceOf(WrongPassphraseError);
  });

  it('rejects an empty passphrase', async () => {
    await expect(encrypt(utf8.encode('x'), '', FAST)).rejects.toThrow(/passphrase must be a non-empty string/);
  });

  it('flipping one ciphertext byte fails authentication with IntegrityError', async () => {
    const envelope = await encrypt(utf8.encode('Household A balance sheet'), 'pw', FAST);
    for (const index of [0, 7, envelope.ciphertext.length - 1]) {
      const tampered = { ...envelope, ciphertext: envelope.ciphertext.slice() };
      tampered.ciphertext[index] = (tampered.ciphertext[index] ?? 0) ^ 0x01;
      await expect(decrypt(tampered, 'pw')).rejects.toBeInstanceOf(IntegrityError);
    }
  });

  it('changing a header field the ciphertext is bound to fails authentication', async () => {
    const envelope = await encrypt(utf8.encode('x'), 'pw', { ...FAST, schemaVersion: 1 });
    await expect(decrypt({ ...envelope, app: { schemaVersion: 2 } }, 'pw')).rejects.toBeInstanceOf(IntegrityError);
  });

  it('every save uses a fresh salt and nonce', async () => {
    const a = await encrypt(utf8.encode('same'), 'pw', FAST);
    const b = await encrypt(utf8.encode('same'), 'pw', FAST);
    expect(a.nonce).not.toEqual(b.nonce);
    expect(a.kdf.salt).not.toEqual(b.kdf.salt);
    expect(a.ciphertext).not.toEqual(b.ciphertext);
  });

  it('honours the iteration count recorded in the envelope', async () => {
    const envelope = await encrypt(utf8.encode('params'), 'pw', { iterations: 2345 });
    expect(envelope.kdf.iterations).toBe(2345);
    expect(await decrypt(envelope, 'pw')).toEqual(utf8.encode('params'));
    // A different iteration count derives a different key: the envelope's own value is what is used.
    await expect(decrypt({ ...envelope, kdf: { ...envelope.kdf, iterations: 2346 } }, 'pw')).rejects.toBeInstanceOf(WrongPassphraseError);
  });

  it('records createdOn from the injected clock', async () => {
    const envelope = await encrypt(utf8.encode('x'), 'pw', { ...FAST, now: () => '2026-11-02T10:00:00.000Z' });
    expect(envelope.createdOn).toBe('2026-11-02T10:00:00.000Z');
  });
});
