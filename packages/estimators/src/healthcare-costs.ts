// Care costs from their shape (Decision 59). The interview never asks for a condition, a drug or a procedure: only how
// close to the plan's out-of-pocket maximum a person comes, whether an ongoing cost is high before insurance, which
// years they expect heavy care (the years only) and, if known, last year's out-of-pocket. The rules map those answers
// to the segment fields the engine prices: healthBand, careLevel, capYears and oopOverrideAnnual. The result carries
// ready-made plan changes for the person's healthcare segments so the assistant proposes them without retyping.

import type { HealthBand, HealthcareFile, MetalTier, UtilisationRow } from '@planner/packs';
import { choosePlan, expectedOutOfPocket, marketplaceFor, segmentPath, usPlan, type EstimateBasis } from '@planner/engine';
import { AnswerError, answersForBasis, optionalText, readBoolean, readChoice, readNumber, validateAnswers, type Answers, type Estimate, type EstimateContext, type Estimator, type Interview } from './types.js';

export const healthcareCostsInterview: Interview = {
  id: 'healthcare-costs',
  title: 'How much care costs you',
  questions: [
    { id: 'personId', text: 'Which person is this about?', kind: 'text', optional: true },
    { id: 'locationId', text: 'Which location should the estimate be priced for? The default is your home.', kind: 'text', optional: true },
    {
      id: 'typicalYear',
      text: "In a typical year, how close do you come to your plan's out-of-pocket maximum?",
      kind: 'single',
      // not needed when an ongoing high cost already settles the person at the cap; estimate() checks the pair
      optional: true,
      options: [
        { id: 'rarely', label: 'Rarely anywhere near it' },
        { id: 'some-years', label: 'Some years' },
        { id: 'every-year', label: 'Every year' },
      ],
    },
    { id: 'ongoingCosts', text: 'Is there an ongoing prescription or regular tests that cost a lot before insurance?', kind: 'boolean', defaultValue: false, optional: true },
    { id: 'heavyYears', text: 'Are there years you expect much more care than usual? Give the years only, for example 2029, 2030. No reason is needed.', kind: 'text', optional: true },
    { id: 'lastYearOop', text: 'Roughly what did you pay out of pocket for care last year, not counting premiums? Leave it blank if you do not know.', kind: 'number', unit: 'dollars', optional: true },
    { id: 'smoker', text: 'Do you smoke or use tobacco? Insurers may charge more for it.', kind: 'boolean', defaultValue: false },
  ],
};

export interface SegmentChange {
  path: string;
  label: string;
  value: unknown;
}

export interface HealthcareCostsResult {
  personId: string | undefined;
  healthBand: HealthBand;
  careLevel: 'usual' | 'at-cap';
  capYears: number[];
  oopOverrideAnnual: number | null;
  tobacco: boolean;
  /** Annual out-of-pocket in start-year dollars for a usual year, after the plan cap. */
  careAnnual: { low: number; expected: number; high: number };
  /** The marketplace plan maximum that bounds a heavy year; null when no marketplace plan prices this location. */
  oopMaxAnnual: number | null;
  /** Plain sentences for the card: what the answers mean for the price, never why. */
  reasons: string[];
  /** Plan changes for this person's healthcare segments, ready for plan.propose. */
  changes: SegmentChange[];
}

/** Four-digit years from free text ("2029, 2030 and 2032"), unique, in order, within the planning horizon. */
export function parseYears(text: string | undefined, startYear: number): number[] {
  if (text === undefined) return [];
  const years = [...text.matchAll(/\b(19|20|21)\d{2}\b/g)].map((m) => Number(m[0]));
  const bad = years.find((y) => y < startYear || y > startYear + 80);
  if (bad !== undefined) throw new AnswerError('heavyYears', `${bad} is outside the plan's years (${startYear} onward)`);
  return [...new Set(years)].sort((a, b) => a - b);
}

type Marketplace = NonNullable<HealthcareFile['marketplace']>;
type Utilisation = NonNullable<HealthcareFile['utilisation']>;

const settlesCap = (answers: Answers) => answers['typicalYear'] === 'every-year' || answers['ongoingCosts'] === true;

/** The generic check, plus the pair rule: either answer alone settles the cap; when neither does, both are needed. */
function validateCosts(answers: Answers): ReturnType<typeof validateAnswers> {
  const v = validateAnswers(healthcareCostsInterview, answers);
  if (settlesCap(answers)) return v;
  const blank = (id: string) => answers[id] === undefined || answers[id] === '';
  const missing = [...v.missing, ...['typicalYear', 'ongoingCosts'].filter(blank)];
  return { ok: missing.length === 0, missing };
}

