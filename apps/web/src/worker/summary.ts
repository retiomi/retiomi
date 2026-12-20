// The dashboard's headline figures: the engine's lifetimeFigures plus the deflators at longevity. Nothing is summed
// or deflated here.

import { lifetimeFigures, type Projection } from '@planner/engine';
import type { ProjectionSummary } from './protocol.js';

export function summarise(projection: Projection): ProjectionSummary {
  const last = projection.years[projection.years.length - 1];
  if (!last) throw new Error('summarise: the projection has no years');
  const f = lifetimeFigures(projection);
  return {
    netWorth: f.netWorth,
    estateAfterTax: f.estateAfterTax,
    heirsTaxRatePct: projection.headline.heirsTaxRatePct,
    lifetimeSpending: f.spending,
    lifetimeTaxes: f.taxes,
    lifetimeHealthcare: f.healthcare,
    lifetimeTravel: f.travel,
    deflatorAtLongevity: last.deflator,
    livedDeflatorAtLongevity: last.livedDeflator,
    longevityYear: last.year,
  };
}
