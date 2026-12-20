// An OFX or QFX statement file read by rules (Decision 93): each transaction's posted date, amount, type, name, memo
// and id, and the account's id. Both forms of the format are read: the older one where a value's tag is never
// closed, and the XML one where it is. A transaction block is closed in both. A file with no transactions, or one
// that ends inside a block, is refused, never read as empty. No model here.

import type { RowKind, StatementRow } from './csv-columns.js';

export type OfxReading = { ok: true; accountId: string | undefined; rows: StatementRow[] } | { ok: false; reason: string };

/** The value after `<TAG>` up to the next tag or line end, in either form. */
function field(block: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'i').exec(block);
  const v = m?.[1]?.trim();
  return v === undefined || v === '' ? undefined : unescape(v);
}

function unescape(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}

/** The file's own word for a transaction, where it bears on whether the row is spending. */
function kindOf(type: string | undefined): RowKind | undefined {
  switch ((type ?? '').toUpperCase()) {
    case 'XFER':
      return 'transfer';
    case 'PAYMENT':
      return 'payment';
    case 'FEE':
    case 'SRVCHG':
      return 'fee';
    case 'INT':
      return 'interest';
    default:
      return undefined;
  }
}

export function readOfx(text: string): OfxReading {
  if (!/<OFX>/i.test(text)) return { ok: false, reason: 'not an OFX file' };
  const opens = [...text.matchAll(/<STMTTRN>/gi)].length;
  const closes = [...text.matchAll(/<\/STMTTRN>/gi)].length;
  if (opens !== closes || !/<\/OFX>\s*$/i.test(text)) return { ok: false, reason: 'file is cut off' };
  if (opens === 0) return { ok: false, reason: 'no transactions in the file' };
  const rows: StatementRow[] = [];
  for (const m of text.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)) {
    const block = m[1] as string;
    const posted = /^(\d{4})(\d{2})(\d{2})/.exec(field(block, 'DTPOSTED') ?? '');
    const amount = Number(field(block, 'TRNAMT'));
    if (!posted || !Number.isFinite(amount) || field(block, 'TRNAMT') === undefined) return { ok: false, reason: 'a transaction has no date or no amount' };
    const name = field(block, 'NAME');
    const memo = field(block, 'MEMO');
    const description = [name, memo].filter((s): s is string => s !== undefined).join(' ').replace(/\s+/g, ' ').trim();
    const type = field(block, 'TRNTYPE')?.toLowerCase();
    const kind = kindOf(type);
    const id = field(block, 'FITID');
    // the format writes money out of the account as a negative amount
    rows.push({ date: `${posted[1]}-${posted[2]}-${posted[3]}`, description: description === '' ? 'Unnamed transaction' : description, amount: amount === 0 ? 0 : -amount, ...(type ? { type } : {}), ...(kind ? { kind } : {}), ...(id ? { id } : {}) });
  }
  return { ok: true, accountId: field(text, 'ACCTID'), rows };
}
