// Which provider failures a retry can fix. A spent account or a rejected key fails the same way every time until a person
// acts, so it must not reach the household as "try again" (Decision 54).
import { describe, expect, it } from 'vitest';
import { classifyProviderFailure } from '../src/providers/classify.js';

const anthropicCap = { type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.' } };

describe('classifyProviderFailure', () => {
  it('a spending cap is an account limit, with the date the provider says access returns', () => {
    expect(classifyProviderFailure(400, anthropicCap)).toEqual({ kind: 'account-limit', until: '2026-12-01T00:00:00.000Z' });
  });

  it('an empty credit balance and an exceeded quota are account limits with no date', () => {
    expect(classifyProviderFailure(400, { error: { type: 'invalid_request_error', message: 'Your credit balance is too low to access the API.' } })).toEqual({ kind: 'account-limit' });
    expect(classifyProviderFailure(429, { error: { type: 'insufficient_quota', code: 'insufficient_quota', message: 'You exceeded your current quota.' } })).toEqual({ kind: 'account-limit' });
  });

  it('a refused key is a rejected key, whichever provider says it', () => {
    expect(classifyProviderFailure(401, { error: { type: 'authentication_error', message: 'invalid x-api-key' } })).toEqual({ kind: 'key-rejected' });
    expect(classifyProviderFailure(403, { error: { type: 'permission_error', message: 'no access' } })).toEqual({ kind: 'key-rejected' });
    expect(classifyProviderFailure(400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: 'API key not valid. Please pass a valid API key.' } })).toEqual({ kind: 'key-rejected' });
  });

  it('overload, rate limits, server errors and an unknown 400 stay transient', () => {
    expect(classifyProviderFailure(529, { error: { type: 'overloaded_error', message: 'Overloaded' } })).toEqual({ kind: 'transient' });
    expect(classifyProviderFailure(429, { error: { type: 'rate_limit_error', message: 'Number of requests has exceeded your per-minute rate limit' } })).toEqual({ kind: 'transient' });
    expect(classifyProviderFailure(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'Resource has been exhausted (e.g. check quota).' } })).toEqual({ kind: 'transient' });
    expect(classifyProviderFailure(500, undefined)).toEqual({ kind: 'transient' });
    expect(classifyProviderFailure(400, { error: { type: 'invalid_request_error', message: 'tools.0.name: bad' } })).toEqual({ kind: 'transient' });
  });

  it('a date that is not a real time is dropped, not passed on', () => {
    const bad = { error: { message: 'You have reached your specified API usage limits. You will regain access on 2026-13-45 at 99:00 UTC.' } };
    expect(classifyProviderFailure(400, bad)).toEqual({ kind: 'account-limit' });
  });
});
