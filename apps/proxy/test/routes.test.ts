import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_MODELS } from '../src/config.js';
import { discoverPackIds } from '../src/packsIndex.js';
import { SECURITY_HEADERS } from '../src/security.js';
import { resolveInside } from '../src/staticFiles.js';
import { FAKE_KEYS, makeFixtureTree, makeServer, recordingSource } from './helpers.js';

const fx = makeFixtureTree();
const server = makeServer(fx, { THEME_DIR: fx.themeDir, GUIDE_DIR: fx.guideDir });
const app = server.app;
afterAll(() => app.close());

describe('health and config', () => {
  it('answers health with ok and a version', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true });
    expect(typeof res.json().version).toBe('string');
  });

  it('exposes only public configuration', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toEqual({
      provider: 'anthropic',
      models: { small: 'small-model-id', strong: 'strong-model-id' },
      providerModels: {
        anthropic: { small: 'small-model-id', strong: 'strong-model-id' },
        openai: DEFAULT_MODELS.openai,
        gemini: DEFAULT_MODELS.gemini,
      },
      assistantAvailable: true,
      allowances: { daily: 40, monthly: 400 },
      themeAvailable: true,
      guideAvailable: true,
      providersPassing: [],
      version: body.version,
    });
    expect(JSON.stringify(body)).not.toContain('sk-deployer');
  });

  it('reports assistantAvailable, themeAvailable and guideAvailable false when unset', async () => {
    const bare = makeServer(fx, { MODEL_PROVIDER_KEY: undefined });
    const res = await bare.app.inject({ method: 'GET', url: '/api/config' });
    expect(res.json()).toMatchObject({ assistantAvailable: false, themeAvailable: false, guideAvailable: false });
    await bare.app.close();
  });

  it('reports assistantAvailable from the key source, not from MODEL_PROVIDER_KEY (criterion 59)', async () => {
    const empty = makeServer(fx, {}, { keySource: recordingSource([], { hasKey: false }) });
    expect((await empty.app.inject({ method: 'GET', url: '/api/config' })).json().assistantAvailable).toBe(false);
    const offered = makeServer(fx, { MODEL_PROVIDER_KEY: undefined }, { keySource: recordingSource([...FAKE_KEYS]) });
    expect((await offered.app.inject({ method: 'GET', url: '/api/config' })).json().assistantAvailable).toBe(true);
    await empty.app.close();
    await offered.app.close();
  });

  it('lists the providers the conformance file marks as passing', async () => {
    const file = path.join(fx.root, 'conformance.json');
    writeFileSync(file, JSON.stringify({ anthropic: 'pass', openai: 'fail', gemini: 'pass' }));
    const s = makeServer(fx, { CONFORMANCE_FILE: file });
    const res = await s.app.inject({ method: 'GET', url: '/api/config' });
    expect(res.json().providersPassing).toEqual(['anthropic', 'gemini']);
    await s.app.close();
  });
});

describe('packs', () => {
  it('serves /packs/index.json: the ids of every directory holding a pack.json, discovered at start-up', async () => {
    const res = await app.inject({ method: 'GET', url: '/packs/index.json' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['cache-control']).toMatch(/max-age/);
    expect(res.json()).toEqual({ ids: ['us', 'us/ca'] });
  });

  it('the index skips directories starting with "_" or "." and directories without a pack.json', async () => {
    const tree = makeFixtureTree();
    mkdirSync(path.join(tree.packsDir, '_template'));
    writeFileSync(path.join(tree.packsDir, '_template', 'pack.json'), JSON.stringify({ id: '_template' }));
    mkdirSync(path.join(tree.packsDir, '.hidden'));
    writeFileSync(path.join(tree.packsDir, '.hidden', 'pack.json'), JSON.stringify({ id: 'hidden' }));
    mkdirSync(path.join(tree.packsDir, 'us', 'ca', 'notes'));
    writeFileSync(path.join(tree.packsDir, 'us', 'ca', 'notes', 'README.md'), '# notes');
    mkdirSync(path.join(tree.packsDir, 'us', 'nv'));
    writeFileSync(path.join(tree.packsDir, 'us', 'nv', 'pack.json'), JSON.stringify({ id: 'us/nv', parentId: 'us' }));
    expect(discoverPackIds(tree.packsDir)).toEqual(['us', 'us/ca', 'us/nv']);
    const s = makeServer(tree);
    const res = await s.app.inject({ method: 'GET', url: '/packs/index.json' });
    expect(res.json()).toEqual({ ids: ['us', 'us/ca', 'us/nv'] });
    await s.app.close();
  });

  it('serves a pack json with content type and cache headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/packs/us/pack.json' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['cache-control']).toMatch(/max-age/);
    expect(res.json()).toMatchObject({ id: 'us' });
  });

  it('serves nested packs', async () => {
    const res = await app.inject({ method: 'GET', url: '/packs/us/ca/pack.json' });
    expect(res.statusCode).toBe(200);
    expect(res.json().parentId).toBe('us');
  });

  it('refuses traversal', async () => {
    // Encoded forms reach the packs handler itself; the plain form is normalised by the router
    // before routing and must never come back as a file from outside the packs directory.
    for (const url of ['/packs/us/..%2fpack.json', '/packs/us/..%2f..%2fpackage.json']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(403);
    }
    for (const url of ['/packs/../package.json', '/packs/us/../../package.json', '/packs/%2e%2e/package.json']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.body, url).not.toContain('@planner/proxy');
      expect(res.headers['content-type'], url).not.toMatch(/json/);
    }
    expect(resolveInside(fx.packsDir, '../package.json', ['.json'])).toEqual({ ok: false, status: 403 });
    expect(resolveInside(fx.packsDir, 'us/../../package.json', ['.json'])).toEqual({ ok: false, status: 403 });
  });

  it('serves only json', async () => {
    const res = await app.inject({ method: 'GET', url: '/packs/README.md' });
    expect(res.statusCode).toBe(404);
  });

  it('never lists a directory', async () => {
    for (const url of ['/packs/us/', '/packs/us', '/packs/', '/packs']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
    }
  });

  it('refuses dotfiles', async () => {
    const res = await app.inject({ method: 'GET', url: '/packs/us/.hidden.json' });
    expect(res.statusCode).toBe(403);
  });
});

