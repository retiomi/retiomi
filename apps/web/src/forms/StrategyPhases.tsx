// Strategy phases edited field by field (Decision 85): each slot's timeline as a list of phases, each with when it
// starts and the policy it runs with that policy's own numbers. The draft is checked by the engine's
// strategyProblems as it is typed; saving goes through the same propose + commit path as every other edit, and
// nothing is saved while a problem stands. The comparison above it still prices presets; this is for the household
// that wants its own timeline.
import { useId, useState } from 'react';
import {
  BRACKET_FILL_RATES,
  DEFAULT_CLIMB_MARGIN_PCT,
  MAX_CLIMB_MARGIN_PCT,
  DEFAULT_GUARDRAILS,
  DEFAULT_INCOME_CEILING,
  DEFAULT_SPEND_DOWN_GUARDRAIL,
  policyLabel,
  strategyProblems,
  type PhaseStart,
  type Plan,
  type SpendingPolicy,
  type Strategy,
  type StrategyPhase,
  type StrategyProblem,
  type WithdrawalPolicy,
} from '@planner/engine';
import { formatMoneyInput, parseMoneyInput } from '../format/money.js';
import { personLabel } from '../format/plan.js';
import { useStore } from '../state/hooks.js';

type Slot = 'withdrawal' | 'spending';
type AnyPolicy = WithdrawalPolicy | SpendingPolicy;

const START_KINDS: { value: PhaseStart['kind']; label: string }[] = [
  { value: 'start', label: 'From the start of the plan' },
  { value: 'retirement', label: "From someone's retirement" },
  { value: 'age', label: 'From an age' },
  { value: 'date', label: 'From a year' },
];

const POLICY_KINDS: Record<Slot, { value: AnyPolicy['kind']; label: string }[]> = {
  withdrawal: [
    { value: 'order', label: 'Tax order' },
    { value: 'proportional', label: 'Proportional' },
    { value: 'bracket', label: 'Fill a tax bracket' },
    { value: 'incomeCeiling', label: 'Keep income under the premium-credit limit' },
  ],
  spending: [
    { value: 'budget', label: 'Budget as written' },
    { value: 'guardrails', label: 'Guardrails' },
    { value: 'target', label: 'Spend down by an age' },
  ],
};

function newPolicy(kind: AnyPolicy['kind'], plan: Plan): AnyPolicy {
  switch (kind) {
    case 'bracket':
      return { kind, bracketTopPct: 22 };
    case 'incomeCeiling':
      return { ...DEFAULT_INCOME_CEILING };
    case 'guardrails':
      return { ...DEFAULT_GUARDRAILS };
    case 'target':
      return { kind, personId: plan.household.people[0]?.id ?? '', age: Math.min(85, plan.household.people[0]?.longevityAge ?? 85), floorToday: 0 };
    default:
      return { kind } as AnyPolicy;
  }
}

function newStart(kind: PhaseStart['kind'], plan: Plan): PhaseStart {
  const first = plan.household.people[0];
  switch (kind) {
    case 'start':
      return { kind };
    case 'retirement':
      return { kind, personId: first?.id ?? '' };
    case 'age':
      return { kind, personId: first?.id ?? '', age: 70 };
    case 'date':
      return { kind, at: { year: first ? first.retirement.year + 1 : 2030, month: 1 } };
  }
}

function nextId(prefix: string, phases: readonly { id: string }[]): string {
  let n = phases.length + 1;
  while (phases.some((p) => p.id === `${prefix}-${n}`)) n++;
  return `${prefix}-${n}`;
}

