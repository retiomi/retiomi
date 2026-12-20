// The header's save status and the one Settings menu: your data (export a backup, save the reports as PDF, lock,
// clear; CONVENTIONS 9: delete and overwrite need explicit confirmation and an export offered first), display (theme,
// layout) and the assistant's settings. Try mode and the backup reminder show as the save status; pressing it opens
// Settings, where the warning and Export sit, so no banner sits over the panels (design 2.13) and Export is in one place.
import { buildReport } from '@planner/engine';
import { useEffect, useRef, useState } from 'react';
import { loadReports, RELOAD_MESSAGE } from '../reports/load.js';
import { useRun } from '../analytics/provider.js';
import { LayoutSwitch } from '../layout/LayoutSwitch.js';
import { showPanel } from '../layout/showPanel.js';
import { openAssistantSettings, openSettingsMenu, registerSettingsMenu } from '../settings/open.js';
import { StoreContext, useActivePlan, useStoreState } from '../state/hooks.js';
import { BACKUP_NAG_AFTER_COMMITS } from '../state/types.js';
import { ThemeToggle } from '../theme/ThemeToggle.js';
import { useSession, useSessionPhase, useSessionSaving } from './context.js';
import { backupFileName, describeStorageError, downloadBytes } from './Landing.js';

export const EPHEMERAL_WARNING = 'Nothing is being saved: this plan lives only in this tab and is gone when it closes. Export a backup file to keep it.';

function backupWarning(ephemeral: boolean, commits: number): string | null {
  if (ephemeral) return EPHEMERAL_WARNING;
  if (commits >= BACKUP_NAG_AFTER_COMMITS) return `You have made ${commits} changes since your last backup. Export an encrypted backup file now; a lost passphrase or a cleared browser otherwise loses the plan.`;
  return null;
}

export function ExportButton({ onError, className = 'btn small', role }: { onError: (m: string | null) => void; className?: string; role?: string }) {
  const session = useSession();
  return (
    <button
      type="button"
      className={className}
      role={role}
      data-action="export"
      onClick={async () => {
        try {
          downloadBytes(await session.exportFile(), backupFileName());
          onError(null);
        } catch (e) {
          onError(describeStorageError(e));
        }
      }}
    >
      Export a backup
    </button>
  );
}

/** Closes a popover on Escape or a pointer press outside the returned ref. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) closeRef.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current();
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return ref;
}

/**
 * One quiet element in the header. "Saving" while a write-through save is in flight, "Saved" once the vault holds the
 * latest state. In try mode it says "Not saved" with the warning and Export beside it (behind a Details button under
 * 1200px); after five commits without an export it carries the backup reminder the same way.
 */
export function SaveStatus() {
  const session = useSession();
  const phase = useSessionPhase();
  if (phase.kind !== 'unlocked' || !session.store) return null;
  return (
    <StoreContext.Provider value={session.store}>
      <SaveStatusInner ephemeral={phase.mode === 'ephemeral'} />
    </StoreContext.Provider>
  );
}

function SaveStatusInner({ ephemeral }: { ephemeral: boolean }) {
  const { saving, error } = useSessionSaving();
  const commits = useStoreState((s) => s.commitsSinceExport);
  if (error) {
    return (
      <div className="save-status warn">
        <span className="state" role="alert" data-testid="save-status" data-state="error">
          Not saved: {error}
        </span>
      </div>
    );
  }
  const warning = backupWarning(ephemeral, commits);
  const state = (
    <span className="state" data-testid="save-status" data-state={saving ? 'saving' : 'saved'} aria-live="polite">
      {saving ? (
        'Saving'
      ) : ephemeral ? (
        <>
          Not saved<span className="state-long">&nbsp;(try mode)</span>
        </>
      ) : warning ? (
        <>
          Saved<span className="state-long">,&nbsp;not backed up</span>
        </>
      ) : (
        'Saved'
      )}
    </span>
  );
  if (!warning) return <div className="save-status">{state}</div>;
  return (
    <div className="save-status warn" role="status" data-testid={ephemeral ? 'ephemeral-banner' : 'backup-nag'}>
      <button type="button" className="btn quiet save-status-open" onClick={openSettingsMenu} title={warning} aria-label={`${ephemeral ? 'Not saved, try mode' : 'Not backed up'}: open Settings to export a backup`} data-action="save-details">
        {state}
      </button>
    </div>
  );
}

function GearIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

