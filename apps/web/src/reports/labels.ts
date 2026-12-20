// Words and colours for the report parts. The engine names each part by key (buildReport); this file only says what
// it is called and which theme colour draws it. One hue family per side (docs/design.md 4.14): money in reads in the
// first chart colour, spending in the second, taxes in the third, savings in the fourth; parts inside a family step
// lighter, and every part is named beside its mark so none depends on its colour (2.15).
import type { FlowSourceKey, FlowUseKey, TaxKey, TaxTreatment } from '@planner/engine';

/** A tint of a theme colour towards the surface: 100 is the colour itself. */
export function tint(token: string, pct: number): string {
  return pct >= 100 ? `var(--color-${token})` : `color-mix(in oklab, var(--color-${token}) ${pct}%, var(--color-bg))`;
}

const STEPS = [100, 74, 54, 38];
const step = (token: string, i: number) => tint(token, STEPS[i % STEPS.length]!);

export const SOURCE_LABEL: Record<FlowSourceKey, string> = {
  work: 'Work',
  socialInsurance: 'Social Security',
  pension: 'Pensions',
  annuity: 'Annuities',
  rental: 'Rent received',
  passive: 'Investment and passive income',
  windfall: 'Windfalls',
  other: 'Other income',
  homeSale: 'Home sale',
  fromSavings: 'Drawn from savings',
};

export const SOURCE_FILL: Record<FlowSourceKey, string> = {
  work: step('chart-1', 0),
  socialInsurance: step('chart-1', 1),
  pension: step('chart-1', 2),
  annuity: step('chart-1', 3),
  rental: step('chart-1', 1),
  passive: step('chart-1', 2),
  windfall: step('chart-1', 3),
  other: step('chart-1', 3),
  homeSale: tint('chart-4', 60),
  fromSavings: step('chart-4', 0),
};

export const USE_LABEL: Record<FlowUseKey, string> = {
  living: 'Living costs',
  housing: 'Housing',
  healthcare: 'Healthcare',
  travel: 'Travel',
  other: 'Other spending',
  debtPayments: 'Debt payments',
  oneTime: 'One-time costs',
  homePurchase: 'Home bought',
  incomeTax: 'Federal income tax',
  capitalGainsTax: 'Capital gains tax',
  otherFederalTax: 'Other federal tax',
  stateTax: 'State tax',
  contributions: 'Retirement contributions',
  toSavings: 'Added to savings',
};

export const USE_FILL: Record<FlowUseKey, string> = {
  living: step('chart-2', 0),
  housing: step('chart-2', 1),
  healthcare: step('chart-2', 2),
  travel: step('chart-2', 3),
  other: step('chart-2', 3),
  debtPayments: tint('chart-2', 26),
  oneTime: step('chart-2', 2),
  homePurchase: tint('chart-2', 50),
  incomeTax: step('chart-3', 0),
  capitalGainsTax: step('chart-3', 1),
  otherFederalTax: step('chart-3', 2),
  stateTax: step('chart-3', 3),
  contributions: tint('chart-4', 60),
  toSavings: step('chart-4', 0),
};

export const TAX_LABEL: Record<TaxKey, string> = {
  incomeTax: 'Federal income tax',
  capitalGainsTax: 'Capital gains and dividends tax',
  otherFederalTax: 'Payroll tax, surtax and penalties',
  stateTax: 'State tax',
};

export const TREATMENT_LABEL: Record<TaxTreatment | 'homeEquity' | 'debts', string> = {
  cash: 'Cash',
  taxable: 'Taxable investments',
  taxDeferred: 'Pre-tax (IRA, 401(k))',
  taxFree: 'Roth',
  homeEquity: 'Home equity',
  debts: 'Debts owed',
};

export const TREATMENT_FILL: Record<TaxTreatment | 'homeEquity' | 'debts', string> = {
  cash: tint('chart-4', 60),
  taxable: 'var(--color-chart-1)',
  taxDeferred: 'var(--color-chart-2)',
  taxFree: 'var(--color-chart-3)',
  homeEquity: tint('muted', 55),
  debts: tint('ink', 72),
};

/** The paydown chart: loans in the fixed chart order, the fifth and later a lighter step of the same order. */
export function loanFill(i: number): string {
  const token = `chart-${(i % 4) + 1}`;
  return i < 4 ? `var(--color-${token})` : tint(token, 54);
}

/** The spending rings: a group's own colour, its categories stepping lighter. */
export const GROUP_TOKEN: Record<string, string> = { living: 'chart-1', housing: 'chart-2', healthcare: 'chart-3', travel: 'chart-4', other: 'muted' };

export const SPENDING_LABEL: Record<string, string> = {
  living: 'Living costs',
  housing: 'Housing',
  healthcare: 'Healthcare',
  travel: 'Travel',
  other: 'Other',
  utilities: 'Utilities',
  groceries: 'Groceries',
  dining: 'Dining out',
  transport: 'Transport',
  insurance: 'Insurance',
  leisure: 'Leisure',
  education: 'Education',
  gifts: 'Gifts and giving',
  subscriptions: 'Subscriptions',
  familySupport: 'Family support',
  premiums: 'Insurance premiums',
  outOfPocket: 'Out of pocket',
  oneTime: 'One-time costs',
};

/** The same category key can sit in two groups ("housing" the group and "housing" the budget line); name the line. */
export function spendingLabel(key: string, depth: number): string {
  if (depth === 2 && key === 'housing') return 'Housing costs';
  if (depth === 2 && key === 'healthcare') return 'Healthcare spending';
  if (depth === 2 && key === 'travel') return 'Trips and travel';
  if (depth === 2 && key === 'other') return 'Other spending';
  return SPENDING_LABEL[key] ?? key;
}

export { step as familyStep };
