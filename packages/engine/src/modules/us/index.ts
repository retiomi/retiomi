// The US country module (Decision 64): federal and state income tax, Social Security, account rules (required
// distributions, the early-withdrawal age), the healthcare system (marketplace with credits, Medicare with Part B and
// D, surcharges and supplements, employer, private international, national health) and real-estate rules. Moved out
// of the projection loop with behaviour unchanged; the contract households pin that to the cent.
//
// Choices where the spec is silent, as they were in the loop:
// - Filing status becomes single from the first full year after the first death.
// - The 65+ surcharge lookback before the start year uses the start year's MAGI (or, in the start year itself,
//   the year's stream income), because nothing earlier is known to the engine.

import type { FilingStatus, HealthcareFile, MedicaidFact, PropertyTaxRule, Resolver, SocialInsuranceRules, SubsidyLaw, TaxYear, TaxesFile } from '@planner/packs';
import type { ContributionView, ConversionEffect, CountryModule, LawContribution, CountryRun, CountrySetup, CountryTax, CountryYear, HealthcarePlanYear, YearIncome, YearView } from '../../country.js';
import { HealthcareRuleError, PlanError } from '../../errors.js';
import { compound } from '../../inflation.js';
import type { Plan, RealEstate, YearMonth } from '../../model.js';
import type { HealthcareYear, Milestone } from '../../output.js';
import { ageAtYearStart, ageInMonths } from '../../time.js';
import { requiredDistribution, rmdStartAge } from './account-rules.js';
import { benefitsForMonth, entitlement, type BenefitEntitlement } from './benefits.js';
import { BAND_RANK, BAND_UPPER_LINE, typicalCareCost, netMonthlyAt, marketplaceFor, marketplaceYear, medicareCareCap, medicareYear, type CoveredPerson, type MarketplaceYearResult } from './healthcare.js';
import { isPenaltyExempt, usCountryPlan, usPlan, US_MODULE_ID, US_PATHS, type HealthSegment } from './plan.js';
import { primaryHomeGainExclusion, propertyTaxAnnual } from './real-estate.js';
import { soloPlanAmounts } from './solo-401k.js';
import { computeTax, emptyTaxInputs, selectPayrollRules, selectPlanLimits, selectSelfEmploymentRules, selectTaxYear, stateLeviesIncomeTax, type TaxInputs, type TaxResult, type TaxRules } from '@planner/tax';

export { requiredDistribution, rmdDivisor, rmdStartAge } from './account-rules.js';
export * from './benefits.js';
export * from './conversion-compare.js';
export * from './conversion-search.js';
export * from './fill-to-bracket.js';
export * from './healthcare.js';
export * from './plan.js';
export * from './real-estate.js';
export * from './solo-401k.js';
export * from '@planner/tax';

interface UsYear extends CountryYear {
  taxRules: TaxRules;
  /** People aged 65 or more at the end of the year. */
  seniors: number;
}

interface UsHealthcareYear extends HealthcarePlanYear {
  marketplace: MarketplaceYearResult | null;
}

