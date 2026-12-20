import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';
import { DEFAULT_MODELS } from './config.js';
import { sendWithKeys, type KeyFailure, type KeySource, type OfferedKey } from './key-source.js';
import type { Logger } from './logging.js';
import { installIdPrefix } from './logging.js';
import type { Meter } from './metering.js';
import { providers } from './providers/index.js';
import { PROVIDER_NAMES, ProviderError, type CompletionRequest, type FetchLike, type Message, type ProviderName, type Tier } from './providers/types.js';

export const INSTALL_ID_PATTERN = /^[A-Za-z0-9_-]{16,64}$/;
const TURN_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
export const PROVIDER_TIMEOUT_MS = 120_000;
export const MAX_TOKENS_CEILING = 32_000;

const jsonObject = z.record(z.string(), z.unknown());

const textPart = z.object({ type: z.literal('text'), text: z.string() }).strict();
const toolUsePart = z.object({ type: z.literal('tool_use'), id: z.string().min(1), name: z.string().min(1), input: jsonObject }).strict();
const toolResultPart = z
  .object({ type: z.literal('tool_result'), toolUseId: z.string().min(1), content: z.string(), isError: z.boolean().optional() })
  .strict();

const message = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.array(z.discriminatedUnion('type', [textPart, toolUsePart, toolResultPart])).min(1),
    opaque: z.string().optional(),
  })
  .strict();

const toolDef = z.object({ name: z.string().min(1).max(64), description: z.string(), inputSchema: jsonObject }).strict();

export const assistantBodySchema = z
  .object({
    tier: z.enum(['small', 'strong']),
    messages: z.array(message).min(1),
    tools: z.array(toolDef).optional(),
    system: z.string().optional(),
    maxTokens: z.number().int().positive().max(MAX_TOKENS_CEILING).optional(),
    // Honoured only with a bring-your-own key; metered calls always use the configured slot.
    model: z.string().min(1).optional(),
  })
  .strict();

export type AssistantBody = z.infer<typeof assistantBodySchema>;

export interface AssistantDeps {
  config: Config;
  meter: Meter;
  logger: Logger;
  /** The deployment's keys (Decision 95), already guarded; a household's own key never goes through it. */
  keySource: KeySource;
  fetch: FetchLike;
  clock: () => Date;
}

export function headerString(req: FastifyRequest, name: string): string | undefined {
  const v = req.headers[name];
  return typeof v === 'string' ? v : undefined;
}

export function pickModel(provider: ProviderName, tier: Tier, config: Config): string {
  if (provider === config.provider) return tier === 'small' ? config.modelSmall : config.modelStrong;
  return DEFAULT_MODELS[provider][tier];
}

export type OwnKey = { ok: true; ownKey: string | undefined; providerName: ProviderName } | { ok: false; error: 'provider' | 'model'; message: string };

/** The bring-your-own-key headers, read one way by every route that forwards to a provider. */
export function readOwnKey(req: FastifyRequest, bodyModel: string | undefined, config: Config): OwnKey {
  // an empty header is no key: it must not unlock the model and provider overrides while the deployment's key pays
  const ownKey = headerString(req, 'x-provider-key') || undefined;
  const ownProviderRaw = headerString(req, 'x-provider');
  let providerName: ProviderName = config.provider;
  if (ownProviderRaw !== undefined) {
    if (!(PROVIDER_NAMES as readonly string[]).includes(ownProviderRaw)) return { ok: false, error: 'provider', message: `X-Provider must be one of ${PROVIDER_NAMES.join(', ')}` };
    if (ownKey === undefined) return { ok: false, error: 'provider', message: 'X-Provider is only accepted together with X-Provider-Key' };
    providerName = ownProviderRaw as ProviderName;
  }
  if (bodyModel !== undefined && ownKey === undefined) return { ok: false, error: 'model', message: 'a model override is only accepted with X-Provider-Key' };
  return { ok: true, ownKey, providerName };
}

/** The warn line for a deployment key the provider refused: its label and the classification, never the key. */
function logKeyFailed(logger: Logger, route: string, label: string, failure: KeyFailure): void {
  logger.log('warn', 'key-failed', { route, key: label, reason: failure.kind });
}

/**
 * One request, on the household's own key, or on the deployment's keys in turn (Decision 95). The meter was taken once
 * before this; a resend with the next key takes nothing more. `meta.key` names the deployment key in use, never the key.
 */
export function sendOnKeys<T>(
  deps: Pick<AssistantDeps, 'keySource' | 'logger'>,
  route: string,
  providerName: ProviderName,
  keys: { deploymentKey: OfferedKey | undefined; ownKey: string | undefined },
  meta: Record<string, string | number | undefined>,
  send: (apiKey: string) => Promise<T>,
): Promise<T> {
  if (keys.deploymentKey === undefined) return send(keys.ownKey as string);
  return sendWithKeys(deps.keySource, providerName, keys.deploymentKey, (offer) => {
    meta.key = offer.label;
    return send(offer.key);
  }, (label, failure) => logKeyFailed(deps.logger, route, label, failure));
}

