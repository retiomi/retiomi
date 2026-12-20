import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { pickModel, registerAssistant } from './assistant.js';
import { loadConfig, PACKAGE_ROOT, type Config } from './config.js';
import { createLogger, type Logger, type LogSink } from './logging.js';
import { createMeter, type Meter } from './metering.js';
import { guardKeySource, loadKeySource, defaultKeySource, type KeySource } from './key-source.js';
import { discoverPackIds } from './packsIndex.js';
import { PROVIDER_NAMES, type FetchLike, type ProviderName } from './providers/types.js';
import { registerSecurityHeaders } from './security.js';
import { registerStatement } from './statement.js';
import { sendInside } from './staticFiles.js';

export interface ServerDeps {
  fetch?: FetchLike;
  clock?: () => Date;
  logSink?: LogSink;
  meter?: Meter;
  /** Where the deployment's key comes from (Decision 95); the shipped source over MODEL_PROVIDER_KEY when absent. */
  keySource?: KeySource;
  /** Tests shorten the assistant route's provider wait. */
  assistantTimeoutMs?: number;
  /** Tests shorten the statement route's provider wait. */
  statementTimeoutMs?: number;
}

export interface PlannerServer {
  app: FastifyInstance;
  meter: Meter;
  logger: Logger;
  config: Config;
  keySource: KeySource;
}

const THEME_EXTS = ['.json', '.svg', '.png', '.ico', '.webp', '.jpg', '.jpeg', '.woff2', '.woff'] as const;
const PACK_EXTS = ['.json'] as const;
// An adviser guide is one JSON overlay; nothing else is served from its directory.
const GUIDE_EXTS = ['.json'] as const;

function packageVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(path.join(PACKAGE_ROOT, 'package.json'), 'utf8')) as { version?: string };
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

// conformance.json is written by `node dist/conformance/run.js`; absent means no adapter is vouched for.
export function readProvidersPassing(file: string, logger: Logger): ProviderName[] {
  if (!existsSync(file)) {
    logger.log('warn', 'conformance-missing', { file });
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`conformance file is not valid JSON: ${file}`);
  }
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`conformance file is not an object: ${file}`);
  const passing: ProviderName[] = [];
  for (const name of PROVIDER_NAMES) {
    const v = (parsed as Record<string, unknown>)[name];
    if (v === 'pass') passing.push(name);
    else if (v !== 'fail' && v !== undefined) throw new Error(`conformance file ${file}: ${name} must be "pass" or "fail"`);
  }
  return passing;
}

