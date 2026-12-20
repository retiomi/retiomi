// A deep copy of plain plan data (JSON-shaped: no functions, dates or undefined-valued keys to keep).

export function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
