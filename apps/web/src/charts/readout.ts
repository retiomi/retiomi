// One readout behaviour for every chart that adopts it (issue 111; docs/design.md 4.16, 6.7): a mouse move selects
// the nearest point, a touch or pen press selects it and a second press on it clears it (the page still scrolls),
// leaving with the mouse clears it, and with keyboard focus the arrow keys step, Home and End jump, Escape and blur
// clear. The chart says which index a point is and where the readout box sits for an index.
import { useRef, useState, type FocusEvent, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';

export interface ReadoutAt {
  i: number;
  /** Where the readout box sits, in the chart figure's coordinates. */
  x: number;
  y: number;
}

export interface ReadoutOptions {
  count: number;
  /** The index at a point in the svg's own coordinates. */
  indexAt: (x: number, y: number) => number;
  /** Where the box sits for an index chosen by keyboard, in the svg's own coordinates. */
  anchor: (i: number) => { x: number; y: number };
  /** Steps for ArrowUp and ArrowDown; absent, they are left to the page. */
  vertical?: number;
}

// a phone sends a mouse move after a tap; the tap has already decided
const AFTER_TOUCH_MS = 800;

/** The svg's offset inside its figure, so a point in the svg maps to where the box is drawn. */
function offset(svg: Element): { dx: number; dy: number; sx: number; sy: number } {
  const s = svg.getBoundingClientRect();
  const f = svg.closest('figure')?.getBoundingClientRect() ?? s;
  return { dx: s.left - f.left, dy: s.top - f.top, sx: s.left, sy: s.top };
}

export function useChartReadout({ count, indexAt, anchor, vertical }: ReadoutOptions) {
  const [at, setAt] = useState<ReadoutAt | null>(null);
  const touchedAt = useRef(-Infinity);
  const clamp = (i: number) => Math.max(0, Math.min(count - 1, i));

  const fromPointer = (e: { clientX: number; clientY: number; currentTarget: Element }): ReadoutAt => {
    const o = offset(e.currentTarget);
    const x = e.clientX - o.sx;
    const y = e.clientY - o.sy;
    return { i: clamp(indexAt(x, y)), x: x + o.dx, y: y + o.dy };
  };
  const fromKey = (i: number, svg: Element): ReadoutAt => {
    const o = offset(svg);
    const a = anchor(i);
    return { i, x: a.x + o.dx, y: a.y + o.dy };
  };

  const svgProps = {
    tabIndex: 0,
    onMouseMove: (e: MouseEvent<SVGSVGElement>) => {
      if (count === 0 || Date.now() - touchedAt.current < AFTER_TOUCH_MS) return;
      setAt(fromPointer(e));
    },
    onMouseLeave: () => setAt(null),
    onPointerDown: (e: PointerEvent<SVGSVGElement>) => {
      if (count === 0 || (e.pointerType !== 'touch' && e.pointerType !== 'pen')) return;
      touchedAt.current = Date.now();
      const next = fromPointer(e);
      setAt((prev) => (prev?.i === next.i ? null : next));
    },
    onKeyDown: (e: KeyboardEvent<SVGSVGElement>) => {
      if (count === 0) return;
      const cur = at?.i;
      let i: number | null = null;
      if (e.key === 'Escape') {
        if (at) {
          e.preventDefault();
          setAt(null);
        }
        return;
      }
      if (e.key === 'Home') i = 0;
      else if (e.key === 'End') i = count - 1;
      else {
        const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : vertical && e.key === 'ArrowDown' ? vertical : vertical && e.key === 'ArrowUp' ? -vertical : 0;
        if (step === 0) return;
        // nothing selected yet: the first press selects the first point; a step past either end stays put
        i = cur === undefined ? 0 : cur + step >= 0 && cur + step < count ? cur + step : cur;
      }
      e.preventDefault();
      setAt(fromKey(i, e.currentTarget));
    },
    onBlur: (_e: FocusEvent<SVGSVGElement>) => setAt(null),
  };
  return { at, svgProps };
}
