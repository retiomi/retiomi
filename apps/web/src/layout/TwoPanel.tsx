// Two panels: the conversation on the left, the plan on the right. A drag handle (or the arrow keys on it) sets the
// conversation's width, kept per browser. Under 840px one panel at a time, switched by a two-sided Chat | Plan toggle
// along the bottom;
// both stay mounted so the chat draft and the plan's scroll position survive a switch.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { registerPanelSwitcher, type Tab } from './showPanel.js';

export const TWO_PANEL_KEY = 'planner.twoPanel';
export const PHONE_MAX_WIDTH = 839;
export const MIN_CHAT = 320;
/** The plan panel never gets narrower than this, so the chat's widest is the window less this. */
export const MIN_PLAN = 480;

/** The widest the chat may be in a window this wide. */
export function maxChat(windowWidth: number): number {
  return Math.max(MIN_CHAT, windowWidth - MIN_PLAN);
}

export function clamp(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

/** The chat's starting width: 45% of the window, never under 360px, always leaving the plan its minimum. */
export function defaultChatWidth(windowWidth: number): number {
  return clamp(Math.max(360, Math.round(windowWidth * 0.45)), MIN_CHAT, maxChat(windowWidth));
}

function readWidth(windowWidth: number): number {
  try {
    const raw = localStorage.getItem(TWO_PANEL_KEY);
    const n = raw ? Number(JSON.parse(raw).chatWidth) : NaN;
    return Number.isFinite(n) ? clamp(n, MIN_CHAT, maxChat(windowWidth)) : defaultChatWidth(windowWidth);
  } catch {
    return defaultChatWidth(windowWidth);
  }
}

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}

function TabIcon({ tab }: { tab: Tab }) {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  return tab === 'conversation' ? (
    <svg {...common}>
      <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
    </svg>
  ) : (
    <svg {...common}>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </svg>
  );
}

const TAB_LABELS: Record<Tab, string> = { conversation: 'Chat', preview: 'Plan' };

export function TwoPanel({
  chat,
  plan,
  planTitle,
}: {
  chat: ReactNode;
  plan: ReactNode;
  planTitle?: ReactNode;
}) {
  const phone = useMedia(`(max-width: ${PHONE_MAX_WIDTH}px)`);
  const [width, setWidthState] = useState(() =>
    typeof window !== 'undefined' ? readWidth(window.innerWidth) : 420,
  );
  const [tab, setTab] = useState<Tab>('preview');
  const [windowWidth, setWindowWidth] = useState(() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ x: number; start: number } | null>(null);
  useEffect(() => {
    const on = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const shown = clamp(width, MIN_CHAT, maxChat(windowWidth));
  const setWidth = (n: number) => {
    const w = clamp(n, MIN_CHAT, maxChat(window.innerWidth));
    setWidthState(w);
    try {
      localStorage.setItem(TWO_PANEL_KEY, JSON.stringify({ chatWidth: w }));
    } catch {
      // storage unavailable: the width lasts for the page only
    }
  };
  useEffect(() => {
    if (!phone) return;
    registerPanelSwitcher(setTab);
    return () => registerPanelSwitcher(null);
  }, [phone]);

  const head = planTitle ? <div className="preview-head">{planTitle}</div> : null;

  if (phone) {
    const tabs: Tab[] = ['conversation', 'preview'];
    return (
      <div className="phone" data-testid="shell" data-mode="tabs">
        <div
          className="panel chat-tab"
          role="tabpanel"
          id="panel-conversation"
          aria-labelledby="tab-conversation"
          data-testid="panel-conversation"
          hidden={tab !== 'conversation'}
        >
          {chat}
        </div>
        <div
          className="panel preview"
          role="tabpanel"
          id="panel-preview"
          aria-labelledby="tab-preview"
          data-testid="panel-preview"
          hidden={tab !== 'preview'}
        >
          {head}
          {plan}
        </div>
        <div className="tabs" data-selected={tab}>
          <div className="segmented" role="tablist" aria-label="Show the chat or the plan">
            <span className="segmented-thumb" aria-hidden="true" />
            {tabs.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              id={`tab-${t}`}
              aria-selected={tab === t}
              aria-controls={`panel-${t}`}
              onClick={() => setTab(t)}
              data-tab={t}
            >
              <TabIcon tab={t} />
              <span>{TAB_LABELS[t]}</span>
            </button>
            ))}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div
      className={`panels two${dragging ? ' dragging' : ''}`}
      style={{ gridTemplateColumns: `${shown}px 12px minmax(0, 1fr)` }}
      data-testid="shell"
      data-mode="two"
    >
      <section className="panel middle" data-testid="panel-conversation" aria-label="Conversation">
        {chat}
      </section>
      <button
        type="button"
        className="handle"
        aria-label="Resize the conversation panel: drag, or use the left and right arrows; double-click to reset"
        title="Drag to resize. Double-click to reset."
        data-handle="middle"
        onPointerDown={(e) => {
          e.preventDefault();
          drag.current = { x: e.clientX, start: shown };
          setDragging(true);
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => drag.current && setWidth(drag.current.start + e.clientX - drag.current.x)}
        onPointerUp={() => {
          drag.current = null;
          setDragging(false);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setDragging(false);
        }}
        onDoubleClick={() => setWidth(defaultChatWidth(window.innerWidth))}
        onKeyDown={(e) => {
          const step = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0;
          if (!step) return;
          e.preventDefault();
          setWidth(shown + step);
        }}
      >
        <span className="handle-grip" aria-hidden="true" />
      </button>
      <section className="panel preview" data-testid="panel-preview" aria-label="Plan">
        {head}
        {plan}
      </section>
    </div>
  );
}
