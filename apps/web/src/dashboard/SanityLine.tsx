// The sanity line (D5, criterion 26): real return, doubling time, horizon multiple, first-year spending share.
// A check for the curious, so it sits closed at the foot of the dashboard rather than under the headline row.
import type { SanityLine as Sanity } from '@planner/engine';
import { formatPct, formatYears } from '../format/money.js';

export function SanityLine({ sanity }: { sanity: Sanity }) {
  return (
    <details className="card sanity">
      <summary>Quick checks on these numbers</summary>
      <p className="muted" data-testid="sanity-line">
        Real return {formatPct(sanity.realReturnPct)} ({formatPct(sanity.nominalReturnPct)} nominal less {formatPct(sanity.generalInflationPct)} inflation). Real doubling time {formatYears(sanity.realDoublingYears)}. Horizon{' '}
        {sanity.horizonYears} years, a {sanity.horizonMultipleBeforeSpending.toFixed(1)}x multiple before spending. First retirement year spending is {formatPct(sanity.firstYearSpendingShareOfLiquidPct)} of liquid assets.
      </p>
    </details>
  );
}