export function registerAssistant(app: FastifyInstance, deps: AssistantDeps, timeoutMs: number = PROVIDER_TIMEOUT_MS): void {
  const { config, meter, logger, keySource } = deps;

  app.post('/api/assistant', { bodyLimit: 1024 * 1024 }, async (req: FastifyRequest, reply: FastifyReply) => {
    const started = Date.now();
    const installId = headerString(req, 'x-install-id');
    const turnId = headerString(req, 'x-turn-id');
    const meta: Record<string, string | number | undefined> = { route: '/api/assistant', install: installIdPrefix(installId) };
    const finish = (status: number, extra: Record<string, string | number | undefined> = {}) => {
      logger.log(status >= 500 ? 'error' : 'info', 'assistant', { ...meta, ...extra, status, durationMs: Date.now() - started });
    };

    if (turnId !== undefined && !TURN_ID_PATTERN.test(turnId)) {
      finish(400);
      return reply.code(400).send({ error: 'turn-id', message: 'X-Turn-Id, when sent, is 8 to 64 url-safe characters' });
    }
    if (installId === undefined || !INSTALL_ID_PATTERN.test(installId)) {
      finish(400);
      return reply.code(400).send({ error: 'install-id', message: 'X-Install-Id header is required: 16 to 64 url-safe characters' });
    }

    const parsed = assistantBodySchema.safeParse(req.body);
    if (!parsed.success) {
      // the paths and codes only, never values, so a refused shape can be found from the log
      finish(400, { issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}:${i.code}`).join(' ') });
      // Paths and codes only: the body may hold household text, which never goes back out or into a log.
      return reply.code(400).send({ error: 'request', issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code })) });
    }
    const body = parsed.data;
    meta.tier = body.tier;

    const own = readOwnKey(req, body.model, config);
    if (!own.ok) {
      finish(400);
      return reply.code(400).send({ error: own.error, message: own.message });
    }
    const { ownKey, providerName } = own;

    // A household's own key is used alone; otherwise the source offers the deployment's first key before the meter is asked.
    let deploymentKey: OfferedKey | undefined;
    if (ownKey === undefined) {
      deploymentKey = keySource.keyFor(providerName, []);
      if (deploymentKey === undefined) {
        finish(503);
        return reply.code(503).send({ error: 'not-configured', message: 'assistant not configured; bring your own key' });
      }
      const verdict = meter.take(installId, turnId);
      if (!verdict.ok) {
        if (verdict.reason === 'deployment-ceiling') {
          finish(503, { reason: 'deployment-ceiling' });
          return reply.code(503).send({ error: 'deployment-ceiling' });
        }
        finish(429, { reason: 'budget' });
        return reply.code(429).send({ error: 'budget', resetsAt: verdict.resetsAt });
      }
    }
    const metered = deploymentKey !== undefined;
    meta.metered = metered ? 'yes' : 'byo';

    const model = body.model ?? pickModel(providerName, body.tier, config);
    // Every provider restricts tool names to letters, digits, underscore and dash; the app names its tools with
    // dots (plan.read). Map on the way out and back on the way in so the app never sees provider spelling.
    const request: CompletionRequest = { messages: body.messages.map(toProviderMessage) };
    if (body.tools !== undefined) request.tools = body.tools.map((t) => ({ ...t, name: toProviderToolName(t.name) }));
    if (body.system !== undefined) request.system = body.system;
    if (body.maxTokens !== undefined) request.maxTokens = body.maxTokens;

    // One time limit for the request, however many keys it tries.
    const signal = AbortSignal.timeout(timeoutMs);
    const send = (apiKey: string) => providers[providerName].complete(request, { apiKey, model, fetch: deps.fetch, signal });
    try {
      const result = await sendOnKeys(deps, '/api/assistant', providerName, { deploymentKey, ownKey }, meta, send);
      finish(200, { provider: providerName, inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, stop: result.stopReason });
      reply.header('cache-control', 'no-store');
      return reply.code(200).send({ ...result, message: fromProviderMessage(result.message) });
    } catch (err) {
      if (err instanceof ProviderError && err.failure.kind !== 'transient') {
        // A spent account or a refused key: retrying cannot help, so the client is told which, and whose key it was.
        finish(503, { provider: providerName, providerStatus: err.providerStatus, reason: err.failure.kind, providerDetail: err.providerDetail });
        const ownKeyUsed = !metered;
        if (err.failure.kind === 'key-rejected') return reply.code(503).send({ error: 'provider-key', ownKey: ownKeyUsed });
        return reply.code(503).send(err.failure.until === undefined ? { error: 'provider-limit', ownKey: ownKeyUsed } : { error: 'provider-limit', ownKey: ownKeyUsed, until: err.failure.until });
      }
      if (err instanceof ProviderError) {
        finish(502, { provider: providerName, providerStatus: err.providerStatus, reason: err.safeMessage, providerDetail: err.providerDetail });
        return reply.code(502).send({ error: 'provider', message: 'the model provider did not return a usable answer', providerStatus: err.providerStatus ?? null });
      }
      finish(502, { provider: providerName, reason: 'adapter-failure' });
      return reply.code(502).send({ error: 'provider', message: 'the model provider did not return a usable answer', providerStatus: null });
    }
  });
}

/** Provider tool-name spelling: dots become a double underscore, which no app tool name contains. */
export function toProviderToolName(name: string): string {
  return name.replace(/\./g, '__');
}
export function fromProviderToolName(name: string): string {
  return name.replace(/__/g, '.');
}
function toProviderMessage(m: Message): Message {
  return { ...m, content: m.content.map((p) => (p.type === 'tool_use' ? { ...p, name: toProviderToolName(p.name) } : p)) };
}
function fromProviderMessage(m: Message): Message {
  return { ...m, content: m.content.map((p) => (p.type === 'tool_use' ? { ...p, name: fromProviderToolName(p.name) } : p)) };
}
