// Composition root: boot (theme, guide, packs, worker), session phases, the three-panel shell.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Plan } from '@planner/engine';
import { createResolver, describeExpired } from '@planner/packs';
import { AnalyticsProvider } from './analytics/provider.js';
import { ConversationPanel } from './conversation/ConversationPanel.js';
import { openPath } from './forms/navigation.js';
import { GuideContext } from './guide/context.js';
import { loadGuide, type LoadedGuide } from './guide/load.js';
import { Guard } from './layout/Guard.js';
import { TwoPanel } from './layout/TwoPanel.js';
import { useVariant } from './layout/variant.js';
import { PlanPanel } from './plan/PlanPanel.js';
import { PacksContext } from './packs/context.js';
import { listPacks, loadPacks, type LoadedPacks } from './packs/load.js';
import { StoreContext, useActivePlan, useStore, useStoreState } from './state/hooks.js';
import type { TopicId } from './state/topics.js';
import { SessionContext, useSession, useSessionPhase } from './storage/context.js';
import { SaveStatus, SettingsMenu } from './storage/DataMenu.js';
import { HomeBrand } from './storage/HomeBrand.js';
import { Landing } from './storage/Landing.js';
import { LockScreen } from './storage/LockScreen.js';
import { Session } from './storage/session.js';
import {
  applyTheme,
  ensureFontLink,
  readThemeChoice,
  resolveVariant,
  writeThemeChoice,
  type ThemeChoice,
} from './theme/apply.js';
import { ThemeContext, useTheme } from './theme/context.js';
import { loadTheme, type LoadedTheme } from './theme/load.js';
import { PLACEHOLDER_THEME } from './theme/placeholder.js';
import { ThemeToggle } from './theme/ThemeToggle.js';

/** Fixed by the app, never by a deployment's theme, so no deployment can drop it (Decision 44). */
export const DISCLAIMER = 'Not financial, tax or legal advice. For advice on your situation, talk to a licensed professional.';
import { createEngineWorker, EngineClient } from './worker/client.js';

export interface AppConfig {
  assistantAvailable: boolean;
  dailyAllowance: number | null;
}

type Boot =
  | { kind: 'loading'; step: string }
  | { kind: 'failed'; title: string; message: string; issues: string[] }
  | { kind: 'ready'; theme: LoadedTheme; guide: LoadedGuide; packs: LoadedPacks; client: EngineClient; config: AppConfig | null };

async function fetchConfig(): Promise<AppConfig | null> {
  try {
    const res = await fetch('/api/config');
    if (!res.ok) return null;
    const json = (await res.json()) as { assistantAvailable?: boolean; allowances?: { daily?: number } };
    return {
      assistantAvailable: Boolean(json.assistantAvailable),
      dailyAllowance: typeof json.allowances?.daily === 'number' ? json.allowances.daily : null,
    };
  } catch {
    return null; // static deployment with no proxy: forms and the engine work without it
  }
}

