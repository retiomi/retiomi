// Where the money goes, as rings (Decision 73): the inner ring is the spending groups, the outer ring the categories
// inside each, every arc's angle its share of the total. Laid out by d3-hierarchy's partition, drawn by React. Click
// or press Enter on a group to zoom into it, on the centre to zoom out; zoom and a change of year ease (useTween).
// The key beside the rings names every part of the level shown, so no part depends on its colour or on hover.
import { hierarchy, partition, type HierarchyRectangularNode } from 'd3-hierarchy';
import { arc as d3arc } from 'd3-shape';
import { useMemo, useState } from 'react';
import { formatMoney } from '../format/money.js';
import { ChartTip } from './ChartTip.js';
import { HiddenTable } from './HiddenTable.js';
import { pointer } from './Sankey.js';
import { useTween } from './useTween.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface SunNode {
  key: string;
  label: string;
  /** Today's dollars; a parent's is the sum of its children. */
  value: number;
  future: number;
  fill: string;
  children?: SunNode[];
}

export interface SunburstProps {
  title: string;
  root: SunNode;
  scopeLabel: string;
  testId?: string;
}

type R = HierarchyRectangularNode<SunNode>;
const TAU = 2 * Math.PI;

export function Sunburst({ title, root, scopeLabel, testId }: SunburstProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const [focusKey, setFocusKey] = useState<string>(root.key);
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);

  const nodes = useMemo(() => {
    const h = hierarchy(root, (d) => d.children).sum((d) => (d.children && d.children.length > 0 ? 0 : Math.max(0, d.value)));
    return partition<SunNode>().size([1, (h.height || 1) + 1])(h).descendants() as R[];
  }, [root]);
  const focus = nodes.find((n) => n.data.key === focusKey) ?? nodes[0]!;
  // Each arc's place relative to the focus: the focus fills the circle, its parents vanish into the centre.
  const target = nodes.flatMap((n) => {
    const span = focus.x1 - focus.x0 || 1;
    const x0 = Math.max(0, Math.min(1, (n.x0 - focus.x0) / span));
    const x1 = Math.max(0, Math.min(1, (n.x1 - focus.x0) / span));
    return [x0, x1, Math.max(0, n.y0 - focus.depth), Math.max(0, n.y1 - focus.depth)];
  });
  const t = useTween(target);

  const narrow = W < 560;
  const size = Math.min(narrow ? W : W * 0.55, 420);
  const radius = size / 2 - 4;
  const ring = radius / 3; // centre hole + two rings
  const shape = d3arc<{ x0: number; x1: number; y0: number; y1: number }>()
    .startAngle((d) => d.x0 * TAU)
    .endAngle((d) => d.x1 * TAU)
    .padAngle((d) => Math.min((d.x1 - d.x0) * TAU / 2, 0.006))
    .padRadius(radius)
    .innerRadius((d) => d.y0 * ring)
    .outerRadius((d) => Math.max(d.y0 * ring, d.y1 * ring - 2))
    .cornerRadius(3);

  const shownChildren = (focus.children ?? []).filter((c) => (c.value ?? 0) > 0.5);
  const hovered = hover ? nodes.find((n) => n.data.key === hover.key) : undefined;
  const parentOf = (n: R) => (n.parent && n.parent.depth > 0 ? n.parent.data.label : null);
  const pct = (v: number) => (focus.value ? `${Math.round((v / focus.value) * 100)}%` : '0%');
  const zoomTo = (n: R) => setFocusKey(n.children && n.children.some((c) => (c.value ?? 0) > 0.5) ? n.data.key : (n.parent?.data.key ?? root.key));

  return (
    <figure className={`chart chart-interactive sunburst${narrow ? ' narrow' : ''}`} data-testid={testId ?? 'sunburst'} data-focus={focus.data.key} ref={ref} onMouseLeave={() => setHover(null)}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <div className="sunburst-body">
        <svg width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`} role="group" aria-label={`${title}, ${scopeLabel}: ${focus.data.label} ${formatMoney(focus.value ?? 0)}`}>
          {nodes.map((n, i) => {
            if (n.depth === 0) return null;
            const d = { x0: t[i * 4]!, x1: t[i * 4 + 1]!, y0: t[i * 4 + 2]!, y1: t[i * 4 + 3]! };
            const visible = d.y0 >= 1 && d.y1 <= 3.001 && d.x1 - d.x0 > 0.0005 && (n.value ?? 0) > 0.5;
            if (!visible) return null;
            const on = !hover || hover.key === n.data.key || hover.key === n.parent?.data.key;
            return (
              <path
                key={n.data.key + i}
                d={shape(d) ?? ''}
                fill={n.data.fill}
                fillOpacity={on ? 1 : 0.35}
                stroke="var(--color-bg)"
                strokeWidth={1.5}
                tabIndex={0}
                role="button"
                aria-label={`${n.data.label}${parentOf(n) ? `, in ${parentOf(n)}` : ''}: ${formatMoney(n.value ?? 0)} ${scopeLabel}, ${pct(n.value ?? 0)}${n.children ? '. Press Enter to zoom in.' : ''}`}
                data-arc={n.data.key}
                style={{ cursor: n.children ? 'zoom-in' : 'default' }}
                onClick={() => zoomTo(n)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    zoomTo(n);
                  }
                }}
                onMouseMove={(e) => setHover({ key: n.data.key, ...pointer(e, ref.current) })}
                onFocus={() => setHover({ key: n.data.key, x: size / 2, y: size / 2 })}
                onBlur={() => setHover(null)}
              />
            );
          })}
          <circle
            r={ring - 2}
            fill="var(--color-bg)"
            tabIndex={focus.depth > 0 ? 0 : undefined}
            role={focus.depth > 0 ? 'button' : undefined}
            aria-label={focus.depth > 0 ? `Zoom out to ${focus.parent?.data.label ?? 'everything'}` : undefined}
            data-action={focus.depth > 0 ? 'zoom-out' : undefined}
            style={{ cursor: focus.depth > 0 ? 'zoom-out' : 'default' }}
            onClick={() => focus.parent && setFocusKey(focus.parent.data.key)}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && focus.parent) {
                e.preventDefault();
                setFocusKey(focus.parent.data.key);
              }
            }}
          />
          <text textAnchor="middle" y={focus.depth > 0 ? -12 : -4} fontSize={CHART_TEXT} fill="var(--color-muted)" pointerEvents="none">
            {focus.data.label}
          </text>
          <text textAnchor="middle" y={focus.depth > 0 ? CHART_TEXT - 2 : CHART_TEXT + 6} fontSize={CHART_TEXT + 5} fontWeight={600} fill="var(--color-ink)" pointerEvents="none" data-role="centre-value">
            {formatMoney(focus.value ?? 0, { compact: true })}
          </text>
          {focus.depth > 0 && (
            <text textAnchor="middle" y={CHART_TEXT * 2 + 8} fontSize={CHART_TEXT} fill="var(--color-primary-700)" textDecoration="underline" pointerEvents="none">
              Back
            </text>
          )}
        </svg>
        <ul className="sunburst-key" data-testid="sunburst-key">
          {shownChildren
            .slice()
            .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
            .map((c) => (
              <li key={c.data.key}>
                <button type="button" className="sunburst-key-row" onClick={() => zoomTo(c)} onMouseEnter={() => setHover({ key: c.data.key, x: size / 2, y: size / 2 })} onMouseLeave={() => setHover(null)} disabled={!c.children || !c.children.some((g) => (g.value ?? 0) > 0.5)} data-key={c.data.key}>
                  <svg width="12" height="12" aria-hidden="true">
                    <rect width="12" height="12" rx="2" fill={c.data.fill} />
                  </svg>
                  <span className="sunburst-key-label">{c.data.label}</span>
                  <span className="sunburst-key-value">{formatMoney(c.value ?? 0, { compact: true })}</span>
                  <span className="sunburst-key-share">{pct(c.value ?? 0)}</span>
                </button>
              </li>
            ))}
        </ul>
      </div>
      {hover && hovered && (
        <ChartTip
          x={hover.x}
          y={hover.y}
          width={W}
          title={parentOf(hovered) ? `${hovered.data.label} (${parentOf(hovered)})` : hovered.data.label}
          lines={[
            { label: `Today's dollars, ${scopeLabel}`, value: formatMoney(hovered.value ?? 0) },
            { label: 'Future dollars', value: formatMoney(hovered.data.future) },
            { label: `Share of ${focus.data.label.toLowerCase()}`, value: pct(hovered.value ?? 0) },
          ]}
        />
      )}
      <HiddenTable
        caption={`${title}, ${scopeLabel}: each group and category in today's and future dollars`}
        columns={['Category', 'Group', "Today's dollars", 'Future dollars']}
        rows={nodes.filter((n) => n.depth > 0 && (n.value ?? 0) > 0.5).map((n) => [n.data.label, n.depth === 1 ? '(group total)' : (n.parent?.data.label ?? ''), formatMoney(n.value ?? 0), formatMoney(n.data.future)])}
        testId={testId ? `${testId}-table` : 'sunburst-table'}
      />
    </figure>
  );
}
