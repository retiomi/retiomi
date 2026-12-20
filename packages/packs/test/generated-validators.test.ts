// The committed precompiled validators (src/generated/validators.js) are what ships in Node and the browser. Two gates:
// regenerating from schema/*.schema.json must reproduce the committed module byte for byte (a schema edit that forgot
// `pnpm -F @planner/packs gen` fails here), and the module must contain no runtime compilation (new Function, eval),
// which the proxy's content security policy forbids.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { DTS_FILE, EXPORTS, JS_FILE, OUTPUT_DIR, write } from '../scripts/gen-validators.mjs';
import * as generated from '../src/generated/validators.js';
import { FILE_KINDS, validatePack } from '../src/index.js';
import { readPackFiles } from '../src/node.js';

const committedJs = readFileSync(path.join(OUTPUT_DIR, JS_FILE), 'utf8');
const committedDts = readFileSync(path.join(OUTPUT_DIR, DTS_FILE), 'utf8');
const tmp = mkdtempSync(path.join(tmpdir(), 'planner-gen-'));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe('generated validators', () => {
  it('regenerating into a temp dir reproduces the committed module and declaration byte for byte (drift gate)', () => {
    write(tmp);
    expect(readFileSync(path.join(tmp, JS_FILE), 'utf8')).toBe(committedJs);
    expect(readFileSync(path.join(tmp, DTS_FILE), 'utf8')).toBe(committedDts);
  });

  it('contains no runtime compilation: no new Function, no eval, no require', () => {
    expect(committedJs).not.toMatch(/new Function/);
    expect(committedJs).not.toMatch(/\beval\s*\(/);
    expect(committedJs).not.toMatch(/\brequire\s*\(/);
    expect(committedJs.startsWith('// GENERATED')).toBe(true);
  });

  it('exports one validator per file kind and the validator agrees with the schema on the fixture pack', () => {
    const names = FILE_KINDS.map((k) => EXPORTS[k]);
    expect([...names].sort()).toEqual(Object.keys(generated).sort());
    for (const name of names) expect(typeof (generated as Record<string, unknown>)[name]).toBe('function');
    const files = readPackFiles(fileURLToPath(new URL('./fixtures/good/fx/', import.meta.url)));
    const report = validatePack(files, { now: '2026-06-01', expectedId: 'fx' });
    expect(report.errors).toEqual([]);
    expect(generated.pack(JSON.parse(files['pack.json'] as string))).toBe(true);
    expect(generated.pack({ id: 'fx', unknown: 1 })).toBe(false);
    expect(generated.pack.errors?.some((e) => e.keyword === 'additionalProperties')).toBe(true);
  });
});