function estimate(answers: Answers, ctx: EstimateContext): Estimate<HealthcareCostsResult> {
  const v = validateCosts(answers);
  if (!v.ok) throw new AnswerError(v.missing[0] as string, `missing answers: ${v.missing.join(', ')}`);
  // Either answer alone settles a person at the cap: reaching the maximum every year, or an ongoing high cost. Only
  // when neither does are both needed to tell a light year from a moderate one.
  const has = (id: string) => answers[id] !== undefined && answers[id] !== '';
  const typical = has('typicalYear') ? readChoice(healthcareCostsInterview, answers, 'typicalYear') : undefined;
  const ongoing = has('ongoingCosts') ? readBoolean(answers, 'ongoingCosts') : undefined;
  const tobacco = readBoolean(answers, 'smoker');
  const capYears = parseYears(optionalText(answers, 'heavyYears'), ctx.startYear);
  const lastYear = answers['lastYearOop'] === undefined || answers['lastYearOop'] === '' ? null : readNumber(answers, 'lastYearOop', { min: 0 });
  const personId = optionalText(answers, 'personId') ?? ctx.plan?.household.people[0]?.id;

  const atCap = typical === 'every-year' || ongoing;
  const healthBand: HealthBand = atCap ? 'complex' : typical === 'some-years' ? 'managed' : 'good';
  const careLevel: HealthcareCostsResult['careLevel'] = atCap ? 'at-cap' : 'usual';
  const oopOverrideAnnual = !atCap && lastYear !== null ? lastYear : null;

  const locationId = optionalText(answers, 'locationId') ?? ctx.plan?.household.homeLocationId;
  if (locationId === undefined) throw new AnswerError('locationId', 'no location given and no plan to take the home location from');
  const { resolver } = ctx;
  const utilisation = resolver.require<Utilisation>(locationId, 'healthcare.utilisation');
  const row = utilisation.value.rows.find((r) => r.band === healthBand) as UtilisationRow | undefined;
  if (!row) throw new Error(`${utilisation.basis.packId}: healthcare.utilisation.rows has no row for band "${healthBand}"`);
  const index = resolver.require<number>(locationId, 'prices.healthcareOop');
  const rows: EstimateBasis['rows'] = [
    { packId: utilisation.basis.packId, path: `healthcare.utilisation.rows[${healthBand}].annualOopExpected`, asOf: row.annualOopExpected.asOf },
    { packId: index.basis.packId, path: index.basis.path, asOf: index.basis.asOf },
  ];

  // the marketplace plan maximum (individual) at the start year, when this place prices marketplace cover
  let oopMax: number | null = null;
  if (resolver.resolve<Marketplace>(locationId, 'healthcare.marketplace')) {
    try {
      const { res: marketplace, area } = marketplaceFor(resolver, locationId);
      const seg = (ctx.plan ? usPlan(ctx.plan).coverage.segments : []).find((s) => s.personId === personId && s.coverage === 'marketplace');
      const chosen = choosePlan(marketplace.value, area.id, ctx.startYear, seg?.planId, seg?.tier as MetalTier | undefined, () => 1);
      oopMax = chosen.plan.oopMax;
      rows.push({ packId: marketplace.basis.packId, path: `healthcare.marketplace.plans[${chosen.plan.id}].oopMax`, asOf: chosen.plan.baseRate21.asOf });
    } catch {
      oopMax = null;
    }
  }

  const cap = (annual: number) => expectedOutOfPocket(annual, index.value, 1, oopMax);
  const careAnnual = atCap && oopMax !== null
    ? { low: oopMax, expected: oopMax, high: oopMax }
    : oopOverrideAnnual !== null
      ? { low: oopOverrideAnnual, expected: oopOverrideAnnual, high: oopMax ?? cap(row.annualOopHigh) }
      : { low: cap(row.annualOopLow), expected: cap(row.annualOopExpected.value), high: typical === 'some-years' && oopMax !== null ? oopMax : cap(row.annualOopHigh) };

  const reasons: string[] = [];
  if (atCap) reasons.push("priced at the plan's out-of-pocket maximum every year, before and after 65");
  else if (typical === 'some-years') reasons.push("some years near the out-of-pocket maximum: the middle band, with the maximum as the high end");
  else reasons.push('rarely near the out-of-pocket maximum: the national average for adults with little care');
  if (capYears.length > 0) reasons.push(`priced at the maximum in ${capYears.join(', ')}`);
  if (oopOverrideAnnual !== null) reasons.push('usual years priced at what you paid last year');
  if (tobacco) reasons.push('tobacco use can raise the marketplace premium');

  const changes: SegmentChange[] = [];
  (ctx.plan ? usPlan(ctx.plan).coverage.segments : []).forEach((s, k) => {
    if (s.personId !== personId || s.coverage === 'none') return;
    const at = segmentPath(k);
    changes.push({ path: `${at}.healthBand`, label: 'care band', value: healthBand });
    changes.push({ path: `${at}.careLevel`, label: 'care level', value: careLevel });
    if (capYears.length > 0) changes.push({ path: `${at}.capYears`, label: 'heavy-care years', value: capYears.filter((y) => y >= ctx.startYear) });
    if (oopOverrideAnnual !== null && s.coverage === 'marketplace') changes.push({ path: `${at}.oopOverrideAnnual`, label: 'out of pocket a year', value: oopOverrideAnnual });
    if (s.coverage === 'marketplace') changes.push({ path: `${at}.tobacco`, label: 'tobacco', value: tobacco });
  });

  const confidence: Estimate<unknown>['confidence'] = atCap || oopOverrideAnnual !== null ? 'high' : 'medium';
  const basis: EstimateBasis = { estimator: healthcareCostsInterview.id, answers: answersForBasis(answers), rows, confidence, low: careAnnual.low, expected: careAnnual.expected, high: careAnnual.high };
  return {
    value: { personId, healthBand, careLevel, capYears, oopOverrideAnnual, tobacco, careAnnual, oopMaxAnnual: oopMax, reasons, changes },
    low: careAnnual.low,
    expected: careAnnual.expected,
    high: careAnnual.high,
    confidence,
    basis,
    notes: oopMax === null ? ['no marketplace plan prices this location, so a heavy year before 65 uses the high end of the band unless the plan maximum is given'] : [],
  };
}

export const healthcareCosts: Estimator<HealthcareCostsResult> = {
  id: healthcareCostsInterview.id,
  interview: healthcareCostsInterview,
  validate: validateCosts,
  estimate,
};
