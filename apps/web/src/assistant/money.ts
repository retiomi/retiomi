// The dual-dollar helper (criterion 22a, Decision 37). The model never types a figure: the format.money tool hands
// it a token, the token goes into the reply verbatim, and the panel expands it into both figures with today's
// dollars first. A token the model mangles renders as its raw text, visibly, rather than as a single figure.

import { formatMoney } from '../format/money.js';

export const MONEY_TOKEN = /\{\{money:(-?[\d.]+),(-?[\d.]+),(\d{4})\}\}/g;

export function moneyToken(today: number, future: number, futureYear: number): string {
  return `{{money:${Math.round(today)},${Math.round(future)},${futureYear}}}`;
}

export function renderMoney(today: number, future: number, futureYear: number): string {
  return `about ${formatMoney(today, { compact: true })} in today's dollars (${formatMoney(future, { compact: true })} in ${futureYear} dollars)`;
}

export type RenderedSegment = { kind: 'text'; text: string } | { kind: 'money'; today: number; future: number; futureYear: number; text: string };

/** "about" as the last word before a token, with the spaces after it. */
const ABOUT_BEFORE = /(?<![\p{L}\p{N}])(about)\s*$/iu;

/** Splits reply text into plain runs and money tokens, so the panel can mark the figures up. */
export function splitMoneyTokens(text: string): RenderedSegment[] {
  const out: RenderedSegment[] = [];
  let last = 0;
  for (const m of text.matchAll(MONEY_TOKEN)) {
    const index = m.index ?? 0;
    let before = text.slice(last, index);
    // the rendered figure already starts "about" (issue 203): an "about" written right before the token is dropped,
    // keeping its capital when it opened the sentence
    const about = ABOUT_BEFORE.exec(before);
    if (about) before = before.slice(0, about.index);
    if (before !== '') out.push({ kind: 'text', text: before });
    const today = Number(m[1]);
    const future = Number(m[2]);
    const futureYear = Number(m[3]);
    const rendered = renderMoney(today, future, futureYear);
    out.push({ kind: 'money', today, future, futureYear, text: about?.[1] === 'About' ? `A${rendered.slice(1)}` : rendered });
    last = index + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });
  return out;
}


// A dollar sign followed by a digit, with an optional size word or letter: "$55M", "$3,200", "$1.5 million", "$40k".
const TYPED_MONEY = /\$\s?\d(?:[\d,]*\d)?(?:\.\d+)?(?:\s?(?:thousand|million|billion)\b|[kKmMbB]\b)?/g;

/**
 * The dollar figures a reply types in its own words, outside money tokens (issue 194). The prompt forbids them: every
 * amount reaches the page as a token, which renders both figures. Percentages, years, ages and counts carry no "$".
 */
export function findTypedMoney(text: string): string[] {
  return [...text.replace(MONEY_TOKEN, ' ').matchAll(TYPED_MONEY)].map((m) => m[0].trim());
}

/** The sentences of a reply that type a dollar figure outside a token, each as written, for the restate note to quote. */
export function sentencesWithTypedMoney(text: string): string[] {
  return text
    .split(/\n+|(?<=[.!?])\s+(?=\S)/)
    .map((s) => s.trim())
    .filter((s) => s !== '' && findTypedMoney(s).length > 0);
}
