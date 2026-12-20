// The landing page (D9): the three statements before anything else, then two panels. "Your plan" starts a new plan
// or opens the stored one, with trying an empty plan and importing a backup as its quieter actions. "Explore an
// example" lists the made-up households (Household A and the eight of Decision 71): pick one, then try it without
// saving or start a saved plan from it.
import { useState } from 'react';
import { CONTRACT_HOUSEHOLDS, contractHousehold, type Plan } from '@planner/engine';
import { IntegrityError, EnvelopeFormatError, WrongPassphraseError } from '@planner/storage';
import { exampleHousehold } from '../example/household.js';
import { useTheme } from '../theme/context.js';
import { useSession, useSessionPhase } from './context.js';
import { LOST_PASSPHRASE_WARNING, passphraseStrength } from './session.js';

type Mode = 'menu' | 'new' | 'open' | 'import';

export function describeStorageError(error: unknown): string {
  if (error instanceof WrongPassphraseError) return 'That passphrase does not open this plan. Nothing was changed.';
  if (error instanceof IntegrityError) return 'The stored data was altered or damaged and cannot be opened. Nothing was changed.';
  if (error instanceof EnvelopeFormatError) return `This is not a planner backup file: ${error.message}`;
  return error instanceof Error ? error.message : String(error);
}

/** The examples offered on the landing page, Household A first (the long-standing example and the E2E seed). */
export const LANDING_EXAMPLES: { id: string; title: string; summary: string }[] = [
  { id: 'household-a', title: 'Couple in their late fifties, Bay Area', summary: 'Two salaries, a Fremont home with a mortgage and $4.25M saved, both retiring in 2029.' },
  ...CONTRACT_HOUSEHOLDS.map(({ id, title, summary }) => ({ id, title, summary })),
];

function examplePlan(id: string): Plan | undefined {
  return id === 'household-a' ? exampleHousehold() : contractHousehold(id);
}

export function Landing() {
  const session = useSession();
  const phase = useSessionPhase();
  const { loaded } = useTheme();
  const hasStored = phase.kind === 'landing' && phase.hasStored;
  const [mode, setMode] = useState<Mode>('menu');
  const [exampleId, setExampleId] = useState('household-a');
  // The new-plan form starts either empty or from the chosen example.
  const [newFromExample, setNewFromExample] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(describeStorageError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="landing" data-testid="landing">
      <h1>{loaded.theme.productName}</h1>
      <p className="lede">A retirement projection you can argue with. Your data is stored only in this browser.</p>
      <ul className="statements" data-testid="landing-statements" aria-label="Before you start">
        <li data-statement="local">
          <strong>Private</strong>
          Your plan is stored only in this browser, encrypted with a passphrase you choose. When you use the assistant, the parts of the plan it needs pass through the server to the model provider for that reply; the server stores none of it. A PDF statement you add goes the same way to be read, after you confirm it; CSV and OFX statement files are read in this browser and are not sent.
        </li>
        <li data-statement="allowance">
          <strong>Assistant</strong>
          The assistant allowance is limited and resets daily. Forms, charts and the engine always work without it.
        </li>
        <li data-statement="advice">
          <strong>Not advice</strong>
          Nothing shown here is financial advice. It is an educational projection under assumptions you control.
        </li>
      </ul>

      {mode === 'menu' && (
        <section className="landing-start" aria-label="How would you like to start?" data-testid="landing-choices">
          <div className="start-panel card" data-testid="landing-own">
            <h2>Your plan</h2>
            <p className="muted">
              {hasStored ? 'A plan is stored in this browser. Open it with its passphrase.' : 'Enter your own household. The plan is saved in this browser, encrypted with a passphrase you choose.'}
            </p>
            <div className="panel-actions">
              {hasStored ? (
                <button type="button" className="btn" data-action="open" onClick={() => setMode('open')}>
                  Open my plan
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  data-action="new"
                  onClick={() => {
                    setNewFromExample(false);
                    setMode('new');
                  }}
                >
                  Start a new plan
                </button>
              )}
            </div>
            <div className="panel-links">
              <button type="button" className="btn quiet" data-action="try" disabled={busy} onClick={() => void run(() => session.tryWithoutSaving(undefined))}>
                Try an empty plan without saving
              </button>
              <button type="button" className="btn quiet" data-action="import" onClick={() => setMode('import')}>
                Import a backup file
              </button>
            </div>
            {hasStored && <p className="muted small">To start a different plan, open this one and clear it from its menu.</p>}
          </div>

          <div className="start-panel card" data-testid="landing-examples">
            <h2>Explore an example</h2>
            <p className="muted">Made-up households, already filled in. Pick one to look around before entering your own numbers.</p>
            <ul className="example-list" role="radiogroup" aria-label="Example households">
              {LANDING_EXAMPLES.map((x) => (
                <li key={x.id}>
                  <button type="button" role="radio" aria-checked={exampleId === x.id} className="example-option" data-example={x.id} onClick={() => setExampleId(x.id)}>
                    <span className="dot" aria-hidden="true" />
                    <span className="text">
                      <strong>{x.title}</strong>
                      <span className="muted">{x.summary}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <div className="panel-actions">
              <button type="button" className="btn" data-action="try-example" disabled={busy} onClick={() => void run(() => session.tryWithoutSaving(examplePlan(exampleId)))}>
                Try this example
              </button>
              {!hasStored && (
                <button
                  type="button"
                  className="btn secondary"
                  data-action="new-example"
                  onClick={() => {
                    setNewFromExample(true);
                    setMode('new');
                  }}
                >
                  Save it as my plan
                </button>
              )}
            </div>
            <p className="muted small">Trying keeps nothing after you close this tab.</p>
          </div>
        </section>
      )}

      {mode === 'new' && <NewPlanForm busy={busy} hasStored={hasStored} onBack={() => setMode('menu')} onCreate={(passphrase) => void run(() => session.createNew(passphrase, newFromExample ? examplePlan(exampleId) : undefined))} />}
      {mode === 'open' && <UnlockForm busy={busy} label="Open my plan" onBack={() => setMode('menu')} onUnlock={(p) => void run(() => session.unlock(p))} />}
      {mode === 'import' && (
        <ImportForm
          busy={busy}
          hasStored={hasStored}
          onBack={() => setMode('menu')}
          onImport={(bytes, passphrase) => void run(() => session.importFile(bytes, passphrase))}
          onExportFirst={() => void run(async () => downloadBytes(await session.exportFile(), backupFileName()))}
        />
      )}

      {error && (
        <p className="banner alert" role="alert" data-testid="landing-error">
          {error}
        </p>
      )}
    </main>
  );
}

export function NewPlanForm({ busy, hasStored, onBack, onCreate }: { busy: boolean; hasStored: boolean; onBack: () => void; onCreate: (passphrase: string) => void }) {
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const strength = passphraseStrength(p1);
  const match = p1 !== '' && p1 === p2;
  return (
    <form
      className="card landing-form"
      data-testid="new-plan-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (match && strength.score >= 1) onCreate(p1);
      }}
    >
      <h2>Start a new plan</h2>
      {hasStored && <p className="banner alert">A plan is already stored in this browser. Open it and use Clear from its menu before starting another; this form will refuse to overwrite it.</p>}
      <div className="field">
        <label htmlFor="new-pass-1">Passphrase</label>
        <span className="control text">
          <input id="new-pass-1" type="password" autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} />
        </span>
        <span className="help muted" data-testid="strength-hint" data-score={strength.score}>
          {p1 === '' ? 'Pick a few unrelated words you will remember.' : strength.hint}
        </span>
      </div>
      <div className="field">
        <label htmlFor="new-pass-2">Passphrase again</label>
        <span className="control text">
          <input id="new-pass-2" type="password" autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} aria-invalid={p2 !== '' && !match} />
        </span>
        {p2 !== '' && !match && <span className="error">The two entries differ.</span>}
      </div>
      <p className="banner alert" data-testid="lost-passphrase-warning">
        {LOST_PASSPHRASE_WARNING}
      </p>
      <div className="inline">
        <button type="submit" className="btn" disabled={busy || !match || strength.score < 1} data-action="create">
          Create my plan
        </button>
        <button type="button" className="btn quiet" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

export function UnlockForm({ busy, label, onBack, onUnlock }: { busy: boolean; label: string; onBack?: () => void; onUnlock: (passphrase: string) => void }) {
  const [p, setP] = useState('');
  return (
    <form
      className="card landing-form"
      data-testid="unlock-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (p !== '') onUnlock(p);
      }}
    >
      <h2>{label}</h2>
      <div className="field">
        <label htmlFor="unlock-pass">Passphrase</label>
        <span className="control text">
          <input id="unlock-pass" type="password" autoComplete="current-password" value={p} onChange={(e) => setP(e.target.value)} autoFocus />
        </span>
      </div>
      <div className="inline">
        <button type="submit" className="btn" disabled={busy || p === ''} data-action="unlock">
          Unlock
        </button>
        {onBack && (
          <button type="button" className="btn quiet" onClick={onBack}>
            Back
          </button>
        )}
      </div>
    </form>
  );
}

