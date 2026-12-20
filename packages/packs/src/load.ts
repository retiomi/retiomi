// Shared loader plumbing: the error type both loaders throw and the step that turns validated files into Packs
// with the chain check. No filesystem or network here; node.ts and fetch.ts supply the bytes.
import { applyExpiry, expiryWarnings, type ExpiredTable } from './expiry.js';
import { FILE_NAMES } from './schemas.js';
import type { Pack } from './types.js';
import { assemblePack, checkChain, formatIssue, validatePack, type PackFiles, type ValidateOptions, type ValidationIssue, type ValidationReport } from './validate.js';

export interface LoadResult {
  packs: Record<string, Pack>;
  /** Aggregated over every pack; `file` is "<pack id>/<file name>". ok is always true on return (otherwise the loader threw). */
  report: ValidationReport;
  /** Tables switched off because their last day has passed (Decision 62); the packs above no longer carry them. */
  expired: ExpiredTable[];
}

export interface LoadOptions {
  /** Today's date as ISO YYYY-MM-DD; passed through to validatePack for staleness warnings. */
  now: string;
  staleAfterMonths?: number;
}

/** Thrown by loadPackDir and fetchPacks. `report` carries every issue; the message lists them as "file#path: message". */
export class PackLoadError extends Error {
  readonly report: ValidationReport;
  constructor(report: ValidationReport) {
    super(`invalid location pack(s):\n${report.errors.map((e) => `  ${formatIssue(e)}`).join('\n')}`);
    this.name = 'PackLoadError';
    this.report = report;
  }
}

/** Validate each pack's files, assemble the Packs, check the parent chain. Throws PackLoadError on any error. */
export function buildPackSet(sets: ReadonlyArray<{ id: string; files: PackFiles }>, options: LoadOptions): LoadResult {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];
  const packs: Record<string, Pack> = {};
  const expired: ExpiredTable[] = [];
  for (const { id, files } of sets) {
    const vo: ValidateOptions = { now: options.now, expectedId: id, ...(options.staleAfterMonths !== undefined ? { staleAfterMonths: options.staleAfterMonths } : {}) };
    const report = validatePack(files, vo);
    const prefix = (i: ValidationIssue): ValidationIssue => ({ ...i, file: `${id}/${i.file}` });
    errors.push(...report.errors.map(prefix));
    warnings.push(...report.warnings.map(prefix));
    if (report.ok) {
      if (id in packs) errors.push({ file: `${id}/${FILE_NAMES.pack}`, path: '/id', message: `pack id "${id}" appears twice` });
      const assembled = assemblePack(files);
      warnings.push(...expiryWarnings(id, assembled, options.now));
      const applied = applyExpiry(id, assembled, options.now);
      expired.push(...applied.expired);
      packs[id] = applied.pack;
    }
  }
  if (errors.length === 0) errors.push(...checkChain(packs));
  const report: ValidationReport = { ok: errors.length === 0, errors, warnings };
  if (!report.ok) throw new PackLoadError(report);
  return { packs, report, expired };
}
