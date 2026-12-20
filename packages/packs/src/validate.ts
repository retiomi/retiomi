// Pack validation (spec D2, Decisions 13, 14, 40). One pass over each file: size, JSON, depth, character and
// text rules, then the closed JSON Schema, then the cross-field rules a schema cannot express (parentId prefix,
// placeholder provenance, staleness). Pure: no clock, no filesystem, no network. Loaders call this at start-up.
import { checkValidityDates } from './expiry.js';
import * as generated from './generated/validators.js';
import type { GeneratedErrorObject as ErrorObject, GeneratedValidator as ValidateFunction } from './generated/validators.js';
import { FILE_KINDS, FILE_NAMES, PACK_KEYS, fileKindFor, type FileKind } from './schemas.js';
import { LICENCE_ALLOWLIST, type Pack, type PackMeta } from './types.js';

export interface ValidationIssue {
  /** File name inside the pack ("prices.json"); loaders prefix it with the pack directory. */
  file: string;
  /** JSON pointer to the offending value ("/groceries/source"); empty for whole-file issues. */
  path: string;
  message: string;
}

export interface ValidationReport {
  ok: boolean;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}

export interface ValidateOptions {
  /** Today's date as ISO YYYY-MM-DD. The validator never reads the clock (Decision 14 staleness is relative to this). */
  now: string;
  /** Months after which an asOf earns a staleness warning. Default 24. */
  staleAfterMonths?: number;
  /** When set, pack.json id must equal it (loaders pass the directory path or the requested id). */
  expectedId?: string;
}

/** Input to validatePack: file name -> raw JSON text (preferred: size and parse are checked) or already-parsed JSON. */
export type PackFiles = Record<string, unknown>;

export const MAX_FILE_BYTES = 2 * 1024 * 1024;
export const MAX_DEPTH = 12;
export const DEFAULT_STALE_AFTER_MONTHS = 24;

// U+0000-0008, 000B, 000C, 000E-001F, 007F (control), 200B-200F (zero-width and marks), 202A-202E and 2066-2069
// (bidirectional overrides and isolates), FEFF (zero-width no-break space).
const BAD_CHAR = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/u;
const INSTRUCTION_LIKE = /\b(ignore|disregard)\b.*\b(instructions?|rules?)\b/i;
const ROLE_PREFIX = /^\s*(system|assistant)\s*:/i;
const NON_HTTPS_SCHEME = /^\s*(javascript|http|ftp|file|data|vbscript|blob|ws|wss)\s*:/i;
const EMBEDDED_HTTP = /\bhttp:\/\//i;
const PLACEHOLDER = /TODO|PLACEHOLDER|example\.com/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

export function formatIssue(issue: ValidationIssue): string {
  return `${issue.file}${issue.path ? `#${issue.path}` : ''}: ${issue.message}`;
}

/** Validate every file of one pack. Returns a report; never throws on bad content. */
export function validatePack(files: PackFiles, options: ValidateOptions): ValidationReport {
  if (!ISO_DATE.test(options.now)) throw new Error(`validatePack: options.now must be an ISO date YYYY-MM-DD, got "${options.now}"`);
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const parsed = new Map<FileKind, unknown>();

  for (const fileName of orderedFileNames(files)) {
    const kind = fileKindFor(fileName);
    if (!kind) {
      errors.push({ file: fileName, path: '', message: `not a pack file; allowed files are ${FILE_KINDS.map((k) => FILE_NAMES[k]).join(', ')}` });
      continue;
    }
    const data = parseFile(fileName, files[fileName], errors);
    if (data === INVALID) continue;
    parsed.set(kind, data);
    const ctx: WalkContext = { file: fileName, errors, warnings, now: options.now, staleAfterMonths: options.staleAfterMonths ?? DEFAULT_STALE_AFTER_MONTHS, depthReported: false };
    walk(data, '', 0, ctx);
    if (ctx.depthReported) continue; // a 200-deep object is rejected on depth alone; the schema has nothing to add
    for (const e of runSchema(kind, data)) errors.push({ file: fileName, ...ajvIssue(e) });
  }

  if (!parsed.has('pack') && !errors.some((e) => e.file === FILE_NAMES.pack)) {
    errors.push({ file: FILE_NAMES.pack, path: '', message: 'pack.json is required' });
  }
  const meta = parsed.get('pack');
  if (isRecord(meta)) checkMeta(meta, parsed.get('taxes'), options, errors);
  const facts = parsed.get('facts');
  if (isRecord(facts)) checkFacts(facts, errors);
  const packAsOf = isRecord(meta) && typeof meta['asOf'] === 'string' ? meta['asOf'] : undefined;
  errors.push(...checkValidityDates(Object.fromEntries(parsed) as Partial<Record<FileKind, unknown>>, packAsOf));

  return { ok: errors.length === 0, errors: dedupe(errors), warnings: dedupe(warnings) };
}

