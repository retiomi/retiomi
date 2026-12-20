import type { FastifyInstance } from 'fastify';

// Strict defaults for every response. The theme font may come from Google Fonts, which is
// the only third-party origin allowed anywhere. Styles allow inline declarations because the
// theme applies its tokens as inline custom properties.
export const CONTENT_SECURITY_POLICY = [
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

export const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': CONTENT_SECURITY_POLICY,
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'strict-transport-security': 'max-age=31536000',
};

export function registerSecurityHeaders(app: FastifyInstance): void {
  app.addHook('onRequest', async (_req, reply) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
  });
  // Same-origin only: no Access-Control-Allow-Origin is ever set, and a cross-origin
  // browser request that announces itself is refused outright.
  app.addHook('onRequest', async (req, reply) => {
    const site = req.headers['sec-fetch-site'];
    if (site === 'cross-site') return reply.code(403).send({ error: 'cross-origin' });
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin !== 'null') {
      let originHostname: string;
      try {
        originHostname = new URL(origin).hostname;
      } catch {
        return reply.code(403).send({ error: 'cross-origin' });
      }
      if (originHostname !== req.hostname) return reply.code(403).send({ error: 'cross-origin' });
    }
    return undefined;
  });
}
