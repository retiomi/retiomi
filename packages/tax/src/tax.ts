// Yearly taxes (D5, criteria 13, 13a, 29, 31). Federal: ordinary brackets by filing status, standard deduction
// plus the 65+ additions and the temporary senior bonus with its phase-out, qualified dividends and long-term
// gains stacked on top of ordinary income through the gains brackets, net investment income tax, the social
// insurance taxable-share formula. State: the subnational table of the year's tax residence, benefits exempt or
// not per the table, gains as ordinary income when the table has no gains brackets, early-withdrawal add-on.
// Brackets, deductions and the bonus phase-out start are indexed by general inflation after the last table year
// when the table says so; the investment surtax threshold and the benefit-taxation bases are not indexed, as in law.
// A state may exempt real-estate gains and levy a capital gains excise on the other long-term gains above its own
// deduction, credited against its income tax (Washington, Decision 55).
// Capital gains and losses are netted as the federal capital-gains form does (Decision 100): a net short-term gain is
// ordinary income, a net long-term gain is in the lower-rate band, and a net loss takes up to the yearly limit off
// ordinary income, short-term first, carrying the rest by kind. The Additional Medicare Tax is charged on gross wages
// over a fixed threshold (Decision 100).
// Not modelled in phase 1 (documented): itemised deductions, credits, state senior exemptions.

import type { Bracket, FilingStatus, SocialInsuranceRules, TaxYear, TaxesFile } from '@planner/packs';
import { selfEmploymentTax, type PersonEarnings, type SelfEmploymentRules } from './self-employment.js';
import { payrollTax, type PayrollRules } from './payroll.js';

/** Compounding at a yearly percent rate, as the engine's inflation does (Decision 97: this package imports only the
 *  tables, so it keeps its own copy of the one line). */
function compound(ratePct: number, years: number): number {
  return Math.pow(1 + ratePct / 100, years);
}

export interface TaxInputs {
  filing: FilingStatus;
  /** People aged 65 or more at the end of the year. */
  seniors: number;
  wages: number;
  /** Pensions, annuities, rental and other ordinary non-wage income. */
  pensions: number;
  taxDeferredWithdrawals: number;
  conversions: number;
  interest: number;
  ordinaryDividends: number;
  qualifiedDividends: number;
  /** Interest free of federal income tax (Decision 92). */
  taxExemptInterest: number;
  longTermGains: number;
  /** Short-term gains (taxed as ordinary income after netting). */
  shortTermGains: number;
  /** Short-term losses this year, including any short-term loss carried in from earlier years. */
  shortTermLosses: number;
  /** Long-term losses this year, including any long-term loss carried in from earlier years. */
  longTermLosses: number;
  /** The part of longTermGains from selling real estate (a state may exempt it: Washington). */
  realEstateGains: number;
  /** Gross social insurance benefits received. */
  socialSecurity: number;
  /** Tax-deferred amounts withdrawn before the penalty age from non-exempt accounts. */
  earlyWithdrawals: number;
  preTaxContributions: number;
  /** Each person's net self-employment profit and wages (Decision 99); the profit is ordinary income, not in `wages`. */
  selfEmployment: PersonEarnings[];
}

export interface TaxRules {
  year: number;
  federal: TaxYear;
  federalIndex: number;
  state: TaxYear | null;
  stateIndex: number;
  /** Index factor for a state capital gains excise deduction, from the year the table states it; 1 when absent. */
  stateExciseIndex?: number;
  stateJurisdiction: string;
  socialInsurance: SocialInsuranceRules;
  /** The year's self-employment law (Decision 99); needed only when someone has self-employment profit. */
  selfEmployment?: SelfEmploymentRules | null;
  /** The year's employee payroll tax (Decision 101); needed whenever there are wages. */
  payroll?: PayrollRules | null;
}

/** The year's tax. The fields up to `recognised` are the engine's TaxDetail, listed here so this package needs nothing
 *  from the engine; the compiler checks they still match where the country module hands this to the kernel. */
