// Healthcare utilisation estimator (D4 estimated part, Decision 15, criterion 6c). The interview asks from fixed
// lists only; the rules map the answers to a health band and a long-term-care risk band; expected out-of-pocket is
// the pack's utilisation row for the band times the location's healthcareOop price index, bounded by the plan's
// out-of-pocket maximum through the engine's expectedOutOfPocket. The premium is the engine's (packages/engine/src/modules/us/healthcare.ts);
// this result carries the care estimate with its rows so the card can show both parts side by side.

import type { HealthBand, HealthcareFile, MetalTier, UtilisationRow } from '@planner/packs';
import { UnknownLocationError } from '@planner/packs';
import { choosePlan, expectedOutOfPocket, marketplaceFor, usPlan, type EstimateBasis, type HealthProfile } from '@planner/engine';
import {
  AnswerError,
  answersForBasis,
  optionalText,
  readBoolean,
  readChoice,
  readChoices,
  readNumber,
  validateAnswers,
  type Answers,
  type EstimateContext,
  type Estimate,
  type Estimator,
  type Interview,
} from './types.js';

export const CONDITIONS = [
  { id: 'none', label: 'None' },
  { id: 'hypertension', label: 'High blood pressure' },
  { id: 'high-cholesterol', label: 'High cholesterol' },
  { id: 'type-2-diabetes', label: 'Type 2 diabetes' },
  { id: 'asthma-copd', label: 'Asthma or COPD' },
  { id: 'heart-disease', label: 'Heart disease' },
  { id: 'cancer-history', label: 'Cancer history' },
  { id: 'arthritis', label: 'Arthritis' },
  { id: 'depression-anxiety', label: 'Depression or anxiety' },
  { id: 'kidney-disease', label: 'Kidney disease' },
  { id: 'thyroid', label: 'Thyroid condition' },
  { id: 'other', label: 'Other' },
] as const;

export const FAMILY_HISTORY = [
  { id: 'none', label: 'None' },
  { id: 'heart-disease', label: 'Heart disease' },
  { id: 'cancer', label: 'Cancer' },
  { id: 'diabetes', label: 'Diabetes' },
  { id: 'dementia', label: 'Dementia' },
] as const;

/** Conditions that on their own, well controlled, leave someone in the good band. */
const MINOR_CONDITIONS = new Set(['hypertension', 'high-cholesterol', 'asthma-copd', 'arthritis', 'depression-anxiety', 'thyroid']);
/** Conditions that make the band complex when any other condition is present. */
const SERIOUS_CONDITIONS = new Set(['heart-disease', 'cancer-history', 'kidney-disease']);
/** Conditions that raise long-term-care risk at any age. */
const LTC_CONDITIONS = new Set(['heart-disease', 'kidney-disease', 'type-2-diabetes', 'depression-anxiety']);

const MEDICATION_BANDS: Record<string, number> = { '0': 0, '1-2': 2, '3-4': 4, '5+': 5 };
const CARE_RANK: Record<HealthProfile['careFrequency'], number> = { rarely: 0, yearly: 1, quarterly: 2, monthly: 3 };

