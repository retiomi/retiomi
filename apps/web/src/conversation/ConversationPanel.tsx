// The middle panel (D6, D7): a chat layout. A slim header (title, topic pill, Settings), a message list that fills
// the height and follows the newest message, and a footer that never scrolls away: the banners, the tray of cards
// waiting for an answer, and the composer. The assistant only ever proposes; Accept here is the one write path
// (Decision 2). Accepting commits, writes one "Accepted: ..." line, and opens the entity in the preview so the
// change is visible at once.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { Decision, Plan } from '@planner/engine';
import { healthProfileFromAnswers, type Question } from '@planner/estimators';
import { useAnalytics } from '../analytics/provider.js';
import { allowanceLine, allowanceTitle, AssistantClient, callsToday, fetchAssistantConfig, formatReset, installId, recordCall, type KeyValueStorage } from '../assistant/client.js';
import { appendNote, readSettings, type Note, type StateWithAssistant, type StoredMessage } from '../assistant/conversation.js';
import { runTurn, type LoopDeps, type TurnFailure, type TurnInput } from '../assistant/loop.js';
import { splitMoneyTokens } from '../assistant/money.js';
import type { InterviewPrompt } from '../assistant/tools.js';
import { statementApi } from '../assistant/statement-files.js';
import { PROVIDER_LABELS, type AssistantConfig, type ProviderName } from '../assistant/types.js';
import { openPath } from '../forms/navigation.js';
import { showPanel } from '../layout/showPanel.js';
import { usePacks } from '../packs/context.js';
import { AssistantSettings } from '../settings/AssistantSettings.js';
import { registerAssistantSettings } from '../settings/open.js';
import { useStoreState } from '../state/hooks.js';
import { getAtPath } from '../state/paths.js';
import { cardState, type CardState, type PlanStore } from '../state/store.js';
import type { FactCard, OpenQuestion } from '../state/types.js';
import { TOPICS, type TopicId } from '../state/topics.js';
import { formatPathValue } from './cardFormat.js';
import { cardElementId, FactCardView } from './FactCardView.js';
import { GuideStrip } from './GuideStrip.js';
import { StatementUpload } from './StatementUpload.js';
import { useGuide } from '../guide/context.js';
import { guideProgress } from '../guide/guide.js';
import { planCoverage } from '../state/coverage.js';
import { regionFactsFor } from '../state/region-facts.js';
import { onPrefill } from './prefill.js';
import './conversation.css';
import { randomId } from '../state/ids.js';

export const WELCOME_MESSAGE = 'Here is how this works:';
/** The three steps of the opening message: how the app is used, before anything is asked. */
export const WELCOME_STEPS: readonly string[] = [
  'Tell me about your household in your own words, or fill in the topics on the plan side.',
  'I turn what you say into cards. Nothing in the plan changes until you accept one.',
  'The dashboard then shows whether your money lasts, and what changes the answer.',
];

/** The opening's last line: the next few guide steps that still need something, or that nothing does. */
export function stillMissingLine(titles: readonly string[]): string {
  if (titles.length === 0) return 'The plan has what the guide asks for. Ask me anything, or try a what-if.';
  const shown = titles.slice(0, 3);
  const more = titles.length > shown.length ? `, and ${titles.length - shown.length} more` : '';
  return `Still missing: ${shown.join('; ')}${more}.`;
}
export const UNAVAILABLE_MESSAGE = 'The assistant is not configured on this server. Add your own key in Settings or use the forms.';
export const CEILING_MESSAGE = 'This deployment has reached its assistant ceiling for now. The forms and the engine keep working; add your own key in Settings to continue the conversation.';
const KEEP_WORKING = 'The forms and the engine keep working; add your own key in Settings to continue the conversation.';

function returnDate(until: string | undefined): string {
  if (until === undefined) return '';
  const t = Date.parse(until);
  if (Number.isNaN(t)) return '';
  return ` It comes back on ${new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}.`;
}

/** The banner sentence for a turn the assistant cannot answer until a person acts (Decision 54). Never "try again". */
export function unavailableMessage(failure: TurnFailure | null): string {
  if (failure?.kind !== 'unavailable') return UNAVAILABLE_MESSAGE;
  switch (failure.reason) {
    case 'deployment-ceiling':
      return CEILING_MESSAGE;
    case 'provider-limit':
      return failure.ownKey
        ? `Your model provider account has reached its usage limit.${returnDate(failure.until)} Raise the limit with your provider, or remove your key in Settings to use this deployment's assistant.`
        : `This deployment's model provider account has reached its usage limit.${returnDate(failure.until)} ${KEEP_WORKING}`;
    case 'provider-key':
      return failure.ownKey ? 'Your model provider refused your key. Check the key in Settings; the forms and the engine keep working.' : `This deployment's model provider key was refused. ${KEEP_WORKING}`;
    default:
      return UNAVAILABLE_MESSAGE;
  }
}

export const COMPOSER_NOTE = 'Nothing is written until you accept a card. Not financial advice: for that, talk to a licensed professional.';

/** The first-visit suggested replies (design 5.14, 5.16): three send a message, one starts a paste in the composer. */
export const WELCOME_CHIPS: readonly { id: string; label: string; send?: string; prefill?: string; upload?: true }[] = [
  { id: 'how', label: 'How do I use this?', send: 'How do I use this? Give me the steps, then the first thing to do.' },
  { id: 'missing', label: "What's still missing?", send: "What's still missing from my plan? List it." },
  { id: 'goals', label: 'What you want retirement to be', send: 'Ask me what we want retirement to look like: when we want to stop working and what we want to do with the time.' },
  { id: 'statement', label: 'Paste a statement', prefill: 'Here is a statement; turn each line into a budget line:\n' },
  { id: 'statement-files', label: 'Add statement files', upload: true },
];

/** What an accepted note can still do this session: open the changed entity, and undo while nothing came after. */
interface AcceptedInfo {
  cardIds: string[];
  path: string | null;
}

/** Selects the first "…" in a prefilled sentence so the household types straight over it; the end otherwise. */
export function placeholderRange(text: string): [number, number] {
  const i = text.indexOf('…');
  return i >= 0 ? [i, i + 1] : [text.length, text.length];
}

