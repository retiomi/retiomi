// Open questions: the most sensitive unanswered inputs, phrased with the current default (D5, D6).
import { useEffect } from 'react';
import type { Plan } from '@planner/engine';
import { useSensitivity } from '../analytics/provider.js';
import { formatMoney } from '../format/money.js';
import { useStore, useStoreState } from '../state/hooks.js';

/** Keeps the store's open questions in step with the plan's sensitivity run. Mounted once by the plan panel, so the
 *  assistant's ask-next turn has questions whether or not the list is on screen. */
export function useOpenQuestionSync(plan: Plan) {
  const store = useStore();
  const sens = useSensitivity(plan, plan.assumptions.forecastMode);
  const serialised = sens.status === 'ready' ? JSON.stringify(sens.value) : null;
  useEffect(() => {
    if (sens.status === 'ready') store.setOpenQuestions(plan.id, sens.value);
    // re-run when the sensitivity result changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serialised, plan.id]);
  return sens;
}

export function OpenQuestionSync({ plan }: { plan: Plan }) {
  useOpenQuestionSync(plan);
  return null;
}

export function OpenQuestionsPanel({ plan }: { plan: Plan }) {
  const store = useStore();
  const sens = useOpenQuestionSync(plan);
  const questions = useStoreState((s) => s.openQuestions.filter((q) => q.planId === plan.id && !q.answered));
  return (
    <section className="card" data-testid="panel-open-questions" aria-labelledby="oq-title">
      <h3 id="oq-title">Open questions</h3>
      {sens.status === 'loading' && <p className="muted">Finding the inputs that matter most.</p>}
      {sens.status === 'error' && (
        <p className="error" data-testid="questions-error">
          Sensitivity cannot be computed: {sens.error}
        </p>
      )}
      {sens.status === 'ready' && questions.length === 0 && (
        <p className="muted">Every sensitive input has been confirmed.</p>
      )}
      <ol className="question-list" data-testid="question-list">
        {questions.slice(0, 5).map((q) => (
          <li key={q.id} className="question">
            <span>{q.text}</span>{' '}
            <span className="muted">
              (a 10% change moves net worth at longevity by about {formatMoney(q.effect, { compact: true })})
            </span>{' '}
            <button
              type="button"
              className="btn quiet"
              onClick={() => store.answerQuestion(q.id)}
              data-action="keep-default"
            >
              Yes, keep it
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