export const healthcareInterview: Interview = {
  id: 'healthcare-utilisation',
  title: 'How much care you use',
  questions: [
    { id: 'locationId', text: 'Which location should the care estimate be priced for? The default is your home.', kind: 'text', optional: true },
    { id: 'personId', text: 'Which person is this about?', kind: 'text', optional: true },
    { id: 'coveredPeople', text: 'How many people are on the health plan? The default is everyone in the household.', kind: 'number', optional: true },
    { id: 'planId', text: 'If you already know the plan, give its id; otherwise we use the benchmark silver plan.', kind: 'text', optional: true },
    {
      id: 'tier',
      text: 'Which plan tier do you expect? The default is silver.',
      kind: 'single',
      optional: true,
      options: [
        { id: 'bronze', label: 'Bronze' },
        { id: 'silver', label: 'Silver' },
        { id: 'gold', label: 'Gold' },
        { id: 'platinum', label: 'Platinum' },
        { id: 'catastrophic', label: 'Catastrophic' },
      ],
    },
    { id: 'conditions', text: 'Which of these conditions apply? Pick none if none do.', kind: 'multi', options: [...CONDITIONS] },
    { id: 'familyHistory', text: 'Which of these run in the immediate family? Pick none if none do.', kind: 'multi', options: [...FAMILY_HISTORY] },
    {
      id: 'medications',
      text: 'How many regular prescription medications?',
      kind: 'single',
      options: [
        { id: '0', label: 'None' },
        { id: '1-2', label: '1 to 2' },
        { id: '3-4', label: '3 to 4' },
        { id: '5+', label: '5 or more' },
      ],
    },
    { id: 'smoker', text: 'Do you smoke or use tobacco?', kind: 'boolean', defaultValue: false },
    {
      id: 'careFrequency',
      text: 'How often do you see a doctor or specialist?',
      kind: 'single',
      options: [
        { id: 'rarely', label: 'Rarely' },
        { id: 'yearly', label: 'About once a year' },
        { id: 'quarterly', label: 'Every few months' },
        { id: 'monthly', label: 'Monthly or more' },
      ],
    },
    {
      id: 'bmiBand',
      text: 'Which weight band fits best?',
      kind: 'single',
      defaultValue: 'normal',
      options: [
        { id: 'under', label: 'Underweight' },
        { id: 'normal', label: 'Normal' },
        { id: 'over', label: 'Overweight' },
        { id: 'obese', label: 'Obese' },
      ],
    },
    {
      id: 'activity',
      text: 'How active are you?',
      kind: 'single',
      defaultValue: 'moderate',
      options: [
        { id: 'low', label: 'Mostly sedentary' },
        { id: 'moderate', label: 'Moderately active' },
        { id: 'high', label: 'Very active' },
      ],
    },
  ],
};

function conditionLabel(id: string): string {
  return (CONDITIONS.find((c) => c.id === id)?.label ?? id).toLowerCase();
}

function familyLabel(id: string): string {
  return (FAMILY_HISTORY.find((c) => c.id === id)?.label ?? id).toLowerCase();
}

export function healthProfileFromAnswers(answers: Answers): HealthProfile {
  const conditions = readChoices(healthcareInterview, answers, 'conditions').filter((c) => c !== 'none');
  const familyHistory = readChoices(healthcareInterview, answers, 'familyHistory').filter((c) => c !== 'none');
  const medsBand = readChoice(healthcareInterview, answers, 'medications');
  const medications = MEDICATION_BANDS[medsBand];
  if (medications === undefined) throw new AnswerError('medications', `unknown band "${medsBand}"`);
  return {
    conditions,
    familyHistory,
    medications,
    smoker: readBoolean(answers, 'smoker'),
    bmiBand: readChoice(healthcareInterview, answers, 'bmiBand') as HealthProfile['bmiBand'],
    activity: readChoice(healthcareInterview, answers, 'activity') as HealthProfile['activity'],
    careFrequency: readChoice(healthcareInterview, answers, 'careFrequency') as HealthProfile['careFrequency'],
  };
}

export interface BandResult {
  band: HealthBand;
  /** Plain-English statements of which answers moved the band, for the card. */
  reasons: string[];
}

export function healthBandFromProfile(p: HealthProfile): BandResult {
  const reasons: string[] = [];
  const n = p.conditions.length;
  const serious = p.conditions.filter((c) => SERIOUS_CONDITIONS.has(c));
  const care = CARE_RANK[p.careFrequency];

  if (n >= 3) reasons.push(`${n} conditions (${p.conditions.map(conditionLabel).join(', ')})`);
  if (serious.length > 0 && n >= 2) reasons.push(`${serious.map(conditionLabel).join(' and ')} together with another condition`);
  if (p.medications >= 5) reasons.push('5 or more regular medications');
  if (care >= 3) reasons.push('care used monthly or more');
  if (reasons.length > 0) return { band: 'complex', reasons };

  const onlyMinor = n === 1 && MINOR_CONDITIONS.has(p.conditions[0] as string);
  const wellControlled = p.medications <= 2 && !p.smoker && care <= 1;
  if (n === 0 && wellControlled) return { band: 'good', reasons: ['no conditions, few medications, care at most yearly'] };
  if (onlyMinor && wellControlled) return { band: 'good', reasons: [`one well-controlled ${conditionLabel(p.conditions[0] as string)}`] };

  if (n > 0) reasons.push(`${n === 1 ? 'a managed condition' : 'managed conditions'}: ${p.conditions.map(conditionLabel).join(', ')}`);
  if (p.medications > 2) reasons.push('3 to 4 regular medications');
  if (p.smoker) reasons.push('tobacco use');
  if (care === 2) reasons.push('care used quarterly');
  return { band: 'managed', reasons };
}

