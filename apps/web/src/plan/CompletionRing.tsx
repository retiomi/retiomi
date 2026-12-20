// How much of each section the household has told us: one ring, one arc per section, each arc filled along its
// length with what came from the household (solid), what the plan assumes (striped) and what is missing (empty
// track). Arcs are equal, so only fill is compared, never angle or area (why not a radar: its shape changes with
// the order of the axes and its area exaggerates differences). Each arc is a button that opens its section.

import type { PlanSection } from './sections.js';
import type { TopicId } from '../state/topics.js';

const TAU = Math.PI * 2;

function point(cx: number, cy: number, r: number, a: number): [number, number] {
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)];
}

/** An SVG arc path from angle a0 to a1 (radians, 0 at the top, clockwise). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  if (a1 - a0 <= 0) return '';
  const [x0, y0] = point(cx, cy, r, a0);
  const [x1, y1] = point(cx, cy, r, a1);
  const large = a1 - a0 > Math.PI ? 1 : 0;
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

// One short name for every topic, so a new section without one fails the typecheck (issue 119).
const RING_LABELS: Record<TopicId, string> = {
  summary: 'Summary',
  household: 'Household',
  accounts: 'Assets',
  home: 'Property',
  debts: 'Debts',
  income: 'Income',
  expenses: 'Expenses',
  healthcare: 'Health',
  'live-travel': 'Travel',
  'money-flows': 'Withdrawals',
  estate: 'Estate',
  assumptions: 'Assumptions',
  scenarios: 'Scenarios',
};
const shortLabel = (id: TopicId) => RING_LABELS[id];

/** A topic made only of stated defaults, none given and none missing: the household has not been asked yet (issue 85). */
export function defaultsOnly(cv: { given: number; assumed: number; missing: number }): boolean {
  return cv.given === 0 && cv.missing === 0 && cv.assumed > 0;
}

/** The share of a topic's facts that came from the household, in whole percent. */
function sharePct(cv: { given: number; assumed: number; missing: number }): number {
  return Math.round((cv.given / (cv.given + cv.assumed + cv.missing || 1)) * 100);
}

/** A label's second line: that share, or "not asked" for a topic made only of defaults. */
function secondLine(cv: { given: number; assumed: number; missing: number }): string {
  return defaultsOnly(cv) ? 'not asked' : `${sharePct(cv)}%`;
}

/** "Estate 40%", or "Estate: not asked yet, using defaults" for a topic made only of defaults. */
function spoken(label: string, cv: { given: number; assumed: number; missing: number }, pct: number): string {
  return defaultsOnly(cv) ? `${label}: not asked yet, using defaults` : `${label} ${pct}%`;
}

export function overallKnown(sections: PlanSection[]): { given: number; total: number; pct: number } {
  let given = 0;
  let total = 0;
  for (const s of sections) {
    if (!s.coverage) continue;
    given += s.coverage.given;
    total += s.coverage.given + s.coverage.assumed + s.coverage.missing;
  }
  return { given, total, pct: total === 0 ? 0 : Math.round((given / total) * 100) };
}

/** The labels' font size in px, set on the text from here so the layout and the drawing share one number, and a
 *  line's height. */
export const RING_LABEL_PX = 14;
const LINE = RING_LABEL_PX * 1.2;
/** A generous per-character width, in em: the name is bold, the second line regular (issue 118). The layout reserves
 *  room from these, so an estimate on the wide side only costs a little margin. */
const EM_BOLD = 0.6;
const EM_REGULAR = 0.56;
const GAP = 10;

export interface RingLabel {
  id: TopicId;
  name: string;
  second: string;
  x: number;
  y: number;
  anchor: 'start' | 'middle' | 'end';
  /** The estimated box of both lines, in the SVG's own coordinates. */
  box: { x0: number; x1: number; y0: number; y1: number };
}

/** Where each slice's two-line label goes and how big the SVG must be to hold them all (issue 118): the name on the
 *  first line, the share or "not asked" on the second, the block pushed outward so it never sits on the ring, and the
 *  box grown until every label is inside it. Labels used to spill past a fixed 64 px margin and the panel clipped them. */
export function ringLayout(items: { id: TopicId; second: string }[], size: number): { box: number; c: number; labels: RingLabel[] } {
  const step = TAU / Math.max(items.length, 1);
  const placed = items.map((it, i) => {
    const mid = (i + 0.5) * step;
    const name = shortLabel(it.id);
    const w = Math.max(name.length * EM_BOLD, it.second.length * EM_REGULAR) * RING_LABEL_PX;
    const h = LINE * 2;
    const sin = Math.sin(mid);
    const cos = Math.cos(mid);
    const anchor: RingLabel['anchor'] = Math.abs(sin) < 0.15 ? 'middle' : sin > 0 ? 'start' : 'end';
    // the block's centre, relative to the ring's centre: out from the ring by the gap, plus half the block's height
    // along the vertical so a label above or below the ring clears it
    const rad = size / 2 + GAP + (h / 2) * Math.abs(cos);
    const dx = rad * sin;
    const dy = -rad * cos;
    const x0 = anchor === 'start' ? dx : anchor === 'end' ? dx - w : dx - w / 2;
    return { id: it.id, name, second: it.second, dx, dy, anchor, rel: { x0, x1: x0 + w, y0: dy - h / 2, y1: dy + h / 2 } };
  });
  const half = Math.max(size / 2, ...placed.map((l) => Math.max(-l.rel.x0, l.rel.x1, -l.rel.y0, l.rel.y1))) + 2;
  const box = Math.ceil(half * 2);
  const c = box / 2;
  const labels = placed.map((l) => ({
    id: l.id,
    name: l.name,
    second: l.second,
    x: c + l.dx,
    y: c + l.dy,
    anchor: l.anchor,
    box: { x0: c + l.rel.x0, x1: c + l.rel.x1, y0: c + l.rel.y0, y1: c + l.rel.y1 },
  }));
  return { box, c, labels };
}

