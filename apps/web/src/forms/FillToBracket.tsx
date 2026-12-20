// The fill-to-bracket helper card (Decision 34): one rule, computed by the engine, shown as a card, and accepted
// into transfers through the same propose + commit path as everything else.
import { useState } from 'react';
import type { ConversionLimit, ConversionSearchOption, FillToBracketCard as CardData, Plan } from '@planner/engine';
import { useAnalytics } from '../analytics/provider.js';
import { formatMoney } from '../format/money.js';
import { tidyLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';
import { CardRefusedError } from '../state/store.js';
import { conversionAccounts, helperScheduleChanges, sameSchedule } from './conversion-schedule.js';
import { ConversionOptions, STALE_SEARCH, type SearchAccounts } from './ConversionOptions.js';

const LIMIT_TITLE: Record<ConversionLimit, string> = { none: '', medicare: ', under the Medicare surcharge', marketplace: ", under the marketplace credit's limit" };

/** What a card was computed for: the form's own fields, or an option from Conversion options. */
interface CardRequest {
  bracketTopPct: number;
  fromYear: number;
  toYear: number;
  limit: ConversionLimit;
  accounts: SearchAccounts;
  /** For an option: the schedule the search priced, which the card must equal to the cent. */
  option?: ConversionSearchOption;
  /** For an option: whether the plan and the choices are still the ones searched. */
  stillCurrent?: () => boolean;
}

export function FillToBracket({ plan }: { plan: Plan }) {
  const store = useStore();
  const { client, startYear } = useAnalytics();
  const { deferred, free, payers: taxable } = conversionAccounts(plan);
  const [fromYear, setFromYear] = useState(String(startYear + 2));
  const [toYear, setToYear] = useState(String(startYear + 10));
  const [bracket, setBracket] = useState('24');
  const [from, setFrom] = useState(deferred[0]?.id ?? '');
  const [to, setTo] = useState(free[0]?.id ?? '');
  const [taxFrom, setTaxFrom] = useState(taxable[0]?.id ?? '');
  const [card, setCard] = useState<CardData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [request, setRequest] = useState<CardRequest | null>(null);

  /** Computes the card for the form's own fields, or for an option from Conversion options (which also fills them). */
  const compute = async (r: CardRequest = { bracketTopPct: Number(bracket), fromYear: Number(fromYear), toYear: Number(toYear), limit: 'none', accounts: { ...(from ? { fromAccountId: from } : {}), ...(to ? { toAccountId: to } : {}), ...(taxFrom ? { taxFromAccountId: taxFrom } : {}) } }) => {
    setBracket(String(r.bracketTopPct));
    setFromYear(String(r.fromYear));
    setToYear(String(r.toYear));
    setBusy(true);
    setError(null);
    setCard(null);
    setRequest(null);
    try {
      const res = await client.fillToBracket(plan, plan.assumptions.forecastMode, startYear, {
        fromYear: r.fromYear,
        toYear: r.toYear,
        bracketTopPct: r.bracketTopPct,
        ...(r.limit !== 'none' ? { limit: r.limit } : {}),
        ...r.accounts,
      });
      if (r.stillCurrent && !r.stillCurrent()) {
        setError(STALE_SEARCH);
        return;
      }
      if (r.option && !sameSchedule(res.result.generatedTransfers, r.option.generatedTransfers)) {
        setError('The helper built a different schedule from the one the search priced. Find options again.');
        return;
      }
      setCard(res.result);
      setRequest(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const pickOption = (option: ConversionSearchOption, accounts: SearchAccounts, stillCurrent: () => boolean) => {
    void compute({ bracketTopPct: option.bracketTopPct, fromYear: option.fromYear, toYear: option.toYear, limit: option.limit, accounts, option, stillCurrent });
  };

  const accept = () => {
    if (!card || !request) return;
    if (request.stillCurrent && !request.stillCurrent()) {
      setError(STALE_SEARCH);
      setCard(null);
      return;
    }
    // One schedule at a time: the card removes every earlier helper-made conversion the engine lists and adds its own
    // transfers account by account; conversions the household typed stay (Decision 103).
    let changes;
    try {
      changes = helperScheduleChanges(plan, card);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setCard(null);
      return;
    }
    const id = store.propose({ planId: plan.id, title: `Fill to the ${card.bracketTopPct}% bracket, ${request.fromYear} to ${request.toYear}${LIMIT_TITLE[request.limit]}`, changes, source: { kind: 'form' }, impact: 'high' });
    try {
      store.commit(id);
    } catch (e) {
      // refused at Accept (another schedule was accepted meanwhile): nothing is written; compute it again
      store.reject(id);
      // a conversion the card replaces was changed or removed since it was computed (a placement refusal) reads the same
      setError(`This schedule was not written: ${e instanceof CardRefusedError ? e.reason : 'the plan\'s conversions changed since it was computed'}; compute it again.`);
    }
    setCard(null);
    setRequest(null);
  };

  return (
    <section className="card" data-testid="fill-to-bracket" aria-labelledby="ftb-title">
      <h3 id="ftb-title">Fill to bracket</h3>
      <p className="muted">In each chosen year, convert from tax deferred to tax free up to the top of the named federal bracket after other income. The state tax of that year&apos;s residence is shown beside it. One rule, not a search.</p>
      {deferred.length === 0 || free.length === 0 ? (
        <p className="muted">Needs a tax-deferred account to convert from and a tax-free account to convert to.</p>
      ) : (
        <>
          <div className="form field-stack">
            <div className="field-pair">
              <div className="field w-short">
                <label htmlFor="ftb-from-year">From year</label>
                <span className="control year">
                  <input id="ftb-from-year" type="text" inputMode="numeric" maxLength={4} autoComplete="off" value={fromYear} onChange={(e) => setFromYear(e.target.value)} />
                </span>
              </div>
              <div className="field w-short">
                <label htmlFor="ftb-to-year">To year</label>
                <span className="control year">
                  <input id="ftb-to-year" type="text" inputMode="numeric" maxLength={4} autoComplete="off" value={toYear} onChange={(e) => setToYear(e.target.value)} />
                </span>
              </div>
            </div>
            <div className="field w-percent">
              <label htmlFor="ftb-bracket">Top of the federal bracket</label>
              <span className="control percent short">
                <input id="ftb-bracket" type="text" inputMode="decimal" autoComplete="off" list="ftb-brackets" value={bracket} onChange={(e) => setBracket(e.target.value)} />
                <span className="suffix" aria-hidden="true">
                  %
                </span>
              </span>
              <datalist id="ftb-brackets">
                {[10, 12, 22, 24, 32, 35, 37].map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>
            <div className="field w-select">
              <label htmlFor="ftb-from">Convert from</label>
              <span className="control select">
                <select id="ftb-from" value={from} onChange={(e) => setFrom(e.target.value)}>
                  {deferred.map((a) => (
                    <option key={a.id} value={a.id}>
                      {tidyLabel(a.label)}
                    </option>
                  ))}
                </select>
              </span>
            </div>
            <div className="field w-select">
              <label htmlFor="ftb-to">Convert to</label>
              <span className="control select">
                <select id="ftb-to" value={to} onChange={(e) => setTo(e.target.value)}>
                  {free.map((a) => (
                    <option key={a.id} value={a.id}>
                      {tidyLabel(a.label)}
                    </option>
                  ))}
                </select>
              </span>
            </div>
            <div className="field w-select">
              <label htmlFor="ftb-tax">Tax paid from</label>
              <span className="control select">
                <select id="ftb-tax" value={taxFrom} onChange={(e) => setTaxFrom(e.target.value)}>
                  {taxable.map((a) => (
                    <option key={a.id} value={a.id}>
                      {tidyLabel(a.label)}
                    </option>
                  ))}
                </select>
              </span>
            </div>
          </div>
          <button type="button" className="btn secondary" onClick={() => void compute()} disabled={busy} data-action="compute">
            {busy ? 'Computing' : 'Compute the schedule'}
          </button>
          {error && (
            <p className="error" role="alert">
              The schedule cannot be computed: {error}
            </p>
          )}
          {card && (
            <div className="card fact-card" data-testid="fill-to-bracket-card">
              <h4>Proposed conversions: {formatMoney(card.totalConverted)} in total{request ? LIMIT_TITLE[request.limit] : ''}</h4>
              {card.replaces.length > 0 && (
                <p className="muted" data-role="replaces">
                  Accepting removes the {card.replaces.length} {card.replaces.length === 1 ? 'conversion' : 'conversions'} an earlier fill-to-bracket schedule made ({card.replaces.map((r) => r.when.year).filter((y, i, a) => a.indexOf(y) === i).join(', ')}); conversions you typed stay.
                </p>
              )}
              <table className="data">
                <thead>
                  <tr>
                    <th scope="col">Year</th>
                    <th scope="col" className="num">
                      Convert
                    </th>
                    <th scope="col" className="num">
                      Taxable income after
                    </th>
                    <th scope="col" className="num">
                      Bracket top
                    </th>
                    <th scope="col" className="num">
                      Federal tax
                    </th>
                    <th scope="col" className="num">
                      State tax
                    </th>
                    <th scope="col">State</th>
                  </tr>
                </thead>
                <tbody>
                  {card.years.map((y) => (
                    <tr key={y.year}>
                      <td>{y.year}</td>
                      <td className="num">{formatMoney(y.amount)}</td>
                      <td className="num">{formatMoney(y.taxableIncomeAfter)}</td>
                      <td className="num">{formatMoney(y.bracketTop)}</td>
                      <td className="num">{formatMoney(y.federalTax)}</td>
                      <td className="num">{formatMoney(y.stateTax)}</td>
                      <td>{y.stateJurisdiction}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="muted">Amounts are in each year&apos;s dollars.</p>
              <div className="inline">
                <button type="button" className="btn" onClick={accept} data-action="accept">
                  Accept: create these transfers
                </button>
                <button type="button" className="btn quiet" onClick={() => setCard(null)}>
                  Discard
                </button>
              </div>
            </div>
          )}
        </>
      )}
      <ConversionOptions plan={plan} onUse={pickOption} />
    </section>
  );
}
