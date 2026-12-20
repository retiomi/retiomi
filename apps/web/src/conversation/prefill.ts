// Other panels hand the conversation a sentence to start from ("We spend about $… a month on groceries."): the
// composer takes it, focuses, and selects the first "…" so the household types the number. Nothing is sent.

type Listener = (text: string) => void;
const listeners = new Set<Listener>();

export function prefillComposer(text: string): void {
  for (const l of listeners) l(text);
}

export function onPrefill(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
