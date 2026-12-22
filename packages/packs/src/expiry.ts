// Decision 62: every pack table expires, and an expired table is switched off. A data file carries validUntil, the
// last day it may be used, and may carry sectionsValidUntil, an earlier last day for one of its top-level sections.
// The loader removes whatever is past its day before the engine sees the pack, so the resolver reads the nearest pack
// up the chain that is still in date. Pure: today's date is passed in; nothing here reads the clock.

import { FILE_KINDS, FILE_NAMES, PACK_KEYS, type FileKind } from './schemas.js';
import type { Pack } from './types.js';
import type { ValidationIssue } from './validate.js';

/** One table the loader switched off, or will soon. `section` is absent when the whole file is meant. */
export interface ExpiredTable {
  packId: string;
  file: string;
  section?: string;
  validUntil: string;
}

/** How long a file's validUntil may run past the pack's asOf. */
export const MAX_VALIDITY_MONTHS = 36;
/** pack-check warns this many days before a table's last day. */
export const EXPIRY_WARNING_DAYS = 60;

const ISO = /^(\d{4})-(\d{2})-(\d{2})$/;

function addMonths(iso: string, months: number): string {
  const m = ISO.exec(iso);
  if (!m) return iso;
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + months;
  return `${String(Math.floor(total / 12)).padStart(4, '0')}-${String((total % 12) + 1).padStart(2, '0')}-${m[3]}`;
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type DataKind = Exclude<FileKind, 'pack'>;
const DATA_KINDS = FILE_KINDS.filter((k): k is DataKind => k !== 'pack');

function datesOf(file: Record<string, unknown>): { whole: string | undefined; sections: [string, string][] } {
  const whole = typeof file['validUntil'] === 'string' ? (file['validUntil'] as string) : undefined;
  const raw = file['sectionsValidUntil'];
  const sections = raw && typeof raw === 'object' ? Object.entries(raw as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string') : [];
  return { whole, sections };
}

/** The dates' own rules, checked on parsed files: a section may not outlive its file, and no file may run more than
 *  MAX_VALIDITY_MONTHS past the pack's asOf. Errors, not warnings: a date that cannot be trusted is not a date. */
export function checkValidityDates(files: Partial<Record<FileKind, unknown>>, packAsOf: string | undefined): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  for (const kind of DATA_KINDS) {
    const file = files[kind];
    if (!file || typeof file !== 'object') continue;
    const { whole, sections } = datesOf(file as Record<string, unknown>);
    const name = FILE_NAMES[kind];
    if (whole && packAsOf && ISO.test(packAsOf) && whole > addMonths(packAsOf, MAX_VALIDITY_MONTHS)) {
      out.push({ file: name, path: '/validUntil', message: `validUntil ${whole} is more than ${MAX_VALIDITY_MONTHS} months after the pack's asOf ${packAsOf}; set it to when the publisher's next edition is due` });
    }
    for (const [section, date] of sections) {
      if (whole && date > whole) out.push({ file: name, path: `/sectionsValidUntil/${section}`, message: `${date} is after the file's validUntil ${whole}; a section may only expire earlier than its file` });
      if (!(section in (file as Record<string, unknown>))) out.push({ file: name, path: `/sectionsValidUntil/${section}`, message: `names section "${section}", which the file does not carry` });
    }
  }
  return out;
}

/** Every table of one pack whose last day falls before `before` (exclusive), whole files first. */
export function tablesEndingBefore(packId: string, pack: Pack, before: string): ExpiredTable[] {
  const out: ExpiredTable[] = [];
  for (const kind of DATA_KINDS) {
    const file = (pack as unknown as Record<string, unknown>)[PACK_KEYS[kind]];
    if (!file || typeof file !== 'object') continue;
    const { whole, sections } = datesOf(file as Record<string, unknown>);
    if (whole && whole < before) {
      out.push({ packId, file: FILE_NAMES[kind], validUntil: whole });
      continue;
    }
    for (const [section, date] of sections) if (date < before) out.push({ packId, file: FILE_NAMES[kind], section, validUntil: date });
  }
  return out;
}

/** The pack with every table past its last day removed (a table is in date through its validUntil), and the list of
 *  what was removed. Never mutates the input. */
export function applyExpiry(packId: string, pack: Pack, now: string): { pack: Pack; expired: ExpiredTable[] } {
  const expired = tablesEndingBefore(packId, pack, now);
  if (expired.length === 0) return { pack, expired };
  const next = { ...pack } as unknown as Record<string, unknown>;
  for (const e of expired) {
    const kind = DATA_KINDS.find((k) => FILE_NAMES[k] === e.file)!;
    const key = PACK_KEYS[kind];
    if (e.section === undefined) {
      delete next[key];
    } else if (next[key] && typeof next[key] === 'object') {
      const file = { ...(next[key] as Record<string, unknown>) };
      delete file[e.section];
      next[key] = file;
    }
  }
  return { pack: next as unknown as Pack, expired };
}

/** pack-check's warnings: tables already switched off, and tables whose last day is within EXPIRY_WARNING_DAYS. */
export function expiryWarnings(packId: string, pack: Pack, now: string): ValidationIssue[] {
  const soon = addDays(now, EXPIRY_WARNING_DAYS + 1);
  return tablesEndingBefore(packId, pack, soon).map((t) => ({
    file: `${packId}/${t.file}`,
    path: t.section ? `/sectionsValidUntil/${t.section}` : '/validUntil',
    message: t.validUntil < now ? `expired on ${t.validUntil}: switched off; the chain is read instead` : `expires on ${t.validUntil}: refresh it from the publisher's next edition`,
  }));
}

const FILE_WORDS: Record<string, string> = {
  'prices.json': 'local prices',
  'housing.json': 'housing costs and property tax',
  'healthcare.json': 'healthcare costs',
  'inflation.json': 'inflation',
  'taxes.json': 'tax rules',
  'ltc.json': 'long-term care costs',
  'social-insurance.json': 'Social Security rules',
  'returns.json': 'investment return assumptions',
  'facts.json': 'local facts',
};
const SECTION_WORDS: Record<string, string> = {
  medicare: 'Medicare premiums',
  supplemental: 'Medicare supplement rates',
  medicaid: 'Medicaid eligibility',
  marketplace: 'marketplace plan prices',
  subsidy: 'premium tax credit rules',
  typicalOop: 'typical care costs by age',
  privateIntl: 'international health cover prices',
  propertyTax: 'property tax',
};

/** Plain words for one switched-off table, for the app's list: "Florida: Medicare supplement rates, out of date since 2027-03-31". */
export function describeExpired(t: ExpiredTable, packName: string): string {
  const what = t.section ? (SECTION_WORDS[t.section] ?? t.section) : (FILE_WORDS[t.file] ?? t.file);
  return `${packName}: ${what}, published figures valid until ${t.validUntil}`;
}