// jscpd:ignore-start -- these fields repeat the engine's TaxDetail on purpose (Decision 97: the package imports nothing
// from the engine); the compiler, not a shared import, keeps the two in step
export interface TaxResult {
  year: number;
  jurisdiction: string;
  taxableIncome: number;
  ordinaryTax: number;
  capitalGainsTax: number;
  surtax: number; // net investment income tax
  penalties: number; // early withdrawal
  stateTax: number;
  total: number;
  marginalRatePct: number;
  effectiveRatePct: number;
  /** Adjusted gross income the year's tax was computed on. */
  agi: number;
  /** Realised gains, dividends and conversions recognised this year. */
  recognised: { conversions: number; realisedGains: number; dividends: number; taxDeferredWithdrawals: number; benefitsTaxable: number };
  /** Self-employment tax, Additional Medicare Tax on self-employment earnings included (Decision 99). */
  selfEmploymentTax: number;
  /** Modified AGI for the marketplace credit: AGI plus the non-taxable share of benefits and tax-exempt interest. */
  magiMarketplace: number;
  /** Additional Medicare Tax on wages over the filing status threshold; part of the federal total. */
  additionalMedicareTax: number;
  /** The employee's social security and Medicare tax on wages (Decision 101); part of the federal total. */
  payrollTax: number;
  // jscpd:ignore-end
  /** Modified AGI for the 65+ surcharge lookback: AGI plus tax-exempt interest. */
  magiMedicare: number;
  federalTotal: number;
  taxableBenefits: number;
  deductions: number;
  /** Net capital loss left after this year's deduction, by kind, to carry into next year. */
  capitalLossCarryover: { shortTerm: number; longTerm: number };
}

export class TaxTableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TaxTableError';
  }
}

export function emptyTaxInputs(filing: FilingStatus): TaxInputs {
  return {
    filing,
    seniors: 0,
    wages: 0,
    pensions: 0,
    taxDeferredWithdrawals: 0,
    conversions: 0,
    interest: 0,
    ordinaryDividends: 0,
    taxExemptInterest: 0,
    qualifiedDividends: 0,
    longTermGains: 0,
    shortTermGains: 0,
    shortTermLosses: 0,
    longTermLosses: 0,
    realEstateGains: 0,
    socialSecurity: 0,
    earlyWithdrawals: 0,
    preTaxContributions: 0,
    selfEmployment: [],
  };
}

/** The table row in force for a year and the index factor to apply to its thresholds. */
export function selectTaxYear(file: TaxesFile, year: number, generalInflationPct: number): { table: TaxYear; index: number; warning: string | null } {
  if (file.years.length === 0) throw new TaxTableError(`taxes.${file.jurisdiction}.years is empty`);
  let best: TaxYear | null = null;
  for (const row of file.years) {
    if (row.year <= year && (best === null || row.year > best.year)) best = row;
  }
  if (best === null) {
    const earliest = file.years.reduce((a, b) => (a.year < b.year ? a : b));
    return { table: earliest, index: 1, warning: `taxes.${file.jurisdiction}: no table for ${year}; using the ${earliest.year} table unindexed` };
  }
  const index = year > best.year && file.indexBracketsAfterLastYear ? compound(generalInflationPct, year - best.year) : 1;
  return { table: best, index, warning: null };
}

export function bracketTax(taxable: number, brackets: Bracket[], index: number): number {
  let tax = 0;
  let lower = 0;
  for (const b of brackets) {
    const upper = b.upTo === null ? Infinity : b.upTo * index;
    if (taxable <= lower) break;
    const slice = Math.min(taxable, upper) - lower;
    tax += (slice * b.rate) / 100;
    lower = upper;
  }
  return tax;
}

/** Tax on the band [from, to] of taxable income stacked through the brackets (gains on top of ordinary income). */
export function stackedBracketTax(from: number, to: number, brackets: Bracket[], index: number): number {
  return bracketTax(to, brackets, index) - bracketTax(from, brackets, index);
}

