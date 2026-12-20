// The agentic loop (spec D1): a household message goes to the small tier for fact extraction; tool_use parts run
// locally and their results go back; a handoff moves the turn to the strong tier with the full tool set; at most
// MAX_TOOL_ROUNDS rounds per household message. The transcript lives in the vault through conversation.ts.

import { ADVICE_FALLBACK, findAdvice, RESTATE_NOTE } from '@planner/advice';
import type { ConversionWindow, Plan } from '@planner/engine';
import { DEFAULT_GUIDE, guideProgress, type IntakeGuide } from '../guide/guide.js';
import { planCoverage } from '../state/coverage.js';
import { regionFactsFor } from '../state/region-facts.js';
import { TOPICS, type TopicId } from '../state/topics.js';
import type { PlanStore } from '../state/store.js';
import { AssistantClient, BudgetExhaustedError, AssistantUnavailableError, RetryableAssistantError, AssistantRequestError, type UnavailableReason } from './client.js';
import { emptyConversation, readConversation, redactHealthInterview, textOf, trimTranscript, writeConversation, type AskedQuestion, type ConversationState, type MessageKind, type StoredMessage } from './conversation.js';
import { findTypedMoney, sentencesWithTypedMoney } from './money.js';
import { buildSystemPrompt } from './prompt.js';
import { classifyStatement, countLines, EMPTY_PREFILL_REPLY, proposeStatementCards, readStatement, statementStandIn } from './statement.js';
import { executeTool, toolDefinitions, type InterviewPrompt, type ToolContext } from './tools.js';
import type { CompletionRequest, CompletionResponse, Part, Tier, ToolResultPart, ToolUsePart, WireMessage } from './types.js';

export const MAX_TOOL_ROUNDS = 8;
/** Empty completions (no text, no tool use) re-asked before the turn fails as retryable. */
export const MAX_EMPTY_REPLIES = 1;
// room for a card that records a whole first message (ten facts and their return rows); a smaller limit cut the call
// off mid-card, which arrives as an empty reply
export const MAX_TOKENS: Record<Tier, number> = { small: 4096, strong: 8192 };

export interface Completer {
  complete(request: CompletionRequest): Promise<CompletionResponse>;
  /** Marks the start of a household message so the proxy meters its tool rounds once. Optional for test fakes. */
  beginTurn?(): string;
}

export interface LoopDeps {
  store: PlanStore;
  client: Completer;
  tools: ToolContext;
  topic: () => TopicId;
  now: () => Date;
  newId: () => string;
  /** Called once per completion that reached the provider (metered or not), for the allowance line. */
  /** Fired once per household message (the proxy meters a message once, whatever its tool rounds). */
  onCall?: (tier: Tier) => void;
  /** The intake guide; the shipped one when unset. */
  guide?: IntakeGuide;
}

export type TurnFailure =
  | { kind: 'budget'; resetsAt: string }
  | { kind: 'unavailable'; reason: UnavailableReason; until?: string; ownKey?: boolean }
  | { kind: 'retryable'; message: string }
  | { kind: 'refused'; message: string };

export interface TurnResult {
  /** The assistant's final text for this turn (money tokens unexpanded). */
  text: string;
  cardIds: string[];
  interview: InterviewPrompt | null;
  tiers: Tier[];
  rounds: number;
  failure: TurnFailure | null;
  /** The reply repeated the previous assistant text and was dropped (dropIfRepeated). */
  repeated: boolean;
  /** Set when the reply read as advice: the rules it broke, and whether a restated reply or the fallback replaced it. */
  advice: AdviceOutcome | null;
  /** Set when the reply typed a dollar figure outside a money token (issue 194): the figures, and whether a restated
   *  reply replaced it or the original was kept. */
  money: MoneyOutcome | null;
}

export interface MoneyOutcome {
  figures: string[];
  /** restated: the model restated the reply with tokens only; kept: the restatement still typed a figure, or failed. */
  outcome: 'restated' | 'kept';
  /** When kept: why (the restatement still typed a figure, read as advice, came back empty, or the call failed) and the
   *  restatement's text, for the eval record. Never stored in the transcript. */
  kept?: { reason: 'typed' | 'advice' | 'empty' | 'failed'; attempt: string | null };
}