export interface PanelDeps {
  fetch: typeof fetch;
  storage: KeyValueStorage | null;
  now: () => Date;
  newId: () => string;
}

export interface ConversationPanelProps {
  /** The store: propose/commit/reject, recordDecision, remember, the plan map. */
  store: PlanStore;
  /** The plan the conversation is about. */
  plan: Plan;
  /** The topic selected on the left; scopes the conversation (D7). */
  topic: TopicId;
  /** Cards awaiting Accept, for this plan. */
  pendingCards: FactCard[];
  /** The unanswered open questions, most sensitive first. The assistant asks at most one per turn. */
  openQuestions: OpenQuestion[];
  /** Pre-wired callbacks so the assistant never writes the plan directly. */
  propose: (card: Omit<FactCard, 'id' | 'status' | 'createdOn' | 'settledOn'>) => string;
  commit: (cardId: string) => void;
  reject: (cardId: string) => void;
  /** Kept for the App's wiring; the jump after Accept goes through forms/navigation's openPath. */
  openForm?: (path: string) => void;
  /** Allowance state from GET /api/config, when the proxy answers; null when running as static files. */
  assistant: { available: boolean; dailyAllowance: number | null } | null;
  /** Injected for tests: fetch, the key-value storage for the install id and call count, the clock. */
  deps?: Partial<PanelDeps>;
}

function defaultDeps(): PanelDeps {
  return {
    fetch: (...args) => globalThis.fetch(...args),
    storage: typeof localStorage !== 'undefined' ? localStorage : null,
    now: () => new Date(),
    newId: () => randomId(12),
  };
}

/**
 * The household's latest question still unanswered: the question sentences of the last household chat message holding a
 * question mark, unless a later assistant turn ran the projection (issue 72). Null when there is none.
 */
export function openHouseholdQuestion(messages: readonly StoredMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.role === 'assistant' && m.content.some((p) => p.type === 'tool_use' && (p.name === 'projection.run' || p.name === 'projection.explain'))) return null;
    if (m.role !== 'user' || m.kind !== 'chat') continue;
    const asked = textsOf(m)
      .join('\n')
      // a full stop ends a sentence only before a space or the end, so "$1.5 million?" stays whole (review round 1)
      .match(/(?:[^.?!\n]|\.(?=\S))*\?/g)
      ?.map((q) => q.trim())
      .filter((q) => q.length > 1);
    if (asked && asked.length > 0) return asked.join(' ');
  }
  return null;
}

/** The event the model sees after Accept: which cards, which paths, and what to do next. A question the household asked
 *  and nobody has answered comes first, answered from the projection (issue 72). */
export function acceptedEvent(cards: FactCard[], question: string | null = null): string {
  const list = cards.map((c) => `"${c.title}" (changed: ${c.changes.map((x) => x.path).join(', ')})`).join('; ');
  const head = `The household accepted ${cards.length === 1 ? 'the card' : `${cards.length} cards`} ${list}. Nothing is waiting for them now.`;
  if (question)
    return `${head} Earlier they asked: "${question}". Call projection.run now and answer that question in plain words from its result, naming what the plan still assumes for anything they have not given; raise the conversion window if the rules call for it; then ask the next open question.`;
  return `${head} Say in one line what changed, raise the conversion window if the rules call for it, then ask the next open question.`;
}

/** The one event a dismissal sends, and only when it leaves cards that can no longer be accepted (Decision 96). */
export function dismissedEvent(dismissed: FactCard, misfits: { card: FactCard; reason: string }[]): string {
  const lines = misfits.map((m) => `The card "${m.card.title}" waited on it and can no longer be accepted: ${m.reason}.`).join(' ');
  return `The household dismissed the card "${dismissed.title}". ${lines} Propose a corrected card in its place or ask the household; do not propose the dismissed card again.`;
}