/** Federal taxable share of social insurance benefits from provisional income (the two-base formula). */
export function taxableBenefits(benefits: number, otherIncome: number, filing: FilingStatus, t: SocialInsuranceRules['taxation']): number {
  if (benefits <= 0) return 0;
  const key: 'single' | 'marriedJoint' = filing === 'marriedJoint' ? 'marriedJoint' : 'single';
  const provisional = otherIncome + benefits / 2;
  const base1 = t.base1[key];
  const base2 = t.base2[key];
  if (provisional <= base1) return 0;
  const tier1 = Math.min((t.pct1 / 100) * benefits, (t.pct1 / 100) * (provisional - base1));
  if (provisional <= base2) return tier1;
  const tier1Cap = Math.min((t.pct1 / 100) * benefits, (t.pct1 / 100) * (base2 - base1));
  return Math.min((t.pct2 / 100) * benefits, (t.pct2 / 100) * (provisional - base2) + tier1Cap);
}

function federalDeductions(inputs: TaxInputs, table: TaxYear, index: number, year: number, magi: number): number {
  let d = table.standardDeduction[inputs.filing] * index;
  if (table.additionalSeniorDeduction) d += inputs.seniors * table.additionalSeniorDeduction[inputs.filing] * index;
  const bonus = table.seniorBonusDeduction;
  if (bonus && year <= bonus.appliesToYear && inputs.seniors > 0) {
    const start = bonus.phaseOutStart[inputs.filing] * index;
    const full = bonus.amount * inputs.seniors * index;
    const phasedOut = magi > start ? ((magi - start) * bonus.phaseOutRatePct) / 100 : 0;
    d += Math.max(0, full - phasedOut);
  }
  return d;
}

/** Yearly limit on a net capital loss taken off ordinary income (half for married filing separately). */
const CAPITAL_LOSS_LIMIT = 3_000;

interface NettedGains {
  /** Net short-term gain (ordinary income), or minus the deductible net loss. */
  ordinary: number;
  /** Net long-term gain for the lower-rate band. */
  longTerm: number;
  carryover: { shortTerm: number; longTerm: number };
}

/** Each kind's losses offset its own gains, then the other kind's; a net loss is deductible up to the limit, short-term
 *  loss first, and the rest carries over keeping its kind (the federal capital loss carryover worksheet). */
function netGains(inputs: TaxInputs): NettedGains {
  const st = inputs.shortTermGains - inputs.shortTermLosses;
  const lt = inputs.longTermGains - inputs.longTermLosses;
  const net = st + lt;
  if (net >= 0) {
    if (lt <= 0) return { ordinary: net, longTerm: 0, carryover: { shortTerm: 0, longTerm: 0 } };
    if (st >= 0) return { ordinary: st, longTerm: lt, carryover: { shortTerm: 0, longTerm: 0 } };
    return { ordinary: 0, longTerm: net, carryover: { shortTerm: 0, longTerm: 0 } };
  }
  const limit = inputs.filing === 'marriedSeparate' ? CAPITAL_LOSS_LIMIT / 2 : CAPITAL_LOSS_LIMIT;
  const deductible = Math.min(limit, -net);
  const stLossLeft = Math.max(0, -st - Math.max(0, lt));
  const ltLossLeft = Math.max(0, -lt - Math.max(0, st));
  const fromShort = Math.min(deductible, stLossLeft);
  return { ordinary: -deductible, longTerm: 0, carryover: { shortTerm: stLossLeft - fromShort, longTerm: Math.max(0, ltLossLeft - (deductible - fromShort)) } };
}

