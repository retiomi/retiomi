// A two-sided money flow (Decision 73): the parts on the left flow into one middle node and out to the parts on the
// right, each band as wide as its dollars. Laid out by d3-sankey, drawn by React; a change of year eases the widths
// (useTween). Hovering or focusing a part lights its band and shows its figures; the table holds every number.
import { sankey, sankeyLinkHorizontal, type SankeyGraph, type SankeyLink, type SankeyNode } from 'd3-sankey';
import { useMemo, useState } from 'react';
import { formatMoney } from '../format/money.js';
import { ChartTip } from './ChartTip.js';
import { HiddenTable } from './HiddenTable.js';
import { useTween } from './useTween.js';
import { CHART_TEXT, useWidth } from './useWidth.js';

export interface FlowItem {
  key: string;
  label: string;
  /** Today's dollars. */
  value: number;
  future: number;
  fill: string;
}

export interface SankeyProps {
  title: string;
  /** Every part, zero ones included, in a fixed order so a change eases instead of jumping. */
  sources: FlowItem[];
  uses: FlowItem[];
  hubLabel: string;
  /** "in 2031" or "over the plan": what the figures cover, for the tooltip and the table. */
  scopeLabel: string;
  height?: number;
  testId?: string;
}

interface N {
  id: string;
  label: string;
  fill: string;
  side: 'source' | 'hub' | 'use';
}
interface L {
  source: string;
  target: string;
  value: number;
  key: string;
}

const MIN_SHOWN = 0.5;
/** Node ids carry their side: the same key can name a source and a use ("other" income, "other" spending). */
const inId = (key: string) => `in:${key}`;
const outId = (key: string) => `out:${key}`;
const labelWidth = (s: string) => Math.ceil(s.length * CHART_TEXT * 0.56);

