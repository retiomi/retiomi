// Accounts (D3 taxable fields, D5 withdrawal order, Decision 7). Balances live in typed arrays so a year can be
// snapshotted and replayed cheaply (the healthcare income coupling runs each year twice) and so Monte Carlo can
// drive the same book with its own yearly returns.
// Taxable accounts: the band's nominal mean is the total return; the dividend yield part is recognised as a
// distribution every year (qualified share at gains rates, the rest ordinary) and reinvested, raising the basis;
// the turnover share is sold each December realising gain in proportion to the unrealised share and resetting
// that basis; an as-needed sale realises gain pro rata. Cash growth is interest, taxed as ordinary income.
// Whether a withdrawal is early, and what a required distribution is, are the country module's account rules
// (modules/<country>); the book only records what was taken.

import type { Account, ForecastBand, Plan, ReturnProfile, TaxTreatment } from './model.js';
import { PlanError } from './errors.js';
import { monthlyRate } from './inflation.js';

export class ReturnProfileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReturnProfileError';
  }
}

export const TAX_TREATMENTS: readonly TaxTreatment[] = ['taxable', 'taxDeferred', 'taxFree', 'cash'];

export interface AccountBook {
  ids: string[];
  index: Map<string, number>;
  accounts: Account[];
  treatment: TaxTreatment[];
  /** Person index of the owner, or -1 for joint. Reassigned to the survivor at the owner's death. */
  owner: Int32Array;
  balance: Float64Array;
  basis: Float64Array;
  /** Prior December's balance, for required distributions. */
  priorYearEnd: Float64Array;
  annualRatePct: Float64Array;
  monthlyGrowth: Float64Array;
  dividendMonthly: Float64Array;
  qualifiedShare: Float64Array;
  taxExemptShare: Float64Array;
  turnoverPct: Float64Array;
  /** The country's charge on an early withdrawal does not apply (asked of the module, Decision 94). */
  earlyExempt: boolean[];
  cashIndex: number;
}

export function bandRate(profile: ReturnProfile, account: Account, band: ForecastBand): number {
  const key = account.returnKey ?? account.id;
  const rates = profile.perAccount[key];
  if (!rates) throw new ReturnProfileError(`assumptions.returnProfile.perAccount["${key}"] missing for account "${account.id}"`);
  const r = rates[band];
  if (!r) throw new ReturnProfileError(`assumptions.returnProfile.perAccount["${key}"].${band} missing`);
  // a band without a real mean or spread would turn every balance it touches into NaN, and the projection would carry
  // on with no withdrawals and no totals (issue 74): it is refused, named, instead
  const bad = (['nominalMeanPct', 'deviationPct'] as const).filter((f) => typeof r[f] !== 'number' || !Number.isFinite(r[f]));
  if (bad.length > 0) throw new ReturnProfileError(bad.map((f) => `assumptions.returnProfile.perAccount["${key}"].${band}.${f} is missing for account "${account.id}"`).join('; '));
  return r.nominalMeanPct;
}

export function createBook(plan: Plan, personIds: string[], earlyExempt: (accountId: string) => boolean): AccountBook {
  const n = plan.accounts.length;
  const ids = plan.accounts.map((a) => a.id);
  const index = new Map(ids.map((id, i) => [id, i]));
  if (index.size !== n) throw new Error('accounts: duplicate account id');
  const book: AccountBook = {
    ids,
    index,
    accounts: plan.accounts,
    treatment: plan.accounts.map((a) => a.taxTreatment),
    owner: new Int32Array(n),
    balance: new Float64Array(n),
    basis: new Float64Array(n),
    priorYearEnd: new Float64Array(n),
    annualRatePct: new Float64Array(n),
    monthlyGrowth: new Float64Array(n),
    dividendMonthly: new Float64Array(n),
    qualifiedShare: new Float64Array(n),
    taxExemptShare: new Float64Array(n),
    turnoverPct: new Float64Array(n),
    earlyExempt: plan.accounts.map((a) => earlyExempt(a.id)),
    cashIndex: -1,
  };
  plan.accounts.forEach((a, i) => {
    book.owner[i] = a.ownerId === 'joint' ? -1 : personIds.indexOf(a.ownerId);
    if (a.ownerId !== 'joint' && book.owner[i] === -1) throw new Error(`accounts.${a.id}.ownerId "${a.ownerId}" is not a person in the household`);
    if (typeof a.balance !== 'number' || !Number.isFinite(a.balance)) throw new PlanError(`accounts.${a.id}.balance is missing for account "${a.label}"`);
    book.balance[i] = a.balance;
    book.priorYearEnd[i] = a.balance;
    if (a.taxTreatment === 'taxable') {
      // Details left out (an account the household has not described yet, or one switched to taxable) read as zero:
      // no basis, so every sale is all gain, the conservative reading the coverage map states; no dividends; no turnover.
      const t: Partial<NonNullable<Account['taxable']>> = a.taxable ?? {};
      book.basis[i] = t.costBasis ?? 0;
      book.dividendMonthly[i] = (t.dividendYieldPct ?? 0) / 100 / 12;
      book.qualifiedShare[i] = (t.qualifiedSharePct ?? 0) / 100;
      const exempt = t.taxExemptSharePct ?? 0;
      if (!(exempt >= 0 && exempt <= 100)) throw new Error(`accounts.${a.id}.taxable.taxExemptSharePct must be between 0 and 100, got ${exempt}`);
      book.taxExemptShare[i] = exempt / 100;
      book.turnoverPct[i] = t.turnoverPct ?? 0;
    }
    if (a.taxTreatment === 'cash' && book.cashIndex === -1) book.cashIndex = i;
  });
  if (book.cashIndex === -1) throw new Error('accounts: a cash account is required (income lands there and spending is paid from it)');
  return book;
}