/** Assemble a validated set of files into a Pack. Call only after validatePack reported ok. */
export function assemblePack(files: PackFiles): Pack {
  const read = (name: string): unknown => {
    const v = files[name];
    return typeof v === 'string' ? JSON.parse(v) : v;
  };
  const meta = read(FILE_NAMES.pack);
  if (!isRecord(meta)) throw new Error('assemblePack: pack.json is missing; validate first');
  const pack: Pack = { meta: meta as unknown as PackMeta };
  for (const kind of FILE_KINDS) {
    if (kind === 'pack') continue;
    const data = read(FILE_NAMES[kind]);
    if (data === undefined) continue;
    // The schema has already pinned the shape; the cast is the one place the open JSON becomes the typed Pack.
    (pack as unknown as Record<string, unknown>)[PACK_KEYS[kind]] = data;
  }
  return pack;
}

/** Every parentId must name a pack in the set and no pack may be its own ancestor. Returns issues on pack.json. */
export function checkChain(packs: Readonly<Record<string, Pack>>): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const [id, pack] of Object.entries(packs)) {
    if (pack.meta.id !== id) issues.push({ file: `${id}/${FILE_NAMES.pack}`, path: '/id', message: `pack id "${pack.meta.id}" does not match its key "${id}"` });
    const seen = new Set<string>([id]);
    let parent = pack.meta.parentId;
    while (parent !== null) {
      if (!(parent in packs)) {
        issues.push({ file: `${id}/${FILE_NAMES.pack}`, path: '/parentId', message: `parentId "${parent}" does not resolve to a loaded pack` });
        break;
      }
      if (seen.has(parent)) {
        issues.push({ file: `${id}/${FILE_NAMES.pack}`, path: '/parentId', message: `parentId chain loops through "${parent}"` });
        break;
      }
      seen.add(parent);
      parent = packs[parent]!.meta.parentId;
    }
  }
  return issues;
}

// ---- internals ------------------------------------------------------------------------------------------------

const INVALID = Symbol('invalid');

interface WalkContext {
  file: string;
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
  now: string;
  staleAfterMonths: number;
  depthReported: boolean;
}

function orderedFileNames(files: PackFiles): string[] {
  const known = FILE_KINDS.map((k) => FILE_NAMES[k]).filter((n) => n in files);
  const unknown = Object.keys(files).filter((n) => !fileKindFor(n)).sort();
  return [...known, ...unknown];
}

function parseFile(fileName: string, raw: unknown, errors: ValidationIssue[]): unknown {
  if (typeof raw === 'string') {
    const bytes = new TextEncoder().encode(raw).byteLength;
    if (bytes > MAX_FILE_BYTES) {
      errors.push({ file: fileName, path: '', message: `${bytes} bytes exceeds the ${MAX_FILE_BYTES} byte limit` });
      return INVALID;
    }
    try {
      return JSON.parse(raw);
    } catch (e) {
      errors.push({ file: fileName, path: '', message: `invalid JSON (${(e as Error).message})` });
      return INVALID;
    }
  }
  const bytes = new TextEncoder().encode(JSON.stringify(raw) ?? '').byteLength;
  if (bytes > MAX_FILE_BYTES) {
    errors.push({ file: fileName, path: '', message: `${bytes} bytes exceeds the ${MAX_FILE_BYTES} byte limit` });
    return INVALID;
  }
  return raw;
}

