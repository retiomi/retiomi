// Dotted paths into a plan: "accounts[2].balance", "household.people[0].birth.year", "decisions[3]".
// Every fact-card change is one path with an old and a new value, so one reader and one writer live here.

export type PathToken = string | number;

const TOKEN = /[^.[\]]+/g;

export function parsePath(path: string): PathToken[] {
  if (path === '') return [];
  const tokens = path.match(TOKEN);
  if (!tokens) throw new Error(`paths: cannot parse "${path}"`);
  return tokens.map((t) => (/^\d+$/.test(t) ? Number(t) : t));
}

export function formatPath(tokens: readonly PathToken[]): string {
  let out = '';
  for (const t of tokens) {
    if (typeof t === 'number') out += `[${t}]`;
    else out += out === '' ? t : `.${t}`;
  }
  return out;
}

export function getAtPath(root: unknown, path: string): unknown {
  let node: unknown = root;
  for (const token of parsePath(path)) {
    if (node === null || node === undefined) return undefined;
    if (typeof node !== 'object') return undefined;
    node = (node as Record<string | number, unknown>)[token];
  }
  return node;
}

/**
 * Returns a copy of `root` with `value` written at `path`. Containers along the way are copied, never mutated;
 * missing containers are created (an array when the next token is a number). `undefined` removes the slot:
 * an array index is spliced out, an object key is deleted.
 */
export function setAtPath<T>(root: T, path: string, value: unknown): T {
  const tokens = parsePath(path);
  if (tokens.length === 0) return value as T;
  return write(root, tokens, 0, value) as T;
}

function write(node: unknown, tokens: readonly PathToken[], index: number, value: unknown): unknown {
  const token = tokens[index]!;
  const last = index === tokens.length - 1;
  if (typeof token === 'number') {
    const arr = Array.isArray(node) ? node.slice() : [];
    if (last) {
      if (value === undefined) {
        if (token < arr.length) arr.splice(token, 1);
        return arr;
      }
      if (token > arr.length) throw new Error(`paths: index ${token} is past the end of a list of ${arr.length}`);
      arr[token] = value;
      return arr;
    }
    if (token > arr.length) throw new Error(`paths: index ${token} is past the end of a list of ${arr.length}`);
    arr[token] = write(arr[token], tokens, index + 1, value);
    return arr;
  }
  const obj: Record<string, unknown> = node !== null && typeof node === 'object' && !Array.isArray(node) ? { ...(node as Record<string, unknown>) } : {};
  if (last) {
    if (value === undefined) delete obj[token];
    else obj[token] = value;
    return obj;
  }
  const next = obj[token];
  obj[token] = write(next, tokens, index + 1, value);
  return obj;
}

/** Every leaf path of a plain JSON value, in document order. Arrays use [i]; empty containers are leaves too. */
export function leafPaths(root: unknown, prefix: PathToken[] = []): string[] {
  if (root === null || typeof root !== 'object') return [formatPath(prefix)];
  if (Array.isArray(root)) {
    if (root.length === 0) return [formatPath(prefix)];
    return root.flatMap((v, i) => leafPaths(v, [...prefix, i]));
  }
  const entries = Object.entries(root as Record<string, unknown>);
  if (entries.length === 0) return [formatPath(prefix)];
  return entries.flatMap(([k, v]) => leafPaths(v, [...prefix, k]));
}

/** "accounts[2].taxable.costBasis" -> "accounts[].taxable.costBasis": the shape of a path without its indices. */
export function shapeOfPath(path: string): string {
  return formatPath(parsePath(path).map((t) => (typeof t === 'number' ? '[]' : t))).replace(/\.\[\]/g, '[]').replace(/\[\[\]\]/g, '[]');
}
