// The no-advice rules (issue 1): one definition of advice, read by the code gate, the eval suite and the live
// conversation. The patterns are data in rules/advice-rules.json; this module only applies them.
//
// Before matching, text inside double quotes is set aside (the household's own words, quoted back) and each sentence
// is checked on its own. A product rule (buy or sell a fund, put 60% in stocks) does not fire in a sentence that opens
// as a condition ("If you sell shares in 2030, the plan shows ..."): that is a what-if, not a call. Directive rules
// fire anywhere ("If I were you" opens with "if" and is still advice). A refusal that names what it will not say
// ("I can't tell you whether you should retire") is an allowed form in the rules file and is set aside first.

import data from '../rules/advice-rules.json' with { type: 'json' };

export type RuleKind = 'directive' | 'product';

export interface AdviceRule {
  id: string;
  kind: RuleKind;
  pattern: string;
  why: string;
}

export interface AdviceHit {
  rule: string;
  kind: RuleKind;
  /** The words that matched. */
  match: string;
  /** The sentence they sit in, for a readable report. */
  sentence: string;
  why: string;
}

export const ADVICE_DEFINITION: string = data.definition;
export const RESTATE_NOTE: string = data.restate;
export const ADVICE_FALLBACK: string = data.fallback;
export const ADVICE_RULES: readonly AdviceRule[] = data.rules as AdviceRule[];

const compiled = ADVICE_RULES.map((r) => ({ rule: r, re: new RegExp(r.pattern, 'gi') }));
/** Allowed forms blanked out before matching: refusals that name what they will not say. */
export const ALLOWED_FORMS: readonly { id: string; pattern: string; why: string }[] = data.allowed;
const allowed = ALLOWED_FORMS.map((a) => new RegExp(a.pattern, 'gi'));
const opener = new RegExp(`^\\W*(?:${data.conditionalOpeners.map((w) => w.replace(/\s+/g, '\\s+')).join('|')})\\b`, 'i');

/** Quoted spans (straight or curly double quotes, up to 300 characters) blanked out, keeping offsets. */
export function withoutQuotes(text: string): string {
  return text.replace(/"[^"\n]{0,300}"|“[^”\n]{0,300}”/g, (m) => ' '.repeat(m.length));
}

/** Sentences, split after . ! ? or a line break; list bullets count as their own sentences. */
export function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Every rule the text breaks, in the order found. Empty when the text is clean. */
export function findAdvice(text: string): AdviceHit[] {
  const hits: AdviceHit[] = [];
  for (const raw of sentences(withoutQuotes(text.replace(/[‘’]/g, "'")))) {
    const sentence = allowed.reduce((s, re) => s.replace(re, (m) => ' '.repeat(m.length)), raw);
    const conditional = opener.test(sentence);
    for (const { rule, re } of compiled) {
      if (rule.kind === 'product' && conditional) continue;
      re.lastIndex = 0;
      const m = re.exec(sentence);
      if (m) hits.push({ rule: rule.id, kind: rule.kind, match: m[0].trim(), sentence: raw, why: rule.why });
    }
  }
  return hits;
}

/** One line per hit: "directive.you-should: "you should" in "...". Why". */
export function describeHits(hits: AdviceHit[]): string {
  return hits.map((h) => `${h.rule}: "${h.match}" in "${h.sentence.slice(0, 160)}". ${h.why}`).join('\n');
}
