// Shown after the auto-lock (Decision 23): the key and plaintext are gone; the passphrase opens the plan again.
import { useState } from 'react';
import { useSession } from './context.js';
import { describeStorageError, UnlockForm } from './Landing.js';
import { AUTO_LOCK_HOURS } from './session.js';

export function LockScreen() {
  const session = useSession();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <main className="landing" data-testid="lock-screen">
      <h1>Locked</h1>
      <p className="muted">The plan was locked after {AUTO_LOCK_HOURS} hours without activity. The data stays encrypted in this browser; enter the passphrase to continue.</p>
      <UnlockForm
        busy={busy}
        label="Unlock"
        onUnlock={async (p) => {
          setBusy(true);
          setError(null);
          try {
            await session.unlock(p);
          } catch (e) {
            setError(describeStorageError(e));
          } finally {
            setBusy(false);
          }
        }}
      />
      {error && (
        <p className="banner alert" role="alert" data-testid="lock-error">
          {error}
        </p>
      )}
      <button type="button" className="btn quiet" onClick={() => void session.toLanding()}>
        Back to the start page
      </button>
    </main>
  );
}
