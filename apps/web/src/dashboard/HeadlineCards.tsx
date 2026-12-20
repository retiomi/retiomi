// The headline row (Decision 37, criterion 22a; docs/design.md 4.1, 4.2, 4.5, 4.8, 2.21, 2.22). Chance first, in
// words and as a natural frequency, with the bad case said concretely; then three money figures in today's dollars,
// rounded, each with its future-dollar figure on one short line and one comparison. The band, return, inflation and
// deflator are stated once under the row, since they are the same for every figure.

import type { LeversResult, MonteCarloResult, Plan } from '@planner/engine';
import { afterHeirsTax, assumptionSentence, formatMoney, formatPct, inYearDollars, outOf100 } from '../format/money.js';
import type { Entry } from '../analytics/provider.js';
import type { DualFigure, RunResult } from '../worker/protocol.js';
import { ageIn, biggestChanceLever, deflatorRatePct, sharePct, type DeflatorName } from './viewmodel.js';
import { openPath } from '../forms/navigation.js';
import { currentYearMonth } from '../state/coverage.js';
import { verdictReadiness, type VerdictMissing } from '../state/verdict.js';

export interface HeadlineCardProps {
  id: string;
  title: string;
  figure: DualFigure;
  deflator: DeflatorName;
  /** The future-dollar line, e.g. "in 2066 dollars" or "in future dollars, summed". */
  secondaryLabel: string;
  /** One line that gives the number a reference (rule 4.2). */
  comparison?: string | undefined;
  onWhy?: (() => void) | undefined;
  /** The estate after the heirs' tax, shown under the figure in the same dollars (Decision 102). */
  afterTax?: { figure: DualFigure; ratePct: number } | undefined;
}

/** A headline the plan cannot support yet (issue 206): a dash, "Can't tell yet", and what is missing with its Open. */
export function CannotTellCard({ id, title, missing }: { id: string; title: string; missing: readonly VerdictMissing[] }) {
  return (
    <article className="headline cannot-tell" data-testid={`headline-${id}`} data-ready="false" aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{title}</h3>
      <div className="primary" data-role="primary">
        —
      </div>
      <div className="secondary" data-role="cannot-tell">
        Can't tell yet. The plan still needs:
      </div>
      <ul className="cannot-tell-missing">
        {missing.map((m) => (
          <li key={m.id} data-missing={m.id}>
            {m.label}{' '}
            <button type="button" className="btn quiet" onClick={() => openPath(m.path)} data-action="open-fact">
              Open<span className="visually-hidden"> {m.label}</span>
            </button>
          </li>
        ))}
      </ul>
    </article>
  );
}

export function HeadlineCard({ id, title, figure, deflator, secondaryLabel, comparison, onWhy, afterTax }: HeadlineCardProps) {
  const today = deflator === 'lived' ? figure.todayLived : figure.today;
  return (
    <article className="headline" data-testid={`headline-${id}`} aria-labelledby={`${id}-title`}>
      <h3 id={`${id}-title`}>{title}</h3>
      <div className="primary" data-role="primary" data-value={Math.round(today)}>
        {formatMoney(today, { compact: true })}
      </div>
      <div className="secondary" data-role="secondary" data-value={Math.round(figure.future)}>
        {formatMoney(figure.future, { compact: true })} {secondaryLabel}
      </div>
      {afterTax && (
        <div className="secondary" data-role="estate-after-tax" data-value={Math.round(deflator === 'lived' ? afterTax.figure.todayLived : afterTax.figure.today)}>
          {formatMoney(deflator === 'lived' ? afterTax.figure.todayLived : afterTax.figure.today, { compact: true })} {afterHeirsTax(afterTax.ratePct)}
        </div>
      )}
      {comparison && (
        <div className="comparison" data-role="comparison">
          {comparison}
        </div>
      )}
      {onWhy && (
        <button type="button" className="btn quiet headline-why" onClick={onWhy} data-testid={`why-${id}`}>
          Why this number
        </button>
      )}
    </article>
  );
}