export function App({
  session: givenSession,
  worker,
}: { session?: Session; worker?: () => EngineClient } = {}) {
  const session = useMemo(() => givenSession ?? new Session(), [givenSession]);
  const [boot, setBoot] = useState<Boot>({ kind: 'loading', step: 'theme' });
  const [choice, setChoiceState] = useState<ThemeChoice>(() =>
    readThemeChoice(typeof localStorage !== 'undefined' ? localStorage : null),
  );
  const [prefersDark, setPrefersDark] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)').matches : false,
  );
  const variant = resolveVariant(choice, prefersDark);
  const theme =
    boot.kind === 'ready'
      ? boot.theme
      : { theme: PLACEHOLDER_THEME, source: 'placeholder' as const, assetBase: '/theme' };

  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const on = () => setPrefersDark(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);

  useEffect(() => {
    applyTheme(theme.theme, variant);
    ensureFontLink(theme.theme);
    document.title = theme.theme.productName;
  }, [theme, variant]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const loadedTheme = await loadTheme('/theme');
      if (cancelled) return;
      setBoot({ kind: 'loading', step: 'guide' });
      const loadedGuide = await loadGuide('/guide');
      if (cancelled) return;
      setBoot({ kind: 'loading', step: 'packs' });
      let packs: LoadedPacks;
      try {
        packs = await loadPacks('/packs', new Date().toISOString().slice(0, 10));
      } catch (error) {
        const issues =
          error && typeof error === 'object' && 'issues' in error
            ? (error as { issues: { file: string; path: string; message: string }[] }).issues.map(
                (i) => `${i.file}#${i.path}: ${i.message}`,
              )
            : [];
        setBoot({
          kind: 'failed',
          title: 'The location packs could not be loaded',
          message: error instanceof Error ? error.message : String(error),
          issues,
        });
        return;
      }
      setBoot({ kind: 'loading', step: 'engine' });
      const client = worker ? worker() : new EngineClient(createEngineWorker());
      try {
        await client.loadPacks(packs.packs);
      } catch (error) {
        setBoot({
          kind: 'failed',
          title: 'The engine worker could not start',
          message: error instanceof Error ? error.message : String(error),
          issues: [],
        });
        return;
      }
      const config = await fetchConfig();
      await session.boot();
      if (!cancelled) setBoot({ kind: 'ready', theme: loadedTheme, guide: loadedGuide, packs, client, config });
    })().catch((error: unknown) => {
      setBoot({
        kind: 'failed',
        title: 'The app could not start',
        message: error instanceof Error ? error.message : String(error),
        issues: [],
      });
    });
    return () => {
      cancelled = true;
    };
  }, [session, worker]);

  const setChoice = (c: ThemeChoice) => {
    writeThemeChoice(typeof localStorage !== 'undefined' ? localStorage : null, c);
    setChoiceState(c);
  };

  const themeValue = useMemo(() => ({ loaded: theme, variant, choice, setChoice }), [theme, variant, choice]);

  if (boot.kind === 'loading') {
    return (
      <ThemeContext.Provider value={themeValue}>
        <Frame>
          <main className="landing" data-testid="booting" aria-busy="true">
            <p>Loading {boot.step}.</p>
          </main>
        </Frame>
      </ThemeContext.Provider>
    );
  }
  if (boot.kind === 'failed') {
    return (
      <ThemeContext.Provider value={themeValue}>
        <Frame>
          <main className="landing" role="alert" data-testid="boot-error">
            <h1>{boot.title}</h1>
            <p>{boot.message.split('\n')[0]}</p>
            {boot.issues.length > 0 && (
              <ul>
                {boot.issues.map((i) => (
                  <li key={i}>
                    <code>{i}</code>
                  </li>
                ))}
              </ul>
            )}
            <p className="muted">
              No figure is shown until every pack validates. Fix the pack files on the host and reload.
            </p>
          </main>
        </Frame>
      </ThemeContext.Provider>
    );
  }

  const packsValue = {
    loaded: boot.packs,
    packs: boot.packs.packs,
    resolver: createResolver(boot.packs.packs),
    listing: listPacks(boot.packs.packs),
  };
  // the store's Accept runs the marketplace price check with the same packs and first year the dashboard uses
  session.setChecks({ resolver: packsValue.resolver, startYear: new Date().getFullYear() });
  return (
    <ThemeContext.Provider value={themeValue}>
      <PacksContext.Provider value={packsValue}>
        <GuideContext.Provider value={boot.guide.guide}>
          <SessionContext.Provider value={session}>
            <AnalyticsProvider client={boot.client} startYear={new Date().getFullYear()}>
              <Frame tools={<HeaderTools />} guide={boot.guide} expired={boot.packs.expired.map((t) => describeExpired(t, boot.packs.packs[t.packId]?.meta.name ?? t.packId))}>
                <SessionRouter config={boot.config} />
              </Frame>
            </AnalyticsProvider>
          </SessionContext.Provider>
        </GuideContext.Provider>
      </PacksContext.Provider>
    </ThemeContext.Provider>
  );
}

/** The header's right side: the save status and the Settings menu once a plan is open, the theme choice before. */
function HeaderTools() {
  const phase = useSessionPhase();
  if (phase.kind !== 'unlocked') return <ThemeToggle />;
  return (
    <>
      <SaveStatus />
      <SettingsMenu />
    </>
  );
}