export function healthBandFromAnswers(answers: Answers): BandResult {
  return healthBandFromProfile(healthProfileFromAnswers(answers));
}

export interface LtcResult {
  risk: UtilisationRow['ltcRisk'];
  reasons: string[];
}

/** Dementia in the family weighs most; conditions that raise care needs at any age, low activity and obesity add. */
export function ltcRiskFromProfile(p: HealthProfile): LtcResult {
  let score = 0;
  const reasons: string[] = [];
  if (p.familyHistory.includes('dementia')) {
    score += 2;
    reasons.push('dementia in the family');
  }
  const ltcConditions = p.conditions.filter((c) => LTC_CONDITIONS.has(c));
  if (ltcConditions.length > 0) {
    score += Math.min(2, ltcConditions.length);
    reasons.push(`conditions that raise care needs: ${ltcConditions.map(conditionLabel).join(', ')}`);
  }
  if (p.activity === 'low') {
    score += 1;
    reasons.push('low activity');
  }
  if (p.activity === 'high') score -= 1;
  if (p.bmiBand === 'obese') {
    score += 1;
    reasons.push('weight in the obese band');
  }
  const risk: LtcResult['risk'] = score <= 0 ? 'low' : score <= 2 ? 'medium' : 'high';
  return { risk, reasons };
}

export function ltcRiskFromAnswers(answers: Answers): LtcResult {
  return ltcRiskFromProfile(healthProfileFromAnswers(answers));
}

const LTC_RANK: Record<UtilisationRow['ltcRisk'], number> = { low: 0, medium: 1, high: 2 };

export interface HealthcareUtilisationResult {
  healthBand: HealthBand;
  ltcRisk: UtilisationRow['ltcRisk'];
  healthProfile: HealthProfile;
  locationId: string;
  personId: string | undefined;
  /** Annual out-of-pocket in start-year dollars, after the plan cap. */
  careAnnual: { low: number; expected: number; high: number };
  careMonthly: { low: number; expected: number; high: number };
  /** The plan's out-of-pocket maximum that bounded the estimate; null when no marketplace plan applies. */
  oopMaxAnnual: number | null;
  planId: string | null;
  /** Which answers moved the health band and the care risk, for the card. */
  reasons: string[];
  /** Family history that did not change the band but is worth saying on the card. */
  familyHistory: string[];
}

type Utilisation = NonNullable<HealthcareFile['utilisation']>;

function planFromContext(answers: Answers, ctx: EstimateContext, personId: string | undefined): { planId?: string; tier?: MetalTier } {
  const planId = optionalText(answers, 'planId');
  const tier = answers['tier'] === undefined || answers['tier'] === '' ? undefined : (readChoice(healthcareInterview, answers, 'tier') as MetalTier);
  if (planId !== undefined || tier !== undefined) return planId === undefined ? { tier: tier as MetalTier } : tier === undefined ? { planId } : { planId, tier };
  const seg = (ctx.plan ? usPlan(ctx.plan).coverage.segments : []).find((s) => s.coverage === 'marketplace' && (personId === undefined || s.personId === personId) && (s.planId !== undefined || s.tier !== undefined));
  if (!seg) return {};
  if (seg.planId !== undefined) return { planId: seg.planId };
  return seg.tier !== undefined ? { tier: seg.tier } : {};
}

