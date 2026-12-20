// Travel estimator (D4, criterion 12). Destination pack prices x style multiplier x nights -> an Itinerary draft.
// Lodging per night = the style's baseline x the destination's rent index (overall when no rent index exists);
// daily spend per category = the household's follows-me lines (when a plan is given) or the travel baseline, x the
// destination index x the style multiplier. A cruise folds cabin and meals into one per-night rate. Transport
// between legs is left at 0 for the household to type. A destination with no pack falls back to its parent id.

import { BUDGET_TO_PRICE, type BudgetCategory, type EstimateBasis, type Itinerary, type Leg } from '@planner/engine';
import { UnknownLocationError, type Resolver } from '@planner/packs';
import {
  CRUISE_PER_NIGHT_BASELINE,
  DAYS_PER_MONTH,
  LODGING_PER_NIGHT_BASELINE,
  STYLE_MULTIPLIER,
  TRAVEL_DAILY_BASELINE,
  type TravelStyle,
} from './baselines.js';
import {
  AnswerError,
  answersForBasis,
  optionalText,
  readChoice,
  readNumber,
  readText,
  validateAnswers,
  type Answers,
  type Estimate,
  type EstimateContext,
  type Estimator,
  type Interview,
} from './types.js';

export const travelInterview: Interview = {
  id: 'travel',
  title: 'A trip you plan to take',
  questions: [
    { id: 'destinationLocationId', text: 'Where to? Pick a place from the loaded location packs, or name it and we will match it to the nearest pack.', kind: 'text' },
    { id: 'destinationText', text: 'What you called the place, if it is not a pack id.', kind: 'text', optional: true },
    { id: 'label', text: 'What should we call this trip?', kind: 'text', optional: true },
    { id: 'nights', text: 'How many nights?', kind: 'number', unit: 'nights' },
    {
      id: 'style',
      text: 'What style of travel? The default is mid-range.',
      kind: 'single',
      defaultValue: 'mid-range',
      options: [
        { id: 'hostel', label: 'Hostel or budget' },
        { id: 'mid-range', label: 'Mid-range' },
        { id: 'premium', label: 'Premium' },
      ],
    },
    {
      id: 'mode',
      text: 'On land or a cruise? The default is land.',
      kind: 'single',
      defaultValue: 'land',
      options: [
        { id: 'land', label: 'Land' },
        { id: 'cruise', label: 'Cruise' },
      ],
    },
    {
      id: 'recurrence',
      text: 'How often? Once, every year, or every few years.',
      kind: 'single',
      defaultValue: 'once',
      options: [
        { id: 'once', label: 'Once' },
        { id: 'annual', label: 'Every year' },
        { id: 'everyNYears', label: 'Every few years' },
      ],
    },
    { id: 'everyN', text: 'Every how many years?', kind: 'number', unit: 'years', dependsOn: { questionId: 'recurrence', equals: 'everyNYears' } },
    { id: 'firstYear', text: 'Which year is the first trip?', kind: 'number', unit: 'year' },
    { id: 'lastYear', text: 'Which year is the last trip? Leave it open for as long as the plan runs.', kind: 'number', unit: 'year', optional: true },
  ],
};

const TRAVEL_CATEGORIES: readonly (keyof typeof TRAVEL_DAILY_BASELINE)[] = ['groceries', 'dining', 'transport', 'leisure'];

/** Resolves the destination's chain, falling back to parent ids ("pt/porto" -> "pt") when the place has no pack. */
function resolveDestination(resolver: Resolver, destinationId: string, notes: string[]): string {
  let id = destinationId;
  for (;;) {
    try {
      resolver.chain(id);
      if (id !== destinationId) notes.push(`${destinationId} has no pack loaded; prices come from its parent ${id}`);
      return id;
    } catch (err) {
      if (!(err instanceof UnknownLocationError)) throw err;
      const cut = id.lastIndexOf('/');
      if (cut < 0) throw new UnknownLocationError(destinationId, 'no pack loaded for it or for any parent id');
      id = id.slice(0, cut);
    }
  }
}

function priceIndex(resolver: Resolver, locationId: string, category: BudgetCategory, rows: EstimateBasis['rows']): number {
  const r = resolver.require<number>(locationId, `prices.${BUDGET_TO_PRICE[category]}`);
  rows.push({ packId: r.basis.packId, path: r.basis.path, asOf: r.basis.asOf });
  return r.value;
}

