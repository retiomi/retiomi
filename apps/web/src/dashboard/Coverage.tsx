// The coverage map (docs/design.md 2.15, 2.19, 4.15): for every fact the planner uses, whether the household told us,
// the planner assumed it, or it is still missing. One overall bar, then one bar per topic; every bar has its counts in
// words beside it, so colour never carries the meaning alone. Missing facts come first, each with the fallback the
// plan uses in its place and two ways to fill it: open the form, or start a message to the assistant.

import { useMemo, useState } from 'react';
import type { HomeCost, Plan } from '@planner/engine';
import { useRun } from '../analytics/provider.js';
import { prefillComposer } from '../conversation/prefill.js';
import { formatMoney } from '../format/money.js';
import { openPath, openToAdd } from '../forms/navigation.js';
import { usePacks } from '../packs/context.js';
import { usePackInsuredHomes, useRegionFacts } from '../packs/useRegionFacts.js';
import { planCoverage, type CoverageFact, type PlanCoverage, type TopicCoverage } from '../state/coverage.js';
import type { TopicId } from '../state/topics.js';

/** "Accounts and Debts" reads "Accounts and debts" (rule 2.12). */
export function sentenceCase(label: string): string {
  return label.charAt(0).toUpperCase() + label.slice(1).toLowerCase();
}

/** "20 from you, 9 assumed, 2 missing", leaving out the states with none; "Nothing yet" when empty. */
export function countsInWords(c: { given: number; assumed: number; missing: number }): string {
  const parts: string[] = [];
  if (c.given) parts.push(`${c.given} from you`);
  if (c.assumed) parts.push(`${c.assumed} assumed`);
  if (c.missing) parts.push(`${c.missing} missing`);
  return parts.length ? parts.join(', ') : 'Nothing yet';
}

export function CoverageBar({ given, assumed, missing, large }: { given: number; assumed: number; missing: number; large?: boolean }) {
  const total = given + assumed + missing;
  if (total === 0) return <div className={`cov-bar${large ? ' large' : ''}`} aria-hidden="true" />;
  const seg = (n: number, state: string) => (n > 0 ? <span className={`cov-seg ${state}`} style={{ flexGrow: n }} data-state={state} /> : null);
  return (
    <div className={`cov-bar${large ? ' large' : ''}`} aria-hidden="true">
      {seg(given, 'given')}
      {seg(assumed, 'assumed')}
      {seg(missing, 'missing')}
    </div>
  );
}

const STATE_WORD: Record<CoverageFact['state'], string> = { given: 'From you', assumed: 'Assumed', missing: 'Missing' };

const TAX_RULE: Record<Exclude<HomeCost['propertyTaxBasis'], 'typed'>, string> = {
  capped: 'of the assessed value, capped since purchase',
  'price-without-date': 'of the purchase price, because the purchase date is missing',
  'uncapped-no-price': "of today's value, because the purchase price is missing",
  'market-value': "of the home's value",
};

/** The engine's first-year tax for an estimated home, in words (issue 109); null for a typed figure. */
export function taxLine(cost: HomeCost, packName: (id: string) => string): string | null {
  if (cost.propertyTaxBasis === 'typed' || cost.ratePct === undefined) return null;
  const rate = cost.basis.find((b) => b.path === 'housing.propertyTax.rate');
  const source = rate ? ` Rate: ${rate.source ?? 'pack rate'}, from the ${packName(rate.packId)} pack.` : '';
  return `About ${formatMoney(cost.propertyTax)} in ${cost.year}: ${cost.ratePct}% ${TAX_RULE[cost.propertyTaxBasis]}.${source}`;
}

/** The engine's first-year premium when it came from a pack (issue 110), in words; null for a typed premium. */
export function insuranceLine(cost: HomeCost, packName: (id: string) => string): string | null {
  const row = cost.basis.find((b) => b.path === 'housing.insuranceAnnual');
  if (!row) return null;
  return `About ${formatMoney(cost.insurance)} in ${cost.year}: the typical premium in ${packName(row.packId)}.${row.source ? ` Source: ${row.source}.` : ''}`;
}

