// The form side of each topic: the registry's entities for the topic, plus the special cases (the assumptions page,
// the fill-to-bracket helper, the six-things checklist). On a topic switch, a card committed in the last minute
// that touched this topic points the forms at the row it changed.
import { useEffect, useState } from 'react';
import { CONTRACT_HOUSEHOLDS, type Plan } from '@planner/engine';
import { usePacks } from '../packs/context.js';
import { useStore } from '../state/hooks.js';
import type { TopicId } from '../state/topics.js';
import { InflationTable, ReturnTable } from './AssumptionTables.js';
import { EntityList } from './EntityList.js';
import { FillToBracket } from './FillToBracket.js';
import { HealthcareCosts } from './HealthcareCosts.js';
import { Form } from './Form.js';
import { SpendDown } from './SpendDown.js';
import { Strategies } from './Strategies.js';
import { Downturns } from './Downturns.js';
import { highlightPath, recentCardTarget } from './navigation.js';
import { inflationPresetChanges, returnPresetChanges } from './presets.js';
import { entitiesForTopic, entityByKey, type FieldDef } from './registry.js';

export interface TopicFormsProps {
  plan: Plan;
  topic: TopicId;
  /** The checklist's topic links; omitted where the list is read-only. */
  onSelectTopic?: ((topic: TopicId) => void) | undefined;
}

/** When the topic opens, land on whatever a recent card changed there. */
function useRecentCard(plan: Plan, topic: TopicId) {
  const store = useStore();
  useEffect(() => {
    const path = recentCardTarget(store.getState().history, plan.id, topic, Date.now());
    if (path) highlightPath(path);
    // only on a topic switch: a later commit on the same topic must not yank the form around
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topic, plan.id]);
}

export function TopicForms({ plan, topic, onSelectTopic }: TopicFormsProps) {
  useRecentCard(plan, topic);
  // The summary's coverage map (dashboard/Coverage.tsx) replaced the six-things checklist.
  if (topic === 'summary') return null;
  if (topic === 'scenarios') return <ScenarioForm plan={plan} />;
  if (topic === 'assumptions') return <AssumptionsForm plan={plan} />;
  const defs = entitiesForTopic(topic);
  return (
    <div data-testid={`topic-forms-${topic}`} className="topic-forms">
      {defs.map((d) => (
        <EntityList key={d.key} plan={plan} def={d} />
      ))}
      {topic === 'money-flows' && <Strategies plan={plan} />}
      {topic === 'money-flows' && <SpendDown plan={plan} />}
      {topic === 'money-flows' && <Downturns plan={plan} />}
      {topic === 'money-flows' && <FillToBracket plan={plan} />}
      {topic === 'healthcare' && <HealthcareCosts plan={plan} />}
    </div>
  );
}

function ScenarioForm({ plan }: { plan: Plan }) {
  const store = useStore();
  const def = entityByKey('plan');
  return (
    <section className="card" data-testid="scenario-form">
      <h3>This scenario</h3>
      <Form plan={plan} basePath="" entityLabel="Scenario" fields={def.fields} />
      <p className="muted">{plan.parentId ? 'A fork. It started as a copy of another scenario and now stands on its own.' : 'The baseline. Forks start as copies of it.'}</p>
      <button
        type="button"
        className="btn secondary"
        onClick={() => {
          const id = store.forkScenario(plan.id, `${plan.name} (copy)`);
          store.setActivePlan(id);
        }}
        data-action="fork"
      >
        Fork a new scenario from this one
      </button>
      <ExamplePicker />
    </section>
  );
}

/** Decision 71: start a new scenario from one of the contract households. It copies the example into a scenario of
 *  its own and switches to it; no existing scenario changes. */
