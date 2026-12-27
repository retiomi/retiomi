// Conversion options (Decision 103): the engine searches conversion schedules (every federal bracket, start and end
// year in the first 10 years of the conversion window, and one of three limits on each year's amount), prices each
// with the projection, and orders them by the goal the household picks. This section only asks and formats: it never
// computes a figure, and it never calls an option best, recommended or optimal. While a search runs, only this
// section is greyed out and inert, under a spinning indicator with the progress and a Cancel button; the rest of the
// app stays usable. Results are bound to the inputs they came from: any change to the plan, the goal or the accounts
// discards them, and a schedule from an earlier search is refused.
import { useEffect, useMemo, useRef, useState } from 'react';
import { balancesByTreatment, isFillToBracketTransfer, toToday, type Account, type ConversionGoal, type ConversionSearch, type ConversionSearchFigures, type ConversionSearchOption, type ConversionSearchProgress, type Plan } from '@planner/engine';
import { useAnalytics } from '../analytics/provider.js';
import { MultiLine } from '../charts/MultiLine.js';
import { afterHeirsTax, formatMoney } from '../format/money.js';
import { tidyLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';
import { hashOf } from '../worker/hash.js';
import { SearchCancelled } from '../worker/client.js';
import { conversionAccounts } from './conversion-schedule.js';
import { afterPress } from './press.js';

export const OPTIONS_NOTE = 'The engine prices every schedule and orders them by the goal you pick. Which one fits is your call.';
export const STALE_SEARCH = 'The plan or your choices have changed since this search, so these schedules are no longer the ones that were priced. Find options again.';
export const GOAL_HEADING: Record<ConversionGoal, string> = {
  estate: 'Ordered by highest estate after tax',
  taxes: 'Ordered by lowest lifetime taxes',
};

export interface SearchAccounts {
  fromAccountId?: string;
  toAccountId?: string;
  taxFromAccountId?: string;
}

export interface ConversionOptionsProps {
  plan: Plan;
  /** Shows the fill-to-bracket card for this option through the helper's own path. `stillCurrent` says whether the
   *  plan and the choices are still the ones searched; the card is refused once it says no. */
  onUse: (option: ConversionSearchOption, accounts: SearchAccounts, stillCurrent: () => boolean) => void;
}

/** Why Find options cannot run on this plan, or null. */
export function searchBlocker(plan: Plan, hasWindow: boolean | null): string | null {
  if (!plan.accounts.some((a) => a.taxTreatment === 'taxDeferred' && a.balance > 0)) return 'Needs a tax-deferred account holding a balance to convert from.';
  if (!plan.accounts.some((a) => a.taxTreatment === 'taxFree')) return 'Needs a tax-free account to convert into.';
  if (hasWindow === false) return 'The plan has no conversion window: no year between the end of earned income and the start of benefits and required distributions.';
  return null;
}

/** What a search result is bound to: the plan (the heirs' rate included), the goal and the accounts. */
export function searchKey(plan: Plan, goal: ConversionGoal | null, accounts: SearchAccounts): string {
  return hashOf({ plan, goal, accounts });
}

function progressLine(p: ConversionSearchProgress | null): string {
  if (!p) return 'Starting the search';
  if (p.phase === 'pricing') return `Priced ${p.priced.toLocaleString('en-US')} of ${p.total.toLocaleString('en-US')} schedules`;
  return `Running the market paths: ${p.priced} of ${p.total} schedules`;
}

const LIMIT_WORDS = { none: 'No limit', medicare: 'Under the Medicare surcharge', marketplace: "Under the marketplace credit's limit" } as const;

function signed(v: number): string {
  return Math.round(v) === 0 ? 'no change' : `${formatMoney(v, { signed: true })} against no new conversions`;
}

function Figures({ f, ratePct, baseline }: { f: ConversionSearchFigures; ratePct: number; baseline: boolean }) {
  const row = (label: string, field: string, x: ConversionSearchFigures['totalConverted']) => (
    <>
      <dt>{label}</dt>
      <dd data-field={field} data-value={Math.round(x.today)}>
        {formatMoney(x.today)}
        {!baseline && (
          <span className="muted small" data-role="delta">
            {' '}
            ({signed(x.changeToday)})
          </span>
        )}
      </dd>
    </>
  );
  const mc = f.monteCarlo;
  return (
    <dl className="strategy-figures">
      {!baseline && row('Converted in total', 'totalConverted', f.totalConverted)}
      {row('Lifetime taxes', 'lifetimeTaxes', f.lifetimeTaxes)}
      {row('Income-related surcharges', 'lifetimeSurcharges', f.lifetimeSurcharges)}
      {row(`Estate ${afterHeirsTax(ratePct)}`, 'estateAfterTax', f.estateAfterTax)}
      {mc && (
        <>
          <dt>Across {mc.paths.toLocaleString('en-US')} market paths</dt>
          <dd data-field="monteCarlo">
            Savings last on {Math.round(mc.successRatePct)}% of paths; estate after tax from {formatMoney(mc.estateAfterTaxP10Today)} (10th percentile) to {formatMoney(mc.estateAfterTaxP90Today)} (90th)
          </dd>
        </>
      )}
    </dl>
  );
}

interface Stored {
  key: string;
  accounts: SearchAccounts;
  result: ConversionSearch;
}

function AccountSelect(p: { id: string; label: string; value: string; onChange: (v: string) => void; blank: string; accounts: readonly Account[] }) {
  return (
    <div className="field w-select">
      <label htmlFor={p.id}>{p.label}</label>
      <span className="control select">
        <select id={p.id} value={p.value} onChange={(e) => p.onChange(e.target.value)}>
          <option value="">{p.blank}</option>
          {p.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {tidyLabel(a.label)}
            </option>
          ))}
        </select>
      </span>
    </div>
  );
}