function computeTaxBody(inputs: TaxInputs, rules: TaxRules): TaxResult {
  const fed = rules.federal;
  const fi = rules.federalIndex;
  const profit = inputs.selfEmployment.reduce((s, p) => s + p.profit, 0);
  let se = { tax: 0, deduction: 0 };
  if (inputs.selfEmployment.some((p) => p.profit > 0)) {
    if (!rules.selfEmployment) throw new TaxTableError(`taxes: no self-employment table for ${rules.year}`);
    se = selfEmploymentTax(inputs.selfEmployment, inputs.filing, rules.selfEmployment);
  }
  const gains = netGains(inputs);
  // profit is ordinary income; half of the self-employment tax comes off it before tax (Decision 99)
  const ordinaryOther = profit - se.deduction + inputs.wages + inputs.pensions + inputs.taxDeferredWithdrawals + inputs.conversions + inputs.interest + inputs.ordinaryDividends - inputs.preTaxContributions + gains.ordinary;
  // qualified dividends stay in the lower-rate band whatever the losses
  const preference = Math.max(0, inputs.qualifiedDividends) + gains.longTerm;
  const otherIncome = ordinaryOther + preference;
  const taxableSs =
    fed.socialSecurityBenefits === 'exempt'
      ? 0
      : fed.socialSecurityBenefits === 'ordinary'
        ? inputs.socialSecurity
        : taxableBenefits(inputs.socialSecurity, otherIncome + inputs.taxExemptInterest, inputs.filing, rules.socialInsurance.taxation);
  const agi = otherIncome + taxableSs;
  // tax-exempt interest is outside AGI, taxable income and the investment surtax; the two income tests add it back
  const magiMarketplace = agi + (inputs.socialSecurity - taxableSs) + inputs.taxExemptInterest;
  const magiMedicare = agi + inputs.taxExemptInterest;
  const deductions = federalDeductions(inputs, fed, fi, rules.year, agi);
  const taxableIncome = Math.max(0, agi - deductions);
  const pref = Math.min(taxableIncome, preference);
  const ordinaryTaxable = taxableIncome - pref;
  const ordinaryTax = bracketTax(ordinaryTaxable, fed.brackets[inputs.filing], fi);
  const cgBrackets = fed.capitalGainsBrackets?.[inputs.filing] ?? fed.brackets[inputs.filing];
  const capitalGainsTax = stackedBracketTax(ordinaryTaxable, taxableIncome, cgBrackets, fi);
  let surtax = 0;
  if (fed.netInvestmentIncomeTax) {
    // the net gain, or the deductible loss, as the surtax form's net gain or loss line takes it
    const nii = inputs.interest + inputs.ordinaryDividends + inputs.qualifiedDividends + gains.ordinary + gains.longTerm;
    const over = Math.max(0, agi - fed.netInvestmentIncomeTax.threshold[inputs.filing]);
    surtax = (Math.max(0, Math.min(nii, over)) * fed.netInvestmentIncomeTax.rate) / 100;
  }
  // On gross wages: pre-tax contributions do not lower them, and the threshold is fixed in law, not indexed.
  const amt = fed.additionalMedicareTax;
  const additionalMedicareTax = amt ? (Math.max(0, inputs.wages - amt.threshold[inputs.filing]) * amt.rate) / 100 : 0;
  // Decision 101: per person, from the wages each person's earnings entry names; not deductible
  let payroll = 0;
  if (inputs.wages > 0) {
    if (!rules.payroll) throw new TaxTableError(`taxes: no payroll tax table for ${rules.year}`);
    payroll = payrollTax(inputs.wages, inputs.selfEmployment.map((p) => p.wages), rules.payroll).tax;
  }
  const federalPenalty = (inputs.earlyWithdrawals * rules.socialInsurance.earlyWithdrawalPenaltyPct) / 100;

  let stateTax = 0;
  let statePenalty = 0;
  const st = rules.state;
  if (st) {
    const si = rules.stateIndex;
    // Real-estate gains a state exempts leave its base and its excise (Washington, Decision 55).
    const exemptGains = st.realEstateGainsExempt ? Math.max(0, Math.min(inputs.realEstateGains, inputs.longTermGains)) : 0;
    const statePreference = Math.max(0, preference - exemptGains);
    let stateIncome = agi - exemptGains;
    if (st.socialSecurityBenefits === 'exempt') stateIncome -= taxableSs;
    if (st.retirementIncome === 'exempt') stateIncome -= inputs.pensions + inputs.taxDeferredWithdrawals + inputs.conversions;
    const stateDeductions = st.standardDeduction[inputs.filing] * si + (st.additionalSeniorDeduction ? inputs.seniors * st.additionalSeniorDeduction[inputs.filing] * si : 0);
    const stateTaxable = Math.max(0, stateIncome - stateDeductions);
    const stCg = st.capitalGainsBrackets?.[inputs.filing];
    if (stCg) {
      const stPref = Math.min(stateTaxable, statePreference);
      stateTax = bracketTax(stateTaxable - stPref, st.brackets[inputs.filing], si) + stackedBracketTax(stateTaxable - stPref, stateTaxable, stCg, si);
    } else {
      stateTax = bracketTax(stateTaxable, st.brackets[inputs.filing], si);
    }
    const ex = st.capitalGainsExcise;
    if (ex) {
      // On long-term gains alone, above one household deduction; the rate thresholds are fixed in law, not indexed.
      const deduction = ex.standardDeduction * (ex.deductionIndexed ? (rules.stateExciseIndex ?? 1) : 1);
      const exciseTaxable = Math.max(0, inputs.longTermGains - exemptGains - deduction);
      const excise = bracketTax(exciseTaxable, ex.brackets, 1);
      stateTax = ex.creditAgainstIncomeTax ? Math.max(stateTax, excise) : stateTax + excise;
    }
    if (st.earlyWithdrawalPenaltyPct) statePenalty = (inputs.earlyWithdrawals * st.earlyWithdrawalPenaltyPct) / 100;
  }
  const penalties = federalPenalty + statePenalty;
  const federalTotal = ordinaryTax + capitalGainsTax + surtax + additionalMedicareTax + payroll + federalPenalty + se.tax;
  const total = federalTotal + stateTax + statePenalty;
  const gross = otherIncome + se.deduction + inputs.preTaxContributions + inputs.socialSecurity;

  return {
    year: rules.year,
    jurisdiction: rules.stateJurisdiction,
    taxableIncome,
    ordinaryTax,
    capitalGainsTax,
    surtax,
    penalties,
    stateTax,
    total,
    marginalRatePct: 0,
    effectiveRatePct: gross > 0 ? (total / gross) * 100 : 0,
    recognised: {
      conversions: inputs.conversions,
      realisedGains: inputs.longTermGains,
      dividends: inputs.ordinaryDividends + inputs.qualifiedDividends,
      taxDeferredWithdrawals: inputs.taxDeferredWithdrawals,
      benefitsTaxable: taxableSs,
    },
    selfEmploymentTax: se.tax,
    agi,
    magiMarketplace,
    additionalMedicareTax,
    payrollTax: payroll,
    magiMedicare,
    federalTotal,
    taxableBenefits: taxableSs,
    deductions,
    capitalLossCarryover: gains.carryover,
  };
}

export function computeTax(inputs: TaxInputs, rules: TaxRules): TaxResult {
  const result = computeTaxBody(inputs, rules);
  result.marginalRatePct = (taxOnAdditionalIncome(inputs, rules, 1000) / 1000) * 100;
  return result;
}

/**
 * Extra total tax (federal plus state) from `amount` more ordinary income this year, recognised as a tax-deferred
 * withdrawal. Wave 2's fill-to-bracket helper and levers price against this; it recomputes the full year so the
 * benefit-taxation, surtax and senior phase-out knock-on effects are all included.
 */
export function taxOnAdditionalIncome(inputs: TaxInputs, rules: TaxRules, amount: number): number {
  const base = computeTaxBody(inputs, rules).total;
  const more = computeTaxBody({ ...inputs, taxDeferredWithdrawals: inputs.taxDeferredWithdrawals + amount }, rules).total;
  return more - base;
}

/** Whether the state table levies any income tax at all (zero-state-tax years of the conversion window). */
export function stateLeviesIncomeTax(state: TaxYear | null, filing: FilingStatus): boolean {
  if (!state) return false;
  return state.brackets[filing].some((b) => b.rate > 0);
}