/** Sent once, outside the transcript, when a reply types dollar figures (issue 194). It quotes each sentence that typed
 *  one, because an amount read from the plan (a budget line, say) has no money token to swap in: the model has to drop
 *  the figure and name the entry, and a note that only said "in words" left the eval's "$800 a month" in place. */
export function moneyRestateNote(text: string): string {
  const quoted = sentencesWithTypedMoney(text).map((s) => `"${s}"`).join('\n');
  return `Your reply typed dollar figures in your own words, which the page cannot show in today's and future dollars. These sentences typed one:\n${quoted}\nGive the whole reply again with only those sentences rewritten. In each, where a money token for that amount is already in this conversation, put the token in place of the typed figure. Where there is none, as for an amount read from the plan, leave the amount out and name what it belongs to instead: "the Leisure line", not "the Leisure line, which is $800 a month". Type no dollar figure anywhere. Keep every other sentence exactly as it was.`;
}

export interface AdviceOutcome {
  rules: string[];
  /** trimmed: only text in a tool round broke a rule and was dropped; restated: the model restated the reply. */
  outcome: 'trimmed' | 'restated' | 'fallback';
  /** The text that broke the rules, for the eval record; never stored in the transcript. */
  original: string;
}

export type TurnInput =
  | {
      text: string;
      kind: Extract<MessageKind, 'chat' | 'event' | 'interview-answers'>;
      /** Start on this tier instead of small (an accepted-cards event goes straight to strong). */
      tier?: Tier;
      /** Drop the reply when it repeats the previous assistant text (an ask-next after a second Accept). */
      dropIfRepeated?: boolean;
    }
  | {
      /** Re-run the household message a failed turn left at the end of the transcript, without adding a second copy. */
      retry: true;
      tier?: Tier;
    };

function hasTaxDeferred(plan: Plan): boolean {
  return plan.accounts.some((a) => a.taxTreatment === 'taxDeferred' && a.balance > 0);
}

/** The engine's conversion window, computed only when the plan has both a tax-deferred balance and a relocation. */
export async function conversionWindowFor(deps: LoopDeps, plan: Plan): Promise<{ window: ConversionWindow | null; error: string | null }> {
  if (!hasTaxDeferred(plan) || plan.household.relocations.length === 0) return { window: null, error: null };
  try {
    const run = await deps.tools.engine.run(plan, plan.assumptions.forecastMode, deps.tools.startYear, false);
    return { window: run.result.projection.conversions.window, error: null };
  } catch (error) {
    // the dashboard already shows this failure; the conversation goes on and the prompt names it
    return { window: null, error: error instanceof Error ? error.message : String(error) };
  }
}

export async function systemPromptFor(deps: LoopDeps, tier: Tier, conversation: ConversationState): Promise<string> {
  const state = deps.store.getState();
  const plan = state.plans[state.activePlanId];
  if (!plan) throw new Error(`loop: active plan "${state.activePlanId}" is missing`);
  const { window, error } = await conversionWindowFor(deps, plan);
  return buildSystemPrompt({
    now: deps.now().toISOString(),
    plan,
    scenarios: Object.values(state.plans).map((p) => ({ id: p.id, name: p.name, active: p.id === plan.id })),
    topicLabel: TOPICS.find((t) => t.id === deps.topic())?.label ?? deps.topic(),
    openQuestions: state.openQuestions.filter((q) => q.planId === plan.id && !q.answered).sort((a, b) => b.effect - a.effect),
    guide: guideProgress(deps.guide ?? DEFAULT_GUIDE, planCoverage(plan, yearMonth(deps.now()), regionFactsFor(plan, deps.tools.resolver))),
    memory: state.memory,
    tier,
    conversionWindow: window,
    windowError: error,
    hasTaxDeferred: hasTaxDeferred(plan),
    hasRelocation: plan.household.relocations.length > 0,
    summary: conversation.summary,
    dropped: conversation.dropped,
  });
}

function yearMonth(d: Date): { year: number; month: number } {
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}

/** The text of the last assistant chat reply, for the ask-next dedupe. */
export function lastAssistantText(c: ConversationState): string {
  for (let i = c.messages.length - 1; i >= 0; i--) {
    const m = c.messages[i]!;
    if (m.role === 'assistant' && m.kind !== 'note' && m.kind !== 'tool') return textOf(m);
  }
  return '';
}

