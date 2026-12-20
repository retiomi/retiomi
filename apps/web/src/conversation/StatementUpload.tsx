// The upload sheet (Decision 93): up to five statement files by picker or by dropping them. CSV and OFX files are
// read on this device; a PDF goes to the model named in the sheet, and nothing is sent before the household presses
// the button that names it. The sheet shows each file's state as it goes, then the proposed lines for review, and
// only then proposes cards. The files are dropped when it closes.

import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import type { BudgetCategory, Plan } from '@planner/engine';
import { CATEGORY_LABEL, type AccountJudgement, type PoolResult, type SignReading, type StatementFile } from '@planner/estimators';
import type { AssistantClient } from '../assistant/client.js';
import { readConversation, readSettings, trimTranscript, writeConversation, writeSettings, type StoredMessage } from '../assistant/conversation.js';
import { CATEGORIES, MAX_FILES, categoriseNames, checkFiles, consentNeeded, disclosure, poolWith, proposeUploadCards, readLocalFile, readPdf, signSentence, uploadCards, uploadReply, type Destination, type FileKind, type StatementApi } from '../assistant/statement-files.js';
import type { PlanStore } from '../state/store.js';

export type FileState = { kind: 'waiting' } | { kind: 'reading'; range: number; of: number | null } | { kind: 'read'; rows: number } | { kind: 'incomplete'; pages: string } | { kind: 'refused'; reason: string };

interface Entry {
  name: string;
  kind: FileKind | null;
  blob: Blob | null;
  state: FileState;
  /** The text of a CSV, kept while the sheet is open so it can be read the other way. */
  text?: string;
  flip?: boolean;
  sign?: SignReading;
  file?: StatementFile;
}

export interface StatementUploadProps {
  store: PlanStore;
  plan: Plan;
  client: Pick<AssistantClient, 'beginTurn' | 'complete'>;
  api: StatementApi;
  /** Where a PDF would go and its provider's name for the sentence; null when this deployment cannot read PDFs. */
  destination: Destination | null;
  /** The display name of a provider: the destination can change while the sheet is open. */
  providerLabel: (provider: string) => string;
  /** False when no model can be asked to categorise names (no proxy, allowance spent): they stay in Other. */
  canCategorise: boolean;
  now: () => Date;
  newId: () => string;
  onClose: () => void;
  /** Called after a metered request so the allowance line keeps up. */
  onCall?: () => void;
}

function readAs(blob: Blob, how: 'text' | 'base64'): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('the file could not be read'));
    reader.onload = () => {
      const result = String(reader.result ?? '');
      resolve(how === 'text' ? result : result.slice(result.indexOf(',') + 1));
    };
    if (how === 'text') reader.readAsText(blob);
    else reader.readAsDataURL(blob);
  });
}

export function stateText(s: FileState): string {
  switch (s.kind) {
    case 'waiting':
      return 'Waiting';
    case 'reading':
      return s.of === null ? 'Reading' : `Reading part ${s.range} of ${s.of}`;
    case 'read':
      return `Read, ${s.rows} ${s.rows === 1 ? 'row' : 'rows'}`;
    case 'incomplete':
      return `Incomplete: pages ${s.pages} were not read`;
    case 'refused':
      return `Not read: ${s.reason}`;
  }
}