/** Each property-tax and insurance fact's figure line, by fact id, from the run the dashboard shares; empty until it is in. */
function useTaxLines(plan: Plan, cov: PlanCoverage): Map<string, string> {
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  const { packs } = usePacks();
  return useMemo(() => {
    const out = new Map<string, string>();
    if (run.status !== 'ready') return out;
    const costs = run.value.projection.homeCosts;
    for (const f of cov.topics.flatMap((t) => t.facts)) {
      const write = f.key === 'home:tax' ? taxLine : f.key === 'home:insurance' ? insuranceLine : null;
      const at = write ? /^realEstate\[(\d+)\]/.exec(f.path) : null;
      const home = at ? plan.realEstate[Number(at[1])] : undefined;
      const cost = home ? costs.find((c) => c.realEstateId === home.id) : undefined;
      const line = cost && write ? write(cost, (id) => packs[id]?.meta.name ?? id) : null;
      if (line) out.set(f.id, line);
    }
    return out;
  }, [run, cov, plan, packs]);
}

function FactRow({ fact, figure }: { fact: CoverageFact; figure?: string | undefined }) {
  return (
    <li className="cov-fact" data-fact={fact.id} data-state={fact.state}>
      <div className="cov-fact-text">
        <span className="cov-fact-label">
          <span className={`cov-tag ${fact.state}`}>{STATE_WORD[fact.state]}</span>
          {fact.label}
        </span>
        {fact.fallback && <span className="cov-fallback">{fact.fallback}</span>}
        {figure && (
          <span className="cov-fallback" data-role="figure">
            {figure}
          </span>
        )}
      </div>
      <div className="cov-actions">
        <button type="button" className="btn secondary" onClick={() => (fact.state === 'missing' ? openToAdd(fact.path) : openPath(fact.path))} data-action="open-fact">
          Open<span className="visually-hidden"> {fact.label}</span>
        </button>
        {fact.ask && (
          <button type="button" className="btn quiet" onClick={() => prefillComposer(fact.ask!)} data-action="tell-assistant">
            Tell the assistant<span className="visually-hidden"> about {fact.label}</span>
          </button>
        )}
      </div>
    </li>
  );
}

/** Missing first, then assumed; the given facts are summarised in one line. */
function TopicDetail({ t, figures }: { t: TopicCoverage; figures: Map<string, string> }) {
  const open = [...t.facts.filter((f) => f.state === 'missing'), ...t.facts.filter((f) => f.state === 'assumed')];
  const given = t.facts.filter((f) => f.state === 'given');
  return (
    <div className="cov-detail">
      {open.length > 0 && (
        <ul className="cov-facts">
          {open.map((f) => (
            <FactRow key={f.id} fact={f} figure={figures.get(f.id)} />
          ))}
        </ul>
      )}
      {given.length > 0 && <p className="cov-given">From you: {given.map((f) => f.label).join('; ')}.</p>}
    </div>
  );
}

function TopicRow({ t, open, onToggle, figures }: { t: TopicCoverage; open: boolean; onToggle: () => void; figures: Map<string, string> }) {
  const total = t.given + t.assumed + t.missing;
  const id = `cov-detail-${t.topic}`;
  return (
    <li className="cov-topic" data-topic-row={t.topic} data-missing={t.missing} data-assumed={t.assumed} data-given={t.given}>
      <button type="button" className="cov-row" aria-expanded={open} aria-controls={id} onClick={onToggle}>
        <span className="cov-label">{sentenceCase(t.label)}</span>
        <CoverageBar given={t.given} assumed={t.assumed} missing={t.missing} />
        <span className="cov-counts" data-role="counts">
          {t.given === total ? `All ${total} from you` : countsInWords(t)}
        </span>
        <span className="cov-chevron" aria-hidden="true" />
      </button>
      {open && (
        <div id={id}>
          <TopicDetail t={t} figures={figures} />
        </div>
      )}
    </li>
  );
}

