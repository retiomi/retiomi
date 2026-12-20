// Issue 3: the adviser guide directory, served at /guide/* the way the theme is: only when GUIDE_DIR is set, only
// .json, nothing outside the directory, and never the single-page fallback.
import { afterAll, describe, expect, it } from 'vitest';
import { resolveInside } from '../src/staticFiles.js';
import { makeFixtureTree, makeServer } from './helpers.js';

const fx = makeFixtureTree();
const server = makeServer(fx, { GUIDE_DIR: fx.guideDir });
const app = server.app;
afterAll(() => app.close());

describe('guide', () => {
  it('serves overlay.json when GUIDE_DIR is set', async () => {
    const res = await app.inject({ method: 'GET', url: '/guide/overlay.json' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/json/);
    expect(res.headers['cache-control']).toMatch(/max-age/);
    expect(res.json()).toMatchObject({ schema: 'intake-guide-overlay/1', id: 'fixture' });
  });

  it('reports guideAvailable in /api/config', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config' });
    expect(res.json()).toMatchObject({ guideAvailable: true, themeAvailable: false });
  });

  it('returns 404 for overlay.json when GUIDE_DIR is unset, not the single-page fallback', async () => {
    const bare = makeServer(fx);
    const res = await bare.app.inject({ method: 'GET', url: '/guide/overlay.json' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'no-guide' });
    const plain = await bare.app.inject({ method: 'GET', url: '/guide' });
    expect(plain.statusCode).toBe(404);
    expect(plain.json()).toEqual({ error: 'not-found' });
    await bare.app.close();
  });

  it('refuses traversal out of the guide dir', async () => {
    const res = await app.inject({ method: 'GET', url: '/guide/..%2fpacks/us/pack.json' });
    expect(res.statusCode).toBe(403);
    expect(resolveInside(fx.guideDir, '../theme/theme.json', ['.json'])).toEqual({ ok: false, status: 403 });
  });

  it('serves nothing but .json from the guide dir', async () => {
    const res = await app.inject({ method: 'GET', url: '/guide/notes.md' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not-found' });
  });

  it('a missing file in the guide dir is a 404, not the single-page fallback', async () => {
    const res = await app.inject({ method: 'GET', url: '/guide/other.json' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not-found' });
  });
});