export function StatementUpload({ store, plan, client, api, destination, providerLabel, canCategorise, now, newId, onClose, onCall }: StatementUploadProps) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [stage, setStage] = useState<'choose' | 'reading' | 'pending' | 'review'>('choose');
  const [dest, setDest] = useState<Destination | null>(destination);
  const [changed, setChanged] = useState(false);
  const [stopped, setStopped] = useState(0);
  const [names, setNames] = useState<{ categories: Record<string, BudgetCategory>; failed: boolean; asked: number }>({ categories: {}, failed: false, asked: 0 });
  const [separate, setSeparate] = useState<[string, string][]>([]);
  const [chosen, setChosen] = useState<Record<number, BudgetCategory>>({});
  const [sentPdf, setSentPdf] = useState(false);
  const cancelled = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => setDest(destination), [destination]);
  useEffect(() => inputRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const close = () => {
    cancelled.current = true;
    onClose();
  };

  const add = (list: readonly File[]) => {
    if (stage !== 'choose' || list.length === 0) return;
    // files already chosen keep their place among the five
    let room = MAX_FILES - entries.filter((e) => e.kind !== null && e.state.kind !== 'refused').length;
    const { accepted, refused } = checkFiles(list);
    // a file is known by its name here and in the pool, and two exports can share one: the later is told apart
    const taken = new Set(entries.map((e) => e.name));
    const distinct = (name: string): string => {
      let out = name;
      for (let n = 2; taken.has(out); n++) out = `${name} (${n})`;
      taken.add(out);
      return out;
    };
    const fresh: Entry[] = [
      ...accepted.map(({ file, kind }): Entry => {
        const name = distinct(file.name);
        if (room <= 0) return { name, kind: null, blob: null, state: { kind: 'refused', reason: `not read: at most ${MAX_FILES} files at once` } };
        if (kind === 'pdf' && dest === null) return { name, kind: null, blob: null, state: { kind: 'refused', reason: 'this provider cannot read PDFs; add a CSV or OFX file' } };
        room--;
        return { name, kind, blob: file, state: { kind: 'waiting' } };
      }),
      ...refused.map((r): Entry => ({ name: distinct(r.name), kind: null, blob: null, state: { kind: 'refused', reason: r.reason } })),
    ];
    setEntries((prev) => [...prev, ...fresh]);
  };

  const waiting = entries.filter((e) => e.state.kind === 'waiting');
  const pdfWaiting = waiting.filter((e) => e.kind === 'pdf').length;
  const needsConsent = pdfWaiting > 0 && dest !== null && consentNeeded(readSettings(store), dest);

  const patch = (name: string, p: Partial<Entry>) => setEntries((prev) => prev.map((e) => (e.name === name ? { ...e, ...p } : e)));

  const read = async () => {
    if (waiting.length === 0) return;
    cancelled.current = false;
    setChanged(false);
    if (pdfWaiting > 0 && dest !== null && needsConsent) writeSettings(store, { ...readSettings(store), statementConsent: dest });
    setStage('reading');
    let halted = false;
    let stopReason: string | null = null;
    let unread = 0;
    for (const e of waiting) {
      if (cancelled.current) return;
      if (e.blob === null || e.kind === null) continue;
      if (e.kind !== 'pdf') {
        const text = await readAs(e.blob, 'text');
        const r = readLocalFile(e.name, e.kind, text, e.flip === true);
        patch(e.name, r.ok ? { text, file: r.file, state: { kind: 'read', rows: r.file.rows.length }, ...(r.sign ? { sign: r.sign } : {}) } : { state: { kind: 'refused', reason: r.reason } });
        continue;
      }
      if (halted || dest === null) {
        // a spent allowance stops the PDFs after it; a changed model leaves them waiting for the new confirmation
        if (stopReason !== null) {
          unread++;
          patch(e.name, { state: { kind: 'refused', reason: stopReason } });
        }
        continue;
      }
      patch(e.name, { state: { kind: 'reading', range: 1, of: null } });
      setSentPdf(true);
      const r = await readPdf(api, e.name, await readAs(e.blob, 'base64'), dest, (range, of) => patch(e.name, { state: { kind: 'reading', range, of } }));
      onCall?.();
      if (cancelled.current) return;
      if (r.kind === 'read') patch(e.name, { file: r.file, state: r.file.pagesNotRead !== undefined ? { kind: 'incomplete', pages: r.file.pagesNotRead } : { kind: 'read', rows: r.file.rows.length } });
      else if (r.kind === 'refused') patch(e.name, { state: { kind: 'refused', reason: r.reason } });
      else if (r.kind === 'destination-changed') {
        // the deployment's model changed after the page loaded: nothing was sent, and the household is asked again
        halted = true;
        patch(e.name, { state: { kind: 'waiting' } });
        setDest(r.destination);
        setChanged(true);
        const s = readSettings(store);
        if (s.statementConsent) {
          const { statementConsent: _gone, ...rest } = s;
          writeSettings(store, rest);
        }
      } else {
        halted = true;
        stopReason = r.reason;
        unread++;
        patch(e.name, { state: { kind: 'refused', reason: r.reason } });
      }
    }
    setStopped(unread);
    setStage('pending');
  };

  // after a reading pass: back to choosing when a PDF still waits for a new confirmation, on to the review otherwise
  useEffect(() => {
    if (stage !== 'pending') return;
    if (entries.some((e) => e.state.kind === 'waiting')) {
      setStage('choose');
      return;
    }
    let live = true;
    const files = entries.map((e) => e.file).filter((f): f is StatementFile => f !== undefined);
    const unplaced = poolWith(files, { separate }).unplacedNames;
    const done = (n: typeof names) => {
      if (!live) return;
      setNames(n);
      setStage('review');
    };
    if (unplaced.length === 0 || !canCategorise) done({ categories: {}, failed: false, asked: 0 });
    else
      void categoriseNames(client, unplaced).then((r) => {
        onCall?.();
        done({ ...r, asked: unplaced.length });
      });
    return () => {
      live = false;
    };
  }, [stage]);

  const files = useMemo(() => entries.map((e) => e.file).filter((f): f is StatementFile => f !== undefined), [entries]);
  const pool: PoolResult | null = useMemo(() => (stage === 'review' ? poolWith(files, { separate, categories: names.categories }) : null), [stage, files, separate, names]);
  const cards = useMemo(() => (pool ? uploadCards(pool, plan.budget, chosen, newId) : []), [pool, plan.budget, chosen, newId]);

  const readOtherWay = (e: Entry) => {
    if (e.text === undefined || e.kind !== 'csv') return;
    const r = readLocalFile(e.name, 'csv', e.text, e.flip !== true);
    if (!r.ok) return;
    setChosen({});
    patch(e.name, { flip: e.flip !== true, file: r.file, state: { kind: 'read', rows: r.file.rows.length }, ...(r.sign ? { sign: r.sign } : {}) });
  };
  const countSeparately = (j: AccountJudgement) => {
    setChosen({});
    setSeparate((prev) => [...prev, [j.a, j.b]]);
  };

  const propose = () => {
    if (!pool) return;
    const ids = proposeUploadCards(store, plan, cards);
    const readNames = entries.filter((e) => e.file !== undefined).map((e) => e.name);
    const reply = uploadReply(pool, cards.length, {
      read: readNames,
      refused: entries.filter((e) => e.state.kind === 'refused').map((e) => ({ name: e.name, reason: (e.state as { reason: string }).reason })),
      incomplete: entries.filter((e) => e.state.kind === 'incomplete').map((e) => e.name),
      stopped,
      pdfDestination: sentPdf ? dest : null,
      namesLeftInOther: pool.unplacedNames.length,
      categoriseFailed: names.failed,
    });
    const at = now().toISOString();
    const user: StoredMessage = { id: newId(), role: 'user', kind: 'chat', at, content: [{ type: 'text', text: `I added ${readNames.length} statement ${readNames.length === 1 ? 'file' : 'files'}.` }] };
    const answer: StoredMessage = { id: newId(), role: 'assistant', kind: 'chat', at, content: reply.map((text) => ({ type: 'text' as const, text })), rules: true, ...(ids.length > 0 ? { cardIds: ids } : {}) };
    const before = readConversation(store);
    writeConversation(store, trimTranscript({ ...before, messages: [...before.messages, user, answer] }));
    onClose();
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    add([...e.dataTransfer.files]);
  };

  const sendLabel = needsConsent && dest ? `Send ${pdfWaiting === 1 ? 'the PDF' : 'the PDFs'} to ${dest.model} and read` : `Read ${waiting.length === 1 ? 'the file' : `${waiting.length} files`}`;

  return (
    <div className="sheet-backdrop" data-testid="statement-upload">
      <section className="sheet" role="dialog" aria-modal="true" aria-labelledby="statement-upload-title">
        <h2 id="statement-upload-title">Add statement files</h2>
        {stage !== 'review' && (
          <>
            <div className="dropzone" onDragOver={(e) => e.preventDefault()} onDrop={onDrop} data-testid="statement-drop">
              <label htmlFor="statement-files">Choose up to 5 files (CSV, OFX, QFX or PDF, 10 MB each), or drop them here</label>
              <input
                id="statement-files"
                ref={inputRef}
                type="file"
                multiple
                accept=".csv,.ofx,.qfx,.pdf"
                disabled={stage !== 'choose'}
                onChange={(e) => {
                  add([...(e.target.files ?? [])]);
                  e.target.value = '';
                }}
                data-testid="statement-input"
              />
            </div>
            <p className="muted" data-testid="statement-disclosure">
              {dest ? disclosure(dest, providerLabel(dest.provider)) : 'CSV and OFX files are read on this device and are not sent anywhere. PDFs cannot be read here: this provider has no passing record for them.'}
            </p>
            {changed && dest && (
              <p role="alert" data-testid="statement-destination-changed">
                The model that reads PDFs has changed to {dest.model}. Nothing was sent. Confirm again to go on.
              </p>
            )}
          </>
        )}
        {entries.length > 0 && stage !== 'review' && (
          <ul className="file-states" aria-live="polite" data-testid="statement-file-list">
            {entries.map((e, i) => (
              <li key={`${e.name}-${i}`} data-state={e.state.kind}>
                <span className="file-name">{e.name}</span> <span>{stateText(e.state)}</span>
              </li>
            ))}
          </ul>
        )}
        {stage === 'review' && pool && (
          <div data-testid="statement-review">
            <ul className="file-states">
              {entries.map((e, i) => (
                <li key={`${e.name}-${i}`} data-state={e.state.kind}>
                  <span className="file-name">{e.name}</span> <span>{stateText(e.state)}</span>
                  {e.sign && (
                    <p data-testid="statement-sign">
                      {signSentence(e.name, e.sign)}{' '}
                      <button type="button" className="btn quiet" onClick={() => readOtherWay(e)} data-action="read-other-way">
                        Read it the other way
                      </button>
                    </p>
                  )}
                </li>
              ))}
            </ul>
            {pool.judgements.map((j) => {
              const apart = separate.some(([a, b]) => (a === j.a && b === j.b) || (a === j.b && b === j.a));
              return (
                <p key={`${j.a}|${j.b}`} data-testid="statement-judgement">
                  {apart ? `${j.a} and ${j.b} are counted as two accounts.` : `${j.a} and ${j.b} share ${j.shared} equal rows, so they were read as one account and those charges were counted once.`}{' '}
                  {!apart && (
                    <button type="button" className="btn quiet" onClick={() => countSeparately(j)} data-action="count-separately">
                      Count them separately
                    </button>
                  )}
                </p>
              );
            })}
            {cards.length === 0 ? (
              <p>Nothing in these files was spending that could be placed.</p>
            ) : (
              <ul className="upload-cards">
                {cards.map((c, i) => (
                  <li key={i} data-testid="statement-line">
                    <span>{c.title}</span>
                    {c.notes.map((n) => (
                      <p key={n} className="warning" data-testid="statement-note">
                        {n}
                      </p>
                    ))}
                    <label>
                      <span className="visually-hidden">Category for {c.line.label}</span>
                      <select value={c.line.category} onChange={(e) => setChosen((prev) => ({ ...prev, [c.poolIndex]: e.target.value as BudgetCategory }))} data-testid="statement-category">
                        {CATEGORIES.map((k) => (
                          <option key={k} value={k}>
                            {CATEGORY_LABEL[k]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        <div className="sheet-actions">
          {stage === 'choose' && (
            <button type="button" className="btn" onClick={() => void read()} disabled={waiting.length === 0} data-action="statement-read">
              {sendLabel}
            </button>
          )}
          {stage === 'review' && (
            <button type="button" className="btn" onClick={propose} data-action="statement-propose">
              {cards.length === 0 ? 'Done' : cards.length === 1 ? 'Add 1 card to review' : `Add ${cards.length} cards to review`}
            </button>
          )}
          <button type="button" className="btn quiet" onClick={close} data-action="statement-cancel">
            Cancel
          </button>
        </div>
      </section>
    </div>
  );
}
