// Where each healthcare figure comes from (Decision 60): one row per coverage period with the engine's first-year
// premium and out-of-pocket (yearly, as the engine reports them), the sources it read (title, as-of date, link), and the household's own figure beside each,
// which replaces the published rate from then on. Display only: every number is the engine's; nothing is computed here.
import type { Basis } from '@planner/packs';
import { segmentPath, usPlan, type HealthSegment, type HealthcareYear, type Plan } from '@planner/engine';
import { z } from 'zod';
import { useRun } from '../analytics/provider.js';
import { formatMoney } from '../format/money.js';
import { coverageAges, personLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';
import { MoneyInput } from './controls.js';

const COVERAGE_WORD: Record<string, string> = {
  employer: 'Employer plan',
  marketplace: 'Marketplace plan',
  medicare: 'Medicare with a supplement',
  'medicare-advantage': 'Medicare Advantage',
  'national-health': 'National health system',
  'private-intl': 'Private international',
  none: 'No cover',
};

const OOP_PATH = /utilisation|healthcareOop|oopOverride|partDOutOfPocketThreshold|advantageMoop/;

/** Premium sources and out-of-pocket sources, each once, in the order the engine read them. */
export function sourcesOf(basis: readonly Basis[]): { premium: Basis[]; outOfPocket: Basis[] } {
  const seen = new Set<string>();
  const premium: Basis[] = [];
  const outOfPocket: Basis[] = [];
  for (const b of basis) {
    const key = `${b.source ?? b.packId}|${b.sourceUrl ?? ''}|${b.level === 'override' ? b.path : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    (OOP_PATH.test(b.path) ? outOfPocket : premium).push(b);
  }
  return { premium, outOfPocket };
}

function SourceList({ items, testid }: { items: Basis[]; testid: string }) {
  if (items.length === 0) return null;
  return (
    <ul className="source-list" data-testid={testid}>
      {items.map((b, k) => (
        <li key={k} data-level={b.level}>
          {b.level === 'override' ? (
            <span>Your own figure</span>
          ) : (
            <>
              {b.sourceUrl ? (
                <a href={b.sourceUrl} target="_blank" rel="noreferrer noopener">
                  {b.source ?? `${b.packId} data`}
                </a>
              ) : (
                <span>{b.source ?? `${b.packId} data`}</span>
              )}
              {b.asOf ? <span className="muted">, as of {b.asOf}</span> : null}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

const MONEY = z.number().min(0).optional();

function SegmentCosts({ plan, segment, index, row }: { plan: Plan; segment: HealthSegment; index: number; row: HealthcareYear | undefined }) {
  const store = useStore();
  const people = plan.household.people;
  const pi = people.findIndex((p) => p.id === segment.personId);
  const who = pi >= 0 ? personLabel(people[pi]!, pi) : segment.personId;
  const at = segmentPath(index);
  const set = (field: keyof HealthSegment, label: string, value: number | undefined) =>
    store.edit(plan.id, `${who}: ${label}`, [store.changeFor(plan.id, `${at}.${field}`, label, value)]);
  const sources = row ? sourcesOf(row.basis) : { premium: [], outOfPocket: [] };
  const premiumField: keyof HealthSegment = segment.coverage === 'medicare' ? 'medigapPremiumOverrideMonthly' : segment.coverage === 'employer' ? 'employerPremiumMonthly' : 'premiumOverrideMonthly';
  const premiumLabel = segment.coverage === 'medicare' ? 'Your supplemental premium' : segment.coverage === 'employer' ? 'Your share of the premium' : 'Your own premium';
  const premiumValue = segment[premiumField] as number | undefined;
  const id = `hc-${index}`;
  return (
    <li className="hc-segment card" data-testid="hc-segment" data-segment={index}>
      <h4>
        {who}, {coverageAges(segment, people[pi]?.birth.year, new Date().getFullYear())}: {COVERAGE_WORD[segment.coverage] ?? segment.coverage}
      </h4>
      {segment.coverage === 'none' ? null : !row ? (
        <p className="muted">No year of the projection falls in this period.</p>
      ) : (
        <>
          <div className="hc-figure" data-field="premium">
            <p>
              Premium after credits: <strong data-value={row.netPremium}>{formatMoney(row.netPremium)} a year</strong> in {row.year}
              {row.credit > 0 ? <span className="muted"> (before credits {formatMoney(row.grossPremium)})</span> : null}
            </p>
            <SourceList items={sources.premium} testid="premium-sources" />
            <MoneyInput id={`${id}-premium`} label={premiumLabel} value={premiumValue} schema={MONEY} optional onCommit={(v) => set(premiumField, premiumLabel.toLowerCase(), v)} unit="a month" placeholder="Use the published rate" />
          </div>
          <div className="hc-figure" data-field="outOfPocket">
            <p>
              Out of pocket: <strong data-value={row.outOfPocket}>{formatMoney(row.outOfPocket)} a year</strong> in {row.year}
            </p>
            <SourceList items={sources.outOfPocket} testid="oop-sources" />
            <MoneyInput id={`${id}-oop`} label="Your own out-of-pocket figure" value={segment.oopOverrideAnnual} schema={MONEY} optional onCommit={(v) => set('oopOverrideAnnual', 'out of pocket a year', v)} unit="a year" placeholder="Use the estimate" />
          </div>
        </>
      )}
    </li>
  );
}

export function HealthcareCosts({ plan }: { plan: Plan }) {
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  const segments = usPlan(plan).coverage.segments;
  if (segments.length === 0) return null;
  const rows = run.status === 'ready' ? run.value.projection.healthcare : [];
  const firstRow = (s: HealthSegment) => {
    const pi = plan.household.people.findIndex((p) => p.id === s.personId);
    const born = plan.household.people[pi]?.birth.year;
    return rows.find((r) => r.personId === s.personId && r.coverage === s.coverage && born !== undefined && r.year - born >= s.fromAge && r.year - born <= s.toAge);
  };
  return (
    <section className="card healthcare-costs" data-testid="healthcare-costs" aria-label="Healthcare costs and where they come from">
      <h3>What it costs and where the figures come from</h3>
      <p className="muted">Each figure names its source. Type your own premium or out-of-pocket figure to use it instead from then on; clear it to go back to the published rate.</p>
      {run.status === 'error' ? <p className="error">The projection could not run: {run.error}</p> : null}
      <ul className="hc-segments">
        {segments.map((s, k) => (
          <SegmentCosts key={k} plan={plan} segment={s} index={k} row={firstRow(s)} />
        ))}
      </ul>
    </section>
  );
}
