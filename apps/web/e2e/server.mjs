// Tiny static fixture server for the E2E suite: serves the built app with a single-page fallback, the repository's
// packs as read-only JSON, a theme directory chosen by THEME_DIR (unset: 404, the placeholder), an adviser guide
// directory chosen by GUIDE_DIR (unset: 404, the shipped guide), and a fixture /api/config. Sends the proxy's content-security-policy so the tests run under the real CSP.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.resolve(here, '../dist');
const PACKS = path.resolve(here, '../../../packs');
const THEME = process.env.THEME_DIR ? path.resolve(process.env.THEME_DIR) : null;
const GUIDE = process.env.GUIDE_DIR ? path.resolve(process.env.GUIDE_DIR) : null;
const PORT = Number(process.env.PORT ?? 4173);
// The proxy's exact CSP: no 'unsafe-eval'. @planner/packs validates with precompiled validators, so the whole suite
// runs under the production policy (csp.spec.ts asserts it).
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

function inside(root, rest, exts) {
  const segments = rest.split('/').filter(Boolean);
  if (segments.some((s) => s === '..' || s.startsWith('.'))) return null;
  const file = path.resolve(root, ...segments);
  if (!file.startsWith(root + path.sep) && file !== root) return null;
  const ext = path.extname(file).toLowerCase();
  if (exts && !exts.includes(ext)) return null;
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  return { file, ext };
}

function send(res, status, body, type) {
  res.writeHead(status, { 'content-type': type, 'content-security-policy': CSP, 'cache-control': 'no-cache' });
  res.end(body);
}

function sendFile(res, file, ext) {
  res.writeHead(200, { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'content-security-policy': CSP, 'cache-control': 'no-cache' });
  createReadStream(file).pipe(res);
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  if (p === '/api/config') return send(res, 200, JSON.stringify({ provider: 'anthropic', assistantAvailable: false, allowances: { daily: 40, monthly: 400 }, themeAvailable: THEME !== null, guideAvailable: GUIDE !== null, providersPassing: [], version: 'e2e' }), TYPES['.json']);
  if (p === '/api/health') return send(res, 200, JSON.stringify({ ok: true, version: 'e2e' }), TYPES['.json']);
  if (p.startsWith('/packs/')) {
    const hit = inside(PACKS, p.slice('/packs/'.length), ['.json']);
    return hit ? sendFile(res, hit.file, hit.ext) : send(res, 404, '{"error":"not-found"}', TYPES['.json']);
  }
  if (p.startsWith('/theme/')) {
    if (!THEME) return send(res, 404, '{"error":"no-theme"}', TYPES['.json']);
    const hit = inside(THEME, p.slice('/theme/'.length), ['.json', '.svg', '.png', '.ico', '.woff2']);
    return hit ? sendFile(res, hit.file, hit.ext) : send(res, 404, '{"error":"not-found"}', TYPES['.json']);
  }
  if (p.startsWith('/guide/')) {
    if (!GUIDE) return send(res, 404, '{"error":"no-guide"}', TYPES['.json']);
    const hit = inside(GUIDE, p.slice('/guide/'.length), ['.json']);
    return hit ? sendFile(res, hit.file, hit.ext) : send(res, 404, '{"error":"not-found"}', TYPES['.json']);
  }
  const hit = inside(DIST, p, null);
  if (hit) return sendFile(res, hit.file, hit.ext);
  const index = path.join(DIST, 'index.html');
  if (!existsSync(index)) return send(res, 503, 'no web build: run pnpm -F @planner/web build', 'text/plain');
  return sendFile(res, index, '.html');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`e2e fixture server on http://127.0.0.1:${PORT} (theme: ${THEME ?? 'placeholder'}, guide: ${GUIDE ?? 'shipped'}, strict csp)`);
});
