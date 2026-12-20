// The goals an entry serves, on the entry's own form (Decision 56): one chip per goal with an × that unlinks it, and a
// select that links one more. The assistant makes the links when it proposes the entry; this is where the household
// corrects them. Each change commits through store.edit like any other form edit.
import type { Plan } from '@planner/engine';
import { useStore } from '../state/hooks.js';
import { backingTarget, goalsBackedBy, linkAt, setGoalsFor } from '../state/goal-links.js';

export function GoalChips({ plan, basePath, entityLabel }: { plan: Plan; basePath: string; entityLabel: string }) {
  const store = useStore();
  const goals = plan.goals ?? [];
  const target = backingTarget(basePath);
  const link = target && target.itemPath === basePath ? linkAt(plan, basePath) : null;
  if (!link || goals.length === 0) return null;
  const linked = goalsBackedBy(plan, link);
  const rest = goals.filter((g) => !linked.includes(g.id));
  const set = (ids: string[]) => {
    const changes = setGoalsFor(plan, link, ids, 'Backed by');
    if (changes.length > 0) store.edit(plan.id, `${entityLabel}: goals it serves`, changes);
  };
  const id = `${basePath.replace(/[^a-zA-Z0-9_-]/g, '-')}-goals`;
  return (
    <div className="field goal-chips" data-testid="goal-chips">
      <label htmlFor={id}>Serves goals</label>
      {linked.length > 0 && (
        <ul className="chips">
          {linked.map((gid) => {
            const g = goals.find((x) => x.id === gid)!;
            return (
              <li key={gid} className="chip" data-goal={gid}>
                <span>{g.statement}</span>
                <button type="button" className="chip-x" onClick={() => set(linked.filter((x) => x !== gid))} data-action="unlink-goal" aria-label={`Unlink ${g.statement}`} title="Unlink">
                  ×
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {rest.length > 0 && (
        <span className="control select">
          <select id={id} value="" onChange={(e) => e.target.value && set([...linked, e.target.value])} data-action="link-goal" aria-label={linked.length > 0 ? 'Link another goal' : 'Link a goal'}>
            <option value="">{linked.length > 0 ? 'Link another goal' : 'Link a goal'}</option>
            {rest.map((g) => (
              <option key={g.id} value={g.id}>
                {g.statement}
              </option>
            ))}
          </select>
        </span>
      )}
    </div>
  );
}
