// Decisions (D3 Decision entity, Decision 38): list, add, edit, delete with confirmation; each shows its kind and
// what it affects. Only the household edits decisions; the assistant proposes them as cards.

import { useState } from 'react';
import type { Decision, DecisionKind, Plan } from '@planner/engine';
import { tidyLabel, wordLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';

const KINDS: { value: DecisionKind; label: string }[] = [
  { value: 'location', label: 'Where we live' },
  { value: 'lifestyle', label: 'How we live' },
  { value: 'healthcare', label: 'Healthcare path' },
  { value: 'money', label: 'Money' },
  { value: 'exclusion', label: 'Not for us' },
];

export function kindLabel(kind: DecisionKind): string {
  return KINDS.find((k) => k.value === kind)?.label ?? kind;
}

export function affectsLabel(plan: Plan, d: Decision): string {
  const parts: string[] = [];
  if (d.leverId) parts.push(`lever ${d.leverId}`);
  for (const a of d.affects) {
    const list = (plan as unknown as Record<string, unknown>)[a.entity];
    const found = Array.isArray(list) ? (list as { id: string; label?: string }[]).find((x) => x.id === a.id) : undefined;
    parts.push(`${wordLabel(a.entity)}: ${found?.label ? tidyLabel(found.label) : a.id}`);
  }
  if (d.kind === 'location' && parts.length === 0) parts.push('relocations and the no-income-tax probe');
  if (d.kind === 'healthcare' && parts.length === 0) parts.push('plan tier and supplemental rows');
  return parts.length ? parts.join('; ') : 'nothing specific';
}

export function DecisionsPanel({ plan }: { plan: Plan }) {
  const store = useStore();
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<DecisionKind>('lifestyle');
  const [statement, setStatement] = useState('');
  const [rationale, setRationale] = useState('');

  const add = () => {
    if (statement.trim() === '') return;
    store.recordDecision({ planId: plan.id, kind, statement: statement.trim(), ...(rationale.trim() ? { rationale: rationale.trim() } : {}), source: { kind: 'form' } });
    setStatement('');
    setRationale('');
    setAdding(false);
  };

  return (
    <section className="card" data-testid="panel-decisions" aria-labelledby="decisions-title">
      <div className="panel-head">
        <h3 id="decisions-title">Decisions</h3>
        {!adding && (
          <button type="button" className="btn secondary" onClick={() => setAdding(true)} data-testid="decision-add">
            Add a decision
          </button>
        )}
      </div>
      <p className="muted">Choices you have made. The changes above and the open questions keep these fixed.</p>
      {adding && (
        <div className="card tint" data-testid="decision-form">
          <div className="field">
            <label htmlFor="decision-kind">Kind</label>
            <select id="decision-kind" value={kind} onChange={(e) => setKind(e.target.value as DecisionKind)}>
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="decision-statement">Decision</label>
            <input id="decision-statement" type="text" value={statement} onChange={(e) => setStatement(e.target.value)} placeholder="We decided not to sell the condo" />
          </div>
          <div className="field">
            <label htmlFor="decision-rationale">Why (optional)</label>
            <input id="decision-rationale" type="text" value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </div>
          <div className="inline">
            <button type="button" className="btn" onClick={add} disabled={statement.trim() === ''} data-testid="decision-save">
              Save decision
            </button>
            <button type="button" className="btn quiet" onClick={() => setAdding(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {plan.decisions.length === 0 && <p className="muted">No decisions recorded yet.</p>}
      <ul className="decision-list" data-testid="decision-list">
        {plan.decisions.map((d) => (
          <DecisionItem key={d.id} plan={plan} decision={d} />
        ))}
      </ul>
    </section>
  );
}

function DecisionItem({ plan, decision }: { plan: Plan; decision: Decision }) {
  const store = useStore();
  const [editing, setEditing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [statement, setStatement] = useState(decision.statement);
  const [rationale, setRationale] = useState(decision.rationale ?? '');
  const [kind, setKind] = useState<DecisionKind>(decision.kind);

  const save = () => {
    store.updateDecision(plan.id, decision.id, { statement: statement.trim(), rationale: rationale.trim(), kind });
    setEditing(false);
  };

  return (
    <li className="decision-item" data-testid="decision-item" data-decision-id={decision.id}>
      {!editing ? (
        <>
          <div className="inline">
            <span className="pill">{kindLabel(decision.kind)}</span>
            <strong data-role="statement">{decision.statement}</strong>
          </div>
          {decision.rationale && <p className="muted">{decision.rationale}</p>}
          <p className="muted">
            Affects: {affectsLabel(plan, decision)}. Made {decision.madeOn}.
          </p>
          <div className="inline">
            <button type="button" className="btn quiet" onClick={() => setEditing(true)} data-action="edit">
              Edit
            </button>
            {!confirming ? (
              <button type="button" className="btn quiet" onClick={() => setConfirming(true)} data-action="delete">
                Delete
              </button>
            ) : (
              <>
                <span>Delete this decision? The levers panel will offer the alternatives again.</span>
                <button type="button" className="btn danger" onClick={() => store.deleteDecision(plan.id, decision.id)} data-action="confirm-delete">
                  Yes, delete
                </button>
                <button type="button" className="btn quiet" onClick={() => setConfirming(false)}>
                  Keep it
                </button>
              </>
            )}
          </div>
        </>
      ) : (
        <div>
          <div className="field">
            <label htmlFor={`k-${decision.id}`}>Kind</label>
            <select id={`k-${decision.id}`} value={kind} onChange={(e) => setKind(e.target.value as DecisionKind)}>
              {KINDS.map((k) => (
                <option key={k.value} value={k.value}>
                  {k.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor={`s-${decision.id}`}>Decision</label>
            <input id={`s-${decision.id}`} type="text" value={statement} onChange={(e) => setStatement(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor={`r-${decision.id}`}>Why</label>
            <input id={`r-${decision.id}`} type="text" value={rationale} onChange={(e) => setRationale(e.target.value)} />
          </div>
          <div className="inline">
            <button type="button" className="btn" onClick={save} data-action="save">
              Save
            </button>
            <button type="button" className="btn quiet" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
