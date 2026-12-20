import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FastifyReply } from 'fastify';

export const CONTENT_TYPES: Record<string, string> = {
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};

export type ResolveResult = { ok: true; file: string; ext: string } | { ok: false; status: 403 | 404 };

// Resolves a request path inside `root` or says why not. Refuses traversal, hidden files,
// encoded tricks and any extension outside the allowlist; a directory is a 404, never a listing.
export function resolveInside(root: string, requestPath: string, allowedExts: readonly string[]): ResolveResult {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return { ok: false, status: 403 };
  }
  if (decoded.includes('\0') || decoded.includes('\\')) return { ok: false, status: 403 };
  const segments = decoded.split('/').filter((s) => s !== '');
  if (segments.length === 0) return { ok: false, status: 404 };
  for (const s of segments) {
    if (s === '.' || s === '..' || s.startsWith('.')) return { ok: false, status: 403 };
  }
  const file = path.resolve(root, ...segments);
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (!file.startsWith(rootWithSep)) return { ok: false, status: 403 };
  const ext = path.extname(file).toLowerCase();
  if (!allowedExts.includes(ext)) return { ok: false, status: 404 };
  return { ok: true, file, ext };
}

export async function sendInside(
  reply: FastifyReply,
  root: string,
  requestPath: string,
  allowedExts: readonly string[],
  cacheControl: string,
): Promise<FastifyReply> {
  const resolved = resolveInside(root, requestPath, allowedExts);
  if (!resolved.ok) return reply.code(resolved.status).send({ error: resolved.status === 403 ? 'forbidden' : 'not-found' });
  let info;
  try {
    info = await stat(resolved.file);
  } catch {
    return reply.code(404).send({ error: 'not-found' });
  }
  if (!info.isFile()) return reply.code(404).send({ error: 'not-found' });
  reply.header('content-type', CONTENT_TYPES[resolved.ext] ?? 'application/octet-stream');
  reply.header('cache-control', cacheControl);
  reply.header('content-length', String(info.size));
  return reply.send(createReadStream(resolved.file));
}