export function CompletionRing({
  sections,
  size = 240,
  labels = true,
  onOpen,
}: {
  sections: PlanSection[];
  size?: number;
  labels?: boolean;
  onOpen?: (id: PlanSection['id']) => void;
}) {
  const counted = sections.filter((s) => s.coverage);
  const layout = labels ? ringLayout(counted.map((s) => ({ id: s.id, second: secondLine(s.coverage!) })), size) : null;
  const box = layout ? layout.box : size + 4;
  const c = box / 2;
  const thick = Math.max(10, size * 0.12);
  const r = size / 2 - thick / 2;
  const gap = counted.length > 1 ? 0.05 : 0;
  const step = TAU / Math.max(counted.length, 1);
  const all = overallKnown(counted);
  return (
    <svg
      className="ring"
      viewBox={`0 0 ${box} ${box}`}
      width={box}
      height={box}
      role="img"
      aria-label={`The plan knows ${all.pct}% of what it needs from you: ${counted.map((s) => spoken(s.label, s.coverage!, Math.round((s.known ?? 0) * 100))).join(', ')}.`}
      data-testid="completion-ring"
    >
      <defs>
        <pattern
          id="ring-hatch"
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="6" height="6" fill="var(--color-accent-50)" />
          <rect width="3" height="6" fill="var(--color-accent-500)" />
        </pattern>
      </defs>
      {counted.map((s, i) => {
        const cv = s.coverage!;
        const total = cv.given + cv.assumed + cv.missing || 1;
        const a0 = i * step + gap / 2;
        const a1 = (i + 1) * step - gap / 2;
        const span = a1 - a0;
        const g1 = a0 + (span * cv.given) / total;
        const as1 = g1 + (span * cv.assumed) / total;
        const label = layout?.labels[i];
        const pct = sharePct(cv);
        return (
          <g key={s.id} className="ring-seg" data-section={s.id} data-known={pct} data-defaults={defaultsOnly(cv) ? 'true' : undefined}>
            <path d={arcPath(c, c, r, a0, a1)} className="ring-track" strokeWidth={thick} />
            <path d={arcPath(c, c, r, g1, as1)} stroke="url(#ring-hatch)" fill="none" strokeWidth={thick} />
            <path d={arcPath(c, c, r, a0, g1)} className="ring-given" strokeWidth={thick} />
            {onOpen && (
              <path
                d={arcPath(c, c, r, a0, a1)}
                className="ring-hit"
                strokeWidth={thick + 8}
                onClick={() => onOpen(s.id)}
                role="button"
                tabIndex={0}
                aria-label={defaultsOnly(cv) ? `Open ${s.label}: not asked yet, using defaults` : `Open ${s.label}: ${pct}% from you`}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && onOpen(s.id)}
              >
                <title>{defaultsOnly(cv) ? `${s.label}: not asked yet, using ${cv.assumed} defaults` : `${s.label}: ${cv.given} from you, ${cv.assumed} assumed, ${cv.missing} missing`}</title>
              </path>
            )}
            {label && (
              <text x={label.x} y={label.y} textAnchor={label.anchor} className="ring-label" fontSize={RING_LABEL_PX} aria-hidden="true">
                <tspan x={label.x} y={label.y - LINE / 2} dominantBaseline="middle">{label.name}</tspan>
                <tspan className="ring-pct" x={label.x} y={label.y + LINE / 2} dominantBaseline="middle">{label.second}</tspan>
              </text>
            )}
          </g>
        );
      })}
      <text
        x={c}
        y={c}
        textAnchor="middle"
        dominantBaseline="middle"
        className="ring-center"
        aria-hidden="true"
      >
        {all.pct}%
      </text>
      {labels && (
        <text x={c} y={c + size * 0.13} textAnchor="middle" className="ring-sub" aria-hidden="true">
          from you
        </text>
      )}
    </svg>
  );
}

/** The header row's small pie: the share of the section's facts that came from the household. */
export function MiniPie({ known, size = 22 }: { known: number | null; size?: number }) {
  if (known === null)
    return <span className="mini-pie empty" style={{ width: size, height: size }} aria-hidden="true" />;
  const r = size / 2 - 1.5;
  const c = size / 2;
  const a = Math.min(known, 0.9999) * TAU;
  const [x, y] = point(c, c, r, a);
  const d =
    known <= 0
      ? ''
      : known >= 1
        ? ''
        : `M ${c} ${c} L ${c} ${c - r} A ${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  return (
    <svg
      className="mini-pie"
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      aria-hidden="true"
      data-known={Math.round(known * 100)}
    >
      <circle cx={c} cy={c} r={r} className="mini-pie-track" />
      {known >= 1 ? (
        <circle cx={c} cy={c} r={r} className="mini-pie-fill" />
      ) : (
        d && <path d={d} className="mini-pie-fill" />
      )}
    </svg>
  );
}