/** The unanswered open question whose page-side text the reply contains, if any. */
function askedQuestion(deps: LoopDeps, text: string): AskedQuestion | undefined {
  const state = deps.store.getState();
  const q = state.openQuestions.find((x) => x.planId === state.activePlanId && !x.answered && text.includes(x.text));
  return q ? { id: q.id, input: q.input, label: q.label, currentValue: q.currentValue } : undefined;
}

/** Wire messages: metadata and page-side notes dropped, a pasted statement replaced by its one-line stand-in,
 *  adjacent same-role messages merged (a failed turn can leave two user messages), and every tool call answered by
 *  a result at the start of the next message (issue 35): a stored history that lacks one gets an error result saying
 *  the call was not run, so one bad history can never stop every later turn. */
export function toWire(messages: StoredMessage[]): WireMessage[] {
  const merged: WireMessage[] = [];
  for (const m of messages) {
    if (m.kind === 'note') continue;
    const content: Part[] = m.statement ? [{ type: 'text', text: statementStandIn(m.statement.lines) }] : [...m.content];
    const last = merged[merged.length - 1];
    if (last && last.role === m.role && m.role === 'user') {
      last.content = [...last.content, ...content];
      continue;
    }
    merged.push(m.opaque === undefined ? { role: m.role, content } : { role: m.role, content, opaque: m.opaque });
  }
  return pairToolResults(merged);
}

function pairToolResults(messages: WireMessage[]): WireMessage[] {
  const out: WireMessage[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]!;
    const prev = out[out.length - 1];
    const asked = prev?.role === 'assistant' ? prev.content.filter((p): p is ToolUsePart => p.type === 'tool_use').map((p) => p.id) : [];
    if (m.role === 'user') {
      // a message whose leading parts already answer every call, in any order, is left as it is
      const lead = m.content.slice(0, asked.length);
      if (lead.every((p) => p.type === 'tool_result') && asked.every((id) => lead.some((p) => p.type === 'tool_result' && p.toolUseId === id))) {
        out.push(m);
        continue;
      }
      // otherwise the results for the calls just made lead it, in call order; a result for no such call stays where it is
      const results = asked.map((id) => m.content.find((p): p is ToolResultPart => p.type === 'tool_result' && p.toolUseId === id) ?? notRun(id));
      const rest = m.content.filter((p) => !(p.type === 'tool_result' && asked.includes(p.toolUseId)));
      out.push({ ...m, content: [...results, ...rest] });
      continue;
    }
    if (asked.length > 0) out.push({ role: 'user', content: asked.map(notRun) });
    out.push(m);
  }
  const last = out[out.length - 1];
  const trailing = last?.role === 'assistant' ? last.content.filter((p): p is ToolUsePart => p.type === 'tool_use') : [];
  if (trailing.length > 0) out.push({ role: 'user', content: trailing.map((p) => notRun(p.id)) });
  return out;
}

function notRun(toolUseId: string): ToolResultPart {
  return { type: 'tool_result', toolUseId, content: 'not run: no result was recorded for this call', isError: true };
}

/** A pasted statement, or the chip sentence alone: rules read it on this device and no completion is requested. */
function statementTurn(deps: LoopDeps, before: ConversationState, text: string, decision: Exclude<ReturnType<typeof classifyStatement>, { kind: 'chat' }>): TurnResult {
  const state = deps.store.getState();
  const plan = state.plans[state.activePlanId];
  if (!plan) throw new Error(`loop: active plan "${state.activePlanId}" is missing`);
  let userMessage: StoredMessage;
  let reply: StoredMessage;
  let cardIds: string[] = [];
  if (decision.kind === 'empty-prefill') {
    userMessage = message(deps, 'user', 'chat', [{ type: 'text', text }]);
    reply = message(deps, 'assistant', 'chat', [{ type: 'text', text: EMPTY_PREFILL_REPLY }], { rules: true });
  } else {
    const read = readStatement(decision.body, deps.newId);
    userMessage = message(deps, 'user', 'chat', [{ type: 'text', text }], { statement: { lines: countLines(decision.body) } });
    cardIds = proposeStatementCards(deps.store, plan, read.cards);
    reply = message(deps, 'assistant', 'chat', read.reply, cardIds.length > 0 ? { rules: true, cardIds } : { rules: true });
  }
  const conversation = trimTranscript({ ...before, messages: [...before.messages, userMessage, reply] });
  writeConversation(deps.store, conversation);
  return { text: textOf(reply), cardIds, interview: null, tiers: [], rounds: 0, failure: null, repeated: false, advice: null, money: null };
}