export function ImportForm({ busy, hasStored, onBack, onImport, onExportFirst }: { busy: boolean; hasStored: boolean; onBack: () => void; onImport: (bytes: Uint8Array, passphrase: string) => void; onExportFirst: () => void }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [p, setP] = useState('');
  const [confirmed, setConfirmed] = useState(!hasStored);
  return (
    <form
      className="card landing-form"
      data-testid="import-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (bytes && p !== '' && confirmed) onImport(bytes, p);
      }}
    >
      <h2>Import a backup file</h2>
      <div className="field">
        <label htmlFor="import-file">Backup file</label>
        <input
          id="import-file"
          type="file"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            setBytes(f ? new Uint8Array(await f.arrayBuffer()) : null);
          }}
        />
      </div>
      <div className="field">
        <label htmlFor="import-pass">Its passphrase</label>
        <span className="control text">
          <input id="import-pass" type="password" value={p} onChange={(e) => setP(e.target.value)} />
        </span>
      </div>
      {hasStored && (
        <div className="banner alert" data-testid="import-confirm">
          <span>Importing replaces the plan stored in this browser. Export it first if you want to keep it.</span>
          <button type="button" className="btn small secondary" onClick={onExportFirst} data-action="export-first">
            Export the stored plan first
          </button>
          <label className="check">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-action="confirm-import" />
            <span>I understand the stored plan will be replaced</span>
          </label>
        </div>
      )}
      <div className="inline">
        <button type="submit" className="btn" disabled={busy || !bytes || p === '' || !confirmed} data-action="import-submit">
          Import
        </button>
        <button type="button" className="btn quiet" onClick={onBack}>
          Back
        </button>
      </div>
    </form>
  );
}

export function backupFileName(now = new Date()): string {
  return `retirement-plan-${now.toISOString().slice(0, 10)}.planner`;
}

export function downloadBytes(bytes: Uint8Array, name: string): void {
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
