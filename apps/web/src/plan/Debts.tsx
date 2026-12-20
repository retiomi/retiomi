// The Debts section's own parts (Decision 75): the mortgages, edited where they live (on their property), and the
// paydown chart over every loan. The lists of other debts are ordinary registry lists (plan/sections.ts).
import { buildReport, type Plan } from '@planner/engine';
import { useMemo } from 'react';
import { useRun } from '../analytics/provider.js';
import { ageAxis } from '../dashboard/viewmodel.js';
import { Form } from '../forms/Form.js';
import { entityByKey } from '../forms/registry.js';
import { DebtPaydown, debtSummary } from '../reports/DebtPaydown.js';

/** Each mortgaged property's loan fields, as a form on that property: changing them here changes the property's loan. */
export function MortgageForms({ plan }: { plan: Plan }) {
  const fields = entityByKey('realEstate').fields.filter((f) => f.path.startsWith('mortgage.'));
  const mortgaged = plan.realEstate.map((r, i) => ({ r, i })).filter(({ r }) => r.mortgage);
  if (mortgaged.length === 0) return null;
  return (
    <div className="mortgage-forms" data-testid="mortgage-forms">
      {mortgaged.map(({ r, i }) => (
        <div key={r.id} className="mortgage-form" data-property={r.id}>
          <h4>{r.label}</h4>
          <Form plan={plan} basePath={`realEstate[${i}]`} entityLabel={`${r.label} mortgage`} fields={fields} noGoals />
        </div>
      ))}
    </div>
  );
}

/** The paydown over every loan, with one sentence of what it shows; nothing when nothing is owed. */
export function DebtsChart({ plan }: { plan: Plan }) {
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  const report = useMemo(() => (run.status === 'ready' ? buildReport(plan, run.value.projection, plan.assumptions.deflator) : null), [plan, run]);
  if (!report || report.debts.loans.length === 0 || run.status !== 'ready') return null;
  return (
    <section className="card panel-chart" aria-labelledby="debts-chart-title" data-testid="debts-chart">
      <h3 id="debts-chart-title">Paying off debts</h3>
      <p className="chart-summary" data-role="summary">{debtSummary(report)}</p>
      <DebtPaydown report={report} ages={ageAxis(plan, run.value.projection)} testId="debts-paydown" />
    </section>
  );
}