export function ConversationPanel({ store, plan, topic, pendingCards, openQuestions, propose, commit, reject, assistant, deps: given }: ConversationPanelProps) {
  const deps = useMemo<PanelDeps>(() => ({ ...defaultDeps(), ...(given ?? {}) }), [given]);
  const { client: engine, startYear } = useAnalytics();
  const { resolver, packs } = usePacks();
  const topicLabel = TOPICS.find((t) => t.id === topic)?.label ?? topic;
  const topicRef = useRef(topic);
  topicRef.current = topic;

  const conversation = useStoreState((s) => (s as StateWithAssistant).conversation);
  const settings = useStoreState((s) => (s as StateWithAssistant).settings);
  const ownKey = settings?.providerKey && settings.provider ? { key: settings.providerKey, provider: settings.provider } : null;

  const [config, setConfig] = useState<AssistantConfig | null>(null);
  const [configLoaded, setConfigLoaded] = useState(false);
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState<TurnFailure | null>(null);
  // A turn the assistant could not answer until a person acts is lifted when the key changes: adding, fixing or
  // removing a key is that action, and the next message tells whether it worked.
  const keyIdentity = ownKey ? `${ownKey.provider}:${ownKey.key}` : '';
  const lastKeyIdentity = useRef(keyIdentity);
  useEffect(() => {
    if (lastKeyIdentity.current === keyIdentity) return;
    lastKeyIdentity.current = keyIdentity;
    setFailure((f) => (f?.kind === 'unavailable' ? null : f));
  }, [keyIdentity]);
  const [interview, setInterview] = useState<InterviewPrompt | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showUpload, setShowUpload] = useState(false);
  useEffect(() => {
    registerAssistantSettings(() => setShowSettings(true));
    return () => registerAssistantSettings(null);
  }, []);
  const [draft, setDraft] = useState('');
  const draftRef = useRef('');
  draftRef.current = draft;
  const [used, setUsed] = useState(() => callsToday(deps.storage, deps.now()));
  const bodyRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const acceptedRef = useRef(new Map<string, AcceptedInfo>());
  const [undone, setUndone] = useState<ReadonlySet<string>>(() => new Set());
  // re-render when the history moves so Undo disappears once a later change makes it unsafe
  useStoreState((s) => s.history.length);

  // other panels start a message here ("We spend about $… a month on groceries."): fill, focus, select the "…"
  useEffect(
    () =>
      onPrefill((text) => {
        setDraft(text);
        showPanel('conversation');
        requestAnimationFrame(() => {
          const el = composerRef.current;
          if (!el) return;
          el.focus();
          const [start, end] = placeholderRange(text);
          el.setSelectionRange(start, end);
        });
      }),
    [],
  );

  useEffect(() => {
    let cancelled = false;
    void fetchAssistantConfig(deps.fetch).then((c) => {
      if (cancelled) return;
      setConfig(c);
      setConfigLoaded(true);
    });
    return () => {
      cancelled = true;
    };
  }, [deps]);

  const id = useMemo(() => installId(deps.storage), [deps]);
  const client = useMemo(() => new AssistantClient({ fetch: deps.fetch, installId: id, ownKey: () => (readSettings(store).providerKey && readSettings(store).provider ? { key: readSettings(store).providerKey!, provider: readSettings(store).provider! } : null) }), [deps, id, store]);

  const statements = useMemo(() => statementApi({ fetch: deps.fetch, installId: id, ownKey: () => (readSettings(store).providerKey && readSettings(store).provider ? { key: readSettings(store).providerKey!, provider: readSettings(store).provider! } : null) }), [deps, id, store]);
  // where a PDF would go: the household's own provider and its strong model with an own key, else the deployment's
  // strong slot. A provider with no passing statement record is not offered for PDFs either way. Null means PDFs
  // are refused in the sheet.
  const pdfDestination = useMemo(() => {
    if (!config) return null;
    if (ownKey) {
      if (!config.providersPassing.includes(ownKey.provider as ProviderName)) return null;
      const strong = config.providerModels?.[ownKey.provider]?.strong;
      return strong ? { provider: ownKey.provider, model: strong } : null;
    }
    return config.models && config.assistantAvailable && config.providersPassing.includes(config.provider) ? { provider: config.provider, model: config.models.strong } : null;
  }, [config, ownKey?.provider, ownKey?.key]);

  const activeGuide = useGuide();
  const loopDeps = useMemo<LoopDeps>(
    () => ({
      store,
      client,
      guide: activeGuide,
      tools: { store, activePlanId: () => store.getState().activePlanId, engine, resolver, startYear, now: () => deps.now().toISOString(), newId: deps.newId },
      topic: () => topicRef.current,
      now: deps.now,
      newId: deps.newId,
      onCall: () => {
        if (!readSettings(store).providerKey) setUsed(recordCall(deps.storage, deps.now()));
      },
    }),
    [store, client, engine, resolver, startYear, deps, activeGuide],
  );

  const run = useCallback(
    async (input: TurnInput) => {
      setRunning(true);
      setFailure(null);
      try {
        const result = await runTurn(loopDeps, input);
        if (result.interview) setInterview(result.interview);
        setFailure(result.failure);
      } finally {
        setRunning(false);
      }
    },
    [loopDeps],
  );
  const send = useCallback((text: string, kind: 'chat' | 'event' | 'interview-answers', tier?: 'small' | 'strong', dropIfRepeated = false) => run(tier ? { text, kind, tier, dropIfRepeated } : { text, kind, dropIfRepeated }), [run]);

  const configured = assistant ? assistant.available : config ? config.assistantAvailable : null;
  const unavailable = failure?.kind === 'unavailable' || (configured === false && !ownKey);
  const exhausted = failure?.kind === 'budget' && !ownKey;
  const blocked = unavailable || exhausted;
  const daily = assistant?.dailyAllowance ?? config?.allowances.daily ?? null;

  const submit = () => {
    const text = draft.trim();
    if (!text || running || blocked) return;
    setDraft('');
    void send(text, 'chat');
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    }
  };
  const focusComposer = () => composerRef.current?.focus();

  const note = (n: Note): string => {
    const noteId = deps.newId();
    appendNote(store, { id: noteId, at: deps.now().toISOString(), note: n });
    return noteId;
  };
  const noteAccepted = (cards: FactCard[]) => {
    const noteId = note({ kind: 'accepted', titles: cards.map((c) => c.title) });
    acceptedRef.current.set(noteId, { cardIds: cards.map((c) => c.id), path: cards[0]?.changes[0]?.path ?? null });
  };
  /** Undo a note's cards, latest first (store.undo refuses once a later change sits on top). */
  const undoNote = (noteId: string) => {
    const info = acceptedRef.current.get(noteId);
    if (!info) return;
    for (const id of [...info.cardIds].reverse()) {
      if (!store.canUndo(id)) break;
      store.undo(id);
    }
    setUndone((prev) => new Set(prev).add(noteId));
  };
  const seeInPlan = (path: string) => {
    openPath(path);
    showPanel('preview');
  };

  const rememberDecision = (card: FactCard) => {
    const decisionChange = card.changes.find((c) => c.path.startsWith('decisions['));
    if (decisionChange && decisionChange.new && typeof decisionChange.new === 'object') {
      const d = decisionChange.new as Decision;
      store.remember({ kind: 'decision', text: d.statement, planId: card.planId, decisionId: d.id });
    }
  };

  /** After the last assistant card is settled, one strong turn says what changed and asks the next open question,
   *  unless the household is mid-sentence in the composer. A reply that repeats the last one is dropped. */
  const askNext = (settled: FactCard[]) => {
    const remaining = store.getState().pendingCards.filter((c) => c.planId === plan.id && c.source.kind === 'assistant');
    const fromAssistant = settled.filter((c) => c.source.kind === 'assistant');
    if (remaining.length > 0 || fromAssistant.length === 0 || blocked || draftRef.current.trim() !== '') return;
    void send(acceptedEvent(fromAssistant, openHouseholdQuestion(conversation?.messages ?? [])), 'event', 'strong', true);
  };

  // openPath selects the topic itself (forms/navigation registers the selector), opens the entity and highlights it
  const jumpTo = (card: FactCard) => {
    const first = card.changes[0]?.path;
    if (first) openPath(first);
  };

  // Each pending card is judged against the plan as it is now: ready, waiting on earlier cards, or one that would stop
  // the plan; Accept refuses all but the first (Decision 96).
  const checks = useMemo(() => ({ resolver, startYear }), [resolver, startYear]);
  const judge = (id: string): CardState => cardState(store.getState(), id, checks);
  const cardStates = useMemo(() => new Map(pendingCards.map((c) => [c.id, cardState(store.getState(), c.id, checks)] as const)), [store, pendingCards, plan, checks]);
  const focusCard = (id: string): void => {
    document.getElementById(cardElementId(id))?.focus();
  };

  const accept = (card: FactCard) => {
    if (judge(card.id).kind !== 'ready') return;
    commit(card.id);
    rememberDecision(card);
    noteAccepted([card]);
    jumpTo(card);
    askNext([card]);
  };

  /** In the order the cards were proposed, each judged after the ones before it; a card that waits or would stop the
   *  plan is left pending, and so are the cards waiting on it. */
  const acceptAll = () => {
    const cards = [...pendingCards];
    if (cards.length === 0) return;
    const accepted: FactCard[] = [];
    for (const card of cards) {
      if (judge(card.id).kind !== 'ready') continue;
      commit(card.id);
      rememberDecision(card);
      accepted.push(card);
    }
    const left = cards.length - accepted.length;
    if (accepted.length === 0) {
      note({ kind: 'accepted', titles: [], waiting: left });
      return;
    }
    const noteId = note({ kind: 'accepted', titles: accepted.map((c) => c.title), ...(left > 0 ? { waiting: left } : {}) });
    acceptedRef.current.set(noteId, { cardIds: accepted.map((c) => c.id), path: accepted[0]?.changes[0]?.path ?? null });
    jumpTo(accepted[0]!);
    askNext(accepted);
  };

  const rejectCard = (card: FactCard) => {
    const waitingBefore = pendingCards.filter((c) => c.id !== card.id && judge(c.id).kind === 'waiting');
    reject(card.id);
    note({ kind: 'rejected', titles: [card.title] });
    // a card freed by the dismissal that no longer fits is flagged, and the assistant hears about it once
    const misfits: { card: FactCard; reason: string }[] = [];
    for (const c of waitingBefore) {
      const now = judge(c.id);
      if (now.kind === 'stops') misfits.push({ card: c, reason: now.reason });
    }
    if (misfits.length > 0 && !blocked) void send(dismissedEvent(card, misfits), 'event', 'strong');
  };

  /** The quick reply: the page's own question.keepDefault, no model round trip (the tool does the same store call). */
  const keepDefault = (q: OpenQuestion, shown: string) => {
    store.answerQuestion(q.id);
    note({ kind: 'kept', titles: [shown] });
  };

  const retry = () => {
    if (running || blocked) return;
    void run({ retry: true });
  };

  const chip = (c: (typeof WELCOME_CHIPS)[number]) => {
    if (running || blocked) return;
    if (c.upload) return setShowUpload(true);
    if (c.send) void send(c.send, 'chat');
    else if (c.prefill) {
      setDraft(c.prefill);
      focusComposer();
    }
  };

  // The health profile never travels through the model (criterion 8): the page itself proposes it from the form's
  // answers, as an estimator card the household accepts, for the person the interview named or the first person.
  const proposeHealthProfile = (answers: Record<string, AnswerValue>) => {
    const personId = typeof answers['personId'] === 'string' ? answers['personId'] : plan.household.people[0]?.id;
    const index = plan.household.people.findIndex((p) => p.id === personId);
    if (index < 0) return;
    let profile;
    try {
      profile = healthProfileFromAnswers(answers);
    } catch {
      return; // the estimator reports the bad answer through interview.answer
    }
    const path = `household.people[${index}].healthProfile`;
    propose({ planId: plan.id, title: 'Health profile (kept private; used only by the healthcare estimator)', changes: [{ path, label: 'health profile', old: plan.household.people[index]?.healthProfile, new: profile }], source: { kind: 'estimator' }, impact: 'low' });
  };

  const messages = (conversation?.messages ?? []).filter((m) => m.kind === 'note' || m.kind === 'chat' || m.kind === 'event' || m.kind === 'interview-answers' || (m.role === 'assistant' && m.content.some((p) => p.type === 'text' && p.text.trim() !== '')));
  const hasChat = messages.some((m) => m.kind === 'chat');
  const lastMessage = messages[messages.length - 1];
  const askedQuestion = !running && lastMessage?.role === 'assistant' && lastMessage.question ? openQuestions.find((q) => q.id === lastMessage.question!.id && !q.answered) ?? null : null;
  const askedValue = askedQuestion ? formatPathValue(askedQuestion.input, getAtPath(plan, askedQuestion.input), plan, packs) : '';
  const askedPhrase = askedQuestion ? `${askedQuestion.label.toLowerCase()} stays ${askedValue}` : '';

  // follow the newest message, the thinking row and the interview form
  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, running, interview, showSettings]);

  const budgetResetsAt = failure?.kind === 'budget' ? failure.resetsAt : null;
  const today = deps.now();
  const guide = useMemo(() => guideProgress(activeGuide, planCoverage(plan, { year: today.getFullYear(), month: today.getMonth() + 1 }, regionFactsFor(plan, resolver))), [activeGuide, plan, resolver, today.getFullYear(), today.getMonth()]);

  // the opening as the household sees it, for the copy buttons (issue 73)
  const openingText = [WELCOME_MESSAGE, ...WELCOME_STEPS.map((step, i) => `${i + 1}. ${step}`), stillMissingLine(guide.steps.filter((x) => x.status === 'todo').map((x) => x.step.title))].join('\n');

  return (
    <div data-testid="conversation-panel" data-topic={topic} data-running={running} className="conversation">
      <header className="conv-header">
        <h3>Conversation</h3>
        <span className="scope-pill" data-testid="conversation-scope">
          Talking about: {topicLabel}
        </span>
        <span className="spacer" />
        {!showSettings && <CopyButton text={() => conversationText(messages, hasChat ? null : openingText)} label="Copy conversation" testId="copy-conversation" />}
        {showSettings && (
          <button type="button" className="btn quiet" onClick={() => setShowSettings(false)} data-action="back-to-chat">
            Back to the chat
          </button>
        )}
      </header>

      <div className="conv-body" ref={bodyRef} data-testid="messages">
        {showSettings ? (
          <AssistantSettings store={store} config={config} onClose={() => setShowSettings(false)} />
        ) : (
          <>
            {!configLoaded && !assistant && <p className="visually-hidden">Checking the assistant configuration.</p>}
            {!hasChat && (
              <article className="message assistant" data-testid="message" data-role="assistant" data-kind="opening">
                <div data-testid="assistant-opening">
                  <p>{WELCOME_MESSAGE}</p>
                  <ol className="welcome-steps">
                    {WELCOME_STEPS.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  <p data-testid="still-missing">{stillMissingLine(guide.steps.filter((x) => x.status === 'todo').map((x) => x.step.title))}</p>
                </div>
                <CopyButton text={() => openingText} label="Copy" testId="copy-message" />
                <div className="replies" data-testid="welcome-chips" aria-label="Suggested replies" role="group">
                  {WELCOME_CHIPS.map((c) => (
                    <button key={c.id} type="button" className="reply" onClick={() => chip(c)} disabled={running || blocked} data-testid="welcome-chip" data-chip={c.id}>
                      {c.label}
                    </button>
                  ))}
                </div>
              </article>
            )}
            {messages.map((m) => {
              const info = m.kind === 'note' && m.note?.kind === 'accepted' ? acceptedRef.current.get(m.id) : undefined;
              const last = info?.cardIds[info.cardIds.length - 1];
              return (
                <MessageView
                  key={m.id}
                  message={m}
                  accepted={
                    info
                      ? {
                          undone: undone.has(m.id),
                          canUndo: !undone.has(m.id) && last !== undefined && store.canUndo(last),
                          onUndo: () => undoNote(m.id),
                          onSee: info.path && !undone.has(m.id) ? () => seeInPlan(info.path!) : null,
                        }
                      : undefined
                  }
                />
              );
            })}
            {askedQuestion && (
              <div className="replies quick-replies" role="group" aria-label="Suggested replies" data-testid="quick-replies" data-question={askedQuestion.input}>
                <button type="button" className="reply" onClick={() => keepDefault(askedQuestion, askedPhrase)} data-action="keep-default">
                  Not sure? Keep the default: {askedPhrase}
                </button>
                <button type="button" className="reply" onClick={focusComposer} data-action="change-default">
                  Change it
                </button>
              </div>
            )}
            {running && (
              <div className="thinking" data-testid="assistant-thinking" aria-live="polite" role="status">
                <span className="visually-hidden">The assistant is thinking</span>
                <span className="dot" aria-hidden="true" />
                <span className="dot" aria-hidden="true" />
                <span className="dot" aria-hidden="true" />
              </div>
            )}
            {interview && (
              <InterviewForm
                prompt={interview}
                disabled={running || blocked}
                onCancel={() => setInterview(null)}
                onSubmit={(answers) => {
                  setInterview(null);
                  if (interview.estimatorId === 'healthcare-utilisation') proposeHealthProfile(answers);
                  void send(`Interview answers for ${interview.estimatorId}: ${JSON.stringify(answers)}. Call interview.answer with them.`, 'interview-answers', 'strong');
                }}
              />
            )}
          </>
        )}
      </div>

      <footer className="conv-footer">
        {unavailable && (
          <div className="conv-banner" role="status" data-testid="assistant-unavailable">
            <span>{unavailableMessage(failure)}</span>
            <button type="button" className="btn secondary" onClick={() => setShowSettings(true)} data-action="open-settings">
              {failure?.kind === 'unavailable' && failure.ownKey ? 'Open Settings' : 'Add your own key'}
            </button>
          </div>
        )}
        {exhausted && failure?.kind === 'budget' && (
          <div className="conv-banner" role="status" data-testid="assistant-budget">
            <span>
              Today&apos;s assistant allowance is spent; it resets at <span data-testid="budget-resets-at">{formatReset(failure.resetsAt)}</span>. The forms and the engine keep working.
            </span>
            <button type="button" className="btn secondary" onClick={() => setShowSettings(true)} data-action="open-settings">
              Add your own key
            </button>
          </div>
        )}
        {failure?.kind === 'retryable' && (
          <div className="conv-banner" role="alert" data-testid="assistant-error">
            <span>{failure.message}. Your message is kept.</span>
            <button type="button" className="btn" onClick={retry} disabled={running} data-action="retry">
              Retry
            </button>
          </div>
        )}
        {failure?.kind === 'refused' && (
          <div className="conv-banner" role="alert" data-testid="assistant-error">
            <span>{failure.message}. Your message is kept; if it was very long, try a shorter one.</span>
          </div>
        )}

        {!showSettings && <GuideStrip progress={guide} disabled={running || blocked} onAsk={(title) => void send(`Let's do the step "${title}". Ask me what you need for it.`, 'chat')} onForm={seeInPlan} />}

        {pendingCards.length > 0 && !showSettings && (
          <section className="tray" data-testid="pending-cards" aria-label="Cards waiting for your answer">
            <div className="tray-head">
              <span className="tray-title">
                {pendingCards.length === 1 ? '1 card waiting for your answer' : `${pendingCards.length} cards waiting for your answer`}
              </span>
              <span className="spacer" />
              {pendingCards.length > 1 && (
                <button type="button" className="btn" onClick={acceptAll} data-action="accept-all">
                  Accept all {pendingCards.length}
                </button>
              )}
            </div>
            <div className="tray-list" data-testid="tray-list">
              {pendingCards.map((card) => (
                <FactCardView key={card.id} card={card} plan={plan} packs={packs} state={cardStates.get(card.id)} onFocusCard={focusCard} onAccept={() => accept(card)} onReject={() => rejectCard(card)} onEdit={card.changes[0] ? () => seeInPlan(card.changes[0]!.path) : undefined} />
              ))}
            </div>
          </section>
        )}

        <form
          className="composer"
          data-testid="composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <label htmlFor="composer-input" className="visually-hidden">
            Your message
          </label>
          <textarea id="composer-input" ref={composerRef} rows={2} aria-describedby="composer-note" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} disabled={blocked} placeholder={blocked ? 'The conversation is paused; the forms still work.' : 'Tell me about your household, or ask a question.'} data-testid="composer-input" />
          <button type="submit" className="btn" disabled={running || blocked || draft.trim() === ''} data-action="send">
            Send
          </button>
          <button type="button" className="btn secondary" onClick={() => setShowUpload(true)} disabled={running} data-action="add-statement-files">
            Add statement files
          </button>
        </form>
        {showUpload && (
          <StatementUpload
            store={store}
            plan={plan}
            client={client}
            api={statements}
            destination={pdfDestination}
            providerLabel={(p) => PROVIDER_LABELS[p as ProviderName] ?? p}
            canCategorise={!blocked && configured !== null}
            now={deps.now}
            newId={deps.newId}
            onClose={() => setShowUpload(false)}
            onCall={() => {
              if (!readSettings(store).providerKey) setUsed(recordCall(deps.storage, deps.now()));
            }}
          />
        )}
        <div className="conv-notes">
          <span data-testid="composer-note" id="composer-note">{COMPOSER_NOTE}</span>
          <span className="allowance" data-testid="allowance-line" data-used={used} title={allowanceTitle(budgetResetsAt)}>
            {allowanceLine(daily, used, Boolean(ownKey))}
          </span>
        </div>
      </footer>
    </div>
  );
}

