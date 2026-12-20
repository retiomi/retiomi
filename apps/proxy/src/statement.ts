// POST /api/statement (Decision 93): one range of one PDF statement, read by the strong slot. The request names the
// file, the range and the destination the household agreed to; the instruction and the answer shape are the proxy's.
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import { INSTALL_ID_PATTERN, headerString, pickModel, readOwnKey, sendOnKeys, type AssistantDeps } from './assistant.js';
import type { OfferedKey } from './key-source.js';
import { installIdPrefix } from './logging.js';
import { MAX_OPEN_STATEMENTS, MAX_STATEMENT_CALLS } from './metering.js';
import { providers } from './providers/index.js';
import { PROVIDER_NAMES, ProviderError } from './providers/types.js';
import { STATEMENT_TOOL_NAME, statementAnswerSchema, statementRequest, type StatementAnswer } from './statement-schema.js';

// A 10 MB file is over 13 MB as base64; the assistant route keeps its 1 MB.
export const STATEMENT_BODY_LIMIT = 16 * 1024 * 1024;
export const STATEMENT_TIMEOUT_MS = 240_000;
export const MAX_STATEMENT_PAGES = 50;
export const PAGES_PER_RANGE = 10;

export const statementBodySchema = z
  .object({
    file: z.object({ mediaType: z.literal('application/pdf'), data: z.string().min(1) }).strict(),
    // Which ten pages, counted from zero.
    range: z.number().int().nonnegative(),
    // The destination the household was shown and agreed to.
    expected: z.object({ provider: z.enum(PROVIDER_NAMES), model: z.string().min(1) }).strict(),
    // Honoured only with a bring-your-own key, as on the assistant route.
    model: z.string().min(1).optional(),
  })
  .strict();

export type StatementBody = z.infer<typeof statementBodySchema>;

export interface StatementResponse extends Omit<StatementAnswer, 'complete'> {
  /** Pages in the whole file, read from the file. */
  pages: number;
  /** The pages this answer covers, counted from one, both ends included. */
  range: { from: number; to: number };
  /** The model's own statement that it returned every row on those pages. */
  complete: boolean;
}

type Fields = Record<string, string | number | undefined>;

// Only the pages of one range, as a new file. Throws for a file that is not a readable PDF. The library's own error for
// a protected file cannot be told from its others by class, so the file is loaded regardless and then asked.
async function cutRange(bytes: Uint8Array, range: number): Promise<{ protected: boolean; pages: number; from: number; to: number; part: Uint8Array | undefined }> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  if (doc.isEncrypted) return { protected: true, pages: 0, from: 0, to: 0, part: undefined };
  const pages = doc.getPageCount();
  const from = range * PAGES_PER_RANGE;
  const to = Math.min(pages, from + PAGES_PER_RANGE);
  if (pages > MAX_STATEMENT_PAGES || from >= pages) return { protected: false, pages, from, to, part: undefined };
  const out = await PDFDocument.create();
  const copied = await out.copyPages(doc, Array.from({ length: to - from }, (_, i) => from + i));
  for (const page of copied) out.addPage(page);
  return { protected: false, pages, from, to, part: await out.save() };
}

