// Decision 95: the deployment's provider key comes from a key source, so a deployer decides how keys are chosen without
// changing the open code. The open code ships one source over MODEL_PROVIDER_KEY; a deployer may name its own module
// in KEY_SOURCE. A household's own key never goes through a source.
import { pathToFileURL } from 'node:url';
import type { Config } from './config.js';
import { ConfigError } from './config.js';
import type { Logger } from './logging.js';
import type { ProviderFailure } from './providers/classify.js';
import { ProviderError, type ProviderName } from './providers/types.js';

/** What the provider said about a key, as Decision 54's classification only: never the provider's own text. */
export type KeyFailure = Exclude<ProviderFailure, { kind: 'transient' }>;

/** A key and the short name logs use for it. The label is unique within its source and is never the key. */
export interface OfferedKey {
  key: string;
  label: string;
}

export interface KeySource {
  /** Whether the source can offer a key at all, without taking one. */
  hasKey(): boolean;
  /** The next key for this request, or undefined; `tried` lists the labels the request has already used. */
  keyFor(provider: ProviderName, tried: readonly string[]): OfferedKey | undefined;
  /** The key with this label was refused as spent or as not valid. */
  failed(label: string, failure: KeyFailure): void;
}

/** What a KEY_SOURCE module's default export is. */
export type KeySourceFactory = (env: Record<string, string | undefined>) => KeySource | Promise<KeySource>;

export const DEFAULT_KEY_LABEL = 'default';

/** The shipped source: MODEL_PROVIDER_KEY while nothing has been tried, and nothing after it. */
export function defaultKeySource(key: string | undefined): KeySource {
  return {
    hasKey: () => key !== undefined,
    keyFor: (_provider, tried) => (key !== undefined && tried.length === 0 ? { key, label: DEFAULT_KEY_LABEL } : undefined),
    failed: () => undefined,
  };
}

function isKeySource(value: unknown): value is KeySource {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.hasKey === 'function' && typeof v.keyFor === 'function' && typeof v.failed === 'function';
}

/** The source the proxy uses: the deployer's module when KEY_SOURCE names one, otherwise the shipped one. */
export async function loadKeySource(config: Config, env: Record<string, string | undefined>): Promise<KeySource> {
  if (config.keySource === undefined) return defaultKeySource(config.modelProviderKey);
  const file = config.keySource;
  // Nothing a deployer's code throws is quoted, not its message, code or name: any of them could hold a key. The
  // messages below are fixed and name only the file.
  let mod: { default?: unknown };
  try {
    mod = (await import(pathToFileURL(file).href)) as { default?: unknown };
  } catch {
    throw new ConfigError(`KEY_SOURCE module could not be loaded: ${file}`);
  }
  let factory: unknown;
  try {
    factory = mod.default;
  } catch {
    throw new ConfigError(`KEY_SOURCE module could not be loaded: ${file}`);
  }
  if (typeof factory !== 'function') throw new ConfigError(`KEY_SOURCE module has no default export that is a function: ${file}`);
  let source: unknown;
  let shaped: boolean;
  try {
    source = await (factory as KeySourceFactory)(env);
    shaped = isKeySource(source);
  } catch {
    throw new ConfigError(`KEY_SOURCE module threw while building its source: ${file}`);
  }
  if (!shaped) throw new ConfigError(`KEY_SOURCE module did not return a source with hasKey, keyFor and failed: ${file}`);
  return source as KeySource;
}

/**
 * The source as the routes see it: an offer that is not a non-empty key and label, that is labelled with the key
 * itself, or that repeats a label this request already tried is refused, logged without the key, and treated as no key.
 */
/** What a key's label may be: a short plain name, since it is written to log lines (issue 31). */
const PLAIN_LABEL = /^[A-Za-z0-9._-]{1,32}$/;

export function guardKeySource(source: KeySource, logger: Logger): KeySource {
  // Every call into the source is contained: a throw is logged with a fixed line that quotes nothing of it, since a
  // deployer's error could hold a key, and is read as the safe answer (no key, or nothing to do).
  const contained = <T>(call: string, fn: () => T, fallback: T): T => {
    try {
      return fn();
    } catch {
      logger.log('error', 'key-source-failed', { call });
      return fallback;
    }
  };
  return {
    hasKey: () => contained('hasKey', () => source.hasKey() === true, false),
    keyFor(provider, tried) {
      const offer = contained('keyFor', () => source.keyFor(provider, [...tried]), undefined);
      if (offer === undefined || offer === null) return undefined;
      const { key, label } = contained('keyFor', () => ({ key: (offer as Partial<OfferedKey>).key, label: (offer as Partial<OfferedKey>).label }), { key: undefined, label: undefined });
      let reason: string | undefined;
      if (typeof key !== 'string' || key === '' || typeof label !== 'string' || label === '') reason = 'not-a-key-and-label';
      else if (label === key) reason = 'label-is-key';
      // the label is written to log lines: one that holds the key anywhere, or is more than a short plain name, could
      // carry it there (issue 31)
      else if (label.includes(key as string)) reason = 'label-holds-key';
      else if (!PLAIN_LABEL.test(label)) reason = 'label-not-plain';
      else if (tried.includes(label)) reason = 'label-already-tried';
      if (reason !== undefined) {
        logger.log('error', 'key-source-refused', { provider, reason, tried: tried.length });
        return undefined;
      }
      return { key: key as string, label: label as string };
    },
    failed: (label, failure) => contained('failed', () => source.failed(label, failure), undefined),
  };
}

/**
 * Sends one request with the source's keys until one is not refused (Decision 95). `first` is the key the route already
 * took at the first ask. A spent or refused key is reported to the source and the same request goes again with the next
 * key; a passing fault or a success ends it. When no key is left, the thrown ProviderError carries the combined answer:
 * account-limit with the earliest date any spent key gave, or key-rejected when every key was refused.
 */
export async function sendWithKeys<T>(
  source: KeySource,
  provider: ProviderName,
  first: OfferedKey,
  send: (offer: OfferedKey) => Promise<T>,
  onFailed: (label: string, failure: KeyFailure) => void,
): Promise<T> {
  const tried: string[] = [];
  const failures: KeyFailure[] = [];
  let offer: OfferedKey | undefined = first;
  for (;;) {
    try {
      return await send(offer);
    } catch (err) {
      if (!(err instanceof ProviderError) || err.failure.kind === 'transient') throw err;
      // the classification only: providerDetail is the provider's text and can quote a statement
      const failure: KeyFailure = err.failure.kind === 'key-rejected' ? { kind: 'key-rejected' } : err.failure.until === undefined ? { kind: 'account-limit' } : { kind: 'account-limit', until: err.failure.until };
      source.failed(offer.label, failure);
      onFailed(offer.label, failure);
      tried.push(offer.label);
      failures.push(failure);
      offer = source.keyFor(provider, tried);
      if (offer === undefined) throw new ProviderError(err.safeMessage, err.providerStatus, err.providerDetail, combined(failures));
    }
  }
}

function combined(failures: KeyFailure[]): KeyFailure {
  const spent = failures.filter((f) => f.kind === 'account-limit');
  if (spent.length === 0) return { kind: 'key-rejected' };
  const dates = spent.flatMap((f) => (f.until === undefined ? [] : [f.until]));
  if (dates.length === 0) return { kind: 'account-limit' };
  const earliest = dates.reduce((a, b) => (Date.parse(b) < Date.parse(a) ? b : a));
  return { kind: 'account-limit', until: earliest };
}