export function Sankey({ title, sources, uses, hubLabel, scopeLabel, height = 420, testId }: SankeyProps) {
  const [ref, W] = useWidth<HTMLElement>();
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);
  const tweened = useTween([...sources.map((s) => s.value), ...uses.map((u) => u.value)]);
  const srcV = tweened.slice(0, sources.length);
  const useV = tweened.slice(sources.length);
  const total = sources.reduce((s, x) => s + x.value, 0);

  const items = useMemo(() => new Map<string, FlowItem>([...sources.map((i) => [inId(i.key), i] as const), ...uses.map((i) => [outId(i.key), i] as const)]), [sources, uses]);
  const shownLabel = (i: FlowItem) => `${i.label} ${formatMoney(i.value, { compact: true })}`;
  const leftPad = Math.min(W * 0.32, Math.max(80, ...sources.filter((s) => s.value > MIN_SHOWN).map((s) => labelWidth(shownLabel(s)))) + 12);
  const rightPad = Math.min(W * 0.32, Math.max(80, ...uses.filter((s) => s.value > MIN_SHOWN).map((s) => labelWidth(shownLabel(s)))) + 12);

  const graph = useMemo((): SankeyGraph<N, L> | null => {
    const nodes: N[] = [];
    const links: L[] = [];
    sources.forEach((s, i) => {
      if ((srcV[i] ?? 0) <= MIN_SHOWN) return;
      nodes.push({ id: inId(s.key), label: s.label, fill: s.fill, side: 'source' });
      links.push({ source: inId(s.key), target: '__hub', value: srcV[i]!, key: inId(s.key) });
    });
    uses.forEach((u, i) => {
      if ((useV[i] ?? 0) <= MIN_SHOWN) return;
      nodes.push({ id: outId(u.key), label: u.label, fill: u.fill, side: 'use' });
      links.push({ source: '__hub', target: outId(u.key), value: useV[i]!, key: outId(u.key) });
    });
    if (links.length === 0) return null;
    nodes.push({ id: '__hub', label: hubLabel, fill: 'var(--color-ink)', side: 'hub' });
    const top = CHART_TEXT + 16;
    const layout = sankey<N, L>()
      .nodeId((d) => d.id)
      .nodeWidth(12)
      .nodePadding(Math.max(6, Math.min(14, height / 30)))
      .nodeSort(null as never)
      .linkSort(null as never)
      .extent([
        [leftPad, top],
        [Math.max(leftPad + 120, W - rightPad), height - 8],
      ]);
    return layout({ nodes: nodes.map((n) => ({ ...n })), links: links.map((l) => ({ ...l })) });
  }, [sources, uses, srcV, useV, hubLabel, W, height, leftPad, rightPad]);

  const active = hover?.key ?? null;
  const path = sankeyLinkHorizontal<N, L>();
  const hovered = active ? items.get(active) : undefined;

  return (
    <figure className="chart chart-interactive" data-testid={testId ?? 'sankey'} ref={ref} onMouseLeave={() => setHover(null)}>
      <figcaption className="visually-hidden">{title}</figcaption>
      <svg width={W} height={height} viewBox={`0 0 ${W} ${height}`} role="group" aria-label={`${title}, ${scopeLabel}, today's dollars`}>
        <text x={leftPad - 8} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)" textAnchor="end">
          Money in
        </text>
        <text x={Math.max(leftPad + 120, W - rightPad) + 8} y={CHART_TEXT} fontSize={CHART_TEXT} fill="var(--color-muted)">
          Money out
        </text>
        {graph?.links.map((l: SankeyLink<N, L>) => {
          const on = active === null || active === l.key;
          const src = l.source as SankeyNode<N, L>;
          const tgt = l.target as SankeyNode<N, L>;
          const fill = src.side === 'source' ? src.fill : tgt.fill;
          return (
            <path
              key={l.key}
              d={path(l) ?? ''}
              fill="none"
              stroke={fill}
              strokeOpacity={on ? 0.45 : 0.1}
              strokeWidth={Math.max(1, l.width ?? 1)}
              data-flow={l.key}
              onMouseMove={(e) => setHover({ key: l.key, ...pointer(e, ref.current) })}
            />
          );
        })}
        {graph?.nodes.map((n: SankeyNode<N, L>) => {
          const x0 = n.x0 ?? 0;
          const x1 = n.x1 ?? 0;
          const y0 = n.y0 ?? 0;
          const y1 = n.y1 ?? 0;
          const item = items.get(n.id);
          const on = active === null || active === n.id || n.side === 'hub';
          const h = y1 - y0;
          const labelY = (y0 + y1) / 2 + CHART_TEXT / 3;
          return (
            <g key={n.id} data-node={n.id} opacity={on ? 1 : 0.35}>
              <rect
                x={x0}
                y={y0}
                width={x1 - x0}
                height={Math.max(1, h)}
                rx={2}
                fill={n.fill}
                stroke="var(--color-bg)"
                strokeWidth={1}
                aria-hidden={n.side === 'hub' ? true : undefined}
                tabIndex={n.side === 'hub' ? undefined : 0}
                role={n.side === 'hub' ? undefined : 'button'}
                aria-label={item ? `${item.label}: ${formatMoney(item.value)} ${scopeLabel}, ${share(item.value, total)} of the total` : undefined}
                onMouseMove={(e) => n.side !== 'hub' && setHover({ key: n.id, ...pointer(e, ref.current) })}
                onFocus={() => n.side !== 'hub' && setHover({ key: n.id, x: n.side === 'source' ? x1 : x0 - 240, y: y0 })}
                onBlur={() => setHover(null)}
              />
              {n.side === 'hub' ? (
                <text x={(x0 + x1) / 2} y={CHART_TEXT} textAnchor="middle" fontSize={CHART_TEXT} fill="var(--color-ink)" fontWeight={600}>
                  {n.label}
                </text>
              ) : (
                item &&
                h >= CHART_TEXT - 4 && (
                  <text x={n.side === 'source' ? x0 - 8 : x1 + 8} y={labelY} textAnchor={n.side === 'source' ? 'end' : 'start'} fontSize={CHART_TEXT} fill="var(--color-ink)" data-label={n.id}>
                    {item.label} <tspan fill="var(--color-muted)">{formatMoney(item.value, { compact: true })}</tspan>
                  </text>
                )
              )}
            </g>
          );
        })}
      </svg>
      {hover && hovered && (
        <ChartTip
          x={hover.x}
          y={hover.y}
          width={W}
          title={hovered.label}
          lines={[
            { label: `Today's dollars, ${scopeLabel}`, value: formatMoney(hovered.value) },
            { label: 'Future dollars', value: formatMoney(hovered.future) },
            { label: 'Share of the total', value: share(hovered.value, total) },
          ]}
        />
      )}
      <HiddenTable
        caption={`${title}, ${scopeLabel}: each part in today's and future dollars`}
        columns={['Part', 'Direction', "Today's dollars", 'Future dollars', 'Share']}
        rows={[...sources.map((s) => [s, 'In'] as const), ...uses.map((u) => [u, 'Out'] as const)]
          .filter(([i]) => i.value > MIN_SHOWN)
          .map(([i, dir]) => [i.label, dir, formatMoney(i.value), formatMoney(i.future), share(i.value, total)])}
        testId={testId ? `${testId}-table` : 'sankey-table'}
      />
    </figure>
  );
}

function share(v: number, total: number): string {
  if (total <= 0) return '0%';
  const p = (v / total) * 100;
  return p < 1 && p > 0 ? 'under 1%' : `${Math.round(p)}%`;
}

export function pointer(e: { clientX: number; clientY: number }, el: HTMLElement | null): { x: number; y: number } {
  const r = el?.getBoundingClientRect();
  return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
}