/** "Save the reports as PDF" from the menu: the same printed reports as the button in Reports, on the year they open on. */
function PrintReportsItem({ onDone }: { onDone: () => void }) {
  const plan = useActivePlan();
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  const ready = run.status === 'ready' && plan.household.people.length > 0;
  // Reports are their own bundle; fetch it while the menu is open so the click prints at once.
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    loadReports().catch(() => undefined);
  }, []);
  if (failed) return <p className="muted" role="alert" data-testid="reports-unavailable">{RELOAD_MESSAGE}</p>;
  return (
    <button
      type="button"
      className="btn secondary"
      role="menuitem"
      disabled={!ready}
      onClick={() => {
        if (run.status !== 'ready') return;
        const report = buildReport(plan, run.value.projection, plan.assumptions.deflator);
        const value = run.value;
        loadReports().then(
          ({ defaultReportYear, printReports }) => {
            onDone();
            printReports({ plan, run: value, report, year: defaultReportYear(report, value) });
          },
          (e: unknown) => {
            console.error('reports bundle failed to load', e);
            setFailed(true);
          },
        );
      }}
      data-action="print-reports-menu"
    >
      {run.status === 'loading' ? 'Preparing the reports' : 'Save the reports as PDF'}
    </button>
  );
}

/** The one Settings menu at the header's right once a plan is open. */
export function SettingsMenu() {
  const session = useSession();
  const phase = useSessionPhase();
  const [open, setOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useDismiss(open, () => setOpen(false));
  useEffect(() => {
    // a new session starts with the menu closed
    setOpen(false);
    setClearing(false);
  }, [phase.kind]);
  useEffect(() => {
    registerSettingsMenu(() => setOpen(true));
    return () => registerSettingsMenu(null);
  }, []);
  if (phase.kind !== 'unlocked' || !session.store) return null;
  const close = () => setOpen(false);
  return (
    <StoreContext.Provider value={session.store}>
      <div className="data-menu" data-testid="settings-menu" ref={ref}>
        <button type="button" className="btn secondary settings-button" aria-expanded={open} aria-haspopup="menu" aria-label="Settings" onClick={() => setOpen(!open)} data-action="settings-menu">
          <GearIcon />
          <span className="settings-word">Settings</span>
        </button>
        {open && (
          <div className="card menu" role="menu" aria-label="Settings">
            <div className="menu-section" role="group" aria-labelledby="menu-data-title">
              <h4 className="menu-title" id="menu-data-title">
                Your data
              </h4>
              <MenuWarning ephemeral={phase.mode === 'ephemeral'} />
              <ExportButton onError={setError} className="btn secondary" role="menuitem" />
              <PrintReportsItem onDone={close} />
              <button type="button" className="btn secondary" role="menuitem" onClick={() => session.lockNow()} data-action="lock">
                Lock now
              </button>
              {phase.mode === 'saved' && !clearing && (
                <button type="button" className="btn danger" role="menuitem" onClick={() => setClearing(true)} data-action="clear">
                  Clear this browser&apos;s plan
                </button>
              )}
              {clearing && (
                <div className="banner alert" data-testid="clear-confirm">
                  <p>This deletes the encrypted plan from this browser. It cannot be undone. Export a backup first.</p>
                  <ExportButton onError={setError} />
                  <button
                    type="button"
                    className="btn small danger"
                    data-action="confirm-clear"
                    onClick={async () => {
                      try {
                        await session.clearStored();
                      } catch (e) {
                        setError(describeStorageError(e));
                      }
                    }}
                  >
                    Yes, delete the stored plan
                  </button>
                  <button type="button" className="btn small quiet" onClick={() => setClearing(false)}>
                    Keep it
                  </button>
                </div>
              )}
              {error && (
                <span className="error" role="alert">
                  {error}
                </span>
              )}
            </div>
            <div className="menu-section" role="group" aria-labelledby="menu-display-title">
              <h4 className="menu-title" id="menu-display-title">
                Display
              </h4>
              <ThemeToggle />
              <LayoutSwitch />
            </div>
            <div className="menu-section" role="group" aria-labelledby="menu-assistant-title">
              <h4 className="menu-title" id="menu-assistant-title">
                Assistant
              </h4>
              <button
                type="button"
                className="btn secondary"
                role="menuitem"
                onClick={() => {
                  close();
                  showPanel('conversation');
                  openAssistantSettings();
                }}
                data-action="assistant-settings"
              >
                Assistant settings and your own key
              </button>
            </div>
          </div>
        )}
      </div>
    </StoreContext.Provider>
  );
}

function MenuWarning({ ephemeral }: { ephemeral: boolean }) {
  const commits = useStoreState((s) => s.commitsSinceExport);
  const warning = backupWarning(ephemeral, commits);
  return warning ? (
    <p className="menu-warning" data-testid="menu-backup-warning">
      {warning}
    </p>
  ) : null;
}
