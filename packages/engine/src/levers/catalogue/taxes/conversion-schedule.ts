// A conversion schedule in the window: fill to the top of the 24% federal bracket in every year of the scenario's
// conversion window (Decision 34). Applies when the baseline run reports a window and a tax-free account exists.

import { type CatalogueModule, type LeverEntry } from '../../index.js';
import { fillToBracket, isFillToBracketTransfer } from '../../../modules/us/index.js';

export const CONVERSION_BRACKET_PCT = 24;

export const entry: LeverEntry = {
  id: 'taxes.conversion-schedule',
  group: 'taxes',
  label: `Convert to the ${CONVERSION_BRACKET_PCT}% bracket top through the window`,
  description: 'Each year of the conversion window, convert tax-deferred money up to the top of the 24% federal bracket.',
  reversibility: 'irreversible',
  effort: 'some-admin',
  applies: (plan, ctx) => {
    const w = ctx.baseline.conversions.window;
    if (!w) return null;
    if (!plan.accounts.some((a) => a.taxTreatment === 'taxFree')) return null;
    if (plan.transfers.some(isFillToBracketTransfer)) return null;
    return `conversion window ${w.fromYear} to ${w.toYear}${w.zeroStateTaxYears.length > 0 ? ` with zero-state-tax years ${w.zeroStateTaxYears.join(', ')}` : ''}`;
  },
  apply: (plan, ctx) => {
    const w = ctx.baseline.conversions.window;
    if (!w) return plan;
    const card = fillToBracket(plan, ctx.packs, { fromYear: w.fromYear, toYear: w.toYear, bracketTopPct: CONVERSION_BRACKET_PCT, band: ctx.band, startYear: ctx.startYear });
    return { ...plan, transfers: [...plan.transfers, ...card.generatedTransfers] };
  },
  extras: (before, after) => ({
    totalConverted: after.years.reduce((s, y) => s + y.conversions, 0) - before.years.reduce((s, y) => s + y.conversions, 0),
    lifetimeTaxesChange: after.headline.lifetimeTaxes - before.headline.lifetimeTaxes,
    lifetimeRmdChange: after.conversions.lifetimeRmd - before.conversions.lifetimeRmd,
  }),
};

export const module: CatalogueModule = { entries: () => [entry] };