export function ConversionOptions({ plan, onUse }: ConversionOptionsProps) {
  const store = useStore();
  const { client, startYear } = useAnalytics();
  const { deferred, free, payers } = conversionAccounts(plan);
  const [goal, setGoal] = useState<ConversionGoal | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [taxFrom, setTaxFrom] = useState('');
  const [rate, setRate] = useState(String(plan.assumptions.heirsTaxRatePct ?? 24));
  const [rateError, setRateError] = useState<string | null>(null);
  const [running, setRunning] = useState<{ progress: ConversionSearchProgress | null; controller: AbortController } | null>(null);
  const [stored, setStored] = useState<Stored | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const [hasWindow, setHasWindow] = useState<boolean | null>(null);
  const [chart, setChart] = useState<{ result: ConversionSearch; index: number; years: number[]; series: { key: string; label: string; values: number[]; stroke: string }[] } | null>(null);
  const seq = useRef(0);
  const chartSeq = useRef(0);

  const accounts: SearchAccounts = useMemo(() => ({ ...(from ? { fromAccountId: from } : {}), ...(to ? { toAccountId: to } : {}), ...(taxFrom ? { taxFromAccountId: taxFrom } : {}) }), [from, to, taxFrom]);
  const key = useMemo(() => searchKey(plan, goal, accounts), [plan, goal, accounts]);
  const keyRef = useRef(key);
  keyRef.current = key;
  const current = stored !== null && stored.key === key ? stored : null;
  const stale = stored !== null && stored.key !== key;

  // the heirs' rate shown follows the plan when it changes elsewhere
  useEffect(() => setRate(String(plan.assumptions.heirsTaxRatePct ?? 24)), [plan.assumptions.heirsTaxRatePct]);

  // whether the plan has a conversion window, from the projection the dashboard already runs (cached in the worker)
  useEffect(() => {
    let live = true;
    client
      .run(plan, plan.assumptions.forecastMode, startYear)
      .then((r) => live && setHasWindow(r.result.projection.conversions.window !== null))
      .catch(() => live && setHasWindow(null));
    return () => {
      live = false;
    };
  }, [client, plan, startYear]);

  // a running search is cancelled when the section goes away
  const controllerRef = useRef<AbortController | null>(null);
  useEffect(() => () => controllerRef.current?.abort(), []);

  // the chart of a chosen option belongs to the search it came from, and is drawn only beside that search's results
  const shownChart = chart !== null && current !== null && chart.result === current.result ? chart : null;

  const blocker = searchBlocker(plan, hasWindow);

  const find = async () => {
    if (!goal || blocker) return;
    const mine = ++seq.current;
    const controller = new AbortController();
    controllerRef.current = controller;
    const searchedKey = key;
    setError(null);
    // what is shown stays until a new search answers, so Cancel leaves the section as it was
    setRunning({ progress: null, controller });
    try {
      const r = await client.searchConversions(plan, plan.assumptions.forecastMode, startYear, { goal, ...accounts }, {
        signal: controller.signal,
        onProgress: (progress) => {
          if (mine === seq.current) setRunning((x) => (x && x.controller === controller ? { ...x, progress } : x));
        },
      });
      // an answer for an earlier request, or for inputs that have since changed, is dropped
      if (mine !== seq.current) return;
      if (keyRef.current !== searchedKey) {
        setStored(null);
        setError(STALE_SEARCH);
        return;
      }
      chartSeq.current++;
      setChosen(null);
      setChart(null);
      setStored({ key: searchedKey, accounts, result: r.result });
    } catch (e) {
      if (mine !== seq.current) return;
      if (!(e instanceof SearchCancelled)) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === seq.current) setRunning(null);
    }
  };

  const cancel = () => {
    if (!running) return;
    seq.current++;
    running.controller.abort();
    setRunning(null);
  };

  const commitRate = () => {
    const v = Number(rate);
    if (rate.trim() === '' || !Number.isFinite(v) || v < 0 || v > 50) {
      setRateError("Enter the heirs' tax rate as a percent from 0 to 50.");
      return;
    }
    setRateError(null);
    if (v === (plan.assumptions.heirsTaxRatePct ?? 24)) return;
    store.edit(plan.id, "Heirs' tax rate", [store.changeFor(plan.id, 'assumptions.heirsTaxRatePct', "heirs' tax rate", v)]);
  };

  const choose = async (index: number, option: ConversionSearchOption | null) => {
    if (!current) return;
    const forResult = current.result;
    const mine = ++chartSeq.current;
    setChosen(index);
    const withSchedule: Plan = { ...plan, transfers: [...plan.transfers.filter((t) => !isFillToBracketTransfer(t)), ...(option ? option.generatedTransfers : [])] };
    try {
      const r = await client.run(withSchedule, plan.assumptions.forecastMode, startYear, true);
      // a later choice, or a newer search, replaces this one
      if (mine !== chartSeq.current) return;
      const years = r.result.projection.years;
      const rows = balancesByTreatment(withSchedule, years);
      const today = (v: number, i: number) => toToday(v, years[i]!.deflator);
      setChart({
        result: forResult,
        index,
        years: years.map((y) => y.year),
        series: [
          { key: 'taxable', label: 'Taxable and cash', values: rows.map((x, i) => today(x.taxable + x.cash, i)), stroke: 'var(--color-chart-3)' },
          { key: 'taxDeferred', label: 'Tax deferred', values: rows.map((x, i) => today(x.taxDeferred, i)), stroke: 'var(--color-chart-1)' },
          { key: 'taxFree', label: 'Tax free', values: rows.map((x, i) => today(x.taxFree, i)), stroke: 'var(--color-chart-2)' },
        ],
      });
    } catch (e) {
      if (mine === chartSeq.current) setError(e instanceof Error ? e.message : String(e));
    }
  };

  const use = (option: ConversionSearchOption) => {
    if (!current || keyRef.current !== current.key) {
      setError(STALE_SEARCH);
      return;
    }
    const searched = current.key;
    onUse(option, current.accounts, () => keyRef.current === searched);
  };

  const isRunning = running !== null;
  return (
    <section className={`card conversion-options${isRunning ? ' is-running' : ''}`} data-testid="conversion-options" aria-labelledby="co-title" aria-busy={isRunning}>
      <div className="co-body" {...(isRunning ? { inert: '' } : {})}>
        <h3 id="co-title">Conversion options</h3>
        <p className="muted">{OPTIONS_NOTE} Each option fills one federal bracket over a run of years, with or without a limit on each year&apos;s amount, priced on your plan&apos;s forecast.</p>
        <fieldset className="field">
          <legend>Order the options by</legend>
          <label className="check">
            <input type="radio" name="co-goal" value="estate" checked={goal === 'estate'} onChange={() => setGoal('estate')} data-field="goal-estate" /> Highest estate after the heirs&apos; tax
          </label>
          <label className="check">
            <input type="radio" name="co-goal" value="taxes" checked={goal === 'taxes'} onChange={() => setGoal('taxes')} data-field="goal-taxes" /> Lowest lifetime taxes and surcharges
          </label>
        </fieldset>
        <div className="form field-stack">
          <div className="field w-percent">
            <label htmlFor="co-heirs">Heirs&apos; tax rate</label>
            <span className="control percent short">
              <input
                id="co-heirs"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
                onBlur={() => afterPress(commitRate)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitRate();
                }}
                aria-describedby="co-heirs-help"
                aria-invalid={rateError !== null}
              />
              <span className="suffix" aria-hidden="true">
                %
              </span>
            </span>
            <p id="co-heirs-help" className="muted small">
              The income tax your heirs pay as they draw an inherited tax-deferred account.
            </p>
            {rateError && (
              <p className="error" role="alert">
                {rateError}
              </p>
            )}
          </div>
          <AccountSelect id="co-from" label="Convert from" value={from} onChange={setFrom} blank="Every tax-deferred account, largest first" accounts={deferred} />
          <AccountSelect id="co-to" label="Convert to" value={to} onChange={setTo} blank="The first tax-free account" accounts={free} />
          <AccountSelect id="co-tax" label="Tax paid from" value={taxFrom} onChange={setTaxFrom} blank="The first taxable account, else cash" accounts={payers} />
        </div>
        <button type="button" className="btn secondary" onClick={() => void find()} disabled={isRunning || blocker !== null || goal === null} data-action="find-options" aria-describedby="co-find-why">
          Find options
        </button>
        <p id="co-find-why" className="muted small" data-role="find-why">
          {blocker ?? (goal === null ? 'Pick what to order the options by first. A search takes up to half a minute.' : 'A search takes up to half a minute.')}
        </p>
        {error && (
          <p className="error" role="alert" data-role="search-error">
            {error}
          </p>
        )}
        {stale && (
          <p className="notice" data-role="stale">
            {STALE_SEARCH}
          </p>
        )}
        {current && (
          <div data-testid="conversion-options-results">
            <h4 data-role="heading">{GOAL_HEADING[current.result.goal]}</h4>
            <p className="muted small">
              Today&apos;s dollars. Searched {current.result.searchedFromYear} to {current.result.searchedToYear} of the conversion window {current.result.window.fromYear} to {current.result.window.toYear}; the estate is at the end of {current.result.longevityYear}. Choosing a schedule only shows its card; nothing changes until you accept it.
            </p>
            <ol className="co-list">
              <li data-option="baseline" className={chosen === -1 ? 'is-chosen' : undefined}>
                <p>
                  <strong>No new conversions.</strong>
                </p>
                <Figures f={current.result.baseline} ratePct={current.result.heirsTaxRatePct} baseline />
                <button type="button" className="btn quiet" onClick={() => void choose(-1, null)} data-action="show-balances" aria-pressed={chosen === -1}>
                  Show its balances
                </button>
              </li>
              {current.result.options.map((o, i) => (
                <li key={`${o.bracketTopPct}-${o.fromYear}-${o.toYear}-${o.limit}`} data-option={i} className={chosen === i ? 'is-chosen' : undefined}>
                  <p data-role="sentence">
                    <strong>{o.sentence}</strong> <span className="muted small">{LIMIT_WORDS[o.limit]}.</span>
                  </p>
                  <Figures f={o} ratePct={current.result.heirsTaxRatePct} baseline={false} />
                  <div className="inline">
                    <button type="button" className="btn quiet" onClick={() => void choose(i, o)} data-action="show-balances" aria-pressed={chosen === i}>
                      Show its balances
                    </button>
                    <button type="button" className="btn secondary" onClick={() => use(o)} data-action="use-option">
                      Use this schedule
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            {current.result.options.length === 0 && (
              <p data-role="no-option">{current.result.noOptionReason}</p>
            )}
            <p className="muted small" data-role="counts">
              {current.result.counts.tried.toLocaleString('en-US')} schedules tried: {current.result.counts.priced.toLocaleString('en-US')} priced, {current.result.counts.merged.toLocaleString('en-US')} the same as another or converting nothing, {current.result.counts.leftOut.toLocaleString('en-US')} left out
              {current.result.leftOutReasons.length > 0 ? ` (${current.result.leftOutReasons.map((r) => `${r.count} because ${r.reason}`).join('; ')})` : ''}.
            </p>
            {shownChart && (
              <MultiLine
                title={shownChart.index === -1 ? 'Balances with no new conversions' : `Balances: ${current.result.options[shownChart.index]?.sentence ?? ''}`}
                axisTitle="Balance at the end of each year, today's dollars"
                years={shownChart.years}
                series={shownChart.series}
                testId="conversion-options-chart"
              />
            )}
          </div>
        )}
      </div>
      {running && (
        <div className="co-overlay" data-testid="conversion-options-running">
          <span className="spinner" aria-hidden="true" />
          <span role="status" aria-live="polite" data-role="progress">
            {progressLine(running.progress)}
          </span>
          <button type="button" className="btn quiet" onClick={cancel} data-action="cancel-search">
            Cancel
          </button>
        </div>
      )}
    </section>
  );
}
