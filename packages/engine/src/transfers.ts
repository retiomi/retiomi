// Transfers between accounts (D5 conversions, Decisions 34 and 35). A conversion moves money from a tax-deferred
// account to a tax-free one and recognises it as ordinary income in that year; the tax it adds is paid at year
// end from `taxFromAccountId` (default: the first taxable account, else cash). A plain transfer moves money;
// leaving a taxable account realises gain pro rata, leaving a tax-deferred account for anything but another
// tax-deferred account is a withdrawal (recognised, penalised when early), arriving in a taxable account raises its
// basis by the amount.

import type { Plan, Transfer } from './model.js';
import { addTo, takeFrom, type AccountBook } from './accounts.js';

export interface TransferRecognised {
  conversions: number;
  realisedGain: number;
  taxDeferredWithdrawals: number;
  early: number;
  /** Conversions applied this year with the account that pays their tax. */
  conversionEvents: { transferId: string; amount: number; taxFromIndex: number }[];
}

export function emptyTransferRecognised(): TransferRecognised {
  return { conversions: 0, realisedGain: 0, taxDeferredWithdrawals: 0, early: 0, conversionEvents: [] };
}

export function defaultTaxFromIndex(plan: Plan, book: AccountBook): number {
  const taxable = plan.accounts.findIndex((a) => a.taxTreatment === 'taxable');
  return taxable >= 0 ? taxable : book.cashIndex;
}

export function applyTransfer(book: AccountBook, plan: Plan, t: Transfer, isEarly: (i: number) => boolean, rec: TransferRecognised): void {
  const from = book.index.get(t.fromAccountId);
  const to = book.index.get(t.toAccountId);
  if (from === undefined) throw new Error(`transfers.${t.id}.fromAccountId "${t.fromAccountId}" is not an account`);
  if (to === undefined) throw new Error(`transfers.${t.id}.toAccountId "${t.toAccountId}" is not an account`);
  if (t.kind === 'conversion') {
    if (book.treatment[from] !== 'taxDeferred') throw new Error(`transfers.${t.id}: a conversion must come from a taxDeferred account`);
    if (book.treatment[to] !== 'taxFree') throw new Error(`transfers.${t.id}: a conversion must go to a taxFree account`);
    const { taken } = takeFrom(book, from, t.amount);
    if (taken <= 0) return;
    addTo(book, to, taken);
    rec.conversions += taken;
    let taxFrom: number;
    if (t.taxFromAccountId !== undefined) {
      const idx = book.index.get(t.taxFromAccountId);
      if (idx === undefined) throw new Error(`transfers.${t.id}.taxFromAccountId "${t.taxFromAccountId}" is not an account`);
      taxFrom = idx;
    } else {
      taxFrom = defaultTaxFromIndex(plan, book);
    }
    rec.conversionEvents.push({ transferId: t.id, amount: taken, taxFromIndex: taxFrom });
    return;
  }
  const { taken, gain } = takeFrom(book, from, t.amount);
  if (taken <= 0) return;
  rec.realisedGain += gain;
  if (book.treatment[from] === 'taxDeferred' && book.treatment[to] !== 'taxDeferred') {
    rec.taxDeferredWithdrawals += taken;
    if (!book.earlyExempt[from] && isEarly(from)) rec.early += taken;
  }
  addTo(book, to, taken);
}