describe('theme', () => {
  it('serves theme.json and the logo when THEME_DIR is set', async () => {
    const theme = await app.inject({ method: 'GET', url: '/theme/theme.json' });
    expect(theme.statusCode).toBe(200);
    expect(theme.json()).toMatchObject({ name: 'fixture' });
    const logo = await app.inject({ method: 'GET', url: '/theme/logo.svg' });
    expect(logo.statusCode).toBe(200);
    expect(logo.headers['content-type']).toBe('image/svg+xml');
  });

  it('returns 404 for theme.json when THEME_DIR is unset', async () => {
    const bare = makeServer(fx);
    const res = await bare.app.inject({ method: 'GET', url: '/theme/theme.json' });
    expect(res.statusCode).toBe(404);
    await bare.app.close();
  });

  it('refuses traversal out of the theme dir', async () => {
    const res = await app.inject({ method: 'GET', url: '/theme/..%2fpacks/us/pack.json' });
    expect(res.statusCode).toBe(403);
    expect(resolveInside(fx.themeDir, '../packs/us/pack.json', ['.json'])).toEqual({ ok: false, status: 403 });
  });
});

describe('web app', () => {
  it('serves index.html at the root and for SPA routes', async () => {
    const root = await app.inject({ method: 'GET', url: '/' });
    expect(root.statusCode).toBe(200);
    expect(root.body).toContain('<div id="root">');
    const deep = await app.inject({ method: 'GET', url: '/plan/dashboard' });
    expect(deep.statusCode).toBe(200);
    expect(deep.body).toContain('<div id="root">');
    expect(deep.headers['cache-control']).toBe('no-cache');
  });

  it('serves hashed assets as immutable', async () => {
    const res = await app.inject({ method: 'GET', url: '/assets/app-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toContain('immutable');
  });

  it('does not fall back to index.html for unknown api routes', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not-found' });
  });

  it('answers 503 for page routes when the web build is absent', async () => {
    const s = makeServer(fx, { WEB_DIST: path.join(fx.root, 'no-web') });
    const res = await s.app.inject({ method: 'GET', url: '/' });
    expect(res.statusCode).toBe(503);
    const health = await s.app.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    await s.app.close();
  });
});

describe('security headers and origin policy', () => {
  it('sets every strict header on every route', async () => {
    for (const url of ['/api/health', '/packs/us/pack.json', '/theme/theme.json', '/', '/api/nope']) {
      const res = await app.inject({ method: 'GET', url });
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) expect(res.headers[name], `${url} ${name}`).toBe(value);
    }
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain('img-src \'self\' data:');
    expect(csp).toContain('https://fonts.googleapis.com');
    expect(csp).toContain('https://fonts.gstatic.com');
    expect(csp).toContain("frame-ancestors 'none'");
  });

  it('never emits CORS allow headers', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config', headers: { origin: 'https://localhost:80' } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses a cross-origin request', async () => {
    const byOrigin = await app.inject({ method: 'GET', url: '/api/config', headers: { origin: 'https://evil.example' } });
    expect(byOrigin.statusCode).toBe(403);
    const bySite = await app.inject({ method: 'GET', url: '/api/config', headers: { 'sec-fetch-site': 'cross-site' } });
    expect(bySite.statusCode).toBe(403);
    const same = await app.inject({ method: 'GET', url: '/api/config', headers: { origin: 'http://localhost:8080', host: 'localhost:8080' } });
    expect(same.statusCode).toBe(200);
  });
});
