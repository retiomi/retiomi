// The code gate (issue 1): every user-facing string in the tree checked against the no-advice rules. It reads
// source files line by line with comments removed, so a hit points at a file and line; a hit is allowed only by an
// entry in rules/allowlist.json that names the file, the rule, the matched words and the reason. Node only.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import allow from '../rules/allowlist.json' with { type: 'json' };
import { findAdvice, type AdviceHit } from './index.js';

export interface ScanHit extends AdviceHit {
  file: string;
  line: number;
}

export interface AllowEntry {
  file: string;
  rule: string;
  match: string;
  reason: string;
}

export const ALLOWLIST: readonly AllowEntry[] = allow as AllowEntry[];

/** What the gate reads: the app, the engine and estimators (lever and estimate text), the proxy, packs and guides. */
export const SCAN_ROOTS = ['apps/web/src', 'apps/web/index.html', 'apps/proxy/src', 'packages/engine/src', 'packages/estimators/src', 'packs', 'guides'];
const EXTENSIONS = /\.(?:tsx?|json|md|html)$/;
const SKIP = /(?:^|\/)(?:node_modules|dist|generated|test|__tests__)(?:\/|$)|\.test\.tsx?$|\.d\.ts$/;

function files(root: string, dir: string): string[] {
  const full = join(root, dir);
  let st;
  try {
    st = statSync(full);
  } catch {
    return [];
  }
  if (st.isFile()) return EXTENSIONS.test(dir) ? [dir] : [];
  const out: string[] = [];
  for (const name of readdirSync(full)) {
    const rel = join(dir, name);
    if (SKIP.test(rel)) continue;
    out.push(...files(root, rel));
  }
  return out;
}

/** The file's lines with block and line comments blanked (a "//" inside a URL stays). */
export function codeLines(source: string, isCode: boolean): string[] {
  if (!isCode) return source.split('\n');
  const noBlocks = source.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  return noBlocks.split('\n').map((l) => l.replace(/(^|[^:"'`\\])\/\/.*$/, '$1'));
}

export function scanTree(root: string): ScanHit[] {
  const hits: ScanHit[] = [];
  for (const scanRoot of SCAN_ROOTS) {
    for (const file of files(root, scanRoot)) {
      const lines = codeLines(readFileSync(join(root, file), 'utf8'), /\.tsx?$/.test(file));
      lines.forEach((text, i) => {
        for (const h of findAdvice(text)) hits.push({ ...h, file: relative('.', file), line: i + 1 });
      });
    }
  }
  return hits;
}

export function isAllowed(hit: ScanHit, list: readonly AllowEntry[] = ALLOWLIST): boolean {
  return list.some((a) => a.file === hit.file && a.rule === hit.rule && hit.match.toLowerCase() === a.match.toLowerCase());
}
