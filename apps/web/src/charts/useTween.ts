// Short state transitions for the reports' charts (docs/design.md 6.10): a change of year or of zoom eases from the
// old numbers to the new ones in under 300 ms. With prefers-reduced-motion, or where the browser has no animation
// frames (tests), the new numbers apply at once.
import { interpolateNumber } from 'd3-interpolate';
import { useEffect, useRef, useState } from 'react';

export const TWEEN_MS = 250;

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

const easeCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** The numbers to draw this frame, easing towards `target` whenever it changes. Arrays of different length jump. */
export function useTween(target: readonly number[], ms = TWEEN_MS): number[] {
  const [shown, setShown] = useState<number[]>(() => [...target]);
  const from = useRef<number[]>([...target]);
  const key = target.join(',');
  useEffect(() => {
    const start = from.current;
    const animate = typeof requestAnimationFrame === 'function' && !prefersReducedMotion() && start.length === target.length;
    if (!animate) {
      from.current = [...target];
      setShown([...target]);
      return;
    }
    const lerps = target.map((v, i) => interpolateNumber(start[i] ?? v, v));
    const t0 = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      const e = easeCubic(t);
      const next = lerps.map((f) => f(e));
      from.current = next;
      setShown(next);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
  return shown;
}
