import { describe, expect, it } from 'vitest';
import { encrypt } from '../src/crypto.js';
import { EnvelopeFormatError } from '../src/errors.js';
import { ENVELOPE_MAGIC, envelopeToJson, parseEnvelope, serialiseEnvelope } from '../src/envelope.js';
import { FAST, utf8 } from './fixture.js';

const decoder = new TextDecoder();

describe('envelope', () => {
  it('serialises as a magic line followed by JSON and parses back identically', async () => {
    const envelope = await encrypt(utf8.encode('Household A'), 'pw', FAST);
    const bytes = serialiseEnvelope(envelope);
    const text = decoder.decode(bytes);
    expect(text.startsWith(`${ENVELOPE_MAGIC}\n{`)).toBe(true);
    expect(text.endsWith('}\n')).toBe(true);
    const json = JSON.parse(text.slice(text.indexOf('\n') + 1));
    expect(Object.keys(json).sort()).toEqual(['app', 'cipher', 'ciphertext', 'createdOn', 'format', 'kdf', 'nonce', 'version']);
    expect(json.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: FAST.iterations });
    expect(parseEnvelope(bytes)).toEqual(envelope);
  });

  it('refuses bytes that are not a planner file, naming the problem', () => {
    expect(() => parseEnvelope(utf8.encode('hello'))).toThrow(/first line must be "planner-encrypted v1"/);
    expect(() => parseEnvelope(utf8.encode('{"format":"planner-encrypted"}'))).toThrow(EnvelopeFormatError);
    expect(() => parseEnvelope(new Uint8Array([0xff, 0xfe, 0x00]))).toThrow(/not UTF-8/);
    expect(() => parseEnvelope(utf8.encode(`${ENVELOPE_MAGIC}\n`))).toThrow(/not valid JSON/);
    expect(() => parseEnvelope(utf8.encode(`${ENVELOPE_MAGIC}\nnot json`))).toThrow(/not valid JSON/);
  });

  it('is a closed shape: unknown, missing and malformed fields are errors with a path', async () => {
    const envelope = await encrypt(utf8.encode('x'), 'pw', FAST);
    const base = envelopeToJson(envelope);
    const file = (json: unknown): Uint8Array => utf8.encode(`${ENVELOPE_MAGIC}\n${JSON.stringify(json)}`);
    const cases: [unknown, RegExp][] = [
      [{ ...base, extra: 1 }, /envelope\.extra: unknown field/],
      [(() => { const { nonce: _n, ...rest } = base; return rest; })(), /envelope\.nonce: missing/],
      [{ ...base, version: 2 }, /envelope\.version: version 2 was written by a newer app/],
      [{ ...base, version: 0 }, /envelope\.version/],
      [{ ...base, format: 'other' }, /envelope\.format/],
      [{ ...base, kdf: { ...base.kdf, name: 'scrypt' } }, /envelope\.kdf\.name/],
      [{ ...base, kdf: { ...base.kdf, iterations: 1e9 } }, /envelope\.kdf\.iterations: expected an integer between 1 and 10000000/],
      [{ ...base, kdf: { ...base.kdf, iterations: 1.5 } }, /envelope\.kdf\.iterations/],
      [{ ...base, kdf: { ...base.kdf, salt: 'AAAA' } }, /envelope\.kdf\.salt: expected at least 16 bytes/],
      [{ ...base, kdf: { ...base.kdf, salt: '***' } }, /envelope\.kdf\.salt: expected base64/],
      [{ ...base, nonce: 'AAAA' }, /envelope\.nonce: expected 12 bytes/],
      [{ ...base, ciphertext: 'AAAA' }, /envelope\.ciphertext: expected at least 16 bytes/],
      [{ ...base, cipher: 'AES-CBC' }, /envelope\.cipher/],
      [{ ...base, createdOn: 'yesterday' }, /envelope\.createdOn: expected an ISO 8601 date/],
      [{ ...base, app: { schemaVersion: 0 } }, /envelope\.app\.schemaVersion/],
      [{ ...base, app: { schemaVersion: 1, other: true } }, /envelope\.app\.other: unknown field/],
      [[], /envelope: expected an object/],
    ];
    for (const [json, pattern] of cases) {
      expect(() => parseEnvelope(file(json)), JSON.stringify(json).slice(0, 80)).toThrow(pattern);
    }
  });
});