function setup({ plan, resolver, inflation, startYear, deathYear, sink }: CountrySetup): CountryRun {
  const home = plan.household.homeLocationId;
  const people = plan.household.people;
  const us = usPlan(plan);
  const siRes = resolver.socialInsurance(home);
  if (!siRes) throw new PlanError(`socialInsurance rules missing for location "${home}" and its chain`);
  sink.basis(siRes.basis);
  const nationalJurisdiction = resolver.nationalTaxJurisdiction(home);
  if (!nationalJurisdiction) throw new PlanError(`no national tax jurisdiction declared in the chain of "${home}"`);
  const federal = resolver.taxes(nationalJurisdiction);
  if (!federal) throw new PlanError(`taxes for national jurisdiction "${nationalJurisdiction}" missing`);
  sink.basis(federal.basis);
  const si: SocialInsuranceRules = siRes.value;
  const federalFile: TaxesFile = federal.value;
  // Set by start(), after the kernel's own checks, so a bad claim age is reported after a missing account.
  let entitlements: (BenefitEntitlement | null)[] = [];
  let magiHistory = new Map<number, number>();

  const filingFor = (year: number): FilingStatus => {
    const base = us.filingStatus;
    if (people.length < 2) return base;
    const firstDeath = Math.min(...deathYear);
    if (year > firstDeath && (base === 'marriedJoint' || base === 'marriedSeparate')) return 'single';
    return base;
  };

  const taxRulesFor = (year: number, residence: string): TaxRules => {
    const g = inflation.ratesPct.general;
    const fed = selectTaxYear(federalFile, year, g);
    if (fed.warning) sink.warn(fed.warning);
    let state: TaxYear | null = null;
    let stateIndex = 1;
    if (residence !== nationalJurisdiction) {
      const st = resolver.taxes(residence);
      if (!st) throw new PlanError(`taxes for tax residence "${residence}" missing (year ${year}); add a pack carrying taxes.jurisdiction "${residence}"`);
      sink.basis(st.basis);
      const sel = selectTaxYear(st.value, year, g);
      if (sel.warning) sink.warn(sel.warning);
      state = sel.table;
      stateIndex = sel.index;
    }
    const ex = state?.capitalGainsExcise;
    const stateExciseIndex = ex && ex.deductionIndexed && year > ex.deductionAsOfYear ? compound(g, year - ex.deductionAsOfYear) : 1;
    const selfEmployment = selectSelfEmploymentRules(federalFile, year, g);
    return { year, federal: fed.table, federalIndex: fed.index, state, stateIndex, stateExciseIndex, stateJurisdiction: residence, socialInsurance: si, selfEmployment, payroll: selectPayrollRules(federalFile, year, g) };
  };

  const taxInputs = (y: UsYear, income: YearIncome): TaxInputs => {
    const t = emptyTaxInputs(y.filing);
    t.seniors = y.seniors;
    t.wages = income.wages;
    t.pensions = income.pensions;
    t.taxDeferredWithdrawals = income.taxDeferredWithdrawals;
    t.conversions = income.conversions;
    t.interest = income.interest;
    t.ordinaryDividends = income.ordinaryDividends;
    t.qualifiedDividends = income.qualifiedDividends;
    t.taxExemptInterest = income.taxExemptInterest;
    t.longTermGains = income.longTermGains;
    t.realEstateGains = income.realEstateGains;
    t.socialSecurity = income.benefits;
    t.earlyWithdrawals = income.earlyWithdrawals;
    t.preTaxContributions = income.preTaxContributions;
    t.selfEmployment = income.selfEmployment.map((profit, i) => ({ profit, wages: income.wagesByPerson[i] ?? 0 }));
    return t;
  };
  const tax = (rules: CountryYear, income: YearIncome): TaxResult => computeTax(taxInputs(rules as UsYear, income), (rules as UsYear).taxRules);

  // Decision 99: each year's Solo 401(k) amounts from that year's profit; a typed deferral cut to the limit is told once
  const cutWarned = new Set<string>();
  const yearContributions = (view: ContributionView): LawContribution[] => {
    const plans = us.soloPlans ?? [];
    if (plans.length === 0) return [];
    const g = inflation.ratesPct.general;
    const limits = selectPlanLimits(federalFile, view.year, g);
    const se = selectSelfEmploymentRules(federalFile, view.year, g);
    if (!limits || !se) throw new PlanError(`taxes.${nationalJurisdiction}: no 401(k) limits or self-employment table for ${view.year}, which ${US_PATHS.soloPlans} needs`);
    const out: LawContribution[] = [];
    plans.forEach((s, i) => {
      const income = plan.income.find((x) => x.id === s.incomeId);
      const stream = view.streams.get(s.incomeId);
      const p = people.findIndex((x) => x.id === income?.ownerId);
      if (!income || !stream || p < 0 || stream.taxable <= 0) return;
      const person = people[p] as Plan['household']['people'][number];
      const deferral = s.deferral === 'max' ? 'max' : s.deferral * view.generalFactor;
      const a = soloPlanAmounts({ profit: stream.taxable, wages: view.wagesByPerson[p] ?? 0, age: view.ages[p] as number, deferral, employer: s.employer, limits, selfEmployment: se });
      if (a.cut && !cutWarned.has(s.id)) {
        cutWarned.add(s.id);
        const limit = Math.round(a.deferralLimit).toLocaleString('en-US');
        sink.warn(`${US_PATHS.soloPlans}[${i}] ("${s.id}"): the employee deferral is above the yearly limit for ${person.label}'s age ($${limit} in ${view.year}); the limit is paid instead`);
      }
      // the employee limit is shared with any employer plan the person pays into, which the planner cannot tell apart
      // the person's wages as the ledger counts them, a joint stream's shared equally
      const working = (view.wagesByPerson[p] ?? 0) > 0;
      const deferring = plan.accounts.some((acc) => acc.ownerId === person.id && acc.taxTreatment === 'taxDeferred' && acc.contributions.some((c) => c.from.year <= view.year && (c.to === null || c.to.year >= view.year)));
      if (working && deferring)
        sink.warn(`${view.year}: ${person.label} also has pay from work and pays into a tax-deferred account, so the employee limit is shared with any employer plan; the planner cannot tell an employer plan from an individual account, so the Solo 401(k) deferral is not reduced`);
      out.push({ accountId: s.accountId, amount: a.employee + a.employer, months: stream.months });
    });
    return out;
  };

  const healthcareFactorFrom = (year: number) => (fromYear: number) => compound(inflation.ratesPct.healthcare, year - fromYear);
  const generalFactorFrom = (year: number) => (fromYear: number) => compound(inflation.ratesPct.general, year - fromYear);

  const magiLookback = (view: YearView): number => {
    const known = magiHistory.get(view.year - 2);
    if (known !== undefined) return known;
    const first = magiHistory.get(startYear);
    if (first !== undefined) return first;
    return view.streamIncomeEstimate();
  };

  const segmentFor = (personId: string, age: number): HealthSegment | undefined =>
    us.coverage.segments.find((s) => s.personId === personId && age >= s.fromAge && age <= s.toAge);

  const healthcareYear = (view: YearView, rules: CountryYear, trialTax: CountryTax | null): UsHealthcareYear => {
    const magi = trialTax === null ? null : (trialTax as TaxResult).magiMarketplace;
    const n = people.length;
    const premiums = new Array<number>(n).fill(0);
    const oop = new Array<number>(n).fill(0);
    const rows: HealthcareYear[] = [];
    const hf = healthcareFactorFrom(view.year);
    const gf = generalFactorFrom(view.year);
    const startFactor = hf(startYear);
    const homeNow = view.homeLocationId;

    const marketplacePersons: number[] = [];
    const covered: CoveredPerson[] = [];
    let mpSegment: HealthSegment | null = null;
    let mpFirst: string | null = null;
    const segs: (HealthSegment | undefined)[] = people.map((p, i) => (view.alive[i] ? segmentFor(p.id, view.ages[i] as number) : undefined));
    people.forEach((p, i) => {
      const s = segs[i];
      if (s?.coverage === 'marketplace') {
        marketplacePersons.push(i);
        mpSegment ??= s;
        mpFirst ??= p.id;
        // One household, one rating area. A member whose segment names another place is priced on the first member's
        // plan in the first member's area, and the household is told: a plan or tier of one area is not carried into
        // another, and two rating areas in one year are not modelled.
        const first = mpSegment.locationId ?? homeNow;
        const own = s.locationId ?? homeNow;
        const elsewhere = own !== first;
        if (elsewhere) sink.warn(`healthcare: ${p.id}'s marketplace coverage names ${own} but the household is priced in ${first}, the first member's location, on ${mpFirst}'s plan; two rating areas in one year are not modelled`);
        covered.push({ personId: p.id, ratingAge: ageAtYearStart(p.birth, view.year), planId: elsewhere ? undefined : s.planId, tier: elsewhere ? undefined : s.tier });
      }
    });

    let mp: MarketplaceYearResult | null = null;
    const notes: string[] = [];
    if (mpSegment !== null) {
      const seg: HealthSegment = mpSegment;
      const loc = seg.locationId ?? homeNow;
      // a state-level location names no county: the pack's statewide average area prices it, or the nearest pack up
      // the chain that has one (Decision 57)
      const { res: mpRes, area } = marketplaceFor(resolver, loc, resolver.meta(loc).county);
      // the guideline and the credit tables are read as two paths, so a state's own guideline rows answer before the
      // national ones while the credit tables still come from the country pack (Decision 98)
      const fplRes = resolver.require<NonNullable<HealthcareFile['subsidy']>['fpl']>(loc, 'healthcare.subsidy.fpl');
      const lawsRes = resolver.require<SubsidyLaw[]>(loc, 'healthcare.subsidy.laws');
      const medicaid = resolver.resolve<MedicaidFact>(loc, 'healthcare.medicaid');
      mp = marketplaceYear({
        year: view.year,
        marketplace: mpRes.value,
        subsidy: { fpl: fplRes.value, laws: lawsRes.value },
        ratingAreaId: area.id,
        persons: covered,
        planId: seg.planId,
        tier: seg.tier,
        householdSize: view.householdSize,
        magi,
        assumeEnhancedCreditsExtended: us.coverage.assumeEnhancedCreditsExtended,
        healthcareFactor: hf,
        generalFactor: gf,
        generalFactorTo: generalFactorFrom,
        medicaid: medicaid ? { fact: medicaid.value, basis: medicaid.basis } : null,
        marketplaceBasis: mpRes.basis,
        subsidyBasis: lawsRes.basis,
        guidelineBasis: fplRes.basis,
      });
      for (const b of mp.basis) sink.basis(b);
      if (mp.guidelineEarly) sink.warn(`healthcare: no poverty guideline is published before ${view.year}, so the ${view.year} premium credit is tested on the earliest one in the packs (${mp.guidelineRowYear})`);
      // these hold only for the cover the year is committed at, so the kernel records them then (Decision 92)
      if (mp.band === 'medicaid') notes.push(`healthcare: in ${view.year} the household's income is under the line where Medicaid ends in ${loc}, so the people on marketplace cover are priced as on Medicaid that year: no premium, no credit and no out-of-pocket cost`);
      if (mp.band === 'underFloor') {
        const why = mp.medicaidFactMissing ? `; the packs carry no Medicaid fact for ${loc}, so it is treated as a state that has not expanded Medicaid and the fact is missing` : '; the state has not expanded Medicaid, so this is the coverage gap';
        notes.push(`healthcare: in ${view.year} the household's income is under the line where the premium credit starts, so the full marketplace premium is paid with no credit${why}`);
      }
    }
    const onMedicaid = mp?.band === 'medicaid';

    people.forEach((p, i) => {
      if (!view.alive[i]) return;
      const s = segs[i];
      // the ongoing care costs this person pays this year, each grown from the start year by its own category
      const ongoing = (us.coverage.careCosts ?? [])
        .filter((c) => c.personId === p.id && c.fromYear <= view.year && (c.toYear === undefined || c.toYear >= view.year))
        .map((c) => ({ covered: c.covered, amount: c.amountAnnual * (c.growth === 'healthcare' ? startFactor : c.growth === 'general' ? gf(startYear) : 1) }));
      const ongoingBasis: HealthcareYear['basis'] = ongoing.map(() => ({ packId: 'household', level: 'override', path: 'healthcare.careCosts', asOf: '', source: 'Your own figure' }));
      const sum = (which: (c: (typeof ongoing)[number]) => boolean) => ongoing.filter(which).reduce((t, c) => t + c.amount, 0);
      if (!s) {
        if (us.coverage.segments.some((x) => x.personId === p.id)) sink.warn(`healthcare: ${p.id} has no coverage segment at age ${view.ages[i]} (${view.year}); priced as none`);
        if (ongoing.length === 0) return;
        // no cover is known for the year, so there is no usual cost and no maximum: every ongoing cost is charged in full
        oop[i] = sum(() => true);
        for (const b of ongoingBasis) sink.basis(b);
        rows.push({ year: view.year, personId: p.id, coverage: 'none', grossPremium: 0, credit: 0, netPremium: 0, outOfPocket: oop[i] as number, surcharge: 0, basis: ongoingBasis });
        return;
      }
      const loc = s.locationId ?? homeNow;
      let gross = 0;
      let credit = 0;
      let surcharge = 0;
      let oopMax: number | null = null;
      const rowBasis: HealthcareYear['basis'] = [];
      switch (s.coverage) {
        case 'marketplace': {
          const r = mp as MarketplaceYearResult;
          const k = marketplacePersons.indexOf(i);
          if (onMedicaid) break;
          gross = r.grossMonthlyByPerson[k] as number;
          credit = r.grossMonthly > 0 ? (r.creditMonthly * gross) / r.grossMonthly : 0;
          oopMax = r.oopMaxIndividualByPerson[k] as number;
          rowBasis.push(...r.basis);
          break;
        }
        case 'medicare':
        case 'medicare-advantage': {
          const med = resolver.require<NonNullable<HealthcareFile['medicare']>>(loc, 'healthcare.medicare');
          if ((view.ages[i] as number) < med.value.eligibilityAge) sink.warn(`healthcare: ${p.id} has medicare coverage at age ${view.ages[i]} before the eligibility age ${med.value.eligibilityAge}`);
          const filing: 'single' | 'marriedJoint' = rules.filing === 'marriedJoint' ? 'marriedJoint' : 'single';
          const r = medicareYear({
            year: view.year,
            medicare: med.value,
            filing,
            magiTwoYearsPrior: magiLookback(view),
            medigapLetter: s.medigapLetter,
            medigapOverrideMonthly: s.medigapPremiumOverrideMonthly,
            supplemental: s.medigapLetter === undefined ? undefined : supplementalFor(resolver, loc, s.medigapLetter, view.ages[i] as number),
            age: view.ages[i] as number,
            advantage: s.coverage === 'medicare-advantage',
            healthcareFactor: hf,
            generalFactor: gf,
            startFactor,
            medicareBasis: med.basis,
          });
          gross = r.grossMonthly;
          surcharge = r.surchargeMonthly;
          rowBasis.push(...r.basis);
          const mc = medicareCareCap(med.value, view.year, s.coverage === 'medicare-advantage', s.medigapLetter !== undefined, hf);
          if (mc) {
            oopMax = mc.cap;
            rowBasis.push({ ...med.basis, path: mc.path, asOf: mc.asOf, source: mc.source, sourceUrl: mc.sourceUrl });
          }
          break;
        }
        case 'employer': {
          if (s.employerPremiumMonthly === undefined) throw new PlanError(`healthcare segment for ${p.id} has coverage "employer" without employerPremiumMonthly`);
          gross = s.employerPremiumMonthly * startFactor;
          if (s.employerOopMaxAnnual !== undefined) oopMax = s.employerOopMaxAnnual * startFactor;
          break;
        }
        case 'private-intl': {
          // a premium the household typed stands in for the table (applied below), so a place with no table can still be priced
          if (s.premiumOverrideMonthly !== undefined) break;
          const pi = resolver.require<NonNullable<HealthcareFile['privateIntl']>>(loc, 'healthcare.privateIntl');
          const age = view.ages[i] as number;
          const band = pi.value.byAge.find((b) => age >= b.ageFrom && age <= b.ageTo);
          if (!band) throw new HealthcareRuleError(`healthcare.privateIntl.byAge has no band for age ${age}`);
          gross = band.monthly.value * startFactor;
          rowBasis.push({ ...pi.basis, path: `healthcare.privateIntl.byAge[${band.ageFrom}-${band.ageTo}]`, asOf: band.monthly.asOf, source: band.monthly.source, sourceUrl: band.monthly.sourceUrl });
          break;
        }
        case 'national-health':
          sink.warn(`healthcare: national-health contribution rules are not modelled in phase 1; ${p.id} priced at zero premium`);
          break;
        case 'none':
          break;
      }
      const medicaidPerson = onMedicaid && s.coverage === 'marketplace';
      let net = Math.max(0, gross - credit);
      if (s.premiumOverrideMonthly !== undefined && !medicaidPerson) {
        net = s.premiumOverrideMonthly * startFactor;
        rowBasis.push({ packId: 'household', level: 'override', path: 'healthcare.segments.premiumOverrideMonthly', asOf: '', source: 'Your own figure' });
      }
      // The default for a household that gives no figure: the typical out-of-pocket for the person's age group, at
      // the location's care price index. A person younger than the first group uses the first group.
      const typicalOop = (): number => {
        const t = typicalCareCost(resolver, loc, view.ages[i] as number);
        sink.basis(t.index);
        rowBasis.push({ ...t.table, path: `healthcare.typicalOop.rows[${t.row.ageFrom}-${t.row.ageTo}]`, asOf: t.row.annualOop.asOf, source: t.row.annualOop.source, sourceUrl: t.row.annualOop.sourceUrl });
        return t.annual * startFactor;
      };
      // The usual cost of an ordinary year, before the cap rule.
      let usual = 0;
      if (medicaidPerson) {
        usual = 0;
      } else if (s.oopOverrideAnnual !== undefined) {
        usual = s.oopOverrideAnnual * startFactor;
        rowBasis.push({ packId: 'household', level: 'override', path: 'healthcare.segments.oopOverrideAnnual', asOf: '', source: 'Your own figure' });
      } else {
        usual = typicalOop();
      }
      // The cap rule: the usual cost and the covered ongoing costs stop at the cover's maximum; what insurance does
      // not cover is added in full. On Medicaid the covered costs are zero, as the usual cost is.
      const inCover = usual + (medicaidPerson ? 0 : sum((c) => c.covered));
      const outOfPocket = (oopMax === null ? inCover : Math.min(oopMax, inCover)) + sum((c) => !c.covered);
      rowBasis.push(...ongoingBasis);
      premiums[i] = net;
      oop[i] = outOfPocket;
      for (const b of rowBasis) sink.basis(b);
      const row: HealthcareYear = {
        year: view.year,
        personId: p.id,
        coverage: s.coverage,
        grossPremium: gross * 12,
        credit: credit * 12,
        netPremium: net * 12,
        outOfPocket,
        surcharge: surcharge * 12,
        basis: rowBasis,
      };
      if (s.coverage === 'marketplace' && mp) row.cliff = { ...mp.cliff };
      if (medicaidPerson) row.medicaid = true;
      rows.push(row);
    });

    return {
      premiumsMonthly: premiums,
      oopAnnual: oop,
      rows,
      needsIncomeTrial: mp !== null,
      marketplace: mp,
      ...(mp ? { incomeTest: { povertyLevel: mp.fpl, threshold: mp.cliff.thresholdIncome } } : {}),
      ...(mp?.band ? { incomeBand: { rank: BAND_RANK[mp.band], upperLine: BAND_UPPER_LINE[mp.band] } } : {}),
      ...(notes.length > 0 ? { notes } : {}),
    };
  };

  return {
    start() {
      entitlements = people.map((p) => entitlement(p, us.benefits.find((b) => b.personId === p.id), si));
    },
    yearRules(view) {
      const seniors = people.filter((_, i) => (view.alive[i] ?? false) && (view.ages[i] as number) >= 65).length;
      const rules: UsYear = { year: view.year, filing: filingFor(view.year), taxRules: taxRulesFor(view.year, view.taxResidence), seniors };
      return rules;
    },
    tax,
    reportedIncome: (t) => (t as TaxResult).magiMarketplace,
    regionalIncomeTaxFree(year, residence, filing) {
      return !stateLeviesIncomeTax(taxRulesFor(year, residence).state, filing);
    },
    conversionEffect(rules, t, income, healthcare): ConversionEffect {
      const withTax = t as TaxResult;
      const noConv = tax(rules, { ...income, conversions: 0 });
      let premiumEffect = 0;
      const { marketplace } = healthcare as UsHealthcareYear;
      if (marketplace) {
        // Re-run the credit rule at the year's income without the conversion.
        const netWithout = netMonthlyAt(marketplace, withTax.magiMarketplace - income.conversions);
        premiumEffect = (marketplace.netMonthly - netWithout) * 12;
      }
      return { nationalTax: withTax.federalTotal - noConv.federalTotal, regionalTax: withTax.stateTax - noConv.stateTax, marginalRatePct: withTax.marginalRatePct, premiumEffect };
    },
    closeYear(year, t) {
      magiHistory.set(year, (t as TaxResult).magiMedicare);
    },
    benefitsForYear(view) {
      const deathMonth = people.map((_, i) => ({ year: (deathYear[i] as number) + 1, month: 1 }));
      const cola = people.map((p) => {
        const cat = us.benefits.find((b) => b.personId === p.id)?.colaCategory;
        const rate = cat ? inflation.ratesPct[cat] : plan.assumptions.inflationProfile.benefitColaPct;
        return compound(rate, view.year - startYear);
      });
      const out: number[][] = [];
      for (let m = 1; m <= 12; m++) {
        const today = benefitsForMonth({ entitlements, alive: view.alive, deathMonth, ym: { year: view.year, month: m }, rules: si });
        out.push(people.map((_, i) => (today[i] ?? 0) * (cola[i] ?? 1)));
      }
      return out;
    },
    yearContributions,
    isEarlyWithdrawal(personIndex: number, ym: YearMonth) {
      return ageInMonths((people[personIndex] as Plan['household']['people'][number]).birth, ym) < Math.round(si.earlyWithdrawalAge * 12);
    },
    requiredDistribution(personIndex, age, priorYearEndBalance) {
      return requiredDistribution(si, (people[personIndex] as Plan['household']['people'][number]).birth.year, age, priorYearEndBalance);
    },
    earlyWithdrawalExempt: (accountId) => isPenaltyExempt(plan, accountId),
    healthcareYear,
    propertyTax(re: RealEstate, rule: PropertyTaxRule | null, marketValue, year, generalFactor) {
      return propertyTaxAnnual(re, rule, rule?.rate.value ?? 0, rule?.annualAssessmentCapPct?.value, marketValue, year, generalFactor);
    },
    bracketTop(rules, ratePct) {
      const r = (rules as UsYear).taxRules;
      const b = r.federal.brackets[rules.filing].find((x) => x.rate === ratePct);
      return b && b.upTo !== null ? b.upTo * r.federalIndex : null;
    },
    primaryHomeGainExclusion(rules) {
      return primaryHomeGainExclusion(rules.filing, (rules as UsYear).taxRules.federal);
    },
    personMilestones(i, inRange) {
      const out: Milestone[] = [];
      const p = people[i] as Plan['household']['people'][number];
      const e = entitlements[i];
      if (e && inRange(e.claimMonth.year)) out.push({ year: e.claimMonth.year, label: `${p.label} claims benefits`, kind: 'claim' });
      const med = resolver.resolve<NonNullable<HealthcareFile['medicare']>>(home, 'healthcare.medicare');
      if (med) {
        const y = p.birth.year + med.value.eligibilityAge;
        if (inRange(y)) out.push({ year: y, label: `${p.label} reaches the 65+ program`, kind: 'medicare' });
      }
      const hasDeferred = plan.accounts.some((a) => a.taxTreatment === 'taxDeferred' && (a.ownerId === p.id || a.ownerId === 'joint'));
      if (hasDeferred) {
        const y = p.birth.year + rmdStartAge(si, p.birth.year);
        if (inRange(y)) out.push({ year: y, label: `${p.label} begins required distributions`, kind: 'rmd' });
      }
      return out;
    },
    snapshot: () => new Map(magiHistory),
    restore(state) {
      // a copy, so the kernel can restore one snapshot more than once (Decision 90)
      magiHistory = new Map(state as Map<number, number>);
    },
  };
}