export function createServer(config: Config, deps: ServerDeps = {}): PlannerServer {
  const clock = deps.clock ?? (() => new Date());
  const logger = createLogger(config.logLevel, deps.logSink, clock);
  const meter =
    deps.meter ?? createMeter({ daily: config.allowanceDaily, monthly: config.allowanceMonthly, deployment: config.allowanceDeployment, clock });
  if (config.keySource !== undefined && deps.keySource === undefined) {
    // the module is loaded asynchronously; quietly falling back to MODEL_PROVIDER_KEY would ignore the deployer's choice
    throw new Error('KEY_SOURCE is set: build the server with buildServer, which loads the module');
  }
  const keySource = guardKeySource(deps.keySource ?? defaultKeySource(config.modelProviderKey), logger);
  const fetchImpl = deps.fetch ?? fetch;
  const version = config.version ?? packageVersion();
  const providersPassing = readProvidersPassing(config.conformanceFile, logger);
  const packIds = discoverPackIds(config.packsDir);
  const providerModels = Object.fromEntries(PROVIDER_NAMES.map((p) => [p, { small: pickModel(p, 'small', config), strong: pickModel(p, 'strong', config) }]));
  if (packIds.length === 0) logger.log('warn', 'packs-dir-empty', { packsDir: config.packsDir });

  // Fastify's own logger stays off: every line the proxy writes goes through `logger`, which
  // only ever receives metadata.
  const app = Fastify({ logger: false, bodyLimit: 1024 * 1024, trustProxy: true });

  registerSecurityHeaders(app);

  // One metadata line for every route except the assistant and statement routes, which log their own richer line.
  app.addHook('onResponse', async (req, reply) => {
    if (req.routeOptions.url === '/api/assistant' || req.routeOptions.url === '/api/statement') return;
    logger.log('debug', 'request', {
      route: req.routeOptions.url ?? 'unmatched',
      method: req.method,
      status: reply.statusCode,
      durationMs: Math.round(reply.elapsedTime),
    });
  });

  app.get('/api/health', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return { ok: true, version };
  });

  app.get('/api/config', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
    return {
      provider: config.provider,
      // The sheet names where a PDF goes before it is sent (Decision 93).
      models: { small: config.modelSmall, strong: config.modelStrong },
      // What a household's own key would reach, per provider, so the sheet can name it too.
      providerModels,
      assistantAvailable: keySource.hasKey(),
      allowances: { daily: config.allowanceDaily, monthly: config.allowanceMonthly },
      themeAvailable: config.themeDir !== undefined,
      guideAvailable: config.guideDir !== undefined,
      providersPassing,
      version,
    };
  });

  // The index the web app reads first; a static route, so it wins over the wildcard below. The shape is the one the
  // web app's loader validates: { ids: [...] }.
  app.get('/packs/index.json', async (_req, reply) => {
    reply.header('cache-control', 'public, max-age=600');
    return { ids: packIds };
  });

  app.get('/packs/*', async (req, reply) => {
    const rest = (req.params as Record<string, string>)['*'] ?? '';
    return sendInside(reply, config.packsDir, rest, PACK_EXTS, 'public, max-age=600');
  });
  app.get('/packs', async (_req, reply) => reply.code(404).send({ error: 'not-found' }));

  app.get('/theme/*', async (req, reply) => {
    if (config.themeDir === undefined) return reply.code(404).send({ error: 'no-theme' });
    const rest = (req.params as Record<string, string>)['*'] ?? '';
    return sendInside(reply, config.themeDir, rest, THEME_EXTS, 'public, max-age=300');
  });

  app.get('/guide/*', async (req, reply) => {
    if (config.guideDir === undefined) return reply.code(404).send({ error: 'no-guide' });
    const rest = (req.params as Record<string, string>)['*'] ?? '';
    return sendInside(reply, config.guideDir, rest, GUIDE_EXTS, 'public, max-age=300');
  });

  const routeDeps = { config, meter, logger, keySource, fetch: fetchImpl, clock };
  registerAssistant(app, routeDeps, deps.assistantTimeoutMs);
  registerStatement(app, routeDeps, deps.statementTimeoutMs);

  const webBuilt = existsSync(path.join(config.webDist, 'index.html'));
  if (webBuilt) {
    app.register(fastifyStatic, {
      root: config.webDist,
      prefix: '/',
      index: ['index.html'],
      list: false,
      dotfiles: 'deny',
      cacheControl: false,
      setHeaders(res, filePath) {
        // Vite hashes everything under assets/; index.html must always be revalidated.
        const immutable = filePath.includes(`${path.sep}assets${path.sep}`);
        res.setHeader('cache-control', immutable ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
  } else {
    logger.log('warn', 'web-dist-missing', { webDist: config.webDist });
  }

  app.setNotFoundHandler(async (req, reply) => {
    const url = req.raw.url ?? '/';
    const isApi = url.startsWith('/api/') || url.startsWith('/packs') || url.startsWith('/theme') || url.startsWith('/guide');
    if (req.method === 'GET' && !isApi) {
      if (!webBuilt) return reply.code(503).send({ error: 'web-not-built', message: `no web build at ${config.webDist}` });
      reply.header('cache-control', 'no-cache');
      return reply.sendFile('index.html');
    }
    return reply.code(404).send({ error: 'not-found' });
  });

  app.setErrorHandler(async (err: unknown, _req, reply) => {
    const status = typeof (err as { statusCode?: number }).statusCode === 'number' ? (err as { statusCode: number }).statusCode : 500;
    if (status >= 500) logger.log('error', 'unhandled', { name: err instanceof Error ? err.name : 'unknown', status });
    const code = (err as { code?: string }).code;
    if (code === 'FST_ERR_CTP_BODY_TOO_LARGE') return reply.code(413).send({ error: 'body-too-large' });
    if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || code === 'FST_ERR_CTP_EMPTY_JSON_BODY' || code === 'FST_ERR_CTP_INVALID_JSON_BODY' || status === 400) {
      return reply.code(400).send({ error: 'request' });
    }
    return reply.code(status).send({ error: status >= 500 ? 'internal' : 'request' });
  });

  return { app, meter, logger, config, keySource };
}

/** createServer, after loading the KEY_SOURCE module when one is named; a module that fails stops start-up. */
export async function buildServer(config: Config, deps: ServerDeps = {}, env: Record<string, string | undefined> = process.env): Promise<PlannerServer> {
  const keySource = deps.keySource ?? (await loadKeySource(config, env));
  return createServer(config, { ...deps, keySource });
}

export async function main(): Promise<void> {
  const config = loadConfig();
  const server = await buildServer(config);
  await server.app.listen({ port: config.port, host: '0.0.0.0' });
  server.logger.log('info', 'listening', { port: config.port, provider: config.provider, assistantAvailable: server.keySource.hasKey(), keySource: config.keySource === undefined ? 'default' : 'module' });
  const shutdown = () => {
    void server.app.close().then(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

const invokedDirectly = process.argv[1] !== undefined && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (invokedDirectly) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}

