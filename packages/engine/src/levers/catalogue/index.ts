// The lever registry: one entry per catalogue file, in a fixed import list (no dynamic import, no filesystem).
// A CI test walks this directory and checks that every file is registered here and has its own pricing test.

import type { CatalogueModule } from '../index.js';
import { module as annuity } from './income-and-insurance/annuity.js';
import { module as claimAge } from './income-and-insurance/claim-age.js';
import { module as dropLifeInsurance } from './income-and-insurance/drop-life-insurance.js';
import { module as pensionElection } from './income-and-insurance/pension-election.js';
import { module as incomeUnderCredit } from './healthcare-and-care/income-under-credit.js';
import { module as ltc } from './healthcare-and-care/ltc.js';
import { module as planTier } from './healthcare-and-care/plan-tier.js';
import { module as supplemental } from './healthcare-and-care/supplemental.js';
import { module as downsize } from './housing/downsize.js';
import { module as noIncomeTaxProbe } from './housing/no-income-tax-probe.js';
import { module as payOffMortgage } from './housing/pay-off-mortgage.js';
import { module as relocation } from './housing/relocation.js';
import { module as reverseMortgage } from './housing/reverse-mortgage.js';
import { module as sellAndRent } from './housing/sell-and-rent.js';
import { module as cashBuffer } from './portfolio/cash-buffer.js';
import { module as equityDown } from './portfolio/equity-down.js';
import { module as equityUp } from './portfolio/equity-up.js';
import { module as fees } from './portfolio/fees.js';
import { module as glidePath } from './portfolio/glide-path.js';
import { module as cut10 } from './spending/cut-10.js';
import { module as cut20 } from './spending/cut-20.js';
import { module as guardrails } from './spending/guardrails.js';
import { module as oneTimeDefer } from './spending/one-time-defer.js';
import { module as oneTimeDrop } from './spending/one-time-drop.js';
import { module as payOffDebts } from './spending/pay-off-debts.js';
import { module as shape } from './spending/shape.js';
import { module as assetLocation } from './taxes/asset-location.js';
import { module as charitable } from './taxes/charitable-from-deferred.js';
import { module as contributionType } from './taxes/contribution-type.js';
import { module as conversionSchedule } from './taxes/conversion-schedule.js';
import { module as giftsEarly } from './taxes/gifts-early.js';
import { module as solo401k } from './taxes/solo-401k.js';
import { module as turnover } from './taxes/turnover.js';
import { module as withdrawalOrder } from './taxes/withdrawal-order.js';
import { module as partTime } from './time-and-work/part-time.js';
import { module as retireEarlier } from './time-and-work/retire-earlier.js';
import { module as retireLater } from './time-and-work/retire-later.js';
import { module as secondEarnerDate } from './time-and-work/second-earner-date.js';

/** Catalogue file (relative to this directory, without extension) -> module. The order fixes row order before sorting. */
export const CATALOGUE: Record<string, CatalogueModule> = {
  'time-and-work/retire-later': retireLater,
  'time-and-work/retire-earlier': retireEarlier,
  'time-and-work/part-time': partTime,
  'time-and-work/second-earner-date': secondEarnerDate,
  'portfolio/equity-up': equityUp,
  'portfolio/equity-down': equityDown,
  'portfolio/fees': fees,
  'portfolio/cash-buffer': cashBuffer,
  'portfolio/glide-path': glidePath,
  'spending/cut-10': cut10,
  'spending/cut-20': cut20,
  'spending/shape': shape,
  'spending/guardrails': guardrails,
  'spending/one-time-defer': oneTimeDefer,
  'spending/one-time-drop': oneTimeDrop,
  'spending/pay-off-debts': payOffDebts,
  'housing/downsize': downsize,
  'housing/sell-and-rent': sellAndRent,
  'housing/pay-off-mortgage': payOffMortgage,
  'housing/reverse-mortgage': reverseMortgage,
  'housing/relocation': relocation,
  'housing/no-income-tax-probe': noIncomeTaxProbe,
  'taxes/turnover': turnover,
  'taxes/asset-location': assetLocation,
  'taxes/withdrawal-order': withdrawalOrder,
  'taxes/conversion-schedule': conversionSchedule,
  'taxes/contribution-type': contributionType,
  'taxes/charitable-from-deferred': charitable,
  'taxes/gifts-early': giftsEarly,
  'taxes/solo-401k': solo401k,
  'income-and-insurance/claim-age': claimAge,
  'income-and-insurance/pension-election': pensionElection,
  'income-and-insurance/annuity': annuity,
  'income-and-insurance/drop-life-insurance': dropLifeInsurance,
  'healthcare-and-care/income-under-credit': incomeUnderCredit,
  'healthcare-and-care/plan-tier': planTier,
  'healthcare-and-care/supplemental': supplemental,
  'healthcare-and-care/ltc': ltc,
};

// the marketplace segments a projection could not price: plan.propose refuses a card that adds one
export { unpricedMarketplaceSegments } from './healthcare-and-care/plan-tier.js';
