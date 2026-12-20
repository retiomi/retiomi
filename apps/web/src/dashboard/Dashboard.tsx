// The dashboard (D6): headline row, coverage map, charts, levers, decisions, open questions. Scoped by topic.
// Order: the headline row first (docs/design.md 4.1), then what the plan knows and still needs (the coverage map), then
// the charts. In the default workspace width the first chart sits below the fold either way (4.4), so coverage goes first.
import { BenchmarkPanel } from './Benchmark.js';
import { GuardrailsPanel } from './Guardrails.js';
import { useState } from 'react';
import type { LeversResult, MonteCarloResult, Plan } from '@planner/engine';
import { useLevers, useMonteCarlo, useRun, type Entry } from '../analytics/provider.js';
import type { TopicId } from '../state/topics.js';
import type { RunResult } from '../worker/protocol.js';
import { CoverageMap, TopicCoverageStrip } from './Coverage.js';
import { openToAdd } from '../forms/navigation.js';
import { HeadlineCards } from './HeadlineCards.js';
import { DecisionsPanel } from './DecisionsPanel.js';
import { LeversPanel, useOpenTiers } from './LeversPanel.js';
import { OpenQuestionsPanel } from './OpenQuestions.js';
import { ExpensesPanel, HealthcarePanel, IncomeVsExpensesPanel, MilestonesPanel, NetWorthPanel, RibbonPanel } from './Panels.js';
import { SanityLine } from './SanityLine.js';
import { WhyPanel } from './WhyPanel.js';
import { MoneyLastsPanel } from './MoneyLasts.js';

export interface DashboardProps {
  plan: Plan;
  topic: TopicId;
  onScenario: (planId: string) => void;
  /** Which sections to draw, in place of the topic's default set (the plan panel's analysis sections). */
  sections?: string[];
}

/** Which dashboard sections a topic shows beneath its form. Summary shows everything. */
export function sectionsFor(topic: TopicId): Set<string> {
  switch (topic) {
    case 'summary':
      return new Set(['headlines', 'money-lasts', 'coverage', 'net-worth', 'benchmark', 'guardrails', 'income-expenses', 'expenses', 'ribbon', 'healthcare', 'milestones', 'levers', 'decisions', 'questions']);
    case 'household':
      return new Set(['headlines', 'topic-coverage', 'milestones', 'questions']);
    case 'accounts':
      return new Set(['headlines', 'topic-coverage', 'net-worth', 'levers']);
    case 'home':
      return new Set(['headlines', 'topic-coverage', 'net-worth']);
    case 'debts':
      return new Set(['topic-coverage']);
    case 'income':
      return new Set(['topic-coverage', 'income-expenses', 'milestones']);
    case 'expenses':
      return new Set(['topic-coverage', 'expenses', 'income-expenses']);
    case 'healthcare':
      return new Set(['topic-coverage', 'healthcare']);
    case 'live-travel':
      return new Set(['topic-coverage', 'ribbon', 'expenses']);
    case 'money-flows':
      return new Set(['topic-coverage', 'net-worth', 'benchmark', 'guardrails', 'levers']);
    case 'estate':
      return new Set(['headlines', 'topic-coverage', 'decisions']);
    case 'assumptions':
      return new Set(['headlines', 'topic-coverage', 'net-worth', 'questions']);
    case 'scenarios':
      return new Set([]);
  }
}

