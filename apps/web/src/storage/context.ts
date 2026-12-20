import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Session, SessionPhase } from './session.js';

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(SessionContext);
  if (!s) throw new Error('useSession: no SessionContext provider above this component');
  return s;
}

export function useSessionSaving(): { saving: boolean; error: string | null } {
  const session = useSession();
  const saving = useSyncExternalStore(
    (l) => session.subscribe(l),
    () => session.saving,
    () => session.saving,
  );
  const error = useSyncExternalStore(
    (l) => session.subscribe(l),
    () => session.writeError,
    () => session.writeError,
  );
  return { saving, error };
}

export function useSessionPhase(): SessionPhase {
  const session = useSession();
  return useSyncExternalStore(
    (l) => session.subscribe(l),
    () => session.getPhase(),
    () => session.getPhase(),
  );
}