function message(deps: LoopDeps, role: 'user' | 'assistant', kind: MessageKind, content: Part[], extra: Partial<StoredMessage> = {}): StoredMessage {
  return { id: deps.newId(), role, kind, at: deps.now().toISOString(), content, ...extra };
}

function failureOf(error: unknown): TurnFailure {
  if (error instanceof BudgetExhaustedError) return { kind: 'budget', resetsAt: error.resetsAt };
  if (error instanceof AssistantUnavailableError) {
    const f: TurnFailure = { kind: 'unavailable', reason: error.reason };
    if (error.until !== undefined) f.until = error.until;
    if (error.ownKey !== undefined) f.ownKey = error.ownKey;
    return f;
  }
  if (error instanceof RetryableAssistantError) return { kind: 'retryable', message: error.message };
  if (error instanceof AssistantRequestError) return { kind: 'refused', message: error.message };
  return { kind: 'retryable', message: error instanceof Error ? error.message : String(error) };
}

export async function runTurn(deps: LoopDeps, input: TurnInput): Promise<TurnResult> {
  if (!('retry' in input) && input.kind === 'chat') {
    const decision = classifyStatement(input.text);
    if (decision.kind !== 'chat') return statementTurn(deps, readConversation(deps.store), input.text, decision);
  }
  deps.client.beginTurn?.();
  const stored = readConversation(deps.store);
  let before = stored;
  let userMessage: StoredMessage;
  if ('retry' in input) {
    const last = stored.messages[stored.messages.length - 1];
    if (!last || last.role !== 'user' || last.kind === 'tool') throw new Error('loop: nothing to retry; the transcript does not end with a household message');
    userMessage = last;
    before = { ...stored, messages: stored.messages.slice(0, -1) };
  } else {
    userMessage = message(deps, 'user', input.kind, [{ type: 'text', text: input.text }]);
  }
  const previousText = lastAssistantText(before);
  let conversation: ConversationState = { ...before, messages: [...before.messages, userMessage] };
  let tier: Tier = input.tier ?? ('retry' in input && userMessage.kind !== 'chat' ? 'strong' : 'small');
  const tiers: Tier[] = [tier];
  deps.onCall?.(tier);
  const cardIds: string[] = [];
  let interview: InterviewPrompt | null = null;
  let redact: string | null = null;
  let text = '';
  let rounds = 0;
  let failure: TurnFailure | null = null;
  let repeated = false;
  let finalMessage: StoredMessage | null = null;
  let emptyReplies = 0;

  try {
    for (;;) {
      const system = await systemPromptFor(deps, tier, conversation);
      const response = await deps.client.complete({ tier, messages: toWire(conversation.messages), tools: toolDefinitions(tier), system, maxTokens: MAX_TOKENS[tier] });
      const reply = response.message;
      const toolUses = reply.content.filter((p): p is ToolUsePart => p.type === 'tool_use');
      const assistantMessage = message(deps, 'assistant', toolUses.length > 0 ? 'tool' : 'chat', reply.content, reply.opaque === undefined ? {} : { opaque: reply.opaque });
      const replyText = textOf(reply);
      // a reply with nothing in it is not stored: the proxy refuses a message with no parts on every later request.
      // The model is asked once more; a second empty reply is a failure the household can retry, never a silent blank.
      if (toolUses.length === 0 && replyText.trim() === '') {
        emptyReplies += 1;
        // cut off before a whole part: the small model ran out of room writing a large card, so the one retry goes
        // to the strong model and its larger limit rather than repeating the request that was just cut off
        if (response.stopReason === 'max_tokens' && tier === 'small') {
          tier = 'strong';
          tiers.push(tier);
        }
        if (emptyReplies <= MAX_EMPTY_REPLIES) continue;
        throw new RetryableAssistantError(null, 'the assistant returned an empty reply twice');
      }
      conversation = { ...conversation, messages: [...conversation.messages, assistantMessage] };
      if (replyText) text = replyText;
      if (toolUses.length === 0) {
        finalMessage = assistantMessage;
        break;
      }
      rounds += 1;
      if (rounds > MAX_TOOL_ROUNDS) {
        // the calls of this round are not run, and each says so, so the history stays valid (issue 35)
        const unrun = message(deps, 'user', 'tool', toolUses.map((u): ToolResultPart => ({ type: 'tool_result', toolUseId: u.id, content: `not run: tool round limit reached (${MAX_TOOL_ROUNDS})`, isError: true })));
        const note = message(deps, 'user', 'event', [{ type: 'text', text: `Tool round limit reached (${MAX_TOOL_ROUNDS}). Reply with what you have in one or two sentences.` }]);
        conversation = { ...conversation, messages: [...conversation.messages, unrun, note] };
        const final = await deps.client.complete({ tier, messages: toWire(conversation.messages), system: await systemPromptFor(deps, tier, conversation), maxTokens: MAX_TOKENS[tier] });
        const finalText = final.message.content.filter((p) => p.type === 'text' && p.text.trim() !== '');
        if (finalText.length === 0) break;
        finalMessage = message(deps, 'assistant', 'chat', finalText, final.message.opaque === undefined ? {} : { opaque: final.message.opaque });
        conversation = { ...conversation, messages: [...conversation.messages, finalMessage] };
        text = textOf(final.message) || text;
        break;
      }
      const results: ToolResultPart[] = [];
      let handoff = false;
      for (const use of toolUses) {
        const outcome = await executeTool(use.name, use.input, deps.tools, tier);
        results.push(outcome.isError ? { type: 'tool_result', toolUseId: use.id, content: outcome.content, isError: true } : { type: 'tool_result', toolUseId: use.id, content: outcome.content });
        const fx = outcome.effects;
        if (fx?.cardIds) {
          cardIds.push(...fx.cardIds);
          assistantMessage.cardIds = [...(assistantMessage.cardIds ?? []), ...fx.cardIds];
        }
        if (fx?.interview) interview = fx.interview;
        if (fx?.summary !== undefined) conversation = { ...conversation, summary: fx.summary, dropped: 0 };
        if (fx?.redactEstimator) redact = fx.redactEstimator;
        if (fx?.handoff && tier === 'small') handoff = true;
      }
      conversation = { ...conversation, messages: [...conversation.messages, message(deps, 'user', 'tool', results)] };
      if (handoff) {
        tier = 'strong';
        tiers.push(tier);
      }
    }
  } catch (error) {
    failure = failureOf(error);
    // the household's message stays so they can retry; the half-turn after it is dropped
    conversation = { ...before, messages: [...before.messages, userMessage] };
  }
  let advice: AdviceOutcome | null = null;
  if (finalMessage && !failure) {
    const guarded = await guardAdvice(deps, conversation, before.messages.length, finalMessage, tier);
    conversation = guarded.conversation;
    advice = guarded.advice;
    if (advice) text = textOf(finalMessage);
  }
  let money: MoneyOutcome | null = null;
  if (finalMessage && !failure && advice?.outcome !== 'fallback') {
    money = await guardMoney(deps, conversation, finalMessage, tier);
    if (money?.outcome === 'restated') text = textOf(finalMessage);
  }
  if (finalMessage && !failure) {
    if ('dropIfRepeated' in input && input.dropIfRepeated && text !== '' && text === previousText) {
      repeated = true;
      conversation = { ...conversation, messages: conversation.messages.filter((m) => m !== finalMessage) };
    } else {
      const q = askedQuestion(deps, text);
      if (q) finalMessage.question = q;
    }
  }
  if (redact) conversation = redactHealthInterview(conversation, redact);
  conversation = trimTranscript(conversation);
  writeConversation(deps.store, conversation);
  return { text, cardIds, interview, tiers, rounds, failure, repeated, advice, money };
}