export function Dashboard({ plan, topic, onScenario, sections }: DashboardProps) {
  const band = plan.assumptions.forecastMode;
  const run = useRun(plan, band, false);
  const mc = useMonteCarlo(plan, band);
  const show = sections ? new Set(sections) : sectionsFor(topic);
  // held above the loading state, which unmounts the body while an edit re-runs the plan
  const [why, setWhy] = useState(false);
  const openTiers = useOpenTiers();

  // A new plan has nobody in it yet: say what the projection needs instead of showing the engine's refusal.
  if (plan.household.people.length === 0) {
    return (
      <div data-testid="dashboard-empty">
        <section className="card empty-start" aria-labelledby="empty-start-title">
          <h3 id="empty-start-title">Your projection appears here</h3>
          <p>It needs at least one person: when they were born and when they plan to stop working. Tell the assistant in a sentence, or add them yourself.</p>
          <button type="button" className="btn" onClick={() => openToAdd('household.people')} data-action="add-first-person">
            Add a person
          </button>
        </section>
        {show.has('coverage') && <CoverageMap plan={plan} />}
      </div>
    );
  }
  if (run.status === 'loading') {
    return (
      <div className="card" data-testid="dashboard-loading" aria-busy="true">
        Running the projection for {plan.name}.
      </div>
    );
  }
  if (run.status === 'error') {
    return (
      <div className="card banner alert" role="alert" data-testid="dashboard-error">
        The projection cannot be computed, so no figure is shown: {run.error}
      </div>
    );
  }
  // Levers are priced only where the levers panel shows; elsewhere the headline row goes without the lever line.
  return show.has('levers') ? <WithLevers {...{ plan, mc, show, topic, onScenario, why, setWhy, openTiers }} run={run.value} runMs={run.ms} /> : <Body {...{ plan, mc, show, topic, onScenario, why, setWhy, openTiers }} run={run.value} runMs={run.ms} />;
}

interface BodyProps {
  plan: Plan;
  run: RunResult;
  runMs: number;
  mc: Entry<MonteCarloResult>;
  show: Set<string>;
  topic: TopicId;
  onScenario: (planId: string) => void;
  levers?: Entry<LeversResult>;
  why: boolean;
  setWhy: (open: boolean) => void;
  openTiers: [Set<string>, (id: string) => void];
}

function WithLevers(props: BodyProps) {
  const levers = useLevers(props.plan, props.plan.assumptions.forecastMode);
  return <Body {...props} levers={levers} />;
}

function Body({ plan, run: r, runMs, mc, show, topic, onScenario, levers, why, setWhy, openTiers }: BodyProps) {
  const deflator = plan.assumptions.deflator;
  const chance = mc.status === 'ready' ? mc.value.successRatePct : null;
  const netWorthToday = deflator === 'lived' ? r.summary.netWorth.todayLived : r.summary.netWorth.today;
  return (
    <div className="dashboard" data-testid="dashboard" data-plan={plan.id} data-run-ms={Math.round(runMs)}>
      {show.has('headlines') && (
        <>
          <HeadlineCards plan={plan} run={r} mc={mc} levers={levers} onWhy={() => setWhy(true)} />
          {why && <WhyPanel run={r} onClose={() => setWhy(false)} />}
        </>
      )}
      {show.has('money-lasts') && <MoneyLastsPanel plan={plan} run={r} mc={mc} />}
      {show.has('topic-coverage') && <TopicCoverageStrip plan={plan} topic={topic} />}
      {show.has('coverage') && <CoverageMap plan={plan} />}
      {show.has('net-worth') && <NetWorthPanel plan={plan} run={r} mc={mc} deflator={deflator} />}
      {show.has('benchmark') && <BenchmarkPanel plan={plan} run={r} mc={mc} />}
      {show.has('guardrails') && <GuardrailsPanel plan={plan} run={r} />}
      {show.has('income-expenses') && <IncomeVsExpensesPanel plan={plan} run={r} deflator={deflator} />}
      {show.has('expenses') && <ExpensesPanel plan={plan} run={r} deflator={deflator} />}
      {show.has('ribbon') && <RibbonPanel run={r} />}
      {show.has('healthcare') && <HealthcarePanel plan={plan} run={r} />}
      {show.has('milestones') && <MilestonesPanel plan={plan} run={r} />}
      {show.has('levers') && <LeversPanel plan={plan} levers={levers} baseline={{ netWorthToday, chancePct: chance }} openTiers={openTiers} onScenario={onScenario} />}
      {show.has('decisions') && <DecisionsPanel plan={plan} />}
      {show.has('questions') && <OpenQuestionsPanel plan={plan} />}
      {show.has('headlines') && <SanityLine sanity={r.projection.sanity} />}
    </div>
  );
}