/** A number box that keeps what is typed ("1." stays "1.") and hands up a number, NaN when it is not one. */
function NumberBox({ id, value, onChange, width = 'w-short', money }: { id: string; value: number; onChange: (v: number) => void; width?: string; money?: boolean }) {
  const shown = (v: number) => (Number.isFinite(v) ? (money ? formatMoneyInput(String(v)) : String(v)) : '');
  const [text, setText] = useState(shown(value));
  const [last, setLast] = useState(value);
  if (value !== last && !(Number.isNaN(value) && Number.isNaN(last))) {
    setLast(value);
    setText(shown(value));
  }
  return (
    <span className={`control ${money ? 'money' : 'year'} ${width}`} data-control={money ? 'money' : undefined}>
      {money && (
        <span className="prefix" aria-hidden="true">
          $
        </span>
      )}
      <input
        id={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        onChange={(e) => {
          const t = money ? formatMoneyInput(e.target.value) : e.target.value;
          setText(t);
          const v = t.trim() === '' ? NaN : money ? (parseMoneyInput(t) ?? NaN) : Number(t);
          setLast(v);
          onChange(v);
        }}
      />
    </span>
  );
}

function Problems({ list }: { list: StrategyProblem[] }) {
  if (list.length === 0) return null;
  return (
    <ul className="error small" data-role="phase-problems">
      {list.map((p, i) => (
        <li key={i} data-field={p.field}>
          {p.message}
        </li>
      ))}
    </ul>
  );
}

function PersonSelect({ id, value, plan, onChange }: { id: string; value: string; plan: Plan; onChange: (v: string) => void }) {
  const people = plan.household.people;
  return (
    <span className="control select">
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        {!people.some((p) => p.id === value) && <option value={value}>Someone no longer in the plan</option>}
        {people.map((p, i) => (
          <option key={p.id} value={p.id}>
            {personLabel(p, i)}
          </option>
        ))}
      </select>
    </span>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}

function StartFields({ start, plan, onChange, uid }: { start: PhaseStart; plan: Plan; onChange: (s: PhaseStart) => void; uid: string }) {
  return (
    <div className="field-pair">
      <Field id={`${uid}-start`} label="Starts">
        <span className="control select">
          <select id={`${uid}-start`} value={start.kind} onChange={(e) => onChange(newStart(e.target.value as PhaseStart['kind'], plan))} data-field="start-kind">
            {START_KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </span>
      </Field>
      {(start.kind === 'retirement' || start.kind === 'age') && (
        <Field id={`${uid}-who`} label="Whose">
          <PersonSelect id={`${uid}-who`} value={start.personId} plan={plan} onChange={(personId) => onChange({ ...start, personId })} />
        </Field>
      )}
      {start.kind === 'age' && (
        <Field id={`${uid}-age`} label="Age">
          <NumberBox id={`${uid}-age`} value={start.age} onChange={(age) => onChange({ ...start, age })} />
        </Field>
      )}
      {start.kind === 'date' && (
        <Field id={`${uid}-year`} label="January of">
          <NumberBox id={`${uid}-year`} value={start.at.year} onChange={(year) => onChange({ ...start, at: { year, month: 1 } })} />
        </Field>
      )}
    </div>
  );
}

const GUARDRAIL_FIELDS: [keyof Omit<Extract<SpendingPolicy, { kind: 'guardrails' }>, 'kind'>, string][] = [
  ['upperPct', 'Cut when the withdrawal rate rises more than (%)'],
  ['cutPct', 'Cut by (%)'],
  ['maxCutPct', 'Never cut more than (%)'],
  ['lowerPct', 'Raise when the rate falls more than (%)'],
  ['raisePct', 'Raise by (%)'],
  ['maxRaisePct', 'Never raise more than (%)'],
];

function PolicyFields({ slot, policy, plan, onChange, uid }: { slot: Slot; policy: AnyPolicy; plan: Plan; onChange: (p: AnyPolicy) => void; uid: string }) {
  return (
    <>
      <Field id={`${uid}-policy`} label={slot === 'withdrawal' ? 'Draw savings by' : 'Spend by'}>
        <span className="control select">
          <select id={`${uid}-policy`} value={policy.kind} onChange={(e) => onChange(newPolicy(e.target.value as AnyPolicy['kind'], plan))} data-field="policy-kind">
            {POLICY_KINDS[slot].map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </span>
      </Field>
      {policy.kind === 'bracket' && (
        <Field id={`${uid}-bracket`} label="Up to the top of the bracket">
          <span className="control select">
            <select id={`${uid}-bracket`} value={policy.bracketTopPct} onChange={(e) => onChange({ ...policy, bracketTopPct: Number(e.target.value) })} data-field="bracket">
              {BRACKET_FILL_RATES.map((r) => (
                <option key={r} value={r}>
                  {r}%
                </option>
              ))}
            </select>
          </span>
        </Field>
      )}
      {policy.kind === 'incomeCeiling' && (
        <>
          <div className="field-pair wrap">
            <Field id={`${uid}-ceiling-pct`} label="Ceiling, % of the poverty level">
              <NumberBox id={`${uid}-ceiling-pct`} value={policy.fplPct} onChange={(fplPct) => onChange({ ...policy, fplPct })} />
            </Field>
            <Field id={`${uid}-ceiling-margin`} label="Stay under it by, today's dollars">
              <NumberBox id={`${uid}-ceiling-margin`} value={policy.marginToday} money width="w-money" onChange={(marginToday) => onChange({ ...policy, marginToday })} />
            </Field>
          </div>
          <p className="muted">Only in years someone buys marketplace cover; other years follow the tax order. The premium credit is lost above 400% under current law.</p>
          <div className="field">
            <label className="check" htmlFor={`${uid}-climb`}>
              <input
              id={`${uid}-climb`}
              type="checkbox"
              checked={policy.climb !== false}
              onChange={(e) => {
                // on is the absent field, so a phase left at the defaults is stored as it always was (Decision 107)
                const { climb: _climb, ...rest } = policy;
                if (e.target.checked) return onChange(rest);
                // a margin that could not be saved is not kept hidden, where it would block saving unseen
                const { climbMarginPct: pct, ...bare } = rest;
                const valid = pct === undefined || (Number.isFinite(pct) && pct >= 0 && pct <= MAX_CLIMB_MARGIN_PCT);
                onChange({ ...(valid ? rest : bare), climb: false });
              }}
              data-field="climb"
              />
              Lift income over the line where the premium credit starts
            </label>
          </div>
          {policy.climb !== false && (
            <Field id={`${uid}-climb-margin`} label="Go over it by, % of the line">
              <NumberBox
                id={`${uid}-climb-margin`}
                value={policy.climbMarginPct ?? DEFAULT_CLIMB_MARGIN_PCT}
                onChange={(pct) => {
                  const { climbMarginPct: _pct, ...rest } = policy;
                  onChange(pct === DEFAULT_CLIMB_MARGIN_PCT ? rest : { ...rest, climbMarginPct: pct });
                }}
              />
            </Field>
          )}
        </>
      )}
      {policy.kind === 'guardrails' && (
        <div className="field-pair wrap">
          {GUARDRAIL_FIELDS.map(([k, label]) => (
            <Field key={k} id={`${uid}-${k}`} label={label}>
              <NumberBox id={`${uid}-${k}`} value={policy[k]} onChange={(v) => onChange({ ...policy, [k]: v })} />
            </Field>
          ))}
        </div>
      )}
      {policy.kind === 'target' && (
        <>
          <div className="field-pair wrap">
            <Field id={`${uid}-target-who`} label="Whose age">
              <PersonSelect id={`${uid}-target-who`} value={policy.personId} plan={plan} onChange={(personId) => onChange({ ...policy, personId })} />
            </Field>
            <Field id={`${uid}-target-age`} label="By age">
              <NumberBox id={`${uid}-target-age`} value={policy.age} onChange={(age) => onChange({ ...policy, age })} />
            </Field>
            <Field id={`${uid}-target-floor`} label="Leave in savings, today's dollars">
              <NumberBox id={`${uid}-target-floor`} value={policy.floorToday} money width="w-money" onChange={(floorToday) => onChange({ ...policy, floorToday })} />
            </Field>
          </div>
          <div className="field">
            <label className="check">
              <input
                type="checkbox"
                checked={!!policy.guardrail}
                onChange={(e) => {
                  const { guardrail: _drop, ...rest } = policy;
                  onChange(e.target.checked ? { ...rest, guardrail: { ...DEFAULT_SPEND_DOWN_GUARDRAIL } } : rest);
                }}
                data-field="target-guardrail"
              />
              With guardrails when savings fall short
            </label>
          </div>
          {policy.guardrail && (
            <div className="field-pair wrap">
              {(
                [
                  ['triggerPct', 'Cut when savings are short by more than (%)'],
                  ['cutPct', 'Cut by (%)'],
                  ['maxCutPct', 'Never cut more than (%)'],
                ] as const
              ).map(([k, label]) => (
                <Field key={k} id={`${uid}-g-${k}`} label={label}>
                  <NumberBox id={`${uid}-g-${k}`} value={policy.guardrail![k]} onChange={(v) => onChange({ ...policy, guardrail: { ...policy.guardrail!, [k]: v } })} />
                </Field>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

function SlotEditor({ slot, title, fallback, phases, plan, problems, onChange }: { slot: Slot; title: string; fallback: string; phases: StrategyPhase<AnyPolicy>[]; plan: Plan; problems: StrategyProblem[]; onChange: (p: StrategyPhase<AnyPolicy>[]) => void }) {
  const uid = useId();
  const set = (i: number, ph: StrategyPhase<AnyPolicy>) => onChange(phases.map((p, j) => (j === i ? ph : p)));
  return (
    <fieldset className="phase-slot" data-slot={slot}>
      <legend>{title}</legend>
      {phases.length === 0 && <p className="muted">{fallback} throughout.</p>}
      {phases.length > 0 && !phases.some((p) => p.start.kind === 'start') && <p className="muted small">{fallback} until the first phase starts.</p>}
      <ol className="phase-list">
        {phases.map((ph, i) => (
          <li key={ph.id} className="phase-item" data-phase={ph.id}>
            <StartFields start={ph.start} plan={plan} uid={`${uid}-${i}`} onChange={(start) => set(i, { ...ph, start })} />
            <PolicyFields slot={slot} policy={ph.policy} plan={plan} uid={`${uid}-${i}`} onChange={(policy) => set(i, { ...ph, policy })} />
            <Problems list={problems.filter((p) => p.index === i)} />
            <button type="button" className="btn quiet" onClick={() => onChange(phases.filter((_, j) => j !== i))} data-action="remove-phase">
              Remove this phase
            </button>
          </li>
        ))}
      </ol>
      <Problems list={problems.filter((p) => p.index < 0)} />
      <button
        type="button"
        className="btn quiet"
        onClick={() => onChange([...phases, { id: nextId(slot === 'withdrawal' ? 'w' : 's', phases), start: phases.length === 0 ? { kind: 'start' } : newStart('age', plan), policy: newPolicy(slot === 'withdrawal' ? 'order' : 'budget', plan) }])}
        data-action="add-phase"
      >
        Add a phase
      </button>
    </fieldset>
  );
}

/** The plan's strategy without empty slots, or undefined when nothing is left: what the plan stores. */
export function tidyStrategy(s: Strategy): Strategy | undefined {
  const out: Strategy = {};
  if (s.withdrawal?.length) out.withdrawal = s.withdrawal;
  if (s.spending?.length) out.spending = s.spending;
  return out.withdrawal || out.spending ? out : undefined;
}

export function StrategyPhases({ plan, onDone }: { plan: Plan; onDone: () => void }) {
  const store = useStore();
  const [draft, setDraft] = useState<Strategy>(() => structuredClone(plan.strategy ?? {}));
  const problems = strategyProblems(draft, plan);
  const changed = JSON.stringify(tidyStrategy(draft) ?? null) !== JSON.stringify(plan.strategy ?? null);

  const save = () => {
    const next = tidyStrategy(draft);
    const words = [...(next?.withdrawal ?? []), ...(next?.spending ?? [])].map((p) => policyLabel(p.policy)).join(', ') || 'tax order and budget as written';
    const id = store.propose({ planId: plan.id, title: `Strategy: ${words}`, changes: [{ path: 'strategy', label: 'strategy', old: plan.strategy, new: next }], source: { kind: 'form' }, impact: 'high' });
    store.commit(id);
    onDone();
  };

  return (
    <div className="form phase-editor" data-testid="strategy-phases">
      <p className="muted">Each phase runs from the January after it starts until a later phase takes over. When two start in the same year, the one lower in the list runs.</p>
      <SlotEditor slot="withdrawal" title="Withdrawals" fallback="Tax order" phases={(draft.withdrawal ?? []) as StrategyPhase<AnyPolicy>[]} plan={plan} problems={problems.filter((p) => p.slot === 'withdrawal')} onChange={(w) => setDraft({ ...draft, withdrawal: w as StrategyPhase<WithdrawalPolicy>[] })} />
      <SlotEditor slot="spending" title="Spending" fallback="Budget as written" phases={(draft.spending ?? []) as StrategyPhase<AnyPolicy>[]} plan={plan} problems={problems.filter((p) => p.slot === 'spending')} onChange={(sp) => setDraft({ ...draft, spending: sp as StrategyPhase<SpendingPolicy>[] })} />
      <div className="actions">
        <button type="button" className="btn primary" onClick={save} disabled={!changed || problems.length > 0} data-action="save-phases">
          Save the phases
        </button>
        <button type="button" className="btn quiet" onClick={onDone} data-action="cancel-phases">
          Cancel
        </button>
      </div>
      {problems.length > 0 && <p className="muted small" data-role="cannot-save">Fix the phases marked above to save.</p>}
    </div>
  );
}
