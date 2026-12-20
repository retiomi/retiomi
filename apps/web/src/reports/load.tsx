// Reports are their own bundle (the flow and sunburst charts and their layouts), loaded the first time they are
// opened or printed. A tab left open across a release asks for a bundle the new deployment no longer serves; that
// failure is shown with a reload, never as a blank section or a silent no-op.
import { lazy } from 'react';
import type { Plan } from '@planner/engine';

export type ReportsModule = typeof import('./Reports.js');

export const loadReports = (): Promise<ReportsModule> => import('./Reports.js');

export const RELOAD_MESSAGE = 'The app was updated since this page opened. Reload to open the reports; your plan is saved in this browser.';

function ReportsUnavailable() {
  return (
    <div className="muted" role="alert" data-testid="reports-unavailable">
      <p>{RELOAD_MESSAGE}</p>
      <button type="button" className="btn secondary" onClick={() => window.location.reload()}>
        Reload
      </button>
    </div>
  );
}

export const LazyReports = lazy(() =>
  loadReports().then(
    (m) => ({ default: m.Reports as (props: { plan: Plan }) => React.JSX.Element }),
    (e: unknown) => {
      console.error('reports bundle failed to load', e);
      return { default: ReportsUnavailable as (props: { plan: Plan }) => React.JSX.Element };
    },
  ),
);
