// The tax that pays exactly its own tax (issue 62). Paying a bill can create income (a tax-deferred withdrawal, a sale
// with a gain), so the tax owed depends on the amount paid. `step(x)` simulates paying x and returns the tax that
// results; the answer is the x where step(x) = x. A plain repeat (x <- step(x)) shrinks its error only by the marginal
// rate on each pass, too slowly when that rate is high; the secant step uses the slope measured from the last two
// passes and lands on the answer in a pass or two of each kink in the rules. A cliff, where a benefit is lost all at
// once, can leave no exact answer: the passes stop at the cap and report how far apart the last two estimates were.

export interface Settled {
  /** The amount to pay: the last estimate the step produced. */
  amount: number;
  passes: number;
  converged: boolean;
  /** |step(x) - x| at the last pass. */
  gap: number;
}

const TOLERANCE = 0.005;
const MAX_PASSES = 30;

export function settleTax(step: (amount: number) => number, start: number): Settled {
  let evaluations = 0;
  const g = (x: number): number => {
    evaluations++;
    return step(x) - x;
  };
  let x = start;
  let fx = g(x);
  let prev: { x: number; fx: number } | null = null;
  for (;;) {
    // a candidate is accepted only when it is certified (Codex round 2 on #65): a slope measured on one side of a
    // bracket edge says nothing about the other, so a small residual alone is not enough. A residual under a
    // billionth of a dollar puts the answer within a hundred-thousandth of a dollar at any marginal rate below 99.99%;
    // otherwise the step must change sign within half a cent on the side the residual points to, and the candidate is
    // evaluated again last so the caller's final pass is the answer's.
    if (Math.abs(fx) < 1e-9) return { amount: x + fx, passes: evaluations, converged: true, gap: Math.abs(fx) };
    let probe: { x: number; fx: number } | null = null;
    if (Math.abs(fx) < TOLERANCE && evaluations + 2 <= MAX_PASSES) {
      const px = fx > 0 ? x + TOLERANCE : x - TOLERANCE;
      const beyond = g(px);
      if (fx > 0 ? beyond <= 0 : beyond >= 0) {
        const at = g(x);
        return { amount: x + at, passes: evaluations, converged: true, gap: Math.abs(at) };
      }
      // not certified: the probe half a cent away is the best point to measure the slope from (Codex round 4 on #65)
      probe = { x: px, fx: beyond };
    }
    if (evaluations >= MAX_PASSES) return { amount: x + fx, passes: evaluations, converged: false, gap: Math.abs(fx) };
    if (probe) prev = probe;
    let slope: number | null = null;
    if (prev && x !== prev.x) {
      const s = (fx - prev.fx) / (x - prev.x);
      // g's slope is the marginal rate less one: usable while that rate is below 100%
      if (Number.isFinite(s) && s < 0) slope = s;
    }
    prev = { x, fx };
    x = slope !== null ? x - fx / slope : x + fx;
    fx = g(x);
  }
}
