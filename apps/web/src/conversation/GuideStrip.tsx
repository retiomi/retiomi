// The intake guide in the chat (issue 2): the step the household is on, what to have ready, and the finished steps.
// Progress comes from coverage, never stored, so a fact given through a form moves the guide on just the same.

import type { GuideProgress, StepStatus } from '../guide/guide.js';

const STATUS_WORD: Record<StepStatus, string> = { todo: 'To do', assumed: 'Using defaults', done: 'Done', skipped: 'Not needed' };

export interface GuideStripProps {
  progress: GuideProgress;
  disabled: boolean;
  /** Sends a message asking the assistant to start the step. */
  onAsk: (title: string) => void;
  /** Opens the form for a plan path. */
  onForm: (path: string) => void;
}

export function GuideStrip({ progress, disabled, onAsk, onForm }: GuideStripProps) {
  const { current, counted, finished } = progress;
  const shown = progress.steps.filter((s) => s.status !== 'skipped');
  const n = current ? shown.indexOf(current) + 1 : counted;
  return (
    <details className="guide" data-testid="guide" data-step={current?.step.id ?? 'complete'} data-finished={finished} data-counted={counted}>
      <summary>
        <span className="guide-count">{current ? `Step ${n} of ${counted}` : `All ${counted} steps have what they need`}</span>
        {current && <span className="guide-title" data-testid="guide-step-title">{current.step.title}</span>}
      </summary>
      {current && (
        <div className="guide-current" data-testid="guide-current">
          <p className="guide-goal">{current.step.goal}</p>
          <p className="guide-ready-head">Have ready</p>
          <ul className="guide-ready" data-testid="guide-ready">
            {current.step.haveReady.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <div className="guide-actions">
            <button type="button" className="btn" disabled={disabled} onClick={() => onAsk(current.step.title)} data-action="guide-ask">
              Ask me about this
            </button>
            {current.missing[0] && (
              <button type="button" className="btn quiet" onClick={() => onForm(current.missing[0]!.path)} data-action="guide-form">
                Use the form
              </button>
            )}
          </div>
        </div>
      )}
      <ol className="guide-steps" data-testid="guide-steps">
        {shown.map((s) => (
          <li key={s.step.id} data-step={s.step.id} data-status={s.status} aria-current={s === current ? 'step' : undefined}>
            <span className="guide-step-title">{s.step.title}</span>
            <span className="guide-step-status">{STATUS_WORD[s.status]}</span>
          </li>
        ))}
      </ol>
    </details>
  );
}