interface AcceptedActions {
  undone: boolean;
  canUndo: boolean;
  onUndo: () => void;
  onSee: (() => void) | null;
}

function MessageView({ message, accepted }: { message: StoredMessage; accepted?: AcceptedActions | undefined }) {
  if (message.kind === 'note' && message.note) {
    if (!accepted) return <NoteView note={message.note} />;
    return (
      <div className="accepted-group" data-testid="accepted" data-undone={accepted.undone}>
        <NoteView note={message.note} />
        <div className="accepted-actions">
          {accepted.undone ? (
            <span className="accepted-status" role="status">
              Undone. The plan is back as it was.
            </span>
          ) : (
            <span className="accepted-status">
              <span className="tick" aria-hidden="true" />
              Added to plan
            </span>
          )}
          {accepted.onSee && (
            <button type="button" className="btn quiet" onClick={accepted.onSee} data-action="see-in-plan">
              See in plan
            </button>
          )}
          {accepted.canUndo && (
            <button type="button" className="btn quiet" onClick={accepted.onUndo} data-action="undo">
              Undo
            </button>
          )}
        </div>
      </div>
    );
  }
  const shown = shownTexts(message);
  if (!shown) return null;
  const { texts, isEvent } = shown;
  return (
    <article className={`message ${message.role}${isEvent ? ' event' : ''}`} data-testid="message" data-role={message.role} data-kind={message.kind} data-source={message.rules ? 'rules' : undefined}>
      {texts.map((t, i) => {
        const testId = message.rules ? 'statement-summary' : message.role === 'assistant' ? 'assistant-text' : 'user-text';
        // a reply is paragraphs and lists (issue 188), so it cannot sit inside one <p>
        if (!isEvent && message.role === 'assistant')
          return (
            <div key={i} className="reply-text" data-testid={testId}>
              <AssistantText text={t} />
            </div>
          );
        return (
          <p key={i} data-testid={testId}>
            {isEvent ? summariseEvent(t) : t}
          </p>
        );
      })}
      <CopyButton text={() => messageText(message) ?? ''} label="Copy" testId="copy-message" />
    </article>
  );
}