/** Set every account's growth for a year from the band, or from a per-year override (Monte Carlo). */
export function setYearRates(book: AccountBook, profile: ReturnProfile, band: ForecastBand, year: number, override?: (accountId: string, year: number) => number): void {
  for (let i = 0; i < book.ids.length; i++) {
    const a = book.accounts[i] as Account;
    const r = override ? override(a.id, year) : bandRate(profile, a, band);
    book.annualRatePct[i] = r;
    book.monthlyGrowth[i] = monthlyRate(r);
  }
}

export interface GrowthRecognised {
  growthByAccount: Float64Array;
  interest: number;
  qualifiedDividends: number;
  ordinaryDividends: number;
  /** Distributions that are interest free of national income tax (Decision 92). */
  taxExemptInterest: number;
}

/** One month of growth across the book. Negative balances (a depleted cash account) earn nothing. */
export function growMonth(book: AccountBook, acc: GrowthRecognised): void {
  for (let i = 0; i < book.ids.length; i++) {
    const bal = book.balance[i] as number;
    if (bal <= 0) continue;
    const g = bal * (book.monthlyGrowth[i] as number);
    book.balance[i] = bal + g;
    acc.growthByAccount[i] = (acc.growthByAccount[i] as number) + g;
    const t = book.treatment[i];
    if (t === 'cash') acc.interest += g;
    else if (t === 'taxable') {
      const d = bal * (book.dividendMonthly[i] as number);
      // the tax-exempt share comes out first; the qualified share applies to the rest
      const exempt = d * (book.taxExemptShare[i] as number);
      const rest = d - exempt;
      const q = rest * (book.qualifiedShare[i] as number);
      acc.taxExemptInterest += exempt;
      acc.qualifiedDividends += q;
      acc.ordinaryDividends += rest - q;
      book.basis[i] = (book.basis[i] as number) + d;
    }
  }
}

/** Remove up to `amount` from account i; returns the amount taken and the long-term gain realised (taxable only). */
export function takeFrom(book: AccountBook, i: number, amount: number): { taken: number; gain: number } {
  const bal = book.balance[i] as number;
  const taken = Math.min(Math.max(0, amount), Math.max(0, bal));
  if (taken <= 0) return { taken: 0, gain: 0 };
  let gain = 0;
  if (book.treatment[i] === 'taxable') {
    const basis = book.basis[i] as number;
    // The cost of what is sold leaves with it, pro rata, also when the account is worth less than it cost
    // (Decision 90); a loss is not recognised, so the gain is never below zero.
    const basisShare = bal > 0 ? basis / bal : 1;
    gain = Math.max(0, taken * (1 - basisShare));
    book.basis[i] = basis - taken * basisShare;
  }
  book.balance[i] = bal - taken;
  return { taken, gain };
}

/** Add to account i; a taxable account's basis rises by the deposit. */
export function addTo(book: AccountBook, i: number, amount: number): void {
  book.balance[i] = (book.balance[i] as number) + amount;
  if (book.treatment[i] === 'taxable') book.basis[i] = (book.basis[i] as number) + amount;
}

