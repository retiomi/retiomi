// Cost-of-living estimator (D4). Baseline monthly budget at index 1.00 x lifestyle multiplier x the home location's
// price index per category (through the engine's BUDGET_TO_PRICE) x household size, as proposed BudgetLine[] with
// scope and essential defaults. A rent line comes from the pack's median rent when the household rents. The result
// is a draft: nothing here writes a plan.

import { BUDGET_TO_PRICE, type BudgetCategory, type BudgetLine, type EstimateBasis } from '@planner/engine';
import { BASELINE_MONTHLY_AT_INDEX_1, HOUSEHOLD_SIZE_FACTOR, LIFESTYLE_MULTIPLIER, type Lifestyle } from './baselines.js';
import { CATEGORY_LABEL, ESSENTIAL_DEFAULT, SCOPE_DEFAULT } from './defaults.js';
import {
  AnswerError,
  answersForBasis,
  readChoice,
  readChoices,
  readNumber,
  readText,
  validateAnswers,
  type Answers,
  type Estimate,
  type EstimateContext,
  type Estimator,
  type Interview,
} from './types.js';

const CATEGORY_OPTIONS = (Object.keys(CATEGORY_LABEL) as BudgetCategory[]).map((id) => ({ id, label: CATEGORY_LABEL[id] }));

export const costOfLivingInterview: Interview = {
  id: 'cost-of-living',
  title: 'What living costs where you are',
  questions: [
    { id: 'homeLocationId', text: 'Where is home? Pick a place from the loaded location packs.', kind: 'text' },
    {
      id: 'lifestyle',
      text: 'How would you describe the lifestyle you plan for? The default is comfortable.',
      kind: 'single',
      defaultValue: 'comfortable',
      options: [
        { id: 'modest', label: 'Modest' },
        { id: 'comfortable', label: 'Comfortable' },
        { id: 'generous', label: 'Generous' },
      ],
    },
    { id: 'householdSize', text: 'How many adults live at home, one or two?', kind: 'number', defaultValue: 2 },
    {
      id: 'housing',
      text: 'Do you own your home or rent?',
      kind: 'single',
      options: [
        { id: 'own', label: 'Own' },
        { id: 'rent', label: 'Rent' },
      ],
    },
    {
      id: 'bedrooms',
      text: 'How many bedrooms do you rent?',
      kind: 'single',
      defaultValue: '2',
      dependsOn: { questionId: 'housing', equals: 'rent' },
      options: [
        { id: '0', label: 'Studio' },
        { id: '1', label: '1 bedroom' },
        { id: '2', label: '2 bedrooms' },
        { id: '3', label: '3 bedrooms' },
        { id: '4', label: '4 or more bedrooms' },
      ],
    },
    { id: 'essential', text: 'Which of these are essential for you? Leave the default and we mark groceries, utilities, insurance, housing, healthcare and transport essential.', kind: 'multi', optional: true, options: CATEGORY_OPTIONS },
  ],
};

export interface CostOfLivingResult {
  lines: BudgetLine[];
  monthlyTotal: number;
  homeLocationId: string;
  lifestyle: Lifestyle;
  householdSize: 1 | 2;
}

function estimate(answers: Answers, ctx: EstimateContext): Estimate<CostOfLivingResult> {
  const v = validateAnswers(costOfLivingInterview, answers);
  if (!v.ok) throw new AnswerError(v.missing[0] as string, `missing answers: ${v.missing.join(', ')}`);

  const homeLocationId = readText(answers, 'homeLocationId');
  const lifestyle = readChoice(costOfLivingInterview, answers, 'lifestyle') as Lifestyle;
  const size = readNumber(answers, 'householdSize', { min: 1, integer: true });
  if (size !== 1 && size !== 2) throw new AnswerError('householdSize', `expected 1 or 2, got ${size}`);
  const housing = readChoice(costOfLivingInterview, answers, 'housing');
  const essentialOverride = answers['essential'] === undefined ? undefined : new Set(readChoices(costOfLivingInterview, answers, 'essential'));

  const { resolver } = ctx;
  resolver.chain(homeLocationId); // throws UnknownLocationError naming the location
  const multiplier = LIFESTYLE_MULTIPLIER[lifestyle] * HOUSEHOLD_SIZE_FACTOR[size];
  const rows: EstimateBasis['rows'] = [];
  const lines: BudgetLine[] = [];

  const essential = (c: BudgetCategory) => (essentialOverride ? essentialOverride.has(c) : ESSENTIAL_DEFAULT[c]);

  for (const [category, baseline] of Object.entries(BASELINE_MONTHLY_AT_INDEX_1) as [BudgetCategory, number][]) {
    const index = resolver.require<number>(homeLocationId, `prices.${BUDGET_TO_PRICE[category]}`);
    rows.push({ packId: index.basis.packId, path: index.basis.path, asOf: index.basis.asOf });
    lines.push({
      id: `col-${category}`,
      category,
      label: CATEGORY_LABEL[category],
      amount: baseline * multiplier * index.value,
      frequency: 'monthly',
      essential: essential(category),
      deductible: false,
      start: null,
      end: null,
      scope: SCOPE_DEFAULT[category],
    });
  }

  const notes = ['These lines are a draft from the project\'s starting values and the location\'s price index; adjust any of them or paste a statement to replace them with real spending.'];
  if (housing === 'rent') {
    const bedrooms = readChoice(costOfLivingInterview, answers, 'bedrooms');
    const rent = resolver.require<number>(homeLocationId, `housing.medianRentByBedrooms.${bedrooms}`);
    rows.push({ packId: rent.basis.packId, path: rent.basis.path, asOf: rent.basis.asOf });
    lines.unshift({
      id: 'col-housing',
      category: 'housing',
      label: `Rent (${bedrooms} bedroom median)`,
      amount: rent.value,
      frequency: 'monthly',
      essential: essential('housing'),
      deductible: false,
      start: null,
      end: null,
      scope: SCOPE_DEFAULT.housing,
    });
  } else {
    notes.push('Mortgage, property tax, insurance and maintenance for an owned home come from the real estate entry, not from these lines.');
  }
  notes.push('Healthcare is priced by the healthcare plan and the utilisation estimate, not by a budget line.');

  const monthlyTotal = lines.reduce((s, l) => s + l.amount, 0);
  const basis: EstimateBasis = { estimator: costOfLivingInterview.id, answers: answersForBasis(answers), rows, confidence: 'low', expected: monthlyTotal };
  return {
    value: { lines, monthlyTotal, homeLocationId, lifestyle, householdSize: size },
    expected: monthlyTotal,
    confidence: 'low',
    basis,
    notes,
  };
}

export const costOfLiving: Estimator<CostOfLivingResult> = {
  id: costOfLivingInterview.id,
  interview: costOfLivingInterview,
  validate: (answers) => validateAnswers(costOfLivingInterview, answers),
  estimate,
};