function estimate(answers: Answers, ctx: EstimateContext): Estimate<Itinerary> {
  const v = validateAnswers(travelInterview, answers);
  if (!v.ok) throw new AnswerError(v.missing[0] as string, `missing answers: ${v.missing.join(', ')}`);

  const destinationId = readText(answers, 'destinationLocationId');
  const nights = readNumber(answers, 'nights', { min: 1, integer: true });
  const style = readChoice(travelInterview, answers, 'style') as TravelStyle;
  const mode = readChoice(travelInterview, answers, 'mode') as 'land' | 'cruise';
  const recurrence = readChoice(travelInterview, answers, 'recurrence') as Itinerary['recurrence'];
  const firstYear = readNumber(answers, 'firstYear', { integer: true });
  const everyN = recurrence === 'everyNYears' ? readNumber(answers, 'everyN', { min: 2, integer: true }) : undefined;
  const lastYearAnswer = answers['lastYear'] === undefined ? undefined : readNumber(answers, 'lastYear', { integer: true, min: firstYear });
  const lastYear = recurrence === 'once' ? firstYear : (lastYearAnswer ?? null);
  const label = optionalText(answers, 'label') ?? `${nights} nights in ${optionalText(answers, 'destinationText') ?? destinationId}`;

  const { resolver } = ctx;
  const notes: string[] = [];
  const rows: EstimateBasis['rows'] = [];
  const locationId = resolveDestination(resolver, destinationId, notes);
  const styleMult = STYLE_MULTIPLIER[style];
  const dailySpend: Partial<Record<BudgetCategory, number>> = {};
  let lodgingPerNight: number;

  if (mode === 'cruise') {
    lodgingPerNight = CRUISE_PER_NIGHT_BASELINE * styleMult;
    dailySpend.leisure = TRAVEL_DAILY_BASELINE.leisure * styleMult;
    notes.push('Cruise: the per-night rate covers the cabin and meals; leisure covers excursions; the destination price index is not applied.');
  } else {
    const rent = resolver.resolve<number>(locationId, 'prices.housingRent2br');
    if (rent) {
      rows.push({ packId: rent.basis.packId, path: rent.basis.path, asOf: rent.basis.asOf });
      lodgingPerNight = LODGING_PER_NIGHT_BASELINE[style] * rent.value;
    } else {
      const overall = resolver.require<number>(locationId, 'prices.overall');
      rows.push({ packId: overall.basis.packId, path: overall.basis.path, asOf: overall.basis.asOf });
      lodgingPerNight = LODGING_PER_NIGHT_BASELINE[style] * overall.value;
      notes.push(`${locationId} has no rent index; lodging uses the overall price index instead`);
    }

    const plan = ctx.plan;
    const home = plan?.household.homeLocationId;
    for (const category of TRAVEL_CATEGORIES) {
      const index = priceIndex(resolver, locationId, category, rows);
      let nationalDaily: number | undefined;
      if (plan && home !== undefined) {
        const followsMe = plan.budget.filter((l) => l.category === category && l.scope === 'follows-me');
        if (followsMe.length > 0) {
          const monthly = followsMe.reduce((s, l) => s + (l.frequency === 'monthly' ? l.amount : l.amount / 12), 0);
          const homeIndex = priceIndex(resolver, home, category, rows);
          nationalDaily = monthly / homeIndex / DAYS_PER_MONTH;
        }
      }
      if (nationalDaily === undefined) nationalDaily = TRAVEL_DAILY_BASELINE[category];
      dailySpend[category] = nationalDaily * index * styleMult;
    }
    if (plan) notes.push('Daily spend starts from your follows-me budget lines rebased to the destination; categories without one use the travel baseline.');
  }

  notes.push('Transport to the destination and between legs is left at 0 for you to type; it is not estimated.');

  const leg: Leg = { locationId, nights, lodgingPerNight, dailySpend, transportToNext: 0 };
  const daily = Object.values(dailySpend).reduce((s, x) => s + (x ?? 0), 0);
  const tripCost = nights * (lodgingPerNight + daily);
  const itinerary: Itinerary = {
    id: `trip-${destinationId.replace(/[^a-z0-9]+/gi, '-')}-${firstYear}`,
    label,
    legs: [leg],
    recurrence,
    firstYear,
    lastYear,
    style,
    ...(everyN === undefined ? {} : { everyN }),
  };
  const fellBack = locationId !== destinationId;
  const confidence: Estimate<unknown>['confidence'] = fellBack ? 'low' : ctx.plan ? 'medium' : 'low';
  const basis: EstimateBasis = { estimator: travelInterview.id, answers: answersForBasis(answers), rows, confidence, expected: tripCost };
  return { value: itinerary, expected: tripCost, confidence, basis, notes };
}

export const travel: Estimator<Itinerary> = {
  id: travelInterview.id,
  interview: travelInterview,
  validate: (answers) => validateAnswers(travelInterview, answers),
  estimate,
};