const noteVerb = (note: Note) => (note.kind === 'accepted' ? 'Accepted' : note.kind === 'rejected' ? 'Rejected' : 'Kept the default');
const noteWaiting = (note: Note) => (note.waiting ? `Accepted ${note.titles.length}; ${note.waiting} still waiting` : null);

/** A settled-card note as plain text, worded as NoteView shows it (issue 73). */
export function noteText(note: Note): string {
  const verb = noteVerb(note);
  const lines = note.titles.length > 3 ? [`${verb} ${note.titles.length} cards`, ...note.titles.map((t) => `- ${t}`)] : note.titles.map((t) => `${verb}: ${t}`);
  const waiting = noteWaiting(note);
  return [...lines, ...(waiting ? [waiting] : [])].join('\n');
}

function NoteView({ note }: { note: Note }) {
  const verb = noteVerb(note);
  const waitingText = noteWaiting(note);
  const waiting = waitingText ? <p data-testid="note-waiting">{waitingText}</p> : null;
  const copy = <CopyButton text={() => noteText(note)} label="Copy" testId="copy-message" />;
  if (note.titles.length > 3) {
    return (
      <>
        <details className="note" data-testid="message" data-role="assistant" data-kind="note" data-note={note.kind}>
        <summary>
          {verb} {note.titles.length} cards
        </summary>
        <ul>
          {note.titles.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ul>
        {waiting}
        </details>
        {copy}
      </>
    );
  }
  return (
    <>
      <div className="note" data-testid="message" data-role="assistant" data-kind="note" data-note={note.kind}>
        {note.titles.map((t, i) => (
          <p key={i}>
            {verb}: {t}
          </p>
        ))}
        {waiting}
      </div>
      {copy}
    </>
  );
}

function textsOf(message: StoredMessage): string[] {
  return message.content.filter((p): p is Extract<StoredMessage['content'][number], { type: 'text' }> => p.type === 'text').map((p) => p.text);
}

/** A message's text parts as the panel shows them, or null for one it does not show: no text, or the accepted-cards
 *  event, which is the model's copy (the household already has the "Accepted: ..." line). */
function shownTexts(message: StoredMessage): { texts: string[]; isEvent: boolean } | null {
  const texts = textsOf(message);
  if (texts.length === 0) return null;
  const isEvent = message.kind === 'event' || message.kind === 'interview-answers';
  if (isEvent && texts.every((t) => t.startsWith('The household accepted '))) return null;
  return { texts, isEvent };
}

/** A message as plain text, as the panel shows it; null for one the panel does not show (issue 73). */
export function messageText(message: StoredMessage): string | null {
  if (message.kind === 'note' && message.note) return noteText(message.note);
  const shown = shownTexts(message);
  // money tokens copy as the figures AssistantText shows, never as the raw token
  const plain = (t: string) => splitMoneyTokens(t).map((x) => x.text).join('');
  return shown ? shown.texts.map((t) => (shown.isEvent ? summariseEvent(t) : message.role === 'assistant' ? plain(t) : t)).join('\n\n') : null;
}

/** The whole conversation as plain text: each message labelled, a blank line between them (issue 73). */
export function conversationText(messages: readonly StoredMessage[], opening: string | null = null): string {
  const first = opening === null ? [] : [`Assistant: ${opening}`];
  return [...first, ...messages
    .map((m) => {
      const text = messageText(m);
      if (text === null) return null;
      if (m.kind === 'note') return text;
      return `${m.role === 'user' ? 'You' : 'Assistant'}: ${text}`;
    })
    .filter((t): t is string => t !== null)]
    .join('\n\n');
}

/** Copies text to the household's own clipboard and says whether it worked; nothing is sent anywhere (issue 73). */
function CopyButton({ text, label, testId }: { text: () => string; label: string; testId: string }) {
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => {
    if (status === 'idle') return;
    const t = setTimeout(() => setStatus('idle'), 2000);
    return () => clearTimeout(t);
  }, [status]);
  const copy = () => {
    let pending: Promise<void>;
    try {
      pending = navigator.clipboard.writeText(text());
    } catch {
      pending = Promise.reject(new Error('no clipboard'));
    }
    pending.then(
      () => setStatus('copied'),
      () => setStatus('failed'),
    );
  };
  // An icon alone at rest, named by its word for a screen reader and a hover title; the result is written in words (issue 108, design rule 6.8).
  const word = status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : null;
  // the name follows the result, and a status region beside the button announces it: a live region on the button
  // itself is not read, because its aria-label replaces its text (review of PR #113)
  return (
    <>
    <button type="button" className="btn quiet copy" onClick={copy} data-testid={testId} data-status={status} aria-label={word ?? label} title={label}>
      {status === 'copied' ? (
        <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" focusable="false" data-icon="check"><path d="M3.5 9.5l3.5 3.5 7.5-8" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
      ) : (
        <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true" focusable="false" data-icon="copy"><g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><rect x="6" y="6" width="9.5" height="9.5" rx="2" /><path d="M12 6V4.5a2 2 0 0 0-2-2H4.5a2 2 0 0 0-2 2V10a2 2 0 0 0 2 2H6" /></g></svg>
      )}
      {word && <span aria-hidden="true">{word}</span>}
    </button>
    <span className="visually-hidden" role="status" aria-live="polite" data-testid={`${testId}-status`}>{word ?? ''}</span>
    </>
  );
}

