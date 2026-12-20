// Sorts a provider's non-2xx answer by whether a retry can fix it (Decision 54). A spent account or a refused key fails
// the same way every time until a person acts, so the household is told what to do instead of "try again". Each provider
// is matched on the words and codes it documents for these cases; anything unrecognised stays transient, which is the
// old behaviour and errs towards retrying.

export type ProviderFailure = { kind: 'transient' } | { kind: 'account-limit'; until?: string } | { kind: 'key-rejected' };

const LIMIT_WORDS = /usage limits?|credit balance is too low|exceeded your current quota|billing/i;
const KEY_WORDS = /api key not valid|invalid (x-)?api[- ]key|incorrect api key/i;
const UNTIL = /regain access on (\d{4}-\d{2}-\d{2}) at (\d{2}:\d{2}) UTC/;

function field(body: unknown, name: string): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined;
  const error = (body as { error?: unknown }).error;
  if (typeof error !== 'object' || error === null) return undefined;
  const v = (error as Record<string, unknown>)[name];
  return typeof v === 'string' ? v : undefined;
}

function untilFrom(message: string): string | undefined {
  const m = UNTIL.exec(message);
  if (!m) return undefined;
  const iso = `${m[1]}T${m[2]}:00.000Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) || d.toISOString() !== iso ? undefined : iso;
}

export function classifyProviderFailure(status: number, body: unknown): ProviderFailure {
  const message = field(body, 'message') ?? '';
  const type = field(body, 'type') ?? '';
  const code = field(body, 'code') ?? '';
  if (type === 'insufficient_quota' || code === 'insufficient_quota') return { kind: 'account-limit' };
  if ((status === 400 || status === 402 || status === 403) && LIMIT_WORDS.test(message)) {
    const until = untilFrom(message);
    return until === undefined ? { kind: 'account-limit' } : { kind: 'account-limit', until };
  }
  if (status === 401 || status === 403 || KEY_WORDS.test(message)) return { kind: 'key-rejected' };
  return { kind: 'transient' };
}
