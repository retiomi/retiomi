// "Why this number": the attribution waterfall for the horizon and the per-year table (criteria 22a and 25 UI).
import { useEffect, useRef } from 'react';
import { Waterfall } from '../charts/Waterfall.js';
import { formatMoney } from '../format/money.js';
import type { RunResult } from '../worker/protocol.js';
import { attributionParts } from './viewmodel.js';

export function WhyPanel({ run, onClose }: { run: RunResult; onClose: () => void }) {
  const a = run.projection.attribution.horizon;
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
  }, []);
  return (
    <section className="card" role="dialog" aria-labelledby="why-title" aria-modal="false" data-testid="why-panel">
      <div className="panel-head">
        <h2 id="why-title">Why this number</h2>
        <button ref={closeRef} type="button" className="btn secondary" onClick={onClose}>
          Close
        </button>
      </div>
      <p className="muted">
        Opening net worth plus investment growth, contributions and income, less spending, taxes and one-time expenses, plus the change in home equity, equals the closing net worth in future dollars. The last line is what converting to today&apos;s dollars removes. The parts
        sum to the total to the cent.
      </p>
      <Waterfall title="Attribution over the horizon" opening={a.opening} parts={attributionParts(run.projection)} closingToday={a.closingToday} deflationToToday={a.deflationToToday} />
      <h3>By year</h3>
      <div className="table-scroll tall">
        <table className="data" data-testid="attribution-table">
          <caption className="visually-hidden">Attribution by year, future dollars; the last two columns are the deflation and the closing in today&apos;s dollars</caption>
          <thead>
            <tr>
              <th scope="col">Year</th>
              <th scope="col" className="num">
                Opening
              </th>
              <th scope="col" className="num">
                Growth
              </th>
              <th scope="col" className="num">
                Income
              </th>
              <th scope="col" className="num">
                Spending
              </th>
              <th scope="col" className="num">
                Taxes
              </th>
              <th scope="col" className="num">
                Home equity
              </th>
              <th scope="col" className="num">
                Closing (future dollars)
              </th>
              <th scope="col" className="num">
                Deflation
              </th>
              <th scope="col" className="num">
                Closing (today&apos;s dollars)
              </th>
            </tr>
          </thead>
          <tbody>
            {run.projection.attribution.byYear.map((y) => (
              <tr key={y.year}>
                <td>{y.year}</td>
                <td className="num">{formatMoney(y.opening)}</td>
                <td className="num">{formatMoney(Object.values(y.growthByAccount).reduce((s, v) => s + v, 0))}</td>
                <td className="num">{formatMoney(y.income + y.contributions)}</td>
                <td className="num">{formatMoney(-(Object.values(y.spendingByGroup).reduce((s, v) => s + v, 0) + y.oneTime))}</td>
                <td className="num">{formatMoney(-Object.values(y.taxes).reduce((s, v) => s + v, 0))}</td>
                <td className="num">{formatMoney(y.homeEquityChange)}</td>
                <td className="num">{formatMoney(y.closing)}</td>
                <td className="num">{formatMoney(-y.deflationToToday)}</td>
                <td className="num">{formatMoney(y.closingToday)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