function summariseEvent(text: string): string {
  if (text.startsWith('Interview answers for ')) return 'You answered the interview questions in the form.';
  if (text.startsWith('Health interview answers were given here')) return 'You answered the health questions; the answers stay private.';
  return text;
}

/** Money tokens in a run of text render as both figures, today's dollars first, marked up so a test can find them
 *  (criterion 22a). */
function MoneyText({ text }: { text: string }) {
  const segments = splitMoneyTokens(text);
  return (
    <>
      {segments.map((s, i) =>
        s.kind === 'money' ? (
          <span key={i} data-testid="money" data-today={Math.round(s.today)} data-future={Math.round(s.future)} data-future-year={s.futureYear}>
            {s.text}
          </span>
        ) : (
          <span key={i}>{s.text}</span>
        ),
      )}
    </>
  );
}

const BOLD = /\*\*(?=\S)(.+?)(?<=\S)\*\*/g;

/** One line of a reply: `**text**` is bold (issue 193), a lone `**` stays as typed, and money tokens render inside
 *  either. */
function ReplyLine({ text }: { text: string }) {
  const parts: { bold: boolean; text: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(BOLD)) {
    const index = m.index ?? 0;
    if (index > last) parts.push({ bold: false, text: text.slice(last, index) });
    parts.push({ bold: true, text: m[1]! });
    last = index + m[0].length;
  }
  if (last < text.length) parts.push({ bold: false, text: text.slice(last) });
  return (
    <>
      {parts.map((p, i) =>
        p.bold ? (
          <strong key={i}>
            <MoneyText text={p.text} />
          </strong>
        ) : (
          <MoneyText key={i} text={p.text} />
        ),
      )}
    </>
  );
}