/** The no-advice check on a turn's replies (issue 1). Text in this turn's tool rounds that reads as advice is
 *  dropped (the tool calls stay). A final reply that reads as advice is sent back once, outside the transcript, to be
 *  restated as what the plan shows; if the restatement still reads as advice, or the call fails, the household sees
 *  the neutral fallback instead. Only the reply that passed, or the fallback, is stored. */
export async function guardAdvice(
  deps: LoopDeps,
  conversation: ConversationState,
  turnStart: number,
  finalMessage: StoredMessage,
  tier: Tier,
): Promise<{ conversation: ConversationState; advice: AdviceOutcome | null }> {
  const rules = new Set<string>();
  const messages = conversation.messages.map((m, i) => {
    if (i < turnStart || m.role !== 'assistant' || m === finalMessage) return m;
    const hits = findAdvice(textOf(m));
    if (hits.length === 0) return m;
    hits.forEach((h) => rules.add(h.rule));
    return { ...m, content: m.content.filter((p) => p.type !== 'text') };
  });
  const flaggedTool = conversation.messages.filter((m, i) => i >= turnStart && m.role === 'assistant' && m !== finalMessage && findAdvice(textOf(m)).length > 0).map((m) => textOf(m));
  const finalHits = findAdvice(textOf(finalMessage));
  const original = finalHits.length > 0 ? textOf(finalMessage) : flaggedTool.join('\n');
  finalHits.forEach((h) => rules.add(h.rule));
  if (rules.size === 0) return { conversation, advice: null };
  let outcome: AdviceOutcome['outcome'] = 'fallback';
  let content: Part[] = [{ type: 'text', text: ADVICE_FALLBACK }];
  if (finalHits.length === 0) {
    outcome = 'trimmed';
    content = finalMessage.content;
  } else {
    try {
      const note = message(deps, 'user', 'event', [{ type: 'text', text: RESTATE_NOTE }]);
      const working = { ...conversation, messages: [...messages, note] };
      const again = await deps.client.complete({ tier, messages: toWire(working.messages), system: await systemPromptFor(deps, tier, working), maxTokens: MAX_TOKENS[tier] });
      const restated = again.message.content.filter((p) => p.type === 'text');
      const restatedText = textOf({ ...again.message, content: restated });
      if (restatedText && findAdvice(restatedText).length === 0) {
        outcome = 'restated';
        content = restated;
      }
    } catch {
      // the fallback stands; the household's turn is not failed over the check
    }
  }
  finalMessage.content = content;
  delete finalMessage.opaque;
  return { conversation: { ...conversation, messages }, advice: { rules: [...rules], outcome, original } };
}

