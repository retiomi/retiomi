// Seeded randomness for Monte Carlo (CONVENTIONS section 4: no Math.random in the engine). xoshiro128** seeded
// through splitmix32 so any 32-bit seed gives a well-mixed state, plus a Box-Muller standard normal. A given seed
// yields the same stream on every machine: the generator uses only 32-bit integer arithmetic.

export interface Rng {
  /** Uniform integer in [0, 2^32). */
  nextU32(): number;
  /** Uniform float in [0, 1). */
  nextFloat(): number;
  /** Standard normal draw (mean 0, deviation 1). */
  nextNormal(): number;
}

function splitmix32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x9e3779b9) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
}

function rotl(x: number, k: number): number {
  return ((x << k) | (x >>> (32 - k))) >>> 0;
}

export function createRng(seed: number): Rng {
  if (!Number.isInteger(seed)) throw new Error(`random seed must be an integer, got ${String(seed)}`);
  const mix = splitmix32(seed);
  let s0 = mix();
  let s1 = mix();
  let s2 = mix();
  let s3 = mix();
  if ((s0 | s1 | s2 | s3) === 0) s0 = 1; // xoshiro's state must not be all zero
  let spare: number | null = null;

  function nextU32(): number {
    const result = (Math.imul(rotl(Math.imul(s1, 5) >>> 0, 7), 9) >>> 0);
    const t = (s1 << 9) >>> 0;
    s2 = (s2 ^ s0) >>> 0;
    s3 = (s3 ^ s1) >>> 0;
    s1 = (s1 ^ s2) >>> 0;
    s0 = (s0 ^ s3) >>> 0;
    s2 = (s2 ^ t) >>> 0;
    s3 = rotl(s3, 11);
    return result;
  }

  function nextFloat(): number {
    // 53 bits from two draws so the mantissa is fully random.
    const hi = nextU32() >>> 5; // 27 bits
    const lo = nextU32() >>> 6; // 26 bits
    return (hi * 67108864 + lo) / 9007199254740992;
  }

  function nextNormal(): number {
    if (spare !== null) {
      const v = spare;
      spare = null;
      return v;
    }
    let u1 = nextFloat();
    while (u1 <= 1e-300) u1 = nextFloat();
    const u2 = nextFloat();
    const r = Math.sqrt(-2 * Math.log(u1));
    const theta = 2 * Math.PI * u2;
    spare = r * Math.sin(theta);
    return r * Math.cos(theta);
  }

  return { nextU32, nextFloat, nextNormal };
}

/**
 * Lognormal parameters for a yearly gross return whose arithmetic mean is `meanPct` and whose deviation is
 * `deviationPct` (both percent): ln(1 + R) ~ N(mu, sigma). Deviation zero gives a constant return.
 */
export function lognormalParams(meanPct: number, deviationPct: number): { mu: number; sigma: number } {
  const m = 1 + meanPct / 100;
  if (m <= 0) throw new Error(`a mean return of ${meanPct}% cannot be drawn as lognormal (gross return must be positive)`);
  const s = deviationPct / 100;
  const sigma2 = Math.log(1 + (s * s) / (m * m));
  return { mu: Math.log(m) - sigma2 / 2, sigma: Math.sqrt(sigma2) };
}

/** One lognormal yearly return in percent from a standard normal draw. */
export function lognormalReturnPct(z: number, params: { mu: number; sigma: number }): number {
  return (Math.exp(params.mu + params.sigma * z) - 1) * 100;
}