export function HeadlineCards({ plan, run, mc, levers, onWhy }: { plan: Plan; run: RunResult; mc: Entry<MonteCarloResult>; levers?: Entry<LeversResult> | undefined; onWhy: () => void }) {
  const { projection, summary } = run;
  const deflator: DeflatorName = plan.assumptions.deflator;
  const rate = deflatorRatePct(plan, projection, deflator);
  const h = projection.headline;
  const pick = (f: DualFigure) => (deflator === 'lived' ? f.todayLived : f.today);
  const spending = pick(summary.lifetimeSpending);
  const startNetWorth = projection.years[0]?.netWorthStart;
  const endAge = ageIn(plan, projection, summary.longevityYear);
  const taxShare = sharePct(pick(summary.lifetimeTaxes), spending);
  const healthShare = sharePct(pick(summary.lifetimeHealthcare), spending);
  const spendingText = formatMoney(spending, { compact: true });
  const readiness = verdictReadiness(plan, projection, currentYearMonth());
  const netWorthTitle = endAge ? `Net worth at ${endAge.age}` : `Net worth in ${summary.longevityYear}`;
  return (
    <section className="headlines" data-testid="headline-cards" aria-label="Headline numbers">
      <div className="headline-row">
        {readiness.ready ? <ChanceCard mc={mc} plan={plan} run={run} levers={levers} /> : <CannotTellCard id="chance" title="Chance your money lasts" missing={readiness.missing} />}
        {readiness.ready ? (
        <HeadlineCard
          id="net-worth"
          title={netWorthTitle}
          figure={summary.netWorth}
          afterTax={{ figure: summary.estateAfterTax, ratePct: summary.heirsTaxRatePct }}
          deflator={deflator}
          secondaryLabel={inYearDollars(summary.longevityYear)}
          comparison={startNetWorth !== undefined ? `From ${formatMoney(startNetWorth, { compact: true })} now` : undefined}
          onWhy={onWhy}
        />
        ) : (
          <CannotTellCard id="net-worth" title={netWorthTitle} missing={readiness.missing} />
        )}
        <HeadlineCard
          id="taxes"
          title="Lifetime taxes"
          figure={summary.lifetimeTaxes}
          deflator={deflator}
          secondaryLabel="in future dollars"
          comparison={taxShare !== null ? `Equal to ${taxShare}% of lifetime spending (${spendingText})` : undefined}
        />
        <HeadlineCard
          id="healthcare"
          title="Lifetime healthcare"
          figure={summary.lifetimeHealthcare}
          deflator={deflator}
          secondaryLabel="in future dollars"
          comparison={healthShare !== null ? `${healthShare}% of lifetime spending (${spendingText})` : undefined}
        />
      </div>
      <p className="headline-assumption" data-testid="headline-assumption" data-deflator-pct={rate.toFixed(4)}>
        {endAge ? `To ${summary.longevityYear}, when ${endAge.label} is ${endAge.age}, in today's dollars unless a year is named. ` : `To ${summary.longevityYear}, in today's dollars unless a year is named. `}
        {assumptionSentence(h.band, h.nominalReturnPct, h.generalInflationPct, rate, deflator)}
      </p>
    </section>
  );
}

export function ChanceCard({ mc, plan, run, levers }: { mc: Entry<MonteCarloResult>; plan: Plan; run: RunResult; levers?: Entry<LeversResult> | undefined }) {
  const ready = mc.status === 'ready' ? mc.value : null;
  const lever = levers?.status === 'ready' ? biggestChanceLever(levers.value, plan) : null;
  return (
    <article
      className="headline chance"
      data-testid="headline-chance"
      aria-labelledby="chance-title"
      data-mc-ms={mc.status === 'ready' ? Math.round(mc.ms) : undefined}
      data-mc-cached={mc.status === 'ready' ? String(mc.cached) : undefined}
      data-paths={ready?.paths}
      data-failing={ready?.failing.count}
      data-band={ready?.band}
    >
      <h3 id="chance-title">Chance your money lasts</h3>
      {mc.status === 'loading' && <p className="secondary">Running {plan.assumptions.monteCarloPaths.toLocaleString('en-US')} simulated futures.</p>}
      {mc.status === 'error' && (
        <p className="error" data-testid="chance-error">
          The chance cannot be worked out: {mc.error}
        </p>
      )}
      {ready && (
        <>
          <div className="primary" data-role="primary" data-value={ready.successRatePct}>
            {formatPct(ready.successRatePct, 0)}
          </div>
          <div className="secondary" data-role="frequency">
            in {outOf100(ready.successRatePct)} of 100 simulated futures
          </div>
          <BadCase mc={ready} plan={plan} run={run} />
          {lever && (
            <div className="comparison" data-role="comparison">
              Biggest lift: {lever.label.charAt(0).toLowerCase() + lever.label.slice(1)}, +{lever.chanceOfSuccessDelta!.toFixed(0)} points
            </div>
          )}
        </>
      )}
    </article>
  );
}

/** The downside in words (rule 4.8): when savings run out in the futures that fail, or what is left in a bad one. */
function BadCase({ mc, plan, run }: { mc: MonteCarloResult; plan: Plan; run: RunResult }) {
  const failing = mc.failing.count;
  if (failing > 0) {
    const n = Math.max(1, Math.round((failing / mc.paths) * 100));
    const when = mc.failing.medianDepletionYear;
    const age = ageIn(plan, run.projection, when);
    return (
      <div className="comparison" data-testid="failing-paths">
        In the {n} of 100 that fall short, savings run out around {when ?? 'the end'}
        {age ? `, when ${age.label} is ${age.age}` : ''}.
      </div>
    );
  }
  return (
    <div className="comparison" data-testid="ending-band">
      Even in a bad market (the worst 10 of 100), about {formatMoney(mc.endingWealthPercentiles.p10, { compact: true })} is left at the end.
    </div>
  );
}