export type ReplyList = { kind: 'ol' | 'ul'; start: number; items: ReplyItem[] };
export type ReplyItem = { text: string; sub: ReplyList | null };
export type ReplyBlock = { kind: 'p'; lines: string[] } | ReplyList;

const NUMBERED_LINE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const BULLET_LINE = /^(\s*)[-*\u2022]\s+(.*)$/;

/**
 * A reply's text as paragraphs and lists (issue 188): a blank line ends a paragraph, a single newline is a line break
 * inside it, consecutive lines starting "1. " or "1) " are a numbered list (starting at the first line's number) and
 * lines starting "- ", "* " or a bullet a bullet list. A list starts only at the start of a line, so numbers written
 * inline in a sentence stay prose. A list line indented by two or more spaces under a list item is a sub-point of that
 * item, one level deep, and a blank line ends a list (issue 193).
 */
export function replyBlocks(text: string): ReplyBlock[] {
  const blocks: ReplyBlock[] = [];
  for (const line of text.split('\n')) {
    const last = blocks[blocks.length - 1];
    const numbered = NUMBERED_LINE.exec(line);
    const bullet = numbered ? null : BULLET_LINE.exec(line);
    const marker = numbered
      ? { kind: 'ol' as const, indent: numbered[1]!.length, start: Number(numbered[2]), text: numbered[3]! }
      : bullet
        ? { kind: 'ul' as const, indent: bullet[1]!.length, start: 1, text: bullet[2]! }
        : null;
    if (marker) {
      const parent = last && last.kind !== 'p' ? last.items[last.items.length - 1] : undefined;
      if (marker.indent >= 2 && parent) {
        if (parent.sub) parent.sub.items.push({ text: marker.text, sub: null });
        else parent.sub = { kind: marker.kind, start: marker.start, items: [{ text: marker.text, sub: null }] };
      } else if (last && last.kind === marker.kind) last.items.push({ text: marker.text, sub: null });
      else blocks.push({ kind: marker.kind, start: marker.start, items: [{ text: marker.text, sub: null }] });
    } else if (line.trim() === '') {
      // a blank line ends a paragraph and a list alike: two lists a blank line apart stay two lists (issue 193)
      if (last && (last.kind !== 'p' || last.lines.length > 0)) blocks.push({ kind: 'p', lines: [] });
    } else if (last?.kind === 'p') last.lines.push(line);
    else blocks.push({ kind: 'p', lines: [line] });
  }
  return blocks.filter((b) => b.kind !== 'p' || b.lines.length > 0);
}