function Frame({ children, tools, guide, expired }: { children: ReactNode; tools?: ReactNode; guide?: LoadedGuide; expired?: string[] }) {
  const { loaded, variant } = useTheme();
  const logo = variant === 'dark' ? (loaded.theme.logoDark ?? loaded.theme.logo) : loaded.theme.logo;
  return (
    <div className="app">
      <header className="app-header">
        <HomeBrand>
          {logo && <img src={`${loaded.assetBase}/${logo}`} alt="" data-testid="brand-logo" />}
          <span className="product-name" data-testid="brand-wordmark">
            {loaded.theme.productName}
          </span>
        </HomeBrand>
        <span className="spacer" />
        <div className="tools">{tools ?? <ThemeToggle />}</div>
      </header>
      {loaded.rejected && (
        <div className="banner alert" role="alert" data-testid="theme-rejected">
          The deployment theme was rejected and the placeholder is shown: {loaded.rejected}
        </div>
      )}
      {guide?.rejected && (
        <div className="banner alert" role="alert" data-testid="guide-rejected">
          <span>The adviser guide was rejected and the shipped guide is shown: {guide.rejected}</span>
          {guide.problems.length > 0 && (
            <ul>
              {guide.problems.map((p) => (
                <li key={p}>
                  <code>{p}</code>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {expired && expired.length > 0 && (
        <div className="banner alert" role="status" data-testid="expired-tables">
          <span>Some published figures are out of date and switched off. Figures from the next place up are used instead, or your own figure where you give one; a projection that needs a table with nothing in date says which.</span>
          <ul>
            {expired.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      <div className="app-body">{children}</div>
      <footer className="app-footer" data-testid="footer">
        <span data-testid="footer-line">{loaded.theme.footerLine}</span>{' '}
        <span data-testid="footer-disclaimer">{DISCLAIMER}</span>
      </footer>
    </div>
  );
}

function SessionRouter({ config }: { config: AppConfig | null }) {
  const session = useSession();
  const phase = useSessionPhase();
  if (phase.kind === 'landing') return <Landing />;
  if (phase.kind === 'locked') return <LockScreen />;
  const store = session.store;
  if (!store) return <LockScreen />;
  return (
    <StoreContext.Provider value={store}>
      <ActivityTracker />
      <Guard area="The workspace">
        <Workspace config={config} />
      </Guard>
    </StoreContext.Provider>
  );
}

function ActivityTracker() {
  const session = useSession();
  useEffect(() => {
    const touch = () => session.touch();
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'focus'];
    for (const e of events) window.addEventListener(e, touch, { passive: true });
    return () => {
      for (const e of events) window.removeEventListener(e, touch);
    };
  }, [session]);
  return null;
}

/** "Scenario: Household A", or a switcher once there is more than one scenario to switch between. */
function ScenarioLine({ plan }: { plan: Plan }) {
  const store = useStore();
  const plans = useStoreState((s) => Object.values(s.plans));
  if (plans.length < 2) {
    return (
      <p className="scenario-line muted" data-testid="active-plan">
        Scenario: <strong>{plan.name}</strong>
      </p>
    );
  }
  return (
    <label className="scenario-line muted" data-testid="active-plan">
      <span>Scenario</span>
      <span className="control select">
        <select
          value={plan.id}
          onChange={(e) => store.setActivePlan(e.target.value)}
          aria-label="Switch scenario"
          data-testid="scenario-switch"
        >
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </span>
    </label>
  );
}

function Workspace({ config }: { config: AppConfig | null }) {
  const store = useStore();
  const plan = useActivePlan();
  const variant = useVariant();
  const pending = useStoreState((s) => s.pendingCards.filter((c) => c.planId === s.activePlanId));
  const questions = useStoreState((s) =>
    s.openQuestions
      .filter((q) => q.planId === s.activePlanId && !q.answered)
      .sort((a, b) => b.effect - a.effect),
  );
  const [topic, setTopic] = useState<TopicId>('summary');
  const openForm = useCallback((path: string) => openPath(path), []);
  const assistant = config
    ? { available: config.assistantAvailable, dailyAllowance: config.dailyAllowance }
    : null;
  return (
    <TwoPanel
      chat={
        <Guard area="The conversation">
          <ConversationPanel
            store={store}
            plan={plan}
            topic={topic}
            pendingCards={pending}
            openQuestions={questions}
            propose={store.propose}
            commit={store.commit}
            reject={store.reject}
            openForm={openForm}
            assistant={assistant}
          />
        </Guard>
      }
      planTitle={<ScenarioLine plan={plan} />}
      plan={
        <Guard area="The plan">
          <PlanPanel
            plan={plan}
            variant={variant}
            onTopic={setTopic}
            onScenario={(id) => store.setActivePlan(id)}
          />
        </Guard>
      }
    />
  );
}