function estimate(answers: Answers, ctx: EstimateContext): Estimate<HealthcareUtilisationResult> {
  const v = validateAnswers(healthcareInterview, answers);
  if (!v.ok) throw new AnswerError(v.missing[0] as string, `missing answers: ${v.missing.join(', ')}`);

  const profile = healthProfileFromAnswers(answers);
  const band = healthBandFromProfile(profile);
  const ltc = ltcRiskFromProfile(profile);
  const personId = optionalText(answers, 'personId');

  const locationId = optionalText(answers, 'locationId') ?? ctx.plan?.household.homeLocationId;
  if (locationId === undefined) throw new AnswerError('locationId', 'no location given and no plan to take the home location from');
  const coveredPeople = answers['coveredPeople'] === undefined ? (ctx.plan?.household.people.length ?? 2) : readNumber(answers, 'coveredPeople', { min: 1, integer: true });

  const { resolver } = ctx;
  resolver.chain(locationId); // throws UnknownLocationError naming the location
  const utilisation = resolver.require<Utilisation>(locationId, 'healthcare.utilisation');
  const row = utilisation.value.rows.find((r) => r.band === band.band);
  if (!row) throw new Error(`${utilisation.basis.packId}: healthcare.utilisation.rows has no row for band "${band.band}"`);
  const index = resolver.require<number>(locationId, 'prices.healthcareOop');

  const notes: string[] = [];
  const rows: EstimateBasis['rows'] = [
    { packId: utilisation.basis.packId, path: `healthcare.utilisation.rows[${band.band}].annualOopExpected`, asOf: row.annualOopExpected.asOf },
    { packId: index.basis.packId, path: index.basis.path, asOf: index.basis.asOf },
  ];

  let oopMax: number | null = null;
  let planId: string | null = null;
  const county = resolver.meta(locationId).county;
  const choice = planFromContext(answers, ctx, personId);
  // the engine's lookup: the county's area, else a statewide area, up the place chain (Decision 57)
  let found: ReturnType<typeof marketplaceFor> | null = null;
  try {
    found = marketplaceFor(resolver, locationId);
  } catch {
    found = null;
  }
  if (found) {
    const { res: marketplace, area } = found;
    const chosen = choosePlan(marketplace.value, area.id, ctx.startYear, choice.planId, choice.tier, () => 1);
    oopMax = coveredPeople > 1 ? chosen.plan.oopMaxFamily : chosen.plan.oopMax;
    planId = chosen.plan.id;
    rows.push({ packId: marketplace.basis.packId, path: `healthcare.marketplace.plans[${chosen.plan.id}].${coveredPeople > 1 ? 'oopMaxFamily' : 'oopMax'}`, asOf: chosen.plan.baseRate21.asOf });
  } else if (choice.planId !== undefined || choice.tier !== undefined) {
    throw new UnknownLocationError(locationId, `a plan or tier was given but no marketplace with a rating area resolves for this location (county ${county ?? 'not declared'})`);
  } else {
    notes.push(`no marketplace plan applies at ${locationId}, so the care estimate has no out-of-pocket cap`);
  }

  const cap = (annual: number) => expectedOutOfPocket(annual, index.value, 1, oopMax);
  const careAnnual = { low: cap(row.annualOopLow), expected: cap(row.annualOopExpected.value), high: cap(row.annualOopHigh) };
  const careMonthly = { low: careAnnual.low / 12, expected: careAnnual.expected / 12, high: careAnnual.high / 12 };
  if (oopMax !== null && row.annualOopHigh * index.value > oopMax) notes.push(`the high end is capped at the plan's out-of-pocket maximum of ${oopMax}`);

  const ltcRisk = LTC_RANK[row.ltcRisk] > LTC_RANK[ltc.risk] ? row.ltcRisk : ltc.risk;
  const reasons = [...band.reasons, ...ltc.reasons.map((r) => `care risk: ${r}`)];
  if (profile.familyHistory.length > 0) reasons.push(`family history of ${profile.familyHistory.map(familyLabel).join(', ')}`);

  const confidence: Estimate<unknown>['confidence'] = band.band === 'good' ? 'medium' : band.band === 'managed' ? 'medium' : 'low';
  const basis: EstimateBasis = {
    estimator: healthcareInterview.id,
    answers: answersForBasis(answers),
    rows,
    confidence,
    low: careAnnual.low,
    expected: careAnnual.expected,
    high: careAnnual.high,
  };
  return {
    value: { healthBand: band.band, ltcRisk, healthProfile: profile, locationId, personId, careAnnual, careMonthly, oopMaxAnnual: oopMax, planId, reasons, familyHistory: profile.familyHistory },
    low: careAnnual.low,
    expected: careAnnual.expected,
    high: careAnnual.high,
    confidence,
    basis,
    notes,
  };
}

export const healthcareUtilisation: Estimator<HealthcareUtilisationResult> = {
  id: healthcareInterview.id,
  interview: healthcareInterview,
  validate: (answers) => validateAnswers(healthcareInterview, answers),
  estimate,
};
