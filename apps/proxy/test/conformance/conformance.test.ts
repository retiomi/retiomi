import { describe, expect, it } from 'vitest';
import { DEFAULT_MODELS } from '../../src/config.js';
import { FIXTURE_DIR, fileFixtures } from '../../src/conformance/run.js';
import { CONFORMANCE_TRANSCRIPTS, runConformance, wireMismatch } from '../../src/conformance/suite.js';
import { providers } from '../../src/providers/index.js';
import { PROVIDER_NAMES } from '../../src/providers/types.js';

// Criterion 23e: every adapter passes every fixed transcript against a recorded provider response.
describe('provider conformance', () => {
  it('covers fact extraction, an interview turn, a card proposal with its follow-up, a max_tokens stop, and a statement document', () => {
    expect(CONFORMANCE_TRANSCRIPTS.map((t) => t.id)).toEqual(['fact-extraction', 'interview', 'card-proposal', 'card-proposal-followup', 'max-tokens', 'statement-rows']);
  });

  // Criterion 57: the document case pins each provider's request shape as well as its response shape.
  it('every provider\'s statement fixture pins a wire request, and a request that departs from it fails', async () => {
    const fixtures = fileFixtures(FIXTURE_DIR);
    for (const name of PROVIDER_NAMES) {
      const pinned = fixtures.loadRequest?.(name, 'statement-rows');
      expect(JSON.stringify(pinned), name).toContain('application/pdf');
      const drifted = { load: fixtures.load, loadRequest: () => ({ ...(pinned as Record<string, unknown>), model: 'another-model' }) };
      const result = await runConformance(providers[name], drifted, DEFAULT_MODELS[name]);
      expect(result.transcripts.find((r) => r.id === 'statement-rows')?.failures.join(' '), name).toContain('wire request differs from the fixture at body.model');
    }
  });

  it('compares a pinned wire request field by field, arrays whole', () => {
    expect(wireMismatch({ a: [{ b: 1 }] }, { a: [{ b: 1, c: 2 }], d: 3 })).toBeUndefined();
    expect(wireMismatch({ a: [{ b: 1 }] }, { a: [{ b: 2 }] })).toBe('body.a[0].b: expected 1');
    expect(wireMismatch({ a: [1] }, { a: [1, 2] })).toBe('body.a: expected an array of 1');
    expect(wireMismatch({ a: { b: 1 } }, { a: 1 })).toBe('body.a: expected an object');
  });

  for (const name of PROVIDER_NAMES) {
    describe(name, () => {
      for (const t of CONFORMANCE_TRANSCRIPTS) {
        it(`passes ${t.id}`, async () => {
          const result = await runConformance(providers[name], fileFixtures(FIXTURE_DIR), DEFAULT_MODELS[name]);
          const entry = result.transcripts.find((r) => r.id === t.id);
          expect(entry?.failures).toEqual([]);
        });
      }
    });
  }
});