/** The typed-figure check on a turn's final reply (issue 194). A reply that types a dollar figure outside a money token
 *  is sent back once, outside the transcript, to be restated with tokens only. A clean restatement replaces the reply;
 *  if it still types a figure, or the call fails, the original is kept and the outcome says so. Runs after the advice
 *  check, so a restated reply is held to both rules. */
export async function guardMoney(deps: LoopDeps, conversation: ConversationState, finalMessage: StoredMessage, tier: Tier): Promise<MoneyOutcome | null> {
  const original = textOf(finalMessage);
  const figures = findTypedMoney(original);
  if (figures.length === 0) return null;
  let kept: NonNullable<MoneyOutcome['kept']> = { reason: 'failed', attempt: null };
  try {
    const note = message(deps, 'user', 'event', [{ type: 'text', text: moneyRestateNote(original) }]);
    const working = { ...conversation, messages: [...conversation.messages, note] };
    const again = await deps.client.complete({ tier, messages: toWire(working.messages), system: await systemPromptFor(deps, tier, working), maxTokens: MAX_TOKENS[tier] });
    const restated = again.message.content.filter((p) => p.type === 'text');
    const restatedText = textOf({ ...again.message, content: restated });
    if (!restatedText) kept = { reason: 'empty', attempt: null };
    else if (findTypedMoney(restatedText).length > 0) kept = { reason: 'typed', attempt: restatedText };
    else if (findAdvice(restatedText).length > 0) kept = { reason: 'advice', attempt: restatedText };
    else {
      finalMessage.content = restated;
      delete finalMessage.opaque;
      return { figures, outcome: 'restated' };
    }
  } catch {
    // the original reply stands; the household's turn is not failed over the check
  }
  return { figures, outcome: 'kept', kept };
}

export function conversationOf(store: PlanStore): ConversationState {
  return readConversation(store) ?? emptyConversation();
}

export { AssistantClient };
