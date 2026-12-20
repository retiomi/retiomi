// Random ids for new plan entities, scenarios and conversation items: `length` characters from the platform's random
// UUID where it exists, else from Math.random. Ids are labels, not secrets.

export function randomId(length: number): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, length) : Math.random().toString(36).slice(2, 2 + length);
}
