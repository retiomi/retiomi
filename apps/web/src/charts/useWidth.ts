// Charts draw at the width they are shown at, so a 14 px label in the SVG is 14 px on screen (docs/design.md 2.6,
// 7.10). A viewBox scaled down to a narrow panel would shrink every label below the floor.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** The text size every chart label uses, in CSS px; the design floor. */
export const CHART_TEXT = 14;

export function useWidth<T extends HTMLElement>(fallback = 640): [RefObject<T>, number] {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(fallback);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const w = Math.floor(el.getBoundingClientRect().width);
      if (w > 0) setWidth((prev) => (Math.abs(prev - w) >= 1 ? w : prev));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/** Every nth index so labels of `labelWidth` px never collide across `span` px; always keeps the last. */
export function tickIndexes(count: number, span: number, labelWidth: number): number[] {
  if (count <= 0) return [];
  const fit = Math.max(1, Math.floor(span / labelWidth));
  const step = Math.max(1, Math.ceil(count / fit));
  const out: number[] = [];
  for (let i = 0; i < count; i += step) out.push(i);
  const last = count - 1;
  if (out[out.length - 1] !== last) {
    // drop the previous tick when the last would sit on top of it
    const px = span / Math.max(1, count - 1);
    if (out.length > 1 && (last - out[out.length - 1]!) * px < labelWidth) out.pop();
    out.push(last);
  }
  return out;
}