export function CoverageMap({ plan }: { plan: Plan }) {
  const regionFacts = useRegionFacts(plan);
  const insured = usePackInsuredHomes(plan);
  const cov: PlanCoverage = useMemo(() => planCoverage(plan, undefined, regionFacts, insured), [plan, regionFacts, insured]);
  const figures = useTaxLines(plan, cov);
  const [openTopics, setOpenTopics] = useState<Set<TopicId>>(() => new Set());
  const missing = cov.topics.flatMap((t) => t.facts.filter((f) => f.state === 'missing'));
  const toggle = (id: TopicId) =>
    setOpenTopics((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <section className="card coverage" data-testid="coverage" aria-labelledby="coverage-title">
      <div className="cov-head">
        <h3 id="coverage-title">What the plan knows</h3>
        <p className="cov-total" data-testid="coverage-total" data-given={cov.given} data-assumed={cov.assumed} data-missing={cov.missing}>
          {cov.total} facts: {countsInWords(cov)}
        </p>
      </div>
      <CoverageBar given={cov.given} assumed={cov.assumed} missing={cov.missing} large />
      <ul className="cov-key" aria-hidden="true">
        <li>
          <span className="cov-swatch given" />
          From you
        </li>
        <li>
          <span className="cov-swatch assumed" />
          Assumed: the plan uses a stated default
        </li>
        <li>
          <span className="cov-swatch missing" />
          Missing: not given yet
        </li>
      </ul>
      {missing.length > 0 ? (
        <div className="cov-missing" data-testid="coverage-missing">
          <h4>Still missing</h4>
          <ul className="cov-facts">
            {missing.map((f) => (
              <FactRow key={f.id} fact={f} figure={figures.get(f.id)} />
            ))}
          </ul>
        </div>
      ) : (
        <p className="cov-none" data-testid="coverage-missing">
          Nothing is missing.{cov.assumed > 0 ? ` ${cov.assumed} ${cov.assumed === 1 ? 'fact uses' : 'facts use'} a stated default; open a topic below to check ${cov.assumed === 1 ? 'it' : 'them'}.` : ''}
        </p>
      )}
      <h4 className="cov-by-topic">By topic</h4>
      <ul className="cov-topics">
        {cov.topics.map((t) => (
          <TopicRow key={t.topic} t={t} open={openTopics.has(t.topic)} onToggle={() => toggle(t.topic)} figures={figures} />
        ))}
      </ul>
    </section>
  );
}

/** The compact version for one topic's dashboard: its bar, counts and the facts still to fill. Hidden when complete. */
export function TopicCoverageStrip({ plan, topic }: { plan: Plan; topic: TopicId }) {
  const regionFacts = useRegionFacts(plan);
  const insured = usePackInsuredHomes(plan);
  const t = useMemo(() => planCoverage(plan, undefined, regionFacts, insured).topics.find((x) => x.topic === topic), [plan, topic, regionFacts, insured]);
  if (!t || (t.missing === 0 && t.assumed === 0)) return null;
  const open = [...t.facts.filter((f) => f.state === 'missing'), ...t.facts.filter((f) => f.state === 'assumed')];
  return (
    <section className="card coverage compact" data-testid="topic-coverage" aria-labelledby="topic-coverage-title">
      <div className="cov-strip-head">
        <h3 id="topic-coverage-title">{sentenceCase(t.label)}: what the plan knows</h3>
        <span className="cov-counts" data-role="counts">
          {countsInWords(t)}
        </span>
      </div>
      <CoverageBar given={t.given} assumed={t.assumed} missing={t.missing} />
      <ul className="cov-facts">
        {open.map((f) => (
          <FactRow key={f.id} fact={f} />
        ))}
      </ul>
    </section>
  );
}