export function registerStatement(app: FastifyInstance, deps: AssistantDeps, timeoutMs: number = STATEMENT_TIMEOUT_MS): void {
  const { config, meter, logger, keySource } = deps;

  app.post('/api/statement', { bodyLimit: STATEMENT_BODY_LIMIT }, async (req: FastifyRequest, reply: FastifyReply) => {
    const started = Date.now();
    const installId = headerString(req, 'x-install-id');
    // Counts and codes only: never the file, a row, a description, the account digits or the file's fingerprint.
    const meta: Fields = { route: '/api/statement', install: installIdPrefix(installId) };
    const refuse = (status: number, body: Record<string, unknown>, extra: Fields = {}) => {
      logger.log(status >= 500 ? 'error' : 'info', 'statement', { ...meta, ...extra, status, durationMs: Date.now() - started });
      return reply.code(status).send(body);
    };

    if (installId === undefined || !INSTALL_ID_PATTERN.test(installId)) {
      return refuse(400, { error: 'install-id', message: 'X-Install-Id header is required: 16 to 64 url-safe characters' });
    }
    const parsed = statementBodySchema.safeParse(req.body);
    if (!parsed.success) {
      // Paths and codes only, in the log and in the answer.
      const issues = parsed.error.issues.map((i) => ({ path: i.path.join('.'), code: i.code }));
      return refuse(400, { error: 'request', issues }, { issues: issues.slice(0, 5).map((i) => `${i.path}:${i.code}`).join(' ') });
    }
    const body = parsed.data;

    const own = readOwnKey(req, body.model, config);
    if (!own.ok) return refuse(400, { error: own.error, message: own.message });
    const { providerName, ownKey } = own;
    const metered = ownKey === undefined;
    meta.metered = metered ? 'yes' : 'byo';
    // A household's own key is used alone; otherwise the source offers the deployment's first key (Decision 95).
    let deploymentKey: OfferedKey | undefined;
    if (metered) {
      deploymentKey = keySource.keyFor(providerName, []);
      if (deploymentKey === undefined) return refuse(503, { error: 'not-configured', message: 'assistant not configured; bring your own key' });
    }

    // Consent is bound to the destination: a slot changed after the page loaded is asked about again, not used.
    const model = body.model ?? pickModel(providerName, 'strong', config);
    if (body.expected.provider !== providerName || body.expected.model !== model) {
      return refuse(409, { error: 'destination-changed', provider: providerName, model });
    }

    const bytes = Buffer.from(body.file.data, 'base64');
    let cut: Awaited<ReturnType<typeof cutRange>>;
    try {
      cut = await cutRange(bytes, body.range);
    } catch {
      return refuse(422, { error: 'not-a-pdf', message: 'the file could not be read as a PDF' });
    }
    if (cut.protected) return refuse(422, { error: 'pdf-protected', message: 'the PDF is password-protected' });
    meta.pages = cut.pages;
    if (cut.pages > MAX_STATEMENT_PAGES) return refuse(413, { error: 'too-many-pages', pages: cut.pages, limit: MAX_STATEMENT_PAGES });
    const ranges = Math.ceil(cut.pages / PAGES_PER_RANGE);
    if (cut.part === undefined) return refuse(400, { error: 'no-such-range', pages: cut.pages, ranges });
    const range = { from: cut.from + 1, to: cut.to };
    meta.range = `${range.from}-${range.to}`;

    if (metered) {
      // The file is known by the SHA-256 of its bytes, computed here; it stays in the meter's memory and nowhere else.
      const verdict = meter.takeStatement(installId, createHash('sha256').update(bytes).digest('hex'));
      if (!verdict.ok) {
        const reason = verdict.reason;
        if (reason === 'deployment-ceiling') return refuse(503, { error: reason }, { reason });
        if (reason === 'budget') return refuse(429, { error: reason, resetsAt: verdict.resetsAt }, { reason });
        return refuse(429, { error: reason, limit: reason === 'statement-calls' ? MAX_STATEMENT_CALLS : MAX_OPEN_STATEMENTS }, { reason });
      }
    }

    // Every failed range carries the page count, so the page can go on to the next range when the first one fails.
    const pages = cut.pages;
    const signal = AbortSignal.timeout(timeoutMs);
    meta.provider = providerName;
    const request = statementRequest(Buffer.from(cut.part).toString('base64'));
    const send = (apiKey: string) => providers[providerName].complete(request, { apiKey, model, fetch: deps.fetch, signal });
    try {
      // A resend with the next key shares the one time limit above.
      const result = await sendOnKeys(deps, '/api/statement', providerName, { deploymentKey, ownKey }, meta, send);
      const usage: Fields = { inputTokens: result.usage.inputTokens, outputTokens: result.usage.outputTokens, stop: result.stopReason };
      // The four ways a range fails are told apart so the page can say which; it asks for a failed range once more.
      if (result.stopReason === 'max_tokens') return refuse(502, { error: 'range-cut-off', pages }, { ...usage, reason: 'range-cut-off' });
      const uses = result.message.content.filter((p) => p.type === 'tool_use');
      // The call was forced, so an answer without one is the model or the provider declining.
      if (uses.length === 0) return refuse(502, { error: 'range-refused', pages, providerStatus: null }, { ...usage, reason: 'range-refused' });
      const use = uses[0];
      const answer = uses.length === 1 && use?.type === 'tool_use' && use.name === STATEMENT_TOOL_NAME ? statementAnswerSchema.safeParse(use.input) : undefined;
      if (answer === undefined || !answer.success) {
        const issues = answer === undefined ? 'tool_use' : answer.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}:${i.code}`).join(' ');
        return refuse(502, { error: 'range-schema', pages }, { ...usage, reason: 'range-schema', issues });
      }
      const { rows, account, period, printedTotals, complete } = answer.data;
      const response: StatementResponse = { rows, account, period, printedTotals, pages, range, complete };
      logger.log('info', 'statement', { ...meta, ...usage, status: 200, durationMs: Date.now() - started });
      reply.header('cache-control', 'no-store');
      return reply.code(200).send(response);
    } catch (err) {
      if (signal.aborted) return refuse(504, { error: 'range-timeout', pages }, { reason: 'range-timeout' });
      if (err instanceof ProviderError && err.failure.kind !== 'transient') {
        // A spent account or a refused key: asking for the range again cannot help (Decision 54), so it is not a failed range.
        // the provider's own error text is not logged on this route: it can quote what the file holds
        const extra = { providerStatus: err.providerStatus, reason: err.failure.kind };
        if (err.failure.kind === 'key-rejected') return refuse(503, { error: 'provider-key', ownKey: !metered }, extra);
        return refuse(503, err.failure.until === undefined ? { error: 'provider-limit', ownKey: !metered } : { error: 'provider-limit', ownKey: !metered, until: err.failure.until }, extra);
      }
      if (err instanceof ProviderError) {
        return refuse(502, { error: 'range-refused', pages, providerStatus: err.providerStatus ?? null }, { providerStatus: err.providerStatus, reason: err.safeMessage });
      }
      return refuse(502, { error: 'range-refused', pages, providerStatus: null }, { reason: 'adapter-failure' });
    }
  });
}