function walk(value: unknown, path: string, depth: number, ctx: WalkContext): void {
  if (typeof value === 'string') {
    checkString(value, path, ctx);
    return;
  }
  if (value === null || typeof value !== 'object') return;
  if (depth + 1 > MAX_DEPTH) {
    if (!ctx.depthReported) ctx.errors.push({ file: ctx.file, path, message: `nesting deeper than ${MAX_DEPTH} levels` });
    ctx.depthReported = true;
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, `${path}/${i}`, depth + 1, ctx));
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}/${escapePointer(key)}`;
    checkString(key, childPath, ctx);
    if (key === 'asOf' && typeof child === 'string') checkStale(child, childPath, ctx);
    if ((key === 'source' || key === 'sourceUrl') && typeof child === 'string') checkProvenance(key, child, childPath, ctx);
    if (key === 'licence' && typeof child === 'string' && !(LICENCE_ALLOWLIST as readonly string[]).includes(child)) {
      ctx.errors.push({ file: ctx.file, path: childPath, message: `licence "${child}" is not on the allowlist (${LICENCE_ALLOWLIST.join(', ')}); commercial or copyrighted datasets cannot ship` });
    }
    walk(child, childPath, depth + 1, ctx);
  }
}

function checkString(s: string, path: string, ctx: WalkContext): void {
  const bad = BAD_CHAR.exec(s);
  if (bad) {
    const code = bad[0].codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0');
    ctx.errors.push({ file: ctx.file, path, message: `contains a control, bidirectional-override or zero-width character (U+${code})` });
  }
  if (INSTRUCTION_LIKE.test(s) || ROLE_PREFIX.test(s)) {
    ctx.errors.push({ file: ctx.file, path, message: 'text reads as an instruction to an assistant; pack text is data shown to the model as a quotation and may not address it' });
  }
  if (NON_HTTPS_SCHEME.test(s) || EMBEDDED_HTTP.test(s)) {
    ctx.errors.push({ file: ctx.file, path, message: 'URL must use https (no http, javascript, data or file URLs)' });
  }
}

function checkProvenance(key: 'source' | 'sourceUrl', s: string, path: string, ctx: WalkContext): void {
  if (s.trim() === '') {
    ctx.errors.push({ file: ctx.file, path, message: `${key} must not be empty; every value needs a publisher and document title with an https link` });
  } else if (PLACEHOLDER.test(s)) {
    ctx.errors.push({ file: ctx.file, path, message: `${key} is a placeholder (contains TODO, PLACEHOLDER or example.com); replace it with the real source before the pack can ship` });
  }
}

function checkStale(asOf: string, path: string, ctx: WalkContext): void {
  const age = monthsBetween(asOf, ctx.now);
  if (age === undefined) return; // not a date; the schema reports it
  if (age > ctx.staleAfterMonths) {
    ctx.warnings.push({ file: ctx.file, path, message: `asOf ${asOf} is older than ${ctx.staleAfterMonths} months as of ${ctx.now}; the figure may be out of date; check the publisher for a newer edition` });
  }
}

/** Whole months from `from` to `to`; undefined when either is not an ISO date. */
export function monthsBetween(from: string, to: string): number | undefined {
  const a = ISO_DATE.exec(from);
  const b = ISO_DATE.exec(to);
  if (!a || !b) return undefined;
  const [, ay, am, ad] = a.map(Number) as [number, number, number, number];
  const [, by, bm, bd] = b.map(Number) as [number, number, number, number];
  let months = (by - ay) * 12 + (bm - am);
  if (bd < ad) months -= 1;
  return months;
}

function checkMeta(meta: Record<string, unknown>, taxes: unknown, options: ValidateOptions, errors: ValidationIssue[]): void {
  const file = FILE_NAMES.pack;
  const id = meta['id'];
  const parentId = meta['parentId'];
  if (typeof id === 'string') {
    if (options.expectedId !== undefined && id !== options.expectedId) {
      errors.push({ file, path: '/id', message: `id "${id}" does not match its location "${options.expectedId}"` });
    }
    const slash = id.lastIndexOf('/');
    const expectedParent = slash === -1 ? null : id.slice(0, slash);
    if (parentId === null || typeof parentId === 'string') {
      if (parentId !== expectedParent) {
        errors.push({
          file,
          path: '/parentId',
          message: expectedParent === null
            ? `a country pack ("${id}") must have parentId null, got "${String(parentId)}"`
            : `parentId must be the id's path prefix "${expectedParent}", got ${parentId === null ? 'null' : `"${parentId}"`}`,
        });
      }
    }
    const country = meta['country'];
    if (typeof country === 'string' && id.slice(0, 2) !== country) {
      errors.push({ file, path: '/country', message: `country "${country}" does not match the id prefix "${id.slice(0, 2)}"` });
    }
    const region = meta['region'];
    const parts = id.split('/');
    if (typeof region === 'string' && parts.length >= 2 && parts[1] !== region) {
      errors.push({ file, path: '/region', message: `region "${region}" does not match the id's region segment "${parts[1]}"` });
    }
    if (typeof region === 'string' && parts.length === 1) {
      errors.push({ file, path: '/region', message: `a country pack ("${id}") must not declare a region` });
    }
  }
  const taxJurisdiction = meta['taxJurisdiction'];
  if (isRecord(taxes) && typeof taxJurisdiction === 'string' && typeof taxes['jurisdiction'] === 'string' && taxes['jurisdiction'] !== taxJurisdiction) {
    errors.push({ file: FILE_NAMES.taxes, path: '/jurisdiction', message: `jurisdiction "${taxes['jurisdiction']}" does not match pack.json taxJurisdiction "${taxJurisdiction}"` });
  }
}