function ReplyListView({ list }: { list: ReplyList }) {
  const items = list.items.map((it, j) => (
    <li key={j}>
      <ReplyLine text={it.text} />
      {it.sub && <ReplyListView list={it.sub} />}
    </li>
  ));
  return list.kind === 'ol' ? (
    <ol className="reply-list" start={list.start === 1 ? undefined : list.start}>
      {items}
    </ol>
  ) : (
    <ul className="reply-list">{items}</ul>
  );
}

export function AssistantText({ text }: { text: string }) {
  return (
    <>
      {replyBlocks(text).map((b, i) => {
        if (b.kind === 'p')
          return (
            <p key={i}>
              {b.lines.map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  <ReplyLine text={l} />
                </Fragment>
              ))}
            </p>
          );
        return <ReplyListView key={i} list={b} />;
      })}
    </>
  );
}

type AnswerValue = string | string[] | number | boolean;

function visible(q: Question, answers: Record<string, AnswerValue>): boolean {
  if (!q.dependsOn) return true;
  return answers[q.dependsOn.questionId] === q.dependsOn.equals;
}

export function InterviewForm({ prompt, disabled, onSubmit, onCancel }: { prompt: InterviewPrompt; disabled: boolean; onSubmit: (answers: Record<string, AnswerValue>) => void; onCancel: () => void }) {
  const [answers, setAnswers] = useState<Record<string, AnswerValue>>(() => {
    const init: Record<string, AnswerValue> = {};
    for (const q of prompt.questions) if (q.defaultValue !== undefined) init[q.id] = q.defaultValue;
    return init;
  });
  const set = (id: string, v: AnswerValue | undefined) =>
    setAnswers((prev) => {
      const next = { ...prev };
      if (v === undefined) delete next[id];
      else next[id] = v;
      return next;
    });
  const toggleMulti = (id: string, option: string) => {
    const current = Array.isArray(answers[id]) ? (answers[id] as string[]) : [];
    const next = current.includes(option) ? current.filter((x) => x !== option) : [...current.filter((x) => x !== 'none'), option];
    set(id, option === 'none' ? ['none'] : next);
  };
  const missing = prompt.questions.filter((q) => !q.optional && visible(q, answers) && (answers[q.id] === undefined || answers[q.id] === ''));
  return (
    <form
      className="card interview"
      data-testid="interview-form"
      data-estimator={prompt.estimatorId}
      onSubmit={(e) => {
        e.preventDefault();
        if (missing.length === 0) onSubmit(answers);
      }}
    >
      <h4>{prompt.title}</h4>
      <p className="muted">Pick an answer or type one. Nothing is saved until you accept the card the estimate produces.</p>
      {prompt.questions.filter((q) => visible(q, answers)).map((q) => (
        <div key={q.id} className="field" data-question={q.id}>
          <span className="question-text">{q.text}</span>
          {q.kind === 'single' && (
            <div className="inline">
              {(q.options ?? []).map((o) => (
                <button key={o.id} type="button" className={`btn ${answers[q.id] === o.id ? '' : 'secondary'}`} aria-pressed={answers[q.id] === o.id} onClick={() => set(q.id, o.id)} data-option={o.id}>
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {q.kind === 'multi' && (
            <div className="inline">
              {(q.options ?? []).map((o) => {
                const on = Array.isArray(answers[q.id]) && (answers[q.id] as string[]).includes(o.id);
                return (
                  <button key={o.id} type="button" className={`btn ${on ? '' : 'secondary'}`} aria-pressed={on} onClick={() => toggleMulti(q.id, o.id)} data-option={o.id}>
                    {o.label}
                  </button>
                );
              })}
            </div>
          )}
          {q.kind === 'boolean' && (
            <div className="inline">
              <button type="button" className={`btn ${answers[q.id] === true ? '' : 'secondary'}`} aria-pressed={answers[q.id] === true} onClick={() => set(q.id, true)} data-option="yes">
                Yes
              </button>
              <button type="button" className={`btn ${answers[q.id] === false ? '' : 'secondary'}`} aria-pressed={answers[q.id] === false} onClick={() => set(q.id, false)} data-option="no">
                No
              </button>
            </div>
          )}
          {q.kind === 'number' && <input type="number" aria-label={q.text} value={typeof answers[q.id] === 'number' ? String(answers[q.id]) : ''} onChange={(e) => set(q.id, e.target.value === '' ? undefined : Number(e.target.value))} placeholder={q.unit ?? ''} />}
          {q.kind === 'text' && <input type="text" aria-label={q.text} value={typeof answers[q.id] === 'string' ? (answers[q.id] as string) : ''} onChange={(e) => set(q.id, e.target.value === '' ? undefined : e.target.value)} />}
        </div>
      ))}
      <div className="inline">
        <button type="submit" className="btn" disabled={disabled || missing.length > 0} data-action="interview-submit">
          Send answers
        </button>
        <button type="button" className="btn quiet" onClick={onCancel} data-action="interview-cancel">
          Cancel
        </button>
        {missing.length > 0 && <span className="muted">{missing.length} to answer</span>}
      </div>
    </form>
  );
}
