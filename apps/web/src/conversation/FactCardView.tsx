// A pending fact card in the tray (D6): the title the model gave, one line per change as "Label: old → new" in the
// words the forms use, the household's own words as the source, who proposed it and how much it moves. Accept is
// the one write path (Decision 2); Edit opens the form for the value without writing; Dismiss drops the card.
import type { Plan } from '@planner/engine';
import type { Pack } from '@planner/packs';
import type { CardState } from '../state/store.js';
import type { FactCard } from '../state/types.js';
import { describeChange } from './cardFormat.js';

export function proposerLine(kind: FactCard['source']['kind']): string {
  switch (kind) {
    case 'assistant':
      return 'Proposed by the assistant';
    case 'estimator':
      return 'Proposed by the estimator';
    case 'lever':
      return 'Proposed by the levers helper';
    default:
      return 'From the form';
  }
}

/** The element id of a pending card, so a "Waits for" link can move focus to it. */
export const cardElementId = (id: string): string => `fact-card-${id}`;

export function FactCardView({ card, plan, packs, disabled, state, onAccept, onReject, onEdit, onFocusCard }: { card: FactCard; plan: Plan; packs: Record<string, Pack> | null; disabled?: boolean; state?: CardState | undefined; onAccept: () => void; onReject: () => void; onEdit?: (() => void) | undefined; onFocusCard?: (id: string) => void }) {
  // a card that waits on others, or would stop the plan, is shown in its place with Accept disabled and the reason
  // beside it (Decision 96)
  const why = state && state.kind !== 'ready' ? `card-why-${card.id}` : undefined;
  return (
    <article className="tray-card" id={cardElementId(card.id)} tabIndex={-1} data-testid="fact-card" data-card-id={card.id} data-impact={card.impact} data-status="pending" data-state={state?.kind ?? 'ready'}>
      <p className="tray-card-kicker">
        <span>Waiting for your answer</span>
        {card.impact === 'high' && <span className="impact">Big effect on the plan</span>}
      </p>
      <h4 className="tray-card-title">{card.title}</h4>
      <ul className="changes">
        {card.changes.map((c) => {
          const t = describeChange(c, plan, packs);
          return (
            <li key={c.path} className="change" data-path={c.path}>
              <span className="change-label">{t.label}:</span>
              {JSON.stringify(c.old) === JSON.stringify(c.new) ? (
                <span className="change-values same" data-role="same">
                  <strong className="new">{t.newText}</strong>
                  <span className="muted"> already in your plan</span>
                </span>
              ) : (
                <span className="change-values">
                  <s className="old" data-role="old">
                    {t.oldText}
                  </s>
                  <span className="arrow" aria-hidden="true">
                    {'→'}
                  </span>
                  <strong className="new" data-role="new">
                    {t.newText}
                  </strong>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {card.source.quote && (
        <p className="quote" data-testid="card-quote">
          You said: &ldquo;{card.source.quote}&rdquo;
        </p>
      )}
      <p className="proposer" data-testid="card-proposer">
        {proposerLine(card.source.kind)}
      </p>
      {state?.kind === 'waiting' && (
        <p className="tray-card-why" id={why} data-testid="card-waits">
          Waits for:{' '}
          {state.on.map((b, i) => (
            <span key={b.id} className="tray-card-blocker">
              <button type="button" className="tray-card-link" onClick={() => onFocusCard?.(b.id)} data-action="focus-blocker" data-blocker-id={b.id}>
                {b.title}
              </button>
              {i < state.on.length - 1 && ', '}
            </span>
          ))}
        </p>
      )}
      {state?.kind === 'stops' && (
        <p className="tray-card-why" id={why} data-testid="card-stops">
          Would stop the plan: {state.reason}
        </p>
      )}
      <div className="tray-card-foot">
        <button type="button" className="btn" onClick={onAccept} disabled={disabled || (state !== undefined && state.kind !== 'ready')} aria-describedby={why} data-action="accept">
          Accept
        </button>
        {onEdit && (
          <button type="button" className="btn secondary" onClick={onEdit} disabled={disabled} data-action="edit-card" title="Opens the form for this value; nothing changes until you accept or change it there">
            Edit
          </button>
        )}
        <button type="button" className="btn quiet" onClick={onReject} disabled={disabled} data-action="reject">
          Dismiss
        </button>
      </div>
    </article>
  );
}
