// The header's brand, which is also the way back to the start page once a plan is open. The browser's Back button
// does the same: opening a plan adds one history entry, and going back from it returns to the start page instead of
// leaving the site. Leaving a try-mode plan with unexported changes asks first, because that plan is then gone; a
// saved plan is already stored, so leaving it just locks it.
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { SessionContext, useSession, useSessionPhase } from './context.js';
import { ExportButton, useDismiss } from './DataMenu.js';

const PLAN_ENTRY = 'planner:plan';

const onPlanEntry = () => (window.history.state as { screen?: string } | null)?.screen === PLAN_ENTRY;

function PlainBrand({ children }: { children: ReactNode }) {
  return (
    <div className="brand" data-testid="brand">
      {children}
    </div>
  );
}

/** Before boot has made a session (the loading and boot-error screens) the brand is plain. */
export function HomeBrand({ children }: { children: ReactNode }) {
  return useContext(SessionContext) ? <SessionBrand>{children}</SessionBrand> : <PlainBrand>{children}</PlainBrand>;
}

function SessionBrand({ children }: { children: ReactNode }) {
  const session = useSession();
  const phase = useSessionPhase();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = useRef(false);
  const ref = useDismiss(confirming, () => setConfirming(false));
  const inPlan = phase.kind === 'unlocked' || phase.kind === 'locked';

  // One history entry per open plan, so Back has somewhere inside the app to go.
  useEffect(() => {
    if (phase.kind === 'unlocked' && !onPlanEntry()) window.history.pushState({ screen: PLAN_ENTRY }, '');
    if (phase.kind === 'landing') setConfirming(false);
  }, [phase.kind]);

  useEffect(() => {
    const onPop = () => {
      const p = session.getPhase();
      if (p.kind === 'landing') return;
      if (p.kind === 'unlocked' && session.leaveLosesWork() && !confirmed.current) {
        // stay on the plan until the household says to leave
        window.history.pushState({ screen: PLAN_ENTRY }, '');
        setConfirming(true);
        return;
      }
      confirmed.current = false;
      void session.goHome();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [session]);

  const leave = () => {
    confirmed.current = true;
    setConfirming(false);
    // going back pops our entry, and the popstate handler leaves; with no entry of ours, leave directly
    if (onPlanEntry()) window.history.back();
    else {
      confirmed.current = false;
      void session.goHome();
    }
  };

  if (!inPlan) return <PlainBrand>{children}</PlainBrand>;
  return (
    <div className="brand home" ref={ref}>
      <button
        type="button"
        className="brand-home"
        data-testid="brand"
        data-action="home"
        title="Back to the start page"
        aria-label="Back to the start page"
        onClick={() => (session.leaveLosesWork() ? setConfirming(true) : leave())}
      >
        {children}
      </button>
      {confirming && (
        <div className="card menu leave-confirm" role="alertdialog" aria-label="Leave this plan" data-testid="leave-confirm">
          <p>This try-out plan is not saved. Going back to the start page throws it away.</p>
          <ExportButton onError={setError} className="btn secondary" />
          <button type="button" className="btn danger" data-action="leave" onClick={leave}>
            Leave without saving
          </button>
          <button type="button" className="btn quiet" data-action="stay" onClick={() => setConfirming(false)}>
            Stay on this plan
          </button>
          {error && (
            <span className="error" role="alert">
              {error}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