export function ExamplePicker() {
  const store = useStore();
  const [pick, setPick] = useState(CONTRACT_HOUSEHOLDS[0]!.id);
  const chosen = CONTRACT_HOUSEHOLDS.find((h) => h.id === pick)!;
  return (
    <div className="example-picker" data-testid="example-picker">
      <h4>Start from an example</h4>
      <p className="muted">A made-up household, already filled in. It opens as a new scenario of its own; your other scenarios stay as they are.</p>
      <div className="field">
        <label htmlFor="example-pick">Example</label>
        <span className="control select">
          <select id="example-pick" value={pick} onChange={(e) => setPick(e.target.value)} data-testid="example-select">
            {CONTRACT_HOUSEHOLDS.map((h) => (
              <option key={h.id} value={h.id}>
                {h.title}
              </option>
            ))}
          </select>
        </span>
        <span className="help muted" data-testid="example-summary">{chosen.summary}</span>
      </div>
      <button
        type="button"
        className="btn secondary"
        onClick={() => {
          const id = store.addScenario(chosen.plan(), `Example: ${chosen.title}`);
          store.setActivePlan(id);
        }}
        data-action="start-from-example"
      >
        Open this example as a new scenario
      </button>
    </div>
  );
}

function AssumptionsForm({ plan }: { plan: Plan }) {
  const store = useStore();
  const { resolver } = usePacks();
  const def = entityByKey('assumptions');
  const pick = (...paths: string[]): FieldDef[] => paths.map((p) => def.fields.find((f) => f.path === p)).filter((f): f is FieldDef => f !== undefined);
  const onChange = (field: FieldDef, value: unknown): boolean => {
    try {
      if (field.path === 'inflationProfile.preset') {
        const r = inflationPresetChanges(plan, resolver, value as 'lived' | 'official' | 'custom');
        store.edit(plan.id, `Inflation preset: ${String(value)}`, r.changes, { kind: 'form', ...(r.basis.length ? { quote: r.basis.join('; ') } : {}) }, 'high');
        return true;
      }
      if (field.path === 'returnProfile.preset') {
        const r = returnPresetChanges(plan, resolver, value as 'reference' | 'custom');
        store.edit(plan.id, `Return preset: ${String(value)}`, r.changes, { kind: 'form', ...(r.basis.length ? { quote: r.basis.join('; ') } : {}) }, 'high');
        return true;
      }
    } catch (error) {
      // surface loudly: the form shows the engine/pack message rather than silently keeping the old value
      alert(error instanceof Error ? error.message : String(error));
      return true;
    }
    return false;
  };
  const rates = pick('inflationProfile.ratesPct')[0]!;
  return (
    <div data-testid="topic-forms-assumptions" className="topic-forms">
      <section className="card form-card">
        <h3>Assumptions for {plan.name}</h3>
        <p className="muted">These rates belong to this scenario alone. Every other scenario keeps its own.</p>
        <Form plan={plan} basePath="assumptions" entityLabel="Assumptions" fields={pick('forecastMode', 'deflator', 'inflationProfile.preset')} onChange={onChange} flat />
      </section>
      <section className="card form-card" data-testid="assumptions-inflation">
        <h3>Inflation</h3>
        <InflationTable plan={plan} id="assumptions-inflationProfile-ratesPct" field={rates} />
        <Form plan={plan} basePath="assumptions" entityLabel="Assumptions" fields={pick('inflationProfile.benefitColaPct', 'inflationProfile.housingAppreciationPct')} flat />
      </section>
      <section className="card form-card" data-testid="assumptions-returns">
        <h3>Investment returns</h3>
        <Form plan={plan} basePath="assumptions" entityLabel="Assumptions" fields={pick('returnProfile.preset')} onChange={onChange} flat />
        <ReturnTable plan={plan} id="assumptions-returnProfile" />
      </section>
      <section className="card form-card">
        <details className="advanced more-options">
          <summary>Simulation settings</summary>
          <Form plan={plan} basePath="assumptions" entityLabel="Assumptions" fields={pick('monteCarloPaths', 'monteCarloSeed')} flat />
        </details>
      </section>
      <EntityList plan={plan} def={entityByKey('packOverrides')} />
    </div>
  );
}