/** Account indexes in withdrawal order: tiers from the strategy, lowest growth (or custom rank) first within a tier. */
export function withdrawalOrder(book: AccountBook, order: TaxTreatment[], withinTier: 'lowestGrowthFirst' | 'custom'): number[] {
  const out: number[] = [];
  for (const tier of order) {
    const members: number[] = [];
    for (let i = 0; i < book.ids.length; i++) if (book.treatment[i] === tier) members.push(i);
    members.sort((a, b) => {
      if (withinTier === 'custom') {
        const ra = (book.accounts[a] as Account).withdrawalRank ?? Number.MAX_SAFE_INTEGER;
        const rb = (book.accounts[b] as Account).withdrawalRank ?? Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
      } else {
        const d = (book.annualRatePct[a] as number) - (book.annualRatePct[b] as number);
        if (d !== 0) return d;
      }
      return a - b;
    });
    out.push(...members);
  }
  return out;
}

export interface WithdrawalRecognised {
  byTreatment: Record<TaxTreatment, number>;
  realisedGain: number;
  taxDeferred: number;
  early: number;
  byAccount: Float64Array;
}

export function emptyWithdrawalRecognised(n: number): WithdrawalRecognised {
  return { byTreatment: { taxable: 0, taxDeferred: 0, taxFree: 0, cash: 0 }, realisedGain: 0, taxDeferred: 0, early: 0, byAccount: new Float64Array(n) };
}

/**
 * Fill `need` from the ordered accounts (cash excluded by the caller when cash itself is short). `isEarly(i)` says
 * whether a tax-deferred withdrawal from account i carries the early-withdrawal penalty this month.
 */
export function withdrawByOrder(book: AccountBook, order: number[], need: number, isEarly: (i: number) => boolean, rec: WithdrawalRecognised): number {
  let remaining = need;
  for (const i of order) {
    if (remaining <= 1e-9) break;
    const { taken, gain } = takeFrom(book, i, remaining);
    if (taken <= 0) continue;
    remaining -= taken;
    const t = book.treatment[i] as TaxTreatment;
    rec.byTreatment[t] += taken;
    rec.byAccount[i] = (rec.byAccount[i] as number) + taken;
    rec.realisedGain += gain;
    if (t === 'taxDeferred') {
      rec.taxDeferred += taken;
      if (!book.earlyExempt[i] && isEarly(i)) rec.early += taken;
    }
  }
  return need - remaining;
}

/**
 * Fill `need` from every account in `order` in proportion to its balance (the "proportional" withdrawal policy,
 * Decision 67), then anything an account could not give from the order. Cash is excluded by the caller, as above.
 */
export function withdrawProportional(book: AccountBook, order: number[], need: number, isEarly: (i: number) => boolean, rec: WithdrawalRecognised): number {
  let total = 0;
  for (const i of order) total += Math.max(0, book.balance[i] as number);
  if (total <= 0 || need <= 0) return withdrawByOrder(book, order, need, isEarly, rec);
  const shares = order.map((i) => (need * Math.max(0, book.balance[i] as number)) / total);
  let got = 0;
  order.forEach((i, k) => {
    const share = shares[k] as number;
    if (share > 0) got += withdrawByOrder(book, [i], share, isEarly, rec);
  });
  if (need - got > 1e-9) got += withdrawByOrder(book, order, need - got, isEarly, rec);
  return got;
}

/** December turnover: sell the stated share, realise its gain, reinvest (basis of the sold share becomes the proceeds). */
export function realiseTurnover(book: AccountBook, i: number): number {
  if (book.treatment[i] !== 'taxable') return 0;
  const bal = book.balance[i] as number;
  if (bal <= 0) return 0;
  const sold = (bal * (book.turnoverPct[i] as number)) / 100;
  const basis = book.basis[i] as number;
  // The part turned over is bought back at today's value, so its cost resets up or down (Decision 90); only a gain
  // is recognised.
  const change = sold * (1 - basis / bal);
  book.basis[i] = basis + change;
  return Math.max(0, change);
}

export function snapshot(book: AccountBook): { balance: Float64Array; basis: Float64Array; owner: Int32Array } {
  return { balance: book.balance.slice(), basis: book.basis.slice(), owner: book.owner.slice() };
}

export function restore(book: AccountBook, s: { balance: Float64Array; basis: Float64Array; owner: Int32Array }): void {
  book.balance.set(s.balance);
  book.basis.set(s.basis);
  book.owner.set(s.owner);
}

export function liquidTotal(book: AccountBook): number {
  let sum = 0;
  for (let i = 0; i < book.ids.length; i++) sum += book.balance[i] as number;
  return sum;
}