/** The nearest pack in the location's chain with a supplemental rate for this letter and age (Decision 58); undefined
 *  when none has one, so the national medicare.medigap list is read instead. */
function supplementalFor(resolver: Resolver, loc: string, letter: string, age: number): { rate: NonNullable<HealthcareFile['supplemental']>['rates'][number]; basis: HealthcareYear['basis'][number]; path: string } | undefined {
  const county = resolver.meta(loc).county;
  const seen = new Set<unknown>();
  for (const id of resolver.chain(loc)) {
    const res = resolver.resolve<NonNullable<HealthcareFile['supplemental']>>(id, 'healthcare.supplemental');
    if (!res || seen.has(res.value)) continue;
    seen.add(res.value);
    const fits = (m: { letter: string; ageFrom: number; ageTo: number }) => m.letter === letter && age >= m.ageFrom && age <= m.ageTo;
    // Decision 61: the area that lists the county, else the area marked rest; that area's rate, else one with no area
    const areas = res.value.areas ?? [];
    const area = (county !== undefined ? areas.find((a) => a.counties.includes(county)) : undefined) ?? areas.find((a) => a.rest);
    const rate = (area ? res.value.rates.find((m) => m.areaId === area.id && fits(m)) : undefined) ?? res.value.rates.find((m) => m.areaId === undefined && fits(m));
    if (rate) return { rate, basis: res.basis, path: `healthcare.supplemental.rates[${letter}][${rate.ageFrom}-${rate.ageTo}]${rate.areaId ? `[${rate.areaId}]` : ''}` };
  }
  return undefined;
}

export const usModule: CountryModule = { id: US_MODULE_ID, version: 1, plan: usCountryPlan, setup };
