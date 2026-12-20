// The right-hand panel of the two-panel layout: an overview (headline numbers, how complete the plan is, savings
// each year) and the plan as collapsible sections. Each section's header row carries its total and a small pie of
// how much of it came from the household; opening it shows subsections with their own totals, and each subsection
// lists its items with Change, Remove and Add. Layout A puts the overview above the sections; layout B pins a
// compact overview while the sections scroll beneath it.

import { Claiming } from '../forms/Claiming.js';
import { LazyReports } from '../reports/load.js';
import { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Plan } from '@planner/engine';
import { useMonteCarlo, useRun } from '../analytics/provider.js';
import { Comparison } from '../dashboard/Comparison.js';
import { CoverageMap, TopicCoverageStrip } from '../dashboard/Coverage.js';
import { Dashboard, sectionsFor } from '../dashboard/Dashboard.js';
import { OpenQuestionsPanel, OpenQuestionSync } from '../dashboard/OpenQuestions.js';
import { usePackInsuredHomes, useRegionFacts } from '../packs/useRegionFacts.js';
import { planCoverage } from '../state/coverage.js';
import { backingWords, goalBacking } from '../state/goals.js';
import { useStoreState } from '../state/hooks.js';
import { DecisionsPanel } from '../dashboard/DecisionsPanel.js';
import { HeadlineCards } from '../dashboard/HeadlineCards.js';
import { SanityLine } from '../dashboard/SanityLine.js';
import { WhyPanel } from '../dashboard/WhyPanel.js';
import { MoneyLastsPanel } from '../dashboard/MoneyLasts.js';
import { EntityList } from '../forms/EntityList.js';
import { entityIndexForPath, isFresh, namesCollection, openPath, openToAdd, registerTopicSelector, useOpenTarget } from '../forms/navigation.js';
import { entityByKey } from '../forms/registry.js';
import { TopicForms } from '../forms/TopicForms.js';
import { formatMoney } from '../format/money.js';
import { Guard } from '../layout/Guard.js';
import type { Variant } from '../layout/variant.js';
import { getAtPath } from '../state/paths.js';
import type { TopicId } from '../state/topics.js';
import type { RunResult } from '../worker/protocol.js';
import { CompletionRing, MiniPie, overallKnown } from './CompletionRing.js';
import { ProjectionBars } from './ProjectionBars.js';
import { DebtsChart, MortgageForms } from './Debts.js';
import { planSections, type PlanSection, type SubSection } from './sections.js';


type SectionId = TopicId | 'details' | 'benchmark' | 'reports' | 'levers' | 'decisions' | 'coverage' | 'questions';
const NOT_TOPICS = new Set<SectionId>(['details', 'benchmark', 'reports', 'levers', 'decisions', 'coverage', 'questions']);