/** JSON Schema cannot say "keys unique": a fact listed twice is one defect, reported on the second entry. */
function checkFacts(file: Record<string, unknown>, errors: ValidationIssue[]): void {
  const list = file['facts'];
  if (!Array.isArray(list)) return; // the schema has already reported the shape
  const seen = new Set<string>();
  list.forEach((item, i) => {
    const key = isRecord(item) ? item['key'] : undefined;
    if (typeof key !== 'string') return;
    if (seen.has(key)) errors.push({ file: FILE_NAMES.facts, path: `/facts/${i}/key`, message: `fact "${key}" is listed twice; each fact may be switched on once per pack` });
    seen.add(key);
  });
}

// The validators are precompiled from schema/*.schema.json by scripts/gen-validators.mjs (`pnpm -F @planner/packs gen`)
// into generated/validators.js: the same module runs in Node (CI, pack-check, the proxy) and in the browser, with no
// schema compilation at run time (ajv's compiler uses new Function, which the proxy's content security policy forbids).
const VALIDATORS: Readonly<Record<FileKind, ValidateFunction>> = {
  pack: generated.pack,
  prices: generated.prices,
  housing: generated.housing,
  healthcare: generated.healthcare,
  inflation: generated.inflation,
  taxes: generated.taxes,
  ltc: generated.ltc,
  'social-insurance': generated.socialInsurance,
  returns: generated.returns,
  facts: generated.facts,
};

function validatorFor(kind: FileKind): ValidateFunction {
  return VALIDATORS[kind];
}

function runSchema(kind: FileKind, data: unknown): ErrorObject[] {
  const fn = validatorFor(kind);
  fn(data);
  return fn.errors ?? [];
}

function ajvIssue(e: ErrorObject): { path: string; message: string } {
  const params = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'additionalProperties':
      return { path: `${e.instancePath}/${escapePointer(String(params['additionalProperty']))}`, message: `unknown field "${String(params['additionalProperty'])}"; the schema is closed` };
    case 'required':
      return { path: `${e.instancePath}/${escapePointer(String(params['missingProperty']))}`, message: `missing required field "${String(params['missingProperty'])}"` };
    case 'enum':
      return { path: e.instancePath, message: `must be one of: ${(params['allowedValues'] as unknown[]).map(String).join(', ')}` };
    case 'minimum':
    case 'maximum':
    case 'exclusiveMinimum':
    case 'exclusiveMaximum':
      return { path: e.instancePath, message: `${e.message ?? 'out of range'} (outside the sanity band)` };
    case 'pattern':
      return { path: e.instancePath, message: `${e.message ?? 'does not match the required pattern'}${e.schemaPath.includes('httpsUrl') ? ' (URL must use https)' : ''}` };
    default:
      return { path: e.instancePath, message: e.message ?? e.keyword };
  }
}

function escapePointer(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1');
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function dedupe(issues: ValidationIssue[]): ValidationIssue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const k = `${i.file}\u0000${i.path}\u0000${i.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
