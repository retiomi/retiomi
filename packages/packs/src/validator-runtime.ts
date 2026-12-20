// Runtime the generated validators (generated/validators.js) import instead of ajv itself. The standalone code ajv
// emits reaches for two things at run time: the format checkers the schemas name ("date", "uri") and a code-point
// string length for minLength/maxLength. Both are plain functions, so the browser never loads the ajv compiler and
// nothing is compiled under the proxy's content security policy (script-src 'self', no 'unsafe-eval').
import { fullFormats } from 'ajv-formats/dist/formats.js';

/** The ajv-formats "full" checkers for the formats the pack schemas use; the generated code calls `.validate(str)`. */
export const formats = {
  date: fullFormats.date,
  uri: fullFormats.uri,
} as const;

/** String length in code points (a surrogate pair counts once), the measure JSON Schema uses for minLength/maxLength. */
export function ucs2length(str: string): number {
  let length = 0;
  for (const _ of str) length++;
  return length;
}