export function PlanPanel({
  plan,
  variant,
  onScenario,
  onTopic,
}: {
  plan: Plan;
  variant: Variant;
  onScenario: (id: string) => void;
  onTopic?: (topic: TopicId) => void;
}) {
  const regionFacts = useRegionFacts(plan);
  const insured = usePackInsuredHomes(plan);
  const sections = useMemo(() => planSections(plan, undefined, regionFacts, insured), [plan, regionFacts, insured]);
  const [open, setOpen] = useState<Set<SectionId>>(() => new Set());
  const [last, setLast] = useState<SectionId>('summary');
  const refs = useRef(new Map<SectionId, HTMLElement>());
  useEffect(() => {
    onTopic?.(NOT_TOPICS.has(last) ? 'summary' : (last as TopicId));
  }, [last, onTopic]);

  const reveal = useCallback((id: SectionId) => {
    setOpen((prev) => (prev.has(id) ? prev : new Set(prev).add(id)));
    setLast(id);
    requestAnimationFrame(() => refs.current.get(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  }, []);
  const toggle = (id: SectionId) => {
    setLast(id);
    setOpen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  // openPath from the chat, the coverage list or a card lands here: open the section that owns the path.
  useEffect(() => {
    registerTopicSelector((topic) => reveal(topic === 'summary' ? 'details' : topic));
    return () => registerTopicSelector(null);
  }, [reveal]);

  const register = (id: SectionId) => (el: HTMLElement | null) => {
    if (el) refs.current.set(id, el);
    else refs.current.delete(id);
  };
  const row = (
    id: SectionId,
    label: string,
    figure: ReactNode,
    known: number | null | undefined,
    body: () => ReactNode,
  ) => (
    <Section
      key={id}
      id={id}
      label={label}
      figure={figure}
      known={known}
      open={open.has(id)}
      onToggle={() => toggle(id)}
      sectionRef={register(id)}
    >
      {open.has(id) && <Guard area={label}>{body()}</Guard>}
    </Section>
  );

  const empty = plan.household.people.length === 0;
  const toScenario = (id: string) => {
    onScenario(id);
    reveal('scenarios');
  };
  const missing = useMemo(() => planCoverage(plan, undefined, regionFacts, insured).missing, [plan, regionFacts, insured]);
  const questions = useStoreState(
    (st) => st.openQuestions.filter((q) => q.planId === plan.id && !q.answered).length,
  );
  const overview = empty ? (
    <EmptyStart plan={plan} sections={sections} onOpen={reveal} />
  ) : (
    <Overview plan={plan} sections={sections} variant={variant} onOpen={reveal} />
  );

  return (
    <div
      className={`plan-panel variant-${variant}`}
      data-testid="preview"
      data-topic={last}
      data-variant={variant}
    >
      <GoalsLine plan={plan} onOpen={() => reveal('household')} />
      {variant === 'b' ? (
        <div className="plan-pinned" data-testid="plan-pinned">
          {overview}
        </div>
      ) : (
        overview
      )}
      {/* the evidence first, right under the pinned headline numbers; the savings chart after it (issue 195) */}
      {variant === 'b' && !empty && <MoneyLastsBelowPin plan={plan} />}
      {variant === 'b' && !empty && <ChartBelowPin plan={plan} />}
      <h3 className="plan-sections-title">Your plan</h3>
      <ul className="plan-sections" data-testid="plan-sections">
        {sections.map((s) =>
          row(s.id, s.label, s.figure, s.known, () => <SectionBody plan={plan} section={s} />),
        )}
      </ul>
      <h3 className="plan-sections-title">Results and choices</h3>
      {!empty && <OpenQuestionSync plan={plan} />}
      <ul className="plan-sections" data-testid="analysis-sections">
        {row(
          'coverage',
          "What's missing",
          missing === 0 ? 'Nothing missing' : `${missing} missing`,
          undefined,
          () => (
            <CoverageMap plan={plan} />
          ),
        )}
        {!empty &&
          row(
            'questions',
            'Open questions',
            questions === 0 ? 'None' : `${questions} to confirm`,
            undefined,
            () => <OpenQuestionsPanel plan={plan} />,
          )}
        {!empty &&
          row('details', 'Charts and details', 'Net worth, income, spending, healthcare', undefined, () => (
            <Dashboard
              plan={plan}
              topic="summary"
              onScenario={onScenario}
              sections={['net-worth', 'guardrails', 'income-expenses', 'expenses', 'ribbon', 'healthcare', 'milestones']}
            />
          ))}
        {!empty &&
          row('benchmark', 'Compared with the 4% rule', 'Your plan beside a rule of thumb', undefined, () => (
            <Dashboard plan={plan} topic="summary" onScenario={onScenario} sections={['benchmark']} />
          ))}
        {!empty &&
          row('reports', 'Reports', 'Money flow, spending, net worth, taxes, year by year', undefined, () => (
            <Suspense fallback={<p className="muted" data-testid="reports-loading">Loading the reports</p>}>
              <LazyReports plan={plan} />
            </Suspense>
          ))}
        {!empty &&
          row('levers', 'Ways to improve the plan', 'Changes ranked by effect', undefined, () => (
            <Dashboard plan={plan} topic="summary" onScenario={toScenario} sections={['levers']} />
          ))}
        {row('decisions', 'Decisions', `${plan.decisions.length} made`, undefined, () => (
          <DecisionsPanel plan={plan} />
        ))}
        {row('scenarios', 'Scenarios', plan.name, undefined, () => (
          <>
            <TopicForms plan={plan} topic="scenarios" />
            <Comparison />
          </>
        ))}
      </ul>
    </div>
  );
}

function Section({
  id,
  label,
  figure,
  known,
  open,
  onToggle,
  sectionRef,
  children,
}: {
  id: SectionId;
  label: string;
  figure: ReactNode;
  known: number | null | undefined;
  open: boolean;
  onToggle: () => void;
  sectionRef: (el: HTMLElement | null) => void;
  children: ReactNode;
}) {
  const bodyId = `section-body-${id}`;
  return (
    <li className={`plan-section${open ? ' open' : ''}`} data-section={id} ref={sectionRef}>
      <button
        type="button"
        className="section-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={onToggle}
        data-action="toggle-section"
      >
        <span className="chev" aria-hidden="true" />
        {known !== undefined && <MiniPie known={known} />}
        <span className="section-label">{label}</span>
        <span className="section-figure" data-role="figure">
          {figure}
        </span>
        {known !== undefined && known !== null && (
          <span className="visually-hidden">, {Math.round(known * 100)}% from you</span>
        )}
      </button>
      {open && (
        <div className="section-body" id={bodyId}>
          {children}
        </div>
      )}
    </li>
  );
}

function SectionBody({ plan, section }: { plan: Plan; section: PlanSection }) {
  return (
    <>
      <TopicCoverageStrip plan={plan} topic={section.id} />
      {section.id === 'debts' && plan.household.people.length > 0 && <DebtsChart plan={plan} />}
      {section.subsections.length > 0 ? (
        <SubsectionList plan={plan} subsections={section.subsections} />
      ) : (
        <TopicForms plan={plan} topic={section.id} />
      )}
      {section.id === 'income' && plan.household.people.length > 0 && <Claiming plan={plan} />}
      {plan.household.people.length > 0 && <TopicCharts plan={plan} topic={section.id} />}
    </>
  );
}

/** The charts that belong to one section (healthcare costs under Healthcare, the location ribbon under travel). */
function TopicCharts({ plan, topic }: { plan: Plan; topic: TopicId }) {
  const charts = [...sectionsFor(topic)].filter(
    (x) => !['headlines', 'topic-coverage', 'levers', 'questions', 'decisions'].includes(x),
  );
  if (charts.length === 0) return null;
  return <Dashboard plan={plan} topic={topic} onScenario={() => {}} sections={charts} />;
}

/**
 * The ids from `sub` down to the first subsection, in panel order, whose list is the collection `path` names; null when
 * no list under `sub` holds it. A whole-list target (issue 189) opens exactly this chain.
 */
export function chainToList(sub: SubSection, path: string): string[] | null {
  if (sub.list) {
    const collection = entityByKey(sub.list.entity).collection;
    if (collection && namesCollection(collection, path)) return [sub.id];
  }
  for (const child of sub.children ?? []) {
    const rest = chainToList(child, path);
    if (rest) return [sub.id, ...rest];
  }
  return null;
}

/**
 * The subsection chain a fresh whole-list target opens in one section: from the first subsection, in panel order, whose
 * subtree holds the list, down to the subsection holding it. Decided once for the section, so an already-open later
 * subsection cannot take the target first (issue 189). Null when the target names no list here, or is stale.
 */
const WholeListChain = createContext<readonly string[] | null>(null);

export function firstChainToList(subsections: readonly SubSection[], path: string): string[] | null {
  for (const sub of subsections) {
    const chain = chainToList(sub, path);
    if (chain) return chain;
  }
  return null;
}

/** A section's subsections, with the whole-list target's chain decided for all of them together. */
export function SubsectionList({ plan, subsections }: { plan: Plan; subsections: readonly SubSection[] }) {
  const target = useOpenTarget();
  const chain = useMemo(
    () => (target && isFresh(target) ? firstChainToList(subsections, target.path) : null),
    // the chain follows the target; the subsections' identity changes with every plan edit and must not reopen anything
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [target],
  );
  return (
    <WholeListChain.Provider value={chain}>
      <ul className="subsections">
        {subsections.map((s) => (
          <SubRow key={s.id} plan={plan} sub={s} />
        ))}
      </ul>
    </WholeListChain.Provider>
  );
}

/**
 * Opens itself when a navigation target points at one of its items (a card accepted, a coverage row opened), or at
 * the whole list it holds when that list is the first in the panel for its collection (a missing list's Open).
 */
function useOpensForTarget(plan: Plan, sub: SubSection, setOpen: (v: boolean) => void) {
  const target = useOpenTarget();
  const chain = useContext(WholeListChain);
  useEffect(() => {
    if (!target) return;
    if (chainToList(sub, target.path)) {
      if (chain?.includes(sub.id)) setOpen(true);
      return;
    }
    const lists = [sub, ...(sub.children ?? [])].map((s) => s.list).filter((l) => l !== undefined);
    for (const l of lists) {
      const collection = entityByKey(l.entity).collection;
      if (!collection) continue;
      const i = entityIndexForPath(collection, target.path);
      if (i === null) continue;
      const item = getAtPath(plan, `${collection}[${i}]`) as Record<string, unknown> | undefined;
      if (item && (!l.filter || l.filter(item))) setOpen(true);
    }
    // only when the target moves; the plan changing under an open subsection must not close or reopen it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);
}

export function SubRow({ plan, sub, depth = 0 }: { plan: Plan; sub: SubSection; depth?: number }) {
  const [open, setOpen] = useState(false);
  useOpensForTarget(plan, sub, setOpen);
  const chain = useContext(WholeListChain);
  const bodyId = `sub-body-${sub.id}`;
  const def = sub.list ? entityByKey(sub.list.entity) : null;
  return (
    <li className={`subsection depth-${depth}${open ? ' open' : ''}`} data-subsection={sub.id}>
      <button
        type="button"
        className="sub-head"
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen(!open)}
        data-action="toggle-subsection"
      >
        <span className="chev" aria-hidden="true" />
        <span className="sub-label">{sub.label}</span>
        {sub.figure && (
          <span className="sub-figure" data-role="figure">
            {sub.figure}
          </span>
        )}
      </button>
      {open && (
        <div className="sub-body" id={bodyId}>
          {sub.note && <p className="muted sub-note">{sub.note}</p>}
          {sub.children && (
            <ul className="subsections">
              {sub.children.map((c) => (
                <SubRow key={c.id} plan={plan} sub={c} depth={depth + 1} />
              ))}
            </ul>
          )}
          {def && sub.list && (
            <EntityList
              plan={plan}
              def={def}
              bare
              testId={`list-${sub.id}`}
              wholeListFocus={chain !== null && chain[chain.length - 1] === sub.id}
              {...(sub.list.filter ? { filter: sub.list.filter } : {})}
              {...(sub.list.seed ? { seed: sub.list.seed } : {})}
              {...(sub.list.singular ? { singular: sub.list.singular } : {})}
            />
          )}
          {sub.id === 'debts-mortgages' && <MortgageForms plan={plan} />}
          {sub.id === 'income-benefits' && (
            <button
              type="button"
              className="btn quiet"
              onClick={() => openPath('household.people')}
              data-action="open-benefits"
            >
              Open Household
            </button>
          )}
        </div>
      )}
    </li>
  );
}

export function EmptyStart({
  plan,
  sections,
  onOpen,
}: {
  plan: Plan;
  sections: PlanSection[];
  onOpen: (id: SectionId) => void;
}) {
  return (
    <section
      className="card empty-start overview"
      data-testid="dashboard-empty"
      aria-labelledby="empty-start-title"
    >
      <div className="overview-grid">
        <div>
          <h3 id="empty-start-title">Your projection appears here</h3>
          <p>
            It needs at least one person: when they were born and when they plan to stop working. Tell the
            assistant in a sentence, or add them yourself.
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onOpen('household');
              // issue 200: add the person and open the form, not only the section
              openToAdd('household.people');
            }}
            data-action="add-first-person"
          >
            Add a person
          </button>
        </div>
        <CompletionRing sections={sections} size={140} labels={false} onOpen={onOpen} />
      </div>
      <CoverageMap plan={plan} />
    </section>
  );
}

function Overview({
  plan,
  sections,
  variant,
  onOpen,
}: {
  plan: Plan;
  sections: PlanSection[];
  variant: Variant;
  onOpen: (id: SectionId) => void;
}) {
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  const mc = useMonteCarlo(plan, plan.assumptions.forecastMode);
  const [why, setWhy] = useState(false);
  if (run.status === 'loading') {
    return (
      <div className="card" data-testid="dashboard-loading" aria-busy="true">
        Running the projection for {plan.name}.
      </div>
    );
  }
  if (run.status === 'error') {
    // The ring needs no projection, so it stays, in the layout's own size, beside the reason no figure is shown.
    const ring =
      variant === 'b' ? (
        <CompletionRing sections={sections} size={104} labels={false} onOpen={onOpen} />
      ) : (
        <section className="card ring-card" data-testid="completion" aria-labelledby="completion-title">
          <h3 id="completion-title">What the plan knows</h3>
          <CompletionRing sections={sections} size={200} onOpen={onOpen} />
          <RingKey />
        </section>
      );
    return (
      <div className={`overview${variant === 'b' ? ' compact' : ''}`} data-testid="overview-error" data-plan={plan.id}>
        <div className="card banner alert" role="alert" data-testid="dashboard-error">
          The projection cannot be computed, so no figure is shown: {run.error}
        </div>
        <div className={`overview-grid${variant === 'b' ? ' compact' : ''}`}>{ring}</div>
      </div>
    );
  }
  const r = run.value;
  if (variant === 'b')
    return (
      <CompactOverview
        plan={plan}
        run={r}
        chance={mc.status === 'ready' ? mc.value.successRatePct : null}
        sections={sections}
        onOpen={onOpen}
      />
    );
  return (
    <div className="overview" data-testid="overview" data-plan={plan.id} data-run-ms={Math.round(run.ms)}>
      <HeadlineCards plan={plan} run={r} mc={mc} onWhy={() => setWhy(true)} />
      {why && <WhyPanel run={r} onClose={() => setWhy(false)} />}
      <MoneyLastsPanel plan={plan} run={r} mc={mc} />
      <SanityLine sanity={r.projection.sanity} />
      <div className="overview-grid">
        <section className="card ring-card" data-testid="completion" aria-labelledby="completion-title">
          <h3 id="completion-title">What the plan knows</h3>
          <p className="chart-summary">
            {overallKnown(sections).pct}% came from you; the rest is assumed or missing. Click a part to open
            it.
          </p>
          <CompletionRing sections={sections} size={200} onOpen={onOpen} />
          <RingKey />
        </section>
        <ProjectionBars plan={plan} run={r} />
      </div>
    </div>
  );
}

function RingKey() {
  return (
    <ul className="cov-key" aria-hidden="true">
      <li>
        <span className="cov-swatch given" />
        From you
      </li>
      <li>
        <span className="cov-swatch assumed" />
        Assumed
      </li>
      <li>
        <span className="cov-swatch missing" />
        Missing
      </li>
    </ul>
  );
}

function CompactOverview({
  plan,
  run,
  chance,
  sections,
  onOpen,
}: {
  plan: Plan;
  run: RunResult;
  chance: number | null;
  sections: PlanSection[];
  onOpen: (id: SectionId) => void;
}) {
  const lastYear = run.projection.years[run.projection.years.length - 1];
  const end =
    plan.assumptions.deflator === 'lived' ? run.summary.netWorth.todayLived : run.summary.netWorth.today;
  return (
    <div className="overview compact" data-testid="overview" data-plan={plan.id}>
      <div className="pin-ring">
        <CompletionRing sections={sections} size={104} labels={false} onOpen={onOpen} />
      </div>
      <div className="pin-main">
      <dl className="key-numbers" data-testid="key-numbers">
        <div>
          <dt>Chance your money lasts</dt>
          <dd data-testid="key-chance" className="key-hero">{chance === null ? '…' : `${Math.round(chance)} in 100`}</dd>
        </div>
        <div>
          <dt>Net worth at the end{lastYear ? ` (${lastYear.year})` : ''}</dt>
          <dd>{formatMoney(end, { compact: true })}</dd>
        </div>
        <div>
          <dt>From you</dt>
          <dd>{overallKnown(sections).pct}%</dd>
        </div>
      </dl>
      <div className="pin-chart">
        <ProjectionBars plan={plan} run={run} height={170} compact />
      </div>
      </div>
    </div>
  );
}

/** What the plan is for, above the figures: the household's goals in their words (issue 2). */
export function GoalsLine({ plan, onOpen }: { plan: Plan; onOpen: () => void }) {
  const goals = plan.goals ?? [];
  return (
    <section className="goals-line" data-testid="goals-line" data-count={goals.length} aria-label="What the plan is for">
      <span className="goals-head">What it is for</span>
      {goals.length === 0 ? (
        <span className="goals-empty">No goals yet. What do you want retirement to be?</span>
      ) : (
        <ul className="goals-list">
          {goals.map((g) => {
            const backing = goalBacking(plan, g);
            return (
              <li key={g.id} data-priority={g.priority}>
                {g.statement}
                <span className="goals-priority">{g.priority === 'must' ? 'must have' : 'would like'}</span>
                <span className="goals-backing" data-testid="goal-backing" data-status={backing.status}>
                  {backingWords(backing)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <button type="button" className="btn quiet" onClick={onOpen} data-action="open-goals">
        {goals.length === 0 ? 'Add a goal' : 'Edit'}
      </button>
    </section>
  );
}

/** Layout B pins a compact overview; the money-lasts panel (issue 195) comes right after it, above the sections. */
function MoneyLastsBelowPin({ plan }: { plan: Plan }) {
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  const mc = useMonteCarlo(plan, plan.assumptions.forecastMode);
  if (run.status !== 'ready') return null;
  return <MoneyLastsPanel plan={plan} run={run.value} mc={mc} />;
}

/** Layout B on a narrow screen pins only the ring and the key numbers; the savings chart scrolls with the plan here
 *  instead, so the sections stay reachable on a phone. Hidden by CSS where the pin has room for the chart. */
function ChartBelowPin({ plan }: { plan: Plan }) {
  const run = useRun(plan, plan.assumptions.forecastMode, false);
  if (run.status !== 'ready') return null;
  return (
    <div className="chart-below-pin" data-testid="chart-below-pin">
      <ProjectionBars plan={plan} run={run.value} height={170} compact />
    </div>
  );
}

